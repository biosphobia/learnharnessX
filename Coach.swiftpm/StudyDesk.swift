import SwiftUI
import UniformTypeIdentifiers

struct StudyDesk:View {
    @ObservedObject var s:Session
    @Environment(\.dismiss) private var dismiss
    @State private var kind = Resource.Kind.guide
    @State private var picking = false
    @State private var reading = false
    @State private var issue = ""
    var body:some View {
        let plan = DailyPlan(s.book)
        NavigationStack {
            Form {
                UECView(s:s) { dismiss() }
                if s.course.uec?.oral == nil {
                    Section {
                        TextField("Learning goal or exam",text:$s.lesson.goal,axis:.vertical).font(.headline)
                        HStack {
                            metric("Today",plan.minutes)
                            metric("Review",plan.reviewMinutes)
                            metric("Advance",max(0,plan.minutes-plan.reviewMinutes))
                        }
                        if s.course.uec == nil { Text(plan.status).font(.subheadline.bold()) }
                        Text("\(plan.due.count) skills due · \(plan.picks.count) fit the estimated review time. Remaining skills stay in the queue.").font(.footnote)
                        if let days = plan.days { Text("\(max(0,days)) days left · target \(s.course.settings.target)%") }
                        if s.course.uec == nil {
                            Text("Remaining study work ≈ \(plan.remaining) min. Estimates use assessed skills and wall time between questions and submissions, including pauses.").font(.caption).foregroundStyle(.secondary)
                            Button(s.course.route.isEmpty ? "Diagnose and map my goal" : "Continue studying") { run(s.course.route.isEmpty ? .diagnose : .daily) }
                                .buttonStyle(.borderedProminent).disabled(s.busy || s.lesson.goal.isEmpty)
                        }
                        if !s.book.targets(.review,plan:plan).isEmpty {
                            Button("Extra review") { run(.review) }.disabled(s.busy || s.independent)
                        }
                    } header: { Text("Today") }
                    Section("Progress") {
                        NavigationLink { StudyProgressView(s:s) } label: { Label("Progress and daily log",systemImage:"chart.bar.fill") }
                        NavigationLink { SkillsView(s:s) } label: { Label("Skills and mistakes", systemImage:"list.bullet.indent") }
                        NavigationLink { ExamsView(s:s) } label: { Label("Mock exams and results", systemImage:"doc.text") }
                        Text(s.course.trend).font(.footnote)
                        Text(s.course.forecast()).font(.footnote).foregroundStyle(.secondary)
                        if s.course.uec == nil && !plan.next.isEmpty {
                            Text("Priority topics").font(.caption).foregroundStyle(.secondary)
                            ForEach(Array(plan.next.prefix(4))) { c in Text(c.name) }
                        }
                    }
                    Section("Training") {
                        Toggle("Independent mode",isOn:$s.course.quiet)
                        Text("After a question, Coach waits for Check. Disable this mode to request guidance.").font(.footnote)
                        ForEach([Action.explainBack,.contrast,.compare,.independent,.diagnose],id:\.rawValue) { a in
                            Button(a.rawValue) { run(a) }.disabled(s.busy || s.independent)
                        }
                    }
                    schedule
                    sources
                }
                NavigationLink { StudyTimerView(s:s) } label: { Label("Study timer and marks",systemImage:"stopwatch") }
                NavigationLink { HandoffView(s:s) } label: { Label("Switch devices",systemImage:"arrow.left.arrow.right") }
            }
            .studyList().navigationTitle("Study plan").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
            .fileImporter(isPresented:$picking,allowedContentTypes:[.pdf,.image,.plainText,.text]) { result in
                guard case .success(let url) = result else { return }
                let role = kind
                let id = s.lesson.id
                reading = true
                issue = ""
                Task {
                    defer { reading = false }
                    do {
                        let resource = try await Task.detached(priority:.userInitiated) { try Intake.read(url,kind:role) }.value
                        if s.lesson.id == id { s.course.sources.append(resource); s.flush() }
                    } catch { issue = error.localizedDescription }
                }
            }
        }.interactiveDismissDisabled(reading)
    }
    func metric(_ name:String,_ n:Int) -> some View {
        VStack(alignment:.leading,spacing:6) {
            Text(name).font(.caption.weight(.medium)).foregroundStyle(DeskTheme.muted)
            Text("\(n) min").font(.title3.bold()).monospacedDigit().foregroundStyle(DeskTheme.accent)
        }.frame(maxWidth:.infinity,alignment:.leading).padding(10).deskSurface(radius:12)
    }
    func run(_ action:Action) {
        if action == .independent { s.course.quiet = true }
        dismiss()
        s.send(action)
    }
    var schedule:some View {
        Section("Time and target") {
            Toggle("Exam deadline",isOn:Binding(get:{s.course.settings.date != nil},set:{on in s.course.settings.date = on ? Date().addingTimeInterval(30*86400) : nil}))
            if s.course.settings.date != nil {
                DatePicker("Exam",selection:Binding(get:{s.course.settings.date ?? Date()},set:{s.course.settings.date = $0}),displayedComponents:.date)
            }
            Stepper("Target · \(s.course.settings.target)%",value:$s.course.settings.target,in:1...100)
            Stepper("Weekday · \(s.course.settings.weekday) min",value:$s.course.settings.weekday,in:0...720,step:5)
            Stepper("Weekend · \(s.course.settings.weekend) min",value:$s.course.settings.weekend,in:0...720,step:5)
            Stepper("Review · \(s.course.settings.reviewPercent)%",value:$s.course.settings.reviewPercent,in:10...40,step:5)
            if s.course.uec != nil {
                Text("Weekday and weekend values set your usual study day. Use the UEC section above to change only today.").font(.footnote)
            } else {
                Text("Set these per goal. Today’s recorded time and review queue cover all lessons. Deadline estimates assume the remaining study time goes to the current goal.").font(.footnote)
            }
        }
    }
    var sources:some View {
        Section("Study material") {
            Picker("Use next file as",selection:$kind) {
                ForEach(Resource.Kind.allCases,id:\.self) { Text($0.rawValue) }
            }
            if reading { ProgressView("Reading on iPad…") }
            else { Button("Add PDF, image or text") { picking = true } }
            if !issue.isEmpty { Text(issue).foregroundStyle(.orange) }
            ForEach(s.course.sources) { file in
                NavigationLink {
                    ScrollView {
                        VStack(alignment:.leading) {
                            ForEach(file.images.indices,id:\.self) { i in
                                if let image = UIImage(data:file.images[i]) { Image(uiImage:image).resizable().scaledToFit() }
                            }
                            Text(file.text).textSelection(.enabled)
                        }.padding()
                    }.navigationTitle(file.name)
                } label:{
                    VStack(alignment:.leading) {
                        Text(file.name)
                        Text(file.kind.rawValue).font(.caption).foregroundStyle(.secondary)
                    }
                }
            }.onDelete { indices in s.course.sources.remove(atOffsets:indices) }
            Text("Study excerpts go to Coach during planning and study. Remap after adding files. Reserved exams and keys stay out of tutoring requests and are sent when selected for an exam. Materials are saved in your notebook and included in notebook sync.").font(.footnote)
        }
    }
}
struct SkillsView:View {
    @ObservedObject var s:Session
    @State private var filter = ""
    @State private var showAll = false
    var body:some View {
        let data = s.book.learning ?? Learning()
        let path = s.course.route
        let keys = showAll ? data.skills.keys.sorted() : path
        let visible = keys.compactMap { data.skills[$0] }.filter { filter.isEmpty || $0.name.localizedCaseInsensitiveContains(filter) }
        List {
            Toggle("All subjects",isOn:$showAll)
            Text("Counts show independent successes out of observed attempts. A short interval means the skill needs another check sooner.").font(.footnote)
            ForEach(visible) { c in
                NavigationLink { SkillDetail(c:c) } label:{
                    VStack(alignment:.leading,spacing:4) {
                        Text(c.name)
                        Text("\(c.level) · \(c.delayedPasses) delayed recalls").font(.caption).foregroundStyle(.mint)
                        if let due = c.due { Text("Review "+due.formatted()).font(.caption) }
                    }
                }
            }
        }.studyList().searchable(text:$filter).navigationTitle("Skill map")
    }
}
struct SkillDetail:View {
    let c:Concept
    var body:some View {
        List {
            Section("Prerequisites") {
                Text(c.needs.isEmpty ? "No earlier steps mapped" : c.needs.joined(separator:" · "))
                Text("Exam importance \(c.weight)/5 · \(c.remaining) min estimated work")
            }
            Section("Independent evidence") {
                ForEach(Concept.dimensions,id:\.self) { axis in
                    let outcomes = c.history.compactMap { a -> Bool? in
                        if axis == "calibration" { return StudyConfidence.calibration(a.confidence, success:a.success) }
                        return a.axes.contains(axis) ? a.success : nil
                    }
                    LabeledContent(axis.capitalized,value:outcomes.isEmpty ? "Unknown" : "\(outcomes.filter { $0 }.count) / \(outcomes.count)")
                }
            }
            Section("Attempts and repairs") {
                ForEach(c.history.reversed()) { attempt in
                    VStack(alignment:.leading,spacing:5) {
                        Text(attempt.result.capitalized+" · "+attempt.date.formatted()).font(.subheadline.bold())
                        CoachText(attempt.evidence)
                        if let mistake = attempt.mistake { Text(mistake).foregroundStyle(.orange) }
                        if let repair = attempt.repair { Text(repair).foregroundStyle(.mint) }
                        Text("\(attempt.method) · \(attempt.seconds) s · \(StudyConfidence.label(attempt.confidence))").font(.caption)
                    }
                }
            }
        }.studyList().navigationTitle(c.name)
    }
}
