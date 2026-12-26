// Every space of the Mac as the watch shows it, from `watch.home` (the person's `brain/watch.mjs`), and the glance
// each one gives: figures, a ring, bars, a list and a line, all data the watch draws with its own defaults.
//
// Kept on the watch so the list opens at once and the watch face's complications can read it. The complication runs
// in its own process: it shares this cache through a keychain group of the team (`Shelf`), which needs no App Group
// registered with Apple.
import Foundation
import Security
import SwiftUI

struct Figure: Codable, Hashable {
    var label: String
    var value: String
    var unit: String?
    var tone: String?
}

struct GlanceRing: Codable, Hashable {
    var label: String
    var value: Double
    var text: String
}

struct GlanceBars: Codable, Hashable {
    var label: String
    var values: [Double]
    var marks: [String]?
}

struct GlanceRow: Codable, Hashable {
    var title: String
    var detail: String?
    var tone: String?
}

struct Glance: Codable, Hashable {
    var title: String?
    var figures: [Figure]?
    var ring: GlanceRing?
    var bars: GlanceBars?
    var list: [GlanceRow]?
    var note: String?
    var at: Double?

    var isEmpty: Bool { (figures ?? []).isEmpty && ring == nil && bars == nil && (list ?? []).isEmpty && note == nil }
}

struct HomeSpace: Codable, Identifiable, Hashable {
    var computer: String?
    var id: String
    var name: String
    var within: String?
    var order: Double?
    var symbol: String?
    var tint: String?
    var about: String?
    var run: WatchSpace?
    var glance: Glance?
    var task: Bool?
    var busy: Bool?

    var accent: Color { Color(hex: tint) ?? .blue }
    var glyph: String { symbol ?? run?.symbol ?? "square.grid.2x2" }
}

struct Home: Codable {
    var computer: String?
    var at: Double
    var spaces: [HomeSpace]

    /// The spaces at the top, in the sidebar's order: by `order`, then by name.
    var top: [HomeSpace] { sorted(spaces.filter { $0.within == nil }) }
    func within(_ id: String) -> [HomeSpace] { sorted(spaces.filter { $0.within == id }) }
    func space(_ id: String) -> HomeSpace? { spaces.first { $0.id == id } }

    private func sorted(_ list: [HomeSpace]) -> [HomeSpace] {
        list.sorted { a, b in
            switch (a.order, b.order) {
            case let (x?, y?) where x != y: return x < y
            case (.some, nil): return true
            case (nil, .some): return false
            default: return a.name.localizedCaseInsensitiveCompare(b.name) == .orderedAscending
            }
        }
    }

    /// From what `watch.home` answered; a space this version cannot read is left out, not the whole list.
    static func decode(_ value: Any?, from computer: String? = nil) -> Home? {
        guard let object = value as? [String: Any] else { return nil }
        let spaces = (object["spaces"] as? [Any] ?? []).compactMap { one -> HomeSpace? in
            guard JSONSerialization.isValidJSONObject(one), let data = try? JSONSerialization.data(withJSONObject: one) else { return nil }
            // The phone identifies the source, never the space declaration itself.
            var space = try? JSONDecoder().decode(HomeSpace.self, from: data)
            space?.computer = computer
            space?.run?.computer = computer
            return space
        }
        return Home(computer: computer, at: object["at"] as? Double ?? Date().timeIntervalSince1970 * 1000, spaces: spaces)
    }

    static var cached: Home? {
        get { Shelf.read("home").flatMap { try? JSONDecoder().decode(Home.self, from: $0) } }
        set { if let data = try? JSONEncoder().encode(newValue) { Shelf.write("home", data) } }
    }
}

/// The spaces the person put on the watch face, by id, in order: the first is the default of a new complication.
enum Faces {
    static var ids: [String] {
        get { Shelf.read("faces").flatMap { try? JSONDecoder().decode([String].self, from: $0) } ?? [] }
        set { if let data = try? JSONEncoder().encode(newValue) { Shelf.write("faces", data) } }
    }
}

/// A small store both the app and its complication read: generic passwords in the keychain group they share
/// (`keychain-access-groups` in both entitlements; their profiles allow any group of the team, `<team>.*`).
/// Where the keychain refuses (a build signed without it), it falls back to this process's own defaults.
enum Shelf {
    static let group = "SZZ5WBV4PY.app.usespaces.shared"

    private static func base(_ name: String) -> [String: Any] {
        var query: [String: Any] = [kSecClass as String: kSecClassGenericPassword, kSecAttrService as String: "spaces.shelf",
                                    kSecAttrAccount as String: name]
        query[kSecAttrAccessGroup as String] = group
        return query
    }

    static func read(_ name: String) -> Data? {
        var query = base(name)
        query[kSecReturnData as String] = true
        var result: CFTypeRef?
        guard SecItemCopyMatching(query as CFDictionary, &result) == errSecSuccess else { return UserDefaults.standard.data(forKey: "shelf.\(name)") }
        return result as? Data
    }

    static func write(_ name: String, _ data: Data) {
        let query = base(name)
        let update: [String: Any] = [kSecValueData as String: data]
        if SecItemUpdate(query as CFDictionary, update as CFDictionary) == errSecItemNotFound {
            var add = query
            add[kSecValueData as String] = data
            add[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlock
            if SecItemAdd(add as CFDictionary, nil) != errSecSuccess { UserDefaults.standard.set(data, forKey: "shelf.\(name)") }
        }
    }
}

extension Color {
    /// A glance's tone, in the space's accent when it is "accent".
    static func tone(_ name: String?, accent: Color) -> Color? {
        switch name {
        case "ok": return .green
        case "warn": return .orange
        case "bad": return .red
        case "accent": return accent
        default: return nil
        }
    }
}
