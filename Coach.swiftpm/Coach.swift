import SwiftUI
import PencilKit
import UniformTypeIdentifiers

@main struct CoachApp:App {
    @StateObject private var session = Session()
    var body:some Scene {
        WindowGroup { Desk(s:session,pad:session.pad,voice:session.voice,account:session.account,hub:session.plugins)
            .preferredColorScheme(.dark).tint(DeskTheme.accent) }
    }
}
enum Panel:String,Identifiable { case progress, handoff, settings, notebooks, history, reader, typing, lab, plugins, study, math; var id:String { rawValue } }
let slate = DeskTheme.background
struct Desk:View {
    @ObservedObject var s:Session
    @ObservedObject var pad:Pad
    @ObservedObject var voice:Voice
    @ObservedObject var account:Account
    @ObservedObject var hub:PluginHub
    @State private var expanded = false
    @Environment(\.scenePhase) var phase
    @State private var panel:Panel?
    @State private var collapsed = false
    @State private var focus = false
    @State private var diagnosticQuestion = 0
    @State private var confirmClear = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.horizontalSizeClass) private var sizeClass
    private enum Editor:Hashable { case goal, response }
    @FocusState private var editing:Editor?
    var compact: Bool { sizeClass == .compact }
    var toolsAvailable: Bool { s.pluginsAllowed }
    var transition: Animation? { reduceMotion ? nil : .easeInOut(duration: 0.2) }
    var body:some View {
        VStack(spacing:0) {
            if !focus { header; Divider() }
            if s.course.timer?.active != nil {
                TimerStrip(s:s).id(s.lesson.id).padding(.horizontal,14).padding(.vertical,4)
            }
            GeometryReader { area in
                // On wide iPads the problem stays visible next to the working.
                // Keep the same PKCanvasView when moving or hiding Coach.
                let beside = area.size.width >= 1000 && !collapsed && !focus
                HStack(spacing: 0) {
                    board(showCard: !beside && !focus, short: area.size.height < 440)
                    if beside {
                        feedback(side: true, short: false)
                            .frame(width: min(420, area.size.width * 0.36))
                            .padding(.trailing, 12).padding(.vertical, 12)
                            .transition(.opacity)
                    }
                }
            }
            if !focus { footer }
        }
        .background(slate)
        .toolbar {
            ToolbarItemGroup(placement:.keyboard) {
                Spacer()
                Button("Done") { editing = nil }
            }
        }
        .sheet(item:$panel) { item in
            switch item {
            case .progress: NavigationStack {
                StudyProgressView(s:s).toolbar { Button("Done") { panel = nil } }
            }
            case .handoff: NavigationStack {
                HandoffView(s:s).toolbar { Button("Done") { panel = nil } }
            }
            case .settings: PreferencesView(s:s,account:account,voice:voice)
            case .notebooks: Lessons(s:s)
            case .history: History(s:s)
            case .reader: CoachReader(s:s)
            case .typing: TypePad(s:s)
            case .lab: RampLab(s:s)
            case .plugins: PluginLibrary(s:s,hub:hub)
            case .study: StudyDesk(s:s)
            case .math: MathDesk()
            }
        }
        .alert("Start a fresh page?",isPresented:$confirmClear) {
            Button("Add page") { s.page(s.lesson.pages.count) }
            Button("Cancel",role:.cancel) {}
        } message: { Text("Your current work will stay in this notebook.") }
        .onChange(of:s.lesson.id) { _,_ in diagnosticQuestion = 0 }
        .onChange(of:s.book.prefs.live) { _,on in if !on { s.disableLive() } }
        .onChange(of:phase) { _,value in
            if value == .background { s.stop(); s.flush(); s.sync() }
            if value == .active { s.sync() }
        }
        .task {
            while !Task.isCancelled {
                if phase == .active && panel == nil && editing == nil && !s.storage.blocked && !s.voice.listening { s.sync() }
                try? await Task.sleep(for:.seconds(25))
            }
        }
    }
    func board(showCard: Bool, short: Bool) -> some View {
        ZStack {
            Paper(style:s.book.prefs.paper)
            Blackboard(pad:pad,pencilOnly:s.book.prefs.pencilOnly)
            VStack(spacing:10) {
                if !focus && !s.sheet.typed.isEmpty && !short {
                    Button { panel = .typing } label:{
                        HStack {
                            Image(systemName:"keyboard").foregroundStyle(DeskTheme.accent)
                            Text(s.sheet.typed).font(.system(.body,design:.monospaced)).lineLimit(3)
                                .frame(maxWidth:.infinity,alignment:.leading)
                        }.padding(12).deskSurface(radius:14)
                    }.foregroundStyle(DeskTheme.text)
                }
                Spacer(minLength:0)
                if showCard { feedback(side:false,short:short) }
                tools
            }.padding(10)
        }.clipped().overlay(alignment:.topTrailing) {
            if let item = hub.item(hub.active), !focus, toolsAvailable {
                GeometryReader { proxy in
                    ToolPane(hub:hub,item:item,expanded:$expanded) {
                        hub.resetDraft()
                        hub.editing = item.id
                        panel = .plugins
                    }
                    .frame(width:expanded ? proxy.size.width : max(1,min(445,proxy.size.width-16)),
                           height:expanded ? proxy.size.height : min(490,proxy.size.height*0.60))
                    .frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.topTrailing)
                }
            }
        }
    }
    var header:some View {
        HStack(spacing:compact ? 3 : 10) {
            Button { panel = .notebooks } label:{ Image(systemName:"sidebar.left").deskIcon() }
                .accessibilityLabel("Lessons")
            VStack(alignment:.leading,spacing:2) {
                Text(s.lesson.phase.rawValue.uppercased()).font(.caption2.bold())
                    .tracking(1.5).foregroundStyle(DeskTheme.accent).lineLimit(1)
                TextField("Your learning goal",text:$s.lesson.goal)
                    .font(.headline).focused($editing,equals:.goal).submitLabel(s.course.uec == nil ? .go : .done)
                    .onSubmit { if s.course.uec == nil { begin() } else { editing = nil } }
            }.frame(maxWidth:.infinity,alignment:.leading)
            if s.lesson.entries.isEmpty {
                Button("Begin") { begin() }.buttonStyle(StudyButton(primary:true)).disabled(s.busy)
            } else if s.course.uec == nil && s.lesson.isFromAndroid && s.lesson.entries.last?.androidKind != nil {
                Button("Continue") { if account.credential == nil { panel = .settings } else { s.send(.resume) } }
                    .buttonStyle(StudyButton(primary:true)).disabled(s.busy)
            }
            StudyTimerButton(s:s)
            if compact {
                Menu {
                    if s.course.uec?.oral == nil { Toggle("Live feedback",isOn:$s.book.prefs.live) }
                    Button(s.book.prefs.readAloud ? "Mute Coach" : "Read aloud") { toggleAudio() }
                    Button("Switch devices") { panel = .handoff }
                    Button("Settings") { panel = .settings }
                } label: { Image(systemName:"slider.horizontal.3").deskIcon() }
                .accessibilityLabel("Study controls")
            } else {
                if s.course.uec?.oral == nil {
                    Toggle(isOn:$s.book.prefs.live) {
                        Label("Live",systemImage:"waveform.path.ecg").frame(minHeight:30)
                    }.toggleStyle(.button).accessibilityLabel("Live feedback")
                }
                Button { toggleAudio() } label:{
                    Image(systemName:s.book.prefs.readAloud ? "speaker.wave.2.fill" : "speaker.slash").deskIcon()
                }.accessibilityLabel("Read aloud").accessibilityValue(s.book.prefs.readAloud ? "On" : "Off")
                Divider().frame(height:24)
                Button { panel = .handoff } label:{ Image(systemName:"arrow.left.arrow.right").deskIcon() }
                    .accessibilityLabel("Sync")
                Button { panel = .settings } label:{ Image(systemName:"gearshape").deskIcon() }.accessibilityLabel("Settings")
            }
        }.padding(.horizontal,compact ? 6 : 14).padding(.vertical,8).background(DeskTheme.panel)
    }
    func toggleAudio() {
        s.book.prefs.readAloud.toggle()
        if !s.book.prefs.readAloud { s.interrupt() }
    }
    func begin() { editing = nil; if account.credential == nil { panel = .settings } else { s.send(.start) } }
    func feedback(side: Bool, short: Bool) -> some View {
        VStack(alignment:.leading,spacing:6) {
            HStack(spacing:5) {
                Image(systemName:"sparkles").foregroundStyle(DeskTheme.accent)
                Text(s.course.uec?.oral == nil ? "Coach" : "口頭試問").font(.headline)
                if s.busy { ProgressView().controlSize(.small); Button("Stop") { s.stop() } }
                if voice.speaking { Button("Mute") { s.interrupt() } }
                Spacer(minLength:0)
                if !side && !compact && !short { shortcuts }
                if s.lesson.entries.contains(where:{$0.coach}) || !s.streaming.isEmpty {
                    Button { editing = nil; panel = .reader } label:{
                        Image(systemName:"arrow.up.left.and.arrow.down.right").deskIcon()
                    }.accessibilityLabel("Read full Coach message")
                }
                Button {
                    if short && editing == nil { panel = .reader }
                    editing = nil
                    withAnimation(transition) { collapsed = short ? false : !collapsed }
                } label: {
                    Image(systemName:collapsed || short ? "chevron.up" : "chevron.down").deskIcon()
                }.accessibilityLabel(collapsed || short ? "Show Coach" : "Collapse Coach")
            }
            if side || (compact && !short && !collapsed) { shortcuts }
            if !collapsed && !short, let u = s.course.uec, !u.diagnostic, u.oral == nil {
                subjectPicker(u)
            }
            if !s.alert.isEmpty || !voice.warning.isEmpty {
                Button { s.alert = ""; voice.warning = "" } label:{
                    Label(s.alert.isEmpty ? voice.warning : s.alert,systemImage:"xmark.circle")
                        .font(.subheadline).foregroundStyle(.orange).multilineTextAlignment(.leading)
                }
            }
            if !voice.transcript.isEmpty { Text(voice.transcript).italic().lineLimit(2) }
            if !collapsed && !short {
                if side {
                    Divider()
                    ScrollView {
                        coachContent(side:true).padding(.vertical,8)
                    }.frame(maxHeight:.infinity).scrollDismissesKeyboard(.interactively)
                } else {
                    ViewThatFits(in:.vertical) {
                        coachContent(side:false).fixedSize(horizontal:false,vertical:true)
                        ScrollView { coachContent(side:true) }
                    }.frame(maxHeight:300)
                }
            }
        }
        .padding(.horizontal,compact ? 10 : 16).padding(.top,5).padding(.bottom,collapsed || short ? 5 : 12)
        .deskSurface(radius:20).frame(maxWidth:820)
    }
    // Keep the selection anchored above the text while the learner reads.
    // Only a successful lesson request commits a change and starts a new page.
    func subjectPicker(_ u:UECProgress) -> some View {
        HStack(spacing:8) {
            Menu {
                ForEach(UECPace.subjects.indices,id:\.self) { i in
                    subjectOption(UECPace.subjects[i].0, UECPace.subjects[i].1, u)
                }
                Divider()
                subjectOption("auto", "Mixed · Math, Physics and Informatics", u)
            } label:{
                HStack(spacing:6) {
                    Text(u.subjectName).fontWeight(.semibold)
                    Image(systemName:"chevron.up.chevron.down").font(.caption)
                }
                .font(.subheadline).foregroundStyle(DeskTheme.accent).padding(.horizontal,12)
                .frame(height:44).deskSurface(radius:12,color:DeskTheme.raised)
            }.accessibilityLabel("Study subject").accessibilityValue(u.subjectName)
                .disabled(s.busy || s.independent || hub.building)
            if let topic = u.directive?.topic {
                Text(topic.title).font(.subheadline).foregroundStyle(DeskTheme.muted).lineLimit(2)
            } else {
                Text(u.index == 0 ? "Ask a question or share your work" : "Reference practice")
                    .font(.caption).foregroundStyle(DeskTheme.muted)
            }
        }
    }

    func subjectOption(_ key:String, _ title:String, _ u:UECProgress) -> some View {
        Button {
            guard key != u.selectedSubject || u.directive == nil else { return }
            editing = nil
            s.chooseUEC(subjectFocus:key)
        } label:{
            if key == u.selectedSubject { Label(title,systemImage:"checkmark") }
            else { Text(title) }
        }
    }

    var shortcuts: some View {
        HStack(spacing:4) {
            Button { panel = .study } label:{ Label("Study",systemImage:"book").frame(minHeight:44) }
            if s.course.uec?.oral == nil {
                Button { panel = .progress } label:{ Image(systemName:"chart.bar.fill").deskIcon() }
                    .accessibilityLabel("Progress and daily log")
                if toolsAvailable {
                    Button { panel = .plugins } label:{ Image(systemName:"puzzlepiece.extension").deskIcon() }
                        .accessibilityLabel("Plugins")
                }
            }
            Button { panel = .history } label:{ Label("History",systemImage:"clock.arrow.circlepath").frame(minHeight:44) }
        }.font(.subheadline.weight(.medium))
    }
    func coachContent(side:Bool) -> some View {
        VStack(alignment:.leading,spacing:10) {
            if let r = s.course.uec?.oral {
                Text("\(r.stage) · \(r.step+1) of 3").font(.subheadline.bold()).foregroundStyle(DeskTheme.accent)
            } else if s.independent || s.lesson.exercise?.review == true {
                Text(s.independent ? "Independent practice" : "Recall")
                    .font(.caption.weight(.semibold)).foregroundStyle(DeskTheme.accent)
            }
            if hub.building {
                HStack { ProgressView(); Text(hub.status); Spacer(); Button("Cancel") { hub.cancel() } }
            } else if let offer = hub.offer, offer.lesson == s.lesson.id, toolsAvailable {
                VStack(alignment:.leading,spacing:5) {
                    Text(offer.why).lineLimit(3).font(.subheadline)
                    HStack {
                        Button(offer.reuse ? "Open "+(hub.item(offer.target)?.current.title ?? "tool") : "Review plugin") {
                            hub.stage(offer)
                            if !offer.reuse { panel = .plugins }
                        }
                        Spacer()
                        Button("Dismiss") { hub.decline() }
                    }
                }
            } else if !hub.notice.isEmpty && toolsAvailable {
                Button { panel = .plugins } label: { Text(hub.notice).lineLimit(2).foregroundStyle(.orange) }
            }
            Group {
                if let r = s.course.uec?.oral {
                    Text(r.step == 0 && s.lesson.exercise?.review == true ? "Answer the new 再挑戦 prompt in Japanese. Open History for the full text." : "Speak in Japanese. Stop the mic and review your words before Check.").font(.caption)
                }
                let last = s.lesson.entries.last(where:{$0.coach})
                let quick = s.lesson.quickCheck
                if s.streaming.isEmpty {
                    CoachExcerpt(value:quick?.body ?? last?.text ?? "Set a goal above. Sketch freely, then tap Check when you want feedback.",
                                 diagnostic:s.course.uec?.diagnostic == true,fullHeight:side,index:$diagnosticQuestion) {
                        editing = nil
                        panel = .reader
                    }.id(last?.id)
                    PromptTimerOffer(s:s)
                    if let quick {
                        QuickCheckRows(s:s,check:quick) { editing = nil }
                    }
                } else {
                    ScrollView {
                        CoachText(s.streaming)
                    }.defaultScrollAnchor(.bottom).frame(maxHeight:142)
                }
                if s.streaming.isEmpty, quick == nil, let u = s.course.uec, u.oral == nil,
                   let task = u.directive?.task, last?.text.contains(task) != true {
                    DisclosureGroup("Current question") { CoachText(task) }.font(.subheadline)
                }
            }
        }
    }
    var tools:some View {
        HStack(spacing:4) {
            ScrollView(.horizontal,showsIndicators:false) {
                HStack(spacing:2) {
                    ForEach(Tool.allCases,id:\.self) { t in
                        Button { pad.tool = t } label:{
                            Image(systemName:t.rawValue).deskIcon()
                                .background(pad.tool == t ? DeskTheme.accent.opacity(0.2) : .clear,in:RoundedRectangle(cornerRadius:10))
                        }
                        .accessibilityLabel(t == .pen ? "Pen" : t == .erase ? "Eraser" : t == .marker ? "Highlighter" : "Select ink")
                        .accessibilityAddTraits(pad.tool == t ? .isSelected : [])
                    }
                    Divider().frame(height:24)
                    ForEach(Pad.colors.indices,id:\.self) { i in
                        Button { pad.color = i; if pad.tool == .erase || pad.tool == .select { pad.tool = .pen } } label:{
                            Circle().fill(Color(uiColor:Pad.colors[i])).frame(width:17,height:17)
                                .padding(5).overlay(Circle().stroke(DeskTheme.text.opacity(pad.color == i ? 0.9 : 0),lineWidth:2))
                                .frame(width:44,height:44).contentShape(Rectangle())
                        }.accessibilityLabel("Ink \(i+1)").accessibilityAddTraits(pad.color == i ? .isSelected : [])
                    }
                    Divider().frame(height:24)
                    Button { pad.view.undoManager?.undo() } label:{ Image(systemName:"arrow.uturn.backward").deskIcon() }.accessibilityLabel("Undo")
                    Button { pad.view.undoManager?.redo() } label:{ Image(systemName:"arrow.uturn.forward").deskIcon() }.accessibilityLabel("Redo")
                    Button { panel = .typing } label:{ Image(systemName:"keyboard").deskIcon() }.accessibilityLabel("Typed work")
                    Menu {
                        ForEach(s.lesson.pages.indices,id:\.self) { i in Button("Page \(i+1)") { s.page(i) } }
                        Button("New page") { s.page(s.lesson.pages.count) }
                    } label:{
                        Text("\(s.lesson.page+1) / \(s.lesson.pages.count)").monospacedDigit().frame(minWidth:48,minHeight:44)
                    }.accessibilityLabel("Switch page").accessibilityValue("Page \(s.lesson.page+1) of \(s.lesson.pages.count)")
                    Button { confirmClear = true } label:{ Image(systemName:"plus.square").deskIcon() }.accessibilityLabel("Add a page")
                }
            }.frame(height:44)
            Divider().frame(height:24)
            Button {
                editing = nil
                withAnimation(transition) { focus.toggle() }
            } label:{
                Image(systemName:focus ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right").deskIcon()
            }.accessibilityLabel(focus ? "Return to Coach" : "Focus on the Blackboard")
        }
        .padding(5).frame(maxWidth:740).deskSurface()
    }
    var footer:some View {
        let oral = s.course.uec?.oral != nil
        return VStack(spacing:4) {
            if !oral { ConfidenceStrip(value:$s.lesson.confidence).disabled(s.busy) }
            answerRow(oral:oral)
        }.padding(.horizontal,compact ? 6 : 14).padding(.vertical,6).background(DeskTheme.panel)
        .overlay(alignment:.top) { Rectangle().fill(DeskTheme.line).frame(height:0.6) }
    }
    func answerRow(oral:Bool) -> some View {
        HStack(spacing:compact ? 3 : 9) {
            Button {
                if voice.listening { s.stopMic() } else { Task { await voice.enable(japanese:oral) } }
            } label:{ Image(systemName:voice.listening ? "mic.fill" : "mic.slash").deskIcon().foregroundStyle(voice.listening ? Color.orange : DeskTheme.accent) }
            .accessibilityLabel(voice.listening ? "Stop listening" : "Think aloud")
            .disabled((oral || s.course.uec != nil) && s.busy)
            PhotoButton(photos:$s.lesson.draftPhotos).id(s.lesson.id).disabled(s.busy)
            TextField(oral ? "日本語で説明してください…" : "Your reasoning or a question…",text:$s.lesson.thoughts,axis:.vertical)
                .focused($editing,equals:.response).lineLimit(1...3).textFieldStyle(.plain)
                .padding(.horizontal,12).padding(.vertical,8).frame(minHeight:44)
                .deskSurface(radius:12,color:DeskTheme.background)
            if !oral {
                Menu {
                    if !s.independent && s.course.uec?.diagnostic != true {
                        if compact { Button("Ask Coach") { s.send(.ask) } }
                        Button("Small hint") { s.send(.hint) }
                    }
                    if toolsAvailable { Button("Plugins") { panel = .plugins } }
                    Button("Study plan") { panel = .study }
                    Button("Math check") { panel = .math }
                    Button("Offline motion lab") { panel = .lab }
                    if !s.independent && s.course.uec == nil {
                        Button("Next practice problem") { s.send(.next) }
                    }
                } label:{ Image(systemName:"ellipsis.circle").deskIcon() }.accessibilityLabel("More study actions")
                if !compact && !s.independent && s.course.uec?.diagnostic != true {
                    Button("Ask") { editing = nil; s.send(.ask) }.buttonStyle(StudyButton())
                }
            }
            Button("Check") { editing = nil; s.send(.answer) }.buttonStyle(StudyButton(primary:true)).disabled(oral && s.busy)
        }
    }
}

private struct ConfidenceStrip: View {
    @Binding var value: String
    private let descriptions = ["Guessing", "Unsure", "Somewhat sure", "Fairly sure", "Certain"]

    var body: some View {
        HStack(spacing: 4) {
            Text("Confidence").font(.caption.weight(.medium)).foregroundStyle(DeskTheme.muted)
                .lineLimit(1).minimumScaleFactor(0.75)
            ForEach(1...5, id:\.self) { n in
                let selected = StudyConfidence.score(value) == n
                Button {
                    value = selected ? "Unrated" : String(n)
                } label: {
                    Text("\(n)").font(.subheadline.weight(.semibold)).monospacedDigit()
                        .foregroundStyle(selected ? DeskTheme.background : DeskTheme.text)
                        .frame(width:44, height:34)
                        .background(selected ? DeskTheme.accent : DeskTheme.raised,
                                    in:RoundedRectangle(cornerRadius:10, style:.continuous))
                        .frame(height:44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Confidence \(n) of 5, \(descriptions[n-1])")
                .accessibilityAddTraits(selected ? .isSelected : [])
                .accessibilityHint(selected ? "Tap again to clear" : "Rate your confidence")
            }
        }
    }
}

struct TypePad:View {
    @ObservedObject var s:Session
    @Environment(\.dismiss) var dismiss
    var body:some View {
        NavigationStack {
            VStack {
                ScrollView(.horizontal,showsIndicators:false) {
                    HStack { ForEach(["²","³","√","π","θ","Δ","Σ","∫","∞","→","⇌","×","÷","±","≈","≤","≥","μ","₀","₁","₂"],id:\.self) { symbol in
                        Button(symbol) { s.sheet.typed += symbol }.buttonStyle(.bordered)
                    } }
                }
                TextEditor(text:$s.sheet.typed).font(.system(.title3,design:.monospaced))
                    .scrollContentBackground(.hidden).padding(10).deskSurface()
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                    .onChange(of:s.sheet.typed) { _,_ in s.boardEdited() }
                ScrollView {
                    CoachText(s.streaming.isEmpty ? (s.lesson.entries.last(where:{$0.coach})?.text ?? "") : s.streaming)
                }.frame(maxHeight:154)
                if s.course.timer?.active == nil { PromptTimerOffer(s:s) }
                else { TimerStrip(s:s) }
            }.padding().background(DeskTheme.background).navigationTitle("Typed work").toolbar { Button("Done") { dismiss() } }
        }
    }
}
