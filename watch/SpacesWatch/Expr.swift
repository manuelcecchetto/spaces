// The small expression language of a watch space made of screens (Screens.swift). It is data the agent writes in
// watch.json, read here; nothing in it can reach beyond the space's own state, its data and the workout.
//
//   "=kg + 2.5"                         a string starting with "=" is an expression, and keeps its type
//   "Set {set} of {exercise.sets}"      any other string is text, with {expression} put in its place
//
// Values are JSON: numbers, strings, true/false, null, lists and objects. Names are the space's state, its `defs`
// (named expressions, worked out each time they are read), what it `load`s from the Mac, and `now` (ms), `workout`
// ({ running, paused, elapsed, distance, pace, heartRate, energy, cadence, avgHeartRate, maxHeartRate, record }) and
// `space` ({ id, name }). Operators: + - * / % == != < <= > >= && || ! ?? and a ? b : c; a.b, a[i]; [a, b] lists;
// { a: 1 } objects; x => expression for the functions that take one (map, filter, find, count, sum, sortBy, maxBy, minBy).
// A def that is `x => …` can be called by its name. The functions are in `call` below.
import Foundation

indirect enum Expr {
    case lit(JSONValue)
    case name(String)
    case member(Expr, String)
    case index(Expr, Expr)
    case call(String, [Expr])
    case unary(String, Expr)
    case binary(String, Expr, Expr)
    case cond(Expr, Expr, Expr)
    case list([Expr])
    case record([(String, Expr)])
    case lambda([String], Expr)
}

enum ExprParser {
    enum Token: Equatable { case num(Double), str(String), id(String), op(String) }

    private static var cache: [String: Expr] = [:]

    /// The expression of a text, parsed once; a text that is not one reads as null.
    static func parse(_ text: String) -> Expr {
        if let known = cache[text] { return known }
        var parser = Parser(tokens: tokenize(text))
        let expr = parser.expression() ?? .lit(.null)
        cache[text] = parser.at < parser.tokens.count ? .lit(.null) : expr
        return cache[text]!
    }

    static func tokenize(_ text: String) -> [Token] {
        var tokens: [Token] = []
        let chars = Array(text)
        var i = 0
        let twos = ["=>", "==", "!=", "<=", ">=", "&&", "||", "??"]
        while i < chars.count {
            let c = chars[i]
            if c.isWhitespace { i += 1; continue }
            if c.isNumber || (c == "." && i + 1 < chars.count && chars[i + 1].isNumber) {
                var j = i
                while j < chars.count, chars[j].isNumber || chars[j] == "." { j += 1 }
                tokens.append(.num(Double(String(chars[i..<j])) ?? 0)); i = j; continue
            }
            if c.isLetter || c == "_" {
                var j = i
                while j < chars.count, chars[j].isLetter || chars[j].isNumber || chars[j] == "_" { j += 1 }
                tokens.append(.id(String(chars[i..<j]))); i = j; continue
            }
            if c == "'" || c == "\"" {
                var j = i + 1
                var out = ""
                while j < chars.count, chars[j] != c {
                    if chars[j] == "\\", j + 1 < chars.count { j += 1 }
                    out.append(chars[j]); j += 1
                }
                tokens.append(.str(out)); i = j + 1; continue
            }
            if i + 1 < chars.count, twos.contains(String(chars[i...i + 1])) {
                tokens.append(.op(String(chars[i...i + 1]))); i += 2; continue
            }
            tokens.append(.op(String(c))); i += 1
        }
        return tokens
    }

    struct Parser {
        let tokens: [Token]
        var at = 0

        mutating func peek(_ op: String) -> Bool { at < tokens.count && tokens[at] == .op(op) }
        mutating func eat(_ op: String) -> Bool { if peek(op) { at += 1; return true }; return false }

        mutating func expression() -> Expr? {
            // x => body
            if at + 1 < tokens.count, case .id(let name) = tokens[at], tokens[at + 1] == .op("=>") {
                at += 2
                guard let body = expression() else { return nil }
                return .lambda([name], body)
            }
            guard let test = binary(0) else { return nil }
            if eat("?") {
                guard let yes = expression(), eat(":"), let no = expression() else { return nil }
                return .cond(test, yes, no)
            }
            return test
        }

        static let levels: [[String]] = [["??"], ["||"], ["&&"], ["==", "!="], ["<", "<=", ">", ">="], ["+", "-"], ["*", "/", "%"]]

        mutating func binary(_ level: Int) -> Expr? {
            if level == Self.levels.count { return unary() }
            guard var left = binary(level + 1) else { return nil }
            while at < tokens.count, case .op(let op) = tokens[at], Self.levels[level].contains(op) {
                at += 1
                guard let right = binary(level + 1) else { return nil }
                left = .binary(op, left, right)
            }
            return left
        }

        mutating func unary() -> Expr? {
            if eat("!") { return unary().map { .unary("!", $0) } }
            if eat("-") { return unary().map { .unary("-", $0) } }
            return postfix()
        }

        mutating func postfix() -> Expr? {
            guard var base = primary() else { return nil }
            while true {
                if eat(".") {
                    guard at < tokens.count, case .id(let name) = tokens[at] else { return nil }
                    at += 1
                    base = .member(base, name)
                } else if eat("[") {
                    guard let index = expression(), eat("]") else { return nil }
                    base = .index(base, index)
                } else { return base }
            }
        }

        mutating func primary() -> Expr? {
            guard at < tokens.count else { return nil }
            let token = tokens[at]
            at += 1
            switch token {
            case .num(let value): return .lit(.number(value))
            case .str(let value): return .lit(.string(value))
            case .id("true"): return .lit(.bool(true))
            case .id("false"): return .lit(.bool(false))
            case .id("null"): return .lit(.null)
            case .id(let name):
                if eat("(") {
                    var args: [Expr] = []
                    if !eat(")") {
                        repeat { guard let one = expression() else { return nil }; args.append(one) } while eat(",")
                        guard eat(")") else { return nil }
                    }
                    return .call(name, args)
                }
                return .name(name)
            case .op("("):
                guard let inner = expression(), eat(")") else { return nil }
                return inner
            case .op("{"):
                // { name: expr, "other name": expr }, and { name } for { name: name }
                var fields: [(String, Expr)] = []
                if !eat("}") {
                    repeat {
                        guard at < tokens.count else { return nil }
                        let key: String
                        switch tokens[at] { case .id(let k), .str(let k): key = k; default: return nil }
                        at += 1
                        if eat(":") { guard let one = expression() else { return nil }; fields.append((key, one)) }
                        else { fields.append((key, .name(key))) }
                    } while eat(",")
                    guard eat("}") else { return nil }
                }
                return .record(fields)
            case .op("["):
                var items: [Expr] = []
                if !eat("]") {
                    repeat { guard let one = expression() else { return nil }; items.append(one) } while eat(",")
                    guard eat("]") else { return nil }
                }
                return .list(items)
            default: return nil
            }
        }
    }
}

extension JSONValue {
    var number: Double? {
        switch self {
        case .number(let v): return v
        case .bool(let v): return v ? 1 : 0
        case .string(let v): return Double(v)
        default: return nil
        }
    }
    var list: [JSONValue] { if case .array(let v) = self { return v }; return [] }
    var object: [String: JSONValue] { if case .object(let v) = self { return v }; return [:] }
    var isNull: Bool { if case .null = self { return true }; return false }

    var truthy: Bool {
        switch self {
        case .null: return false
        case .bool(let v): return v
        case .number(let v): return v != 0
        case .string(let v): return !v.isEmpty
        case .array(let v): return !v.isEmpty
        case .object: return true
        }
    }

    /// How a value reads in a text: whole numbers without ".0", others to at most two places.
    var text: String {
        switch self {
        case .null: return ""
        case .bool(let v): return v ? "true" : "false"
        case .number(let v): return JSONValue.figure(v)
        case .string(let v): return v
        case .array(let v): return v.map(\.text).joined(separator: ", ")
        case .object: return ""
        }
    }

    static func figure(_ v: Double, places: Int = 2) -> String {
        if !v.isFinite { return "–" }
        if v == v.rounded(), abs(v) < 1e15 { return String(Int64(v)) }
        var out = String(format: "%.\(places)f", v)
        while out.contains("."), out.hasSuffix("0") { out.removeLast() }
        if out.hasSuffix(".") { out.removeLast() }
        return out
    }

    subscript(key: String) -> JSONValue {
        if case .object(let v) = self { return v[key] ?? .null }
        if case .array(let v) = self, key == "length" { return .number(Double(v.count)) }
        if case .string(let v) = self, key == "length" { return .number(Double(v.count)) }
        return .null
    }

    /// Order for sorting and comparing: numbers, then text, lists item by item; null first.
    static func order(_ a: JSONValue, _ b: JSONValue) -> Int {
        switch (a, b) {
        case (.null, .null): return 0
        case (.null, _): return -1
        case (_, .null): return 1
        case (.string(let x), .string(let y)): return x < y ? -1 : (x == y ? 0 : 1)
        case (.array(let x), .array(let y)):
            for (one, two) in zip(x, y) { let o = order(one, two); if o != 0 { return o } }
            return x.count < y.count ? -1 : (x.count == y.count ? 0 : 1)
        default:
            if let x = a.number, let y = b.number { return x < y ? -1 : (x == y ? 0 : 1) }
            return order(.string(a.text), .string(b.text))
        }
    }
}

/// Where names are read when an expression is worked out: the screen's own (an item of a list, a lambda's argument)
/// first, then the space's (`lookup`), and how a def that is a function is called (`function`).
struct ExprScope {
    var locals: [String: JSONValue]
    let lookup: (String) -> JSONValue?
    let function: (String) -> Expr?

    func with(_ more: [String: JSONValue]) -> ExprScope {
        ExprScope(locals: locals.merging(more) { $1 }, lookup: lookup, function: function)
    }
}

enum Eval {
    /// A value as written in watch.json: "=expr" is that expression, a text with {…} is filled in, lists and objects
    /// are worked out inside, anything else is itself.
    static func value(_ value: JSONValue?, _ scope: ExprScope) -> JSONValue {
        guard let value else { return .null }
        switch value {
        case .string(let text):
            if text.hasPrefix("=") { return run(ExprParser.parse(String(text.dropFirst())), scope) }
            return text.contains("{") ? .string(fill(text, scope)) : value
        case .array(let items): return .array(items.map { Self.value($0, scope) })
        case .object(let fields): return .object(fields.mapValues { Self.value($0, scope) })
        default: return value
        }
    }

    static func fill(_ text: String, _ scope: ExprScope) -> String {
        var out = ""
        var rest = Substring(text)
        while let open = rest.firstIndex(of: "{"), let close = rest[open...].firstIndex(of: "}") {
            out += rest[..<open]
            out += run(ExprParser.parse(String(rest[rest.index(after: open)..<close])), scope).text
            rest = rest[rest.index(after: close)...]
        }
        return out + rest
    }

    static func run(_ expr: Expr, _ scope: ExprScope, depth: Int = 0) -> JSONValue {
        guard depth < 200 else { return .null }
        let go = { (e: Expr) in run(e, scope, depth: depth + 1) }
        switch expr {
        case .lit(let v): return v
        case .name(let name): return scope.locals[name] ?? scope.lookup(name) ?? .null
        case .member(let base, let name): return go(base)[name]
        case .index(let base, let index):
            let b = go(base), i = go(index)
            if case .array(let items) = b, let n = i.number {
                let at = Int(n) < 0 ? items.count + Int(n) : Int(n)
                return at >= 0 && at < items.count ? items[at] : .null
            }
            return b[i.text]
        case .list(let items): return .array(items.map(go))
        case .record(let fields): return .object(Dictionary(fields.map { ($0.0, go($0.1)) }) { $1 })
        case .lambda: return .null
        case .unary(let op, let inner):
            let v = go(inner)
            return op == "!" ? .bool(!v.truthy) : .number(-(v.number ?? 0))
        case .cond(let test, let yes, let no): return go(test).truthy ? go(yes) : go(no)
        case .binary(let op, let l, let r):
            switch op {
            case "&&": let a = go(l); return a.truthy ? go(r) : a
            case "||": let a = go(l); return a.truthy ? a : go(r)
            case "??": let a = go(l); return a.isNull ? go(r) : a
            default: break
            }
            let a = go(l), b = go(r)
            switch op {
            case "==": return .bool(a == b || (a.number != nil && a.number == b.number && !(a.isString || b.isString)))
            case "!=": return .bool(!(a == b || (a.number != nil && a.number == b.number && !(a.isString || b.isString))))
            case "<": return .bool(JSONValue.order(a, b) < 0)
            case "<=": return .bool(JSONValue.order(a, b) <= 0)
            case ">": return .bool(JSONValue.order(a, b) > 0)
            case ">=": return .bool(JSONValue.order(a, b) >= 0)
            case "+":
                if case .array(let x) = a { return .array(x + (b.isNull ? [] : (b.list.isEmpty && !b.isList ? [b] : b.list))) }
                if a.isString || b.isString { return .string(a.text + b.text) }
                return .number((a.number ?? 0) + (b.number ?? 0))
            case "-": return .number((a.number ?? 0) - (b.number ?? 0))
            case "*": return .number((a.number ?? 0) * (b.number ?? 0))
            case "/": let d = b.number ?? 0; return d == 0 ? .null : .number((a.number ?? 0) / d)
            case "%": let d = b.number ?? 0; return d == 0 ? .null : .number((a.number ?? 0).truncatingRemainder(dividingBy: d))
            default: return .null
            }
        case .call(let name, let args):
            return call(name, args, scope, depth: depth + 1)
        }
    }

    /// A function's argument that is `x => …` (or a plain expression, which reads `it`), applied to one value.
    static func apply(_ f: Expr?, _ value: JSONValue, _ scope: ExprScope, depth: Int, more: [JSONValue] = []) -> JSONValue {
        guard let f else { return value }
        if case .lambda(let names, let body) = f {
            var locals: [String: JSONValue] = [:]
            for (i, name) in names.enumerated() { locals[name] = i == 0 ? value : (i - 1 < more.count ? more[i - 1] : .null) }
            return run(body, scope.with(locals), depth: depth)
        }
        return run(f, scope.with(["it": value]), depth: depth)
    }

    static func call(_ name: String, _ args: [Expr], _ scope: ExprScope, depth: Int) -> JSONValue {
        let arg = { (i: Int) -> JSONValue in i < args.count ? run(args[i], scope, depth: depth) : .null }
        let fn = { (i: Int) -> Expr? in i < args.count ? args[i] : nil }
        let num = { (i: Int) -> Double in arg(i).number ?? 0 }
        let each = { (list: [JSONValue], f: Expr?) in list.map { apply(f, $0, scope, depth: depth) } }
        switch name {
        // lists
        case "len", "count":
            let v = arg(0)
            if name == "count", args.count > 1 { return .number(Double(v.list.filter { apply(fn(1), $0, scope, depth: depth).truthy }.count)) }
            if case .string(let s) = v { return .number(Double(s.count)) }
            if case .object(let o) = v { return .number(Double(o.count)) }
            return .number(Double(v.list.count))
        case "first": return arg(0).list.first ?? .null
        case "last": return arg(0).list.last ?? .null
        case "map": return .array(each(arg(0).list, fn(1)))
        case "filter": return .array(arg(0).list.filter { apply(fn(1), $0, scope, depth: depth).truthy })
        case "find": return arg(0).list.first { apply(fn(1), $0, scope, depth: depth).truthy } ?? .null
        case "findIndex": return .number(Double(arg(0).list.firstIndex { apply(fn(1), $0, scope, depth: depth).truthy } ?? -1))
        case "some": return .bool(arg(0).list.contains { apply(fn(1), $0, scope, depth: depth).truthy })
        case "every": return .bool(arg(0).list.allSatisfy { apply(fn(1), $0, scope, depth: depth).truthy })
        case "sum": return .number(each(arg(0).list, args.count > 1 ? fn(1) : nil).reduce(0) { $0 + ($1.number ?? 0) })
        case "avg":
            let values = each(arg(0).list, args.count > 1 ? fn(1) : nil).compactMap(\.number)
            return values.isEmpty ? .null : .number(values.reduce(0, +) / Double(values.count))
        case "sortBy", "sortDesc":
            let list = arg(0).list
            let keys = each(list, fn(1))
            let order = zip(list, keys).enumerated().sorted { x, y in
                let o = JSONValue.order(x.element.1, y.element.1)
                return o == 0 ? x.offset < y.offset : (name == "sortBy" ? o < 0 : o > 0)
            }
            return .array(order.map { $0.element.0 })
        case "maxBy", "minBy":
            let list = arg(0).list
            guard !list.isEmpty else { return .null }
            let keys = each(list, fn(1))
            var best = 0
            for i in 1..<list.count {
                let o = JSONValue.order(keys[i], keys[best])
                if name == "maxBy" ? o >= 0 : o < 0 { best = i }
            }
            return list[best]
        case "concat": return .array(args.indices.flatMap { arg($0).isList ? arg($0).list : (arg($0).isNull ? [] : [arg($0)]) })
        case "slice":
            let list = arg(0).list
            let from = max(0, min(list.count, Int(num(1)) < 0 ? list.count + Int(num(1)) : Int(num(1))))
            let to = args.count > 2 ? max(from, min(list.count, Int(num(2)) < 0 ? list.count + Int(num(2)) : Int(num(2)))) : list.count
            return .array(Array(list[from..<to]))
        case "reverse": return .array(arg(0).list.reversed())
        case "range": return .array((0..<max(0, min(1000, Int(num(0))))).map { .number(Double($0)) })
        case "contains":
            let v = arg(0), x = arg(1)
            if case .string(let s) = v { return .bool(s.localizedCaseInsensitiveContains(x.text)) }
            return .bool(v.list.contains(x))
        case "indexOf": return .number(Double(arg(0).list.firstIndex(of: arg(1)) ?? -1))
        case "unique":
            var seen: [JSONValue] = []
            for one in arg(0).list where !seen.contains(one) { seen.append(one) }
            return .array(seen)
        case "join": return .string(arg(0).list.map(\.text).joined(separator: args.count > 1 ? arg(1).text : ", "))
        case "keys": return .array(arg(0).object.keys.sorted().map { .string($0) })
        case "set":  // set(object, "field", value): a copy with one field changed
            var o = arg(0).object; o[arg(1).text] = arg(2); return .object(o)
        case "merge": return .object(args.indices.reduce(into: [String: JSONValue]()) { $0.merge(arg($1).object) { $1 } })
        case "replace":  // replace(list, index, value)
            var list = arg(0).list; let i = Int(num(1))
            if i >= 0 && i < list.count { list[i] = arg(2) }
            return .array(list)
        // numbers
        case "round":
            let places = args.count > 1 ? pow(10, num(1)) : 1
            return .number((num(0) * places).rounded() / places)
        case "floor": return .number(num(0).rounded(.down))
        case "ceil": return .number(num(0).rounded(.up))
        case "abs": return .number(abs(num(0)))
        case "min", "max":
            let values = args.count == 1 ? arg(0).list.compactMap(\.number) : args.indices.compactMap { arg($0).number }
            guard let first = values.first else { return .null }
            return .number(values.dropFirst().reduce(first) { name == "min" ? Swift.min($0, $1) : Swift.max($0, $1) })
        case "clamp": return .number(Swift.min(Swift.max(num(0), num(1)), num(2)))
        case "snap": let step = num(1); return .number(step > 0 ? (num(0) / step).rounded() * step : num(0))
        case "number": return arg(0).number.map { .number($0) } ?? .null
        // text
        case "str": return .string(arg(0).text)
        case "num": return .string(JSONValue.figure(num(0), places: args.count > 1 ? Int(num(1)) : 2))
        case "fixed": return .string(String(format: "%.\(max(0, min(6, Int(num(1)))))f", num(0)))
        case "upper": return .string(arg(0).text.uppercased())
        case "lower": return .string(arg(0).text.lowercased())
        case "plural": let n = num(0); return .string("\(JSONValue.figure(n)) \(n == 1 ? arg(1).text : (args.count > 2 ? arg(2).text : arg(1).text + "s"))")
        // time
        case "now": return .number((Date().timeIntervalSince1970 * 1000).rounded())
        case "today": return .string(day(Date()))
        case "day": return .string(day(Date(timeIntervalSince1970: num(0) / 1000)))
        case "clock":
            let f = DateFormatter(); f.dateFormat = "HH:mm"
            return .string(f.string(from: Date(timeIntervalSince1970: num(0) / 1000)))
        case "weekday":
            return .number(Double(Calendar.current.component(.weekday, from: args.isEmpty ? Date() : Date(timeIntervalSince1970: num(0) / 1000)) - 1))
        case "daysAgo":  // daysAgo("2026-11-28") → 3
            let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"
            guard let then = f.date(from: arg(0).text) else { return .null }
            return .number(Double(Calendar.current.dateComponents([.day], from: Calendar.current.startOfDay(for: then), to: Calendar.current.startOfDay(for: Date())).day ?? 0))
        case "time": return .string(Format.time(num(0)))
        case "pace": return .string(Format.pace(num(0)))
        case "km": return .string(Format.km(num(0)))
        case "uuid": return .string(UUID().uuidString.lowercased())
        case "if": return arg(0).truthy ? arg(1) : arg(2)
        default:
            // A def that is a function: `lastLift(e.id)`.
            if let f = scope.function(name) { return apply(f, arg(0), scope, depth: depth, more: Array(args.indices.dropFirst().map(arg))) }
            return .null
        }
    }

    static func day(_ date: Date) -> String {
        let f = DateFormatter(); f.dateFormat = "yyyy-MM-dd"; f.locale = Locale(identifier: "en_US_POSIX")
        return f.string(from: date)
    }
}

extension JSONValue {
    var isString: Bool { if case .string = self { return true }; return false }
    var isList: Bool { if case .array = self { return true }; return false }
}
