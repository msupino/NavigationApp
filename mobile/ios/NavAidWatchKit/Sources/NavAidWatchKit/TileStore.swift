import Foundation
import CoreGraphics
import ImageIO

// Where the map gets its tiles. `image` never blocks (nil = not here yet); `want` asks for the
// ones in view. A view that draws from it watches `version` (TileStore publishes it) to redraw
// as tiles arrive.
public protocol TileSource: AnyObject {
    func image(_ key: TileKey) -> CGImage?
    func want(_ keys: Set<TileKey>)
}

// The chart on the watch: tiles from the app's mirror (or, for satellite / OpenStreetMap, their
// servers), kept in the app's own storage so a flight without reception still has them. The
// phone's route is fetched ahead along its legs (prefetch) the moment it arrives -- on the ground,
// usually still in reach of the iPhone or Wi-Fi. A port of the Pixel Watch app's TileStore.kt.
public final class TileStore: ObservableObject, TileSource {
    @Published public private(set) var version = 0

    private let dir: URL
    private let mem = NSCache<NSString, CGImageBox>()
    private let lock = NSLock()
    private var busy = Set<TileKey>()
    private var failedAt: [TileKey: Date] = [:]
    private var pausedUntil = Date.distantPast
    private let session: URLSession
    private let work = DispatchQueue(label: "navaid.tiles", qos: .utility, attributes: .concurrent)

    static let memTiles = 80
    static let retry: TimeInterval = 60
    static let pause: TimeInterval = 5 * 60
    static let corridorNm = 5.0
    static let maxPrefetch = 600
    static let maxDiskTiles = 3000          // ~100 MB at worst; a few routes' worth

    public init(dir: URL) {
        self.dir = dir
        mem.countLimit = Self.memTiles
        let cfg = URLSessionConfiguration.default
        cfg.httpMaximumConnectionsPerHost = 3
        cfg.timeoutIntervalForRequest = 15
        // Tile servers ask a client to say who it is (OpenStreetMap's policy).
        cfg.httpAdditionalHeaders = ["User-Agent": "NavAid-Watch"]
        cfg.requestCachePolicy = .reloadIgnoringLocalCacheData   // our own disk store is the cache
        session = URLSession(configuration: cfg)
    }

    // The app's store: Application Support (kept, unlike Caches, so the chart is there in flight).
    public static func appStore() -> TileStore {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        return TileStore(dir: base.appendingPathComponent("tiles", isDirectory: true))
    }

    public func image(_ key: TileKey) -> CGImage? { mem.object(forKey: Self.name(key))?.image }

    public func want(_ keys: Set<TileKey>) {
        for k in keys {
            if mem.object(forKey: Self.name(k)) != nil { continue }
            lock.lock(); let fresh = busy.insert(k).inserted; lock.unlock()
            guard fresh else { continue }
            work.async { [weak self] in
                guard let self else { return }
                let done = { self.lock.lock(); self.busy.remove(k); self.lock.unlock() }
                let f = self.file(k)
                if FileManager.default.fileExists(atPath: f.path) {
                    self.decode(k, f); done()
                } else {
                    self.download(k) { ok in
                        if ok { self.decode(k, f) }
                        done()
                    }
                }
            }
        }
    }

    // The route's corridor at every zoom the map uses, to disk only (decoded when in view).
    public func prefetch(_ route: RouteState) {
        guard ChartLayer.prefetchable(route.layer), !route.points.isEmpty else { return }
        work.async { [weak self] in
            guard let self else { return }
            var keys: [TileKey] = []
            for z in TileMath.minPrefetchZoom...TileMath.maxPrefetchZoom {
                keys += TileMath.corridor(route.points, z: z, halfWidthNm: Self.corridorNm, layer: route.layer)
                    .sorted { ($0.x, $0.y) < ($1.x, $1.y) }
            }
            let missing = keys.prefix(Self.maxPrefetch).filter { !FileManager.default.fileExists(atPath: self.file($0).path) }
            let group = DispatchGroup()
            for k in missing {
                if self.paused { break }
                group.enter()
                self.download(k) { _ in group.leave() }
                group.wait()                        // one at a time: the mirror is shared with the phone
            }
            self.prune()
        }
    }

    private var paused: Bool { lock.lock(); defer { lock.unlock() }; return Date() < pausedUntil }

    func file(_ k: TileKey) -> URL {
        dir.appendingPathComponent("\(k.layer)/\(k.z)/\(k.x)/\(k.y).png")
    }

    private static func name(_ k: TileKey) -> NSString { "\(k.layer)/\(k.z)/\(k.x)/\(k.y)" as NSString }

    private func decode(_ k: TileKey, _ f: URL) {
        guard let src = CGImageSourceCreateWithURL(f as CFURL, nil),
              let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { return }
        mem.setObject(CGImageBox(img), forKey: Self.name(k))
        DispatchQueue.main.async { self.version += 1 }
    }

    private func download(_ k: TileKey, _ done: @escaping (Bool) -> Void) {
        lock.lock()
        let recentFail = failedAt[k].map { Date().timeIntervalSince($0) < Self.retry } ?? false
        let stop = Date() < pausedUntil
        lock.unlock()
        guard !recentFail, !stop, let url = URL(string: k.url) else { done(false); return }
        let task = session.dataTask(with: url) { [weak self] data, resp, _ in
            guard let self else { done(false); return }
            let code = (resp as? HTTPURLResponse)?.statusCode ?? 0
            guard code == 200, let data, !data.isEmpty else {
                self.lock.lock()
                // The mirror limits a busy address: stop asking for a while rather than hammer it --
                // the phone shares that address.
                if code == 429 { self.pausedUntil = Date().addingTimeInterval(Self.pause) }
                self.failedAt[k] = Date()
                self.lock.unlock()
                done(false); return
            }
            let f = self.file(k)
            do {
                try FileManager.default.createDirectory(at: f.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: f, options: .atomic)
                done(true)
            } catch {
                done(false)
            }
        }
        task.resume()
    }

    // Keep the store bounded: the oldest tiles go first.
    private func prune() {
        let fm = FileManager.default
        guard let e = fm.enumerator(at: dir, includingPropertiesForKeys: [.contentModificationDateKey]) else { return }
        var files: [(URL, Date)] = []
        for case let u as URL in e where u.pathExtension == "png" {
            let d = (try? u.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
            files.append((u, d))
        }
        guard files.count > Self.maxDiskTiles else { return }
        for (u, _) in files.sorted(by: { $0.1 < $1.1 }).prefix(files.count - Self.maxDiskTiles) {
            try? fm.removeItem(at: u)
        }
    }
}

final class CGImageBox {
    let image: CGImage
    init(_ i: CGImage) { image = i }
}
