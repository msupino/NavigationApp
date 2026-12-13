import SwiftUI
import WatchConnectivity
import NavAidWatchKit

// NavAid on the Apple Watch: the next-waypoint card, fed by NavAid on the paired iPhone (the
// NavAidWear plugin in App/AppDelegate.swift, sending what docs/app/wear.js works out). The watch
// works nothing out itself. Step 1 of the port of the Pixel Watch app (mobile/android/wear):
// the card; the complication and the map follow.
@main
struct NavAidWatchApp: App {
    @StateObject private var store = NavStore()

    var body: some Scene {
        WindowGroup {
            // Re-read every second: the ETE counts down and a quiet phone turns into "late", then
            // "no data", without a new message.
            TimelineView(.periodic(from: .now, by: 1)) { ctx in
                CardView(view: store.view(at: ctx.date))
            }
        }
    }
}

// The latest picture from the phone. The iPhone sends it two ways (WatchConnectivity): a message
// when the watch app is open and reachable (at once), and the application context, which the
// system delivers when it can -- the newest wins. The last one is kept, so the card has something
// to show (dimmed, with its age) the moment the app opens.
final class NavStore: NSObject, ObservableObject, WCSessionDelegate {
    @Published private(set) var nav: NavState?
    @Published private(set) var receivedAt: Int64 = 0
    private let saved = UserDefaults.standard

    override init() {
        super.init()
        if let json = saved.string(forKey: "nav"), let n = NavState.parse(json) {
            nav = n
            receivedAt = Int64(saved.double(forKey: "navAt"))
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
