// Talk: the way to a space's agent from the wrist, after Claude's watch app (2026-12-01): it opens straight into
// dictation, the Spaces ring stands in the middle and draws itself round while the agent works (as `seed/ring.js`
// does on the Mac), the answer is read aloud while the ring breathes, and at the bottom a mic to say more and a red
// cross to stop. Each space talks in its own conversation; New session starts a fresh one.
import AVFoundation
import SwiftUI
import WatchKit

/// The ring as the agent's state: still while it listens, drawing itself round while it works, breathing while it speaks.
struct TalkRing: View {
    enum Mode { case still, working, speaking }
    let mode: Mode
    let accent: Color

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: mode == .still)) { time in
            let t = time.date.timeIntervalSinceReferenceDate
            let (from, to) = part(t)
            ZStack {
                RingShape(from: 0, to: 1).fill(accent.opacity(mode == .working ? 0.18 : 1))
                if mode == .working { RingShape(from: from, to: to).fill(accent) }
            }
            .scaleEffect(mode == .speaking ? 1 + 0.06 * sin(t * 5) * (0.6 + 0.4 * sin(t * 1.7)) : 1)
        }
        .aspectRatio(340 / 150, contentMode: .fit)
    }

    /// One turn of the waiting ring: drawn, at rest, taken away, gone (`TURN` in ring.js).
    func part(_ t: Double) -> (Double, Double) {
        let (draw, rest, erase, gone) = (1.1, 0.5, 0.8, 0.25)
        let at = t.truncatingRemainder(dividingBy: draw + rest + erase + gone)
        let ease = { (x: Double) in x < 0.5 ? 4 * x * x * x : 1 - pow(-2 * x + 2, 3) / 2 }
        if at < draw { return (0, ease(at / draw)) }
        if at < draw + rest { return (0, 1) }
        if at < draw + rest + erase { return (ease((at - draw - rest) / erase), 1) }
        return (1, 1)
    }
}

@MainActor
final class Voice: NSObject, ObservableObject, AVSpeechSynthesizerDelegate {
    static let shared = Voice()
    private let synth = AVSpeechSynthesizer()
    @Published var speaking = false
    var on: Bool {
        get { UserDefaults.standard.object(forKey: "talk.voice") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "talk.voice"); objectWillChange.send() }
    }

    override init() { super.init(); synth.delegate = self }

    func say(_ text: String) {
        guard on, !text.isEmpty else { return }
        try? AVAudioSession.sharedInstance().setCategory(.playback, mode: .spokenAudio)
        try? AVAudioSession.sharedInstance().setActive(true)
        let words = AVSpeechUtterance(string: text)
        words.rate = AVSpeechUtteranceDefaultSpeechRate * 1.05
        speaking = true
        synth.speak(words)
    }

    func stop() { synth.stopSpeaking(at: .immediate); speaking = false }

    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        Task { @MainActor in self.speaking = false }
    }
    nonisolated func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        Task { @MainActor in self.speaking = false }
    }
}

/// Talking with a space's agent: dictation opens at once; then the ring, what was said, the answer, the mic and stop.
struct TalkView: View {
    let space: HomeSpace
    /// A fresh conversation instead of the space's current one.
    var fresh = false
    /// A conversation to go on with (one of Recents).
    var resume: Int? = nil
    @StateObject private var voice = Voice.shared
    @State private var text = ""
    @State private var asked: String?
    @State private var reply: [String: Any] = [:]
    @State private var problem: String?
    @State private var chat: Any?
    @State private var follow: Task<Void, Never>?
    @Environment(\.dismiss) private var dismiss

    var busy: Bool { asked != nil && (reply["busy"] as? Bool ?? true) && reply["answer"] == nil }

    var body: some View {
        VStack(spacing: 6) {
            Spacer(minLength: 0)
            let answered = reply["answer"] != nil && !busy
            TalkRing(mode: busy ? .working : (voice.speaking ? .speaking : .still), accent: space.accent)
                .frame(width: answered ? 64 : 112)
                .animation(.easeOut(duration: 0.3), value: answered)
            if !answered { Text(status).font(.footnote.weight(.medium)).foregroundStyle(.secondary).lineLimit(1) }
            if let answer = reply["answer"] as? String, !busy {
                ScrollView { Text(answer).font(.footnote).frame(maxWidth: .infinity, alignment: .leading) }
                    .frame(maxHeight: 120)
            } else if let asked {
                Text(asked).font(.caption2).foregroundStyle(.secondary).lineLimit(2).multilineTextAlignment(.center)
            }
            if let problem { Text(problem).font(.caption2).foregroundStyle(.orange).lineLimit(2) }
            Spacer(minLength: 0)
            HStack {
                // The mic: the system's dictation screen, opened straight away (a watch app has no speech recogniser).
                Button { listen() } label: { Image(systemName: "mic.fill").font(.title3) }
                    .buttonStyle(.plain)
                    .frame(width: 46, height: 46).background(Color.white.opacity(0.16), in: Circle())
                Spacer()
                Button {
                    if voice.speaking { voice.stop() } else if busy { Task { await stop() } } else { dismiss() }
                } label: { Image(systemName: "xmark").font(.title3.bold()).foregroundStyle(.white) }
                    .buttonStyle(.plain)
                    .frame(width: 46, height: 46).background(Color.red, in: Circle())
            }
            .padding(.horizontal, 8)
        }
        .ignoresSafeArea(edges: .bottom)
        .navigationTitle(space.name)
        .containerBackground(space.accent.gradient.opacity(0.18), for: .navigation)
        .task {
            if chat == nil, let resume { chat = resume }
            // Tried in the simulator: `-open <id> -ask "<words>"` says them as if dictated.
            let arguments = ProcessInfo.processInfo.arguments
            if let at = arguments.firstIndex(of: "-ask"), at + 1 < arguments.count, asked == nil {
                text = arguments[at + 1]
                await send()
            } else if asked == nil {
                // It opens straight into dictation, once the view is on screen: before that WatchKit has no
                // controller to present it from.
                try? await Task.sleep(for: .milliseconds(350))
                listen()
            }
        }
        .onDisappear { follow?.cancel(); voice.stop() }
    }

    var status: String {
        if problem != nil { return "Not sent" }
        if voice.speaking { return "Talking" }
        if busy { return (reply["doing"] as? String).map { "Working · \($0)" } ?? (asked == nil ? "" : "Thinking") }
        if reply["answer"] != nil { return "Tap the mic to answer" }
        return "Tap the mic to talk"
    }

    /// The system's dictation screen with nothing else on it: `nil` suggestions open the microphone at once, where an
    /// empty list or a SwiftUI text field would show the keyboard, Scribble and mic picker first. Done sends.
    func listen() {
        guard let controller = WKApplication.shared().visibleInterfaceController else { return }
        controller.presentTextInputController(withSuggestions: nil, allowedInputMode: .plain, completion: Self.heard { words in
            guard let words else { return }
            text = words
            Task { await send() }
        })
    }

    /// Built off the main actor: WatchKit may call it elsewhere.
    nonisolated static func heard(_ deliver: @escaping @MainActor @Sendable (String?) -> Void) -> @Sendable ([Any]?) -> Void {
        { results in
            let words = (results?.first as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
            Task { @MainActor in deliver(words?.isEmpty == false ? words : nil) }
        }
    }

    func send() async {
        let words = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !words.isEmpty else { return }
        text = ""
        asked = words
        reply = [:]
        problem = nil
        voice.stop()
        do {
            var params: [String: Any] = ["space": space.id, "text": words]
            if fresh && chat == nil { params["fresh"] = true }
            if let chat { params["chat"] = chat }
            let answer = try await Brain.shared.call("watch.ask", params, from: space.computer) as? [String: Any]
            chat = answer?["chat"] ?? chat
        } catch {
            problem = error.localizedDescription
            return
        }
        follow?.cancel()
        follow = Task { await track(words) }
    }

    /// Follows the conversation every two seconds until it answers (ten minutes at most), then reads the answer aloud.
    func track(_ words: String) async {
        for _ in 0..<300 {
            try? await Task.sleep(for: .seconds(2))
            if Task.isCancelled { return }
            var params: [String: Any] = ["space": space.id]
            if let chat { params["chat"] = chat }
            guard let now = try? await Brain.shared.call("watch.reply", params, from: space.computer) as? [String: Any] else { continue }
            let said = (now["asked"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            guard said.hasPrefix(String(words.prefix(40))) else { continue }
            reply = now
            if !(now["busy"] as? Bool ?? true), now["answer"] != nil || now["error"] != nil {
                WKInterfaceDevice.current().play(.success)
                if let answer = now["answer"] as? String { voice.say(answer) }
                if let error = now["error"] as? String { problem = error }
                return
            }
        }
    }

    func stop() async {
        follow?.cancel()
        if let chat { _ = try? await Brain.shared.call("watch.stop", ["chat": chat], from: space.computer) }
        reply["busy"] = false
        reply["answer"] = reply["answer"] ?? "Stopped."
    }
}

/// A space's talk page: New session, and its recent conversations to go on with.
struct TalkHome: View {
    let space: HomeSpace
    @State private var chats: [[String: Any]] = []

    var body: some View {
        List {
            NavigationLink { TalkView(space: space, fresh: true) } label: {
                Label("New session", systemImage: "waveform").font(.headline).frame(maxWidth: .infinity)
            }
            .listRowBackground(Capsule().fill(space.accent))
            NavigationLink { TalkView(space: space) } label: {
                Label("Go on", systemImage: "mic.fill")
            }
            if !chats.isEmpty {
                Section("Recents") {
                    ForEach(Array(chats.enumerated()), id: \.offset) { _, one in
                        NavigationLink { TalkView(space: space, resume: one["id"] as? Int) } label: {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(one["title"] as? String ?? "Chat").font(.footnote).lineLimit(2)
                                if let ago = one["ago"] as? String { Text(ago).font(.caption2).foregroundStyle(.secondary) }
                            }
                        }
                    }
                }
            }
        }
        .navigationTitle(space.name)
        .task {
            if let list = try? await Brain.shared.call("watch.chats", ["space": space.id], from: space.computer) as? [[String: Any]] { chats = list }
        }
    }
}
