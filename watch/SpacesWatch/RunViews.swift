// What a watch space with a watch.json runs: a workout (start, the live screen in its layout, the summary) or a
// tracker's buttons. Its declaration is `WatchSpace` (Space.swift).
import SwiftUI

struct WorkoutStart: View {
    let space: WatchSpace
    @StateObject private var workout: Workout

    init(space: WatchSpace) {
        self.space = space
        _workout = StateObject(wrappedValue: Workout(space: space))
    }

    var body: some View {
        Group {
            if let ended = workout.ended { Summary(record: ended, problem: workout.problem, accent: space.accent) }
            else if workout.running { Live(workout: workout) }
            else {
                VStack(spacing: 10) {
                    Image(systemName: space.symbol ?? "figure.run").font(.system(size: 34)).foregroundStyle(space.accent)
                    Text(space.name).font(.headline)
                    Button("Start") { Task { await workout.start() } }.tint(space.accent)
                    if let problem = workout.problem { Text(problem).font(.footnote).foregroundStyle(.orange) }
                }
            }
        }
        .navigationBarBackButtonHidden(workout.running)
        .task {
            // Tried in the simulator: `-simulate -start` starts the workout, `-end <seconds>` ends it after that long.
            let arguments = ProcessInfo.processInfo.arguments
            guard arguments.contains("-simulate"), arguments.contains("-start"), !workout.running, workout.ended == nil else { return }
            await workout.start()
            if let at = arguments.firstIndex(of: "-end"), at + 1 < arguments.count, let seconds = Double(arguments[at + 1]) {
                try? await Task.sleep(for: .seconds(seconds))
                await workout.end()
            }
        }
    }
}

struct Live: View {
    @ObservedObject var workout: Workout

    var space: WatchSpace { workout.space }
    var fields: [Metric] { Array((space.fields ?? [.elapsed, .distance, .pace, .heartRate]).prefix(4)) }

    var body: some View {
        TabView {
            VStack(alignment: .leading, spacing: 4) {
                switch space.layout {
                case "hero": hero
                case "rings": rings
                case "grid": grid
                default: stack
                }
                if let said = workout.said {
                    Text(said).font(.footnote.bold()).foregroundStyle(.black)
                        .padding(.horizontal, 8).padding(.vertical, 3).background(space.accent, in: Capsule())
                }
                Spacer(minLength: 0)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 14) {
                Button { Task { await workout.end() } } label: { Image(systemName: "xmark") }.tint(.red)
                Button { workout.pause() } label: { Image(systemName: workout.paused ? "play.fill" : "pause.fill") }.tint(space.accent)
            }
        }
        .tabViewStyle(.verticalPage)
    }

    func text(_ metric: Metric) -> String { Format.field(metric, workout.value(metric)).text }
    func label(_ metric: Metric) -> String { Format.field(metric, workout.value(metric)).label }

    var stack: some View {
        ForEach(fields, id: \.self) { metric in
            HStack(alignment: .firstTextBaseline) {
                Text(text(metric))
                    .font(.system(size: metric == .elapsed ? 30 : 24, weight: .semibold, design: .rounded))
                    .monospacedDigit().foregroundStyle(space.color(metric))
                Spacer(minLength: 0)
                Text(label(metric)).font(.caption2).foregroundStyle(.secondary)
            }
        }
    }

    var hero: some View {
        let main = space.hero ?? fields.first ?? .elapsed
        let rest = fields.filter { $0 != main }
        return VStack(alignment: .leading, spacing: 6) {
            Text(label(main)).font(.caption2).foregroundStyle(.secondary)
            Text(text(main))
                .font(.system(size: 44, weight: .bold, design: .rounded))
                .monospacedDigit().minimumScaleFactor(0.5).lineLimit(1)
                .foregroundStyle(space.color(main))
            HStack(alignment: .top, spacing: 10) {
                ForEach(rest, id: \.self) { metric in
                    VStack(alignment: .leading, spacing: 0) {
                        Text(text(metric)).font(.system(size: 15, weight: .semibold, design: .rounded)).monospacedDigit()
                            .foregroundStyle(space.color(metric)).minimumScaleFactor(0.6).lineLimit(1)
                        Text(label(metric)).font(.system(size: 10)).foregroundStyle(.secondary)
                    }
                }
            }
        }
    }

    var rings: some View {
        let heart = min(1, max(0, (workout.heartRate - 60) / 130))
        let km = workout.distance / 1000
        return ZStack {
            Circle().stroke(Color.red.opacity(0.2), lineWidth: 9)
            Circle().trim(from: 0, to: heart).stroke(Color.red, style: StrokeStyle(lineWidth: 9, lineCap: .round)).rotationEffect(.degrees(-90))
            Circle().inset(by: 13).stroke(space.accent.opacity(0.2), lineWidth: 9)
            Circle().inset(by: 13).trim(from: 0, to: km - km.rounded(.down)).stroke(space.accent, style: StrokeStyle(lineWidth: 9, lineCap: .round)).rotationEffect(.degrees(-90))
            VStack(spacing: 0) {
                Text(Format.time(workout.elapsed)).font(.system(size: 26, weight: .bold, design: .rounded)).monospacedDigit()
                Text(Format.km(workout.distance)).font(.system(size: 13, weight: .semibold, design: .rounded)).foregroundStyle(space.accent)
                Text(workout.heartRate > 0 ? "\(Int(workout.heartRate)) bpm" : "–").font(.system(size: 12, weight: .semibold, design: .rounded)).foregroundStyle(.red)
            }
        }
        .padding(6)
        .frame(maxWidth: .infinity)
    }

    var grid: some View {
        LazyVGrid(columns: [GridItem(.flexible(), spacing: 6), GridItem(.flexible(), spacing: 6)], spacing: 6) {
            ForEach(fields, id: \.self) { metric in
                VStack(alignment: .leading, spacing: 2) {
                    Text(label(metric)).font(.system(size: 10)).foregroundStyle(.secondary)
                    Text(text(metric)).font(.system(size: 18, weight: .semibold, design: .rounded)).monospacedDigit()
                        .minimumScaleFactor(0.5).lineLimit(1).foregroundStyle(space.color(metric))
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(8)
                .background(space.color(metric).opacity(0.14), in: RoundedRectangle(cornerRadius: 12))
            }
        }
    }
}

struct Summary: View {
    let record: [String: Any]
    let problem: String?
    var accent: Color = .green

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text("Saved").font(.headline).foregroundStyle(accent)
                row("Distance", Format.km(Double(record["metres"] as? Int ?? 0)))
                row("Time", Format.time(Double(record["seconds"] as? Int ?? 0)))
                row("Pace", Format.pace(Double(record["paceSecondsPerKm"] as? Int ?? 0)))
                row("Avg heart", "\(record["avgHeartRate"] as? Int ?? 0) bpm")
                row("Energy", "\(record["kcal"] as? Int ?? 0) kcal")
                Text(problem ?? "Sent to your Mac.").font(.footnote).foregroundStyle(problem == nil ? Color.secondary : Color.orange)
            }
        }
    }

    func row(_ label: String, _ value: String) -> some View {
        HStack { Text(label).foregroundStyle(.secondary); Spacer(); Text(value).monospacedDigit() }.font(.body)
    }
}

struct TrackerView: View {
    let space: WatchSpace
    @State private var said: String?

    func press(_ button: TrackerButton) {
        var record = (button.record ?? [:]).mapValues(\.any)
        record["id"] = UUID().uuidString.lowercased()
        record["at"] = Int64(Date().timeIntervalSince1970 * 1000) // Int is 32 bits on the watch
        record["label"] = button.label
        record["from"] = "watch"
        Task {
            do { try await Brain.shared.add(space.saveKey, [record], from: space.computer); said = "Added \(button.label)" }
            catch { said = error.localizedDescription }
        }
    }

    var body: some View {
        ScrollView {
            VStack(spacing: 8) {
                ForEach(space.buttons ?? []) { button in
                    Button {
                        press(button)
                    } label: { Label(button.label, systemImage: button.symbol ?? "plus") }
                    .tint(space.accent)
                }
                if let said { Text(said).font(.footnote).foregroundStyle(.secondary) }
            }
        }
        .navigationTitle(space.name)
        .task {
            // Tried in the simulator: `-press <label>` presses that button as a tap would.
            let arguments = ProcessInfo.processInfo.arguments
            if let at = arguments.firstIndex(of: "-press"), at + 1 < arguments.count, let button = space.buttons?.first(where: { $0.label == arguments[at + 1] }) {
                press(button)
            }
        }
    }
}
