// A workout space running: Apple's workout session and live builder (heart rate, distance, energy, cadence), the
// route from Core Location when it is outdoors, the space's alerts as taps on the wrist, and at the end one record
// added to the space's data on the Mac (and the workout saved to Health).
//
// Started with the launch argument `-simulate`, it makes up a steady run instead of asking Health: the simulator has
// no legs, and this is how the app is tried there. It is never used otherwise.
import CoreLocation
import Foundation
import HealthKit
import WatchKit

@MainActor
final class Workout: NSObject, ObservableObject {
    let space: WatchSpace
    @Published var elapsed: TimeInterval = 0
    @Published var distance: Double = 0       // metres
    @Published var heartRate: Double = 0      // beats a minute
    @Published var energy: Double = 0         // kcal
    @Published var cadence: Double = 0        // steps a minute
    @Published var running = false
    @Published var paused = false
    @Published var said: String?
    @Published var ended: [String: Any]?
    @Published var problem: String?

    private let store = HKHealthStore()
    private var session: HKWorkoutSession?
    private var builder: HKLiveWorkoutBuilder?
    private var routeBuilder: HKWorkoutRouteBuilder?
    private let location = CLLocationManager()
    private var route: [[Double]] = []
    private var heartRates: [Double] = []
    private var heartSeries: [[Int]] = []      // [seconds from the start, beats a minute], for a graph of the workout
    private var started = Date()
    private var tick: Timer?
    private var splitsPassed = 0
    private var alerted: Set<Int> = []
    private let simulated = ProcessInfo.processInfo.arguments.contains("-simulate")

    init(space: WatchSpace) {
        self.space = space
        super.init()
    }

    var pace: Double { distance > 10 ? elapsed / (distance / 1000) : 0 } // seconds a km

    func value(_ metric: Metric) -> Double {
        switch metric {
        case .elapsed: return elapsed
        case .distance: return distance
        case .pace: return pace
        case .heartRate: return heartRate
        case .energy: return energy
        case .cadence: return cadence
        }
    }

    func start() async {
        started = Date()
        if simulated {
            running = true
            tick = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in Task { @MainActor in self.simulateSecond() } }
            return
        }
        guard HKHealthStore.isHealthDataAvailable() else { problem = "Health is not available on this watch."; return }
        let read: Set<HKObjectType> = [
            HKQuantityType(.heartRate), HKQuantityType(.distanceWalkingRunning), HKQuantityType(.distanceCycling),
            HKQuantityType(.activeEnergyBurned), HKQuantityType(.runningSpeed), HKObjectType.workoutType(),
        ]
        let share: Set<HKSampleType> = [HKObjectType.workoutType(), HKSeriesType.workoutRoute()]
        do {
            try await store.requestAuthorization(toShare: share, read: read)
            let configuration = HKWorkoutConfiguration()
            configuration.activityType = Self.activity(space.activity)
            configuration.locationType = space.outdoor == false ? .indoor : .outdoor
            let session = try HKWorkoutSession(healthStore: store, configuration: configuration)
            let builder = session.associatedWorkoutBuilder()
            builder.dataSource = HKLiveWorkoutDataSource(healthStore: store, workoutConfiguration: configuration)
            session.delegate = self
            builder.delegate = self
            self.session = session
            self.builder = builder
            if space.outdoor != false {
                routeBuilder = HKWorkoutRouteBuilder(healthStore: store, device: nil)
                location.delegate = self
                location.activityType = .fitness
                location.desiredAccuracy = kCLLocationAccuracyBest
                location.requestWhenInUseAuthorization()
                location.startUpdatingLocation()
            }
            session.startActivity(with: started)
            try await builder.beginCollection(at: started)
            running = true
            tick = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in Task { @MainActor in self.elapsed = builder.elapsedTime } }
        } catch {
            problem = error.localizedDescription
        }
    }

    func pause() {
        paused.toggle()
        if paused { session?.pause() } else { session?.resume() }
    }

    var maxHeartRate: Int { Int(heartRates.max() ?? 0) }
    var averageHeartRate: Int { heartRates.isEmpty ? 0 : Int(heartRates.reduce(0, +) / Double(heartRates.count)) }

    /// Ends the session and saves it to Health; `saveRecord: false` leaves the space's record to the caller (a sets
    /// space adds its own session).
    func end(saveRecord: Bool = true) async {
        tick?.invalidate()
        running = false
        location.stopUpdatingLocation()
        if let session, let builder {
            session.end()
            try? await builder.endCollection(at: Date())
            if let workout = try? await builder.finishWorkout(), let routeBuilder {
                _ = try? await routeBuilder.finishRoute(with: workout, metadata: nil)
            }
        }
        let record: [String: Any] = [
            "id": UUID().uuidString.lowercased(),
            "at": Int64(started.timeIntervalSince1970 * 1000), // Int is 32 bits on the watch (arm64_32): a time in ms traps
            "activity": space.activity ?? "other",
            "seconds": Int(elapsed),
            "metres": Int(distance),
            "kcal": Int(energy),
            "avgHeartRate": heartRates.isEmpty ? 0 : Int(heartRates.reduce(0, +) / Double(heartRates.count)),
            "maxHeartRate": Int(heartRates.max() ?? 0),
            "paceSecondsPerKm": Int(pace),
            // [latitude, longitude] every few seconds, rounded to about a metre: a run's line on a map, not a log.
            "route": stride(from: 0, to: route.count, by: max(1, route.count / 400)).map { route[$0] },
            // The heart rate over the workout, at most 300 points: enough for a graph, small enough for one message.
            "heart": stride(from: 0, to: heartSeries.count, by: max(1, heartSeries.count / 300)).map { heartSeries[$0] },
            "from": "watch",
        ]
        ended = record
        guard saveRecord else { return }
        do {
            try await Brain.shared.add(space.saveKey, [record], from: space.computer)
        } catch {
            problem = error.localizedDescription
        }
    }

    // MARK: alerts

    private func checkAlerts() {
        for (index, alert) in (space.alerts ?? []).enumerated() {
            if let every = alert.every, every > 0 {
                let passed = Int(distance / every)
                if passed > splitsPassed {
                    splitsPassed = passed
                    say("\(alert.say) \(passed) · \(Format.pace(pace))")
                }
                continue
            }
            guard let metric = alert.metric else { continue }
            let now = value(metric)
            let over = (alert.above.map { now > $0 } ?? false) || (alert.below.map { now < $0 && now > 0 } ?? false)
            if over && !alerted.contains(index) {
                alerted.insert(index)
                say(alert.say)
            } else if !over {
                alerted.remove(index)
            }
        }
    }

    private func say(_ words: String) {
        said = words
        WKInterfaceDevice.current().play(.notification)
        Task { try? await Task.sleep(for: .seconds(4)); if said == words { said = nil } }
    }

    private func simulateSecond() {
        guard !paused else { return }
        elapsed += 1
        if space.kind == "sets" || space.activity == "strength" || space.outdoor == false {                          // lifting: a heart rate, no distance
            heartRate = 105 + 20 * sin(elapsed / 30); heartRates.append(heartRate); heartSeries.append([Int(elapsed), Int(heartRate)]); energy += 0.1
            return
        }
        let speed = 3.0 + 0.3 * sin(elapsed / 40)          // about 5:30 a km
        distance += speed
        heartRate = min(185, 110 + elapsed * 0.6 + 4 * sin(elapsed / 7))
        heartRates.append(heartRate)
        heartSeries.append([Int(elapsed), Int(heartRate)])
        energy += 0.19
        cadence = 168 + 4 * sin(elapsed / 11)
        let start = (41.8902, 12.4922)                     // a lap of the Colosseum
        let angle = distance / 1300 * 2 * .pi
        route.append([start.0 + 0.0019 * sin(angle), start.1 + 0.0026 * cos(angle)])
        checkAlerts()
    }

    static func activity(_ name: String?) -> HKWorkoutActivityType {
        switch name {
        case "running": return .running
        case "walking": return .walking
        case "cycling": return .cycling
        case "hiking": return .hiking
        case "swimming": return .swimming
        case "strength": return .traditionalStrengthTraining
        case "hiit": return .highIntensityIntervalTraining
        case "yoga": return .yoga
        default: return .other
        }
    }
}

extension Workout: HKWorkoutSessionDelegate, HKLiveWorkoutBuilderDelegate, CLLocationManagerDelegate {
    nonisolated func workoutSession(_ session: HKWorkoutSession, didChangeTo to: HKWorkoutSessionState, from: HKWorkoutSessionState, date: Date) {}
    nonisolated func workoutSession(_ session: HKWorkoutSession, didFailWithError error: Error) {
        Task { @MainActor in self.problem = error.localizedDescription }
    }
    nonisolated func workoutBuilderDidCollectEvent(_ workoutBuilder: HKLiveWorkoutBuilder) {}
    nonisolated func workoutBuilder(_ workoutBuilder: HKLiveWorkoutBuilder, didCollectDataOf types: Set<HKSampleType>) {
        let stats = types.compactMap { $0 as? HKQuantityType }.compactMap { workoutBuilder.statistics(for: $0) }
        Task { @MainActor in
            for one in stats {
                switch one.quantityType {
                case HKQuantityType(.heartRate):
                    if let value = one.mostRecentQuantity()?.doubleValue(for: HKUnit.count().unitDivided(by: .minute())) {
                        self.heartRate = value
                        self.heartRates.append(value)
                        self.heartSeries.append([Int(self.elapsed), Int(value)])
                    }
                case HKQuantityType(.distanceWalkingRunning), HKQuantityType(.distanceCycling):
                    self.distance = one.sumQuantity()?.doubleValue(for: .meter()) ?? self.distance
                case HKQuantityType(.activeEnergyBurned):
                    self.energy = one.sumQuantity()?.doubleValue(for: .kilocalorie()) ?? self.energy
                default: break
                }
            }
            self.checkAlerts()
        }
    }
    nonisolated func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        let good = locations.filter { $0.horizontalAccuracy >= 0 && $0.horizontalAccuracy < 50 }
        Task { @MainActor in
            guard self.running, !good.isEmpty else { return }
            self.routeBuilder?.insertRouteData(good) { _, _ in }
            let round = { (value: Double) in (value * 100_000).rounded() / 100_000 }
            self.route += good.map { [round($0.coordinate.latitude), round($0.coordinate.longitude)] }
        }
    }
}

enum Format {
    static func time(_ seconds: Double) -> String {
        let total = Int(seconds)
        return total >= 3600 ? String(format: "%d:%02d:%02d", total / 3600, total / 60 % 60, total % 60) : String(format: "%d:%02d", total / 60, total % 60)
    }
    static func pace(_ secondsPerKm: Double) -> String { secondsPerKm > 0 ? "\(time(secondsPerKm))/km" : "–" }
    static func km(_ metres: Double) -> String { String(format: "%.2f km", metres / 1000) }

    static func field(_ metric: Metric, _ value: Double) -> (label: String, text: String) {
        switch metric {
        case .elapsed: return ("Time", time(value))
        case .distance: return ("Distance", km(value))
        case .pace: return ("Pace", pace(value))
        case .heartRate: return ("Heart", value > 0 ? "\(Int(value)) bpm" : "–")
        case .energy: return ("Energy", "\(Int(value)) kcal")
        case .cadence: return ("Cadence", value > 0 ? "\(Int(value)) spm" : "–")
        }
    }
}
