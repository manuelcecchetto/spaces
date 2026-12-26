// Run on macOS: swiftc -parse-as-library watch/Shared/{Home,Space}.swift ios/notify/main.swift watch/Tests/Origins.swift -o target/origins && target/origins
import Foundation
import UserNotifications

@main
struct Origins {
    static func check(_ condition: Bool, line: Int = #line) {
        if !condition { print("Failed at line \(line)"); exit(1) }
    }

    static func main() throws {
        let run = ["id": "run", "name": "Run", "kind": "workout", "computer": "wrong"]
        let value: [String: Any] = ["spaces": [["id": "run", "name": "Run", "run": run]]]
        let first = Home.decode(value, from: "first")!
        let started = first.spaces[0].run!
        let other = Home.decode(value, from: "second")!.spaces[0].run!
        let cached = try JSONDecoder().decode(Home.self, from: JSONEncoder().encode(first))
        check(cached.spaces[0].computer == "first" && cached.spaces[0].run == started)
        check(started.cacheID != other.cacheID)
        let message = try watchMessage("data.add", [:], from: started.computer)
        let sent = try JSONSerialization.jsonObject(with: Data(message.utf8)) as! [String: Any]
        check(sent["computer"] as? String == "first")
        let legacy = try watchMessage("data.add", [:], from: nil)
        check(!legacy.contains("computer"))
        let discovery = try watchMessage("watch.home", [:], from: nil)
        check(discovery.contains("computer"))

        let content = UNMutableNotificationContent()
        let words: [String: Any] = ["device": "other", "chat": 12, "space": "run", "title": "Private", "body": "Message"]
        apply(words, selected: "current", to: content)
        check(content.title.isEmpty && content.body.isEmpty)
        check(content.userInfo["side"] as? String == "push/other")
        check(content.userInfo["chat"] as? String == "12" && content.userInfo["space"] as? String == "run")
        apply(words, selected: "other", to: content)
        check(content.title == "Private" && content.body == "Message")
    }
}
