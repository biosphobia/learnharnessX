import Foundation

@main struct CoachOfferTests {
    static func main() throws {
        let start = ISO8601DateFormatter().date(from:"2026-12-17T00:00:00+09:00")!
        let stamp = StudyTimer.milliseconds(start)
        let decoder = JSONDecoder()
        func request(_ raw: String) throws -> Reply {
            try decoder.decode(Reply.self, from:Data("{\"message\":\"Solve without notes\",\"timerMinutes\":\(raw)}".utf8))
        }
        for raw in ["0", "-2", "181", "7.1", "true", "null", "\"5\"", "[]", "{}"] {
            let reply = try request(raw)
            precondition(reply.timerMinutes?.value == nil && reply.message == "Solve without notes")
        }
        let task = try request("5")
        for action in [Action.hint, .observe, .voice, .ask, .answer, .diagnose, .compare] {
            var lesson = Lesson()
            precondition(!Doctrine.prompt(Preferences(),lesson,action).contains("timerMinutes"))
            lesson.apply(task,action:action,now:start)
            precondition(lesson.timerOffer == nil && lesson.entries.last?.origin == "coach")
        }
        var lesson = Lesson()
        precondition(Doctrine.prompt(Preferences(),lesson,.daily).contains("timerMinutes"))
        lesson.apply(task,action:.daily,now:start)
        let offer = lesson.timerOffer!
        precondition(offer.atMs == stamp && offer.timerMinutes == 5 && lesson.course?.timer == nil)
        precondition(!lesson.respondToTimer(UUID(),start:true,now:start))
        precondition(lesson.respondToTimer(offer.id,start:false,now:start))
        precondition(!lesson.respondToTimer(offer.id,start:true,now:start))
        precondition(lesson.entries.last?.timerChoice == "dismissed" && lesson.course?.timer == nil)
        lesson.apply(task,action:.next,now:start)
        precondition(lesson.timerOffer == nil)
        lesson.apply(task,action:.review,now:start)
        let offered = lesson.timerOffer!
        precondition(lesson.respondToTimer(offered.id,start:true,now:start))
        precondition(lesson.entries.last?.timerChoice == "started")
        let overtime = start.addingTimeInterval(301)
        precondition(lesson.course?.timer?.active?.duration(overtime) == 301_000)
        precondition(lesson.course?.timer?.active?.targetMinutes == 5)
        precondition(lesson.course?.timer?.coachContext(now:overtime).contains("targetMinutes") == true)
        precondition(!lesson.respondToTimer(offered.id,start:true,now:start))
        lesson.apply(task,action:.next,now:overtime)
        precondition(lesson.course?.timer?.update(.pause,at:overtime) == true)
        lesson.apply(task,action:.next,now:overtime)
        precondition(lesson.entries.last?.timerMinutes == nil)
        precondition(lesson.course?.timer?.update(.finish,at:overtime) == true)
        precondition(lesson.timerOffer == nil)
        let restored = try decoder.decode(Lesson.self, from:JSONEncoder().encode(lesson))
        precondition(restored.course?.timer == lesson.course?.timer && restored.entries.first?.timerChoice == "dismissed")
        var manual = StudyTimer()
        precondition(!manual.update(.start,at:start,targetMinutes:181))
        precondition(manual.update(.start,at:start) && manual.active?.targetMinutes == nil)

        var book = Notebook()
        book.lessons[0].loadUEC(0,now:start)
        let first = book.lessons[0].timerOffer!
        precondition(first.timerMinutes == 25 && first.origin == "prompt" && first.atMs == stamp)
        var legacy = book.lessons[0]
        legacy.entries = [Entry(coach:true,text:first.text)]
        precondition(legacy.timerOffer?.timerMinutes == 25 && legacy.entries[0].timerMinutes == nil)
        precondition(legacy.respondToTimer(legacy.entries[0].id,start:true,now:start))
        precondition(legacy.entries[0].atMs == nil && legacy.entries[0].timerMinutes == 25)
        let check = UnitCheck(unit:"M1",result:"miss",evidence:"lost a negative")
        book.accept(Reply(message:"Check signs",unitChecks:[check]),action:.answer,targets:[],now:start)
        precondition(book.lessons[0].entries.last?.studyTopics == [UECPlan.data.syllabus[0].title])
        let raw = #"{"directive":{"unit":"M1","reason":"Recall","minutes":15,"task":"Test"},"timerMinutes":4}"#
        let recommendation = try decoder.decode(CoachChoice.self,from:Data(raw.utf8))
        try book.chooseUEC(recommendation.directive,now:start)
        precondition(book.lessons[0].timerOffer == nil)
        try book.chooseUEC(recommendation.directive,now:start,timerMinutes:16)
        precondition(book.lessons[0].timerOffer == nil) // Task budget is only 15 min.
        let later = start.addingTimeInterval(12)
        try book.chooseUEC(recommendation.directive,now:later,timerMinutes:recommendation.timerMinutes?.value,requestedAt:start)
        let newest = book.lessons[0].timerOffer!
        precondition(newest.timerMinutes == 4 && newest.origin == "coach" && newest.atMs == stamp + 12_000)
        precondition(book.lessons[0].entries.dropLast().last?.origin == "action")
        precondition(book.lessons[0].entries.dropLast().last?.atMs == stamp)
        let answerAt = later.addingTimeInterval(40)
        book.accept(Reply(message:"Check signs",unitChecks:[check]),action:.answer,targets:[],
                    now:answerAt.addingTimeInterval(7),requestedAt:answerAt)
        precondition(book.learning?.work.last?.seconds == 40)
        precondition(book.valid)
        book.lessons[0].entries[0].timerChoice = "invalid"
        precondition(!book.valid)
        print("Swift Coach timer offer, dismissal, overtime, diagnostic fallback and dated topic metadata passed")
    }
}
