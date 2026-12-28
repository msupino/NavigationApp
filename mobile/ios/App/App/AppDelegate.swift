import UIKit
import Capacitor
import CapacitorBackgroundRunner
import Foundation
import Darwin
import CoreFoundation
import CoreMotion
import CoreLocation
import WebKit
import WatchConnectivity
import WidgetKit
import ActivityKit

@objc(XPlaneDiscoveryPlugin)
public class XPlaneDiscoveryPlugin: CAPPlugin, CAPBridgedPlugin {
    private static let maximumBridgeResponseBytes = 65_536
    public let identifier = "XPlaneDiscoveryPlugin"
    public let jsName = "XPlaneDiscovery"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "discover", returnType: CAPPluginReturnPromise)
    ]
    private var discoveryTask: Task<Void, Never>?

    private enum DiscoveryError: Error {
        case noWifi
        case subnetTooLarge
        case networkDenied
    }

    private enum ProbeResult {
        case found(String)
        case unavailable
        case networkDenied
    }

    @objc func discover(_ call: CAPPluginCall) {
        guard isTrustedProductionPage() else {
            call.reject("X-Plane discovery is available only on production NavAid", "UNTRUSTED_ORIGIN")
            return
        }
        discoveryTask?.cancel()
        discoveryTask = Task {
            do {
                if let found = try await findBridge() {
                    call.resolve([
                        "found": true,
                        "host": found,
                        "name": "X-Plane",
                        "bridgeUrl": "http://\(found):2020",
                        "source": "local-bridge-scan"
                    ])
                } else {
                    call.resolve(["found": false])
                }
            } catch DiscoveryError.noWifi {
                call.reject("Wi-Fi is unavailable", "NO_WIFI")
            } catch DiscoveryError.subnetTooLarge {
                call.reject("The Wi-Fi subnet is too large to scan safely", "SUBNET_TOO_LARGE")
            } catch DiscoveryError.networkDenied {
                call.reject("Local Network access is denied or unavailable", "LOCAL_NETWORK_DENIED")
            } catch {
                call.reject("X-Plane discovery failed", nil, error)
            }
        }
    }

    private func isTrustedProductionPage() -> Bool {
        guard let url = bridge?.webView?.url else { return false }
        return Self.isTrustedAppURL(url)
    }

    static func isTrustedAppURL(_ url: URL) -> Bool {
        guard url.port == nil, url.user == nil, url.password == nil else { return false }
        if url.scheme == "capacitor" && url.host == "localhost" {
            return url.path.isEmpty || url.path == "/" || url.path == "/index.html"
        }
        return url.scheme == "https" && url.host == "navaid.supino.org" &&
            (url.path.isEmpty || url.path == "/")
    }

    private func findBridge() async throws -> String? {
        guard let network = wifiNetwork() else { throw DiscoveryError.noWifi }
        let wildcard = ~network.mask
        guard wildcard > 1 else { return nil }
        guard wildcard <= 1_023 else { throw DiscoveryError.subnetTooLarge }
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 0.7
        config.timeoutIntervalForResource = config.timeoutIntervalForRequest
        config.waitsForConnectivity = false
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }

        let first = (network.address & network.mask) + 1
        let last = (network.address & network.mask) + wildcard - 1
        let candidates = (first...last).filter { $0 != network.address }
        var denied = false
        for start in stride(from: 0, to: candidates.count, by: 64) {
            if Task.isCancelled { return nil }
            let end = min(start + 64, candidates.count)
            let batch = await withTaskGroup(of: ProbeResult.self,
                                            returning: (String?, Bool).self, body: { group in
                for address in candidates[start..<end] {
                    guard let host = self.ipv4String(address) else { continue }
                    group.addTask { await self.probeBridge(host: host, session: session) }
                }
                var sawDenied = false
                for await result in group {
                    switch result {
                    case .found(let host):
                        group.cancelAll()
                        return (host, sawDenied)
                    case .networkDenied:
                        sawDenied = true
                    case .unavailable:
                        break
                    }
                }
                return (nil, sawDenied)
            })
            if let host = batch.0 { return host }
            denied = denied || batch.1
        }
        if denied { throw DiscoveryError.networkDenied }
        return nil
    }

    private func probeBridge(host: String, session: URLSession) async -> ProbeResult {
        guard let url = URL(string: "http://\(host):2020") else { return .unavailable }
        do {
            let (bytes, response) = try await session.bytes(from: url)
            guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
                  http.expectedContentLength <= Self.maximumBridgeResponseBytes else {
                return .unavailable
            }
            var data = Data()
            data.reserveCapacity(min(max(Int(http.expectedContentLength), 0),
                                     Self.maximumBridgeResponseBytes))
            for try await byte in bytes {
                guard data.count < Self.maximumBridgeResponseBytes else { return .unavailable }
                data.append(byte)
            }
            guard let json = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  validCoordinates(json) else { return .unavailable }
            return .found(host)
        } catch let error as URLError where error.code == .notConnectedToInternet ||
                                              error.code == .dataNotAllowed {
            return .networkDenied
        } catch {
            return .unavailable
        }
    }

    private func validCoordinates(_ json: [String: Any]) -> Bool {
        guard let latitude = json["latitude"] as? NSNumber,
              let longitude = json["longitude"] as? NSNumber,
              CFGetTypeID(latitude) != CFBooleanGetTypeID(),
              CFGetTypeID(longitude) != CFBooleanGetTypeID() else { return false }
        let lat = latitude.doubleValue
        let lng = longitude.doubleValue
        return lat.isFinite && lng.isFinite && (-90...90).contains(lat) &&
            (-180...180).contains(lng)
    }

    private func wifiNetwork() -> (address: UInt32, mask: UInt32)? {
        var list: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&list) == 0, let first = list else { return nil }
        defer { freeifaddrs(list) }
        var cursor: UnsafeMutablePointer<ifaddrs>? = first
        while let item = cursor {
            let interface = item.pointee
            if let addressPointer = interface.ifa_addr,
               let maskPointer = interface.ifa_netmask,
               addressPointer.pointee.sa_family == UInt8(AF_INET),
               String(cString: interface.ifa_name) == "en0" {
                let address = addressPointer.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                    UInt32(bigEndian: $0.pointee.sin_addr.s_addr)
                }
                let mask = maskPointer.withMemoryRebound(to: sockaddr_in.self, capacity: 1) {
                    UInt32(bigEndian: $0.pointee.sin_addr.s_addr)
                }
                return (address, mask)
            }
            cursor = interface.ifa_next
        }
        return nil
    }

    private func ipv4String(_ value: UInt32) -> String? {
        var address = in_addr(s_addr: value.bigEndian)
        var buffer = [CChar](repeating: 0, count: Int(INET_ADDRSTRLEN))
        guard inet_ntop(AF_INET, &address, &buffer, socklen_t(buffer.count)) != nil else { return nil }
        return String(cString: buffer)
    }

    deinit {
        discoveryTask?.cancel()
    }
}

// The iPhone/iPad pressure sensor, for the barometric readouts in docs/app/device-extras.js
// (pressure altitude, vertical speed). Same contract as the Android BarometerPlugin: isAvailable,
// start, stop, and a "pressure" event { hPa, t } about once a second. CMAltimeter reports kPa.
@objc(BarometerPlugin)
public class BarometerPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "BarometerPlugin"
    public let jsName = "Barometer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private let altimeter = CMAltimeter()
    private var running = false

    @objc func isAvailable(_ call: CAPPluginCall) {
        call.resolve(["available": CMAltimeter.isRelativeAltitudeAvailable()])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard CMAltimeter.isRelativeAltitudeAvailable() else {
            call.reject("No pressure sensor", "UNAVAILABLE"); return
        }
        if !running {
            running = true
            altimeter.startRelativeAltitudeUpdates(to: OperationQueue.main) { [weak self] data, _ in
                guard let self = self, let d = data else { return }
                self.notifyListeners("pressure", data: [
                    "hPa": d.pressure.doubleValue * 10.0,
                    "t": Date().timeIntervalSince1970 * 1000.0
                ])
            }
        }
        call.resolve()
    }

    @objc func stop(_ call: CAPPluginCall) {
        halt(); call.resolve()
    }

    private func halt() {
        if running { altimeter.stopRelativeAltitudeUpdates() }
        running = false
    }

    deinit { halt() }
}

// What iOS tells about a fix beyond the web Geolocation API, for the GPS details panel
// (docs/app/gps-status.js). iOS gives no satellite data to any app; this is what it does give:
// speed and course accuracy, and whether the fix comes from an external receiver (a Bluetooth
// GPS paired with the iPhone/iPad). A "quality" event per fix while started.
@objc(LocationQualityPlugin)
public class LocationQualityPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "LocationQualityPlugin"
    public let jsName = "LocationQuality"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private var manager: CLLocationManager?

    @objc func start(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if self.manager == nil {
                let m = CLLocationManager()
                m.delegate = self
                m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
                self.manager = m
            }
            // Location permission is the page's own (navigator.geolocation asked for it);
            // without it this sends nothing, and the panel simply shows less.
            self.manager?.startUpdatingLocation()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.manager?.stopUpdatingLocation()
            call.resolve()
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        var o: [String: Any] = ["t": l.timestamp.timeIntervalSince1970 * 1000.0]
        if l.speedAccuracy >= 0 { o["speedAcc"] = l.speedAccuracy }
        if l.courseAccuracy >= 0 { o["courseAcc"] = l.courseAccuracy }
        if l.verticalAccuracy >= 0 { o["ellAlt"] = l.ellipsoidalAltitude }
        if #available(iOS 15.0, *), let info = l.sourceInformation {
            o["external"] = info.isProducedByAccessory
            o["simulated"] = info.isSimulatedBySoftware
        }
        notifyListeners("quality", data: o)
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) { /* nothing to show */ }
}

// The phone's compass for docs/app/compass.js, read through Core Location rather than the web's
// orientation events: no permission prompt (heading needs none), no tap needed to start it, and
// Apple's own fused heading with its accuracy. A "heading" event { magnetic, true, accuracy, t }
// per update while started; true is -1 until a location fix lets iOS work out the variation.
// Reported in portrait; the page adds the screen's rotation, as it does for the web events.
@objc(CompassHeadingPlugin)
public class CompassHeadingPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "CompassHeadingPlugin"
    public let jsName = "CompassHeading"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "isAvailable", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private var manager: CLLocationManager?

    @objc func isAvailable(_ call: CAPPluginCall) {
        call.resolve(["available": CLLocationManager.headingAvailable()])
    }

    @objc func start(_ call: CAPPluginCall) {
        guard CLLocationManager.headingAvailable() else {
            call.reject("No compass", "UNAVAILABLE"); return
        }
        DispatchQueue.main.async {
            if self.manager == nil {
                let m = CLLocationManager()
                m.delegate = self
                m.headingFilter = 1
                m.headingOrientation = .portrait
                self.manager = m
            }
            self.manager?.startUpdatingHeading()
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            self.manager?.stopUpdatingHeading()
            call.resolve()
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateHeading h: CLHeading) {
        guard h.headingAccuracy >= 0 else { return }       // negative: not calibrated, no reading
        notifyListeners("heading", data: [
            "magnetic": h.magneticHeading,
            "true": h.trueHeading,
            "accuracy": h.headingAccuracy,
            "t": h.timestamp.timeIntervalSince1970 * 1000.0
        ])
    }

    // Let iOS show its figure-eight calibration when the reading is poor.
    public func locationManagerShouldDisplayHeadingCalibration(_ manager: CLLocationManager) -> Bool { true }

    deinit { manager?.stopUpdatingHeading() }
}

// ADS-B traffic from a Wi-Fi receiver (Stratux, SkyEcho and the like), for docs/app/gdl90.js.
// Same contract as the Android Gdl90Plugin: start({ port }) listens on UDP (4000 by default),
// each datagram goes to the page as a "packet" event { data: base64 }, stop() closes it.
// Receivers that send to this device's address arrive as they are; iOS hands broadcast
// datagrams to apps only with Apple's multicast entitlement, which this build does not hold.
@objc(Gdl90Plugin)
public class Gdl90Plugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "Gdl90Plugin"
    public let jsName = "Gdl90"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "start", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise)
    ]
    private let lock = NSLock()
    private var fd: Int32 = -1

    @objc func start(_ call: CAPPluginCall) {
        let port = UInt16(call.getInt("port") ?? 4000)
        lock.lock(); let running = fd >= 0; lock.unlock()
        if running { call.resolve(); return }
        let s = socket(AF_INET, SOCK_DGRAM, IPPROTO_UDP)
        guard s >= 0 else { call.reject("Cannot open a UDP socket", "UNAVAILABLE"); return }
        var one: Int32 = 1
        setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, socklen_t(MemoryLayout<Int32>.size))
        setsockopt(s, SOL_SOCKET, SO_REUSEPORT, &one, socklen_t(MemoryLayout<Int32>.size))
        var addr = sockaddr_in()
        addr.sin_len = UInt8(MemoryLayout<sockaddr_in>.size)
        addr.sin_family = sa_family_t(AF_INET)
        addr.sin_port = port.bigEndian
        addr.sin_addr = in_addr(s_addr: INADDR_ANY)
        let bound = withUnsafePointer(to: &addr) {
            $0.withMemoryRebound(to: sockaddr.self, capacity: 1) { bind(s, $0, socklen_t(MemoryLayout<sockaddr_in>.size)) }
        }
        guard bound == 0 else {
            close(s); call.reject("Cannot listen on UDP \(port)", "UNAVAILABLE"); return
        }
        lock.lock(); fd = s; lock.unlock()
        Thread.detachNewThread { [weak self] in
            var buf = [UInt8](repeating: 0, count: 2048)
            while true {
                let n = recv(s, &buf, buf.count, 0)
                guard let self = self else { break }
                self.lock.lock(); let current = self.fd; self.lock.unlock()
                if current != s || n <= 0 { break }
                self.notifyListeners("packet", data: ["data": Data(buf[0..<n]).base64EncodedString()])
            }
        }
        call.resolve()
    }

    @objc func stop(_ call: CAPPluginCall) { halt(); call.resolve() }

    private func halt() {
        lock.lock(); let s = fd; fd = -1; lock.unlock()
        if s >= 0 { shutdown(s, SHUT_RDWR); close(s) }
    }

    deinit { halt() }
}

// The system print sheet, for docs/app/native-print.js. Same contract as the Android
// NavAidPrintPlugin: printPage() prints the app's own page with its print styles,
// printHtml({ html }) prints a page of the app's making (its images are files in the app's
// cache), and "printFinished" goes back to the page when the sheet is done, printed or not.
@objc(NavAidPrintPlugin)
public class NavAidPrintPlugin: CAPPlugin, CAPBridgedPlugin, WKNavigationDelegate {
    public let identifier = "NavAidPrintPlugin"
    public let jsName = "NavAidPrint"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "printPage", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "printHtml", returnType: CAPPluginReturnPromise)
    ]
    // Held while its job runs: a web view nothing refers to is released mid-print.
    private var printView: WKWebView?
    private var printName = "NavAid"

    @objc func printPage(_ call: CAPPluginCall) {
        let name = call.getString("name") ?? "NavAid"
        DispatchQueue.main.async {
            guard let web = self.bridge?.webView else { call.reject("Could not print"); return }
            self.present(web.viewPrintFormatter(), name: name)
            call.resolve()
        }
    }

    @objc func printHtml(_ call: CAPPluginCall) {
        guard let html = call.getString("html") else { call.reject("No page to print"); return }
        printName = call.getString("name") ?? "NavAid"
        DispatchQueue.main.async {
            do {
                // Written beside the images, so the page may read them (file:// in Caches).
                let caches = try FileManager.default.url(for: .cachesDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
                let dir = caches.appendingPathComponent("print", isDirectory: true)
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                let file = dir.appendingPathComponent("navaid-print.html")
                try html.write(to: file, atomically: true, encoding: .utf8)
                let view = WKWebView(frame: CGRect(x: 0, y: 0, width: 800, height: 1100))
                view.navigationDelegate = self
                self.printView = view
                view.loadFileURL(file, allowingReadAccessTo: caches)
                call.resolve()
            } catch {
                call.reject("Could not print", nil, error)
            }
        }
    }

    public func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard webView === printView else { return }
        present(webView.viewPrintFormatter(), name: printName)
    }

    public func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) { finished() }

    private func present(_ formatter: UIPrintFormatter, name: String) {
        let pc = UIPrintInteractionController.shared
        let info = UIPrintInfo(dictionary: nil)
        info.jobName = name
        info.outputType = .general
        pc.printInfo = info
        pc.printFormatter = formatter
        let done: UIPrintInteractionController.CompletionHandler = { [weak self] _, _, _ in self?.finished() }
        if UIDevice.current.userInterfaceIdiom == .pad, let view = bridge?.viewController?.view {
            // On iPad the sheet is a popover and needs somewhere to point: the middle of the screen.
            pc.present(from: CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1), in: view, animated: true, completionHandler: done)
        } else {
            pc.present(animated: true, completionHandler: done)
        }
    }

    private func finished() {
        printView = nil
        notifyListeners("printFinished", data: [:])
    }
}

// Position with the screen locked, for docs/app/gps.js -- what the community
// background-geolocation plugin does on Android (its Swift package pins Capacitor 7, so it is
// not in the iOS build). Same name and contract: addWatcher(options, callback) returns the
// watcher id and calls back with { latitude, longitude, accuracy, altitude, altitudeAccuracy,
// speed, bearing, time } per fix; removeWatcher({ id }) ends it. Started while the app is in
// use, iOS keeps it running in the background (UIBackgroundModes: location) and shows the
// blue location indicator, so "While Using the App" permission is enough.
@objc(BackgroundGeolocationPlugin)
public class BackgroundGeolocationPlugin: CAPPlugin, CAPBridgedPlugin, CLLocationManagerDelegate {
    public let identifier = "BackgroundGeolocationPlugin"
    public let jsName = "BackgroundGeolocation"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "addWatcher", returnType: CAPPluginReturnCallback),
        CAPPluginMethod(name: "removeWatcher", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "openSettings", returnType: CAPPluginReturnPromise)
    ]
    private var manager: CLLocationManager?
    private var watchers: [String: CAPPluginCall] = [:]

    @objc func addWatcher(_ call: CAPPluginCall) {
        call.keepAlive = true
        DispatchQueue.main.async {
            self.watchers[call.callbackId] = call
            let m = self.manager ?? CLLocationManager()
            if self.manager == nil {
                m.delegate = self
                m.desiredAccuracy = kCLLocationAccuracyBestForNavigation
                m.distanceFilter = kCLDistanceFilterNone
                m.activityType = .airborne
                m.pausesLocationUpdatesAutomatically = false
                m.allowsBackgroundLocationUpdates = true
                m.showsBackgroundLocationIndicator = true
                self.manager = m
            }
            switch m.authorizationStatus {
            case .notDetermined:
                if call.getBool("requestPermissions") ?? true { m.requestWhenInUseAuthorization() }
            case .denied, .restricted:
                self.watchers[call.callbackId] = nil
                call.reject("Permission denied.", "NOT_AUTHORIZED")
                self.bridge?.releaseCall(call)
                return
            default: break
            }
            m.startUpdatingLocation()
        }
    }

    @objc func removeWatcher(_ call: CAPPluginCall) {
        let id = call.getString("id") ?? ""
        DispatchQueue.main.async {
            if let w = self.watchers.removeValue(forKey: id) { self.bridge?.releaseCall(w) }
            if self.watchers.isEmpty { self.manager?.stopUpdatingLocation() }
            call.resolve()
        }
    }

    @objc func openSettings(_ call: CAPPluginCall) {
        DispatchQueue.main.async {
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
            call.resolve()
        }
    }

    public func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        let st = manager.authorizationStatus
        if st == .denied || st == .restricted {
            // Taken away mid-watch (Settings): each watcher hears it once and is ended, as on
            // Android, rather than being rejected again on every later change.
            let ended = watchers; watchers.removeAll()
            for (_, w) in ended { w.reject("Permission denied.", "NOT_AUTHORIZED"); bridge?.releaseCall(w) }
            manager.stopUpdatingLocation()
        }
    }

    public func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard let l = locations.last else { return }
        var o: [String: Any] = [
            "latitude": l.coordinate.latitude, "longitude": l.coordinate.longitude,
            "accuracy": l.horizontalAccuracy, "time": l.timestamp.timeIntervalSince1970 * 1000.0,
            "simulated": false
        ]
        if l.verticalAccuracy >= 0 { o["altitude"] = l.altitude; o["altitudeAccuracy"] = l.verticalAccuracy }
        if l.speed >= 0 { o["speed"] = l.speed }
        if l.course >= 0 { o["bearing"] = l.course }
        for (_, w) in watchers { w.resolve(o) }
    }

    public func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // kCLErrorLocationUnknown is a passing state (no fix yet); the watch carries on.
        if let e = error as? CLError, e.code == .locationUnknown { return }
        for (_, w) in watchers { w.reject(error.localizedDescription, nil, error) }
    }
}

// The keyboard bars iOS puts under a focused text field. NavAid has no use for either -- every field
// is in its own window with its own buttons -- and on a Mac (and an iPad with a keyboard) the
// shortcuts bar showed as a dark, blurred strip across the bottom of the window whenever a field
// had focus: the search box, a route's name, Saved routes (reported with screenshots). Cleared for
// the web view's content view only:
//  - the shortcuts bar (iPad, Mac): its button groups emptied;
//  - the < > Done accessory bar (iPhone): the content view's class swapped for a subclass whose
//    inputAccessoryView is nil -- the usual way to do it for WKWebView, which has no public switch.
enum NavAidKeyboardBars {
    static func hide(in webView: WKWebView?) {
        guard let webView = webView,
              let content = webView.scrollView.subviews.first(where: {
                  String(describing: type(of: $0)).hasPrefix("WKContent")
              }) else { return }
        content.inputAssistantItem.leadingBarButtonGroups = []
        content.inputAssistantItem.trailingBarButtonGroups = []
        let base: AnyClass = type(of: content)
        let name = "NavAidNoAccessory_" + NSStringFromClass(base)
        var subclass: AnyClass? = NSClassFromString(name)
        if subclass == nil, let made = objc_allocateClassPair(base, name, 0) {
            let selector = #selector(getter: UIResponder.inputAccessoryView)
            let noBar: @convention(block) (AnyObject) -> AnyObject? = { _ in nil }
            if let method = class_getInstanceMethod(UIResponder.self, selector) {
                class_addMethod(made, selector, imp_implementationWithBlock(noBar), method_getTypeEncoding(method))
            }
            objc_registerClassPair(made)
            subclass = made
        }
        if let subclass = subclass { object_setClass(content, subclass) }
    }

    // WebKit may set the shortcuts bar's buttons again when a field takes focus, so they are
    // cleared each time iOS announces the keyboard too (it does for the bar alone, with a
    // hardware keyboard on an iPad or a Mac).
    static func keepHidden(in webView: WKWebView?) -> NSObjectProtocol {
        return NotificationCenter.default.addObserver(
            forName: UIResponder.keyboardWillShowNotification, object: nil, queue: .main
        ) { [weak webView] _ in
            guard let webView = webView,
                  let content = webView.scrollView.subviews.first(where: {
                      String(describing: type(of: $0)).hasPrefix("WKContent")
                  }) else { return }
            content.inputAssistantItem.leadingBarButtonGroups = []
            content.inputAssistantItem.trailingBarButtonGroups = []
        }
    }
}

// The Apple Watch companion's feed (mobile/ios/App/NavAidWatch): the iOS side of the contract
// docs/app/wear.js already uses on Android (WearBridgePlugin): publishNav / publishRoute take the
// JSON wear.js builds, nodes() says whether a watch can receive it. Sent two ways over
// WatchConnectivity: the application context (kept by the system, delivered when the watch app
// next wakes -- always the latest of both) and, while the watch app is open, a message (at once).
// "navAt" is when it was sent, so the watch can tell how old it is.
@objc(NavAidWearPlugin)
public class NavAidWearPlugin: CAPPlugin, CAPBridgedPlugin, WCSessionDelegate {
    public let identifier = "NavAidWearPlugin"
    public let jsName = "NavAidWear"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "publishNav", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "publishRoute", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "publishHome", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "nodes", returnType: CAPPluginReturnPromise)
    ]
    private var context: [String: Any] = [:]
    private let lock = NSLock()

    override public func load() {
        guard WCSession.isSupported() else { return }
        WCSession.default.delegate = self
        WCSession.default.activate()
    }

    private var session: WCSession? {
        guard WCSession.isSupported() else { return nil }
        let s = WCSession.default
        return s.activationState == .activated && s.isPaired && s.isWatchAppInstalled ? s : nil
    }

    @objc func publishNav(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("json missing"); return }
        send(["nav": json, "navAt": NSNumber(value: Int64(Date().timeIntervalSince1970 * 1000))])
        call.resolve()
    }

    @objc func publishRoute(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("json missing"); return }
        send(["route": json])
        call.resolve()
    }

    // The home-base summary (docs/app/home-widget.js): the watch's complication shows it when
    // there is no flight.
    @objc func publishHome(_ call: CAPPluginCall) {
        guard let json = call.getString("json") else { call.reject("json missing"); return }
        send(["home": json])
        call.resolve()
    }

    // 1 when a paired watch has the NavAid watch app, else 0: wear.js sends nothing without one.
    @objc func nodes(_ call: CAPPluginCall) {
        call.resolve(["count": session == nil ? 0 : 1])
    }

    private func send(_ part: [String: Any]) {
        lock.lock()
        context.merge(part) { _, new in new }
        let all = context
        lock.unlock()
        guard let s = session else { return }
        try? s.updateApplicationContext(all)
        if s.isReachable { s.sendMessage(part, replyHandler: nil, errorHandler: nil) }
    }

    // A command from the watch (its Nearest page's "go direct"), as a message while the iPhone is
    // reachable or as user info queued for later: handed to the page as a "command" event with
    // the JSON (docs/app/wear.js).
    public func session(_ session: WCSession, didReceiveMessage message: [String: Any]) { command(message) }
    public func session(_ session: WCSession, didReceiveUserInfo userInfo: [String: Any] = [:]) { command(userInfo) }
    private func command(_ d: [String: Any]) {
        guard let json = d["cmd"] as? String else { return }
        DispatchQueue.main.async { self.notifyListeners("command", data: ["json": json]) }
    }

    public func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {}
    public func sessionDidBecomeInactive(_ session: WCSession) {}
    // A switch to another paired watch: start again with the new one.
    public func sessionDidDeactivate(_ session: WCSession) { WCSession.default.activate() }
}

// The in-flight Live Activity on the lock screen and in the Dynamic Island (the widget extension
// draws it: NavAidWidgets/NavAidLiveActivity.swift). docs/app/live-activity.js calls update()
// every few seconds while a position shows, with the watch's nav message and the route, and
// end() when it stops. iOS 16.2+ with Live Activities allowed; otherwise every call does nothing.
@objc(NavAidLiveActivityPlugin)
// The home-screen widget's data (#3226): docs/app/home-widget.js hands its snapshot here whenever
// the app runs. Saved in the App Group (Shared/HomeWidgetModel.swift), then the widget is
// reloaded to draw it.
public class NavAidHomeWidgetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NavAidHomeWidgetPlugin"
    public let jsName = "HomeWidget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise)
    ]

    @objc func update(_ call: CAPPluginCall) {
        HomeWidgetStore.write(call.getString("json") ?? "")
        WidgetCenter.shared.reloadTimelines(ofKind: HomeWidgetStore.kind)
        call.resolve()
    }
}

public class NavAidLiveActivityPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "NavAidLiveActivityPlugin"
    public let jsName = "NavAidLiveActivity"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "update", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "end", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "available", returnType: CAPPluginReturnPromise)
    ]

    @objc func available(_ call: CAPPluginCall) {
        if #available(iOS 16.2, *) {
            call.resolve(["available": ActivityAuthorizationInfo().areActivitiesEnabled])
        } else {
            call.resolve(["available": false])
        }
    }

    @objc func update(_ call: CAPPluginCall) {
        guard let nav = call.getString("nav") else { call.reject("nav missing"); return }
        let route = call.getString("route")
        if #available(iOS 16.2, *) {
            Task {
                await NavAidLiveActivityController.shared.update(navJSON: nav, routeJSON: route)
                call.resolve()
            }
        } else {
            call.resolve()
        }
    }

    @objc func end(_ call: CAPPluginCall) {
        if #available(iOS 16.2, *) {
            Task {
                await NavAidLiveActivityController.shared.end()
                call.resolve()
            }
        } else {
            call.resolve()
        }
    }
}

@available(iOS 16.2, *)
actor NavAidLiveActivityController {
    static let shared = NavAidLiveActivityController()
    private var activity: Activity<NavAidActivityAttributes>?

    func update(navJSON: String, routeJSON: String?) async {
        guard ActivityAuthorizationInfo().areActivitiesEnabled,
              let state = Self.state(navJSON: navJSON, routeJSON: routeJSON) else { return }
        // Shown as stale (dimmed) if no update comes for two minutes: the app was stopped.
        let content = ActivityContent(state: state, staleDate: Date().addingTimeInterval(120))
        if activity == nil { activity = Activity<NavAidActivityAttributes>.activities.first }
        if let a = activity, a.activityState == .active {
            await a.update(content)
        } else {
            // Starting one needs the app in the foreground; a failure here is retried next update.
            activity = try? Activity.request(attributes: NavAidActivityAttributes(title: "NavAid"),
                                             content: content, pushType: nil)
        }
    }

    func end() async {
        for a in Activity<NavAidActivityAttributes>.activities {
            await a.end(nil, dismissalPolicy: .immediate)
        }
        activity = nil
    }

    static func state(navJSON: String, routeJSON: String?) -> NavAidActivityAttributes.ContentState? {
        guard let data = navJSON.data(using: .utf8),
              let nav = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] else { return nil }
        func num(_ o: [String: Any]?, _ k: String) -> Double? {
            guard let n = o?[k] as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID() else { return nil }
            let d = n.doubleValue
            return d.isFinite ? d : nil
        }
        func int(_ o: [String: Any]?, _ k: String) -> Int? { num(o, k).map { Int($0.rounded()) } }
        func date(_ o: [String: Any]?, _ k: String) -> Date? { num(o, k).map { Date(timeIntervalSince1970: $0 / 1000) } }
        let next = nav["next"] as? [String: Any]
        let dest = nav["dest"] as? [String: Any]
        var route: [Float] = []
        if let r = routeJSON?.data(using: .utf8),
           let obj = (try? JSONSerialization.jsonObject(with: r)) as? [String: Any],
           let pts = obj["pts"] as? [[Any]] {
            let all: [(Float, Float)] = pts.compactMap { p in
                guard p.count >= 2, let a = p[0] as? NSNumber, let b = p[1] as? NSNumber else { return nil }
                return (a.floatValue, b.floatValue)
            }
            // ActivityKit's 4 KB cap: an evenly thinned route, first and last kept.
            let maxPts = NavAidActivityAttributes.MAX_ROUTE_POINTS
            let kept: [(Float, Float)] = all.count <= maxPts ? all :
                (0..<maxPts).map { all[Int((Double($0) * Double(all.count - 1) / Double(maxPts - 1)).rounded())] }
            route = kept.flatMap { [$0.0, $0.1] }
        }
        return NavAidActivityAttributes.ContentState(
            fix: (nav["fix"] as? Bool) ?? false,
            offRoute: (nav["offRoute"] as? Bool) ?? false,
            count: int(nav, "count") ?? 0,
            nextIdx: int(next, "idx"),
            nextName: (next?["name"] as? String).map { String($0.prefix(24)) },
            distNm: num(next, "distNm"),
            brgMag: int(next, "brgMag"),
            eta: date(next, "etaUtc"),
            destName: (dest?["name"] as? String).map { String($0.prefix(24)) },
            destDistNm: num(dest, "distNm"),
            destEta: date(dest, "etaUtc"),
            gs: int(nav, "gs"),
            alt: int(nav, "alt"),
            trkMag: int(nav, "trkMag"),
            lat: num(nav, "lat"),
            lng: num(nav, "lng"),
            route: route)
    }
}

@objc(NavAidBridgeViewController)
class NavAidBridgeViewController: CAPBridgeViewController {
    private var keyboardBarsObserver: NSObjectProtocol?

    deinit {
        if let observer = keyboardBarsObserver { NotificationCenter.default.removeObserver(observer) }
    }

    override func capacitorDidLoad() {
        NavAidKeyboardBars.hide(in: webView)
        keyboardBarsObserver = NavAidKeyboardBars.keepHidden(in: webView)
        bridge?.registerPluginInstance(XPlaneDiscoveryPlugin())
        bridge?.registerPluginInstance(BarometerPlugin())
        bridge?.registerPluginInstance(LocationQualityPlugin())
        bridge?.registerPluginInstance(Gdl90Plugin())
        bridge?.registerPluginInstance(NavAidPrintPlugin())
        bridge?.registerPluginInstance(BackgroundGeolocationPlugin())
        bridge?.registerPluginInstance(CompassHeadingPlugin())
        bridge?.registerPluginInstance(NavAidWearPlugin())
        bridge?.registerPluginInstance(NavAidLiveActivityPlugin())
        bridge?.registerPluginInstance(NavAidHomeWidgetPlugin())
        // Siri's questions are put to this page (VoiceIntents.swift).
        if #available(iOS 16.0, *) {
            VoiceQuestion.webView = webView
            NavAidShortcuts.updateAppShortcutParameters()
        }
    }
}

// The window, URL opens, Universal Links and the active / resign-active changes belong to the
// scene now (SceneDelegate.swift): with the UIScene life cycle that iOS 27 requires, UIKit no
// longer calls the app delegate's window, open-URL, user-activity or did-become-active methods.
@main
class AppDelegate: UIResponder, UIApplicationDelegate {

    func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        // Older iPads cannot use the web Screen Wake Lock API. Keep the chart visible
        // while NavAid is active; SceneDelegate gives the user's Auto-Lock back when it is not.
        application.isIdleTimerDisabled = true
        // NOTAM alerts with the app closed (#3225): the runner's task is registered before
        // launch ends, as BGTaskScheduler requires (mobile/shell/runners/notam-alerts.js).
        BackgroundRunnerPlugin.registerBackgroundTask()
        BackgroundRunnerPlugin.handleApplicationDidFinishLaunching(launchOptions: launchOptions)
        return true
    }

    // Instant alerts (relay/push): APNs hands the device token to the app delegate, and
    // @capacitor/push-notifications reads it from these notifications (push-alerts.js registers it).
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
}
