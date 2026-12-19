// One image per process: bound lifetime and memory even for malformed uploads.
// Read only stdin. Vision's coordinates start at bottom left, the view's at top left.
import Foundation
import Vision
import ImageIO

let bytes = FileHandle.standardInput.readDataToEndOfFile()
guard let source = CGImageSourceCreateWithData(bytes as CFData, nil),
      let image = CGImageSourceCreateImageAtIndex(source, 0, nil) else { exit(1) }
let request = VNRecognizeTextRequest()
// Fast recognition avoids a long Neural Engine compilation on a cold machine.
request.usesCPUOnly = true
request.recognitionLevel = .fast
request.recognitionLanguages = ["en-US", "it-IT"]
request.usesLanguageCorrection = true
try VNImageRequestHandler(cgImage: image).perform([request])
let lines = (request.results ?? []).compactMap { observation -> [String:Any]? in
    guard let candidate = observation.topCandidates(1).first else { return nil }
    let rect = observation.boundingBox
    return ["text":candidate.string, "x":rect.minX, "y":1-rect.maxY,
            "w":rect.width, "h":rect.height]
}
let result: [String:Any] = ["width":image.width, "height":image.height, "lines":lines]
FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
