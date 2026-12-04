// The Spaces ring, the app's mark and the agent's, as `seed/ring.js` draws it on the Mac.
import SwiftUI

/// The app's mark: an ellipse band, thicker on the near side, as `seed/ring.js` draws it. `from`…`to` is the part drawn.
struct RingShape: Shape {
    var from: Double
    var to: Double
    var animatableData: AnimatablePair<Double, Double> {
        get { AnimatablePair(from, to) }
        set { from = newValue.first; to = newValue.second }
    }

    func path(in rect: CGRect) -> Path {
        // Shape at 340 wide: height 150, ry 66, band 26, near side 5 lower.
        let scale = rect.width / 340
        let cx = rect.midX, cy = rect.midY
        let rx = rect.width / 2, ry = 66 * scale
        let thick = 26 * scale
        let inner = (rx: rx - thick, ry: ry - thick / 2, cy: cy - 5 * scale)
        guard to - from > 0.004 else { return Path() }
        let count = max(2, Int(ceil((to - from) * 120)))
        var outside: [CGPoint] = [], inside: [CGPoint] = []
        for at in 0...count {
            let angle = (from + (to - from) * Double(at) / Double(count) - 0.25) * 2 * .pi
            outside.append(CGPoint(x: cx + rx * sin(angle), y: cy - ry * cos(angle)))
            inside.append(CGPoint(x: cx + inner.rx * sin(angle), y: inner.cy - inner.ry * cos(angle)))
        }
        var path = Path()
        path.addLines(outside + inside.reversed())
        path.closeSubpath()
        return path
    }
}

/// The ring standing still, in the widget's tint.
struct RingMark: View {
    var body: some View { RingShape(from: 0, to: 1).fill(.tint).aspectRatio(340 / 150, contentMode: .fit) }
}
