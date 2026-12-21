import Foundation

@main struct AdaptiveSmoke {
    static func main() throws {
        let start = ISO8601DateFormatter().date(from:"2026-12-16T00:00:00+09:00")!
        let first = UnitCheck(unit:"M1",result:"independent",evidence:"compared two representations")
        var book = Notebook()
        book.lessons[0].loadUEC(0,now:start)
        let choose = CoachDirective(unit:"P1",reason:"gaps",minutes:10,task:"Explain your model")
        precondition((try? book.chooseUEC(choose,now:start)) == nil)
        let old = try JSONDecoder().decode(UECProgress.self,from:Data(#"{"index":14,"checked":[0,14],"seen":[]}"#.utf8))
        precondition(old.coverage.isEmpty && old.directive == nil && old.subjectFocus == nil)
        for invalid in ["Nope","M"] {
            let sample = #"{"index":14,"checked":[0,14],"seen":[],"subjectFocus":"\#(invalid)","directive":{"unit":"P1","reason":"test","minutes":8,"task":"explain"}}"#
            precondition((try? JSONDecoder().decode(UECProgress.self,from:Data(sample.utf8))) == nil)
        }
        let initial = UECPace(book,now:start)
        precondition(initial.days == 71 && initial.capacity == 5964 && initial.reservedMinutes == 480)
        book.accept(Reply(message:"Good",unitChecks:[first]),action:.answer,targets:[],now:start)
        let diagnostic = book.lessons[0].course!.uec!
        precondition(diagnostic.checked == [0] && diagnostic.coverage["M1"]?.passes == 1)
        let invalid = CoachDirective(unit:"A999",reason:"error",minutes:5,task:"Not a topic")
        precondition((try? book.chooseUEC(invalid,now:start)) == nil)
        try book.chooseUEC(choose,now:start,subjectFocus:"auto")
        var l = book.lessons[0]
        precondition(l.phase == .teach && l.page == 1 && l.entries.last?.text == choose.task)
        precondition(l.course?.uec?.directive == choose && l.course?.uec?.coverage["P1"] == nil)
        l.course?.quiet = true
        book.lessons[0] = l
        precondition((try? book.chooseUEC(choose,now:start)) == nil)
        book.lessons[0].course?.quiet = false
        let later = start.addingTimeInterval(86400)
        let text = book.uecContext(choosing:true,now:later)
        precondition(text.contains("P1") && text.contains("M1") && text.contains("2026-12-17"))
        let joined = UnitCheck(unit:"P1",result:"independent",evidence:"no hints")
        book.accept(Reply(message:"good",unitChecks:[first,joined]),action:.answer,targets:[],now:later)
        var u = book.lessons[0].course!.uec!
        precondition(u.checked == [0] && u.coverage["M1"]?.passes == 2 && u.coverage["P1"]?.passes == 1)
        u.record([joined],assisted:false,now:later.addingTimeInterval(600))
        precondition(u.coverage["P1"]?.passes == 1)
        u.record([joined],assisted:true,now:later.addingTimeInterval(1200))
        precondition(u.coverage["P1"]?.result == "assisted" && u.coverage["P1"]?.passes == 0)
        let missed = UnitCheck(unit:"P1",result:"miss",evidence:"misread units")
        u.record([missed,joined],assisted:false,now:later.addingTimeInterval(1800))
        u.record([joined],assisted:false,now:start)
        precondition(u.coverage["P1"]?.result == "miss")
        book.lessons[0].loadUEC(65,now:later)
        precondition(book.lessons[0].course?.uec?.directive == choose)
        let day = ISO8601DateFormatter().date(from:"2027-02-19T00:00:00+09:00")!
        precondition(!UECPace.sealed(65,now:day) && UECPace.sealed(66,now:day))
        book.lessons[0].loadUEC(65,now:day)
        precondition(book.lessons[0].course?.uec?.directive == nil)
        let last = UECPace(book,now:day)
        precondition(last.days == 6 && last.capacity == 882 && last.reserved == 65)
        try intensiveChecks()
        print("Swift Coach selections, delayed passes, 450 goal, UEC budget and mixed language boundaries verified")
    }

    static func intensiveChecks() throws {
        let start = ISO8601DateFormatter().date(from:"2026-12-21T09:00:00+09:00")!
        var book = Notebook()
        book.lessons[0].loadUEC(0,now:start)
        book.upgradeLearning()
        let lessonID = book.lessons[0].id
        let begin = UECPace(book,now:start)
        precondition(begin.days == 66 && begin.totalLeft == 9000 && begin.minutes == 300)
        precondition(begin.math == 180 && begin.physics == 100 && begin.informatics == 20)
        precondition(UECPace.guided.count == 74)
        let old = start.addingTimeInterval(-86_400)
        book.learning!.work = [
            StudyBlock(day:old,seconds:4000,review:false,lesson:lessonID),
            StudyBlock(day:start,seconds:3600,review:false,lesson:UUID()),
            StudyBlock(day:start,seconds:1200,review:false,lesson:lessonID)]
        var timer = StudyTimer()
        timer.update(.start,at:start)
        timer.update(.pause,at:start.addingTimeInterval(1800))
        book.lessons[0].course?.timer = timer
        let later = start.addingTimeInterval(3600)
        let during = UECPace(book,now:later)
        precondition(during.spent == 30 && during.logged == 30 && during.totalLeft == 8970)
        precondition(DailyPlan(book,now:later).minutes == 270)
        book.lessons[0].course?.uec?.todayBudget = UECTodayBudget(date:"2026-12-21",minutes:170)
        let short = UECPace(book,now:later)
        precondition(short.minutes == 140 && short.math == 84 && short.physics == 47 && short.informatics == 9)
        let tomorrow = later.addingTimeInterval(86_400)
        let active = UECPace(book,now:tomorrow)
        precondition(active.spent == 0 && active.logged == 30 && active.minutes == 300)
        book.lessons[0].course?.uec?.todayBudget = UECTodayBudget(date:"2026-12-22",minutes:0)
        precondition(UECPace(book,now:tomorrow).minutes == 0)
        precondition(UECPace(book,now:tomorrow.addingTimeInterval(4*86_400)).totalLeft == 8970)
        for index in [59,67] {
            let time = ISO8601DateFormatter().date(from:UECPlan.data.rows[index].date+"T09:00:00+09:00")!
            let forecast = UECPace(book,now:time)
            precondition(forecast.reserved == nil && !forecast.neglected.contains("Japanese"))
        }
        let existing = #"{"index":14,"checked":[0],"seen":[],"subjectFocus":"auto","directive":{"unit":"J1","task":"Old task","minutes":5,"reason":"Prior plan"}}"#
        var u = try JSONDecoder().decode(UECProgress.self,from:Data(existing.utf8))
        precondition(u.canAssess("J1") && !u.eligible("J1") && u.eligible("P1"))
        let legacy = CoachDirective(unit:"J1",reason:"request",minutes:10,task:"Test a new Japanese passage")
        book.lessons[0].course?.uec = u
        book.lessons[0].course?.quiet = false
        book.lessons[0].goal = "UEC 私費外国人留学生選抜 · 390/500 · Math 150, Physics 75, Informatics 85, Japanese 80"
        book.lessons[0].course?.settings.weekday = 60
        book.lessons[0].course?.settings.weekend = 60
        book.lessons[0].thoughts = "unsent"
        let count = book.lessons[0].entries.count
        book.upgradeLearning()
        let updated = book.lessons[0]
        precondition(updated.goal.contains("450/500") && updated.course!.settings.weekday == 300)
        precondition(updated.entries.count == count && updated.thoughts == "unsent")
        precondition(updated.course?.uec?.directive?.task == "Old task" && updated.course?.timer == timer)
        book.lessons[0].course?.settings.weekday = 60
        book.lessons[0].course?.settings.weekend = 60
        book.lessons[0].thoughts = ""
        book.upgradeLearning()
        precondition(book.lessons[0].course?.settings.weekday == 60)
        precondition((try? book.chooseUEC(legacy,now:later,subjectFocus:"auto")) == nil)
        precondition(!book.uecContext(choosing:true,now:later,subjectFocus:"auto").contains("J1 "))
        try book.chooseUEC(legacy,now:later,subjectFocus:"J")
        precondition(book.lessons[0].course?.uec?.directive == legacy)
        let paired = UECPlan.data.rows.first { $0.partner.hasPrefix("日本語 ·") }!
        precondition(u.partner(for:paired) == nil)
        u.subjectFocus = "J"
        precondition(u.partner(for:paired) == paired.partner)
        for (result,passes,hours) in [("miss",0,0.5),("assisted",0,4.0),("independent",1,24.0),
                                      ("independent",2,72.0),("independent",3,168.0),("independent",4,336.0)] {
            let record = UnitRecord(result:result,at:StudyTimer.milliseconds(start),passes:passes,evidence:"cold transfer")
            precondition(!record.recallDue(at:start.addingTimeInterval(hours*3600-1)))
            precondition(record.recallDue(at:start.addingTimeInterval(hours*3600)))
        }
    }
}
