// Questions by voice (#3227): Siri, Shortcuts and the Action button ask, and
// docs/app/voice-questions.js answers -- "Nearest airfield in NavAid". One press of a Bluetooth
// headset's button starts Siri, so it works with the phone in a pocket. NavAid stays where it is: with
// Location on it is running, on the screen or behind it, and its page is asked directly.
import AppIntents
import Capacitor
import WebKit

@available(iOS 16.0, *)
enum VoiceQuestion {
    /// The app's page, set when it has loaded (NavAidBridgeViewController).
    @MainActor static weak var webView: WKWebView?

    @MainActor static func ask(_ kind: String, place: String = "") async -> IntentDialog {
        let hebrew = Locale.preferredLanguages.first?.hasPrefix("he") ?? false
        let closed = hebrew ? "פתחו את NavAid והפעילו את המיקום, ואז שאלו שוב." : "Open NavAid and switch Location on, then ask again."
        guard let webView else { return IntentDialog(stringLiteral: closed) }
        let js = "const v = window.NavAid && NavAid.voice; if (!v) return null; const a = v.answer(kind, place); return a.speech;"
        let said = try? await webView.callAsyncJavaScript(js, arguments: ["kind": kind, "place": place], in: nil, contentWorld: .page) as? String
        return IntentDialog(stringLiteral: said ?? closed)
    }
}

@available(iOS 16.0, *)
struct NearestAirfieldIntent: AppIntent {
    static var title: LocalizedStringResource = "Nearest airfield"
    static var description = IntentDescription("The nearest airfield from your position: distance, heading and time.")
    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { .result(dialog: await VoiceQuestion.ask("nearest")) }
}

@available(iOS 16.0, *)
struct NextWaypointIntent: AppIntent {
    static var title: LocalizedStringResource = "Next waypoint"
    static var description = IntentDescription("The next waypoint on your route: distance, heading and time.")
    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { .result(dialog: await VoiceQuestion.ask("next")) }
}

@available(iOS 16.0, *)
struct TimeToDestinationIntent: AppIntent {
    static var title: LocalizedStringResource = "Time to destination"
    static var description = IntentDescription("The time and distance left to the end of your route.")
    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { .result(dialog: await VoiceQuestion.ask("destination")) }
}

@available(iOS 16.0, *)
struct AirfieldFrequencyIntent: AppIntent {
    static var title: LocalizedStringResource = "Airfield frequency"
    static var description = IntentDescription("The primary frequency of an airfield.")
    @Parameter(title: "Airfield") var airfield: AirfieldEntity
    @MainActor func perform() async throws -> some IntentResult & ProvidesDialog { .result(dialog: await VoiceQuestion.ask("frequency", place: airfield.id)) }
}

/// An airfield Siri can be told: the app's own list, by its name in the phone's language.
@available(iOS 16.0, *)
struct AirfieldEntity: AppEntity {
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Airfield"
    static var defaultQuery = AirfieldQuery()
    let id: String          // the ICAO code
    let name: String
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)", subtitle: "\(id)") }

    private struct Row: Decodable { let name: String; let en: String?; let he: String? }
    static let all: [AirfieldEntity] = {
        let hebrew = Locale.preferredLanguages.first?.hasPrefix("he") ?? false
        guard let url = Bundle.main.url(forResource: "airfields", withExtension: "json", subdirectory: "public/data"),
              let data = try? Data(contentsOf: url), let rows = try? JSONDecoder().decode([Row].self, from: data) else { return [] }
        return rows.map { AirfieldEntity(id: $0.name, name: (hebrew ? $0.he : $0.en) ?? $0.name) }.sorted { $0.name < $1.name }
    }()
}

@available(iOS 16.0, *)
struct AirfieldQuery: EntityStringQuery {
    func entities(for identifiers: [String]) async throws -> [AirfieldEntity] { AirfieldEntity.all.filter { identifiers.contains($0.id) } }
    func entities(matching string: String) async throws -> [AirfieldEntity] {
        AirfieldEntity.all.filter { $0.name.localizedCaseInsensitiveContains(string) || $0.id.caseInsensitiveCompare(string) == .orderedSame }
    }
    func suggestedEntities() async throws -> [AirfieldEntity] { AirfieldEntity.all }
}

/// What Siri knows without any setting up. Hebrew phrases: he.lproj/AppShortcuts.strings.
@available(iOS 16.0, *)
struct NavAidShortcuts: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: NearestAirfieldIntent(), phrases: [
            "Nearest airfield in \(.applicationName)",
            "\(.applicationName) nearest airfield",
        ], shortTitle: "Nearest airfield", systemImageName: "airplane.arrival")
        AppShortcut(intent: NextWaypointIntent(), phrases: [
            "Next waypoint in \(.applicationName)",
            "\(.applicationName) next waypoint",
        ], shortTitle: "Next waypoint", systemImageName: "location.north.fill")
        AppShortcut(intent: TimeToDestinationIntent(), phrases: [
            "Time to destination in \(.applicationName)",
            "\(.applicationName) time to destination",
        ], shortTitle: "Time to destination", systemImageName: "clock")
        AppShortcut(intent: AirfieldFrequencyIntent(), phrases: [
            "Frequency for \(\.$airfield) in \(.applicationName)",
            "\(.applicationName) frequency for \(\.$airfield)",
            "Airfield frequency in \(.applicationName)",
        ], shortTitle: "Airfield frequency", systemImageName: "antenna.radiowaves.left.and.right")
    }
}
