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
        Section("UEC · 25 Feb 2027 · 390 / 500 · 私費外国人留学生選抜") {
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
                if u.diagnostic {
                    Text("Answer the eight questions without notes. Use ? for gaps. Submit with Check on the Blackboard.")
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
                    Text("Math 150/200 · Physics 75 · Informatics 85 · Japanese 80. Minimum 380, aim 390. Use your external PDFs. Keep 2026 前期 sealed until Feb 19. Japanese · 読解と小論文 · 16:20–17:35. Two original practice sets included.")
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
            if s.lesson.entries.last?.text == d.task { PromptTimerOffer(s:s) }
        } else if u.index > 0 {
            Text("Reference · "+u.row.title).font(.headline)
            CoachText(u.challenge)
        } else {
            Text("Coach will use your diagnostic and the whole syllabus to choose a starting point.")
        }
        Button("Return to Blackboard") { close() }
        Button("Coach, choose next") {
            close()
            s.send(.daily)
        }.buttonStyle(StudyButton(primary:true))
        .disabled(!canSwitch)
        if !canSwitch {
            Text("Finish independent work, stop the mic and submit any draft first.").font(.footnote)
        } else {
            Text("A new task opens on a fresh page. Your previous work stays in History and on the earlier pages.").font(.footnote)
        }
        let total = UECPlan.data.syllabus.count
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
            CoachText(row.partner).foregroundStyle(.secondary)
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
        let budget = s.course.settings.available(Date())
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
