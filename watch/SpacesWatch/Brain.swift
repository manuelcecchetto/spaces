// The watch's way to the brain on the Mac: through the Spaces app on the paired iPhone (src/watch.rs).
//
// The watch never reaches the Mac itself: a watch app may not keep a raw socket, and on its own LTE it has no
// Tailscale. It sends each request to the iPhone over WatchConnectivity, and the iPhone app passes it on over the
// connection it keeps with the Mac. A request is a dictionary with one string, `json`: `{ method, params, computer? }`, answered
// with `{ result, computer }` or `{ error }`. What the watch records while the phone is not in reach is queued with
// `transferUserInfo`, which the system delivers once they meet again, even with the iPhone app closed.
import Foundation
import WatchConnectivity

enum BrainError: LocalizedError {
    case noPhone, timedOut, failed(String)
    var errorDescription: String? {
        switch self {
        case .noPhone: return "Your iPhone is out of reach. What you record is kept and sent when it is back."
        case .timedOut: return "Your Mac did not answer. Pull down to try again."
        case .failed(let message): return message
        }
    }
}

final class Brain: NSObject, WCSessionDelegate {
    static let shared = Brain()
    private var activated: CheckedContinuation<Void, Never>?
    private var ready = false

    private func session() async -> WCSession {
        let session = WCSession.default
        if session.activationState == .activated { return session }
        if session.delegate == nil { session.delegate = self }
        await withCheckedContinuation { continuation in
            activated = continuation
            session.activate()
        }
        return session
    }

    func session(_ session: WCSession, activationDidCompleteWith state: WCSessionActivationState, error: Error?) {
        activated?.resume()
        activated = nil
    }

    /// The phone came into reach (or went): the list is asked for again.
    func sessionReachabilityDidChange(_ session: WCSession) {
        if session.isReachable { NotificationCenter.default.post(name: Brain.reachable, object: nil) }
    }

    static let reachable = Notification.Name("SpacesPhoneReachable")

    func home() async throws -> Home? {
        let answer = try await request("watch.home", [:], nil)
        return Home.decode(answer["result"], from: answer["computer"] as? String)
    }

    func call(_ method: String, _ params: [String: Any], from origin: String?) async throws -> Any? {
        try await request(method, params, origin)["result"]
    }

    private func request(_ method: String, _ params: [String: Any], _ origin: String?) async throws -> [String: Any] {
        let session = await session()
        // Just activated, the link to the phone takes a moment to come up: wait for it a little before giving up.
        for _ in 0..<20 where !session.isReachable { try? await Task.sleep(for: .milliseconds(250)) }
        guard session.isReachable else { throw BrainError.noPhone }
        let text = try watchMessage(method, params, from: origin)
        // A message sent while the phone app is still coming up can go unanswered: give up after a while and try once
        // more, so the watch never waits on it for good.
        var reply: [String: Any] = [:]
        for attempt in 0..<2 {
            do {
                reply = try await send(session, text, seconds: attempt == 0 ? 20 : 40)
                break
            } catch BrainError.timedOut where attempt == 0 && ["watch.home", "watch.spaces", "data.get"].contains(method) {
                continue
            }
        }
        let answer = (reply["json"] as? String).flatMap { try? JSONSerialization.jsonObject(with: Data($0.utf8)) } as? [String: Any] ?? [:]
        if let error = answer["error"] as? String { throw BrainError.failed(error) }
        if answer["queued"] as? Bool == true { throw BrainError.failed("Kept on your iPhone until its computer is connected.") }
        return answer
    }

    /// One message to the phone and its answer, or `timedOut` when none came in time.
    private func send(_ session: WCSession, _ text: String, seconds: Double) async throws -> [String: Any] {
        let once = Once<[String: Any]>()
        return try await withCheckedThrowingContinuation { continuation in
            once.set(continuation) // before anything can resume it
            session.sendMessage(["json": text], replyHandler: { once.resume(.success($0)) }, errorHandler: { _ in once.resume(.failure(BrainError.noPhone)) })
            DispatchQueue.global().asyncAfter(deadline: .now() + seconds) { once.resume(.failure(BrainError.timedOut)) }
        }
    }

    /// Adds records to a key of the space's data: at once when the phone answers, else queued by the system and sent
    /// when the watch and the phone meet again (the record is then on its way, not lost).
    func add(_ key: String, _ records: [[String: Any]], from origin: String?) async throws {
        let params: [String: Any] = ["key": key, "records": records]
        do {
            _ = try await call("data.add", params, from: origin)
        } catch BrainError.noPhone {
            let text = try watchMessage("data.add", params, from: origin)
            await session().transferUserInfo(["json": text])
            throw BrainError.noPhone
        }
    }
}

/// A continuation resumed once, whichever comes first: the answer, an error, or the time limit.
final class Once<T>: @unchecked Sendable {
    private let lock = NSLock()
    private var continuation: CheckedContinuation<T, Error>?

    func set(_ continuation: CheckedContinuation<T, Error>) { lock.withLock { self.continuation = continuation } }

    func resume(_ result: Result<T, Error>) {
        let waiting: CheckedContinuation<T, Error>? = lock.withLock { defer { continuation = nil }; return continuation }
        waiting?.resume(with: result)
    }
}
