// Spaces on Apple Watch: every space of the Mac, as the sidebar has them, each opening a page of its own in its
// colour: its glance (figures, a ring, bars, a list), its workout or tracker when it has a watch.json, and Ask, which
// sends what the person says to the space's agent and shows the answer.
//
// Design defaults, so a space looks right on the wrist with nothing written for it: the space's tint is its accent
// on the Mac; the first figure is the large one, in the tint or its tone; a ring stands beside it; then the bars, the
// list and one line. Black backgrounds, rounded figures, one action per screen.
import SwiftUI
import WatchKit
import WidgetKit

@main
struct SpacesWatchApp: App {
    @StateObject private var spaces = Spaces()

    var body: some Scene {
        WindowGroup { HomeView().environmentObject(spaces) }
    }
}

@MainActor
final class Spaces: ObservableObject {
    @Published var home = Home.cached
    @Published var problem: String?
    @Published var loading = false
    @Published var faces = Faces.ids
    /// Where the window is: a space id, "ask:<id>", "run:<id>", "screen:<id>:<screen>".
    @Published var path: [String] = []
    private var runs: [String: SpaceRun] = [:]
    /// Talk from the top of the list: a conversation of its own, in no space.
    var everywhere: HomeSpace { HomeSpace(computer: home?.computer, id: "", name: "Spaces", tint: "#4b82f7") }

    /// The run of a space made of screens: one per space while the app is open, so its state and workout outlive
    /// its screens (a rest timer goes on while the person looks at another).
    func run(_ space: WatchSpace) -> SpaceRun {
        if let known = runs[space.cacheID], known.space == space { return known }
        runs[space.cacheID]?.stop()
        let made = SpaceRun(space: space)
        made.navigate = { [weak self] move in if self?.home?.computer == space.computer { self?.move(space.id, move) } }
        runs[space.cacheID] = made
        return made
    }

    private func move(_ id: String, _ move: SpaceRun.Navigation) {
        let mine = { (one: String) in one == "run:\(id)" || one.hasPrefix("screen:\(id):") }
        switch move {
        case .push(let screen): path.append("screen:\(id):\(screen)")
        case .replace(let screen):
            if let last = path.last, mine(last) { path.removeLast() }
            path.append("screen:\(id):\(screen)")
        case .back(let n): path.removeLast(min(n, path.count))
        case .close: while let last = path.last, mine(last) { path.removeLast() }
        }
    }

    func refresh() async {
        loading = true
        defer { loading = false }
        do {
            // Tried in the simulator: `-home <file>` reads what watch.home answered from a file of the Mac.
            let arguments = ProcessInfo.processInfo.arguments
            let file = arguments.firstIndex(of: "-home").flatMap { $0 + 1 < arguments.count ? arguments[$0 + 1] : nil }
            let answer = try file.map { try JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: $0))) }
            let result = if let answer { Home.decode(answer) } else { try await Brain.shared.home() }
            if let fresh = result {
                // A navigation path names spaces by id. Do not reinterpret a live workout or chat on a different computer.
                if !path.isEmpty, let home, fresh.computer != home.computer { return }
                home = fresh
                Home.cached = fresh
                WidgetCenter.shared.reloadAllTimelines()
            }
            problem = nil
        } catch {
            problem = error.localizedDescription
        }
    }

    /// One space's glance, fresh, put in place in the list (a task space's comes only this way).
    func refresh(_ id: String) async {
        if ProcessInfo.processInfo.arguments.contains("-home") { return }
        guard let space = home?.space(id), let value = try? await Brain.shared.call("watch.glance", ["space": id], from: space.computer) else { return }
        // A space with no glance answers null: JSONSerialization raises (it does not throw) on anything but an
        // object or an array, so only those are handed to it.
        let glance = (value is [String: Any] && JSONSerialization.isValidJSONObject(value)
            ? try? JSONSerialization.data(withJSONObject: value) : nil).flatMap { try? JSONDecoder().decode(Glance.self, from: $0) }
        guard var home, home.computer == space.computer, let at = home.spaces.firstIndex(where: { $0.id == id }) else { return }
        home.spaces[at].glance = glance
        self.home = home
        Home.cached = home
        if faces.contains(id) { WidgetCenter.shared.reloadAllTimelines() }
    }

    func toggleFace(_ id: String) {
        if let at = faces.firstIndex(of: id) { faces.remove(at: at) } else { faces.insert(id, at: 0) }
        Faces.ids = faces
        WidgetCenter.shared.reloadAllTimelines()
    }
}

struct HomeView: View {
    @EnvironmentObject private var spaces: Spaces

    var body: some View {
        NavigationStack(path: $spaces.path) {
            List {
                NavigationLink(value: "talk") {
                    Label("Talk", systemImage: "waveform").font(.headline).frame(maxWidth: .infinity)
                }
                .listRowBackground(Capsule().fill(Color.accentColor))
                if let home = spaces.home {
                    let pinned = spaces.faces.compactMap { home.space($0) }
                    if !pinned.isEmpty {
                        Section { ForEach(pinned) { space in SpaceRow(space: space, home: home, glanced: true) } }
                    }
                    let runs = home.spaces.filter { $0.run != nil && !spaces.faces.contains($0.id) }
                    if !runs.isEmpty {
                        Section("Start") { ForEach(runs) { space in SpaceRow(space: space, home: home, glanced: true) } }
                    }
                    Section("Spaces") { ForEach(home.top) { space in SpaceRow(space: space, home: home, glanced: false) } }
                } else if spaces.problem == nil {
                    HStack { ProgressView().frame(width: 20); Text("Asking your Mac…").font(.footnote).foregroundStyle(.secondary) }
                }
                if let problem = spaces.problem {
                    Text(problem).font(.footnote).foregroundStyle(.orange)
                }
            }
            .navigationTitle("Spaces")
            .navigationDestination(for: String.self) { id in
                if id.hasPrefix("ask:"), let space = spaces.home?.space(String(id.dropFirst(4))) { TalkView(space: space) }
                else if id == "talk" {
                    if spaces.home != nil { TalkView(space: spaces.everywhere, fresh: true) }
                    else { Text(spaces.problem ?? "Waiting for your computer…") }
                }
                else if id.hasPrefix("talks:"), let space = spaces.home?.space(String(id.dropFirst(6))) { TalkHome(space: space) }
                else if id.hasPrefix("run:"), let run = spaces.home?.space(String(id.dropFirst(4)))?.run { RunStart(space: run) }
                else if id.hasPrefix("screen:"), case let parts = id.split(separator: ":", maxSplits: 2), parts.count == 3,
                        let run = spaces.home?.space(String(parts[1]))?.run { ScreenView(run: spaces.run(run), id: String(parts[2])) }
                else { SpacePage(id: id) }
            }
            .task {
                await spaces.refresh()
                // Tried in the simulator: `-faces <dir>` draws the complications of the first spaces on the face into
                // PNGs there (a face cannot be edited from a script), then goes on as usual.
                if let at = ProcessInfo.processInfo.arguments.firstIndex(of: "-faces"), at + 1 < ProcessInfo.processInfo.arguments.count {
                    FacePictures.draw(into: ProcessInfo.processInfo.arguments[at + 1], home: spaces.home)
                }
                // Tried in the simulator: `-open <space id>` opens that space as a tap would.
                let arguments = ProcessInfo.processInfo.arguments
                if let at = arguments.firstIndex(of: "-open"), at + 1 < arguments.count {
                    spaces.path = [arguments[at + 1]] + (arguments.contains("-ask") ? ["ask:\(arguments[at + 1])"] : [])
                        + (arguments.contains("-split") ? ["run:\(arguments[at + 1])"] : [])
                }
            }
            .refreshable { await spaces.refresh() }
            .onReceive(NotificationCenter.default.publisher(for: Brain.reachable)) { _ in Task { await spaces.refresh() } }
            .onOpenURL { url in
                // A complication opens its space: spaces://space/<id>.
                if url.host == "space", let id = url.pathComponents.dropFirst().first { spaces.path = [id] }
                // The talk complication: spaces://talk, or spaces://talk/<id> to talk in that space.
                if url.host == "talk" {
                    if let id = url.pathComponents.dropFirst().first { spaces.path = [id, "ask:\(id)"] } else { spaces.path = ["talk"] }
                }
            }
        }
    }
}

/// A space in a list: its tile, its name, and its first figure (or what it is about) under it.
struct SpaceRow: View {
    let space: HomeSpace
    let home: Home
    let glanced: Bool

    var body: some View {
        NavigationLink(value: space.id) {
            HStack(spacing: 10) {
                Tile(symbol: space.glyph, accent: space.accent, size: 30)
                VStack(alignment: .leading, spacing: 1) {
                    HStack(spacing: 4) {
                        Text(space.name).font(.headline).lineLimit(1)
                        if space.busy == true { Circle().fill(space.accent).frame(width: 6, height: 6) }
                    }
                    if let line { Text(line).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 0)
                let count = home.within(space.id).count
                if count > 0 && !glanced { Text("\(count)").font(.caption2.monospacedDigit()).foregroundStyle(.secondary) }
            }
            .padding(.vertical, 3)
        }
    }

    var line: String? {
        if let figure = space.glance?.figures?.first { return [figure.value, figure.unit].compactMap { $0 }.joined(separator: " ") }
        if let note = space.glance?.note { return note }
        return glanced ? space.about : nil
    }
}

/// A space's mark: its symbol, white, on a rounded square of its colour.
struct Tile: View {
    let symbol: String
    let accent: Color
    var size: CGFloat = 30

    var body: some View {
        Image(systemName: symbol)
            .font(.system(size: size * 0.5, weight: .semibold))
            .foregroundStyle(.white)
            .frame(width: size, height: size)
            .background(accent.gradient, in: RoundedRectangle(cornerRadius: size * 0.3, style: .continuous))
    }
}

/// One space on the wrist: its glance, what it runs, Ask, and the spaces within it.
struct SpacePage: View {
    let id: String
    @EnvironmentObject private var spaces: Spaces

    var space: HomeSpace? { spaces.home?.space(id) }

    var body: some View {
        if let space, let home = spaces.home {
            ScrollViewReader { reader in
            ScrollView {
                VStack(alignment: .leading, spacing: 12) {
                    HStack(spacing: 8) {
                        Tile(symbol: space.glyph, accent: space.accent, size: 24)
                        Text(space.name).font(.headline).lineLimit(2)
                    }
                    if let glance = space.glance, !glance.isEmpty {
                        GlanceView(glance: glance, accent: space.accent)
                    } else if let about = space.about, !about.isEmpty {
                        Text(about).font(.footnote).foregroundStyle(.secondary)
                    }
                    if let run = space.run {
                        NavigationLink(value: "run:\(space.id)") {
                            Label(run.kind == "tracker" ? "Log" : "Start", systemImage: run.kind == "tracker" ? "plus" : "play.fill")
                                .frame(maxWidth: .infinity)
                        }
                        .tint(space.accent)
                        .buttonStyle(.borderedProminent)
                    }
                    HStack(spacing: 6) {
                        NavigationLink(value: "ask:\(space.id)") {
                            Label("Talk", systemImage: "waveform").frame(maxWidth: .infinity)
                        }
                        NavigationLink(value: "talks:\(space.id)") { Image(systemName: "clock.arrow.circlepath") }
                            .frame(width: 44)
                    }
                    .buttonStyle(.bordered)
                    .tint(space.accent)
                    let children = home.within(space.id)
                    if !children.isEmpty {
                        Text("Within").font(.caption2).foregroundStyle(.secondary).padding(.top, 4)
                        ForEach(children) { child in
                            NavigationLink(value: child.id) {
                                HStack(spacing: 8) {
                                    Tile(symbol: child.glyph, accent: child.accent, size: 22)
                                    Text(child.name).font(.footnote).lineLimit(1)
                                    Spacer(minLength: 0)
                                    if let figure = child.glance?.figures?.first {
                                        Text(figure.value).font(.footnote.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1)
                                    }
                                }
                            }
                            .buttonStyle(.plain)
                            .padding(.vertical, 6).padding(.horizontal, 8)
                            .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                        }
                    }
                    Button {
                        spaces.toggleFace(space.id)
                    } label: {
                        Label(spaces.faces.contains(space.id) ? "On the watch face" : "Put on the watch face",
                              systemImage: spaces.faces.contains(space.id) ? "checkmark.circle.fill" : "applewatch.watchface")
                            .font(.footnote)
                    }
                    .buttonStyle(.plain)
                    .foregroundStyle(spaces.faces.contains(space.id) ? space.accent : .secondary)
                    .padding(.top, 4)
                    .id("end")
                }
                .padding(.horizontal, 6)
            }
            // Tried in the simulator: `-end` scrolls the page to its end.
            .onAppear { if ProcessInfo.processInfo.arguments.contains("-end") { DispatchQueue.main.asyncAfter(deadline: .now() + 1) { reader.scrollTo("end", anchor: .bottom) } } }
            }
            .containerBackground(space.accent.gradient.opacity(0.25), for: .navigation)
            .task { await spaces.refresh(id) }
        } else {
            ProgressView()
        }
    }
}

/// A glance, with the watch's defaults: the first figure large, a ring beside it, the other figures under it two by
/// two, then the bars, the list, and the line.
struct GlanceView: View {
    let glance: Glance
    let accent: Color

    var body: some View {
        let figures = glance.figures ?? []
        VStack(alignment: .leading, spacing: 10) {
            HStack(alignment: .center, spacing: 8) {
                if let first = figures.first {
                    VStack(alignment: .leading, spacing: 0) {
                        Text(first.label).font(.caption2).foregroundStyle(.secondary).lineLimit(1)
                        Text(first.value)
                            .font(.system(size: 34, weight: .bold, design: .rounded)).monospacedDigit()
                            .foregroundStyle(Color.tone(first.tone, accent: accent) ?? accent)
                            .lineLimit(1).minimumScaleFactor(0.5)
                        if let unit = first.unit, !unit.isEmpty { Text(unit).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                    }
                    Spacer(minLength: 0)
                }
                if let ring = glance.ring { RingView(ring: ring, accent: accent, size: figures.isEmpty ? 70 : 52) }
            }
            if figures.count > 1 {
                LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
                    ForEach(Array(figures.dropFirst().prefix(4)), id: \.self) { figure in
                        VStack(alignment: .leading, spacing: 0) {
                            Text(figure.label).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1)
                            HStack(alignment: .firstTextBaseline, spacing: 2) {
                                Text(figure.value).font(.system(size: 17, weight: .semibold, design: .rounded)).monospacedDigit()
                                    .foregroundStyle(Color.tone(figure.tone, accent: accent) ?? .primary)
                                if let unit = figure.unit, !unit.isEmpty { Text(unit).font(.system(size: 10)).foregroundStyle(.secondary) }
                            }
                            .lineLimit(1).minimumScaleFactor(0.6)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(7)
                        .background(Color.white.opacity(0.08), in: RoundedRectangle(cornerRadius: 10, style: .continuous))
                    }
                }
            }
            if let bars = glance.bars, !bars.values.isEmpty { BarsView(bars: bars, accent: accent) }
            if let list = glance.list, !list.isEmpty {
                VStack(alignment: .leading, spacing: 6) {
                    ForEach(Array(list.prefix(8).enumerated()), id: \.offset) { _, row in
                        HStack(alignment: .top, spacing: 6) {
                            Circle().fill(Color.tone(row.tone, accent: accent) ?? Color.white.opacity(0.3)).frame(width: 6, height: 6).padding(.top, 5)
                            VStack(alignment: .leading, spacing: 0) {
                                Text(row.title).font(.footnote).lineLimit(2)
                                if let detail = row.detail { Text(detail).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
                            }
                        }
                    }
                }
            }
            if let note = glance.note { Text(note).font(.caption2).foregroundStyle(.secondary) }
        }
    }
}

struct RingView: View {
    let ring: GlanceRing
    let accent: Color
    var size: CGFloat = 52

    var body: some View {
        ZStack {
            Circle().inset(by: size * 0.065).stroke(accent.opacity(0.22), lineWidth: size * 0.13)
            Circle().inset(by: size * 0.065).trim(from: 0, to: max(0.001, min(1, ring.value)))
                .stroke(accent, style: StrokeStyle(lineWidth: size * 0.13, lineCap: .round))
                .rotationEffect(.degrees(-90))
            Text(ring.text).font(.system(size: size * 0.24, weight: .bold, design: .rounded)).monospacedDigit()
                .lineLimit(1).minimumScaleFactor(0.5).padding(size * 0.18)
        }
        .frame(width: size, height: size)
        .accessibilityLabel("\(ring.label) \(ring.text)")
    }
}

struct BarsView: View {
    let bars: GlanceBars
    let accent: Color

    var body: some View {
        let top = max(bars.values.max() ?? 0, 0.0001)
        VStack(alignment: .leading, spacing: 4) {
            Text(bars.label).font(.caption2).foregroundStyle(.secondary)
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Array(bars.values.enumerated()), id: \.offset) { at, value in
                    VStack(spacing: 2) {
                        RoundedRectangle(cornerRadius: 2, style: .continuous)
                            .fill(at == bars.values.count - 1 ? accent : accent.opacity(0.45))
                            .frame(height: max(2, CGFloat(value / top) * 44))
                        if let marks = bars.marks, at < marks.count {
                            Text(marks[at]).font(.system(size: 8)).foregroundStyle(.secondary)
                        }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: bars.marks == nil ? 44 : 56, alignment: .bottom)
        }
    }
}

/// Ask a space's agent: dictate (or Scribble), send, and read what it is doing and its answer as it comes.

/// What a space's watch.json runs: its screens, or one of the kinds built in before screens (workout, sets, tracker).
struct RunStart: View {
    let space: WatchSpace

    var body: some View {
        // A declaration with screens is played as screens whatever its kind says: a space keeps its old kind (and the
        // fields an older watch app needs) beside its screens, so both kinds of watch play it.
        switch space.screens == nil ? space.kind : "screens" {
        case "workout": WorkoutStart(space: space)
        case "sets": SetsStart(space: space)
        case "tracker": TrackerView(space: space)
        default: ScreensStart(space: space)
        }
    }
}
