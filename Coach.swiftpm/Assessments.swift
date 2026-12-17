import Foundation
struct ExamItem:Codable,Identifiable {
    var id = UUID()
    var question:String
    var marks:Int
    var rubric:String
    var answer = SheetData()
    var photo:Data?
    var photos:[TaggedPhoto]?
    var hasPhotos:Bool { photo != nil || photos?.isEmpty == false }
    var preview:String?
    var seconds = 0
    var score:Int?
    var feedback:String?
    var category:String?
}
struct MockExam:Codable,Identifiable {
    var id = UUID()
    var title:String
    var minutes:Int
    var questions:[ExamItem]
    var source:UUID?
    var key:UUID?
    var started:Date?
    var submitted:Date?
    var index = 0
    var touched:Date?
    var total:Int { questions.reduce(0){$0+$1.marks} }
    var percent:Int? {
        guard total > 0,questions.allSatisfy({$0.score != nil}) else { return nil }
        return questions.reduce(0){$0+($1.score ?? 0)}*100/total
    }
    // A suspended exam may wake hours after its deadline. Use the same
    // cutoff for question time, submission, and the resulting study block.
    private func examTime(_ now:Date) -> Date {
        guard let started else { return now }
        let deadline = started.addingTimeInterval(Double(minutes) * 60)
        return min(deadline, max(started, now))
    }
    var effectiveSubmission:Date? { submitted.map(examTime) }
    func left(_ now:Date) -> Int { max(0,minutes*60-Int(examTime(now).timeIntervalSince(started ?? now))) }
    mutating func move(_ index:Int,now:Date = Date()) {
        guard questions.indices.contains(index), submitted == nil else { return }
        let until = examTime(max(touched ?? now, now))
        if let previous = touched ?? started {
            questions[self.index].seconds += max(0,Int(until.timeIntervalSince(examTime(previous))))
        }
        self.index = index
        self.touched = until
    }
    mutating func submit(now:Date = Date()) {
        guard submitted == nil else { return }
        move(index,now:now)
        submitted = touched ?? examTime(now)
    }
}

struct ExamDraft:Decodable {
    struct Question:Decodable { let question:String; let marks:Int; let rubric:String }
    let title:String
    let questions:[Question]
    func validated(minutes:Int,count:Int) throws -> MockExam {
        guard questions.count == count, (1...16).contains(count), questions.allSatisfy({ !$0.question.isEmpty && !$0.rubric.isEmpty && (1...100).contains($0.marks) }) else { throw Failure("Incomplete exam. Retry with fewer questions.") }
        let items = questions.map { ExamItem(question:$0.question,marks:$0.marks,rubric:$0.rubric) }
        return MockExam(title:title,minutes:minutes,questions:items)
    }
}
struct ExamGrade:Decodable {
    struct Row:Decodable {
        let number:Int
        let score:Int
        let feedback:String
        let category:String
        let checks:[Judgment]?
    }
    let rows:[Row]
}
extension MockExam {
    mutating func grade(_ result:ExamGrade) throws -> [Judgment] {
        guard submitted != nil,percent == nil,result.rows.count == questions.count else { throw Failure("Missing questions or exam already graded.") }
        var seen = Set<Int>()
        var revised = questions
        var checks:[Judgment] = []
        for row in result.rows {
            guard (1...questions.count).contains(row.number),seen.insert(row.number).inserted else { throw Failure("Check question numbering.") }
            let i = row.number-1
            guard (0...questions[i].marks).contains(row.score) else { throw Failure("Invalid marks. The grade was not saved.") }
            let empty = !questions[i].hasPhotos && questions[i].answer.ink.isEmpty && questions[i].answer.typed.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
            revised[i].score = empty ? 0 : row.score
            revised[i].category = empty ? "Unanswered" : row.category
            revised[i].feedback = empty ? "No work submitted." : row.feedback
            if !empty { checks.append(contentsOf:row.checks ?? []) }
        }
        questions = revised
        // Older versions saved the wake-up time as the submission. Normalize
        // those timestamps only after a complete grade has been validated.
        submitted = effectiveSubmission
        if let touched { self.touched = examTime(touched) }
        return checks
    }
}
extension Course {
    var trend:String {
        let recent = exams.filter{$0.percent != nil}.suffix(5)
        guard recent.count >= 2 else { return "Complete two comparable mocks to see a trend." }
        let scores = recent.compactMap{$0.percent}
        let delta = (scores.last ?? 0)-(scores.first ?? 0)
        return "Last \(scores.count) mocks · \(delta >= 0 ? "+" : "")\(delta) points. Range \(scores.min() ?? 0)–\(scores.max() ?? 0)%. Difficulty can vary."
    }
}
extension Course {
    func forecast(_ now:Date = Date()) -> String {
        let samples = exams.compactMap { exam -> (Date,Int)? in
            guard let t = exam.submitted,let mark = exam.percent else { return nil }
            return (t,mark)
        }.sorted { $0.0 < $1.0 }.suffix(5)
        guard let left = settings.days(now),left > 0 else { return "Set a future deadline for a score projection." }
        guard samples.count >= 3,let first = samples.first,let last = samples.last else { return "A projection needs at least three scored mocks." }
        let span = last.0.timeIntervalSince(first.0)/86400
        guard span >= 7 else { return "Spread mock exams over at least a week before projecting." }
        let horizon = min(Double(left),span)
        let change = Double(last.1-first.1)*horizon/span
        let guess = max(0,min(100,Int((Double(last.1)+change).rounded())))
        return "If the recent trend continues, about \(guess)% in \(Int(horizon)) days. Target \(settings.target)%. Rough extrapolation for comparable tests only."
    }
}
