import Foundation
let folder = URL(fileURLWithPath:CommandLine.arguments[1])
let original = folder.appendingPathComponent("out.json")
let returned = folder.appendingPathComponent("back.json")
if CommandLine.arguments[2] == "send" {
    let sample = Lesson()
    precondition(CoachEffort.choose(.observe,lesson:sample,text:"proof") == .medium)
    precondition(CoachEffort.choose(.voice,lesson:sample,text:"") == .medium)
    precondition(CoachEffort.choose(.ask,lesson:sample,text:"証明して") == .xhigh)
    precondition(CoachEffort.choose(.answer,lesson:sample,text:"3/4") == .high)
    for e in [CoachEffort.medium,.high,.xhigh] {
        let body = e.payload(["model":"gpt-6.3-astra"],supported:nil)
        precondition((body["reasoning"] as? [String:String])?["effort"] == e.rawValue)
    }
    precondition(CoachEffort.xhigh.resolved(model:"astra",supported:["medium","high"]) == .high)
    precondition(CoachEffort.high.payload(["model":"other"],supported:nil)["reasoning"] == nil)
    var placement = Lesson()
    placement.loadUEC(0)
    precondition(placement.course!.settings.target == 90 && placement.course!.quiet && UECPlan.data.rows.count == 71)
    precondition(placement.course!.settings.weekday == 300 && placement.course!.settings.weekend == 300)
    precondition(placement.course!.uec!.planVersion == 2 && placement.goal.contains("450/500"))
    let diagnostic = placement.entries.last!.text
    precondition(diagnostic.contains("7) ") && !diagnostic.contains("8) "))
    var old = placement
    old.goal = "UEC 前期 · 380+/500 · Math, Physics, Informatics, English"
    old.course?.uec?.planVersion = nil
    old.course?.settings.target = 76
    old.course?.uec?.checked = [0,14,59]
    old.course?.uec?.index = 59
    old.upgradeUEC()
    old.upgradeUEC()
    precondition(old.course?.settings.target == 90 && old.goal.contains("Japanese 90"))
    precondition(old.course?.uec?.checked == [0,14] && old.entries.last!.text.contains("小論文"))
    placement.loadUEC(14)
    precondition(placement.course!.uec!.index == 0)
    placement.course!.uec!.checked = [0]
    placement.loadUEC(14)
    precondition(placement.course!.uec!.row.date == "2026-12-30")
    var oral = Notebook()
    oral.lessons = [placement]
    oral.upgradeLearning()
    let zero = Date(timeIntervalSince1970:1_797_285_000)
    oral.lessons[0].course?.quiet = true
    precondition(!oral.startOral(0))
    oral.lessons[0].course?.quiet = false
    oral.lessons[0].thoughts = "Draft"
    precondition(!oral.startOral(0))
    oral.lessons[0].thoughts = ""
    precondition(oral.startOral(0,now:zero))
    let first = OralRound(index:0)
    oral.lessons[0].loadUEC(1)
    precondition(oral.lessons[0].course?.uec?.index == 14)
    precondition(oral.lessons[0].course?.uec?.oral == first)
    precondition(oral.lessons[0].pages.count == 2 && oral.lessons[0].course!.quiet)
    let firstFollowUp = try oral.acceptOral(OralReply(message:""),answer:"図を描きました",photo:Data([3]))
    precondition(firstFollowUp == first.task.why)
    let r = oral.lessons[0].course!.uec!.oral!
    let context = try r.context(lesson:oral.lessons[0],answer:"説明")
    precondition(r.step == 1 && context.images == [Data([3])] && context.text.contains(first.task.why))
    precondition(oral.learning!.work.isEmpty)
    let oralLesson = oral.lessons[0]
    let secondFollowUp = try oral.acceptOral(OralReply(message:"変更した条件"),answer:"根拠",photo:nil)
    precondition(secondFollowUp == "変更した条件" && oral.learning!.work.isEmpty)
    let incomplete = OralReply(message:"Need more evidence",scores:[1,0,3,1,1])
    precondition((try? oral.acceptOral(incomplete,answer:"結論",photo:nil)) == nil)
    precondition(oral.lessons[0].course?.uec?.oral?.step == 2)
    try oral.acceptOral(OralReply(message:"Sound",scores:[2,2,2,2,0]),answer:"結論",photo:nil,now:zero.addingTimeInterval(480))
    precondition(oral.learning!.work.count == 1 && oral.learning!.work.first!.seconds == 480)
    precondition(oral.learning!.skills[first.key]?.history.last?.result == "independent")
    precondition(oral.lessons[0].course?.uec?.checked == [0] && oral.lessons[0].course?.uec?.oral == nil)
    precondition(oral.lessons[0].exercise == nil && !oral.lessons[0].course!.quiet)
    let later = zero.addingTimeInterval(2*86400)
    precondition(oral.dueOral(now:later).first == first && DailyPlan(oral,now:later).due.isEmpty)
    precondition(oral.startOral(0,now:later))
    precondition(oral.lessons[0].entries.last!.text.contains(first.task.retry))
    oral.leaveOral()
    precondition(oral.learning!.work.count == 1 && oral.lessons[0].course!.uec!.oral == nil)
    for scores in [[2,1,2,2,2],[0,2,2,2,2]] {
        precondition(oral.startOral(0,now:later))
        try oral.acceptOral(OralReply(message:"なぜですか"),answer:"理由",photo:nil)
        try oral.acceptOral(OralReply(message:"別の場合は"),answer:"説明",photo:nil)
        try oral.acceptOral(OralReply(message:"Review",scores:scores),answer:"答え",photo:nil,now:later)
        precondition(oral.learning?.skills[first.key]?.history.last?.result == (scores.first == 0 ? "miss":"assisted"))
    }
    for malformed in ["{\"index\":0,\"step\":3}","{\"index\":71,\"step\":0}"] {
        let json = "{\"index\":0,\"checked\":[0],\"seen\":[],\"oral\":" + malformed + "}"
        precondition((try? JSONDecoder().decode(UECProgress.self,from:Data(json.utf8))) == nil)
    }
    var b = Notebook()
    var l = Lesson()
    l.goal = "Momentum"
    l.phase = .practice
    l.confidence = "Confident"
    l.pages[0].ink = Data([0,1,255])
    l.entries = [Entry(coach:true,text:"Resolve the forces\n```visual\ndiagram Forces\narrow 5 3 5 6 | N\n```")]
    l.ideas = [Idea(claim:"Impulse",because:"Force over time",evidence:"Integrated force")]
    l.exercise = Exercise(targets:["impulse"],start:Date(timeIntervalSince1970:1797285000),review:true,method:"transfer")
    l.assisted = true
    b.lessons.append(l)
    b.lessons.append(oralLesson)
    var adaptive = placement
    adaptive.id = UUID()
    adaptive.pages = [SheetData(ink:Data([0,9,3]))]
    adaptive.thoughts = "unsent algebra"
    adaptive.draftPhotos = [TaggedPhoto(tag:"Earlier algebra",data:Data([255,216,254]))]
    adaptive.course!.uec!.subjectFocus = "M"
    adaptive.course!.uec!.directive = CoachDirective(unit:"M3",reason:"Test the domain",minutes:9,task:"どの値を除外しますか。")
    adaptive.entries.append(Entry(coach:true,text:"Earlier algebra prompt"))
    adaptive.course!.uec!.coverage["M3"] = UnitRecord(result:"independent",at:1797285123250,passes:1,evidence:"Stated the restriction")
    // A 0.18 notebook may still have the original target and an unfinished solution.
    adaptive.course!.uec!.planVersion = nil
    adaptive.goal = "UEC 私費外国人留学生選抜 · 390/500 · Math 150, Physics 75, Informatics 85, Japanese 80"
    adaptive.course!.settings.target = 78
    adaptive.course!.settings.weekday = 60
    adaptive.course!.settings.weekend = 60
    let messageCount = adaptive.entries.count
    adaptive.upgradeUEC()
    precondition(adaptive.goal == UECPlan.data.goal && adaptive.course!.settings.target == 90)
    precondition(adaptive.course!.settings.weekday == 300 && adaptive.course!.settings.weekend == 300)
    precondition(adaptive.entries.count == messageCount && adaptive.course!.uec!.checked == [0])
    precondition(adaptive.thoughts == "unsent algebra" && adaptive.hasPhotoDraft && adaptive.pages[0].ink == Data([0,9,3]))
    precondition(adaptive.course!.uec!.directive?.unit == "M3" && adaptive.course!.uec!.coverage["M3"]?.passes == 1)
    adaptive.course!.uec!.todayBudget = .init(date:"2026-12-21",minutes:140)
    // Changing the old default back deliberately must survive future upgrades.
    adaptive.course!.settings.weekday = 60
    adaptive.course!.settings.weekend = 60
    adaptive.upgradeUEC()
    precondition(adaptive.course!.settings.weekday == 60 && adaptive.course!.settings.weekend == 60)
    b.lessons.append(adaptive)
    b.lessons[0].goal = "Learn powers"
    let quiz = try JSONDecoder().decode(Reply.self,from:Data(#"{"message":"2³ = ?","choices":["6","8","9"]}"#.utf8))
    b.accept(quiz,action:.daily,targets:[])
    precondition(b.lessons[0].quickCheck?.lines == ["A) 6","B) 8","C) 9"])
    b.active = 1
    b.upgradeLearning()
    let start = Date(timeIntervalSince1970:1797285123.25)
    // Both clients used named ratings before the five-point scale.
    var concept = Concept(name:"Domain")
    let check = Judgment(name:"Domain",result:"independent",dimensions:["meaning"],evidence:"Excluded zero")
    for rating in ["Unrated","Low","Medium","High","Guessing","Unsure","Confident"] {
        concept.record(check,lesson:adaptive.id,now:start,help:false,confidence:rating,seconds:12,method:"Check")
    }
    b.learning?.skills[concept.id] = concept
    var exam = MockExam(title:"Physics",minutes:30,questions:[ExamItem(question:"Q1",marks:2,rubric:"R"),ExamItem(question:"Q2",marks:3,rubric:"R")])
    exam.started = start
    exam.touched = start
    exam.move(1,now:start.addingTimeInterval(45))
    exam.questions[0].answer.ink = Data([42])
    exam.questions[0].preview = "AQID"
    exam.questions[1].answer.typed = "partial"
    b.lessons[1].course?.exams = [exam]
    b.lessons[1].course?.uec = placement.course!.uec
    b.lessons[1].course?.uec?.subjectFocus = "auto"
    b.lessons[1].course?.settings.date = StudyTransfer.calendarDate.date(from:"2027-02-14")
    b.lessons[1].course?.sources = [Resource(name:"Exam",kind:.reserved,text:"secret",images:[Data([2]),Data([3])])]
    b.learning?.work = [StudyBlock(day:start,seconds:421,review:true,lesson:l.id)]
    var timer=StudyTimer()
    timer.update(.start,at:start,targetMinutes:8)
    timer.update(.mark("Q1 · 力"),at:start.addingTimeInterval(15))
    b.lessons[1].course?.timer=timer
    b.lessons[1].entries[0].atMs = StudyTimer.milliseconds(start)
    b.lessons[1].entries[0].origin = "coach"
    b.lessons[1].entries[0].studyTopics = ["Impulse"]
    b.lessons[1].entries[0].timerMinutes = 8
    b.lessons[1].entries[0].timerChoice = "started"
    b.lessons[1].entries[0].photos=[TaggedPhoto(tag:"Q1",data:Data([255,216,255]))]
    b.lessons[1].course?.exams[0].questions[0].photos=[TaggedPhoto(tag:"Q1 diagram",data:Data([255,216,254]))]
    var outgoing = StudyTransfer(b)
    var custom = Starter.vector
    custom.id = UUID()
    custom.current.code = "root.textContent = 'Force'"
    outgoing.plugins = [Starter.vector,custom]
    try JSONEncoder().encode(outgoing).write(to:original)
} else {
    let before = try JSONDecoder().decode(StudyTransfer.self,from:Data(contentsOf:original)).book
    let packet = try JSONDecoder().decode(StudyTransfer.self,from:Data(contentsOf:returned))
    let merged = try PluginRules.merged([Starter.vector],packet.plugins ?? [])
    precondition(merged.count == 2 && merged.last!.current.code.contains("Force"))
    let b = try packet.checked(against:before)
    let ratings = b.learning!.skills["domain"]!.history.map { $0.confidence }
    precondition(ratings == ["Unrated","Low","Medium","High","Guessing","Unsure","Confident","1","2","3","4","5"])
    precondition(b.lessons[1].confidence == "Confident")
    precondition(b.lessons[1].course?.uec?.subjectFocus == "auto" && b.lessons[1].course?.uec?.directive == nil)
    precondition(b.lessons[2].course?.uec?.oral == OralRound(index:0,step:1))
    precondition(b.lessons[2].entries.suffix(2).first?.photo == Data([3]))
    precondition(b.lessons[2].exercise?.method == "Oral 1")
    let adaptive = b.lessons[3]
    precondition(adaptive.phase == .teach)
    precondition(adaptive.course!.uec!.planVersion == 2 && adaptive.course!.settings.target == 90)
    precondition(adaptive.course!.settings.weekday == 60 && adaptive.course!.settings.weekend == 60)
    precondition(adaptive.course!.uec!.todayBudget?.date == "2026-12-21" && adaptive.course!.uec!.todayBudget?.minutes == 140)
    precondition(b.lessons[2].course!.uec!.todayBudget?.date == "2026-12-22" && b.lessons[2].course!.uec!.todayBudget?.minutes == 0)
    precondition(!adaptive.hasPhotoDraft && adaptive.savedPhotoDrafts?.first?.first?.tag == "Earlier algebra")
    precondition(adaptive.savedPhotoDrafts?.first?.first?.data == Data([255,216,254]))
    precondition(adaptive.timerOffer?.timerMinutes == 7)
    precondition(adaptive.entries.last?.atMs == 1797371523250 && adaptive.entries.last?.origin == "coach")
    precondition(adaptive.entries.last?.studyTopics?.first == adaptive.course?.uec?.directive?.topic?.title)
    precondition(b.lessons[1].course?.timer?.active?.targetMinutes == 8)
    precondition(adaptive.entries.last?.text.contains("plot 2*x") == true)
    precondition(adaptive.quickCheck?.body == adaptive.course!.uec!.directive?.task)
    precondition(adaptive.quickCheck?.lines == ["A) 1 m/s²","B) 2 m/s²","C) 4 m/s²"])
    precondition(b.lessons[0].quickCheck?.body == "2³ = ?")
    precondition(adaptive.course!.uec!.directive?.unit == "P2")
    precondition(adaptive.course!.uec!.subjectFocus == "P")
    precondition(adaptive.entries.contains { $0.text == "Earlier algebra prompt" })
    precondition(!adaptive.coachHistory.contains("Earlier algebra prompt") && adaptive.coachHistory.contains("plot 2*x"))
    precondition(adaptive.course!.uec!.coverage["M3"]?.passes == 2)
    precondition(adaptive.course!.uec!.coverage["M3"]?.at == 1797371523250)
    precondition(adaptive.pages[0].ink == Data([0,9,3]) && adaptive.pages[1].typed == "unsent algebra")
    precondition(adaptive.page == 2 && adaptive.pages[2].typed.isEmpty && adaptive.thoughts.isEmpty)
    let l = b.lessons[b.active]
    let c = l.course!
    precondition(c.uec?.checked == [0,14] && c.uec?.index == 14)
    precondition(l.id == before.lessons[1].id && l.pages[0].ink == Data([0,1,255]))
    precondition(l.phase == .practice && l.exercise!.review && l.assisted == true)
    precondition(l.ideas.first?.claim == "Impulse" && c.sources.first?.images.count == 2)
    precondition(StudyTransfer.calendarDate.string(from:c.settings.date!) == "2027-02-14")
    precondition(b.learning!.work.first!.seconds == 421 && b.learning!.work.last!.seconds == 92)
    precondition(abs(b.learning!.skills["impulse"]!.due!.timeIntervalSince(before.learning!.skills["impulse"]!.due!)) < 0.00001)
    precondition(c.timer?.active?.marks.count==2 && c.timer?.active?.elapsed==55000)
    precondition(c.timer?.active?.marks.last?.label=="Q2 · proof")
    precondition(l.entries[0].photos?.first?.tag=="Q1")
    precondition(c.exams[0].questions[1].photos?.last?.tag=="Q2 only")
    let e = c.exams[0]
    precondition(e.questions[0].seconds == 45 && e.questions[0].answer.ink == Data([42]))
    precondition(e.questions[1].answer.typed == "done" && e.questions[1].photo == Data([1,2,3]))
    precondition(e.left(Date(timeIntervalSince1970:1797285223.25)) == 1700)
    precondition(e.index == 0 && e.questions[1].seconds == 55)
    var branch = before
    branch.advanceRevision()
    precondition((try? packet.checked(against:branch)) == nil)
    var revised = b
    let resumed=Date(timeIntervalSince1970:1797285253.25)
    let offerID = adaptive.timerOffer!.id
    precondition(revised.lessons[3].respondToTimer(offerID,start:false,now:resumed))
    revised.lessons[1].course?.timer?.update(.resume,at:resumed)
    revised.lessons[1].course?.timer?.update(.finish,at:resumed.addingTimeInterval(5))
    // An eight-minute answer overlaps a twelve-minute timer. Both clients
    // should charge twelve minutes against the same Tokyo day's allowance.
    let session = ISO8601DateFormatter().date(from:"2026-12-21T00:05:00+09:00")!
    var watch = StudyTimer()
    watch.update(.start,at:session)
    watch.update(.finish,at:session.addingTimeInterval(720))
    revised.lessons[3].course!.timer = watch
    revised.learning!.work.append(StudyBlock(day:session,seconds:480,review:false,lesson:adaptive.id))
    var preview = revised
    preview.active = 3
    let forecast = UECPace(preview,now:session.addingTimeInterval(1500))
    precondition(forecast.minutes == 128 && forecast.totalLeft == 8988)
    revised.advanceRevision()
    try JSONEncoder().encode(StudyTransfer(revised)).write(to:folder.appendingPathComponent("again.json"))
    print("Swift verified the 450-point upgrade, daily budgets, work, deadline, ink, timer and ancestry")
}
