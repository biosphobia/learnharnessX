import Foundation

@main struct StudyProgressChecks {
    static func main() throws {
        // March 8 is 23 hours here. Fixed 24-hour bins drop a study day.
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let now = calendar.date(from: DateComponents(year: 2026, month: 3, day: 9, hour: 12))!
        func ago(_ days: Int) -> Date { calendar.date(byAdding: .day, value: -days, to: now)! }
        let ms = StudyTimer.milliseconds(now)
        let empty = StudyProgress(Notebook(), now: now, calendar: calendar)
        precondition(empty.streak == 0 && empty.current.accuracy == nil && empty.days.isEmpty)
        var open = Lesson()
        open.entries = [Entry(coach: true, text: "Lesson", atMs: ms, origin: "prompt"),
                        Entry(coach: false, text: "Choose next", atMs: ms, origin: "action"),
                        Entry(coach: true, text: "Next", atMs: ms, origin: "coach")]
        let opened = StudyProgress(Notebook(lessons: [open]), now: now, calendar: calendar)
        precondition(opened.streak == 0 && opened.current.activeDays == 0 && opened.current.replies == 1)
        var math = Lesson(goal: "Mathematics")
        let physics = Lesson(goal: "Physics")
        let page = TaggedPhoto(tag: "Q2", data: Data([1]))
        math.entries = [
            Entry(coach: true, text: "Undated"),
            Entry(coach: false, photo: Data([2]), text: "Undated"),
            Entry(coach: true, text: "Diagnostic", atMs: ms, origin: "prompt", timerMinutes: 25,
                  timerChoice: "started", studyTopics: ["Algebra"]),
            Entry(coach: false, text: "Choose next", atMs: ms, origin: "action"),
            Entry(coach: false, photos: [page], text: "My answer", atMs: ms, origin: "learner", activity: "Check"),
            Entry(coach: true, text: "Check", atMs: ms, origin: "coach", activity: "Check"),
            Entry(coach: true, text: "Saved", atMs: ms, origin: "system")
        ]
        var timer = StudyTimer()
        timer.update(.start, at: now.addingTimeInterval(-120), targetMinutes: 25)
        timer.update(.mark("Q2"), at: now.addingTimeInterval(-90))
        timer.update(.pause, at: now.addingTimeInterval(-60))
        timer.update(.finish, at: now)
        let q = ExamItem(question: "Test", marks: 10, rubric: "Method", photos: [page], score: 8)
        let exam = MockExam(title: "Test", minutes: 10, questions: [q], started: ago(1), submitted: now)
        math.course = Course(timer: timer, exams: [exam])
        var learning = Learning()
        learning.work = [
            StudyBlock(day: ago(7), seconds: 90, review: false, lesson: math.id),
            StudyBlock(day: ago(6), seconds: 15, review: false, lesson: physics.id),
            StudyBlock(day: ago(2), seconds: 120, review: true, lesson: math.id),
            StudyBlock(day: ago(1), seconds: 360, review: false, lesson: math.id),
            StudyBlock(day: now, seconds: 240, review: false, lesson: math.id)
        ]
        func check(_ days: Int, _ result: String, delayed: Bool = true) -> Attempt {
            Attempt(date: ago(days), lesson: math.id, result: result,
                    axes: ["meaning","fluency","transfer","retrieval"], evidence: "Test",
                    seconds: 240, confidence: "Unrated", delayed: delayed, method: "Review")
        }
        learning.skills["linear"] = Concept(name: "Linear", history: [
            check(8,"independent"), check(7,"independent"), check(1,"independent"), check(0,"miss")
        ])
        learning.skills["factors"] = Concept(name: "Factors", history: [
            check(1,"assisted",delayed:false), check(0,"independent")
        ])
        let book = Notebook(lessons: [math,physics], learning: learning)
        let snapshot = StudyProgress(book, now: now, calendar: calendar)
        let c = snapshot.current
        precondition(c.recovered == ["Factors"])
        precondition(snapshot.streak == 3 && snapshot.best == 3 && c.activeDays == 4)
        precondition(snapshot.days.count == 4 && snapshot.chart.count == 7)
        precondition(c.seconds == 735 && c.review == 120 && c.timerMS == 60_000 && c.marks == 1)
        precondition(c.offers == 1 && c.accepted == 1 && c.sessions == 1)
        precondition(c.checks == 4 && c.independent == 2 && c.helped == 1 && c.delayed == 3 && c.retained == 2)
        precondition(c.replies == 1 && c.learner == 1 && c.prompts == 1 && c.actions == 1)
        precondition(c.replyTypes == ["Check":1])
        precondition(c.exams == 1 && c.average == 80 && c.photos == 2 && c.mastered == 0)
        precondition(c.assigned == ["Algebra"] && c.topics == ["Linear","Factors"])
        precondition(snapshot.previous?.seconds == 90 && snapshot.previous?.mastered == 1)
        precondition(snapshot.undated == 2 && snapshot.undatedCoachSide == 1 && snapshot.undatedPhotos == 1)
        let filtered = StudyProgress(book, only: physics.id, now: now, calendar: calendar)
        precondition(filtered.current.seconds == 15 && filtered.current.replies == 0 && filtered.streak == 0)
        let tomorrow = StudyProgress(book, span: .today, now: ago(-1), calendar: calendar)
        precondition(tomorrow.current.seconds == 0 && tomorrow.streak == 3 && tomorrow.previous?.seconds == 240)
        let all = StudyProgress(book, span: .all, now: now, calendar: calendar)
        precondition(all.previous == nil && all.chart.count == 28 && all.current.seconds == 825)
        print("Swift daily journal, DST, undated history, replies, course filter, comparisons, recall and timer isolation verified")
    }
}
