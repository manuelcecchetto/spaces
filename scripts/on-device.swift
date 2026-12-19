// One JSON line in; text deltas, then token counts (or one error) out. No credentials, persistent
// state or tools. A Stop in the window ends just this process and its session.
import Foundation
import FoundationModels

struct Request: Decodable {
    struct Turn: Decodable {
        let question: String
        let answer: String
    }
    let instructions: String
    let history: [Turn]
    let prompt: String
    let limit: Int
    let design: String?
}

func send(_ event: [String: Any]) throws {
    var data = try JSONSerialization.data(withJSONObject: event)
    data.append(10)
    try FileHandle.standardOutput.write(contentsOf: data)
}

func text(_ value: String) -> Transcript.Segment { .text(.init(content: value)) }

// Only labels and presentation choices cross this boundary, never scripts or actions.
@Generable enum FieldKind { case text, number, status }
@Generable struct Column {
    @Guide(description: "Short singular field label")
    var label: String
    @Guide(description: "Use status for completion, number for amounts, text otherwise")
    var kind: FieldKind
}
@Generable struct Layout {
    @Guide(description: "Exact field label to group by, or empty string for no grouping")
    var group: String
    @Guide(description: "Exact numeric field label to sum, or empty string for no totals")
    var sum: String
    @Guide(description: "True only when asked to show unfinished or open records only")
    var unfinished: Bool
}
@Generable struct Design {
    @Guide(description: "One or two words naming the collection")
    var title: String
    @Guide(description: "Fields for one record. Include a numeric amount for spending.", .count(1...6))
    var fields: [Column]
    @Guide(description: "True only if the request asks for grouping, totals or filtering. False for a list of fields alone.")
    var customLayout: Bool
}

@main struct OnDevice {
    static func main() async throws {
        guard SystemLanguageModel.default.isAvailable else {
            try send(["error": "Apple Intelligence is unavailable. Check System Settings and reopen Spaces."])
            return
        }
        // The size was fixed before 26.4 introduced the count API.
        #if compiler(>=6.3)
        let window = SystemLanguageModel.default.contextSize
        #else
        let window = 4096
        #endif
        if CommandLine.arguments.dropFirst().first == "--check" {
            try send(["available": true, "window": window])
            return
        }
        guard let line = readLine() else { return }
        let request = try JSONDecoder().decode(Request.self, from: Data(line.utf8))
        do { try await respond(request, window: window) }
        catch { try send(["error": error.localizedDescription]) }
    }

    static func respond(_ request: Request, window: Int) async throws {
        let model = SystemLanguageModel.default
        if let design = request.design {
            let session = LanguageModelSession(model: model, instructions: request.instructions)
            let options = GenerationOptions(sampling: .greedy, maximumResponseTokens: request.limit)
            let result: GeneratedContent
            if design == "create" {
                result = try await session.respond(to: request.prompt, generating: Design.self, options: options).content.generatedContent
            } else {
                result = try await session.respond(to: request.prompt, generating: Layout.self, options: options).content.generatedContent
            }
            try send(["design": result.jsonString])
            return
        }
        var entries: [Transcript.Entry] = [
            .instructions(.init(segments: [text(request.instructions)], toolDefinitions: []))
        ]
        for turn in request.history {
            entries.append(.prompt(.init(segments: [text(turn.question)])))
            entries.append(.response(.init(assetIDs: [], segments: [text(turn.answer)])))
        }
        let question = Transcript.Entry.prompt(.init(segments: [text(request.prompt)]))
        // The small window belongs to the newest question. Drop old turns in pairs, never part of a question.
        var input = 0
        #if compiler(>=6.3)
        if #available(macOS 26.4, *) {
            input = try await model.tokenCount(for: entries + [question])
            while entries.count > 1 && input + request.limit > window {
                entries.removeSubrange(1...2)
                input = try await model.tokenCount(for: entries + [question])
            }
        }
        #endif
        guard input < window - 32 else {
            try send(["error": "That is too long for the local model. Try a shorter message."])
            return
        }
        let session = LanguageModelSession(model: model, transcript: Transcript(entries: entries))
        let options = GenerationOptions(maximumResponseTokens: min(request.limit, window - input))
        var previous = ""
        for try await part in session.streamResponse(to: request.prompt, options: options) {
            // Snapshots are cumulative and may repeat. Split on a UTF-8 boundary, not a grapheme
            // (the next token may extend the last character, e.g. a combining accent).
            let bytes = part.content.utf8
            guard bytes.starts(with: previous.utf8) else {
                try send(["error": "The local answer changed while streaming. Please try again."])
                return
            }
            if bytes.count == previous.utf8.count { continue }
            try send(["delta": String(decoding: bytes.dropFirst(previous.utf8.count), as: UTF8.self)])
            previous = part.content
        }
        var output = 0
        #if compiler(>=6.3)
        if #available(macOS 26.4, *) { output = (try? await model.tokenCount(for: previous)) ?? 0 }
        #endif
        try send(["input": input, "output": output])
    }
}
