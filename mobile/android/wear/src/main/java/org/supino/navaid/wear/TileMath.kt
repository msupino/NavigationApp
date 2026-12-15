package org.supino.navaid.wear

import kotlin.math.PI
import kotlin.math.atan
import kotlin.math.cos
import kotlin.math.floor
import kotlin.math.ln
import kotlin.math.log2
import kotlin.math.max
import kotlin.math.roundToInt
import kotlin.math.tan

// One map tile. The charts come from the app's own mirror -- the same tiles the Android app draws
// (docs/app/core.js CHART_SPECS, NAVAID_TILE_BASE); satellite and OpenStreetMap from the same
// servers the phone's map uses (Esri's path is z/y/x).
data class TileKey(val z: Int, val x: Int, val y: Int, val layer: String = ChartLayer.DEFAULT) {
    fun url(): String = when (layer) {
        ChartLayer.SATELLITE -> "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/$z/$y/$x"
        ChartLayer.OSM -> "https://tile.openstreetmap.org/$z/$x/$y.png"
        else -> "https://navaid-tiles.supino.org/$layer/$z/$x/$y.png"
    }
}

// The layers the watch can draw: the phone's layer name -> the watch's layer (the mirror's folder
// for the app's charts). Anything else (OpenFlightMaps, ATS) falls back to CVFR.
object ChartLayer {
    const val DEFAULT = "CVFR"
    const val SATELLITE = "Satellite"
    const val OSM = "OSM"
    private val LAYERS = mapOf(
        "CVFR" to "CVFR",
        "Navigation" to "Israel-Navigation",
        "Low Alt" to "LSA-Low-Altitude",
        "Helicopters" to "Israel-Helicopters",
        "Satellite" to SATELLITE,
        "OpenStreetMap" to OSM,
    )
    fun fromPhone(name: String?): String = LAYERS[name] ?: DEFAULT

    // What the watch's layer button offers, in the app's order (the phone's names).
    val CHOICES = listOf("CVFR", "Navigation", "Low Alt", "Helicopters", "Satellite", "OpenStreetMap")

    // Only the app's own charts are fetched ahead along the route: satellite and OpenStreetMap load
    // what is on screen (OSM's tile policy forbids bulk downloading), so they need a connection.
    fun prefetchable(layer: String): Boolean = layer != SATELLITE && layer != OSM

    // The credit each server's terms ask to be shown on the map (OSM's short form for small screens:
    // the full "contributors" line does not fit the round face's bottom).
    fun credit(layer: String): String? = when (layer) {
        OSM -> "© OpenStreetMap"
        SATELLITE -> "Imagery © Esri"
        else -> null
    }

    // The watch's own choice (a phone name; null = as on the phone) over the phone's layer.
    fun effective(choice: String?, route: RouteState?): String =
        if (choice != null) fromPhone(choice) else route?.layer ?: DEFAULT
}

// Web Mercator, 256 px tiles.
object TileMath {
    const val TILE = 256
    const val MIN_ZOOM = 7
    const val MAX_ZOOM = 13          // the chart's native maximum (core.js TILE.maxNativeZoom)
    // Satellite imagery has detail far below the charts' last level: runways, taxiways, fields.
    // It is fetched live, never ahead (ChartLayer.prefetchable), so the deeper levels cost nothing
    // until the crown asks for them. 17 is what the phone's opened-out satellite preview uses.
    const val SATELLITE_MAX_ZOOM = 17
    fun maxZoom(layer: String): Int = if (layer == ChartLayer.SATELLITE) SATELLITE_MAX_ZOOM else MAX_ZOOM
    // What the map page's zoom range (2..50 NM to the next waypoint) asks for on a watch face.
    const val MIN_PREFETCH_ZOOM = 8
    const val MAX_PREFETCH_ZOOM = 13      // the crown zooms in to 1 NM
    private const val M_PER_PX_Z0 = 156543.03392804097   // equator, zoom 0
    private const val M_PER_NM = 1852.0

    fun worldPx(lat: Double, lng: Double, z: Int): Pair<Double, Double> {
        val n = TILE * Math.pow(2.0, z.toDouble())
        val x = (lng + 180.0) / 360.0 * n
        val la = Math.toRadians(lat)
        val y = (1.0 - ln(tan(la) + 1.0 / cos(la)) / PI) / 2.0 * n
        return Pair(x, y)
    }

    fun tileAt(lat: Double, lng: Double, z: Int, layer: String = ChartLayer.DEFAULT): TileKey {
        val (x, y) = worldPx(lat, lng, z)
        return TileKey(z, floor(x / TILE).toInt(), floor(y / TILE).toInt(), layer)
    }

    // The lat/lng of tile (x, y)'s top-left corner (x+1 / y+1 give the other corners).
    fun cornerLatLng(z: Int, x: Int, y: Int): Pair<Double, Double> {
        val n = Math.pow(2.0, z.toDouble())
        val lng = x / n * 360.0 - 180.0
        val lat = Math.toDegrees(atan(Math.sinh(PI * (1 - 2 * y / n))))
        return Pair(lat, lng)
    }

    // The tile `up` zoom levels coarser that contains this one.
    fun ancestor(k: TileKey, up: Int): TileKey = TileKey(k.z - up, k.x shr up, k.y shr up, k.layer)

    // Which piece of that ancestor (left, top, size, in its pixels) covers the same ground as k.
    fun pieceOf(k: TileKey, up: Int, parentPx: Int): Triple<Float, Float, Float> {
        val size = parentPx.toFloat() / (1 shl up)
        val mask = (1 shl up) - 1
        return Triple((k.x and mask) * size, (k.y and mask) * size, size)
    }

    // The coarser tiles that can stand in while these arrive (up to FALLBACK_LEVELS out).
    fun fallbacks(keys: Collection<TileKey>): Set<TileKey> =
        keys.flatMap { k -> (1..FALLBACK_LEVELS).filter { k.z - it >= MIN_ZOOM }.map { ancestor(k, it) } }.toSet()
    const val FALLBACK_LEVELS = 3

    // Nautical miles covered by one world pixel at this latitude and zoom.
    fun nmPerWorldPx(lat: Double, z: Int): Double =
        M_PER_PX_Z0 * cos(Math.toRadians(lat)) / Math.pow(2.0, z.toDouble()) / M_PER_NM

    // The zoom whose tiles come closest to their own size at the map's scale. tileScale: how many
    // screen pixels one tile pixel takes (more than 1 on a dense screen, so the chart's print
    // stays readable).
    fun zoomFor(pxPerNm: Float, lat: Double, tileScale: Float = 1f, layer: String = ChartLayer.DEFAULT): Int {
        val zf = log2(max(pxPerNm.toDouble() / max(tileScale, 0.1f), 1e-9) * nmPerWorldPx(lat, 0))
        return zf.roundToInt().coerceIn(MIN_ZOOM, maxZoom(layer))
    }

    // The tiles covering a square of +-radius world pixels around a point.
    fun tilesAround(lat: Double, lng: Double, z: Int, radiusWorldPx: Double, layer: String = ChartLayer.DEFAULT): Set<TileKey> {
        val (cx, cy) = worldPx(lat, lng, z)
        val last = (1 shl z) - 1
        val x0 = floor((cx - radiusWorldPx) / TILE).toInt()
        val x1 = floor((cx + radiusWorldPx) / TILE).toInt()
        val y0 = floor((cy - radiusWorldPx) / TILE).toInt().coerceIn(0, last)
        val y1 = floor((cy + radiusWorldPx) / TILE).toInt().coerceIn(0, last)
        val out = HashSet<TileKey>()
        for (x in x0..x1) for (y in y0..y1) out.add(TileKey(z, x, y, layer))
        return out
    }

    // The tiles along a route, +-halfWidth either side of each leg: what to fetch before flight so
    // the chart is there without reception.
    fun corridor(points: List<RouteState.Point>, z: Int, halfWidthNm: Double, layer: String = ChartLayer.DEFAULT): Set<TileKey> {
        val out = HashSet<TileKey>()
        if (points.isEmpty()) return out
        val lat0 = points[0].lat
        val r = halfWidthNm / nmPerWorldPx(lat0, z)
        val stepNm = TILE * nmPerWorldPx(lat0, z) / 2           // half a tile between samples
        points.forEach { out += tilesAround(it.lat, it.lng, z, r, layer) }
        for (i in 0 until points.size - 1) {
            val a = points[i]
            val b = points[i + 1]
            val dNm = Math.hypot((b.lat - a.lat) * 60, (b.lng - a.lng) * 60 * cos(Math.toRadians(a.lat)))
            val n = (dNm / stepNm).toInt()
            for (k in 1..n) {
                val f = k.toDouble() / (n + 1)
                out += tilesAround(a.lat + (b.lat - a.lat) * f, a.lng + (b.lng - a.lng) * f, z, r, layer)
            }
        }
        return out
    }
}
