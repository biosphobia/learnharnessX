import SwiftUI
import PencilKit
import UniformTypeIdentifiers

@main struct CoachApp:App {
    @StateObject private var session = Session()
    var body:some Scene {
        WindowGroup { Desk(s:session,pad:session.pad,voice:session.voice,account:session.account,hub:session.plugins)
            .preferredColorScheme(.dark).tint(.mint) }
    }
}
enum Panel:String,Identifiable { case handoff, settings, notebooks, history, reader, typing, lab, plugins, study, math; var id:String { rawValue } }
let slate = Color(red:0.055,green:0.10,blue:0.12)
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
    @State private var confirmClear = false
    @FocusState private var editing:Bool
    var body:some View {
        VStack(spacing:0) {
            if !focus { header; Divider() }
            if s.course.timer?.active != nil {
                TimerStrip(s:s).id(s.lesson.id).padding(.horizontal,14).padding(.vertical,4)
            }
            ZStack {
                Paper(style:s.book.prefs.paper)
                Blackboard(pad:pad,pencilOnly:s.book.prefs.pencilOnly)
                VStack(spacing:8) {
                    if !focus && !s.sheet.typed.isEmpty {
                        Button { panel = .typing } label:{
                            Text(s.sheet.typed).font(.system(.body,design:.monospaced)).lineLimit(4)
                                .frame(maxWidth:.infinity,alignment:.leading).padding(12).background(.thinMaterial,in:RoundedRectangle(cornerRadius:14))
                        }.foregroundStyle(.white)
                    }
                    Spacer()
                    if !focus { feedback }
                    tools
                }.padding(12)
            }.clipped().overlay(alignment:.topTrailing) {
                if let item = hub.item(hub.active), !focus, s.course.uec?.oral == nil {
                    GeometryReader { proxy in
                        ToolPane(hub:hub,item:item,expanded:$expanded) {
                            hub.resetDraft()
                            hub.editing = item.id
                            panel = .plugins
                        }
                        .frame(width:expanded ? proxy.size.width : min(445,proxy.size.width-16),
                               height:expanded ? proxy.size.height : min(490,proxy.size.height*0.60))
                        .frame(maxWidth:.infinity,maxHeight:.infinity,alignment:.topTrailing)
                    }
                }
            }
            if !focus { footer }
        }
        .background(slate)
        .sheet(item:$panel) { item in
            switch item {
            case .handoff: NavigationStack { HandoffView(s:s) }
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
        .onChange(of:s.book.prefs.live) { _,on in if !on { s.disableLive() } }
        .onChange(of:phase) { _,value in
            if value == .background { s.stop(); s.flush(); s.sync() }
            if value == .active { s.sync() }
        }
        .task {
            while !Task.isCancelled {
                if phase == .active && panel == nil && !editing && !s.storage.blocked && !s.voice.listening { s.sync() }
                try? await Task.sleep(for:.seconds(25))
            }
        }
    }
    var header:some View {
        HStack(spacing:14) {
            Button { panel = .notebooks } label:{ Image(systemName:"sidebar.left").frame(width:38,height:44) }.accessibilityLabel("Lessons")
            VStack(alignment:.leading,spacing:3) {
                Text(s.lesson.phase.rawValue.uppercased()).font(.caption2.bold()).tracking(1.6).foregroundStyle(.mint)
                TextField("What do you want to understand?",text:$s.lesson.goal)
                    .font(.headline).focused($editing).onSubmit { begin() }
            }
            if s.lesson.entries.isEmpty {
                Button("Begin") { begin() }.buttonStyle(.borderedProminent).disabled(s.busy)
            }
            if s.course.uec == nil && s.lesson.isFromAndroid && s.lesson.entries.last?.androidKind != nil {
                Button("Continue") { if account.credential == nil { panel = .settings } else { s.send(.resume) } }.buttonStyle(.borderedProminent).disabled(s.busy)
            }
            if s.course.uec?.oral == nil {
                Toggle(isOn:$s.book.prefs.live) { Label("Live",systemImage:"waveform.path.ecg") }.toggleStyle(.button)
            }
            Button { s.book.prefs.readAloud.toggle(); if !s.book.prefs.readAloud { s.interrupt() } } label:{
                Image(systemName:s.book.prefs.readAloud ? "speaker.wave.2.fill" : "speaker.slash").frame(width:36,height:44)
            }.accessibilityLabel("Read aloud")
            StudyTimerButton(s:s)
            Button { panel = .handoff } label:{ Image(systemName:"arrow.left.arrow.right").frame(width:36,height:44) }.accessibilityLabel("Sync")
            Button { panel = .settings } label:{ Image(systemName:"gearshape").frame(width:36,height:44) }.accessibilityLabel("Settings")
        }.padding(.horizontal,16).padding(.vertical,8).background(.black.opacity(0.18))
    }
    func begin() { editing = false; if account.credential == nil { panel = .settings } else { s.send(.start) } }
    var feedback:some View {
        VStack(alignment:.leading,spacing:8) {
            if !s.alert.isEmpty || !voice.warning.isEmpty {
                Button { s.alert = ""; voice.warning = "" } label:{
                    Label(s.alert.isEmpty ? voice.warning : s.alert,systemImage:"xmark.circle").foregroundStyle(.orange)
                }
            }
            if !voice.transcript.isEmpty { Text(voice.transcript).italic().lineLimit(3) }
            HStack {
                Image(systemName:"sparkle").foregroundStyle(.mint)
                if let r = s.course.uec?.oral {
                    Text("口頭試問 · \(r.stage) \(r.step+1)/3").font(.headline)
                } else { Text("Coach").font(.headline) }
                if s.busy { ProgressView().controlSize(.small); Button("Stop") { s.stop() } }
                if voice.speaking { Button("Interrupt") { s.interrupt() } }
                Spacer()
                if s.course.uec?.oral == nil {
                    Button { panel = .plugins } label:{ Image(systemName:"puzzlepiece.extension").frame(width:36,height:36) }.accessibilityLabel("Plugins")
                }
                Button("Study") { panel = .study }
                Button("History") { panel = .history }
                if s.lesson.entries.contains(where:{$0.coach}) || !s.streaming.isEmpty {
                    Button { editing = false; panel = .reader } label:{
                        Image(systemName:"arrow.up.left.and.arrow.down.right").frame(width:38,height:38)
                    }.accessibilityLabel("Read full Coach message")
                }
                Button { collapsed.toggle() } label:{ Image(systemName:collapsed ? "chevron.up" : "chevron.down").frame(width:38,height:30) }
            }
            if hub.building {
                HStack { ProgressView(); Text(hub.status); Spacer(); Button("Cancel") { hub.cancel() } }
            } else if let offer = hub.offer, offer.lesson == s.lesson.id {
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
            } else if !hub.notice.isEmpty {
                Button { panel = .plugins } label: { Text(hub.notice).lineLimit(2).foregroundStyle(.orange) }
            }
            if !collapsed {
                if let r = s.course.uec?.oral {
                    Text(r.step == 0 && s.lesson.exercise?.review == true ? "Answer the new 再挑戦 prompt in Japanese. Open History for the full text." : "Speak in Japanese. Stop the mic and review your words before Check.").font(.caption)
                }
                let last = s.lesson.entries.last(where:{$0.coach})
                if s.streaming.isEmpty {
                    CoachExcerpt(value:last?.text ?? "Set a goal above. Sketch freely, then tap Check when you want feedback.",
                                 diagnostic:s.course.uec?.diagnostic == true) {
                        editing = false
                        panel = .reader
                    }.id(last?.id)
                    PromptTimerOffer(s:s)
                } else {
                    ScrollView {
                        CoachText(s.streaming)
                    }.defaultScrollAnchor(.bottom).frame(maxHeight:142)
                }
                if let u = s.course.uec, !u.diagnostic, u.oral == nil, !s.independent {
                    Button("Coach, choose next") { editing = false; s.send(.daily) }
                        .disabled(s.busy)
                }
            }
        }.padding(.horizontal,16).padding(.vertical,10).background(.ultraThinMaterial,in:RoundedRectangle(cornerRadius:18))
        .overlay(RoundedRectangle(cornerRadius:18).stroke(.mint.opacity(0.15)))
        .frame(maxWidth:820)
    }
    var tools:some View {
        ScrollView(.horizontal,showsIndicators:false) {
            HStack(spacing:5) {
                ForEach(Tool.allCases,id:\.self) { t in
                    Button { pad.tool = t } label:{
                        Image(systemName:t.rawValue).frame(width:40,height:42)
                            .background(pad.tool == t ? Color.mint.opacity(0.22) : .clear,in:RoundedRectangle(cornerRadius:10))
                    }
                }
                ForEach(Pad.colors.indices,id:\.self) { i in
                    Button { pad.color = i; if pad.tool == .erase || pad.tool == .select { pad.tool = .pen } } label:{
                        Circle().fill(Color(uiColor:Pad.colors[i])).frame(width:17,height:17)
                            .padding(5).overlay(Circle().stroke(.white.opacity(pad.color == i ? 0.8 : 0))).frame(width:31,height:42)
                    }.accessibilityLabel("Ink \(i+1)")
                }
                Divider().frame(height:25)
                Button { pad.view.undoManager?.undo() } label:{ Image(systemName:"arrow.uturn.backward").frame(width:38,height:42) }
                Button { pad.view.undoManager?.redo() } label:{ Image(systemName:"arrow.uturn.forward").frame(width:38,height:42) }
                Button { panel = .typing } label:{ Image(systemName:"keyboard").frame(width:40,height:42) }
                Menu {
                    ForEach(s.lesson.pages.indices,id:\.self) { i in Button("Page \(i+1)") { s.page(i) } }
                    Button("New page") { s.page(s.lesson.pages.count) }
                } label:{ Text("\(s.lesson.page+1) / \(s.lesson.pages.count)").monospacedDigit().frame(height:42) }
                Button { confirmClear = true } label:{ Image(systemName:"plus.square").frame(width:40,height:42) }
                Button { focus.toggle() } label:{ Image(systemName:focus ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right").frame(width:40,height:42) }
            }.padding(.horizontal,8).padding(.vertical,4)
        }.frame(maxWidth:740).background(.regularMaterial,in:RoundedRectangle(cornerRadius:16))
    }
    var footer:some View {
        let oral = s.course.uec?.oral != nil
        return HStack(spacing:10) {
            Button {
                if voice.listening { s.stopMic() } else { Task { await voice.enable(japanese:oral) } }
            } label:{ Image(systemName:voice.listening ? "mic.fill" : "mic.slash").frame(width:42,height:44).foregroundStyle(voice.listening ? .orange : .mint) }
            .accessibilityLabel(voice.listening ? "Stop listening" : "Think aloud")
            .disabled((oral || s.course.uec != nil) && s.busy)
            PhotoButton(photos:$s.lesson.draftPhotos).id(s.lesson.id).disabled(s.busy)
            TextField(oral ? "日本語で説明してください…" : "Your reasoning or a question…",text:$s.lesson.thoughts,axis:.vertical)
                .focused($editing).lineLimit(1...3).textFieldStyle(.roundedBorder)
            if !oral {
                Menu {
                    Picker("Confidence",selection:$s.lesson.confidence) {
                        ForEach(["Unrated","Guessing","Unsure","Confident"],id:\.self) { Text($0) }
                    }
                    Button("Ask a side question") { s.send(.ask) }
                    Button("Small hint") { s.send(.hint) }
                    Button("Plugins") { panel = .plugins }
                    Button("Study plan") { panel = .study }
                    Button("Math check") { panel = .math }
                    Button("Offline motion lab") { panel = .lab }
                    Button(s.course.uec == nil ? "Next practice problem" : "Coach, choose next") { s.send(.next) }
                } label:{ Image(systemName:"ellipsis.circle").frame(width:36,height:44) }
                Button("Ask") { editing = false; s.send(.ask) }.buttonStyle(.bordered)
            }
            Button("Check") { editing = false; s.send(.answer) }.buttonStyle(.borderedProminent).disabled(oral && s.busy)
        }.padding(.horizontal,14).padding(.vertical,9).background(.black.opacity(0.22))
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
                    .autocorrectionDisabled().textInputAutocapitalization(.never)
                    .onChange(of:s.sheet.typed) { _,_ in s.boardEdited() }
                ScrollView {
                    CoachText(s.streaming.isEmpty ? (s.lesson.entries.last(where:{$0.coach})?.text ?? "") : s.streaming)
                }.frame(maxHeight:154)
                if s.course.timer?.active == nil { PromptTimerOffer(s:s) }
                else { TimerStrip(s:s) }
            }.padding().navigationTitle("Typed work").toolbar { Button("Done") { dismiss() } }
        }
    }
}
