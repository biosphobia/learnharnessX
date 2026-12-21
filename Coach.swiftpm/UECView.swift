import SwiftUI
struct UECView:View {
    @ObservedObject var s:Session
    let close:()->Void
    @State private var pick:Int?
    var canSwitch:Bool {
        !s.course.quiet && !s.voice.listening && s.lesson.thoughts.isEmpty && !s.lesson.hasPhotoDraft
    }
    var body:some View {
        let data = UECPlan.data
        Section("UEC · 25 Feb 2027 · 450 / 500 · 私費外国人留学生選抜") {
            if let r = s.course.uec?.oral {
                Text("口頭試問 · \(r.task.subject) · \(r.stage) \(r.step+1)/3").font(.headline)
                if let start = s.lesson.exercise?.start {
                    HStack { Text("Elapsed"); Spacer(); Text(start,style:.timer).monospacedDigit() }
                }
                if r.step == 0 && s.lesson.exercise?.review == true {
                    Text("Answer the new question marked 再挑戦. The original is there for context.")
                }
                CoachText(s.lesson.entries.last(where:{$0.coach})?.text ?? r.task.question)
                Text("Explain in Japanese. Dictate with the mic, stop it and check the text before tapping Check. You can also type. Coach waits until after both follow-ups to give feedback in English.").font(.subheadline)
                Button("Resume on Blackboard") { close() }.buttonStyle(StudyButton(primary:true))
                Button("End without grading") { s.leaveOral() }
            } else if let u = s.course.uec {
                budget(UECPace(s.book),progress:u)
                if u.diagnostic {
                    Text("Answer questions 1–7 without notes. Skip any older Japanese question. Use ? for gaps, then tap Check on the Blackboard.")
                    CoachText(u.challenge)
                    PromptTimerOffer(s:s)
                    Button("Return to Blackboard") { close() }
                } else {
                    adaptive(u)
                    DisclosureGroup("Reference problems and timed papers") {
                        references(u)
                    }
                    oralOptions(pick ?? u.reference)
                }
                DisclosureGroup("Daily routine and score targets") {
                    Text(data.budget)
                    Text("Math 180/200 · Physics 90 · Informatics 90 · Japanese 90. Japanese is self-study unless you choose it. Keep explaining your math and science reasoning in Japanese.")
                    Text("Keep 2026 前期 sealed for Feb 19 and 20. Rehearse with original problems and alternate conditions first.")
                }
            } else {
                let existing = s.book.lessons.firstIndex{$0.course?.uec != nil}
                Button(existing == nil ? "Start UEC assessment" : "Resume UEC") {
                    s.openLesson(existing)
                    if existing == nil { s.lesson.loadUEC(0) }
                    s.flush()
                    close()
                }.buttonStyle(StudyButton(primary:true))
                Text("Math first · 25-minute diagnostic. If you started on Android, import via Sync first.").font(.footnote)
            }
        }.listRowBackground(DeskTheme.panel).disabled(s.busy || s.course.exams.last.map{$0.percent == nil} == true)
    }
    @ViewBuilder func budget(_ pace:UECPace,progress:UECProgress) -> some View {
        let limit = Double(UECPace.baselineMinutes)
        ProgressView(value:min(Double(pace.logged),limit),total:limit) {
            Text("\(UECPace.duration(pace.logged)) logged · \(UECPace.duration(pace.totalLeft)) left of 150h")
        }.tint(DeskTheme.accent)
        if pace.days > 0 {
            Stepper("Today · \(pace.allowance) min total",value:Binding(get:{ min(720,pace.allowance) },set:{ value in
                s.course.uec?.todayBudget = UECTodayBudget(date:UECPace.dateString(Date()),minutes:value)
            }),in:0...720,step:5)
            Menu("Change today’s time") {
                ForEach([0,30,60,90,120,180,240,300],id:\.self) { m in
                    Button(m == 0 ? "Rest day" : UECPace.duration(m)) {
                        s.course.uec?.todayBudget = UECTodayBudget(date:UECPace.dateString(Date()),minutes:m)
                    }
                }
                if progress.todayBudget?.date == pace.today {
                    Button("Use usual schedule") { s.course.uec?.todayBudget = nil }
                }
            }
            if pace.today == "2027-02-24" {
                Text("Light recall only today. Protect your rest.").font(.footnote)
            } else if pace.minutes > 0 {
                Text("\(pace.minutes) min left today · Math \(pace.math) · Physics \(pace.physics) · Informatics \(pace.informatics)")
                    .font(.subheadline).monospacedDigit()
            } else {
                Text("No time planned for the rest of today. Your next lesson will wait.").font(.footnote)
            }
            if pace.feasibleMinutes < pace.totalLeft {
                Text("Your current schedule fits about \(UECPace.duration(pace.feasibleMinutes)) before the exam. Prioritize missed reasoning and timed practice.").font(.footnote).foregroundStyle(.orange)
            }
        }
        DisclosureGroup("How time is counted") {
            Text("\(pace.studyDays) study days logged. Spread 30 five-hour days across shorter sessions as needed. Empty days spend no hours. Today’s limit includes work already logged and resets at midnight in Japan. The subject split is a guide. Coach stays on your selected subject.").font(.footnote)
            Text("From Dec 21 each Tokyo day counts the larger of this course’s checked work and timer time. Checked work can include pauses. Timers count on their start day. Pause the stopwatch during breaks.").font(.footnote)
        }
    }
    @ViewBuilder func adaptive(_ u:UECProgress) -> some View {
        let pace = UECPace(s.book)
        if let reserved = pace.reserved {
            Text("Rehearsal today · "+UECPlan.data.rows[reserved].title).font(.headline)
            if u.index != reserved || u.directive != nil {
                Button("Open timed reference") { load(reserved) }.disabled(!canSwitch)
            }
        }
        if let d = u.directive {
            HStack {
                Label("Coach’s lesson",systemImage:"book.fill")
                Spacer()
                Label("\(d.minutes) min",systemImage:"clock").monospacedDigit()
            }.font(.headline).foregroundStyle(DeskTheme.accent)
            CoachText(d.task)
            CoachText(d.reason).foregroundStyle(.secondary)
            if s.lesson.entries.last?.text.contains(d.task) == true { PromptTimerOffer(s:s) }
        } else if u.index > 0 {
            Text("Reference · "+u.row.title).font(.headline)
            CoachText(u.challenge)
        }
        Button("Return to Blackboard") { close() }.buttonStyle(StudyButton(primary:true))
        Text("Use Check for feedback and your next step. Use Ask to explore an idea. Change the subject from the Coach panel.").font(.footnote)
        let total = UECPace.guided.count
        ProgressView(value:Double(pace.firstPass),total:Double(total)) {
            Text("\(pace.firstPass)/\(total) independent · \(pace.repeated) repeated after a delay")
        }
        Text(pace.forecast).font(.subheadline.bold()).foregroundStyle(pace.remaining > pace.capacity ? Color.orange : Color.primary)
        if pace.days > 0 && !pace.neglected.isEmpty {
            Text("No recent syllabus check · "+pace.neglected.joined(separator:", ")).font(.footnote).foregroundStyle(.orange)
        }
        DisclosureGroup("Syllabus · \(pace.days) days left") {
            Text("About \(pace.remaining) focused minutes to reach a first independent pass in each area. Estimated capacity is \(pace.capacity) minutes after reserving time for papers, review and oral practice. Estimates include pauses. A first pass still needs a delayed test.").font(.footnote)
            ForEach(UECPace.subjects.indices,id:\.self) { i in
                DisclosureGroup(pace.subjectSummary[i]) {
                    ForEach(UECPlan.data.syllabus.filter{$0.id.hasPrefix(UECPace.subjects[i].0)},id:\.id) { topic in
                        let record = u.coverage[topic.id]
                        VStack(alignment:.leading,spacing:4) {
                            Text(topic.title)
                            Text(record?.label ?? "No evidence yet").font(.subheadline.bold())
                            if let note = record?.evidence { Text(note).font(.caption).foregroundStyle(.secondary) }
                        }
                    }
                }
            }
        }
    }
    @ViewBuilder func references(_ u:UECProgress) -> some View {
        let data = UECPlan.data
        let selected = pick ?? u.reference
        let row = data.rows[selected]
        Text("Choose a reference for written or oral practice. These dates do not determine your next lesson. A check mark records a written attempt.").font(.footnote)
        Picker("Reference",selection:Binding(get:{selected},set:{pick = $0})) {
            ForEach(data.rows.indices,id:\.self) { i in
                Text((u.checked.contains(i) ? "✓ " : "")+data.rows[i].date+" · "+data.rows[i].title).tag(i)
            }
        }
        if UECPace.sealed(selected) {
            Text("Sealed until \(row.date) in Japan.")
        } else {
            CoachText(row.question)
            if let partner = u.partner(for:row) { CoachText(partner).foregroundStyle(.secondary) }
            if selected != u.index || u.directive != nil {
                Button("Study this reference") { load(selected) }.disabled(!canSwitch)
            } else if u.checked.contains(selected) {
                if u.seen.contains(selected) { CoachText(row.solution).foregroundStyle(.mint) }
                else { Button("Show solution notes") {
                    var next = u
                    next.seen.append(selected)
                    s.course.uec = next
                    s.lesson.assisted = true
                    s.flush()
                } }
            }
        }
    }
    @ViewBuilder func oralOptions(_ index:Int) -> some View {
        let round = OralRound(index:index)
        let due = s.book.dueOral()
        let reviewed = s.book.learning?.skills[round.key]?.history.isEmpty == false
        let budget = UECPace(s.book).minutes
        let minutes = budget >= 120 ? 20 : (budget >= 90 ? 15 : 8)
        Text("口頭試問 · \(minutes) min").font(.headline)
        Text("Show your approach in Japanese, justify it and handle one changed condition. Get feedback in English.").font(.subheadline)
        if s.course.quiet || s.voice.listening || !s.lesson.thoughts.isEmpty || s.lesson.hasPhotoDraft || s.plugins.building {
            Text("Finish independent work, stop the mic and clear any unsent answer or active plugin build before starting.").font(.footnote)
        } else {
            if let review = due.first {
                Button("Review due · "+review.name+" (\(due.count) due)") { begin(review.index) }.buttonStyle(StudyButton(primary:true))
            }
            if due.first?.index != index {
                Button((reviewed ? "Retry · " : "Start · ")+round.name) { begin(index) }
            }
            if reviewed || !due.isEmpty {
                Text("For a retry, use the original as context and solve the new 再挑戦 prompt from first principles.").font(.footnote)
            }
        }
    }
    func begin(_ index:Int) {
        s.startOral(index)
        if s.course.uec?.oral != nil { close() }
    }
    func load(_ index:Int) {
        guard canSwitch, !UECPace.sealed(index) else { return }
        s.page(s.lesson.pages.count)
        s.lesson.loadUEC(index)
        s.flush()
        close()
    }
}
