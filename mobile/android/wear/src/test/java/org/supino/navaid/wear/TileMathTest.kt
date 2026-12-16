package org.supino.navaid.wear

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

// The CVFR chart under the watch map: Web Mercator tiles (256 px), the same ones the phone app
// draws, from the app's own mirror.
class TileMathTest {
    @Test fun worldPixelsAtZoomZero() {
        val (x, y) = TileMath.worldPx(0.0, 0.0, 0)
        assertEquals(128.0, x, 1e-9)
        assertEquals(128.0, y, 1e-9)
        val (x2, _) = TileMath.worldPx(0.0, 180.0, 1)
        assertEquals(512.0, x2, 1e-9)
    }

    @Test fun tileOfHerzliya() {
        // Matches the tile the mirror serves for central Israel (probed: z10 611/415).
        assertEquals(TileKey(10, 611, 415), TileMath.tileAt(32.2, 34.95, 10))
    }

    @Test fun urlIsTheMirror() {
        assertEquals("https://navaid-tiles.supino.org/CVFR/10/611/415.png", TileKey(10, 611, 415).url())
    }

    // The zoom whose tiles are drawn closest to their own size at the map's scale, kept inside
    // what the mirror serves (7..13).
    @Test fun zoomMatchesTheMapScale() {
        val lat = 32.0
        for (z in 8..12) {
            val pxPerNm = (1.0 / TileMath.nmPerWorldPx(lat, z)).toFloat()   // exactly 1 world px per screen px
            assertEquals(z, TileMath.zoomFor(pxPerNm, lat))
        }
        assertEquals(TileMath.MIN_ZOOM, TileMath.zoomFor(0.001f, lat))
        assertEquals(TileMath.MAX_ZOOM, TileMath.zoomFor(10_000f, lat))
    }

    @Test fun tilesCoveringAViewIncludeTheCentreAndAreBounded() {
        val keys = TileMath.tilesAround(32.2, 34.95, 10, radiusWorldPx = 300.0)
        assertTrue(TileKey(10, 611, 415) in keys)
        assertTrue(keys.size in 4..16)
        assertTrue(keys.all { it.z == 10 })
    }

    // A tile's corner back to lat/lng: the inverse of tileAt (placing tiles on the track-up map).
    @Test fun tileCornerIsTheInverse() {
        val k = TileMath.tileAt(32.2, 34.95, 10)
        val (lat, lng) = TileMath.cornerLatLng(k.z, k.x, k.y)
        val (x, y) = TileMath.worldPx(lat, lng, k.z)
        assertEquals(k.x * 256.0, x, 1e-6)
        assertEquals(k.y * 256.0, y, 1e-6)
        val (lat2, _) = TileMath.cornerLatLng(k.z, k.x, k.y + 1)
        assertTrue(lat2 < lat)                     // y grows southward
    }

    // On a dense watch screen a tile is drawn larger than 1:1 (its print stays readable), so a
    // coarser zoom is asked for: scale 2 is one zoom level out.
    @Test fun zoomForADenseScreenIsOneLevelOut() {
        val pxPerNm = (1.0 / TileMath.nmPerWorldPx(32.0, 11)).toFloat()
        assertEquals(10, TileMath.zoomFor(pxPerNm, 32.0, tileScale = 2f))
    }

    // Prefetch along the route: both ends and the middle of a leg are covered; the count stays small.
    @Test fun corridorCoversTheLegs() {
        val pts = listOf(RouteState.Point(32.18, 34.83, "A"), RouteState.Point(31.80, 34.95, "B"))
        val keys = TileMath.corridor(pts, 11, halfWidthNm = 3.0)
        assertTrue(TileMath.tileAt(32.18, 34.83, 11) in keys)
        assertTrue(TileMath.tileAt(31.80, 34.95, 11) in keys)
        assertTrue(TileMath.tileAt(31.99, 34.89, 11) in keys)
        assertTrue("got ${keys.size}", keys.size < 40)
    }
}

// The phone picks the chart: its layer name -> the mirror's folder; anything the watch cannot
// draw (satellite, OSM, ...) falls back to CVFR.
class ChartLayerTest {
    @Test fun phoneLayersMapToTheMirror() {
        assertEquals("CVFR", ChartLayer.fromPhone("CVFR"))
        assertEquals("Israel-Navigation", ChartLayer.fromPhone("Navigation"))
        assertEquals("LSA-Low-Altitude", ChartLayer.fromPhone("Low Alt"))
        assertEquals("Israel-Helicopters", ChartLayer.fromPhone("Helicopters"))
        assertEquals("CVFR", ChartLayer.fromPhone("OpenFlightMaps"))
        assertEquals("CVFR", ChartLayer.fromPhone(null))
    }

    @Test fun urlNamesTheLayer() {
        assertEquals("https://navaid-tiles.supino.org/LSA-Low-Altitude/9/1/2.png", TileKey(9, 1, 2, "LSA-Low-Altitude").url())
    }

    @Test fun routeCarriesTheLayer() {
        val r = RouteState.parse("""{"v":1,"layer":"Low Alt","pts":[[32,34,"A"]]}""")!!
        assertEquals("LSA-Low-Altitude", r.layer)
        assertEquals("CVFR", RouteState.parse("""{"v":1,"pts":[]}""")!!.layer)
    }

    // The phone sends the map's look (the gist's watch* tunables); anything missing, unreadable or
    // out of range keeps the watch's default.
    @Test fun routeCarriesItsStyle() {
        val s = RouteState.parse("""{"v":1,"style":{"routeColor":"#ff8800","routeWidthPx":8,"waypointRadiusPx":10,"chartDim":0.5},"pts":[]}""")!!.style
        assertEquals(0xFFFF8800L, s.routeColor)
        assertEquals(8f, s.routeWidthPx)
        assertEquals(10f, s.waypointRadiusPx)
        assertEquals(0.5f, s.chartDim)
        assertEquals(RouteStyle().waypointColor, s.waypointColor)
        assertEquals(RouteStyle(), RouteState.parse("""{"v":1,"pts":[]}""")!!.style)
        val bad = RouteState.parse("""{"v":1,"style":{"routeColor":"green","routeWidthPx":-3,"chartDim":4},"pts":[]}""")!!.style
        assertEquals(RouteStyle(), bad)
    }
}

// A tile not here yet is drawn from a coarser one that is: the piece of it that covers the same
// ground, enlarged (blurry, never black).
class TileFallbackTest {
    @Test fun ancestorAndItsPiece() {
        val k = TileKey(13, 4893, 3323, "CVFR")
        assertEquals(TileKey(12, 2446, 1661, "CVFR"), TileMath.ancestor(k, 1))
        assertEquals(TileKey(11, 1223, 830, "CVFR"), TileMath.ancestor(k, 2))
        // 4893 = 1223*4 + 1, 3323 = 830*4 + 3: the second column, fourth row of 64-px pieces.
        assertEquals(Triple(64f, 192f, 64f), TileMath.pieceOf(k, 2, parentPx = 256))
    }

    @Test fun prefetchReachesTheClosestZoom() {
        assertEquals(TileMath.MAX_ZOOM, TileMath.MAX_PREFETCH_ZOOM)
    }
}

// The watch's own layer choice wins over the phone's until set back to "as on phone" (null).
class LayerChoiceTest {
    private val route = RouteState(emptyList(), layer = "LSA-Low-Altitude")

    @Test fun phoneUnlessChosen() {
        assertEquals("LSA-Low-Altitude", ChartLayer.effective(null, route))
        assertEquals("Israel-Helicopters", ChartLayer.effective("Helicopters", route))
        assertEquals("CVFR", ChartLayer.effective(null, null))
        assertEquals("CVFR", ChartLayer.effective("ATS", route))   // not one the watch has
    }

    @Test fun theChoicesInTheAppsOrder() {
        assertEquals(listOf("CVFR", "Navigation", "Low Alt", "Helicopters", "Satellite", "OpenStreetMap"), ChartLayer.CHOICES)
    }
}

// Satellite and OpenStreetMap: drawn from their own servers, only what is on screen (no route
// prefetch: OSM's tile policy forbids bulk downloading), with the credit their terms ask for.
class ViewOnlyLayerTest {
    @Test fun phoneNamesMapToTheirLayers() {
        assertEquals("Satellite", ChartLayer.fromPhone("Satellite"))
        assertEquals("OSM", ChartLayer.fromPhone("OpenStreetMap"))
        assertEquals(listOf("CVFR", "Navigation", "Low Alt", "Helicopters", "Satellite", "OpenStreetMap"), ChartLayer.CHOICES)
    }

    @Test fun urlsGoToEachServer() {
        // Esri's tile path is z/y/x.
        assertEquals("https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/10/412/612",
            TileKey(10, 612, 412, "Satellite").url())
        assertEquals("https://tile.openstreetmap.org/10/612/412.png", TileKey(10, 612, 412, "OSM").url())
        assertEquals("https://navaid-tiles.supino.org/CVFR/10/612/412.png", TileKey(10, 612, 412, "CVFR").url())
    }

    @Test fun onlyTheAppsOwnChartsArePrefetched() {
        assertTrue(ChartLayer.prefetchable("CVFR"))
        assertTrue(ChartLayer.prefetchable("Israel-Helicopters"))
        assertFalse(ChartLayer.prefetchable("Satellite"))
        assertFalse(ChartLayer.prefetchable("OSM"))
    }

    @Test fun creditsWhereTheTermsAskForThem() {
        assertEquals("© OpenStreetMap", ChartLayer.credit("OSM"))
        assertEquals("Imagery © Esri", ChartLayer.credit("Satellite"))
        assertNull(ChartLayer.credit("CVFR"))
    }
}
