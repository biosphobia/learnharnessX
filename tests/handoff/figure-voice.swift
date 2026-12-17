// swiftc -parse-as-library Coach.swiftpm/{Stream,CoachFigure}.swift tests/handoff/figure-voice.swift -o /tmp/figures && /tmp/figures
import Foundation

struct Reply:Decodable { let message:String }

@main struct FigureChecks {
    static func main() throws {
        let message = "Compare 1.25.\n```visual\ntitle Do not read. Why?\nplot x^2\n```\nIt rises. Now compare π."
        let speech = "Compare 1.25.\nIt rises. Now compare π."
        let packet = String(decoding:try JSONEncoder().encode(["message":message]),as:UTF8.self)
        // Test both literal delimiters and JSON-escaped delimiters split across deltas.
        for raw in [packet,packet.replacingOccurrences(of:"`",with:"\\u0060").replacingOccurrences(of:"π",with:"\\u03C0")] {
            for stride in [1,2,7,28,500] {
                var stream = MessageStream()
                var read = ""
                var input = raw[...]
                while !input.isEmpty {
                    read += stream.feed(String(input.prefix(stride))) ?? ""
                    input = input.dropFirst(stride)
                    precondition(speech.hasPrefix(read))
                    if stream.display.contains("plot x^2") {
                        precondition(stream.display.contains("plot x^2\n```"))
                    }
                }
                let stored = try stream.finish().message
                precondition(stream.visible == message && stored == message)
                precondition(read + stream.remainingSpeech(stored) == speech)
            }
        }
        precondition(MessageStream.speechText("A\r\n```VISUAL\r\nplot x\r\n```\r\nB") == "A\nB")
        precondition(MessageStream.speechText("A\n```visual\nplot x. Why? ") == "A")
        precondition(MessageStream.speechText("```python\nprint(1)\n```\nAfter.") == "After.")
        let json = #"""
        {"title":"Slope","alt":"Curve","width":380,"height":270,"items":[{"kind":"path","points":[[1.3,2],[3,4]],"stroke":"#00ffff","width":1},{"kind":"circle","x":1,"y":2,"r":3,"stroke":"#00ffff","width":1,"fill":"none"},{"kind":"text","x":2,"y":2,"text":"A","size":12,"color":"#00ffff","align":"start"}]}
        """#
        precondition(FigureScene.decode(json)?.items.first?.points?[1].y == 4)
        precondition(FigureScene.decode(json.replacingOccurrences(of:"380",with:"0")) == nil)
        precondition(FigureScene.decode(json.replacingOccurrences(of:"circle",with:"script")) == nil)
        precondition(FigureScene.decode("null") == nil)
        print("Coach figures · scene decoding, malformed data, speech, JSON escapes and split streams passed")
    }
}
