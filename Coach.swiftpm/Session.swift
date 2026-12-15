import SwiftUI
import PencilKit

@MainActor final class Session: ObservableObject {
    let plugins = PluginHub()
    let account = Account(), pad = Pad(), voice = Voice(), storage = Storage()
    @Published var book = Notebook() { didSet { if !loading { changed() } } }
    @Published var alert = ""
    @Published var syncLabel = "On this iPad"
    @Published var streaming = ""
    @Published var busy = false
    @Published private(set) var lines:[SpokenLine] = []
    @Published var archiveWarning = ""
    @Published var keepSpeech = UserDefaults.standard.object(forKey:"saveLocalSpeech") as? Bool ?? true {
        didSet { UserDefaults.standard.set(keepSpeech,forKey:"saveLocalSpeech") }
    }
    @Published var recallSpeech = UserDefaults.standard.object(forKey:"recallLocalSpeech") as? Bool ?? true {
        didSet { UserDefaults.standard.set(recallSpeech,forKey:"recallLocalSpeech") }
    }
    private let archive:SpeechArchive
    private var readable = false
    private var loading = false
    private var saveJob:Task<Void,Never>?
    private var observeJob:Task<Void,Never>?
    private var job:Task<Void,Never>?
    private var lastObservation = Date.distantPast
    private var boardChange = UUID()
    private var runID = UUID()
    private var automatic = false
    private var muted = false
    private var dirty = false
    private var inkDirty = false
    private var pendingWords = ""

    var lesson:Lesson {
        get { book.lessons[book.active] }
        set { book.lessons[book.active] = newValue }
    }
    var sheet:SheetData {
        get { lesson.pages[lesson.page] }
        set { lesson.pages[lesson.page] = newValue }
    }
    init(archive:SpeechArchive = SpeechArchive()) {
        self.archive = archive
        loading = true
        if FileManager.default.fileExists(atPath:storage.local.path) {
            do { book = try storage.decode(storage.local) }
            catch {
                let backup = storage.local.deletingLastPathComponent().appendingPathComponent("Recovery-\(UUID().uuidString).json")
                do { try FileManager.default.moveItem(at:storage.local,to:backup); alert = "The unreadable notebook was preserved in Documents." }
                catch { alert = "Could not load your notebook. Check device storage."; storage.blocked = true }
            }
        }
        book.upgradeLearning()
        loading = false
        pad.load(sheet)
        loadSpeech()
        voice.interrupted = { [weak self] text in self?.remember(text,partial:true) }
        pad.onEdit = { [weak self] in
            guard let self, self.pad.loaded == self.sheet.id else { return }
            self.inkDirty = true
            self.changed()
            self.boardEdited()
        }
        voice.bargeIn = { [weak self] in self?.interrupt() }
        voice.submit = { [weak self] text in
            guard let self else { return }
            self.remember(text,partial:false)
            if self.busy { self.pendingWords += " " + text } else { self.send(.voice,words:text) }
        }
    }
    private func loadSpeech() {
        do {
            lines = try archive.read(lesson.id)
            readable = true
            archiveWarning = ""
        } catch {
            readable = false
            lines = []
            archiveWarning = "Cannot read saved speech. Existing data was left intact."
            alert = archiveWarning
        }
    }
    private func remember(_ phrase:String,partial:Bool) {
        guard keepSpeech else { return }
        let text = phrase.trimmingCharacters(in:.whitespacesAndNewlines)
        guard !text.isEmpty else { return }
        if !readable { loadSpeech() }
        guard readable else { return }
        let item = SpokenLine(page:lesson.page+1,text:text,partial:partial)
        do {
            let next = lines + [item]
            try archive.write(next,for:lesson.id)
            lines = next
            archiveWarning = ""
        } catch {
            archiveWarning = "Could not save this phrase. Check available storage."
            alert = archiveWarning
        }
    }
    func deleteSpeech(_ id:UUID?,all:Bool = false) {
        stop()
        do {
            if all { try archive.clearAll() }
            else {
                let remaining = id.map { target in lines.filter { $0.id != target } } ?? []
                try archive.write(remaining,for:lesson.id)
            }
            loadSpeech()
        } catch { archiveWarning = "Deletion failed. " + error.localizedDescription }
    }
    var course:Course {
        get { lesson.course ?? Course() }
        set { lesson.course = newValue }
    }
    var independent:Bool { course.quiet && lesson.exercise != nil }
    func changed() {
        dirty = true
        saveJob?.cancel()
        saveJob = Task {
            try? await Task.sleep(for:.milliseconds(800))
            if !Task.isCancelled { flush() }
        }
    }
    func flush() {
        guard dirty else { return }
        loading = true
        if inkDirty { sheet.ink = pad.view.drawing.dataRepresentation(); inkDirty = false }
        book.advanceRevision()
        loading = false
        do { try storage.save(book); dirty = false }
        catch { alert = "Save failed. " + error.localizedDescription }
    }
    func sync(useRemote:Bool = false) {
        guard !busy, storage.folder != nil, course.exams.last?.started == nil || course.exams.last?.submitted != nil else { return }
        flush()
        guard !dirty else { return }
        do {
            if let update = try storage.sync(book,useRemote:useRemote) {
                stop()
                loading = true
                book = update
                book.upgradeLearning()
                loading = false
                pad.load(sheet)
                loadSpeech()
            }
            syncLabel = "Synced " + Date().formatted(date:.omitted,time:.shortened)
        } catch { syncLabel = error.localizedDescription }
    }
    func importAndroid(_ sessions:[AndroidSession]) throws -> ExchangeResult {
        guard !busy else { throw Failure("Wait for Coach to finish, then retry.") }
        flush()
        guard !dirty else { throw Failure("Save the notebook before importing.") }
        var next = book
        let report = next.mergeAndroid(sessions)
        if report.added + report.extended + report.branches == 0 { return report }
        let backup = storage.local.deletingLastPathComponent().appendingPathComponent("Before-Android-import.json")
        try JSONEncoder().encode(book).write(to:backup,options:[.atomic,.completeFileProtection])
        next.advanceRevision()
        try storage.save(next)
        loading = true
        book = next
        loading = false
        return report
    }
    func openLesson(_ i:Int?) {
        stop(); flush()
        if let i { book.active = i } else { book.lessons.append(Lesson()); book.active = book.lessons.count-1 }
        loadSpeech()
        pad.load(sheet)
    }
    func page(_ index:Int) {
        flush()
        if index == lesson.pages.count { lesson.pages.append(SheetData()) }
        lesson.page = index
        pad.load(sheet)
        boardChange = UUID()
        observeJob?.cancel()
    }
    func boardEdited() {
        boardChange = UUID()
        observeJob?.cancel()
        guard !independent, book.prefs.live, !lesson.goal.isEmpty, account.credential != nil else { return }
        let delay = max(book.prefs.pause,book.prefs.spacing - Date().timeIntervalSince(lastObservation))
        observeJob = Task {
            try? await Task.sleep(for:.seconds(delay))
            guard !Task.isCancelled, !independent, book.prefs.live, !busy, !voice.speaking, voice.transcript.isEmpty,
                  !pad.view.drawing.strokes.isEmpty || !sheet.typed.isEmpty else { return }
            send(.observe)
        }
    }
    func interrupt() { muted = true; voice.interrupt() }
    func stopMic() {
        pendingWords = ""
        voice.stop()
    }
    func stop() {
        plugins.offer = nil
        runID = UUID()
        job?.cancel()
        observeJob?.cancel()
        pendingWords = ""
        busy = false
        streaming = ""
        voice.stop()
    }
    func disableLive() {
        observeJob?.cancel()
        if automatic { runID = UUID(); job?.cancel(); busy = false; streaming = ""; interrupt() }
    }
    func send(_ action:Action,words:String = "") {
        if course.exams.last?.started != nil && course.exams.last?.submitted == nil { alert = "Resume your exam in Study."; return }
        if independent && (action.passive || action == .hint || action == .ask || action == .compare) {
            if !action.passive { alert = "Submit with Check or disable independent mode in Study." }
            return
        }
        if action == .ask, let brief = PluginRules.direct(lesson.thoughts) {
            guard !plugins.building else { alert = "Finish the current plugin build first."; return }
            plugins.resetDraft()
            plugins.draft = brief
            if plugins.build(account:account) { lesson.thoughts = "" } else { alert = plugins.notice }
            return
        }
        if busy && automatic && !action.passive { disableLive() }
        guard !busy else { return }
        guard !lesson.goal.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { alert = "Enter a learning goal first."; return }
        guard account.credential != nil else { alert = "Open Settings → Continue with ChatGPT. Your Blackboard still works offline."; return }
        observeJob?.cancel()
        let schedule = DailyPlan(book)
        let targets = book.targets(action,plan:schedule)
        if action == .next { lesson.phase = .practice }
        if action == .diagnose { lesson.phase = .probe }
        if action == .observe { lastObservation = Date() }
        let snapshot = boardChange, id = UUID()
        runID = id
        automatic = action == .observe
        busy = true
        muted = false
        voice.interrupt()
        let l = lesson
        let prefs = book.prefs
        let history = l.coachHistory
        let records:[Idea] = book.lessons.flatMap { $0.ideas }
        let skills = book.learning?.skills ?? [:]
        func reviewDate(_ idea:Idea) -> Date { skills[idea.skillKey ?? Concept.key(idea.claim)]?.due ?? idea.due }
        let ordered = records.sorted { reviewDate($0) < reviewDate($1) }
        var ideas:[String] = []
        for idea in ordered.prefix(36) {
            let prefix = reviewDate(idea) <= Date() ? "Due: " : ""
            ideas.append("\(prefix)\(idea.claim) because \(idea.because). Evidence: \(idea.evidence)")
        }
        let related = book.lessons.filter { $0.id != l.id && $0.isFromAndroid && !$0.androidEvidence.isEmpty }
        let earlier = related.suffix(5).map { String($0.goal.prefix(150)) + " — " + String($0.androidEvidence.suffix(650)) }
        let previous = l.pages.prefix(l.page).suffix(2).map { $0.typed }.joined(separator:"\n")
        let query = [l.goal,l.focus,sheet.typed,l.thoughts,words].joined(separator:" ")
        let remembered = recallSpeech ? SpeechArchive.context(lines,query:query,current:words) : ""
        let guidance = action.passive ? "" : book.teachingContext(action,plan:schedule,targets:targets)
        let sources = [.diagnose,.start,.daily,.resume].contains(action) ? course.syllabus : ""
        let material = """
        \(guidance)
        Study documents (bounded excerpts): \(sources)
        Goal: \(l.goal)
        Known ideas across lessons: \(ideas)
        Android assessment history (reports only, not proof of mastery). Use this to skip redundant probing and revisit unresolved gaps: \(l.androidEvidence)
        Plan: \(l.plan) Current step: \(l.focus)
        Recent conversation: \(history)
        Prior Android assessments from other lessons, only if relevant: \(earlier)
        Previous typed pages: \(previous)
        Current scratchpad: \(sheet.typed)
        \(Polynomial.check(sheet.typed))
        Reasoning or question: \(l.thoughts)
        Confidence: \(l.confidence)
        Earlier spoken thoughts from this lesson, possibly mistranscribed or tentative: \(remembered)
        In-progress speech: \(voice.transcript)
        New speech: \(words)
        """
        var content:[Object] = [["type":"input_text","text":material]]
        if let image = pad.image() { content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+image]) }
        if action == .diagnose {
            for data in course.sources.filter({$0.study}).flatMap({$0.images}).prefix(4) {
                content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+data.base64EncodedString()])
            }
        }
        let allowNew = !course.quiet && plugins.canOffer(l.id) && action != .observe
        let menu = Array(PluginRules.ranked(plugins.items,for:query).prefix(8))
        var toolHint = action == .observe || plugins.building ? "" : PluginRules.instruction(menu,allowNew:allowNew)
        if !toolHint.isEmpty, let activeTool = plugins.item(plugins.active) {
            toolHint += "\nCurrently open: " + activeTool.current.title + ". You cannot see its controls. Ask for the learner’s prediction or observations. Do not assume results."
        }
        let payload:Object = ["model":account.model,"store":false,"stream":true,"instructions":Doctrine.prompt(prefs,l,action) + (action.passive ? "" : Doctrine.mastery) + toolHint,"input":[["role":"user","content":content]]]
        let submitted = [action.rawValue,l.thoughts,sheet.typed,"Confidence: "+l.confidence].filter { !$0.isEmpty }.joined(separator:"\n")
        job = Task {
            defer {
                if runID == id {
                    busy = false
                    streaming = ""
                    automatic = false
                    if !pendingWords.isEmpty {
                        let next = pendingWords
                        pendingWords = ""
                        send(.voice,words:next)
                    }
                }
            }
            do {
                let token = try await account.token()
                try Task.checkCancellation()
                var req = URLRequest(url:URL(string:"https://api.openai.com/v1/responses")!)
                req.httpMethod = "POST"
                req.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
                req.setValue("application/json",forHTTPHeaderField:"Content-Type")
                req.httpBody = try JSONSerialization.data(withJSONObject:payload)
                req.timeoutInterval = 120
                let (bytes,response) = try await URLSession.shared.bytes(for:req)
                let status = (response as? HTTPURLResponse)?.statusCode ?? 0
                guard status == 200 else {
                    throw Failure(status == 429 ? "Plan limit reached. Pause live feedback and retry later." : "Coach request failed (\(status)). Check your connection and selected model in Settings.")
                }
                var stream = MessageStream()
                var completed = false
                for try await line in bytes.lines {
                    guard runID == id, action != .observe || snapshot == boardChange else { return }
                    guard line.hasPrefix("data:"), let evt = try? object(Data(line.dropFirst(5).utf8)) else { continue }
                    let type = evt["type"] as? String
                    if type == "response.completed" { completed = true; break }
                    if type == "response.output_text.delta", let delta = evt["delta"] as? String {
                        let sentence = stream.feed(delta)
                        if action != .observe {
                            streaming = stream.visible
                            if let sentence, prefs.readAloud, !muted, voice.transcript.isEmpty { voice.speak(sentence,prefs) }
                        }
                    }
                }
                guard completed else { throw Failure("Coach was interrupted. Try again.") }
                let reply = try stream.finish()
                guard runID == id, action != .observe || snapshot == boardChange else { return }
                if reply.message == "SILENT" { return }
                if !toolHint.isEmpty && plugins.offer == nil && !plugins.building && lesson.id == l.id {
                    let proposal = PluginRules.offer(reply,lesson:l.id,menu:menu,all:plugins.items,allowNew:allowNew && plugins.canOffer(l.id))
                    if let proposal, proposal.target == nil || proposal.target != plugins.active || !proposal.reuse {
                        plugins.offer = proposal
                    }
                }
                if !action.passive { lesson.entries.append(Entry(coach:false,text:submitted)) }

                book.accept(reply,action:action,targets:targets)
                if !action.passive && lesson.thoughts == l.thoughts { lesson.thoughts = ""; lesson.confidence = "Unrated" }
                if prefs.readAloud && !muted && voice.transcript.isEmpty {
                    let remainder = action != .observe && reply.message.hasPrefix(stream.spoken) ? String(reply.message.dropFirst(stream.spoken.count)) : reply.message
                    voice.speak(remainder,prefs)
                }
            } catch {
                if runID == id { alert = error.localizedDescription; if action == .observe { book.prefs.live = false } }
            }
        }
    }
}

extension Session {
    func exportTransfer() throws -> Data {
        guard !busy else { throw Failure("Wait for Coach to finish.") }
        flush()
        guard !dirty else { throw Failure("Save failed. Try again.") }
        var packet = StudyTransfer(book)
        for i in packet.book.lessons.indices {
            guard var course = packet.book.lessons[i].course else { continue }
            for j in course.exams.indices where course.exams[j].percent == nil {
                for k in course.exams[j].questions.indices {
                    let answer = course.exams[j].questions[k].answer
                    let p = Pad()
                    p.load(answer)
                    course.exams[j].questions[k].preview = p.image()
                }
            }
            packet.book.lessons[i].course = course
        }
        let data = try JSONEncoder().encode(packet)
        guard data.count <= 100_000_000 else { throw Failure("Notebook exceeds the 100 MB handoff limit. Original preserved.") }
        return data
    }
    func receiveTransfer(_ packet:StudyTransfer) throws {
        guard !busy else { throw Failure("Wait for Coach to finish.") }
        flush()
        guard !dirty else { throw Failure("Save the notebook first.") }
        let next = try packet.checked(against:book)
        guard next.revision != book.revision else { return }
        let backup = storage.local.deletingLastPathComponent().appendingPathComponent("Before-switch-\(UUID().uuidString).json")
        try JSONEncoder().encode(StudyTransfer(book)).write(to:backup,options:[.atomic,.completeFileProtection])
        try storage.save(next)
        stop()
        loading = true
        book = next
        pad.load(sheet)
        loadSpeech()
        loading = false
    }
}
