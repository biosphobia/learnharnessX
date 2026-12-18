import Foundation

var lesson = Lesson(goal:"Why does centripetal acceleration depend on speed squared?")
var r = Reply(message:"What changes if the speed doubles?",ready:true,plan:["Velocity","Acceleration"],focus:"Velocity",claim:"Speed is a scalar",because:"It has no direction",evidence:"Distinguished speed and velocity",recalled:true)
for a in [Action.observe,.voice,.ask,.hint] {
    lesson.apply(r,action:a)
    precondition(lesson.ideas.isEmpty && lesson.phase == .probe)
}
lesson.apply(r,action:.answer)
precondition(lesson.phase == .teach && lesson.ideas.count == 1)
lesson.phase = .practice
lesson.apply(r,action:.answer)
precondition(lesson.ideas.count == 1 && lesson.ideas.first!.interval == 3)
r.message = "SILENT"
let count = lesson.entries.count
lesson.apply(r,action:.observe)
precondition(lesson.entries.count == count)
var b = Notebook()
b.lessons = [lesson]
let d = try JSONEncoder().encode(b)
let copy = try JSONDecoder().decode(Notebook.self,from:d)
precondition(copy.valid && copy.lessons[0].ideas[0].claim == "Speed is a scalar")
b.lessons[0].page = 99
precondition(!b.valid)
var stream = MessageStream()
var read = ""
for ch in #"""
{"message":"Check 3.14 first. Why \"this\" sign?","focus":"π"}
"""# { read += stream.feed(String(ch)) ?? "" }
let result = try stream.finish()
precondition(read == "Check 3.14 first." && result.message == stream.visible)
// A complete-looking partial answer must never be committed on a failed event.
guard case .delta("数学") = try CoachResponse.event(#"data: {"type":"response.output_text.delta","delta":"数学"}"#),
      case .completed = try CoachResponse.event(#"data: {"type":"response.completed","response":{"status":"completed","error":null}}"#)
else { fatalError("Missing response") }
for (event, expected) in [
    (#"{"type":"response.failed","response":{"error":{"code":"invalid_image","message":"PRIVATE"}}}"#, "image"),
    (#"{"type":"error","code":"subscription_sharing_workplace_individual_usage_limit_exceeded","message":"PRIVATE"}"#, "usage limit"),
    (#"{"type":"response.completed","response":{"status":"completed","error":{"code":"server_error"}}}"#, "temporarily"),
    (#"{"type":"response.completed","response":{"status":"failed"}}"#, "incomplete"),
    (#"{"type":"response.incomplete"}"#, "incomplete"),
    (#"{"type":"response.completed"}"#, "incomplete"),
    ("PRIVATE", "incomplete")
] {
    do { _ = try CoachResponse.event("data: " + event); fatalError("Failed response accepted") }
    catch let error as Failure {
        precondition(error.localizedDescription.contains(expected) && !error.localizedDescription.contains("PRIVATE"))
    }
}
for (status, code, expected) in [
    (400,"invalid_image_format","image"), (401,"","Reconnect"), (403,"","permissions"),
    (404,"","model list"), (413,"","too large"), (429,"rate_limit_exceeded","limiting"),
    (429,"insufficient_quota","usage limit"), (503,"","temporarily"), (400,"PRIVATE","attachments")
] {
    let data = try JSONSerialization.data(withJSONObject:["error":["code":code,"message":"PRIVATE"]])
    let text = CoachResponse.http(status,body:data).localizedDescription
    precondition(text.contains(expected) && text.contains("HTTP \(status)") && !text.contains("PRIVATE"))
}
precondition(CoachResponse.network(URLError(.timedOut)).localizedDescription.contains("timed out"))
print("PASS: redacted ChatGPT failures, usage vs rate limits and terminal stream checks")
var p = Preferences()
p.overrides["Practice"] = "Special practice instruction"
precondition(Doctrine.prompt(p,lesson,.next).contains("Special practice instruction"))
print("PASS: passive feedback, probe, practice, memory, silent observations, persistence, invalid page, streaming and prompt override")

let fixture = try Data(contentsOf:URL(fileURLWithPath:"Verification/android-example.md"))
func parse(_ d:Data) throws -> AndroidSession { try AndroidSession(data:d,fallback:"example") }
let fromPhone = try parse(fixture)
precondition(fromPhone.entries.count == 5 && fromPhone.title == "Velocity and slope")
precondition(fromPhone.entries[0].coach == false && fromPhone.entries[1].coach)
precondition(fromPhone.entries[2].text.contains("I mixed up time"))
var shelf = Notebook()
shelf.prefs.personality = "PRIVATE-PREF"
shelf.prefs.voice = "PRIVATE-VOICE"
let initial = shelf.mergeAndroid([fromPhone])
precondition(initial.added == 1 && shelf.lessons.count == 2)
shelf.active = 1
shelf.lessons[1].pages[0].ink = Data([5,6,7])
shelf.lessons[1].pages[0].typed = "PRIVATE-TYPED"
shelf.lessons[1].entries.append(Entry(coach:false,text:"PRIVATE-SPOKEN"))
shelf.lessons[1].ideas = lesson.ideas
shelf.lessons[1].plan = ["Continue"]
shelf.lessons[1].phase = .teach
let newText = fixture + Data("\n\n### Learner\n\nWhat about a tangent?".utf8)
let continued = try parse(newText)
let updated = shelf.mergeAndroid([continued,fromPhone,continued])
precondition(updated.extended == 1 && updated.skipped == 2)
precondition(shelf.lessons[1].entries.count == 7 && shelf.lessons[1].androidEvidence.contains("answered incorrectly"))
precondition(shelf.lessons[1].plan == ["Continue"] && shelf.lessons[1].phase == .teach)
precondition(shelf.lessons[1].pages[0].ink == Data([5,6,7]) && shelf.prefs.voice == "PRIVATE-VOICE")
let other = try parse(Data("# Velocity and slope\n\n### Learner\n\nAnother session\n\n### Problem\n\n10 m?".utf8))
let split = shelf.mergeAndroid([other])
precondition(split.branches == 1 && shelf.lessons[2].phase == .practice && shelf.active == 1)
let basic = try AndroidNotes.export(shelf.lessons,history:false,typed:false)
let text = String(decoding:basic,as:UTF8.self)
precondition(text.contains("Speed is a scalar") && !text.contains("PRIVATE") && !text.contains("What about a tangent?"))
let full = try AndroidNotes.export(shelf.lessons,history:true,typed:true)
let fullText = String(decoding:full,as:UTF8.self)
precondition(fullText.contains("PRIVATE-TYPED") && fullText.contains("PRIVATE-SPOKEN") && !fullText.contains("PRIVATE-PREF") && !fullText.contains("PRIVATE-VOICE"))
for malformed in [Data(),Data([0,1]),Data("Not an export".utf8),full] {
    precondition((try? parse(malformed)) == nil)
}
let saved = try JSONEncoder().encode(shelf)
let restored = try JSONDecoder().decode(Notebook.self,from:saved)
precondition(restored.lessons[1].androidEntries.count == 6)
let oldBook = try Data(contentsOf:URL(fileURLWithPath:"Verification/v01-example.json"))
let legacy = try JSONDecoder().decode(Notebook.self,from:oldBook)
precondition(legacy.valid && legacy.lessons[0].entries[0].text == "Existing work" && !legacy.lessons[0].isFromAndroid)
print("PASS: Android export, growth, duplicate, stale and conflicting files, iPad preservation, export privacy, invalid inputs, 0.1 migration")

let temporary = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
let log = SpeechArchive(root:temporary)
let topic = UUID(), otherTopic = UUID()
let spoken = ["I keep confusing torque with force","What happened?","velocity changes","new idea","almost done","current question"].map { SpokenLine(page:2,text:$0) }
try log.write(spoken,for:topic)
try log.write([SpokenLine(page:1,text:"Other lesson",partial:true)],for:otherTopic)
let reopened = SpeechArchive(root:temporary)
let loaded = try reopened.read(topic)
precondition(loaded == spoken)
let excerpts = SpeechArchive.context(loaded,query:"How does torque work?",current:"current question")
precondition(excerpts.contains("torque") && excerpts.contains("almost done") && !excerpts.contains("Other lesson") && !excerpts.contains("current question") && !excerpts.contains("What happened?"))
let silence = SpeechArchive.context([],query:"test",current:"")
precondition(silence.isEmpty)
try log.write([],for:topic)
let removed = try reopened.read(topic)
let untouched = try reopened.read(otherTopic)
precondition(removed.isEmpty && untouched.first?.partial == true)
try log.clearAll()
precondition(!FileManager.default.fileExists(atPath:temporary.path))
print("PASS: speech storage, reopening, selective recall, isolation and deletion")

let pluginFile = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString+".json")
let catalog = PluginCatalog(file:pluginFile)
let initialPlugins = try catalog.read()
precondition(initialPlugins.count == 1 && initialPlugins[0].matches("vector projection"))
precondition(PluginRules.direct("please explain a plugin") == nil)
precondition(PluginRules.direct(" /plugin  slope explorer ") == "slope explorer")
precondition(PluginRules.exact("3D VECTOR    explorer",initialPlugins) != nil)
var proposal = Reply(message:"Try a diagram.",pluginPrompt:"Explore tangent lines",pluginWhy:"Contrast tangent and secant slopes")
let lessonID = UUID()
precondition(PluginRules.offer(proposal,lesson:lessonID,menu:initialPlugins,all:initialPlugins,allowNew:false) == nil)
let accepted = PluginRules.offer(proposal,lesson:lessonID,menu:initialPlugins,all:initialPlugins,allowNew:true)
precondition(accepted?.reuse == false && accepted?.target == nil)
proposal.pluginIndex = 1
precondition(PluginRules.offer(proposal,lesson:lessonID,menu:initialPlugins,all:initialPlugins,allowNew:true)?.target == initialPlugins[0].id)
proposal.pluginIndex = 100
precondition(PluginRules.offer(proposal,lesson:lessonID,menu:initialPlugins,all:initialPlugins,allowNew:true) == nil)
let header = #"{"title":"Slope lab","summary":"Compare tangent lines"}"# + "\n"
let version = try PluginRules.parse(header+"root.textContent = 'Slope';",prompt:"Slope")
precondition((try? PluginRules.parse(header+"root.innerHTML='</script>'",prompt:"x")) == nil)
let modified = try PluginRules.updated(initialPlugins,target:initialPlugins[0].id,version:version)
try catalog.write(modified)
let reloaded = try catalog.read()
precondition(reloaded[0].previous == initialPlugins[0].current && reloaded[0].version == 2)
let page = PluginPage.html(version.code)
precondition(page.contains("sandbox=\"allow-scripts\"") && page.contains("connect-src 'none'") && !page.contains("allow-same-origin"))
try FileManager.default.removeItem(at:pluginFile)
print("PASS: commands, proposal rules, version retention, file persistence and sandbox wrapper")

let day = Calendar.current.startOfDay(for:Date()).addingTimeInterval(36000)
var training = Notebook()
training.upgradeLearning()
var course = Course()
course.settings.date = day.addingTimeInterval(21*86400)
var progress = Learning()
progress.map([TopicPlan(name:"Mechanics",needs:["Vectors"],weight:5,minutes:90),TopicPlan(name:"Vectors",needs:["Mechanics"],weight:3,minutes:10)],course:&course)
precondition(!progress.skills["vectors"]!.needs.contains("mechanics"))
training.lessons[0].course = course
training.learning = progress
let firstPlan = DailyPlan(training,now:day)
precondition(firstPlan.next.first?.name == "Vectors" && firstPlan.days == 21)
let mastery = Judgment(name:"Vectors",result:"independent",dimensions:["meaning","recognition","execution","retention"],evidence:"Projected horizontal component")
let pass = Reply(message:"Continue",checks:[mastery])
training.accept(pass,action:.answer,targets:[],now:day)
let immediate = training.learning!.skills["vectors"]!
precondition(!immediate.history.last!.axes.contains("retention"))
training.accept(pass,action:.answer,targets:[],now:day.addingTimeInterval(60))
precondition(training.learning!.skills["vectors"]!.interval == 1)
training.accept(pass,action:.answer,targets:[],now:day.addingTimeInterval(86400))
let spaced = training.learning!.skills["vectors"]!
precondition(spaced.interval == 2 && spaced.delayedPasses == 1)
training.accept(Reply(message:"Hint"),action:.hint,targets:[],now:day.addingTimeInterval(86500))
training.accept(pass,action:.answer,targets:[],now:day.addingTimeInterval(86600))
let helped = training.learning!.skills["vectors"]!
precondition(helped.history.last!.result == "assisted" && helped.interval < spaced.interval)
let failure = Judgment(name:"Vectors",result:"miss",dimensions:["execution"],evidence:"Wrong axis",error:"Mixed sine and cosine",repair:"Draw the triangle")
training.accept(Reply(message:"Check axes",checks:[failure]),action:.answer,targets:[],now:day.addingTimeInterval(87000))
precondition(training.learning!.skills["vectors"]!.due == day.addingTimeInterval(88800))
var crowded = Notebook()
var backlog = Learning()
let subjects = (0..<10).map{_ in UUID()}
for i in 0..<1000 {
    var c = Concept(name:"Topic \(i)",weight:i%5+1)
    c.record(mastery,lesson:subjects[i%10],now:day.addingTimeInterval(-3*86400),help:false,confidence:"Unrated",seconds:30,method:"transfer")
    backlog.skills[c.id] = c
}
crowded.learning = backlog
crowded.lessons[0].course = course
let heavy = DailyPlan(crowded,now:day)
precondition(heavy.due.count == 1000 && heavy.picks.count == 6 && heavy.reviewMinutes == 12)
precondition(Set(heavy.picks.compactMap{$0.history.last?.lesson}).count == 6)
backlog.work.append(StudyBlock(day:day,seconds:720,review:true,lesson:UUID()))
crowded.learning = backlog
let done = DailyPlan(crowded,now:day)
precondition(done.reviewMinutes == 0 && done.picks.isEmpty && done.minutes == 48 && done.due.count == 1000)
precondition(DailyPlan(crowded,now:day.addingTimeInterval(86400)).picks.count > 0)
let secret = "RESERVED CONTENT"
course.sources = [Resource(name:"Guide",kind:.guide,text:"Study calculus"),Resource(name:"Exam",kind:.reserved,text:secret),Resource(name:"Key",kind:.key,text:secret)]
precondition(course.syllabus.contains("calculus") && !course.syllabus.contains(secret))
var exam = MockExam(title:"Sample",minutes:5,questions:[ExamItem(question:"a",marks:2,rubric:"2"),ExamItem(question:"b",marks:4,rubric:"4")])
exam.started = day
exam.touched = day
exam.questions[0].answer.typed = "2"
exam.move(1,now:day.addingTimeInterval(90))
exam.submit(now:day.addingTimeInterval(700))
precondition(exam.questions[0].seconds == 90 && exam.questions[1].seconds == 210 && exam.left(day.addingTimeInterval(400)) == 0)
let invalid = ExamGrade(rows:[.init(number:1,score:9,feedback:"",category:"",checks:nil),.init(number:2,score:4,feedback:"",category:"",checks:nil)])
precondition((try? exam.grade(invalid)) == nil && exam.percent == nil)
let grades = ExamGrade(rows:[.init(number:1,score:2,feedback:"",category:"correct",checks:nil),.init(number:2,score:4,feedback:"",category:"correct",checks:nil)])
_ = try exam.grade(grades)
precondition(exam.percent == 33 && exam.questions[1].score == 0)
let poly = try Polynomial.parse("-(x-2)^2+3x/2")
precondition(poly.at(2) == 3 && poly.slope.at(2) == 1.5 && poly.integral.slope.at(2) == 3)
precondition((try? Polynomial.parse("x/0")) == nil)
precondition(Polynomial.check("(x-1)^2=x²-2x+1").contains("= 0."))
let learnedBytes = try JSONEncoder().encode(training)
let loadedBook = try JSONDecoder().decode(Notebook.self,from:learnedBytes)
precondition(loadedBook.learning?.skills["vectors"]?.history.last?.mistake == "Mixed sine and cosine")
print("PASS: DAG guard, delayed recall, hints, lapses, 1000-skill queue, daily rollover, held-out files, timed scoring, math, persistence")

// Follow-ups belong to the same reply and page. Grade the old work before
// opening the next exercise, even when the question has changed.
do {
    var course = Notebook()
    let now = Date(timeIntervalSince1970:1_797_285_000)
    course.lessons[0].loadUEC(0,now:now)
    let sheet = course.lessons[0].pages[0].id
    let physics = CoachDirective(unit:"P1",reason:"kinematics",minutes:8,task:"Predict the motion.")
    precondition((try? course.chooseUEC(physics,subjectFocus:"P")) == nil)
    course.lessons[0].confidence = "4"
    var speech = MessageStream()
    let first = speech.feed(#"{"message":"Check the sign. Use the graph.","unitChecks":[{"unit":"P1","result":"miss","evidence":"Diagnostic"}],"checks":[{"name":"Signs","result":"miss","evidence":"Slip","dimensions":["execution"]}],"directive":{"unit":"M1","task":"How does x change?","minutes":8,"reason":"Signs"}}"#)
    let response = try speech.finish()
    course.accept(response,action:.answer,targets:[],now:now.addingTimeInterval(25),requestedAt:now.addingTimeInterval(20))
    let lesson = course.lessons[0]
    let u = lesson.course!.uec!
    precondition(u.selectedSubject == "M" && !u.diagnostic && u.directive?.unit == "M1")
    precondition(u.coverage["P1"]?.result == "miss" && u.coverage["M1"] == nil)
    precondition(lesson.entries.count == 2 && lesson.page == 0 && lesson.pages[0].id == sheet)
    precondition(lesson.entries.last?.text == "Check the sign. Use the graph.\n\nHow does x change?")
    precondition((first ?? "") + speech.remainingSpeech(lesson.entries.last!.text) == lesson.entries.last!.text)
    precondition(course.learning?.work.last?.seconds == 20 && course.learning?.skills["signs"]?.history.last?.confidence == "4")
    precondition(lesson.exercise?.start == now.addingTimeInterval(25))
    precondition(!u.instructions(.answer).contains("Omit directive"))
    precondition(u.instructions(.voice).contains("Math"))
    precondition(!u.switchInstructions("P").contains("Rotate at-risk"))
    precondition(!course.uecContext(choosing:true,subjectFocus:"P").contains("How does x change?"))
    func decode(_ json:String) throws -> Reply {
        try JSONDecoder().decode(Reply.self,from:Data(json.utf8))
    }
    let unrelated = try decode(#"{"message":"A physics analogy.","redirect":true,"directive":{"unit":"P1","task":"Change subject","minutes":8,"reason":"Drift"}}"#)
    let related = try decode(#"{"message":"Use a smaller example.","directive":{"unit":"M2","task":"Another question","minutes":8,"reason":"Related"}}"#)
    for reply in [unrelated,related] {
        course.accept(reply,action:.ask,targets:[],now:now)
        precondition(course.lessons[0].course?.uec?.directive == u.directive)
        precondition(course.lessons[0].exercise?.start == lesson.exercise?.start)
        precondition(course.lessons[0].entries.last?.text == reply.message)
    }
    precondition(course.learning?.work.count == 1 && course.lessons[0].assisted == true)
    let redirected = try decode(#"{"message":"As requested.","redirect":true,"directive":{"unit":"M2","task":"Factor x²−1.","minutes":8,"reason":"Algebra"}}"#)
    course.accept(redirected,action:.ask,targets:[],now:now)
    precondition(course.lessons[0].course?.uec?.directive?.unit == "M2" && course.lessons[0].assisted == false)
    precondition(course.learning?.work.count == 1)
    let broken = try decode(#"{"message":"Useful feedback.","directive":{"task":3}}"#)
    course.accept(broken,action:.answer,targets:[],now:now)
    precondition(course.lessons[0].entries.last?.text == "Useful feedback." && course.lessons[0].course?.uec?.directive?.unit == "M2")
    let timed = try decode(#"{"message":"Try this once.","timerMinutes":3,"directive":{"unit":"M1","task":"Try this once.","minutes":5,"reason":"Recall"}}"#)
    course.accept(timed,action:.answer,targets:[],now:now)
    precondition(course.lessons[0].timerOffer?.timerMinutes == 3 && course.lessons[0].entries.last?.text == timed.message)
    course.lessons[0].thoughts = "unsent"
    precondition((try? course.chooseUEC(physics,subjectFocus:"P")) == nil && course.lessons[0].thoughts == "unsent")
    course.lessons[0].thoughts = ""
    precondition((try? course.chooseUEC(physics,subjectFocus:"M")) == nil)
    try course.chooseUEC(physics,now:now,subjectFocus:"P")
    precondition(course.lessons[0].course?.uec?.selectedSubject == "P" && course.lessons[0].pages.count == 2)
    precondition(!course.lessons[0].coachHistory.contains("How does x change?"))
    var legacy = course.lessons[0]
    legacy.course?.uec?.subjectFocus = nil
    for i in legacy.entries.indices { legacy.entries[i].activity = nil }
    precondition(legacy.course?.uec?.selectedSubject == "P" && !legacy.coachHistory.contains("How does x change?"))
    precondition(legacy.coachHistory.contains(physics.task))
    for n in 1...5 { precondition(StudyConfidence.score(String(n)) == n) }
    precondition(StudyConfidence.calibration("2",success:false) == true && StudyConfidence.calibration("4",success:false) == false)
    precondition(StudyConfidence.calibration("3",success:true) == nil && StudyConfidence.score("Unrated") == nil)
    precondition(StudyConfidence.score("Low") == 1 && StudyConfidence.score("Confident") == 5)
    print("PASS: subject focus, in-place follow-up, question steering, timer, confidence and voice continuity")
}
