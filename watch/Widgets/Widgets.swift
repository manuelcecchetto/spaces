// Spaces on the watch face: a complication shows one space's first figure (or its ring), in its colour, and opens it.
//
// Which space: the person picks it when editing the face (the intent below lists every space with a glance); a new
// complication takes the first space they put on the face from the app ("Put on the watch face"). The figures are the
// app's cache of `watch.home` (Shelf, a keychain group both share): the app refreshes it whenever it asks the Mac and
// reloads the timelines, and the complication asks for a fresh timeline every 30 minutes besides.
import AppIntents
import SwiftUI
import WidgetKit

struct SpaceEntity: AppEntity {
    let id: String
    let name: String
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Space"
    static var defaultQuery = SpaceQuery()
    var displayRepresentation: DisplayRepresentation { DisplayRepresentation(title: "\(name)") }
}

struct SpaceQuery: EntityQuery {
    private var all: [SpaceEntity] {
        (Home.cached?.spaces ?? []).filter { $0.glance?.figures?.isEmpty == false || $0.glance?.ring != nil }
            .map { SpaceEntity(id: $0.id, name: $0.name) }
    }
    func entities(for identifiers: [String]) async throws -> [SpaceEntity] { all.filter { identifiers.contains($0.id) } }
    func suggestedEntities() async throws -> [SpaceEntity] {
        let faces = Faces.ids
        return all.sorted { (faces.firstIndex(of: $0.id) ?? .max) < (faces.firstIndex(of: $1.id) ?? .max) }
    }
    func defaultResult() async -> SpaceEntity? { try? await suggestedEntities().first }
}

struct PickSpace: WidgetConfigurationIntent {
    static var title: LocalizedStringResource = "Space"
    static var description = IntentDescription("The space whose figure the complication shows.")
    @Parameter(title: "Space") var space: SpaceEntity?
}

struct Entry: TimelineEntry {
    let date: Date
    let space: HomeSpace?
}

struct Provider: AppIntentTimelineProvider {
    func pick(_ intent: PickSpace) -> HomeSpace? {
        let home = Home.cached
        let id = intent.space?.id ?? Faces.ids.first ?? home?.spaces.first(where: { $0.run != nil })?.id
        return id.flatMap { home?.space($0) }
    }
    func placeholder(in context: Context) -> Entry {
        Entry(date: .now, space: HomeSpace(id: "run", name: "Run", symbol: "figure.run", tint: "#ff8a3d",
                                           glance: Glance(figures: [Figure(label: "This week", value: "12.4", unit: "km")])))
    }
    func snapshot(for intent: PickSpace, in context: Context) async -> Entry { Entry(date: .now, space: pick(intent) ?? placeholder(in: context).space) }
    func timeline(for intent: PickSpace, in context: Context) async -> Timeline<Entry> {
        Timeline(entries: [Entry(date: .now, space: pick(intent))], policy: .after(.now.addingTimeInterval(30 * 60)))
    }
    func recommendations() -> [AppIntentRecommendation<PickSpace>] {
        (Home.cached?.spaces ?? []).filter { Faces.ids.contains($0.id) }.map { space in
            let intent = PickSpace()
            intent.space = SpaceEntity(id: space.id, name: space.name)
            return AppIntentRecommendation(intent: intent, description: space.name)
        }
    }
}

struct FaceView: View {
    @Environment(\.widgetFamily) private var family
    let entry: Entry

    var body: some View {
        FaceBody(space: entry.space, family: family == .accessoryCircular ? "circular" : family == .accessoryCorner ? "corner" : family == .accessoryInline ? "inline" : "rectangular")
            .containerBackground(for: .widget) { Color.clear }
            .widgetURL(URL(string: "spaces://space/\(entry.space?.id ?? "")"))
    }
}

struct SpaceComplication: Widget {
    var body: some WidgetConfiguration {
        AppIntentConfiguration(kind: "space", intent: PickSpace.self, provider: Provider()) { entry in FaceView(entry: entry) }
            .configurationDisplayName("Space")
            .description("A space's figure, in its colour.")
            .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryCorner, .accessoryInline])
    }
}

/// Talk from the watch face: the Spaces ring, one tap into talking (spaces://talk).
struct TalkComplication: Widget {
    struct Tick: TimelineEntry { let date: Date }
    struct Ticks: TimelineProvider {
        func placeholder(in context: Context) -> Tick { Tick(date: .now) }
        func getSnapshot(in context: Context, completion: @escaping (Tick) -> Void) { completion(Tick(date: .now)) }
        func getTimeline(in context: Context, completion: @escaping (Timeline<Tick>) -> Void) { completion(Timeline(entries: [Tick(date: .now)], policy: .never)) }
    }
    struct Face: View {
        @Environment(\.widgetFamily) private var family
        var body: some View {
            Group {
                switch family {
                case .accessoryInline: Label("Talk", systemImage: "waveform")
                case .accessoryRectangular:
                    HStack(spacing: 8) {
                        RingMark().frame(width: 40)
                        Text("Talk").font(.headline)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                default: RingMark().padding(6)
                }
            }
            .containerBackground(for: .widget) { Color.clear }
            .widgetURL(URL(string: "spaces://talk"))
        }
    }
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "talk", provider: Ticks()) { _ in Face() }
            .configurationDisplayName("Talk")
            .description("Talk to your agent in one tap.")
            .supportedFamilies([.accessoryCircular, .accessoryRectangular, .accessoryCorner, .accessoryInline])
    }
}

@main
struct SpacesWidgets: WidgetBundle {
    var body: some Widget { SpaceComplication(); TalkComplication() }
}
