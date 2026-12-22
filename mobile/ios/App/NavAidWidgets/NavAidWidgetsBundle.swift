// The iPhone app's widget extension: the in-flight Live Activity (NavAidLiveActivity.swift) and
// the home-screen widget (#3226) -- the home base (open or closed, wind and ceiling, new NOTAMs)
// and the loaded route (departure time, new NOTAMs), from the snapshot the app last saved
// (Shared/HomeWidgetModel.swift). It runs no app code: the app reloads it when the picture
// changes, and it says how old the picture is. A tap opens the app.
import SwiftUI
import WidgetKit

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
        completion(HomeEntry(date: Date(), snap: HomeWidgetStore.read()))
    }
    func getTimeline(in context: Context, completion: @escaping (Timeline<HomeEntry>) -> Void) {
        // The app reloads the widget with every new snapshot; nothing to schedule here.
        completion(Timeline(entries: [HomeEntry(date: Date(), snap: HomeWidgetStore.read())], policy: .never))
    }
}

struct HomeWidgetView: View {
    let entry: HomeEntry
    @Environment(\.widgetFamily) private var family
    private let amber = Color(red: 1.0, green: 0.70, blue: 0.0)

    var body: some View {
        let t = HomeWidgetText(s: entry.snap)
        VStack(alignment: .leading, spacing: 2) {
            Text(t.title).font(.headline).lineLimit(2).foregroundStyle(.white)
            if let s = t.status {
                Text(s).font(.subheadline.bold()).lineLimit(1)
                    .foregroundStyle(t.isOpen == true ? Color.green : t.isOpen == false ? Color.red : Color.gray)
            }
            if let w = t.weather { Text(w).font(.caption).lineLimit(2).foregroundStyle(.white.opacity(0.9)) }
            if let w = t.warning { Text(w).font(.caption.bold()).foregroundStyle(amber) }
            if let n = t.homeNotams { Text(n).font(.caption).foregroundStyle(amber) }
            if family != .systemSmall, let r = t.route {
                Text(r).font(.caption).lineLimit(2).foregroundStyle(.white.opacity(0.9)).padding(.top, 4)
            }
            Spacer(minLength: 0)
            Text(t.updated).font(.caption2).foregroundStyle(.white.opacity(0.6))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        // The app's language decides the reading direction, not the phone's.
        .environment(\.layoutDirection, entry.snap.lang == "he" ? .rightToLeft : .leftToRight)
        .widgetCard(Color(red: 0.12, green: 0.14, blue: 0.16))
    }
}

struct NavAidHomeWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: HomeWidgetStore.kind, provider: HomeProvider()) { entry in
            HomeWidgetView(entry: entry)
        }
        .configurationDisplayName("NavAid")
        .description("Home base hours, wind and NOTAMs, and your loaded route")
        .supportedFamilies([.systemSmall, .systemMedium])
    }
}

private extension View {
    // iOS 17 widgets draw their background through containerBackground; 16 takes a plain one.
    @ViewBuilder func widgetCard(_ c: Color) -> some View {
        if #available(iOS 17.0, *) { containerBackground(for: .widget) { c } } else { padding().background(c) }
    }
}
