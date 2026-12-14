// The Live Activity's data (lock screen + Dynamic Island), shared by the app, which starts and
// updates it (NavAidLiveActivityPlugin in AppDelegate.swift), and the widget extension, which
// draws it (NavAidWidgets/NavAidLiveActivity.swift). Every figure comes from the same nav message
// the watch gets (docs/app/wear.js navMessage), so the lock screen, the wrist and the map agree.
//
// ActivityKit caps an activity's data at 4 KB: the route travels as at most MAX_ROUTE_POINTS
// lat/lng pairs (Float), enough for the sketch; no chart tiles.
import Foundation
#if canImport(ActivityKit)
import ActivityKit

@available(iOS 16.1, *)
public struct NavAidActivityAttributes: ActivityAttributes {
    public struct ContentState: Codable, Hashable {
        public var fix: Bool
        public var offRoute: Bool
        public var count: Int
        public var nextIdx: Int?
        public var nextName: String?
        public var distNm: Double?
        public var brgMag: Int?
        public var eta: Date?
        public var destName: String?
        public var destDistNm: Double?
        public var destEta: Date?
        public var gs: Int?
        public var alt: Int?
        public var trkMag: Int?
        public var lat: Double?
        public var lng: Double?
        /// The route's waypoints, flattened [lat0, lng0, lat1, lng1, ...].
        public var route: [Float]

        public init(fix: Bool, offRoute: Bool, count: Int, nextIdx: Int?, nextName: String?,
                    distNm: Double?, brgMag: Int?, eta: Date?, destName: String?, destDistNm: Double?,
                    destEta: Date?, gs: Int?, alt: Int?, trkMag: Int?, lat: Double?, lng: Double?,
                    route: [Float]) {
            self.fix = fix; self.offRoute = offRoute; self.count = count; self.nextIdx = nextIdx
            self.nextName = nextName; self.distNm = distNm; self.brgMag = brgMag; self.eta = eta
            self.destName = destName; self.destDistNm = destDistNm; self.destEta = destEta
            self.gs = gs; self.alt = alt; self.trkMag = trkMag; self.lat = lat; self.lng = lng
            self.route = route
        }
    }

    public static let MAX_ROUTE_POINTS = 60

    public var title: String
    public init(title: String) { self.title = title }
}
#endif
