import Foundation

struct MessageStream {
    private var raw = ""
    private var spoken = ""
    private(set) var visible = ""
    private(set) var display = ""
    private var messageComplete = false

    // Decode JSON escapes before reading fences. A delta may split an escaped
    // newline, backtick or surrogate pair. Keep the last good prefix in that case.
    private mutating func updateVisible() {
        guard !messageComplete,
              let key = raw.range(of:#""message"\s*:\s*""#,options:.regularExpression) else { return }
        let start = raw.index(before:key.upperBound)
        var escaped = false
        var end = raw.endIndex
        for i in raw[key.upperBound...].indices {
            if escaped { escaped = false; continue }
            if raw[i] == "\\" { escaped = true }
            else if raw[i] == "\"" {
                end = raw.index(after:i)
                messageComplete = true
                break
            }
        }
        let json = String(raw[start..<end]) + (messageComplete ? "" : "\"")
        if let value = try? JSONDecoder().decode(String.self,from:Data(json.utf8)) {
            visible = value == "SILENT" ? "" : value
        }
    }

    // Speech and replay use the same projection. The stored reply and visible
    // message still contain the original instructions for local drawing.
    private static func presentation(_ text:String) -> (speech:String,display:String) {
        guard text.contains("```") else { return (text,text) }
        let normalized = text.replacingOccurrences(of:"\r\n",with:"\n").replacingOccurrences(of:"\r",with:"\n")
        let lines = normalized.components(separatedBy:"\n")
        var speech = [String]()
        var fenced = false
        var visualStart:Int?
        for (index,line) in lines.enumerated() {
            let marker = line.trimmingCharacters(in:.whitespaces)
            if fenced {
                if marker == "```" { fenced = false; visualStart = nil }
            } else if marker.hasPrefix("```") {
                fenced = true
                if marker.dropFirst(3).trimmingCharacters(in:.whitespaces).lowercased() == "visual" {
                    visualStart = index
                }
            } else { speech.append(line) }
        }
        let display = visualStart.map { lines.prefix($0).joined(separator:"\n") } ?? text
        return (speech.joined(separator:"\n"),display)
    }

    static func speechText(_ text:String) -> String { presentation(text).speech }

    func remainingSpeech(_ message:String) -> String {
        let text = Self.speechText(message)
        return text.hasPrefix(spoken) ? String(text.dropFirst(spoken.count)) : text
    }

    mutating func feed(_ delta:String) -> String? {
        raw += delta
        updateVisible()
        let (v,prefix) = Self.presentation(visible)
        display = prefix
        guard v.hasPrefix(spoken) else { return nil }
        let pending = v.dropFirst(spoken.count)
        for i in pending.indices where ".?!".contains(pending[i]) {
            let after = pending.index(after:i)
            if after < pending.endIndex && pending[after].isWhitespace {
                let sentence = String(pending[...i])
                spoken += sentence
                return sentence
            }
        }
        return nil
    }
    func finish() throws -> Reply {
        guard let a = raw.firstIndex(of:"{"), let b = raw.lastIndex(of:"}"), a < b else { throw Failure("Coach returned an incomplete answer. Try again.") }
        return try JSONDecoder().decode(Reply.self,from:Data(raw[a...b].utf8))
    }
}

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message:String) { errorDescription = message }
}
