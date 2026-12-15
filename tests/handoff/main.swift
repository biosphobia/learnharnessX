import Foundation
let folder = URL(fileURLWithPath:CommandLine.arguments[1])
let original = folder.appendingPathComponent("out.json")
let returned = folder.appendingPathComponent("back.json")
if CommandLine.arguments[2] == "send" {
    var b = Notebook()
    var l = Lesson()
    l.goal = "Momentum"
    l.phase = .practice
    l.confidence = "Confident"
    l.pages[0].ink = Data([0,1,255])
    l.entries = [Entry(coach:true,text:"Resolve the forces")]
    l.ideas = [Idea(claim:"Impulse",because:"Force over time",evidence:"Integrated force")]
    l.exercise = Exercise(targets:["impulse"],start:Date(timeIntervalSince1970:1797285000),review:true,method:"transfer")
    l.assisted = true
    b.lessons.append(l)
    b.active = 1
    b.upgradeLearning()
    let start = Date(timeIntervalSince1970:1797285123.25)
    var exam = MockExam(title:"Physics",minutes:30,questions:[ExamItem(question:"Q1",marks:2,rubric:"R"),ExamItem(question:"Q2",marks:3,rubric:"R")])
    exam.started = start
    exam.touched = start
    exam.move(1,now:start.addingTimeInterval(45))
    exam.questions[0].answer.ink = Data([42])
    exam.questions[0].preview = "AQID"
    exam.questions[1].answer.typed = "partial"
    b.lessons[1].course?.exams = [exam]
    b.lessons[1].course?.settings.date = StudyTransfer.calendarDate.date(from:"2027-02-14")
    b.lessons[1].course?.sources = [Resource(name:"Exam",kind:.reserved,text:"secret",images:[Data([2]),Data([3])])]
    b.learning?.work = [StudyBlock(day:start,seconds:421,review:true,lesson:l.id)]
    try JSONEncoder().encode(StudyTransfer(b)).write(to:original)
} else {
    let before = try JSONDecoder().decode(StudyTransfer.self,from:Data(contentsOf:original)).book
    let packet = try JSONDecoder().decode(StudyTransfer.self,from:Data(contentsOf:returned))
    let b = try packet.checked(against:before)
    let l = b.lessons[b.active]
    let c = l.course!
    precondition(l.id == before.lessons[1].id && l.pages[0].ink == Data([0,1,255]))
    precondition(l.phase == .practice && l.exercise!.review && l.assisted == true)
    precondition(l.ideas.first?.claim == "Impulse" && c.sources.first?.images.count == 2)
    precondition(StudyTransfer.calendarDate.string(from:c.settings.date!) == "2027-02-14")
    precondition(b.learning!.work.first!.seconds == 421 && b.learning!.work.last!.seconds == 92)
    precondition(abs(b.learning!.skills["impulse"]!.due!.timeIntervalSince(before.learning!.skills["impulse"]!.due!)) < 0.00001)
    let e = c.exams[0]
    precondition(e.questions[0].seconds == 45 && e.questions[0].answer.ink == Data([42]))
    precondition(e.questions[1].answer.typed == "done" && e.questions[1].photo == Data([1,2,3]))
    precondition(e.left(Date(timeIntervalSince1970:1797285223.25)) == 1700)
    precondition(e.index == 0 && e.questions[1].seconds == 55)
    var branch = before
    branch.advanceRevision()
    precondition((try? packet.checked(against:branch)) == nil)
    var revised = b
    revised.advanceRevision()
    try JSONEncoder().encode(StudyTransfer(revised)).write(to:folder.appendingPathComponent("again.json"))
    print("Swift returned work, deadline, ink, timer and ancestry verified")
}
