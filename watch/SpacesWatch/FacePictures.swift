// Pictures of the complications as the watch face draws them, for trying them in the simulator (`-faces <dir>`):
// a face cannot be edited from a script, and the widget's own view is the one drawn here.
import SwiftUI
import WidgetKit

@MainActor
enum FacePictures {
    static func draw(into dir: String, home: Home?) {
        guard let home else { return }
        let picks = ["diet", "usage", "run", "water"].compactMap { home.space($0) }
        for space in picks {
            for (name, size) in [("circular", CGSize(width: 50, height: 50)), ("rectangular", CGSize(width: 180, height: 60)), ("inline", CGSize(width: 180, height: 20))] {
                let view = FaceBody(space: space, family: name)
                    .frame(width: size.width, height: size.height)
                    .background(Color.black)
                    .environment(\.colorScheme, .dark)
                let renderer = ImageRenderer(content: view)
                renderer.scale = 3
                if let image = renderer.uiImage, let data = image.pngData() {
                    try? data.write(to: URL(fileURLWithPath: "\(dir)/face-\(space.id)-\(name).png"))
                }
            }
        }
    }
}
