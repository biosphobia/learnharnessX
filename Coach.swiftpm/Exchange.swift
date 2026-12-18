import Foundation

// Only the fields visible in the Android session export cross into Coach.
// Android Markdown contains no session or message IDs.
struct AndroidSession {
    let title:String
    let entries:[Entry]
    static let headings:Set<String> = ["Teacher","Learner","Learner answer","Question","Probe","Quiz","Recall","Recall check","Problem","Concluded","Tool"]
    static let maxBytes = 25 * 1024 * 1024
    init(data:Data, fallback:String) throws {
        guard data.count <= Self.maxBytes, let decoded = String(data:data,encoding:.utf8),
              !decoded.contains("\0") else { throw Failure("Expected a UTF-8 session under 25 MB.") }
        let source = decoded.replacingOccurrences(of:"\r\n",with:"\n")
            .trimmingCharacters(in:CharacterSet.whitespacesAndNewlines.union(CharacterSet(charactersIn:"\u{feff}")))
        guard !source.hasPrefix("<!-- Coach iPad notes") else { throw Failure("This is an iPad export. Select a LearnHarnessX session instead.") }
        var name = fallback
        var list:[Entry] = []
        var kind:String?
        var lines:[String] = []
        var fence:String?
        func finish() {
            defer { lines.removeAll(keepingCapacity:true) }
            guard let kind, kind != "Tool" else { return }
            let body = lines.joined(separator:"\n").trimmingCharacters(in:.whitespacesAndNewlines)
            guard !body.isEmpty else { return }
            list.append(Entry(coach:kind != "Learner" && kind != "Learner answer",androidKind:kind,text:body))
        }
        for (i,line) in source.components(separatedBy:"\n").enumerated() {
            if i == 0 && line.hasPrefix("# ") { name = String(line.dropFirst(2)); continue }
            let stripped = line.trimmingCharacters(in:.whitespaces)
            if let delimiter = fence {
                if stripped.hasPrefix(delimiter) { fence = nil }
            } else if stripped.hasPrefix("```") || stripped.hasPrefix("~~~") {
                fence = String(stripped.prefix(3))
            } else if line.hasPrefix("### ") {
                let candidate = String(line.dropFirst(4)).trimmingCharacters(in:.whitespaces)
                if Self.headings.contains(candidate) {
                    finish()
                    kind = candidate
                    continue
                }
            }
            if kind != nil { lines.append(line) }
        }
        finish()
        guard !list.isEmpty, list.count <= 50000 else { throw Failure("No readable LearnHarnessX session or too many entries.") }
        title = name.isEmpty ? "Android lesson" : name
        entries = list
    }
}

extension Entry {
    var speaker:String { androidKind ?? (coach ? "Teacher" : "Learner") }
    func sameContent(_ other:Entry) -> Bool { androidKind == other.androidKind && text == other.text }
}
extension Lesson {
    var coachHistory:String {
        var context = entries.suffix(24)
        if let u = course?.uec, u.selectedSubject != "auto", !u.checkingReference {
            let activity = UECPace.activity(u.selectedSubject)
            if let start = context.lastIndex(where:{ $0.activity == activity }) {
                context = context[start...]
            } else if let task = u.directive?.task, let start = context.lastIndex(where:{ $0.coach && $0.text == task }) {
                // Standalone tasks issued before subject markers were added.
                // Keep subsequent replies together, including in-line follow-ups.
                context = context[start...]
            } else if let start = context.lastIndex(where:{ $0.activity == "UEC assessment" }) {
                context = context[start...].dropFirst()
            }
        }
        let recent = context.map { "\($0.speaker): \($0.text)" }.joined(separator:"\n")
        return String(recent.suffix(32000))
    }
    var androidEvidence:String {
        let checks = entries.filter { ["Probe","Quiz","Recall","Recall check","Concluded","Learner answer","Question"].contains($0.androidKind ?? "") }
        return String(checks.suffix(16).map { "\($0.speaker): \($0.text)" }.joined(separator:"\n").suffix(6000))
    }
    var androidEntries:[Entry] { entries.filter { $0.androidKind != nil } }
    var isFromAndroid:Bool { androidTitle != nil }
}
struct ExchangeResult {
    var added = 0, extended = 0, skipped = 0, branches = 0
    var index:Int?
    var summary:String { "\(added) new · \(extended) updated · \(skipped) unchanged · \(branches) separate copies" }
}
extension Notebook {
    mutating func mergeAndroid(_ sessions:[AndroidSession]) -> ExchangeResult {
        var report = ExchangeResult()
        for session in sessions {
            var candidates:[(index:Int,count:Int)] = []
            var seen = false, sameTitle = false
            for i in lessons.indices where lessons[i].androidTitle == session.title {
                sameTitle = true
                let old = lessons[i].androidEntries
                guard !old.isEmpty else { continue }
                let common = min(old.count,session.entries.count)
                guard zip(old,session.entries).allSatisfy({ $0.0.sameContent($0.1) }) else { continue }
                if common == session.entries.count { seen = true; report.index = i; break }
                if old.count >= 2 { candidates.append((i,common)) }
            }
            if seen { report.skipped += 1; continue }
            if candidates.count == 1, let match = candidates.first {
                lessons[match.index].entries.append(contentsOf:session.entries.dropFirst(match.count))
                report.index = match.index
                report.extended += 1
                continue
            }
            var l = Lesson()
            l.goal = session.title
            l.androidTitle = session.title
            l.entries = session.entries
            if session.entries.contains(where:{ $0.androidKind == "Problem" || $0.androidKind == "Concluded" }) {
                l.phase = .practice
            }
            if sameTitle { report.branches += 1; l.goal += " (separate copy)" }
            else { report.added += 1 }
            lessons.append(l)
            report.index = lessons.count-1
        }
        return report
    }
}

enum AndroidNotes {
    static func export(_ lessons:[Lesson],history:Bool,typed:Bool) throws -> Data {
        var sections:[String] = []
        for lesson in lessons {
            var parts:[String] = []
            for idea in lesson.ideas {
                parts.append("### Established idea\n\n\(idea.claim)\n\nReasoning: \(idea.because)\n\nLearner evidence: \(idea.evidence)")
            }
            if history {
                let messages = lesson.entries.filter { $0.androidKind == nil }
                if !messages.isEmpty {
                    parts.append("## iPad discussion\n\nQuestions, guesses and corrections follow. A learner attempt may be incorrect.")
                    for entry in messages { parts.append("### \(entry.speaker)\n\n\(entry.text)") }
                }
            }
            if typed {
                for (i,page) in lesson.pages.enumerated() where !page.typed.isEmpty {
                    parts.append("### Unverified typed scratch work, page \(i+1)\n\n\(page.typed)")
                }
            }
            if !parts.isEmpty {
                let title = lesson.goal.isEmpty ? "Untitled lesson" : lesson.goal
                sections.append("# "+title+"\n\n"+parts.joined(separator:"\n\n"))
            }
        }
        guard !sections.isEmpty else { throw Failure("No iPad learning records to send. Submit a worked answer with Check or include your iPad discussion or typed pages.") }
        let data = Data(("<!-- Coach iPad notes v1 -->\n\n" + sections.joined(separator:"\n\n---\n\n")+"\n").utf8)
        guard data.count <= AndroidSession.maxBytes else { throw Failure("Over Android's 25 MB limit. Export individual lessons or omit discussion.") }
        return data
    }
}
