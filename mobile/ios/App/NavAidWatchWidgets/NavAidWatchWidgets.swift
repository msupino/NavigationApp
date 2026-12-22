// The Apple Watch complication (Smart Stack and watch faces): the home base at a glance -- open
// or closed, wind and ceiling, new NOTAMs -- the same lines as the phone's home-screen widget
// (Shared/HomeWidgetModel.swift). The iPhone sends the snapshot in the watch's application
// context; the watch app keeps it in the App Group (NavAidWatchApp.swift), where this reads it.
import SwiftUI
import WidgetKit

@main
struct NavAidWatchWidgets: WidgetBundle {
    var body: some Widget { NavAidWatchHome() }
}

struct WatchHomeEntry: TimelineEntry {
    let date: Date
    let snap: HomeWidgetSnapshot
}

struct WatchHomeProvider: TimelineProvider {
    func placeholder(in context: Context) -> WatchHomeEntry { WatchHomeEntry(date: Date(), snap: HomeWidgetSnapshot()) }
    func getSnapshot(in context: Context, completion: @escaping (WatchHomeEntry) -> Void) {
        completion(WatchHomeEntry(date: Date(), snap: HomeWidgetStore.read()))
    }
    // Redrawn when the watch app gets a new snapshot (reloadAllTimelines); nothing to schedule.
    func getTimeline(in context: Context, completion: @escaping (Timeline<WatchHomeEntry>) -> Void) {
        completion(Timeline(entries: [WatchHomeEntry(date: Date(), snap: HomeWidgetStore.read())], policy: .never))
    }
}

struct WatchHomeView: View {
    @Environment(\.widgetFamily) private var family
    let entry: WatchHomeEntry
    private let amber = Color(red: 1, green: 0.70, blue: 0)

    var body: some View {
        let t = HomeWidgetText(s: entry.snap)
        let col: Color = t.isOpen == true ? .green : t.isOpen == false ? Color(red: 1, green: 0.54, blue: 0.5) : .gray
        Group {
            switch family {
            case .accessoryInline:
                Text(t.inline)
            case .accessoryCircular:
                VStack(spacing: 0) {
                    Text(entry.snap.home?.icao ?? "--").font(.system(size: 12, weight: .bold)).minimumScaleFactor(0.6)
                    Text(t.short).font(.system(size: 10, weight: .semibold)).foregroundStyle(col).minimumScaleFactor(0.6)
                }
            default:
                VStack(alignment: .leading, spacing: 1) {
                    Text(t.title).font(.headline).lineLimit(1)
                    if let s = t.status { Text(s).font(.caption.bold()).foregroundStyle(col).lineLimit(1) }
                    if let w = t.weather { Text(w).font(.caption2).lineLimit(1) }
                    if let w = t.warning { Text(w).font(.caption2.bold()).foregroundStyle(amber).lineLimit(1) }
                    else if let n = t.homeNotams { Text(n).font(.caption2).foregroundStyle(amber).lineLimit(1) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .environment(\.layoutDirection, entry.snap.lang == "he" ? .rightToLeft : .leftToRight)
        .containerBackground(for: .widget) { Color.clear }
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
