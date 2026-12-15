import Foundation

struct SpokenLine: Identifiable, Codable, Equatable {
    var id = UUID()
    var when = Date()
    let page:Int
    let text:String
    var partial = false
}

// This store deliberately has no connection to the Codable notebook or the
// Markdown exchange. A matching notebook UUID on another device has no audio log.
struct SpeechArchive {
    let root:URL
    init(root:URL = FileManager.default.urls(for:.applicationSupportDirectory,in:.userDomainMask)[0].appendingPathComponent("LocalSpeech",isDirectory:true)) {
        self.root = root
    }
    private func file(_ id:UUID) -> URL { root.appendingPathComponent(id.uuidString+".json") }
    func read(_ id:UUID) throws -> [SpokenLine] {
        let url = file(id)
        guard FileManager.default.fileExists(atPath:url.path) else { return [] }
        return try JSONDecoder().decode([SpokenLine].self,from:Data(contentsOf:url))
    }
    func write(_ lines:[SpokenLine],for id:UUID) throws {
        let fm = FileManager.default
        let url = file(id)
        if lines.isEmpty {
            if fm.fileExists(atPath:url.path) { try fm.removeItem(at:url) }
            return
        }
        try fm.createDirectory(at:root,withIntermediateDirectories:true)
        #if os(iOS)
        var directory = root
        var attributes = URLResourceValues()
        attributes.isExcludedFromBackup = true
        try directory.setResourceValues(attributes)
        #endif
        try JSONEncoder().encode(lines).write(to:url,options:[.atomic,.completeFileProtection])
    }
    func clearAll() throws {
        if FileManager.default.fileExists(atPath:root.path) { try FileManager.default.removeItem(at:root) }
    }
    private static func terms(_ text:String) -> Set<String> {
        let ignored:Set<String> = ["that","this","have","what","why","which","when","then","the","for","and","but","not","can","with","you","was","how","did","about","from","does","said","think","just","earlier"]
        let words = text.lowercased().split { !$0.isLetter && !$0.isNumber }.map(String.init)
        return Set(words.filter { $0.count >= 3 && !ignored.contains($0) })
    }
    static func context(_ lines:[SpokenLine],query:String,current:String) -> String {
        var past = lines[...]
        var rest = current.trimmingCharacters(in:.whitespacesAndNewlines)
        // A voice turn can contain multiple phrases queued while Coach was busy.
        while let tail = past.last, !rest.isEmpty, !tail.text.isEmpty, rest.hasSuffix(tail.text) {
            rest = String(rest.dropLast(tail.text.count)).trimmingCharacters(in:.whitespacesAndNewlines)
            past = past.dropLast()
        }
        let keys = terms(String(query.suffix(1600)))
        let recent = past.suffix(3)
        var matches:[(index:Int,score:Int)] = []
        if !keys.isEmpty {
            for i in past.dropLast(recent.count).indices {
                let score = terms(past[i].text).intersection(keys).count
                if score > 0 { matches.append((i,score)) }
            }
        }
        matches.sort { a,b in a.score == b.score ? a.index > b.index : a.score > b.score }
        let older = matches.prefix(2).map { $0.index }.sorted().map { past[$0] }
        let selected = older + Array(recent)
        return selected.map { line in
            let label = line.partial ? "partial" : "spoken"
            return "[page \(line.page), \(label), \(line.when.formatted())] " + String(line.text.prefix(420))
        }.joined(separator:"\n")
    }
}
