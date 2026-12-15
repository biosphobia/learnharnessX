import Foundation

struct MessageStream {
    var raw = ""
    var spoken = ""
    var visible: String {
        guard let key = raw.range(of:"\"message\""),
              let colon = raw[key.upperBound...].firstIndex(of:":"),
              let start = raw[raw.index(after:colon)...].firstIndex(of:"\"") else { return "" }
        var escaped = false
        var result = ""
        for ch in raw[raw.index(after:start)...] {
            if escaped { result.append(ch == "n" ? "\n" : ch); escaped = false }
            else if ch == "\\" { escaped = true }
            else if ch == "\"" { break }
            else { result.append(ch) }
        }
        return result == "SILENT" ? "" : result
    }
    mutating func feed(_ delta:String) -> String? {
        raw += delta
        let v = visible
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
