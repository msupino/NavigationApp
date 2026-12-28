import Foundation

// The map's maths: a port of the Pixel Watch app's (mobile/android/wear TileMath.kt,
// MapProjection.kt, MapSubject.kt). Same tiles, same projection, same steps -- MapTests.swift
// holds them to the same cases.

public struct LatLng: Equatable, Hashable {
    public var lat: Double
    public var lng: Double
    public init(lat: Double, lng: Double) { self.lat = lat; self.lng = lng }
}

// The route the phone sends (docs/app/wear.js routeMessage): its points, and the chart on the
// phone's map.
public struct RouteState: Equatable {
    public struct Point: Equatable {
        public var lat: Double
        public var lng: Double
        public var name: String
        public init(lat: Double, lng: Double, name: String) { self.lat = lat; self.lng = lng; self.name = name }
    }
    public var points: [Point]
    public var layer: String
    // How the map draws it, from the phone (the gist's watch* tunables).
    public var style: RouteStyle
    // What the watch needs to navigate on its own GPS (WatchNav); nil from an older phone app.
    public var nav: RouteNav?

    public init(points: [Point], layer: String = ChartLayer.defaultLayer, style: RouteStyle = RouteStyle(), nav: RouteNav? = nil) {
        self.points = points; self.layer = layer; self.style = style; self.nav = nav
    }

    // nil for anything this build cannot read (garbage, a newer message version).
    public static func parse(_ json: String) -> RouteState? {
        guard let data = json.data(using: .utf8),
              let o = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              NavState.int(o["v"]) == NavState.version,
              let pts = o["pts"] as? [Any] else { return nil }
        var out: [Point] = []
        for p in pts {
            guard let a = p as? [Any], a.count >= 2,
                  let lat = NavState.dbl(a[0]), let lng = NavState.dbl(a[1]) else { return nil }
            out.append(Point(lat: lat, lng: lng, name: (a.count > 2 ? a[2] as? String : nil) ?? ""))
        }
        return RouteState(points: out, layer: ChartLayer.fromPhone(o["layer"] as? String),
                          style: RouteStyle.parse(o["style"] as? [String: Any]), nav: RouteNav.parse(o))
    }
}

// The watch map's look, sent by the phone with the route (docs/app/wear.js routeStyle; the gist's
// watch* tunables), so it changes with no watch build. Colours 0xRRGGBB; sizes in screen pixels
// (MapView halves them into points). Anything missing, unreadable or out of range keeps these
// defaults -- the gist's own, and the Pixel Watch app's (NavState.kt RouteStyle).
public struct RouteStyle: Equatable {
    public var routeColor: UInt32 = 0x00FF00
    public var routeWidthPx: Double = 5
    public var waypointColor: UInt32 = 0x00FF00
    public var waypointRadiusPx: Double = 6
    public var waypointOutlineColor: UInt32 = 0x000000
    public var waypointOutlinePx: Double = 3
    public var nextWaypointColor: UInt32 = 0xFFFFFF
    public var nextWaypointRadiusPx: Double = 9
    public var nextRingColor: UInt32 = 0x00FF00
    public var ownshipColor: UInt32 = 0x0B62D6
    public var chartDim: Double = 0.25

    public init() {}

    public static func parse(_ o: [String: Any]?) -> RouteStyle {
        var s = RouteStyle()
        guard let o = o else { return s }
        func c(_ k: String, _ def: UInt32) -> UInt32 { hexColor(o[k] as? String) ?? def }
        func n(_ k: String, _ def: Double, _ lo: Double, _ hi: Double) -> Double {
            guard let v = NavState.dbl(o[k]), v.isFinite, v >= lo, v <= hi else { return def }
            return v
        }
        s.routeColor = c("routeColor", s.routeColor)
        s.routeWidthPx = n("routeWidthPx", s.routeWidthPx, 1, 16)
        s.waypointColor = c("waypointColor", s.waypointColor)
        s.waypointRadiusPx = n("waypointRadiusPx", s.waypointRadiusPx, 2, 20)
        s.waypointOutlineColor = c("waypointOutlineColor", s.waypointOutlineColor)
        s.waypointOutlinePx = n("waypointOutlinePx", s.waypointOutlinePx, 0, 10)
        s.nextWaypointColor = c("nextWaypointColor", s.nextWaypointColor)
        s.nextWaypointRadiusPx = n("nextWaypointRadiusPx", s.nextWaypointRadiusPx, 2, 24)
        s.nextRingColor = c("nextRingColor", s.nextRingColor)
        s.ownshipColor = c("ownshipColor", s.ownshipColor)
        s.chartDim = n("chartDim", s.chartDim, 0, 0.9)
        return s
    }

    // "#rrggbb" -> 0xRRGGBB; anything else -> nil.
    static func hexColor(_ s: String?) -> UInt32? {
        guard let s = s, s.count == 7, s.first == "#" else { return nil }
        let hex = s.dropFirst()
        guard hex.allSatisfy({ $0.isHexDigit }) else { return nil }
        return UInt32(hex, radix: 16)
    }
}

// The layers the watch can draw: the phone's layer name -> the watch's layer (the mirror's folder
// for the app's charts). Anything else (OpenFlightMaps, ATS) falls back to CVFR.
public enum ChartLayer {
    public static let defaultLayer = "CVFR"
    public static let satellite = "Satellite"
    public static let osm = "OSM"
    static let layers: [String: String] = [
        "CVFR": "CVFR",
        "Navigation": "Israel-Navigation",
        "Low Alt": "LSA-Low-Altitude",
        "Helicopters": "Israel-Helicopters",
        "Satellite": satellite,
        "OpenStreetMap": osm,
    ]
    public static func fromPhone(_ name: String?) -> String { name.flatMap { layers[$0] } ?? defaultLayer }

    // What the watch's layer button offers, in the app's order (the phone's names).
    public static let choices = ["CVFR", "Navigation", "Low Alt", "Helicopters", "Satellite", "OpenStreetMap"]

    // Only the app's own charts are fetched ahead along the route: satellite and OpenStreetMap load
    // what is on screen (OSM's tile policy forbids bulk downloading), so they need a connection.
    public static func prefetchable(_ layer: String) -> Bool { layer != satellite && layer != osm }

    // The credit each server's terms ask to be shown (OSM's short form for a small screen).
    public static func credit(_ layer: String) -> String? {
        switch layer {
        case osm: return "© OpenStreetMap"
        case satellite: return "Imagery © Esri"
        default: return nil
        }
    }

    // The watch's own choice (a phone name; nil = as on the phone) over the phone's layer.
    public static func effective(choice: String?, route: RouteState?) -> String {
        if let c = choice { return fromPhone(c) }
        return route?.layer ?? defaultLayer
    }
}

// One map tile. The charts come from the app's own mirror (the tiles the phone app draws);
// satellite and OpenStreetMap from the servers the phone's map uses (Esri's path is z/y/x).
public struct TileKey: Hashable {
    public var z: Int, x: Int, y: Int
    public var layer: String
    public init(z: Int, x: Int, y: Int, layer: String = ChartLayer.defaultLayer) {
        self.z = z; self.x = x; self.y = y; self.layer = layer
    }
    public var url: String {
        switch layer {
        case ChartLayer.satellite: return "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/\(z)/\(y)/\(x)"
        case ChartLayer.osm: return "https://tile.openstreetmap.org/\(z)/\(x)/\(y).png"
        default: return "https://navaid-tiles.supino.org/\(layer)/\(z)/\(x)/\(y).png"
        }
    }
}

// Web Mercator, 256 px tiles.
public enum TileMath {
    public static let tile = 256
    public static let minZoom = 7
    public static let maxZoom = 13            // the chart's native maximum (core.js TILE.maxNativeZoom)
    // Satellite imagery has detail far below the charts' last level: runways, taxiways, fields.
    // It is fetched live, never ahead (ChartLayer.prefetchable), so the deeper levels cost nothing
    // until the crown asks for them. 17 is what the phone's opened-out satellite preview uses.
    public static let satelliteMaxZoom = 17
    public static func maxZoom(for layer: String) -> Int { layer == ChartLayer.satellite ? satelliteMaxZoom : maxZoom }
    public static let minPrefetchZoom = 8
    public static let maxPrefetchZoom = 13    // the crown zooms in to 1 NM
    public static let fallbackLevels = 3
    static let mPerPxZ0 = 156543.03392804097  // equator, zoom 0
    static let mPerNm = 1852.0

    public static func worldPx(lat: Double, lng: Double, z: Int) -> (x: Double, y: Double) {
        let n = Double(tile) * pow(2, Double(z))
        let la = lat * .pi / 180
        return ((lng + 180) / 360 * n, (1 - log(tan(la) + 1 / cos(la)) / .pi) / 2 * n)
    }

    public static func tileAt(lat: Double, lng: Double, z: Int, layer: String = ChartLayer.defaultLayer) -> TileKey {
        let p = worldPx(lat: lat, lng: lng, z: z)
        return TileKey(z: z, x: Int(floor(p.x / Double(tile))), y: Int(floor(p.y / Double(tile))), layer: layer)
    }

    // The lat/lng of tile (x, y)'s top-left corner (x+1 / y+1 give the other corners).
    public static func cornerLatLng(z: Int, x: Int, y: Int) -> LatLng {
        let n = pow(2, Double(z))
        let lng = Double(x) / n * 360 - 180
        let lat = atan(sinh(.pi * (1 - 2 * Double(y) / n))) * 180 / .pi
        return LatLng(lat: lat, lng: lng)
    }

    // The tile `up` zoom levels coarser that contains this one.
    public static func ancestor(_ k: TileKey, up: Int) -> TileKey {
        TileKey(z: k.z - up, x: k.x >> up, y: k.y >> up, layer: k.layer)
    }

    // Which piece of that ancestor (left, top, size, in its pixels) covers the same ground as k.
    public static func pieceOf(_ k: TileKey, up: Int, parentPx: Int) -> (left: Double, top: Double, size: Double) {
        let size = Double(parentPx) / Double(1 << up)
        let mask = (1 << up) - 1
        return (Double(k.x & mask) * size, Double(k.y & mask) * size, size)
    }

    // The coarser tiles that can stand in while these arrive.
    public static func fallbacks(_ keys: Set<TileKey>) -> Set<TileKey> {
        var out = Set<TileKey>()
        for k in keys { for up in 1...fallbackLevels where k.z - up >= minZoom { out.insert(ancestor(k, up: up)) } }
        return out
    }

    // Nautical miles covered by one world pixel at this latitude and zoom.
    public static func nmPerWorldPx(lat: Double, z: Int) -> Double {
        mPerPxZ0 * cos(lat * .pi / 180) / pow(2, Double(z)) / mPerNm
    }

    // The zoom whose tiles come closest to their own size at the map's scale. tileScale: how many
    // screen units one tile pixel takes.
    public static func zoomFor(pxPerNm: Double, lat: Double, tileScale: Double = 1, layer: String = ChartLayer.defaultLayer) -> Int {
        let zf = log2(max(pxPerNm / max(tileScale, 0.1), 1e-9) * nmPerWorldPx(lat: lat, z: 0))
        return min(max(Int(zf.rounded()), minZoom), maxZoom(for: layer))
    }

    // The tiles covering a square of +-radius world pixels around a point.
    public static func tilesAround(lat: Double, lng: Double, z: Int, radiusWorldPx r: Double, layer: String = ChartLayer.defaultLayer) -> Set<TileKey> {
        let c = worldPx(lat: lat, lng: lng, z: z)
        let last = (1 << z) - 1
        let t = Double(tile)
        let x0 = Int(floor((c.x - r) / t)), x1 = Int(floor((c.x + r) / t))
        let y0 = min(max(Int(floor((c.y - r) / t)), 0), last), y1 = min(max(Int(floor((c.y + r) / t)), 0), last)
        var out = Set<TileKey>()
        for x in x0...x1 { for y in y0...y1 { out.insert(TileKey(z: z, x: x, y: y, layer: layer)) } }
        return out
    }

    // The tiles along a route, +-halfWidth either side of each leg: what to fetch before flight.
    public static func corridor(_ points: [RouteState.Point], z: Int, halfWidthNm: Double, layer: String = ChartLayer.defaultLayer) -> Set<TileKey> {
        var out = Set<TileKey>()
        guard let first = points.first else { return out }
        let r = halfWidthNm / nmPerWorldPx(lat: first.lat, z: z)
        let stepNm = Double(tile) * nmPerWorldPx(lat: first.lat, z: z) / 2      // half a tile between samples
        for p in points { out.formUnion(tilesAround(lat: p.lat, lng: p.lng, z: z, radiusWorldPx: r, layer: layer)) }
        for i in 0..<max(points.count - 1, 0) {
            let a = points[i], b = points[i + 1]
            let d = hypot((b.lat - a.lat) * 60, (b.lng - a.lng) * 60 * cos(a.lat * .pi / 180))
            let n = Int(d / stepNm)
            guard n >= 1 else { continue }
            for k in 1...n {
                let f = Double(k) / Double(n + 1)
                out.formUnion(tilesAround(lat: a.lat + (b.lat - a.lat) * f, lng: a.lng + (b.lng - a.lng) * f, z: z, radiusWorldPx: r, layer: layer))
            }
        }
        return out
    }
}

// Lat/lng -> watch-face points: centred on the aircraft, rotated so the track points up (north-up
// when there is no track, or when asked). Flat-earth around the centre -- exact enough at the few
// tens of miles a watch face shows.
public struct MapProjection {
    let centerLat: Double, centerLng: Double
    let pxPerNm: Double, cx: Double, cy: Double
    let cosLat: Double, cr: Double, sr: Double

    public init(centerLat: Double, centerLng: Double, trackTrue: Int?, pxPerNm: Double, cx: Double, cy: Double, northUp: Bool = false) {
        self.centerLat = centerLat; self.centerLng = centerLng
        self.pxPerNm = pxPerNm; self.cx = cx; self.cy = cy
        cosLat = cos(centerLat * .pi / 180)
        let rot = (northUp ? 0 : Double(trackTrue ?? 0)) * .pi / 180
        cr = cos(rot); sr = sin(rot)
    }

    public func toScreen(lat: Double, lng: Double) -> (x: Double, y: Double) {
        let northNm = (lat - centerLat) * 60
        let eastNm = (lng - centerLng) * 60 * cosLat
        let x = eastNm * cr - northNm * sr
        let y = eastNm * sr + northNm * cr
        return (cx + x * pxPerNm, cy - y * pxPerNm)
    }

    public func toLatLng(x: Double, y: Double) -> LatLng {
        let sx = (x - cx) / pxPerNm, sy = -(y - cy) / pxPerNm
        let eastNm = sx * cr + sy * sr
        let northNm = -sx * sr + sy * cr
        return LatLng(lat: centerLat + northNm / 60, lng: centerLng + eastNm / (60 * cosLat))
    }

    // The centre after the finger moved the map by (dx, dy): what was under the opposite offset.
    public func panned(dx: Double, dy: Double) -> LatLng { toLatLng(x: cx - dx, y: cy - dy) }

    static let fit = 0.7               // the next waypoint sits at 70% of the radius, clear of the labels
    static let minRangeNm = 2.0, maxRangeNm = 50.0, defaultRangeNm = 10.0
    static let crownMinNm = 1.0, crownMaxNm = 80.0
    // Satellite: the crown goes on in to a tenth of a mile -- about 300 m across the face, level-16
    // imagery, a runway's markings and the taxiways.
    static let satelliteCrownMinNm = 0.1
    public static func crownMinNm(for layer: String) -> Double { layer == ChartLayer.satellite ? satelliteCrownMinNm : crownMinNm }
    // A range the crown set on satellite, kept after switching to a chart: no closer than that chart goes.
    public static func rangeFor(_ rangeNm: Double?, layer: String) -> Double? { rangeNm.map { max($0, crownMinNm(for: layer)) } }
    static let crownPxPerDoubling = 120.0
    static let rangeSteps = [5.0, 10.0, 20.0]

    // The range button: automatic -> 5 -> 10 -> 20 NM -> automatic; from a crown zoom between
    // steps, the next step above it.
    public static func nextRange(_ current: Double?) -> Double? {
        guard let c = current else { return rangeSteps.first }
        return rangeSteps.first { $0 > c + 1e-9 }
    }

    // The buttons show this long after the last touch, then fade so the chart fills the face;
    // always with VoiceOver on (a hidden button cannot be found).
    public static let controlsMs: Int64 = 3_000
    public static func controlsShown(lastTouchAt: Int64, now: Int64, voiceOver: Bool) -> Bool {
        voiceOver || now - lastTouchAt < controlsMs
    }

    // The aircraft symbol's turn: none when the map turns with the track, its track when north-up.
    public static func ownshipRotation(trackTrue: Int?, northUp: Bool) -> Double {
        northUp ? Double(trackTrue ?? 0) : 0
    }

    public static func autoRangeNm(_ distNm: Double?) -> Double {
        min(max(distNm ?? defaultRangeNm, minRangeNm), maxRangeNm)
    }

    // The crown turned by scrollPx (positive = up): up zooms in, down zooms out.
    public static func crownZoom(_ rangeNm: Double, scrollPx: Double, layer: String = ChartLayer.defaultLayer) -> Double {
        min(max(rangeNm * pow(2, -scrollPx / crownPxPerDoubling), crownMinNm(for: layer)), crownMaxNm)
    }

    // A double tap on the map zooms in one step: half the range, within the crown's limits.
    // (watchOS has no pinch: one finger at a time.)
    public static func doubleTapZoom(_ rangeNm: Double, layer: String = ChartLayer.defaultLayer) -> Double {
        min(max(rangeNm / 2, crownMinNm(for: layer)), crownMaxNm)
    }

    public static func pxPerNmForRange(_ rangeNm: Double, radiusPx: Double) -> Double { radiusPx * fit / rangeNm }
    public static func pxPerNmFor(distNm: Double?, radiusPx: Double) -> Double {
        pxPerNmForRange(autoRangeNm(distNm), radiusPx: radiusPx)
    }
}

// What the map is centred on and how it is turned. trackTrue nil = north up. ownship: an aircraft
// to draw at (ownLat, ownLng) -- not necessarily the centre once the map was dragged.
public struct MapSubject: Equatable {
    public var lat: Double, lng: Double
    public var trackTrue: Int?
    public var ownship: Bool
    public var ownLat: Double?, ownLng: Double?
}

// A position from the watch's own GPS (used only while the phone sends none).
public struct OwnFix: Equatable {
    public var lat: Double, lng: Double
    public var trkTrue: Int?, gs: Int?, alt: Int?
    public var at: Int64
    public init(lat: Double, lng: Double, trkTrue: Int?, gs: Int?, alt: Int?, at: Int64) {
        self.lat = lat; self.lng = lng; self.trkTrue = trkTrue; self.gs = gs; self.alt = alt; self.at = at
    }

    // From CoreLocation's units (degrees, m/s, metres; -1 = not known). A track only above 1.5 m/s:
    // a standing watch's course is noise (as the Pixel Watch app's OwnLocation.kt).
    public static func from(lat: Double, lng: Double, courseDeg: Double, speedMps: Double, altitudeM: Double,
                            altitudeValid: Bool, at: Int64) -> OwnFix {
        let moving = speedMps > 1.5 && courseDeg >= 0
        return OwnFix(lat: lat, lng: lng,
                      trkTrue: moving ? Int(courseDeg.rounded()) % 360 : nil,
                      gs: speedMps >= 0 ? Int((speedMps * 1.943844).rounded()) : nil,
                      alt: altitudeValid ? Int((altitudeM * 3.28084).rounded()) : nil,
                      at: at)
    }

    // The watch's own fix counts only while the phone sends no live position, and only while fresh.
    public static let freshMs: Int64 = 10_000
    public static func usable(_ f: OwnFix?, phoneLive: Bool, now: Int64) -> Bool {
        guard let f, !phoneLive else { return false }
        return now - f.at < freshMs
    }
}

// The phone's live position first, else the watch's own GPS, else browsing (north up, no
// aircraft) from the last known position or the route's start. pan: a centre set by dragging.
public func mapSubject(live: NavState?, own: OwnFix? = nil, lastKnown: NavState?, route: RouteState?, pan: LatLng?) -> MapSubject? {
    var base: MapSubject
    if let l = live, let lat = l.lat, let lng = l.lng {
        base = MapSubject(lat: lat, lng: lng, trackTrue: l.trkTrue, ownship: true, ownLat: lat, ownLng: lng)
    } else if let o = own {
        base = MapSubject(lat: o.lat, lng: o.lng, trackTrue: o.trkTrue, ownship: true, ownLat: o.lat, ownLng: o.lng)
    } else if let k = lastKnown, let lat = k.lat, let lng = k.lng {
        base = MapSubject(lat: lat, lng: lng, trackTrue: nil, ownship: false)
    } else if let p = route?.points.first {
        base = MapSubject(lat: p.lat, lng: p.lng, trackTrue: nil, ownship: false)
    } else if let p = pan {
        base = MapSubject(lat: p.lat, lng: p.lng, trackTrue: nil, ownship: false)
    } else {
        return nil
    }
    if let p = pan { base.lat = p.lat; base.lng = p.lng }
    return base
}
