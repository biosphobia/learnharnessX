import SwiftUI
import PencilKit

struct ExamsView:View {
    @ObservedObject var s:Session
    @State private var count = 5
    @State private var minutes = 30
    @State private var paper:UUID?
    @State private var key:UUID?
    @State private var loading = false
    @State private var error = ""
    @State private var running = false
    var body:some View {
        Form {
            Section("Exam conditions") {
                Picker("Paper",selection:$paper) {
                    Text("Generate a fresh mock").tag(nil as UUID?)
                    ForEach(s.course.sources.filter{$0.kind == .reserved}) { r in Text(r.name).tag(Optional(r.id)) }
                }
                if paper != nil {
                    Picker("Mark scheme",selection:$key) {
                        Text("Coach rubric").tag(nil as UUID?)
                        ForEach(s.course.sources.filter{$0.kind == .key}) { r in Text(r.name).tag(Optional(r.id)) }
                    }
                }
                Stepper("Question groups · \(count)",value:$count,in:1...16)
                Stepper("Time · \(minutes) min",value:$minutes,in:5...300,step:5)
                Text("Coach processes your selected material online. The timer starts after generation. No hints or voice. You can move between questions. Grading is a separate request.").font(.footnote)
                if loading { ProgressView("Working…") }
                else if s.course.exams.last?.submitted == nil && s.course.exams.last?.started != nil {
                    Button("Resume timed exam") { running = true }
                } else {
                    Button("Generate and start") { start() }.disabled(s.lesson.goal.isEmpty || s.busy)
                }
                if !error.isEmpty { Text(error).foregroundStyle(.orange) }
            }
            Section("Results") {
                Text(s.course.trend)
                ForEach(s.course.exams.indices.reversed(),id:\.self) { i in
                    let exam = s.course.exams[i]
                    if let result = exam.percent {
                        NavigationLink { ExamReport(exam:exam) } label:{
                            LabeledContent(exam.title,value:"\(result)%")
                        }
                    } else if exam.submitted != nil {
                        Button("Grade · "+exam.title) { grade(i) }.disabled(loading)
                    }
                }
            }
        }
        .studyList().navigationTitle("Exam practice").navigationBarTitleDisplayMode(.inline)
        .interactiveDismissDisabled(loading || running)
        .navigationBarBackButtonHidden(loading)
        .fullScreenCover(isPresented:$running) {
            if let i = s.course.exams.indices.last { ExamRoom(s:s,slot:i) }
        }
    }
    func start() {
        loading = true
        s.stop()
        error = ""
        let selected = s.course.sources.first { $0.id == paper && $0.kind == .reserved }
        let marking = s.course.sources.first { $0.id == key && $0.kind == .key }
        let duration = minutes, groups = count, lesson = s.lesson.id
        Task {
            defer { loading = false }
            do {
                var exam = try await ExamService.create(s,count:groups,minutes:duration,source:selected,key:marking)
                guard lesson == s.lesson.id else { return }
                exam.started = Date()
                exam.touched = exam.started
                s.course.exams.append(exam)
                s.flush()
                running = true
            } catch { self.error = error.localizedDescription }
        }
    }
    func grade(_ index:Int) {
        loading = true
        error = ""
        var exam = s.course.exams[index]
        Task {
            defer { loading = false }
            do {
                let report = try await ExamService.grade(s,exam:exam)
                let checks = try exam.grade(report)
                guard s.course.exams.indices.contains(index), s.course.exams[index].id == exam.id else { return }
                var l = s.lesson
                var c = s.course
                c.exams[index] = exam
                var data = s.book.learning ?? Learning()
                l.assisted = false
                l.confidence = "Unrated"
                l.exercise = Exercise(targets:[],start:exam.started ?? Date(),review:false,method:"Timed mock")
                data.assess(checks,lesson:&l,course:&c,now:exam.effectiveSubmission ?? Date())
                s.book.learning = data
                s.course = c
                s.flush()
            } catch { self.error = error.localizedDescription }
        }
    }
}
struct ExamRoom:View {
    @ObservedObject var s:Session
    let slot:Int
    @StateObject private var pad = Pad()
    @Environment(\.dismiss) private var dismiss
    @State private var confirm = false
    @State private var showPaper = false
    @State private var now = Date()
    var exam:MockExam { s.course.exams[slot] }
    var question:ExamItem { exam.questions[exam.index] }
    var body:some View {
        VStack(spacing:10) {
            HStack {
                Text("Q\(exam.index+1) / \(exam.questions.count)").bold()
                Text("· \(question.marks) marks")
                Spacer()
                StudyTimerButton(s:s)
                if exam.source != nil { Button("Original") { showPaper = true } }
                Text(String(format:"%02d:%02d",exam.left(now)/60,exam.left(now)%60)).monospacedDigit().bold()
                Button("Switch") { pad.onEdit = nil; s.flush(); dismiss() }
                Button("Submit") { confirm = true }.buttonStyle(.borderedProminent)
            }
            TimerStrip(s:s,question:exam.index+1)
            ScrollView {
                CoachText(question.question).frame(maxWidth:.infinity,alignment:.leading)
                if let data = question.photo,let pic = UIImage(data:data) { Image(uiImage:pic).resizable().scaledToFit() }
            }.padding(12).frame(maxHeight:180).deskSurface()
            ZStack {
                Paper(style:"Dots")
                Blackboard(pad:pad,pencilOnly:s.book.prefs.pencilOnly)
            }.background(slate).clipped().overlay(RoundedRectangle(cornerRadius:12).stroke(DeskTheme.line).allowsHitTesting(false))
            HStack {
                Button("Pen") { pad.tool = .pen }
                Button("Erase") { pad.tool = .erase }
                Button("Undo") { pad.view.undoManager?.undo() }
                let questionID = question.id
                PhotoButton(photos:Binding(get:{ question.photos },set:{ pages in
                    guard exam.submitted == nil, exam.left(Date()) > 0, question.id == questionID else { return }
                    s.course.exams[slot].questions[exam.index].photos = pages
                }),exam:true,hasLegacy:question.photo != nil).id(questionID)
                TextField("Typed answer",text:Binding(get:{question.answer.typed},set:{ value in
                    if exam.left(Date()) > 0 { s.course.exams[slot].questions[exam.index].answer.typed = value }
                }),axis:.vertical).lineLimit(1...4).textFieldStyle(.roundedBorder)
            }
            ScrollView(.horizontal,showsIndicators:false) {
                HStack {
                    ForEach(exam.questions.indices,id:\.self) { i in
                        let a = exam.questions[i].answer
                        Button("\(i+1)" + (a.typed.isEmpty && a.ink.isEmpty && !exam.questions[i].hasPhotos ? "" : " •")) { move(i) }
                            .buttonStyle(.bordered).tint(i == exam.index ? Color.mint : Color.gray)
                    }
                }
            }
        }.padding().background(slate)
        .interactiveDismissDisabled()
        .onAppear {
            pad.load(question.answer)
            let slot = self.slot
            pad.onEdit = { [weak s = self.s, weak pad = self.pad] in
                guard let s,let pad,s.course.exams.indices.contains(slot) else { return }
                let active = s.course.exams[slot]
                guard active.submitted == nil, active.left(Date()) > 0, pad.loaded == active.questions[active.index].answer.id else { return }
                let ink = pad.view.drawing
                s.course.exams[slot].questions[active.index].answer.ink = ink.strokes.isEmpty ? Data() : ink.dataRepresentation()
            }
        }
        .task {
            while !Task.isCancelled {
                now = Date()
                if exam.left(now) <= 0 { finish(); return }
                try? await Task.sleep(for:.seconds(1))
            }
        }
        .sheet(isPresented:$showPaper) {
            if let source = s.course.sources.first(where:{$0.id == exam.source}) {
                ScrollView {
                    Button("Back to exam") { showPaper = false }
                    ForEach(source.images.indices,id:\.self) { i in
                        if let pic = UIImage(data:source.images[i]) { Image(uiImage:pic).resizable().scaledToFit() }
                    }
                    Text(source.text)
                }.padding()
            }
        }
        .alert("Submit and lock all answers?",isPresented:$confirm) {
            Button("Submit") { finish() }
            Button("Cancel",role:.cancel) {}
        }
    }
    func move(_ i:Int) {
        guard exam.left(Date()) > 0 else { finish(); return }
        s.course.exams[slot].move(i)
        pad.load(question.answer)
        s.flush()
    }
    func finish() {
        pad.onEdit = nil
        showPaper = false
        s.course.exams[slot].submit()
        s.flush()
        dismiss()
    }
}
struct ExamReport:View {
    let exam:MockExam
    var body:some View {
        List {
            Section("Estimated score · \(exam.percent ?? 0)%") {
                Text("Model grading can be wrong. Check the rubric and compare with the official scheme.")
                let groups = Dictionary(grouping:exam.questions.filter{($0.score ?? 0) < $0.marks},by:{$0.category ?? "Other"})
                ForEach(groups.keys.sorted(),id:\.self) { key in
                    let loss = (groups[key] ?? []).reduce(0){ $0+$1.marks-($1.score ?? 0) }
                    LabeledContent(key,value:"−\(loss)")
                }
            }
            ForEach(exam.questions) { q in
                DisclosureGroup("\(q.score ?? 0)/\(q.marks) · \(q.seconds) s · \(q.category ?? "")") {
                    CoachText(q.question)
                    if let data = q.photo,let pic = UIImage(data:data) { Image(uiImage:pic).resizable().scaledToFit() }
                    AttachedPhotos(q.photos)
                    if !q.answer.typed.isEmpty { Text(q.answer.typed).italic() }
                    if let ink = try? PKDrawing(data:q.answer.ink),!ink.strokes.isEmpty {
                        Image(uiImage:ink.image(from:ink.bounds,scale:1)).resizable().scaledToFit().background(slate)
                    }
                    CoachText(q.feedback ?? "").foregroundStyle(.mint)
                    CoachText(q.rubric)
                }
            }
        }.studyList().navigationTitle(exam.title)
    }
}
