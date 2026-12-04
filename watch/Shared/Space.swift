// A watch space: the declaration in spaces/<id>/watch.json, which this app interprets. It is data, never code.
//
//   { "name": "Run", "symbol": "figure.run", "kind": "workout", "activity": "running", "outdoor": true,
//     "fields": ["elapsed", "distance", "pace", "heartRate"],
//     "alerts": [{ "metric": "heartRate", "above": 172, "say": "Ease off" }, { "every": 1000, "say": "Split" }],
//     "save": "run/workouts" }
//
//   { "name": "Water", "symbol": "drop.fill", "kind": "tracker",
//     "buttons": [{ "label": "Glass", "symbol": "drop", "record": { "ml": 250 } }], "save": "water/log" }
import Foundation

enum Metric: String, Codable, CaseIterable {
    case elapsed, distance, pace, heartRate, energy, cadence
}

struct Alert: Codable, Hashable {
    var metric: Metric?
    var above: Double?
    var below: Double?
    /// Metres: an alert each time the distance passes another multiple (a split).
    var every: Double?
    var say: String
}

struct TrackerButton: Codable, Hashable, Identifiable {
    var label: String
    var symbol: String?
    var record: [String: JSONValue]?
    var id: String { label }
}

struct WatchSpace: Codable, Identifiable, Hashable {
    var id: String
    var name: String
    var symbol: String?
    var kind: String
    var activity: String?
    var outdoor: Bool?
    var fields: [Metric]?
    var alerts: [Alert]?
    var buttons: [TrackerButton]?
    var save: String?
    /// A sets space: where the split's session is added at the end (the plan itself comes from `watch.plan`).
    var sessions: String?
    /// The space's colour, "#rrggbb": its accent on the Mac, sent with the space so the watch wears it too.
    var tint: String?
    /// How a workout's live screen is laid out: "stack" (fields one under another, the default), "hero" (the first
    /// field large, the rest small under it), "rings" (heart and pace as rings around the time) or "grid" (two by two).
    var layout: String?
    /// Which field is the hero, and each field's own colour ("#rrggbb"), when the space wants other than the default.
    var hero: Metric?
    var colors: [String: String]?
    /// A space made of screens (Screens.swift): any kind of watch space the agent writes, with no new watch app.
    /// `screens` by id, `start` the first, `state` the values it starts with, `defs` named expressions, `load` data of
    /// the Mac read into the state ({ name: key } or { name: { key, last } }), `session` a workout of Apple's it may run.
    var screens: [String: JSONValue]?
    var start: String?
    var state: [String: JSONValue]?
    var defs: [String: JSONValue]?
    var load: [String: JSONValue]?
    var session: JSONValue?
    /// State names kept on the watch between visits (a streak, the last split), and triggers: [{ when, do }].
    var keep: [JSONValue]?
    var triggers: [JSONValue]?
    /// Named lists of actions, done with { "run": "<name>" }.
    var actions: [String: JSONValue]?

    var saveKey: String { save ?? "\(id)/\(kind == "workout" ? "workouts" : kind == "sets" ? "sets" : "log")" }

    static var cached: [WatchSpace] {
        get { UserDefaults.standard.data(forKey: "spaces").flatMap { try? JSONDecoder().decode([WatchSpace].self, from: $0) } ?? [] }
        set { UserDefaults.standard.set(try? JSONEncoder().encode(newValue), forKey: "spaces") }
    }

    /// The spaces from the Mac, one by one: a declaration this version cannot read is left out, not the whole list.
    static func decode(_ value: Any?) -> [WatchSpace] {
        (value as? [Any] ?? []).compactMap { one in
            guard JSONSerialization.isValidJSONObject(one), let data = try? JSONSerialization.data(withJSONObject: one) else { return nil }
            return try? JSONDecoder().decode(WatchSpace.self, from: data)
        }
    }
}

/// Any JSON value: a button's record, a screen of a space.
indirect enum JSONValue: Codable, Hashable {
    case string(String), number(Double), bool(Bool), null, array([JSONValue]), object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let one = try decoder.singleValueContainer()
        if one.decodeNil() { self = .null }
        else if let value = try? one.decode(Bool.self) { self = .bool(value) }
        else if let value = try? one.decode(Double.self) { self = .number(value) }
        else if let value = try? one.decode(String.self) { self = .string(value) }
        else if let value = try? one.decode([JSONValue].self) { self = .array(value) }
        else if let value = try? one.decode([String: JSONValue].self) { self = .object(value) }
        else { self = .null }
    }

    func encode(to encoder: Encoder) throws {
        var one = encoder.singleValueContainer()
        switch self {
        case .string(let value): try one.encode(value)
        case .number(let value): try one.encode(value)
        case .bool(let value): try one.encode(value)
        case .null: try one.encodeNil()
        case .array(let value): try one.encode(value)
        case .object(let value): try one.encode(value)
        }
    }

    var any: Any {
        switch self {
        case .string(let value): return value
        case .number(let value): return value
        case .bool(let value): return value
        case .null: return NSNull()
        case .array(let value): return value.map(\.any)
        case .object(let value): return value.mapValues(\.any)
        }
    }
}

import SwiftUI

extension Color {
    /// "#rrggbb" or "#rrggbbaa"; nil for anything else.
    init?(hex: String?) {
        guard var text = hex?.trimmingCharacters(in: .whitespaces), text.hasPrefix("#") else { return nil }
        text.removeFirst()
        guard text.count == 6 || text.count == 8, let value = UInt64(text, radix: 16) else { return nil }
        let has = text.count == 8
        let r = Double((value >> (has ? 24 : 16)) & 0xff) / 255
        let g = Double((value >> (has ? 16 : 8)) & 0xff) / 255
        let b = Double((value >> (has ? 8 : 0)) & 0xff) / 255
        let a = has ? Double(value & 0xff) / 255 : 1
        self.init(.sRGB, red: r, green: g, blue: b, opacity: a)
    }
}

extension WatchSpace {
    var accent: Color { Color(hex: tint) ?? .green }

    /// A field's colour: the space's own for it, else time in the accent, heart in red, the rest in white.
    func color(_ metric: Metric) -> Color {
        if let own = Color(hex: colors?[metric.rawValue]) { return own }
        switch metric {
        case .elapsed: return accent
        case .heartRate: return .red
        default: return .primary
        }
    }
}
