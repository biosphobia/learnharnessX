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
        precondition(initial.days == 71 && initial.capacity == 2688)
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
        precondition(last.days == 6 && last.capacity == 84 && last.reserved == 65)
        print("Swift Coach selections, evidence, delayed passes, Japanese deadline and reserved time verified")
    }
}
