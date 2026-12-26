// A "sets" space (strength training, Gym): pick a split, then do it set by set. Each set shows the exercise, which set of
// how many, and the weight and reps to do, starting at what was lifted last time (`watch.plan`); the Digital Crown
// changes the weight, + and − the reps. "Done" adds the set to the space's data and starts the rest timer, which taps
// the wrist when it is up. The whole session is a strength workout of Apple's, so heart rate and energy are recorded and
// it is saved to Health; at the end the session is added to `sessions`.
//
//   watch.json: { "kind": "sets", "activity": "strength", "plan": "gym/splits", "save": "gym/sets",
//                 "sessions": "gym/sessions", "lifts": "gym/lifts", "rest": 90, "step": 2.5 }
import SwiftUI
import WatchKit

struct PlanExercise: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var sets: Int
    var reps: Int
    var rest: Int
    var kg: Double
    var step: Double
}

struct PlanSplit: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var minutes: Double?
    var lastDone: String?
    var exercises: [PlanExercise]
}

struct Plan: Codable {
    var splits: [PlanSplit]
    var due: String?
    var today: String
}

/// The splits to pick from, the one due first.
struct SetsStart: View {
    let space: WatchSpace
    @State private var plan: Plan?
    @State private var problem: String?
    @State private var opened: PlanSplit?

    var body: some View {
        List {
            if let plan {
                let ordered = plan.splits.sorted { a, _ in a.id == plan.due }
                ForEach(ordered) { split in
                    NavigationLink {
                        SetsSession(space: space, split: split, today: plan.today)
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack {
                                Text(split.name).font(.headline)
                                if split.id == plan.due { Text("Due").font(.caption2.bold()).foregroundStyle(space.accent) }
                            }
                            Text(summary(split, today: plan.today)).font(.caption2).foregroundStyle(.secondary)
                        }
                        .padding(.vertical, 2)
                    }
                }
            } else if let problem {
                Text(problem).font(.footnote).foregroundStyle(.orange)
            } else {
                ProgressView()
            }
        }
        .navigationTitle(space.name)
        .navigationDestination(item: $opened) { split in SetsSession(space: space, split: split, today: plan?.today ?? "") }
        .task {
            await load()
            // Tried in the simulator: `-split <id>` starts that split as a tap would.
            let arguments = ProcessInfo.processInfo.arguments
            if let at = arguments.firstIndex(of: "-split"), at + 1 < arguments.count { opened = plan?.splits.first { $0.id == arguments[at + 1] } }
        }
    }

    func summary(_ split: PlanSplit, today: String) -> String {
        let sets = split.exercises.reduce(0) { $0 + $1.sets }
        let when: String = switch split.lastDone {
        case nil: "never done"
        case today: "done today"
        case let date?: "last \(date.suffix(5).replacingOccurrences(of: "-", with: "/"))"
        }
        return "\(split.exercises.count) exercises · \(sets) sets · \(when)"
    }

    func load() async {
        do {
            let value = try await Brain.shared.call("watch.plan", ["space": space.id], from: space.computer)
            guard let value, JSONSerialization.isValidJSONObject(value) else { throw BrainError.failed("The Mac sent no plan.") }
            plan = try JSONDecoder().decode(Plan.self, from: JSONSerialization.data(withJSONObject: value))
            if let data = try? JSONEncoder().encode(plan) { UserDefaults.standard.set(data, forKey: "plan.\(space.cacheID)") }
        } catch {
            // Out of reach of the phone (a gym in a basement): the plan the watch had last time.
            if let data = UserDefaults.standard.data(forKey: "plan.\(space.cacheID)"), let kept = try? JSONDecoder().decode(Plan.self, from: data) {
                plan = kept
            } else {
                problem = error.localizedDescription
            }
        }
    }
}

@MainActor
final class SetsRun: ObservableObject {
    let space: WatchSpace
    let split: PlanSplit
    let today: String
    @Published var exercise = 0
    @Published var set = 1
    @Published var kg: Double
    @Published var reps: Int
    @Published var restUntil: Date?
    @Published var done: [[String: Any]] = []
    @Published var finished = false
    @Published var problem: String?
    let workout: Workout

    init(space: WatchSpace, split: PlanSplit, today: String) {
        self.space = space
        self.split = split
        self.today = today
        kg = split.exercises.first?.kg ?? 20
        reps = split.exercises.first?.reps ?? 10
        workout = Workout(space: space)
    }

    var current: PlanExercise? { exercise < split.exercises.count ? split.exercises[exercise] : nil }
    var next: PlanExercise? {
        guard let current else { return nil }
        return set < current.sets ? current : (exercise + 1 < split.exercises.count ? split.exercises[exercise + 1] : nil)
    }

    func start() async { await workout.start() }

    /// The set is done: saved, then the rest begins and the next set is set up.
    func complete() {
        guard let current else { return }
        let record: [String: Any] = [
            "id": UUID().uuidString.lowercased(),
            "at": Int64(Date().timeIntervalSince1970 * 1000), // Int is 32 bits on the watch
            "date": today,
            "split": split.id,
            "exercise": current.id,
            "set": set,
            "kg": kg,
            "reps": reps,
            "from": "watch",
        ]
        done.append(record)
        WKInterfaceDevice.current().play(.success)
        Task { do { try await Brain.shared.add(space.saveKey, [record], from: space.computer) } catch { problem = error.localizedDescription } }
        if set < current.sets {
            set += 1
        } else if exercise + 1 < split.exercises.count {
            exercise += 1
            set = 1
            kg = split.exercises[exercise].kg
            reps = split.exercises[exercise].reps
        } else {
            Task { await finish() }
            return
        }
        restUntil = Date().addingTimeInterval(TimeInterval(current.rest))
    }

    func skipExercise() {
        restUntil = nil
        if exercise + 1 < split.exercises.count {
            exercise += 1
            set = 1
            kg = split.exercises[exercise].kg
            reps = split.exercises[exercise].reps
        } else {
            Task { await finish() }
        }
    }

    func finish() async {
        restUntil = nil
        finished = true
        await workout.end(saveRecord: false)
        let session: [String: Any] = [
            "id": UUID().uuidString.lowercased(),
            "date": today,
            "split": split.id,
            "name": split.name,
            "minutes": Int((workout.elapsed / 60).rounded()),
            "sets": done.count,
            "kcal": Int(workout.energy),
            "avgHeartRate": workout.averageHeartRate,
            "from": "watch",
        ]
        guard !done.isEmpty, let key = space.sessions else { return }
        do { try await Brain.shared.add(key, [session], from: space.computer) } catch { problem = error.localizedDescription }
    }
}

/// A split being done: the set to do, or the rest between sets, or the summary at the end.
struct SetsSession: View {
    @StateObject private var run: SetsRun
    @State private var now = Date()
    @State private var asking = false
    private let clock = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    init(space: WatchSpace, split: PlanSplit, today: String) {
        _run = StateObject(wrappedValue: SetsRun(space: space, split: split, today: today))
    }

    var accent: Color { run.space.accent }

    var body: some View {
        Group {
            if run.finished { summary }
            else if let until = run.restUntil, until > now { rest(until) }
            else if let current = run.current { setView(current) }
        }
        .navigationBarBackButtonHidden(!run.finished)
        .task {
            await run.start()
            // Tried in the simulator: `-sets <n>` completes n sets in a row, skipping the rests.
            let arguments = ProcessInfo.processInfo.arguments
            if let at = arguments.firstIndex(of: "-sets"), at + 1 < arguments.count, let count = Int(arguments[at + 1]) {
                for _ in 0..<count { run.complete(); run.restUntil = Date().addingTimeInterval(arguments.contains("-rest") ? 75 : 0) }
            }
        }
        .onReceive(clock) { tick in
            if let until = run.restUntil, until <= tick, until > now { WKInterfaceDevice.current().play(.start) }
            now = tick
        }
    }

    func setView(_ current: PlanExercise) -> some View {
        ScrollView {
        VStack(alignment: .leading, spacing: 6) {
            Text(current.name).font(.system(size: 15, weight: .semibold)).lineLimit(2).minimumScaleFactor(0.8)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 4) {
                ForEach(1...max(1, current.sets), id: \.self) { n in
                    Capsule().fill(n < run.set ? accent : (n == run.set ? accent.opacity(0.55) : Color.white.opacity(0.18))).frame(height: 5)
                }
            }
            HStack(alignment: .firstTextBaseline, spacing: 3) {
                Text(weight(run.kg)).font(.system(size: 38, weight: .bold, design: .rounded)).monospacedDigit()
                    .foregroundStyle(accent).minimumScaleFactor(0.6).lineLimit(1)
                Text("kg").font(.footnote).foregroundStyle(.secondary)
            }
            .focusable()
            .digitalCrownRotation(Binding(get: { run.kg }, set: { run.kg = max(0, ($0 / current.step).rounded() * current.step) }),
                                  from: 0, through: 400, by: current.step, sensitivity: .low, isContinuous: false, isHapticFeedbackEnabled: true)
            HStack(spacing: 6) {
                Button { run.reps = max(1, run.reps - 1) } label: { Image(systemName: "minus") }.frame(width: 40)
                Text("\(run.reps) reps").font(.system(size: 17, weight: .semibold, design: .rounded)).monospacedDigit().frame(maxWidth: .infinity)
                Button { run.reps += 1 } label: { Image(systemName: "plus") }.frame(width: 40)
            }
            .buttonStyle(.bordered)
            Button { run.complete() } label: { Label("Done", systemImage: "checkmark").frame(maxWidth: .infinity) }
                .buttonStyle(.borderedProminent).tint(accent)
            if let problem = run.problem { Text(problem).font(.caption2).foregroundStyle(.orange) }
        }
        .padding(.horizontal, 4)
        }
        .navigationTitle("Set \(run.set)/\(current.sets)")
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button { asking = true } label: { Image(systemName: "ellipsis") }
            }
        }
        .confirmationDialog("Workout", isPresented: $asking) {
            Button("Skip exercise") { run.skipExercise() }
            Button("End workout", role: .destructive) { Task { await run.finish() } }
        }
    }

    func rest(_ until: Date) -> some View {
        let left = max(0, until.timeIntervalSince(now))
        let total = Double(run.split.exercises[max(0, min(run.exercise, run.split.exercises.count - 1))].rest)
        return VStack(spacing: 6) {
            ZStack {
                Circle().stroke(accent.opacity(0.2), lineWidth: 8)
                Circle().trim(from: 0, to: total > 0 ? left / total : 0)
                    .stroke(accent, style: StrokeStyle(lineWidth: 8, lineCap: .round)).rotationEffect(.degrees(-90))
                Text(Format.time(left)).font(.system(size: 30, weight: .bold, design: .rounded)).monospacedDigit()
            }
            .frame(width: 92, height: 92)
            if let next = run.current {
                Text("Next: \(next.name)").font(.caption2).lineLimit(1)
                Text("Set \(run.set) · \(weight(run.kg)) kg × \(run.reps)").font(.caption2).foregroundStyle(.secondary)
            }
            HStack {
                Button("+30 s") { run.restUntil = until.addingTimeInterval(30) }
                Button("Skip") { run.restUntil = nil }.tint(accent)
            }
            .buttonStyle(.bordered).font(.footnote)
        }
        .navigationTitle("Rest")
    }

    var summary: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 6) {
                Text("Saved").font(.headline).foregroundStyle(accent)
                Text("\(run.split.name) · \(run.done.count) sets · \(Format.time(run.workout.elapsed))").font(.footnote)
                if run.workout.averageHeartRate > 0 { Text("\(run.workout.averageHeartRate) bpm avg · \(Int(run.workout.energy)) kcal").font(.footnote).foregroundStyle(.secondary) }
                ForEach(run.split.exercises) { exercise in
                    let sets = run.done.filter { $0["exercise"] as? String == exercise.id }
                    if !sets.isEmpty {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(exercise.name).font(.caption).lineLimit(1)
                            Text(sets.map { "\(weight($0["kg"] as? Double ?? 0))×\($0["reps"] as? Int ?? 0)" }.joined(separator: "  "))
                                .font(.caption2.monospacedDigit()).foregroundStyle(.secondary)
                        }
                    }
                }
                if let problem = run.problem { Text(problem).font(.caption2).foregroundStyle(.orange) }
            }
        }
    }

    func weight(_ kg: Double) -> String { kg == kg.rounded() ? String(Int(kg)) : String(format: "%.1f", kg) }
}
