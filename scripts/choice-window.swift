// An isolated target for --borrow-mac. Only a press can generate the number.
import AppKit
let root = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
func save(_ name: String, _ value: Int) {
    try! String(value).write(to: root.appendingPathComponent(name), atomically: true, encoding: .utf8)
}
let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let window = NSWindow(contentRect: NSRect(x: 70, y: 80, width: 280, height: 110),
                      styleMask: [.titled], backing: .buffered, defer: false)
window.title = "Disposable counter"
let label = NSTextField(labelWithString: "Waiting")
label.frame = NSRect(x: 28, y: 66, width: 224, height: 20)
final class Draw: NSObject {
    var pressed = false
    @objc func drawNumber() {
        if pressed { save("duplicate", 1); return }
        pressed = true
        let n = Int.random(in: 100000...999999)
        label.stringValue = "Value \(n)"
        save("draw", n)
    }
}
let target = Draw()
let button = NSButton(title: "Draw number", target: target, action: #selector(Draw.drawNumber))
button.frame = NSRect(x: 22, y: 16, width: 154, height: 34)
window.contentView?.addSubview(label)
window.contentView?.addSubview(button)
window.orderFrontRegardless()
DispatchQueue.main.asyncAfter(deadline: .now()+0.5) { save("window", window.windowNumber) }
DispatchQueue.main.asyncAfter(deadline: .now()+45) { app.terminate(nil) }
app.run()
