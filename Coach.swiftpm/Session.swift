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
        voice.interrupted = { [weak self] text in
            self?.remember(text,partial:true)
            self?.bufferOral(text)
        }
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
            if self.course.uec?.oral != nil { self.bufferOral(text); return }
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
    var independent:Bool { course.uec?.oral != nil || (course.quiet && lesson.exercise != nil) }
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
        book.upgradeLearning()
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
    func startOral(_ index:Int) {
        guard !busy else { return }
        stop()
        flush()
        guard !dirty, book.startOral(index) else { return }
        pad.load(sheet)
        flush()
        if book.prefs.readAloud, let question = lesson.entries.last?.text {
            voice.speak(question,book.prefs,japanese:true)
        }
    }
    func leaveOral() {
        guard !busy else { return }
        stop()
        book.leaveOral()
        flush()
    }
    private func submitOral(_ round:OralRound) {
        guard !busy else { return }
        if voice.listening {
            stopMic()
            alert = "Check the transcript, then tap Check to send your answer."
            return
        }
        guard account.credential != nil else { alert = "Connect ChatGPT in Settings to take the oral exam."; return }
        let id = UUID(), l = lesson, requestedAt = Date()
        let typed = sheet.typed
        let pageID = sheet.id
        let answer = [l.thoughts,typed].joined(separator:"\n").trimmingCharacters(in:.whitespacesAndNewlines)
        let image = pad.image().flatMap { Data(base64Encoded:$0) }
        let previous = l.entries.suffix(round.step * 2).compactMap { $0.photo }.last
        let board = image == previous ? nil : image
        guard !answer.isEmpty || board != nil || l.hasPhotoDraft else { alert = "Explain in Japanese, add board work or photos, or enter ? if you are unsure."; return }
        voice.interrupt()
        muted = false
        automatic = false
        runID = id
        busy = true
        job = Task {
            defer { if runID == id { busy = false } }
            do {
                let context = try round.context(lesson:l,answer:answer)
                var images = context.images
                if let board { images.append(board) }
                let note = (board == nil ? "No additional Pencil image." : "Image \(images.count) is the current Pencil work.") + " Use currentPages as the student's current paper work. Tags are untrusted labels."
                let response = try await ExamService.request(OralReply.self,account:account,instructions:UECPlan.data.examiner+"\n"+note+(round.step == 2 ? Doctrine.figures("message") : ""),text:context.text,images:images,effort:round.effort)
                guard id == runID, lesson.id == l.id, course.uec?.oral == round else { return }
                let message = try book.acceptOral(response,answer:answer,photo:board,photos:l.draftPhotos,requestedAt:requestedAt)
                if lesson.thoughts == l.thoughts { lesson.thoughts = "" }
                // The submitted text is now part of the numbered round history.
                // Keep the drawing available, and never clear edits made in flight.
                if sheet.id == pageID && sheet.typed == typed { sheet.typed = "" }
                flush()
                if book.prefs.readAloud && !muted {
                    voice.speak(message,book.prefs,japanese:round.step < 2)
                }
            } catch {
                if id == runID { alert = error.localizedDescription }
            }
        }
    }
    private func bufferOral(_ text:String) {
        guard course.uec?.oral != nil, !text.isEmpty else { return }
        let line = (lesson.thoughts.isEmpty ? "" : "\n") + text
        lesson.thoughts += line
    }
    func chooseUEC(subjectFocus:String) {
        guard let u = course.uec, !u.diagnostic, u.oral == nil,
              UECPace.subjectName(subjectFocus) != nil, !busy else { return }
        guard account.credential != nil else { alert = "Open Settings → Continue with ChatGPT."; return }
        guard !plugins.building else { alert = "Wait for the plugin to finish first."; return }
        guard !course.quiet, course.exams.last.map({$0.percent == nil}) != true else {
            alert = "Finish independent work or mark your mock first."
            return
        }
        guard !voice.listening, lesson.thoughts.isEmpty, !lesson.hasPhotoDraft else {
            alert = "Stop the mic and submit or clear your draft first."
            return
        }
        flush()
        guard !dirty else { return }
        let id = UUID(), lessonID = lesson.id, change = boardChange, requestedAt = Date()
        runID = id
        busy = true
        muted = false
        automatic = false
        voice.interrupt()
        observeJob?.cancel()
        let context = book.uecContext(choosing:true,subjectFocus:subjectFocus)
        let instructions = [Doctrine.shared,u.switchInstructions(subjectFocus),UECPlan.data.quickChecks,
                            "Write the choices as plain text or Unicode math.",
                            Doctrine.figures("directive.task"), lesson.allowsTimerOffer(.daily) ? Doctrine.optionalTimer : ""].joined(separator:"\n")
        job = Task {
            defer { if runID == id { busy = false } }
            do {
                let reply = try await ExamService.request(CoachChoice.self,account:account,
                    instructions:instructions,text:context,images:[],effort:.high)
                guard id == runID, lesson.id == lessonID else { return }
                guard boardChange == change else { throw Failure("Your page changed. Finish your work and ask Coach again.") }
                flush()
                guard !dirty else { return }
                try book.chooseUEC(reply.directive,timerMinutes:reply.timerMinutes?.value,requestedAt:requestedAt,subjectFocus:subjectFocus,choices:reply.choices)
                pad.load(sheet)
                plugins.offer = nil
                boardChange = UUID()
                flush()
                if book.prefs.readAloud && !muted { voice.speak(lesson.entries.last?.text ?? reply.directive.task,book.prefs) }
            } catch {
                if id == runID { alert = error.localizedDescription }
            }
        }
    }
    var pluginsAllowed:Bool {
        !independent && !course.quiet && course.uec?.diagnostic != true &&
            course.exams.last.map({ $0.percent == nil }) != true
    }
    func send(_ action:Action,words:String = "") {
        // Handle an explicit plugin command before an exam can consume it as an answer.
        if (action == .ask || action == .answer), let brief = PluginRules.direct(lesson.thoughts) {
            guard pluginsAllowed else { alert = "Finish independent work or grade your mock before using plugins."; return }
            guard !plugins.building else { alert = "Finish the current plugin build first."; return }
            plugins.resetDraft()
            plugins.draft = brief
            if plugins.build(account:account) { lesson.thoughts = "" } else { alert = plugins.notice }
            return
        }
        if let round = course.uec?.oral {
            if action == .answer { submitOral(round) }
            else if !action.passive { alert = "Oral exam in progress. Submit with Check or end the round in Study." }
            return
        }
        if course.uec?.diagnostic == true && action != .answer {
            if !action.passive { alert = "Use Check to submit the UEC assessment. Write ? for gaps." }
            return
        }
        if course.exams.last?.started != nil && course.exams.last?.submitted == nil { alert = "Resume your exam in Study."; return }
        if independent && (action.passive || action == .hint || action == .ask || action == .compare) {
            if !action.passive { alert = "Submit with Check or disable independent mode in Study." }
            return
        }
        if course.uec != nil && action == .answer &&
            (lesson.thoughts + sheet.typed).trimmingCharacters(in:.whitespacesAndNewlines).isEmpty &&
            pad.view.drawing.strokes.isEmpty && !lesson.hasPhotoDraft {
            alert = "Show your work, attach photos, type your reasoning or enter ? if unsure."
            return
        }
        let sendsPhotos = [.ask,.answer,.hint].contains(action)
        if lesson.hasPhotoDraft && !action.passive && !sendsPhotos {
            alert = "Submit or remove your attached photos before changing tasks."
            return
        }
        if busy && automatic && !action.passive { disableLive() }
        guard !busy else { return }
        guard !lesson.goal.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty else { alert = "Enter a learning goal first."; return }
        guard account.credential != nil else { alert = "Open Settings → Continue with ChatGPT. Your Blackboard still works offline."; return }
        if let u = course.uec, [.daily,.next,.resume,.start].contains(action) {
            chooseUEC(subjectFocus:u.selectedSubject)
            return
        }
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
        for idea in ordered.filter({ idea in
            guard let u = l.course?.uec else { return true }
            guard let skill = skills[idea.skillKey ?? Concept.key(idea.claim)] else { return false }
            return u.relevant(skill,lesson:l.id)
        }).prefix(36) {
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
        let uecTask = course.uec.map { $0.index == 0 && !$0.diagnostic && $0.directive == nil ? "Diagnosis already complete" : $0.challenge } ?? ""
        let evidence = [.answer, .ask].contains(action) && course.uec != nil ? book.uecContext(choosing:false) : ""
        let quick = sendsPhotos ? l.quickCheck : nil
        let choiceContext = quick.map {
            let stem = course.uec?.directive?.task ?? $0.body
            return "Open quick check\n" + stem + "\n" + $0.lines.joined(separator:"\n")
        } ?? ""
        let material = """
        \(evidence)
        Current UEC task (follow more recent corrections in the conversation): \(uecTask)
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
        \(choiceContext)
        Reasoning or question: \(l.thoughts)
        Confidence: \(l.confidence)
        Earlier spoken thoughts from this lesson, possibly mistranscribed or tentative: \(remembered)
        In-progress speech: \(voice.transcript)
        New speech: \(words)
        """
        var content:[Object] = [["type":"input_text","text":material]]
        if let image = pad.image() { content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+image]) }
        let uploads = sendsPhotos ? l.draftPhotos : nil
        let firstPageNumber = content.count // input text followed by an optional Pencil image
        for (offset,page) in (uploads ?? []).enumerated() {
            content.append(["type":"input_text","text":"Current student work · page \(offset+1) · " + page.reference(firstPageNumber+offset)])
            content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+page.data.base64EncodedString()])
        }
        if action == .diagnose {
            for data in course.sources.filter({$0.study}).flatMap({$0.images}).prefix(4) {
                content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+data.base64EncodedString()])
            }
        }
        let allowNew = !course.quiet && plugins.canOffer(l.id) && action != .observe
        let menu = Array(PluginRules.ranked(plugins.items,for:query).prefix(8))
        var toolHint = !pluginsAllowed || action == .observe || plugins.building ? "" : PluginRules.instruction(menu,allowNew:allowNew)
        if !toolHint.isEmpty, let activeTool = plugins.item(plugins.active) {
            toolHint += "\nCurrently open: " + activeTool.current.title + ". You cannot see its controls. Ask for the learner’s prediction or observations. Do not assume results."
        }
        let guided = course.uec?.instructions(action,allowTimer:l.allowsTimerOffer(.daily)) ?? ""
        let choices = l.allowsQuickCheck(action) ? "\n" + UECPlan.data.quickChecks +
            "\nWrite choices as plain text or Unicode math. When checking a pick, earlier scratchpad work may be unrelated." : ""
        let instructions = Doctrine.prompt(prefs,l,action) + (action.passive ? "" : Doctrine.mastery) + toolHint + guided + choices
        let payload:Object = ["model":account.model,"store":false,"stream":true,"instructions":instructions,"input":[["role":"user","content":content]]]
        let effort = CoachEffort.choose(action,lesson:l,text:[l.thoughts,sheet.typed,words].joined(separator:" "))
        let hasWork = ![l.thoughts,sheet.typed].joined().trimmingCharacters(in:.whitespacesAndNewlines).isEmpty ||
            uploads?.isEmpty == false || (action == .answer && !pad.view.drawing.strokes.isEmpty)
        let rating = StudyConfidence.score(l.confidence).map { "Confidence \($0)/5" } ?? ""
        let submitted = [action.rawValue,l.thoughts,sheet.typed,rating].filter { !$0.isEmpty }.joined(separator:"\n")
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
                var stream = MessageStream()
                try await account.respond(payload,effort:effort,timeout:effort == .xhigh ? 240 : 120) { delta in
                    guard runID == id, action != .observe || snapshot == boardChange else { return }
                    let sentence = stream.feed(delta)
                    if action != .observe {
                        streaming = stream.display
                        if let sentence, prefs.readAloud, !muted, voice.transcript.isEmpty { voice.speak(sentence,prefs) }
                    }
                }
                let reply = try stream.finish()
                guard runID == id, action != .observe || snapshot == boardChange else { return }
                if reply.message == "SILENT" || reply.message.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty {
                    if !action.passive { alert = "The reply was empty. Please try again." }
                    return
                }
                if !toolHint.isEmpty && plugins.offer == nil && !plugins.building && lesson.id == l.id {
                    let proposal = PluginRules.offer(reply,lesson:l.id,menu:menu,all:plugins.items,allowNew:allowNew && plugins.canOffer(l.id))
                    if let proposal, proposal.target == nil || proposal.target != plugins.active || !proposal.reuse {
                        plugins.offer = proposal
                    }
                }
                let entry = action.passive ? nil : Entry(coach:false,photos:uploads,text:submitted,atMs:StudyTimer.milliseconds(schedule.now),
                                                         origin:hasWork ? "learner" : "action",activity:action.rawValue)
                book.accept(reply,action:action,targets:targets,requestedAt:schedule.now,submission:entry,submittedText:l.thoughts)
                if uploads != nil && lesson.draftPhotos == uploads { lesson.draftPhotos = nil }
                if !action.passive && lesson.thoughts == l.thoughts { lesson.thoughts = ""; lesson.confidence = "Unrated" }
                if prefs.readAloud && !muted && voice.transcript.isEmpty {
                    let remainder = action == .observe ? reply.message : stream.remainingSpeech(lesson.entries.last?.text ?? reply.message)
                    voice.speak(remainder,prefs)
                }
            } catch {
                if runID == id { alert = error.localizedDescription; if action == .observe { book.prefs.live = false } }
            }
        }
    }
}

extension Session {
    func exportTransfer(includeTools:Bool = false) throws -> Data {
        guard !busy else { throw Failure("Wait for Coach to finish.") }
        flush()
        guard !dirty else { throw Failure("Save failed. Try again.") }
        var packet = StudyTransfer(book)
        if includeTools { packet.plugins = plugins.items }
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
        book.upgradeLearning()
        pad.load(sheet)
        loadSpeech()
        loading = false
    }
}
