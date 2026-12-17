import Foundation

// Swift's default dates are seconds since 2001. Deadlines are local calendar
// dates, so carry their civil representation separately from absolute clocks.
struct StudyTransfer:Codable {
    var format = "Coach/1"
    var created = Date().timeIntervalSince1970 * 1000
    var deadlines:[String:String] = [:]
    var book:Notebook
    var plugins:[StudyPlugin]?

    static var calendarDate:DateFormatter {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier:"en_US_POSIX")
        formatter.calendar = Calendar(identifier:.gregorian)
        formatter.timeZone = .current
        formatter.dateFormat = "yyyy-MM-dd"
        formatter.isLenient = false
        return formatter
    }
    init(_ original:Notebook) {
        book = original
        book.upgradeLearning()
        let civil = Self.calendarDate
        for lesson in book.lessons {
            if let date = lesson.course?.settings.date {
                deadlines[lesson.id.uuidString] = civil.string(from:date)
            }
        }
    }
    func checked(against current:Notebook) throws -> Notebook {
        guard format == "Coach/1",book.valid,book.learning != nil,
              Set(book.lessons.map{$0.id}).count == book.lessons.count else {
            throw Failure("Not a complete Coach study transfer.")
        }
        if book.revision == current.revision { return current }
        let blank = current.lessons.count == 1 && current.lessons.allSatisfy {
            $0.goal.isEmpty && $0.entries.isEmpty && $0.ideas.isEmpty &&
            $0.thoughts.isEmpty && !$0.hasPhotoDraft && ($0.savedPhotoDrafts ?? []).isEmpty && ($0.course?.timer?.runs.isEmpty ?? true) &&
            $0.pages.allSatisfy{$0.ink.isEmpty && $0.typed.isEmpty} &&
            ($0.course?.sources.isEmpty ?? true) && ($0.course?.exams.isEmpty ?? true) && ($0.course?.route.isEmpty ?? true)
        } && (current.learning?.skills.isEmpty ?? true) && (current.learning?.work.isEmpty ?? true)
        guard blank || book.ancestors?.contains(current.revision) == true else {
            throw Failure("This copy is older or both devices changed. Nothing was replaced. Keep both exports.")
        }
        var next = book
        let civil = Self.calendarDate
        for i in next.lessons.indices {
            let lesson = next.lessons[i]
            guard var course = lesson.course else { continue }
            if let value = deadlines[lesson.id.uuidString] {
                guard let day = civil.date(from:value) else { throw Failure("Invalid exam date.") }
                if course.settings.date.map({civil.string(from:$0)}) != value { course.settings.date = day }
            } else if course.settings.date != nil { throw Failure("Incomplete deadline.") }
            guard (0...1440).contains(course.settings.weekday),(0...1440).contains(course.settings.weekend),
                  course.exams.allSatisfy({ e in
                      e.questions.indices.contains(e.index) && (1...1440).contains(e.minutes) &&
                      e.questions.count <= 200 && e.questions.allSatisfy { (1...10000).contains($0.marks) && (0...$0.marks).contains($0.score ?? 0) }
                  }) else { throw Failure("Invalid exam data.") }
            next.lessons[i].course = course
        }
        return next
    }
}
extension Notebook {
    mutating func advanceRevision() {
        var history = ancestors ?? []
        history.append(revision)
        ancestors = history
        revision = UUID()
    }
}
