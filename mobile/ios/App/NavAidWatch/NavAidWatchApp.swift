import SwiftUI
import WatchKit
import WatchConnectivity
import CoreLocation
import WidgetKit
import NavAidWatchKit

// NavAid on the Apple Watch, fed by NavAid on the paired iPhone (the NavAidWear plugin in
// App/AppDelegate.swift, sending what docs/app/wear.js works out). The watch works nothing out
// itself. A port of the Pixel Watch app (mobile/android/wear): five pages -- the next-waypoint
// card, the map, the course needle, the radio / weather / flight times, and the nearest fields
// (Divert) -- with the phone's alerts as a buzz and a banner over them.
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
    // The watch dimmed (Always On). During a flight the card shows, dimmed, over the pages.
    @Environment(\.isLuminanceReduced) private var dimmed
    @AppStorage("keepOnHintShown") private var keepOnHintShown = false
    @State private var page = Pages.start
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
    @State private var divertTo: Extras.Field?
    @State private var note: (text: String, at: Date)?

    var body: some View {
        // The pages fill the whole screen (a page inside the safe area left black strips above and
        // below the map); the safe area is read here and handed to them, so the card and the map's
        // labels and buttons stay clear of the clock.
        GeometryReader { outer in
        let inset = outer.safeAreaInsets
        // Re-read every second: the ETE counts down, a quiet phone turns "late" then "no data",
        // and the map's buttons fade.
        TimelineView(.periodic(from: .now, by: 1)) { ctx in
            let phoneView = store.view(at: ctx.date)
            // The phone's picture, else the watch's own on its GPS (WatchNav), else the message.
            let view = shown(phoneView, at: ctx.date)
            TabView(selection: $page) {
                map(view, phoneView: phoneView, now: ctx.date, inset: inset).tag(Pages.map)
                CardView(view: view, magnetic: trackMagnetic, onToggleMagnetic: { trackMagnetic.toggle() }).padding(inset).tag(Pages.card)
                CdiView(view: view).padding(inset).tag(Pages.cdi)
                InfoView(view: view).padding(inset).tag(Pages.info)
                NearestView(view: view, onPick: { divertTo = $0 }).padding(inset).tag(Pages.nearest)
            }
            .tabViewStyle(.page)
            .ignoresSafeArea()
            .overlay(alignment: .top) {
                // The phone's latest alert, for a few seconds after it came.
                let nowMs = Int64(ctx.date.timeIntervalSince1970 * 1000)
                if let a = view.liveNav?.extras.alert, Alerts.bannerShown(a, now: nowMs), divertTo == nil {
                    AlertBanner(alert: a).padding(.top, inset.top + 2).padding(.horizontal, 10)
                }
            }
            .overlay {
                // Always On during a flight: the next-waypoint card (track, speed and altitude with
                // no route), dimmed, no chart imagery.
                if dimmed && stayOn(view) {
                    Color.black.ignoresSafeArea().overlay(
                        CardView(view: view, magnetic: trackMagnetic).padding(inset).opacity(0.7))
                }
            }
            .overlay(alignment: .bottom) {
                if let n = note, ctx.date.timeIntervalSince(n.at) < (n.text == L10n.device.keepOnHint ? 10 : 4) {
                    Text(n.text).font(.system(size: 13)).foregroundColor(.white).multilineTextAlignment(.center).padding(.horizontal, 10).padding(.vertical, 6)
                        .background(RoundedRectangle(cornerRadius: 12).fill(Color(white: 0.18)))
                        .padding(.bottom, inset.bottom + 4)
                }
            }
            .overlay {
                if let f = divertTo {
                    DivertConfirm(field: f, onGo: {
                        divertTo = nil
                        let l = L10n.device
                        note = (store.sendCommand(Alerts.directJson(f.icao)) ? l.sentToPhone : l.phoneUnreachable, Date())
                        withAnimation { page = Pages.card }
                    }, onCancel: { divertTo = nil })
                }
            }
            // The watch's own GPS only while the app is on screen and the phone sends no live
            // position: it costs the watch's battery.
            .onChange(of: gpsWanted(phoneView), initial: true) { _, want in want ? ownLocation.start() : ownLocation.stop() }
            // The first flight: how to keep NavAid on screen past watchOS's 2 minutes.
            .onChange(of: stayOn(view), initial: true) { _, flying in
                if flying && !keepOnHintShown { keepOnHintShown = true; note = (L10n.device.keepOnHint, Date()) }
            }
        }
        }
        // NavAid's logo with the plane circling it as the app opens (NavAidWatchKit OpeningOverlay),
        // as on the Pixel Watch; the map is already drawn beneath.
        .overlay { OpeningOverlay() }
        .onChange(of: scenePhase) { _, phase in
            if phase != .active { ownLocation.stop() } else {
                store.startedAt = Int64(Date().timeIntervalSince1970 * 1000)
                ownLocation.once()
            }
        }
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

    // The watch navigating on its own GPS while the phone sends no position: the card, the needle and
    // the pages from the route the phone sent -- the figures the phone would send.
    private func shown(_ phoneView: WatchView, at date: Date) -> WatchView {
        let nowMs = Int64(date.timeIntervalSince1970 * 1000)
        guard !phoneLive(phoneView) else { return phoneView }
        let hasFix = OwnFix.usable(ownLocation.fix, phoneLive: false, now: nowMs)
        if hasFix, let n = store.local(own: ownLocation.fix) { return .live(n, ageSec: nil, now: nowMs) }
        return withOwnGps(phoneView, allowed: !ownLocation.refused, hasFix: hasFix, sinceStartMs: nowMs - store.startedAt)
    }

    private func map(_ view: WatchView, phoneView: WatchView, now: Date, inset: EdgeInsets) -> some View {
        let nowMs = Int64(now.timeIntervalSince1970 * 1000)
        let own = OwnFix.usable(ownLocation.fix, phoneLive: phoneLive(phoneView), now: nowMs) ? ownLocation.fix : nil
        let layer = ChartLayer.effective(choice: layerChoice.isEmpty ? nil : layerChoice, route: store.route)
        let shown = MapProjection.controlsShown(lastTouchAt: Int64(lastTouch.timeIntervalSince1970 * 1000),
                                                now: Int64(now.timeIntervalSince1970 * 1000), voiceOver: false)
        return MapView(view: view, route: store.route, lastKnown: store.nav, own: own, tiles: tiles, tilesVersion: tiles.version,
                       rangeNm: rangeNm, pan: pan, northUp: northUp, layer: layer, controlsShown: shown, safeInsets: inset,
                       onTouch: touch,
                       onPan: { pan = $0 },
                       onRecenter: { pan = nil; touch() },
                       onCard: { withAnimation { page = Pages.card } },
                       onLayers: { picking = true },
                       onRange: { rangeNm = MapProjection.nextRange(rangeNm) },
                       onZoomIn: {
                           let base = MapProjection.rangeFor(rangeNm, layer: layer) ?? MapProjection.autoRangeNm(view.liveNav?.next?.distNm)
                           rangeNm = MapProjection.doubleTapZoom(base, layer: layer)
                       },
                       onToggleOrientation: { northUp.toggle() },
                       magnetic: trackMagnetic, onToggleMagnetic: { trackMagnetic.toggle() },
                       onNext: { withAnimation { page = Pages.card } })
            // The crown zooms: up in, down out, from whatever range is showing.
            .focusable(page == Pages.map)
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

    // The pilot said no, or may not: the watch will have no position of its own.
    var refused: Bool { manager.authorizationStatus == .denied || manager.authorizationStatus == .restricted }

    func start() {
        wanted = true
        guard !running else { return }
        switch manager.authorizationStatus {
        case .notDetermined: manager.requestWhenInUseAuthorization()   // started once granted
        case .authorizedWhenInUse, .authorizedAlways: running = true; manager.startUpdatingLocation()
        default: break                                                  // refused: browsing instead
        }
    }

    // One position when the app opens, for the QNH on the face, if NavAid may use the location.
    func once() {
        let st = manager.authorizationStatus
        if st == .authorizedWhenInUse || st == .authorizedAlways { manager.requestLocation() }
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
        // Where the watch is, for its own QNH on the face (QnhStore).
        if let g = UserDefaults(suiteName: HomeWidgetStore.group) {
            QnhStore(defaults: g).saveFix(lat: l.coordinate.latitude, lng: l.coordinate.longitude,
                                          at: Int64(l.timestamp.timeIntervalSince1970 * 1000))
        }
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
    // The last alert buzzed, so each buzzes once (kept across launches).
    private var lastAlertId: Int64? {
        get { saved.object(forKey: "lastAlertId") as? Int64 }
        set { saved.set(newValue, forKey: "lastAlertId") }
    }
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

    // When the app came on screen (again): the start of the wait for the phone's first message,
    // shown as NavAid's logo for up to startGraceMs, not "No data from phone".
    var startedAt: Int64 = Int64(Date().timeIntervalSince1970 * 1000)

    func view(at date: Date) -> WatchView {
        viewOf(nav, receivedAt: receivedAt, now: Int64(date.timeIntervalSince1970 * 1000), startedAt: startedAt)
    }

    // The watch's own navigation (WatchNav), worked out once per watch fix; this flight is kept
    // across launches. Its alerts buzz as the phone's do (once per id).
    private let tracker: WatchNav.Tracker = {
        let t = WatchNav.Tracker()
        t.restoreFlight(UserDefaults.standard.string(forKey: "flight"))
        return t
    }()
    private var localCache: (at: Int64, nav: NavState?)?
    func local(own: OwnFix?) -> NavState? {
        guard let own else { return nil }
        if let c = localCache, c.at == own.at { return c.nav }
        let made: NavState?
        if let r = route, let rn = r.nav, r.points.count >= 2 { made = WatchNav.step(r, rn, own, now: own.at, tracker) }
        else { made = WatchNav.free(route?.nav, magVar: nav?.magVar, own, now: own.at, tracker) }   // no route: only in the air
        localCache = (own.at, made)
        saved.set(tracker.flightJson(), forKey: "flight")
        guard let n = made else { return nil }
        let now = Int64(Date().timeIntervalSince1970 * 1000)
        DispatchQueue.main.async { self.buzz(n.extras.alert, now: now) }
        return n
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
        // The home-base summary for the complication (NavAidWatchWidgets): kept in the App Group,
        // where the widget extension reads it, and redrawn only when it changed.
        if let json = d["home"] as? String, json != UserDefaults(suiteName: HomeWidgetStore.group)?.string(forKey: HomeWidgetStore.key) {
            HomeWidgetStore.write(json)
            WidgetCenter.shared.reloadAllTimelines()
        }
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
            // Where the watch is, for its own QNH on the face once the iPhone goes quiet.
            if n.fix, let lat = n.lat, let lng = n.lng, let g = UserDefaults(suiteName: HomeWidgetStore.group) {
                QnhStore(defaults: g).saveFix(lat: lat, lng: lng, at: now)
            }
            self.buzz(n.extras.alert, now: now)
            // The complication's in-flight view (NavAidWatchWidgets), reloaded only when what it
            // shows changes: watchOS rations reloads, and it counts the ETE down by itself.
            let group = UserDefaults(suiteName: HomeWidgetStore.group)
            let shown = WatchFlight.parse(group?.string(forKey: WatchFlight.key))
            let flight = WatchFlight.of(n, receivedAt: at, now: now)
            if WatchFlight.needsReload(from: shown, to: flight) {
                group?.set(flight?.json, forKey: WatchFlight.key)
                WidgetCenter.shared.reloadAllTimelines()
            }
        }
    }

    // A new alert from the phone (docs/app/watch-extras.js): warnings tap harder than reminders.
    private func buzz(_ a: Extras.Alert?, now: Int64) {
        guard let a = a, Alerts.shouldBuzz(a, lastId: lastAlertId, now: now) else { return }
        lastAlertId = a.id
        let d = WKInterfaceDevice.current()
        if Alerts.urgent(a) {
            d.play(.failure)
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { d.play(.failure) }
        } else {
            d.play(.notification)
        }
    }

    // A command for the phone (the Nearest page's Divert): at once while the iPhone is reachable,
    // else queued for when it is. false: no session at all.
    func sendCommand(_ json: String) -> Bool {
        guard WCSession.isSupported(), WCSession.default.activationState == .activated, !json.isEmpty else { return false }
        let s = WCSession.default
        if s.isReachable {
            s.sendMessage(["cmd": json], replyHandler: nil, errorHandler: { _ in s.transferUserInfo(["cmd": json]) })
        } else {
            s.transferUserInfo(["cmd": json])
        }
        return true
    }
}
