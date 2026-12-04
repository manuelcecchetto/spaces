// How a space's complication looks on the watch face, by its family ("circular", "rectangular", "corner",
// "inline"): its symbol in its colour, its first figure, and its ring as a gauge. Shared by the complication
// (Widgets/) and the app's own pictures of it (FacePictures.swift).
import SwiftUI
import WidgetKit

struct FaceBody: View {
    let space: HomeSpace?
    let family: String

    var body: some View {
        let accent = space?.accent ?? .blue
        let figure = space?.glance?.figures?.first
        let ring = space?.glance?.ring
        Group {
            switch family {
            case "circular":
                if let ring {
                    Gauge(value: max(0, min(1, ring.value))) { Image(systemName: space?.glyph ?? "circle") } currentValueLabel: { Text(ring.text) }
                        .gaugeStyle(.accessoryCircularCapacity).tint(accent)
                } else {
                    ZStack {
                        AccessoryWidgetBackground()
                        VStack(spacing: 0) {
                            Image(systemName: space?.glyph ?? "circle").font(.system(size: 11, weight: .semibold)).foregroundStyle(accent)
                            Text(figure?.value ?? "–").font(.system(size: 15, weight: .bold, design: .rounded)).minimumScaleFactor(0.5).lineLimit(1)
                        }
                        .padding(4)
                    }
                }
            case "corner":
                Image(systemName: space?.glyph ?? "circle").font(.system(size: 18, weight: .semibold)).foregroundStyle(accent)
                    .widgetLabel { Text([figure?.value, figure?.unit].compactMap { $0 }.joined(separator: " ")) }
            case "inline":
                Label([space?.name, figure?.value, figure?.unit].compactMap { $0 }.joined(separator: " "), systemImage: space?.glyph ?? "circle")
            default:
                HStack(spacing: 6) {
                    VStack(alignment: .leading, spacing: 0) {
                        HStack(spacing: 4) {
                            Image(systemName: space?.glyph ?? "circle").font(.system(size: 11, weight: .semibold)).foregroundStyle(accent)
                            Text(space?.name ?? "Spaces").font(.system(size: 13, weight: .semibold)).lineLimit(1)
                        }
                        if let figure {
                            HStack(alignment: .firstTextBaseline, spacing: 3) {
                                Text(figure.value).font(.system(size: 22, weight: .bold, design: .rounded)).foregroundStyle(accent)
                                if let unit = figure.unit { Text(unit).font(.system(size: 12)).foregroundStyle(.secondary) }
                            }
                            .lineLimit(1).minimumScaleFactor(0.6)
                            Text(figure.label).font(.system(size: 11)).foregroundStyle(.secondary).lineLimit(1)
                        } else {
                            Text("Open Spaces to pick").font(.system(size: 12)).foregroundStyle(.secondary)
                        }
                    }
                    Spacer(minLength: 0)
                    // The ring beside the figure, only when it says more than the figure does ("57%" beside "57").
                    if let ring, !ring.text.hasPrefix(figure?.value ?? "\u{0}") {
                        Gauge(value: max(0, min(1, ring.value))) { EmptyView() } currentValueLabel: { Text(ring.text).font(.system(size: 11, weight: .bold)) }
                            .gaugeStyle(.accessoryCircularCapacity).tint(accent).scaleEffect(0.8).frame(width: 40, height: 40)
                    }
                }
            }
        }
    }
}

