// The Apple Watch complication (Smart Stack and watch faces), as the Pixel Watch's
// (NavComplicationService.kt): in flight the next waypoint with its ETE counting down and its ETA,
// or "Off route" (NavAidWatchKit WatchFlight); otherwise the home base at a glance -- open or
// closed, wind and ceiling, new NOTAMs -- the same lines as the phone's home-screen widget
// (Shared/HomeWidgetModel.swift). The iPhone sends the snapshot in the watch's application
// context; the watch app keeps both in the App Group (NavAidWatchApp.swift), where this reads them.
import SwiftUI
import WidgetKit
import NavAidWatchKit

@main
struct NavAidWatchWidgets: WidgetBundle {
    var body: some Widget {
        NavAidWatchHome()
        NavAidWatchQnh()
    }
}

struct WatchHomeEntry: TimelineEntry {
    let date: Date
    let snap: HomeWidgetSnapshot
    var flight: WatchFlight? = nil
}

struct WatchHomeProvider: TimelineProvider {
    func placeholder(in context: Context) -> WatchHomeEntry { WatchHomeEntry(date: Date(), snap: HomeWidgetSnapshot()) }
    func getSnapshot(in context: Context, completion: @escaping (WatchHomeEntry) -> Void) {
        completion(WatchHomeEntry(date: Date(), snap: HomeWidgetStore.read()))
    }
    // Redrawn when the watch app reloads it. In flight: the flight now, the home base once the
    // flight's time is up (two minutes past the ETA) unless a reload comes first.
    func getTimeline(in context: Context, completion: @escaping (Timeline<WatchHomeEntry>) -> Void) {
        let now = Date()
        let snap = HomeWidgetStore.read()
        let f = WatchFlight.parse(UserDefaults(suiteName: HomeWidgetStore.group)?.string(forKey: WatchFlight.key))
        var entries = [WatchHomeEntry(date: now, snap: snap)]
        if let f, Int64(now.timeIntervalSince1970 * 1000) < f.until {
            entries = [WatchHomeEntry(date: now, snap: snap, flight: f),
                       WatchHomeEntry(date: Date(timeIntervalSince1970: Double(f.until) / 1000), snap: snap)]
        }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct WatchHomeView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WatchHomeEntry
    private let amber = Color(red: 1, green: 0.70, blue: 0)

    var body: some View {
        if let f = entry.flight { flight(f) } else { home }
    }

    // In flight, the watch's language (L10n.device) as on the rest of the watch.
    @ViewBuilder private func flight(_ f: WatchFlight) -> some View {
        let l = L10n.device
        let name = f.off ? l.offRoute : (f.name ?? "--")
        let eta = f.eta.map { Date(timeIntervalSince1970: Double($0) / 1000) }
        Group {
            switch family {
            case .accessoryInline:
                if let eta { Text(name + " · ") + Text(eta, style: .timer) } else { Text(name) }
            case .accessoryCircular:
                VStack(spacing: 0) {
                    mark(10)
                    Text(f.off ? "--" : name).font(.system(size: 11, weight: .bold)).lineLimit(1).minimumScaleFactor(0.5)
                    if let eta { Text(eta, style: .timer).font(.system(size: 11)).multilineTextAlignment(.center).minimumScaleFactor(0.5) }
                }
            default:
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        mark(14)
                        Text(name).font(.headline).lineLimit(1).foregroundStyle(f.off ? amber : .primary)
                    }
                    if let eta {
                        (Text(l.ete + " ") + Text(eta, style: .timer)).font(.caption)
                        Text(Fmt.ltr("ETA " + Fmt.zulu(f.eta))).font(.caption2)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .containerBackground(for: .widget) { Color.clear }
    }

    // The home base, as the Pixel watch tile and complication (HomeGlance); nothing at all when
    // there is no home base (the Pixel complication's NoData).
    @ViewBuilder private var home: some View {
        let t = HomeWidgetText(s: entry.snap)
        let col: Color = t.isOpen == true ? .green : t.isOpen == false ? Color(red: 1, green: 0.54, blue: 0.5) : .gray
        Group {
            if entry.snap.home == nil {
                Color.clear
            } else {
                switch family {
                case .accessoryInline:
                    Text(t.inline)
                case .accessoryCircular:
                    VStack(spacing: 0) {
                        mark(10)
                        Text(entry.snap.home?.icao ?? "--").font(.system(size: 12, weight: .bold)).minimumScaleFactor(0.6)
                        Text(t.short).font(.system(size: 10, weight: .semibold)).foregroundStyle(col).minimumScaleFactor(0.6)
                    }
                default:
                    VStack(alignment: .leading, spacing: 0) {
                        ForEach(t.watchLines, id: \.self) { l in
                            HStack(spacing: 4) {
                                if l.tone == .title { mark(13) }
                                Text(l.text)
                                    .font(l.tone == .title ? .system(size: 14, weight: .semibold) : .system(size: 12))
                                    .foregroundStyle(color(l.tone))
                                    .lineLimit(1).minimumScaleFactor(0.7)
                            }
                        }
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
        }
        .environment(\.layoutDirection, entry.snap.lang == "he" ? .rightToLeft : .leftToRight)
        .containerBackground(for: .widget) { Color.clear }
    }

    // NavAid's mark in one colour, tinted with the face (as the Pixel complications'
    // ic_navaid_mono). Inline complications take only text and system symbols, so they go without.
    private func mark(_ size: CGFloat) -> some View {
        NavAidMarkView().frame(width: size, height: size).foregroundStyle(Color(red: 0.498, green: 0.698, blue: 0.898)).widgetAccentable()
    }

    // The Pixel tile's colours (NavTileService.homeLines).
    private func color(_ t: HomeWidgetText.Tone) -> Color {
        switch t {
        case .title: return .white
        case .open: return Color(red: 0.545, green: 0.847, blue: 0.561)
        case .closed: return Color(red: 1, green: 0.541, blue: 0.502)
        case .unknown: return Color(red: 0.69, green: 0.722, blue: 0.769)
        case .text: return Color(red: 0.89, green: 0.906, blue: 0.925)
        case .warn: return amber
        case .dim: return Color(white: 0.54)
        }
    }
}

struct NavAidWatchHome: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetStore.kind, provider: WatchHomeProvider()) { entry in
            WatchHomeView(entry: entry)
        }
        .configurationDisplayName("NavAid")
        .description("Home base: open or closed, wind, ceiling, new NOTAMs.")
        .supportedFamilies([.accessoryRectangular, .accessoryInline, .accessoryCircular])
    }
}

// QNH, a complication of its own (the Pixel face's QNH slot, QnhComplicationService.kt): the
// nearest current METAR's setting in inches, with its ICAO, from the iPhone's home snapshot.
// Blank when the iPhone has none, and once it is 90 minutes old.
struct QnhEntry: TimelineEntry {
    let date: Date
    let qnh: WatchQnh?
}

struct QnhProvider: TimelineProvider {
    private func raw() -> String? { UserDefaults(suiteName: HomeWidgetStore.group)?.string(forKey: HomeWidgetStore.key) }
    private func nowMs(_ d: Date) -> Int64 { Int64(d.timeIntervalSince1970 * 1000) }
    func placeholder(in context: Context) -> QnhEntry { QnhEntry(date: Date(), qnh: WatchQnh(icao: "LLHA", inHg: "29.92")) }
    func getSnapshot(in context: Context, completion: @escaping (QnhEntry) -> Void) {
        let now = Date()
        completion(QnhEntry(date: now, qnh: WatchQnh.parse(raw(), now: nowMs(now)) ?? (context.isPreview ? placeholder(in: context).qnh : nil)))
    }
    // Redrawn when the watch app reloads it (a new snapshot); goes blank by itself when too old.
    func getTimeline(in context: Context, completion: @escaping (Timeline<QnhEntry>) -> Void) {
        let now = Date()
        let q = WatchQnh.parse(raw(), now: nowMs(now))
        var entries = [QnhEntry(date: now, qnh: q)]
        if q != nil { entries.append(QnhEntry(date: now.addingTimeInterval(Double(WatchQnh.maxAgeMs) / 1000), qnh: nil)) }
        completion(Timeline(entries: entries, policy: .never))
    }
}

struct QnhView: View {
    @Environment(\.widgetFamily) private var family
    let entry: QnhEntry

    var body: some View {
        Group {
            if let q = entry.qnh {
                switch family {
                case .accessoryInline:
                    Text(q.long)
                case .accessoryCorner:
                    Text(q.inHg).font(.system(size: 14, weight: .semibold))
                        .widgetLabel { Text("QNH " + q.icao) }
                default:
                    VStack(spacing: 0) {
                        Text(q.icao).font(.system(size: 10, weight: .semibold)).foregroundStyle(.secondary)
                        Text(q.inHg).font(.system(size: 13, weight: .bold)).minimumScaleFactor(0.6).widgetAccentable()
                    }
                }
            } else {
                Color.clear
            }
        }
        .environment(\.layoutDirection, .leftToRight)
        .containerBackground(for: .widget) { Color.clear }
    }
}

struct NavAidWatchQnh: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "NavAidQnh", provider: QnhProvider()) { entry in
            QnhView(entry: entry)
        }
        .configurationDisplayName("NavAid QNH")
        .description("QNH of the nearest airfield with a METAR, in inches.")
        .supportedFamilies([.accessoryCircular, .accessoryCorner, .accessoryInline])
    }
}
