// A watch space made of screens: what any space on the wrist is, written by the agent in spaces/<id>/watch.json and
// played here, so a new kind of space never needs a new watch app. The declaration is data, never code: elements to
// draw, actions to do, and expressions (Expr.swift) over the space's own state, the data it loads from the Mac and
// the workout it may run. The whole language is in prompts/app.md, "A space on the Apple Watch".
//
//   { "name": "Water", "symbol": "drop.fill", "tint": "#3da5ff", "kind": "screens", "start": "home",
//     "state": { "ml": 0 },
//     "screens": { "home": { "body": [
//       { "type": "figure", "value": "=ml", "unit": "ml", "label": "Today" },
//       { "type": "button", "label": "Glass", "symbol": "drop", "do": [
//         { "add": "water/log", "record": { "ml": 250 } }, { "set": { "ml": "=ml + 250" } }, { "haptic": "success" } ] }
//     ] } } }
import SwiftUI
import WatchKit

/// One space being played: its state, what it loaded, the screens open, its workout and its triggers.
@MainActor
final class SpaceRun: ObservableObject {
    let space: WatchSpace
    @Published var state: [String: JSONValue]
    @Published var loaded: [String: JSONValue] = [:]
    @Published var now = Date()
    @Published var toast: String?
    @Published var problem: String?
    @Published var loading = false
    private(set) var workout: Workout?
    private var record: JSONValue = .null
    private var tick: Timer?
    private var held: Set<Int> = []
    /// Moves along the window's navigation: `go` pushes a screen, `back` pops, `close` leaves the space's screens.
    var navigate: (Navigation) -> Void = { _ in }

    enum Navigation { case push(String), replace(String), back(Int), close }

    init(space: WatchSpace) {
        self.space = space
        var state = space.state ?? [:]
        if let data = UserDefaults.standard.data(forKey: "kept.\(space.cacheID)"),
           let kept = try? JSONDecoder().decode([String: JSONValue].self, from: data) {
            for name in Self.keep(space) { if let value = kept[name] { state[name] = value } }
        }
        self.state = state
        if let data = UserDefaults.standard.data(forKey: "loaded.\(space.cacheID)"),
           let kept = try? JSONDecoder().decode([String: JSONValue].self, from: data) { loaded = kept }
        tick = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { [weak self] _ in
            Task { @MainActor in self?.second() }
        }
    }

    deinit { tick?.invalidate() }

    static func keep(_ space: WatchSpace) -> [String] { space.keep?.compactMap { if case .string(let s) = $0 { return s }; return nil } ?? [] }

    func stop() { tick?.invalidate(); tick = nil }

    // MARK: values

    var scope: ExprScope { scope([:]) }

    func scope(_ locals: [String: JSONValue]) -> ExprScope {
        ExprScope(locals: locals, lookup: { [unowned self] name in self.lookup(name, locals) }, function: { [unowned self] name in
            if case .string(let text)? = self.space.defs?[name], text.hasPrefix("=") {
                let expr = ExprParser.parse(String(text.dropFirst()))
                if case .lambda = expr { return expr }
            }
            return nil
        })
    }

    private var resolving: Set<String> = []

    private func lookup(_ name: String, _ locals: [String: JSONValue]) -> JSONValue? {
        if let value = state[name] { return value }
        if let value = loaded[name] { return value }
        switch name {
        case "now": return .number((now.timeIntervalSince1970 * 1000).rounded())
        case "workout": return workoutValue
        case "space": return .object(["id": .string(space.id), "name": .string(space.name)])
        default: break
        }
        if let def = space.defs?[name], !resolving.contains(name) {
            resolving.insert(name)
            defer { resolving.remove(name) }
            return Eval.value(def, scope(locals))
        }
        return nil
    }

    var workoutValue: JSONValue {
        guard let workout else { return .object(["running": .bool(false), "record": record]) }
        return .object([
            "running": .bool(workout.running), "paused": .bool(workout.paused),
            "elapsed": .number(workout.elapsed.rounded()), "distance": .number(workout.distance), "pace": .number(workout.pace),
            "heartRate": .number(workout.heartRate.rounded()), "energy": .number(workout.energy), "cadence": .number(workout.cadence),
            "avgHeartRate": .number(Double(workout.averageHeartRate)), "maxHeartRate": .number(Double(workout.maxHeartRate)),
            "record": record,
        ])
    }

    func value(_ value: JSONValue?, _ locals: [String: JSONValue] = [:]) -> JSONValue { Eval.value(value, scope(locals)) }
    func text(_ value: JSONValue?, _ locals: [String: JSONValue] = [:]) -> String { self.value(value, locals).text }

    // MARK: time

    private func second() {
        now = Date()
        checkTriggers()
    }

    /// A trigger does its actions when its `when` becomes true (not again until it has been false): the rest is up,
    /// the heart rate is too high, another kilometre is passed.
    func checkTriggers() {
        for (index, trigger) in (space.triggers ?? []).enumerated() {
            let on = value(trigger["when"]).truthy
            if on && !held.contains(index) {
                held.insert(index)
                Task { await perform(trigger["do"]) }
            } else if !on {
                held.remove(index)
            }
        }
    }

    // MARK: data

    /// What the space reads from the Mac (`load`), through `watch.load` so a long history comes cut to what is asked;
    /// kept on the watch for when the phone is out of reach.
    func load() async {
        guard let load = space.load, !load.isEmpty else { return }
        loading = true
        defer { loading = false }
        do {
            let answer = try await Brain.shared.call("watch.load", ["space": space.id], from: space.computer)
            guard let answer, JSONSerialization.isValidJSONObject(answer) else { return }
            let data = try JSONSerialization.data(withJSONObject: answer)
            loaded = try JSONDecoder().decode([String: JSONValue].self, from: data)
            UserDefaults.standard.set(try? JSONEncoder().encode(loaded), forKey: "loaded.\(space.cacheID)")
            problem = nil
        } catch {
            if loaded.isEmpty { problem = error.localizedDescription }
        }
    }

    private func keepState() {
        let names = Self.keep(space)
        guard !names.isEmpty else { return }
        let kept = state.filter { names.contains($0.key) }
        UserDefaults.standard.set(try? JSONEncoder().encode(kept), forKey: "kept.\(space.cacheID)")
    }

    func set(_ name: String, _ value: JSONValue) {
        state[name] = value
        keepState()
    }

    // MARK: actions

    /// Does a list of actions (or one), in order. Each is an object named by its first key:
    /// set, go, replace, back, close, add, haptic, say, workout, ask, load, run, if, each.
    func perform(_ actions: JSONValue?, _ locals: [String: JSONValue] = [:]) async {
        guard let actions else { return }
        let list: [JSONValue] = if case .array(let items) = actions { items } else { [actions] }
        for action in list {
            let a = action.object
            if let sets = a["set"]?.object {
                // Every value is worked out before any is set, so { "a": "=b", "b": "=a" } swaps.
                let values = sets.mapValues { value($0, locals) }
                for (name, one) in values { state[name] = one }
                keepState()
            }
            if let id = a["go"] { navigate(.push(text(id, locals))) }
            if let id = a["replace"] { navigate(.replace(text(id, locals))) }
            if let n = a["back"] { navigate(.back(max(1, Int(value(n, locals).number ?? 1)))) }
            if a["close"] != nil { navigate(.close) }
            if let key = a["add"] {
                var record = value(a["record"], locals).object
                if record["id"] == nil { record["id"] = .string(UUID().uuidString.lowercased()) }
                if record["at"] == nil { record["at"] = .number((Date().timeIntervalSince1970 * 1000).rounded()) }
                if record["date"] == nil { record["date"] = .string(Eval.day(Date())) }
                record["from"] = .string("watch")
                let any = record.mapValues(\.any)
                do { try await Brain.shared.add(text(key, locals), [any], from: space.computer) }
                catch { problem = error.localizedDescription }
            }
            if let kind = a["haptic"] { Self.haptic(text(kind, locals)) }
            if let words = a["say"] { say(text(words, locals)) }
            if let what = a["workout"] { await workout(text(what, locals)) }
            if let words = a["ask"] {
                let said = text(words, locals)
                if !said.isEmpty { _ = try? await Brain.shared.call("watch.ask", ["space": space.id, "text": said], from: space.computer) }
            }
            if a["load"] != nil { await load() }
            if let name = a["run"], let named = space.actions?[text(name, locals)] { await perform(named, locals) }
            if let test = a["if"] {
                await perform(value(test, locals).truthy ? a["then"] : a["else"], locals)
            }
            if let items = a["each"] {
                let name = a["as"]?.text ?? "item"
                for (i, item) in value(items, locals).list.enumerated() {
                    await perform(a["do"], locals.merging([name: item, "index": .number(Double(i))]) { $1 })
                }
            }
        }
        checkTriggers()
    }

    func say(_ words: String) {
        toast = words
        WKInterfaceDevice.current().play(.notification)
        Task { try? await Task.sleep(for: .seconds(4)); if toast == words { toast = nil } }
    }

    static func haptic(_ name: String) {
        let kind: WKHapticType = switch name {
        case "success": .success
        case "failure": .failure
        case "retry": .retry
        case "start": .start
        case "stop": .stop
        case "click": .click
        case "up": .directionUp
        case "down": .directionDown
        default: .notification
        }
        WKInterfaceDevice.current().play(kind)
    }

    /// The space's workout of Apple's (`session` in watch.json: { activity, outdoor }): heart rate, distance, energy,
    /// the route outdoors, saved to Health at the end; `workout.record` is then what it recorded.
    func workout(_ what: String) async {
        switch what {
        case "start":
            guard workout?.running != true else { return }
            var config = space
            config.activity = value(space.session?["activity"]).text.isEmpty ? "other" : value(space.session?["activity"]).text
            config.outdoor = value(space.session?["outdoor"]).truthy
            config.alerts = nil
            let workout = Workout(space: config)
            self.workout = workout
            record = .null
            await workout.start()
            if let problem = workout.problem { self.problem = problem }
        case "pause": if workout?.paused == false { workout?.pause() }
        case "resume": if workout?.paused == true { workout?.pause() }
        case "end":
            guard let workout, workout.running else { return }
            await workout.end(saveRecord: false)
            if let ended = workout.ended, JSONSerialization.isValidJSONObject(ended),
               let data = try? JSONSerialization.data(withJSONObject: ended) {
                record = (try? JSONDecoder().decode(JSONValue.self, from: data)) ?? .null
            }
        default: break
        }
        objectWillChange.send()
    }
}

// MARK: - drawing

/// One screen of a space: its body, the toast over it, the screen's menu in the corner.
struct ScreenView: View {
    @ObservedObject var run: SpaceRun
    let id: String
    @State private var menu = false

    var screen: JSONValue { run.space.screens?[id] ?? .null }

    var body: some View {
        let s = screen
        let accent = run.space.accent
        let title = run.text(s["title"])
        return ScrollView {
            VStack(alignment: .leading, spacing: CGFloat(s["spacing"].number ?? 8)) {
                Blocks(run: run, items: s["body"], locals: [:])
                if let problem = run.problem { Text(problem).font(.caption2).foregroundStyle(.orange) }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 4)
        }
        .overlay(alignment: .bottom) {
            if let toast = run.toast {
                Text(toast).font(.footnote.bold()).foregroundStyle(.black).multilineTextAlignment(.center)
                    .padding(.horizontal, 10).padding(.vertical, 5).background(accent, in: Capsule())
                    .transition(.move(edge: .bottom).combined(with: .opacity))
            }
        }
        .navigationTitle(title)
        .navigationBarBackButtonHidden(s["back"] == .bool(false) || (s["back"].isString && !run.value(s["back"]).truthy))
        .toolbar {
            if !s["menu"].list.isEmpty {
                ToolbarItem(placement: .topBarTrailing) { Button { menu = true } label: { Image(systemName: "ellipsis") } }
            }
        }
        .confirmationDialog(title.isEmpty ? run.space.name : title, isPresented: $menu) {
            ForEach(Array(s["menu"].list.enumerated()), id: \.offset) { _, item in
                Button(run.text(item["label"]), role: item["style"] == .string("destructive") ? .destructive : nil) {
                    Task { await run.perform(item["do"]) }
                }
            }
        }
        .containerBackground(accent.gradient.opacity(0.22), for: .navigation)
        .task(id: id) { await run.perform(s["enter"]) }
    }
}

/// A list of elements, each drawn by its `type`; one whose `when` is false is left out.
struct Blocks: View {
    @ObservedObject var run: SpaceRun
    let items: JSONValue
    let locals: [String: JSONValue]

    var body: some View {
        ForEach(Array(items.list.enumerated()), id: \.offset) { _, item in
            if item["type"].text == "if" || item["when"].isNull || run.value(item["when"], locals).truthy {
                Element(run: run, item: item, locals: locals)
            }
        }
    }
}

struct Element: View {
    @ObservedObject var run: SpaceRun
    let item: JSONValue
    let locals: [String: JSONValue]

    var accent: Color { run.space.accent }
    func v(_ key: String) -> JSONValue { run.value(item[key], locals) }
    func t(_ key: String) -> String { run.text(item[key], locals) }
    func color(_ key: String = "color", _ fallback: Color? = nil) -> Color { Paint.color(v(key).text, accent: accent) ?? fallback ?? .primary }

    var body: some View {
        switch item["type"].text {
        case "text": textView
        case "figure": figure
        case "figures": figures
        case "ring": ring
        case "progress": progress
        case "bars": bars
        case "dots": dots
        case "button": button(item, locals)
        case "buttons": buttons
        case "stepper": stepper
        case "toggle": toggle
        case "picker": picker
        case "input": input
        case "list": listView
        case "each": each
        case "row": row
        case "stack": stack
        case "timer": timer
        case "symbol": symbol
        case "divider": Divider()
        case "spacer": Spacer(minLength: CGFloat(v("size").number ?? 4))
        case "if": Blocks(run: run, items: v("when").truthy ? item["then"] : item["else"], locals: locals)
        default: EmptyView()
        }
    }

    // text: { text, style: title | headline | body | footnote | caption, color, align, lines }
    var textView: some View {
        let font: Font = switch t("style") {
        case "title": .system(size: 20, weight: .bold, design: .rounded)
        case "headline": .headline
        case "footnote": .footnote
        case "caption": .caption2
        default: .body
        }
        let lines = v("lines").number.map(Int.init)
        return Text(t("text")).font(font).foregroundStyle(item["color"].isNull ? (t("style") == "caption" ? .secondary : .primary) : color())
            .multilineTextAlignment(t("align") == "center" ? .center : .leading)
            .lineLimit(lines).fixedSize(horizontal: false, vertical: lines == nil)
            .frame(maxWidth: .infinity, alignment: t("align") == "center" ? .center : .leading)
    }

    // figure: { value, unit, label, color, size: hero | large | small }, and `crown` like a stepper's
    @ViewBuilder var figure: some View {
        let size: CGFloat = switch t("size") { case "hero": 44; case "small": 18; case "medium": 26; default: 34 }
        let body = VStack(alignment: .leading, spacing: 0) {
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary) }
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(t("value")).font(.system(size: size, weight: .bold, design: .rounded)).monospacedDigit()
                    .foregroundStyle(color("color", accent)).minimumScaleFactor(0.5).lineLimit(1)
                if !t("unit").isEmpty { Text(t("unit")).font(.footnote).foregroundStyle(.secondary) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        if let crown = item["crown"].object["bind"]?.text, !crown.isEmpty { Crowned(run: run, spec: item["crown"], locals: locals) { body } }
        else { body }
    }

    // figures: { items: [{ label, value, unit, color }] }, two by two
    var figures: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], alignment: .leading, spacing: 6) {
            ForEach(Array(v("items").list.enumerated()), id: \.offset) { _, one in
                VStack(alignment: .leading, spacing: 0) {
                    Text(one["label"].text).font(.system(size: 10)).foregroundStyle(.secondary).lineLimit(1)
                    HStack(alignment: .firstTextBaseline, spacing: 2) {
                        Text(one["value"].text).font(.system(size: 18, weight: .semibold, design: .rounded)).monospacedDigit()
                            .minimumScaleFactor(0.5).lineLimit(1)
                            .foregroundStyle(Paint.color(one["color"].text, accent: accent) ?? .primary)
                        if !one["unit"].text.isEmpty { Text(one["unit"].text).font(.system(size: 10)).foregroundStyle(.secondary) }
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(7)
                .background((Paint.color(one["color"].text, accent: accent) ?? .white).opacity(0.12), in: RoundedRectangle(cornerRadius: 10))
            }
        }
    }

    // ring: { value: 0…1, text, label, color, size }
    var ring: some View {
        let fill = min(1, max(0, v("value").number ?? 0))
        let size = CGFloat(v("size").number ?? 80)
        return VStack(spacing: 2) {
            ZStack {
                Circle().stroke(color("color", accent).opacity(0.2), lineWidth: size / 10)
                Circle().trim(from: 0, to: fill).stroke(color("color", accent), style: StrokeStyle(lineWidth: size / 10, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(t("text")).font(.system(size: size / 3.6, weight: .bold, design: .rounded)).monospacedDigit().minimumScaleFactor(0.5)
            }
            .frame(width: size, height: size)
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary) }
        }
        .frame(maxWidth: .infinity)
    }

    // progress: { value: 0…1, label, color }
    var progress: some View {
        VStack(alignment: .leading, spacing: 2) {
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary) }
            GeometryReader { box in
                ZStack(alignment: .leading) {
                    Capsule().fill(color("color", accent).opacity(0.2))
                    Capsule().fill(color("color", accent)).frame(width: box.size.width * min(1, max(0, v("value").number ?? 0)))
                }
            }
            .frame(height: 6)
        }
    }

    // bars: { values: [numbers], labels?, color, label }
    var bars: some View {
        let values = v("values").list.map { $0.number ?? 0 }
        let top = max(values.max() ?? 0, 0.0001)
        let labels = v("labels").list.map(\.text)
        return VStack(alignment: .leading, spacing: 3) {
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary) }
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(Array(values.enumerated()), id: \.offset) { i, value in
                    VStack(spacing: 1) {
                        RoundedRectangle(cornerRadius: 2).fill(color("color", accent).opacity(i == values.count - 1 ? 1 : 0.6))
                            .frame(height: max(2, 40 * value / top))
                        if i < labels.count { Text(labels[i]).font(.system(size: 8)).foregroundStyle(.secondary).lineLimit(1) }
                    }
                    .frame(maxWidth: .infinity)
                }
            }
            .frame(height: labels.isEmpty ? 40 : 52, alignment: .bottom)
        }
    }

    // dots: { count, done, color }: a row of marks, the first `done` filled, the next one half
    var dots: some View {
        let count = max(1, min(20, Int(v("count").number ?? 1)))
        let done = Int(v("done").number ?? 0)
        return HStack(spacing: 4) {
            ForEach(0..<count, id: \.self) { n in
                Capsule().fill(n < done ? color("color", accent) : (n == done ? color("color", accent).opacity(0.5) : Color.white.opacity(0.18))).frame(height: 5)
            }
        }
    }

    // button: { label, symbol, style: primary | secondary | destructive | plain, color, do }
    func button(_ b: JSONValue, _ locals: [String: JSONValue]) -> some View {
        let label = run.text(b["label"], locals)
        let symbol = run.text(b["symbol"], locals)
        let style = run.text(b["style"], locals)
        let tint = Paint.color(run.text(b["color"], locals), accent: accent) ?? (style == "destructive" ? .red : accent)
        let disabled = !b["enabled"].isNull && !run.value(b["enabled"], locals).truthy
        let content = Group {
            if label.isEmpty { Image(systemName: symbol.isEmpty ? "circle" : symbol) }
            else if symbol.isEmpty { Text(label).lineLimit(2) }
            else { Label(label, systemImage: symbol) }
        }
        .frame(maxWidth: .infinity)
        let press = { Task { await run.perform(b["do"], locals) } }
        return Group {
            switch style {
            case "secondary": Button { _ = press() } label: { content }.buttonStyle(.bordered)
            case "plain": Button { _ = press() } label: { content }.buttonStyle(.plain)
            default: Button { _ = press() } label: { content }.buttonStyle(.borderedProminent)
            }
        }
        .tint(tint)
        .disabled(disabled)
    }

    // buttons: { items: [button, …] } side by side
    var buttons: some View {
        HStack(spacing: 6) {
            ForEach(Array(item["items"].list.enumerated()), id: \.offset) { _, one in button(one, locals) }
        }
    }

    // stepper: { bind, step, min, max, unit, label, crown: true } — − value + ; the Crown turns it too when `crown`
    var stepper: some View {
        let name = t("bind")
        let step = v("step").number ?? 1
        let low = v("min").number ?? -1e9, high = v("max").number ?? 1e9
        let value = run.state[name]?.number ?? 0
        let change = { (by: Double) in run.set(name, .number(min(high, max(low, (( value + by) / step).rounded() * step)))) }
        let row = VStack(alignment: .leading, spacing: 2) {
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary) }
            HStack(spacing: 6) {
                Button { change(-step) } label: { Image(systemName: "minus") }.frame(width: 40).buttonStyle(.bordered)
                HStack(alignment: .firstTextBaseline, spacing: 2) {
                    Text(JSONValue.figure(value)).font(.system(size: 20, weight: .semibold, design: .rounded)).monospacedDigit()
                    if !t("unit").isEmpty { Text(t("unit")).font(.caption2).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity)
                Button { change(step) } label: { Image(systemName: "plus") }.frame(width: 40).buttonStyle(.bordered)
            }
        }
        return Group {
            if v("crown").truthy {
                Crowned(run: run, spec: .object(["bind": .string(name), "step": .number(step), "min": .number(low), "max": .number(high)]), locals: locals) { row }
            } else { row }
        }
    }

    // toggle: { bind, label }
    var toggle: some View {
        let name = t("bind")
        return Toggle(t("label"), isOn: Binding(get: { run.state[name]?.truthy ?? false }, set: { run.set(name, .bool($0)) }))
            .tint(accent)
    }

    // picker: { bind, label, options: [text] or [{ label, value }] }
    var picker: some View {
        let name = t("bind")
        let options: [(String, JSONValue)] = v("options").list.map { one in
            if case .object = one { return (one["label"].text, one["value"]) }
            return (one.text, one)
        }
        return Picker(t("label"), selection: Binding(get: { options.firstIndex { $0.1 == run.state[name] } ?? 0 },
                                                     set: { if $0 < options.count { run.set(name, options[$0].1) } })) {
            ForEach(Array(options.enumerated()), id: \.offset) { i, one in Text(one.0).tag(i) }
        }
        .pickerStyle(.navigationLink)
    }

    // input: { bind, label, placeholder }: dictation, scribble or the keyboard
    var input: some View {
        let name = t("bind")
        return TextField(t("placeholder").isEmpty ? t("label") : t("placeholder"),
                         text: Binding(get: { run.state[name]?.text ?? "" }, set: { run.set(name, .string($0)) }))
    }

    // list: { items, as: "item", title, subtitle, value, symbol, color, badge, do, empty }: rows, each pressable
    var listView: some View {
        let name = item["as"].text.isEmpty ? "item" : item["as"].text
        let rows = v("items").list
        return VStack(alignment: .leading, spacing: 4) {
            if rows.isEmpty, !t("empty").isEmpty { Text(t("empty")).font(.footnote).foregroundStyle(.secondary) }
            ForEach(Array(rows.enumerated()), id: \.offset) { i, one in
                let here = locals.merging([name: one, "index": .number(Double(i))]) { $1 }
                let tint = Paint.color(run.text(item["color"], here), accent: accent) ?? accent
                Button { Task { await run.perform(item["do"], here) } } label: {
                    HStack(spacing: 8) {
                        let symbol = run.text(item["symbol"], here)
                        if !symbol.isEmpty { Image(systemName: symbol).foregroundStyle(tint).frame(width: 20) }
                        VStack(alignment: .leading, spacing: 1) {
                            HStack(spacing: 4) {
                                Text(run.text(item["title"], here)).font(.footnote.weight(.semibold)).lineLimit(2)
                                let badge = run.text(item["badge"], here)
                                if !badge.isEmpty { Text(badge).font(.system(size: 10, weight: .bold)).foregroundStyle(tint) }
                            }
                            let subtitle = run.text(item["subtitle"], here)
                            if !subtitle.isEmpty { Text(subtitle).font(.caption2).foregroundStyle(.secondary).lineLimit(2) }
                        }
                        Spacer(minLength: 0)
                        let value = run.text(item["value"], here)
                        if !value.isEmpty { Text(value).font(.footnote.monospacedDigit()).foregroundStyle(.secondary).lineLimit(1) }
                    }
                    .padding(.vertical, 6).padding(.horizontal, 8)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .background(Color.white.opacity(0.09), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(item["do"].isNull)
            }
        }
    }

    // each: { items, as, body }: the body once for each item
    var each: some View {
        let name = item["as"].text.isEmpty ? "item" : item["as"].text
        return ForEach(Array(v("items").list.enumerated()), id: \.offset) { i, one in
            Blocks(run: run, items: item["body"], locals: locals.merging([name: one, "index": .number(Double(i))]) { $1 })
        }
    }

    // row: { body }: elements side by side; stack: { body }: under each other in a box
    var row: some View {
        HStack(alignment: .center, spacing: 6) { Blocks(run: run, items: item["body"], locals: locals) }
    }
    var stack: some View {
        VStack(alignment: .leading, spacing: 4) { Blocks(run: run, items: item["body"], locals: locals) }
            .padding(8).frame(maxWidth: .infinity, alignment: .leading)
            .background(color("color", .white).opacity(0.1), in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    // timer: { until: ms, total: seconds, label, color, size }: a ring counting down to `until`, or up from `since`
    var timer: some View {
        let nowMs = run.now.timeIntervalSince1970 * 1000
        let counting = !item["since"].isNull
        let seconds = counting ? max(0, (nowMs - (v("since").number ?? nowMs)) / 1000) : max(0, ((v("until").number ?? nowMs) - nowMs) / 1000)
        let total = v("total").number ?? 0
        let fill = counting ? (total > 0 ? min(1, seconds / total) : 1) : (total > 0 ? seconds / total : 0)
        let size = CGFloat(v("size").number ?? 96)
        return VStack(spacing: 2) {
            ZStack {
                Circle().stroke(color("color", accent).opacity(0.2), lineWidth: 8)
                Circle().trim(from: 0, to: fill).stroke(color("color", accent), style: StrokeStyle(lineWidth: 8, lineCap: .round))
                    .rotationEffect(.degrees(-90))
                Text(Format.time(seconds)).font(.system(size: size / 3.2, weight: .bold, design: .rounded)).monospacedDigit()
            }
            .frame(width: size, height: size)
            if !t("label").isEmpty { Text(t("label")).font(.caption2).foregroundStyle(.secondary).lineLimit(1) }
        }
        .frame(maxWidth: .infinity)
    }

    // symbol: { name, color, size }
    var symbol: some View {
        Image(systemName: t("name").isEmpty ? "circle" : t("name")).font(.system(size: CGFloat(v("size").number ?? 30)))
            .foregroundStyle(color("color", accent)).frame(maxWidth: .infinity)
    }
}

/// What the Digital Crown turns: a number in the state, in steps, within its bounds.
struct Crowned<Content: View>: View {
    @ObservedObject var run: SpaceRun
    let spec: JSONValue
    let locals: [String: JSONValue]
    @ViewBuilder let content: () -> Content

    var body: some View {
        let name = run.text(spec["bind"], locals)
        let step = max(0.0001, run.value(spec["step"], locals).number ?? 1)
        let low = run.value(spec["min"], locals).number ?? 0, high = run.value(spec["max"], locals).number ?? 1000
        content()
            .focusable()
            .digitalCrownRotation(Binding(get: { run.state[name]?.number ?? 0 },
                                          set: { run.set(name, .number(min(high, max(low, ($0 / step).rounded() * step)))) }),
                                  from: low, through: high, by: step, sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
    }
}

enum Paint {
    /// A colour by name: accent, ok, warn, bad, secondary, white, red, orange, yellow, green, blue, purple, pink, or "#rrggbb".
    static func color(_ name: String, accent: Color) -> Color? {
        switch name {
        case "": return nil
        case "accent": return accent
        case "ok", "green": return .green
        case "warn", "orange": return .orange
        case "bad", "red": return .red
        case "secondary", "muted": return .secondary
        case "white": return .white
        case "yellow": return .yellow
        case "blue": return .blue
        case "purple": return .purple
        case "pink": return .pink
        case "teal": return .teal
        default: return Color(hex: name)
        }
    }
}

/// A space's screens being played: the first one, with the run made fresh (or the one going on, while its workout runs).
struct ScreensStart: View {
    let space: WatchSpace
    @EnvironmentObject private var spaces: Spaces

    var body: some View {
        let run = spaces.run(space)
        ScreenView(run: run, id: space.start ?? space.screens?.keys.sorted().first ?? "")
            .task {
                await run.load()
                // Tried in the simulator: each `-do '<actions as JSON>'` is done in order, a second apart, as presses would.
                let arguments = ProcessInfo.processInfo.arguments
                for (i, one) in arguments.enumerated() where one == "-do" && i + 1 < arguments.count {
                    try? await Task.sleep(for: .seconds(1))
                    if let actions = try? JSONDecoder().decode(JSONValue.self, from: Data(arguments[i + 1].utf8)) { await run.perform(actions) }
                }
            }
    }
}
