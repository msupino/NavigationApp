// The iPhone app's widget extension: the in-flight Live Activity (NavAidLiveActivity.swift) and
// the home-screen widget (#3226) -- the home base (open or closed, wind and ceiling, new NOTAMs)
// and the loaded route (departure time, new NOTAMs), from the snapshot the app last saved
// (Shared/HomeWidgetModel.swift). The app reloads it when the picture changes. With the app closed
// it reads the home base's weather and NOTAMs itself about every half hour (iOS decides when), goes
// from open to closed at the minute, and says how old the picture is. A tap opens the app.
import SwiftUI
import WidgetKit
import AppIntents

@main
struct NavAidWidgetsBundle: WidgetBundle {
    var body: some Widget {
        NavAidLiveActivity()
        NavAidHomeWidget()
    }
}

struct HomeEntry: TimelineEntry {
    let date: Date
    let snap: HomeWidgetSnapshot
}

struct HomeProvider: TimelineProvider {
    func placeholder(in context: Context) -> HomeEntry { HomeEntry(date: Date(), snap: HomeWidgetSnapshot()) }
    func getSnapshot(in context: Context, completion: @escaping (HomeEntry) -> Void) {
        completion(HomeEntry(date: Date(), snap: Self.shown(HomeWidgetStore.read(), Date())))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<HomeEntry>) -> Void) {
        Task {
            await Self.refresh()
            let now = Date()
            let snap = HomeWidgetStore.read()
            // One entry now and one at every change known ahead: iOS draws them on time by itself.
            var dates = snap.changes(after: now)
            if let p = HomeWidgetStore.pick(), now < p.until {
                dates = Array(Set(dates + snap.showing(p.icao, until: p.until, at: now).changes(after: now) + [p.until])).sorted()
            }
            let entries = ([now] + dates.prefix(60)).map { HomeEntry(date: $0, snap: Self.shown(snap, $0)) }
            completion(Timeline(entries: entries, policy: .after(now.addingTimeInterval(30 * 60))))
        }
    }

    // The picked airfield until its time is up, the home base after it.
    private static func shown(_ snap: HomeWidgetSnapshot, _ date: Date) -> HomeWidgetSnapshot {
        let p = HomeWidgetStore.pick()
        return snap.showing(p?.icao, until: p?.until ?? .distantPast, at: date).at(date)
    }

    // Fresh weather and NOTAMs, unless the app (or this) saved a picture in the last 20 minutes.
    // force: the refresh button.
    static func refresh(force: Bool = false) async {
        let snap = HomeWidgetStore.read()
        guard snap.home?.check != nil, force || Date().timeIntervalSince1970 * 1000 - (snap.at ?? 0) > 20 * 60_000 else { return }
        async let wx = Self.get(HomeWidgetRefresh.wxURL)
        async let notams = Self.get(HomeWidgetRefresh.notamURL)
        let (w, n) = await (wx, notams)
        // Read again after the download: the app may have saved a newer one meanwhile.
        if let json = HomeWidgetStore.raw(), let merged = HomeWidgetRefresh.merge(json, wx: w, notams: n, now: (Date().timeIntervalSince1970 * 1000).rounded()) {
            HomeWidgetStore.write(merged)
        }
    }
    private static func get(_ url: String) async -> Data? {
        guard let u = URL(string: url) else { return nil }
        guard let (d, r) = try? await URLSession.shared.data(for: URLRequest(url: u, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 10)),
              (r as? HTTPURLResponse)?.statusCode == 200 else { return nil }
        return d
    }
}

// The refresh button (iOS 17 and later, where a widget can have one). iOS redraws the widget when
// this is done; the timeline then finds the picture fresh and does not fetch again.
@available(iOS 17.0, *)
struct RefreshHomeWidget: AppIntent {
    static var title: LocalizedStringResource = "Refresh NavAid widget"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        await HomeProvider.refresh(force: true)
        return .result()
    }
}

// The airfield's name (iOS 17 and later): each tap shows the next of the airfields the app sent, and
// round to the home base. A widget cannot open a list.
@available(iOS 17.0, *)
struct NextAirfield: AppIntent {
    static var title: LocalizedStringResource = "Next airfield in NavAid widget"
    static var isDiscoverable: Bool = false
    func perform() async throws -> some IntentResult {
        HomeWidgetStore.pickNext()
        return .result()
    }
}

struct HomeWidgetView: View {
    let entry: HomeEntry
    @Environment(\.widgetFamily) private var family
    private let amber = Color(red: 1.0, green: 0.70, blue: 0.0)

    var body: some View {
        let t = HomeWidgetText(s: entry.snap, now: entry.date)
        // The runway the wind favours, beside the lines and at their top, where there is room.
        let picture = family != .systemSmall && t.painted != nil
        HStack(alignment: .top, spacing: 6) {
            VStack(alignment: .leading, spacing: 2) {
                if #available(iOS 17.0, *), !(entry.snap.others ?? []).isEmpty {
                    Button(intent: NextAirfield()) {
                        HStack(spacing: 4) {
                            Text(t.title).font(.headline).lineLimit(2).foregroundStyle(.white)
                            Image(systemName: "chevron.forward").font(.caption2.bold()).foregroundStyle(Color(red: 0.61, green: 0.78, blue: 1))
                        }
                        .frame(minHeight: 28).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityHint(entry.snap.lang == "he" ? "לשדה הבא" : "Next airfield")
                } else {
                    Text(t.title).font(.headline).lineLimit(2).foregroundStyle(.white)
                }
                if let a = t.away { Text(a).font(.caption2).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(Color(red: 0.61, green: 0.78, blue: 1)) }
                if let s = t.status {
                    Text(s).font(.subheadline.bold()).lineLimit(family == .systemSmall ? 2 : 1).minimumScaleFactor(0.7)
                        .foregroundStyle(t.isOpen == true ? Color.green : t.isOpen == false ? Color.red : Color.gray)
                }
                if let w = t.weather { Text(w).font(.caption).lineLimit(picture ? 1 : 2).minimumScaleFactor(0.7).foregroundStyle(.white.opacity(0.9)) }
                if let a = t.air { Text(a).font(.caption).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(.white.opacity(0.9)) }
                if let w = t.warning { Text(w).font(.caption.bold()).foregroundStyle(amber) }
                if let n = t.homeNotams { linked(t.homeNotamsURL) { Text(n).font(.caption).foregroundStyle(amber) } }
                if family != .systemSmall, t.away == nil, let r = t.route {
                    linked(t.routeNotamsURL) { Text(r).font(.caption).lineLimit(2).multilineTextAlignment(.leading).foregroundStyle(.white.opacity(0.9)).padding(.top, 4) }
                }
                Spacer(minLength: 0)
                HStack(spacing: 5) {
                    Text(t.updated).font(.caption2).foregroundStyle(.white.opacity(0.6))
                    if #available(iOS 17.0, *), entry.snap.home != nil {
                        Button(intent: RefreshHomeWidget()) {
                            Image(systemName: "arrow.clockwise").font(.caption2.bold()).foregroundStyle(Color(red: 0.61, green: 0.78, blue: 1))
                                .frame(width: 32, height: 24).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel(entry.snap.lang == "he" ? "רענון" : "Refresh")
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            if picture, let p = t.painted {
                VStack(spacing: 1) {
                    RunwayPicture(painted: p, runway: t.runway, strong: t.strongSide, shut: t.runwayShut)
                    Text(t.runwayText ?? "").font(.caption2).lineLimit(1).minimumScaleFactor(0.8).foregroundStyle(t.runwayShut ? Color(red: 1, green: 0.54, blue: 0.5) : .white.opacity(0.75))
                }
                .frame(width: 112)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(t.runwaySpoken)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // The app's language decides the reading direction, not the phone's.
        .environment(\.layoutDirection, entry.snap.lang == "he" ? .rightToLeft : .leftToRight)
        // The small widget is one tap target (iOS allows no other): its NOTAM list while there are new ones.
        .widgetURL(family == .systemSmall ? t.homeNotamsURL : nil)
        .widgetCard(Color(red: 0.12, green: 0.14, blue: 0.16))
    }

    @ViewBuilder private func linked<V: View>(_ url: URL?, @ViewBuilder _ text: () -> V) -> some View {
        if let url { Link(destination: url) { text() } } else { text() }
    }
}

struct NavAidHomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetStore.kind, provider: HomeProvider()) { entry in
            HomeWidgetView(entry: entry)
        }
        .configurationDisplayName("NavAid")
        .description("Home base hours, wind, QNH and NOTAMs, and your loaded route")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

private extension View {
    // iOS 17 widgets draw their background through containerBackground; 16 takes a plain one.
    @ViewBuilder func widgetCard(_ c: Color) -> some View {
        if #available(iOS 17.0, *) { containerBackground(for: .widget) { c } } else { padding().background(c) }
    }
}
