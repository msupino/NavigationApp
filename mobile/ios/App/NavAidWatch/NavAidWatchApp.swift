import SwiftUI
import WatchConnectivity
import CoreLocation
import NavAidWatchKit

// NavAid on the Apple Watch, fed by NavAid on the paired iPhone (the NavAidWear plugin in
// App/AppDelegate.swift, sending what docs/app/wear.js works out). The watch works nothing out
// itself. A port of the Pixel Watch app (mobile/android/wear): two pages, the next-waypoint card
// and the map.
@main
struct NavAidWatchApp: App {
    @StateObject private var store = NavStore()
    @StateObject private var tiles = TileStore.appStore()
    @StateObject private var ownLocation = OwnLocation()

    var body: some Scene {
        WindowGroup {
            WatchRoot(store: store, tiles: tiles, ownLocation: ownLocation)
                .onAppear { store.onRoute = { tiles.prefetch($0) }; if let r = store.route { tiles.prefetch(r) } }
        }
    }
}

struct WatchRoot: View {
    @ObservedObject var store: NavStore
    @ObservedObject var tiles: TileStore
    @ObservedObject var ownLocation: OwnLocation
    @Environment(\.scenePhase) private var scenePhase
    @State private var page = 0
    @State private var rangeNm: Double?
    @State private var pan: LatLng?
    @AppStorage("northUp") private var northUp = false
    // The map's track in magnetic (default, as the phone) or true; a tap on it switches.
    @AppStorage("trackMagnetic") private var trackMagnetic = true
    // The watch's own chart (a phone layer name); empty = as on the phone.
    @AppStorage("layerChoice") private var layerChoice = ""
    @State private var picking = false
    @State private var lastTouch = Date()
    @State private var crown = 0.0

    var body: some View {
        // The pages fill the whole screen (a page inside the safe area left black strips above and
        // below the map); the safe area is read here and handed to them, so the card and the map's
        // labels and buttons stay clear of the clock.
        GeometryReader { outer in
        let inset = outer.safeAreaInsets
        // Re-read every second: the ETE counts down, a quiet phone turns "late" then "no data",
        // and the map's buttons fade.
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let view = store.view(at: ctx.date)
            TabView(selection: $page) {
                CardView(view: view, magnetic: trackMagnetic, onToggleMagnetic: { trackMagnetic.toggle() }).padding(inset).tag(0)
                map(view, now: ctx.date, inset: inset).tag(1)
            }
            .tabViewStyle(.page)
            .ignoresSafeArea()
            // The watch's own GPS only while the app is on screen and the phone sends no live
            // position: it costs the watch's battery.
            .onChange(of: gpsWanted(view), initial: true) { _, want in want ? ownLocation.start() : ownLocation.stop() }
        }
        }
        .onChange(of: scenePhase) { _, phase in if phase != .active { ownLocation.stop() } }
        .sheet(isPresented: $picking) {
            LayerPicker(choice: layerChoice.isEmpty ? nil : layerChoice) { pick in
                layerChoice = pick ?? ""
                picking = false
                touch()
            }
        }
    }

    private func phoneLive(_ view: WatchView) -> Bool {
        if case let .live(nav, age, _) = view, age == nil, nav.lat != nil { return true }
        return false
    }

    private func gpsWanted(_ view: WatchView) -> Bool { scenePhase == .active && !phoneLive(view) }

    private func map(_ view: WatchView, now: Date, inset: EdgeInsets) -> some View {
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        let own = OwnFix.usable(ownLocation.fix, phoneLive: phoneLive(view), now: nowMs) ? ownLocation.fix : nil
        let layer = ChartLayer.effective(choice: layerChoice.isEmpty ? nil : layerChoice, route: store.route)
        let shown = MapProjection.controlsShown(lastTouchAt: Int64(lastTouch.timeIntervalSince1970 * 1000),
                                                now: Int64(now.timeIntervalSince1970 * 1000), voiceOver: false)
        return MapView(view: view, route: store.route, lastKnown: store.nav, own: own, tiles: tiles, tilesVersion: tiles.version,
                       rangeNm: rangeNm, pan: pan, northUp: northUp, layer: layer, controlsShown: shown, safeInsets: inset,
                       onTouch: touch,
                       onPan: { pan = $0 },
                       onRecenter: { pan = nil; touch() },
                       onCard: { withAnimation { page = 0 } },
                       onLayers: { picking = true },
                       onRange: { rangeNm = MapProjection.nextRange(rangeNm) },
                       onZoomIn: {
                           let base = MapProjection.rangeFor(rangeNm, layer: layer) ?? MapProjection.autoRangeNm(view.liveNav?.next?.distNm)
                           rangeNm = MapProjection.doubleTapZoom(base, layer: layer)
                       },
                       onToggleOrientation: { northUp.toggle() },
                       magnetic: trackMagnetic, onToggleMagnetic: { trackMagnetic.toggle() })
            // The crown zooms: up in, down out, from whatever range is showing.
            .focusable(page == 1)
            .digitalCrownRotation($crown, from: -1_000_000, through: 1_000_000, sensitivity: .medium,
                                  isContinuous: true, isHapticFeedbackEnabled: false)
            .onChange(of: crown) { old, new in
                let layer = ChartLayer.effective(choice: layerChoice.isEmpty ? nil : layerChoice, route: store.route)
                let base = MapProjection.rangeFor(rangeNm, layer: layer) ?? MapProjection.autoRangeNm(store.view(at: Date()).liveNav?.next?.distNm)
                rangeNm = MapProjection.crownZoom(base, scrollPx: (new - old) * 20, layer: layer)
                touch()
            }
    }

    private func touch() { lastTouch = Date() }
}

extension WatchView {
    var liveNav: NavState? {
        if case let .live(nav, _, _) = self { return nav }
        return nil
    }
}

// The watch's own GPS, for the map while the phone sends no position (the Pixel Watch app's
// OwnLocation.kt). Runs only while asked; permission asked the first time it is needed.
final class OwnLocation: NSObject, ObservableObject, CLLocationManagerDelegate {
    @Published private(set) var fix: OwnFix?
    private let manager = CLLocationManager()
    private var running = false
    private var wanted = false

    override init() {
        super.init()
        manager.delegate = self
        manager.desiredAccuracy = kCLLocationAccuracyBest
    }

    func start() {
        wanted = true
        guard !running else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()   // started once granted
        case .authorizedWhenInUse, .authorizedAlways: running = true; manager.startUpdatingLocation()
        default: break                                                  // refused: browsing instead
        }
    }

    func stop() {
        wanted = false
        guard running else { return }
        running = false
        manager.stopUpdatingLocation()
    }

    func locationManagerDidChangeAuthorization(_ m: CLLocationManager) {
        // Called at launch too: start only if the map asked for it.
        if wanted, !running, m.authorizationStatus == .authorizedWhenInUse || m.authorizationStatus == .authorizedAlways {
            running = true; m.startUpdatingLocation()
        }
    }

    func locationManager(_ m: CLLocationManager, didUpdateLocations locs: [CLLocation]) {
        guard let l = locs.last, l.horizontalAccuracy >= 0 else { return }
        fix = OwnFix.from(lat: l.coordinate.latitude, lng: l.coordinate.longitude, courseDeg: l.course,
                          speedMps: l.speed, altitudeM: l.altitude, altitudeValid: l.verticalAccuracy >= 0,
                          at: Int64(l.timestamp.timeIntervalSince1970 * 1000))
    }

    func locationManager(_ m: CLLocationManager, didFailWithError error: Error) {}
}

// The latest picture and route from the phone. The iPhone sends them two ways (WatchConnectivity):
// a message when the watch app is open and reachable (at once), and the application context, which
// the system delivers when it can -- the newest wins. Both are kept, so the card and the map have
// something to show the moment the app opens.
final class NavStore: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var nav: NavState?
    @Published private(set) var receivedAt: Int64 = 0
    @Published private(set) var route: RouteState?
    var onRoute: ((RouteState) -> Void)?
    private var routeJson: String?
    private let saved = UserDefaults.standard

    override init() {
        super.init()
        if let json = saved.string(forKey: "nav"), let n = NavState.parse(json) {
            nav = n
            receivedAt = Int64(saved.double(forKey: "navAt"))
        }
        if let json = saved.string(forKey: "route"), let r = RouteState.parse(json) {
            route = r
            routeJson = json
        }
        if WCSession.isSupported() {
            WCSession.default.delegate = self
            WCSession.default.activate()
        }
    }

    func view(at date: Date) -> WatchView {
        viewOf(nav, receivedAt: receivedAt, now: Int64(date.timeIntervalSince1970 * 1000))
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        apply(session.receivedApplicationContext)
    }

    func session(_ session: WCSession, didReceiveApplicationContext context: [String: Any]) {
        apply(context)
    }

    func session(_ session: WCSession, didReceiveMessage message: [String: Any]) {
        apply(message)
    }

    private func apply(_ d: [String: Any]) {
        if let json = d["route"] as? String, let r = RouteState.parse(json) {
            DispatchQueue.main.async {
                guard json != self.routeJson else { return }
                self.routeJson = json
                self.route = r
                self.saved.set(json, forKey: "route")
                // Fetch the chart along it now, while the iPhone or Wi-Fi is in reach.
                self.onRoute?(r)
            }
        }
        guard let json = d["nav"] as? String, let n = NavState.parse(json) else { return }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        let at = NavState.receivedAt(sentAt: (d["navAt"] as? NSNumber)?.int64Value, now: now)
        DispatchQueue.main.async {
            // An older picture (a context delivered after a newer message) never replaces a newer one.
            guard at >= self.receivedAt else { return }
            self.nav = n
            self.receivedAt = at
            self.saved.set(json, forKey: "nav")
            self.saved.set(Double(at), forKey: "navAt")
        }
    }
}
