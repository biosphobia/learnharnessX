import SwiftUI
import AVFoundation
import UniformTypeIdentifiers

struct Lessons:View {
    @ObservedObject var s: Session
    @Environment(\.dismiss) var dismiss
    var body:some View {
        NavigationStack {
            List {
                Section {
                    Button { s.openLesson(nil); dismiss() } label:{ Label("New lesson",systemImage:"plus.circle.fill") }
                    ForEach(s.book.lessons.indices.reversed(),id:\.self) { i in
                        let lesson = s.book.lessons[i]
                        Button { s.openLesson(i); dismiss() } label:{
                            VStack(alignment:.leading,spacing:5) {
                                Text(lesson.goal.isEmpty ? "Untitled lesson" : lesson.goal).font(.headline)
                                Text("\(lesson.isFromAndroid ? "Android · " : "")\(lesson.phase.rawValue)  ·  \(lesson.pages.count) pages  ·  \(lesson.ideas.count) connections").foregroundStyle(.secondary)
                            }
                        }
                    }
                }
                Section("Current path") {
                    if s.lesson.plan.isEmpty { Text("Coach builds a path after checking your starting point.").foregroundStyle(.secondary) }
                    ForEach(Array(s.lesson.plan.enumerated()),id:\.offset) { n,step in
                        Text("\(n+1).  \(step)").foregroundStyle(s.lesson.focus == step ? Color.mint : Color.primary)
                    }
                    if !s.lesson.focus.isEmpty { Text("Now · "+s.lesson.focus).bold() }
                    if s.course.uec == nil {
                        Button("Return to teaching") { s.lesson.phase = s.lesson.plan.isEmpty ? .probe : .teach; dismiss() }.disabled(s.busy)
                        Button("Practice this topic") { dismiss(); s.send(.next) }.disabled(s.busy)
                    }
                }
                Section("Reasoning connections") {
                    if s.lesson.ideas.isEmpty { Text("Submit your reasoning with Check to build a record here.") }
                    ForEach(s.lesson.ideas) { idea in
                        DisclosureGroup(idea.claim) {
                            Text("Because · "+idea.because)
                            Text("Evidence · "+idea.evidence)
                            let due = s.book.learning?.skills[idea.skillKey ?? Concept.key(idea.claim)]?.due ?? idea.due
                            Text(due <= Date() ? "Due for recall" : "Review "+due.formatted(date:.abbreviated,time:.omitted)).foregroundStyle(.mint)
                        }
                    }
                    Button("Extra review") { dismiss(); s.send(.review) }
                        .disabled(s.busy || s.independent || s.book.targets(.review,plan:DailyPlan(s.book)).isEmpty)
                }
            }.studyList().navigationTitle("Lessons").toolbar { Button("Done") { dismiss() } }
        }
    }
}
struct History:View {
    @ObservedObject var s:Session
    @Environment(\.dismiss) var dismiss
    var body:some View {
        NavigationStack {
            ScrollView {
                LazyVStack(alignment:.leading,spacing:12) {
                    ForEach(s.lesson.entries) { e in
                        VStack(alignment:.leading,spacing:7) {
                            HStack(alignment:.firstTextBaseline) {
                                Text(e.androidKind.map { "Android · " + $0 } ?? (e.coach ? "Coach" : "You"))
                                    .font(.subheadline.bold()).foregroundStyle(e.coach ? DeskTheme.accent : DeskTheme.text)
                                Spacer()
                                if let stamp = e.atMs {
                                    Text(Date(timeIntervalSince1970:stamp/1000).formatted(date:.abbreviated,time:.shortened))
                                        .font(.caption).foregroundStyle(DeskTheme.muted)
                                }
                            }
                            if let data = e.photo,let pic = UIImage(data:data) { Image(uiImage:pic).resizable().scaledToFit() }
                            AttachedPhotos(e.photos)
                            if e.coach { CoachText(e.text) }
                            else { Text(e.text).textSelection(.enabled).lineSpacing(4) }
                            if e.coach {
                                Button { s.voice.speak(e.text,s.book.prefs) } label: {
                                    Label("Read aloud",systemImage:"speaker.wave.2").font(.subheadline).frame(minHeight:44)
                                }
                            }
                        }.frame(maxWidth:.infinity,alignment:.leading).padding(16)
                            .deskSurface(color:e.coach ? DeskTheme.panel : DeskTheme.raised)
                    }
                    if let drafts = s.lesson.savedPhotoDrafts, !drafts.isEmpty {
                        VStack(alignment:.leading,spacing:10) {
                            Text("Unsent pages from before the switch").font(.headline)
                            Text("These pages stay separate until you choose to attach them.").font(.subheadline)
                            ForEach(drafts.indices,id:\.self) { i in
                                AttachedPhotos(drafts[i])
                                Button("Attach to current answer") {
                                    guard !s.busy, !s.lesson.hasPhotoDraft,
                                          s.lesson.savedPhotoDrafts == drafts else { return }
                                    s.lesson.draftPhotos = drafts[i]
                                    s.lesson.savedPhotoDrafts?.remove(at:i)
                                    s.flush()
                                    dismiss()
                                }.disabled(s.busy || s.lesson.hasPhotoDraft)
                            }
                        }.padding().deskSurface()
                    }
                }.padding()
            }.defaultScrollAnchor(.bottom).background(DeskTheme.background).navigationTitle("Lesson history")
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
struct PreferencesView:View {
    @ObservedObject var s:Session
    @ObservedObject var account:Account
    @ObservedObject var voice:Voice
    @Environment(\.dismiss) var dismiss
    @State private var choose = false
    @State private var confirm = false
    var body:some View {
        NavigationStack {
            Form {
                Section("Coach model") {
                    if account.credential == nil {
                        Button("Continue with ChatGPT") { account.login() }
                    } else {
                        Picker("Model",selection:$account.model) {
                            if !account.models.contains(account.model) { Text(account.model).tag(account.model) }
                            ForEach(account.models,id:\.self) { model in Text(model).tag(model) }
                        }.onChange(of:account.model) { _,new in UserDefaults.standard.set(new,forKey:"model"); account.status = "" }
                        Button("Refresh models") { Task { await account.catalog() } }
                        Button("Disconnect",role:.destructive) { s.stop(); s.plugins.cancel(); s.plugins.notice = ""; account.logout() }
                    }
                    if !account.status.isEmpty { Text(account.status).font(.footnote) }
                    Text("Adaptive reasoning · Medium for live feedback and hints, High for lessons and checks, Extra High for advanced problems and exams.").font(.footnote)
                    if !account.lastEffort.isEmpty { Text("Last request · "+account.lastEffort).font(.footnote) }
                    Text("Uses your ChatGPT plan. Requests include this page, recent conversation, spoken context and learning records from your notebook.").font(.footnote).foregroundStyle(.secondary)
                }
                Section("Blackboard") {
                    Toggle("Pencil only",isOn:$s.book.prefs.pencilOnly)
                    Picker("Paper",selection:$s.book.prefs.paper) {
                        ForEach(["Dots","Grid","Plain"],id:\.self) { Text($0) }
                    }
                    Toggle("Live observations",isOn:$s.book.prefs.live)
                    Text("Wait \(Int(s.book.prefs.pause)) seconds after writing")
                    Slider(value:$s.book.prefs.pause,in:2...30,step:1)
                    Text("At least \(Int(s.book.prefs.spacing)) seconds between automatic checks")
                    Slider(value:$s.book.prefs.spacing,in:10...180,step:5)
                    TextField("When should Coach intervene?",text:$s.book.prefs.trigger,axis:.vertical)
                    Text("Live sends a snapshot after a pause. Each check uses plan allowance even if Coach stays silent.").font(.footnote).foregroundStyle(.secondary)
                }
                Section("Voice") {
                    Toggle("Read replies aloud",isOn:$s.book.prefs.readAloud)
                    Picker("Apple voice",selection:$s.book.prefs.voice) {
                        Text("Best available US English").tag("")
                        ForEach(voice.choices,id:\.identifier) { v in
                            Text(v.name+" · "+v.language+(v.quality == .default ? "" : " ★")).tag(v.identifier)
                        }
                    }
                    Slider(value:$s.book.prefs.rate,in:0.32...0.62)
                    Button("Preview voice") { voice.speak("What would happen to the slope if we doubled the time?",s.book.prefs) }
                    Text("Tap the mic to send US English speech as text after pauses, even with Live off. With headphones, speaking can interrupt Coach. On speakers, tap Interrupt to resume listening.").font(.footnote).foregroundStyle(.secondary)
                    NavigationLink("Voice transcripts") { TranscriptView(s:s) }
                }
                Section("Personality") {
                    TextEditor(text:$s.book.prefs.personality).frame(minHeight:90)
                    Button("Restore personality") { s.book.prefs.personality = Preferences().personality }
                }
                Section("Teaching instructions") {
                    ForEach(Doctrine.defaults.keys.sorted(),id:\.self) { key in
                        NavigationLink(key) {
                            VStack {
                                TextEditor(text:Binding(get:{ s.book.prefs.overrides[key] ?? Doctrine.defaults[key] ?? "" },set:{ s.book.prefs.overrides[key] = $0 }))
                                Button("Restore default") { s.book.prefs.overrides[key] = nil }
                            }.padding().navigationTitle(key)
                        }
                    }
                }
                Section("Android") {
                    NavigationLink("LearnHarnessX transfer") { ExchangeView(s:s) }
                        .disabled(s.busy)
                    Text("Import Android sessions and send study notes back. Your iPad notebook stays intact.").font(.footnote)
                }
                Section("Notebook sync") {
                    Text(s.syncLabel)
                    Button("Choose iCloud Drive folder") { choose = true }
                    if s.storage.folder != nil {
                        Button("Sync now") { s.sync() }
                        if s.storage.blocked { Button("Use shared copy",role:.destructive) { confirm = true } }
                        Button("Disconnect folder") { s.storage.disconnect(); s.syncLabel = "On this iPad" }
                    }
                    Text("Use a private folder. Lesson text, ink, feedback and preferences are stored there. Account credentials stay in Keychain.").font(.footnote).foregroundStyle(.secondary)
                }
            }
            .studyList().navigationTitle("Coach settings")
            .toolbar { Button("Done") { dismiss() } }
            .sheet(item:$account.page,onDismiss:{account.cancelLogin()}) { page in Browser(url:page.url) }
            .fileImporter(isPresented:$choose,allowedContentTypes:[.folder]) { result in
                do { try s.storage.attach(result.get()); s.syncLabel = "Checking folder…"; s.sync() }
                catch { s.syncLabel = error.localizedDescription }
            }
            .alert("Replace this notebook with the shared copy?",isPresented:$confirm) {
                Button("Replace",role:.destructive) { s.sync(useRemote:true) }
                Button("Cancel",role:.cancel) {}
            } message: { Text("A local backup of the current notebook will be saved.") }
        }
    }
}
