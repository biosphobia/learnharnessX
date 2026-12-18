import Foundation

struct CoachDirective:Codable, Equatable {
    let unit:String
    let reason:String
    let minutes:Int
    let task:String
    var topic:SyllabusUnit? { UECPlan.data.syllabus.first { $0.id == unit } }
    var valid:Bool {
        topic != nil && (1...60).contains(minutes) &&
        reason.utf16.count <= 400 && task.utf16.count <= 5000 &&
        !reason.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty &&
        !task.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
    }
}
// A malformed optional follow-up never erases a useful explanation or a saved attempt.
struct ProposedStep:Decodable {
    let value:CoachDirective?
    init(from decoder:Decoder) throws {
        let step = try? CoachDirective(from:decoder)
        value = step?.valid == true ? step : nil
    }
}

struct CoachChoice:Decodable {
    let directive:CoachDirective
    var timerMinutes:SuggestedMinutes?
}
struct UnitCheck:Decodable {
    let unit:String
    let result:String
    let evidence:String
}
extension UnitCheck {
    // An optional, malformed coverage note must not discard valid teaching feedback.
    enum CodingKeys:String,CodingKey { case unit, result, evidence }
    init(from decoder:Decoder) throws {
        let c = try? decoder.container(keyedBy:CodingKeys.self)
        unit = (try? c?.decode(String.self,forKey:.unit)) ?? ""
        result = (try? c?.decode(String.self,forKey:.result)) ?? ""
        evidence = (try? c?.decode(String.self,forKey:.evidence)) ?? ""
    }
}
struct UnitRecord:Codable {
    let result:String
    let at:Double // Unix milliseconds in both clients, independent of Swift's Codable Date format.
    let passes:Int
    let evidence:String
    var valid:Bool {
        ["independent","assisted","miss"].contains(result) && at.isFinite && at >= 0 &&
        (result == "independent" ? passes > 0 : passes == 0) &&
        evidence.utf16.count <= 300 && !evidence.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty
    }
    var label:String {
        if result == "independent" { return passes > 1 ? "Repeated independently" : "First independent pass" }
        return result == "assisted" ? "With help" : "Gap"
    }
}
struct UECProgress: Codable {
    var index = 0
    var checked:[Int] = []
    var seen:[Int] = []
    var oral:OralRound?
    var directive:CoachDirective?
    var subjectFocus:String?
    var selectedSubject:String { subjectFocus ?? directive.map { String($0.unit.prefix(1)) } ?? "M" }
    var subjectName:String { UECPace.subjectName(selectedSubject) ?? "Math" }
    // The first assessment and manually opened references may span several subjects.
    var checkingReference:Bool { directive == nil && (diagnostic || index != 0) }

    func eligible(_ unit:String, subject:String? = nil) -> Bool {
        let selected = subject ?? selectedSubject
        return selected == "auto" || unit.hasPrefix(selected)
    }

    func followUp(_ reply:Reply, action:Action) -> CoachDirective? {
        guard action == .answer || (action == .ask && reply.redirect == true && !diagnostic),
              let d = reply.directive?.value, eligible(d.unit) else { return nil }
        return d
    }
    var coverage:[String:UnitRecord] = [:]
    var row:UECLesson { UECPlan.data.rows[index] }
    var reference:Int { directive?.topic?.row ?? index }
    var diagnostic:Bool { !checked.contains(0) }
    var challenge:String {
        if let d = directive { return d.task + "\n\n" + d.reason + " · \(d.minutes) min" }
        return "UEC · "+row.date+" · "+row.title+"\n\n"+row.question+"\n\n"+row.partner
    }
    private static let unitBySkill = Dictionary(
        UECPlan.data.syllabus.map { (Concept.key($0.title), $0.id) }, uniquingKeysWith:{ first, _ in first }
    )
    func relevant(_ skill:Concept, lesson:UUID, subject:String? = nil) -> Bool {
        let key = subject ?? selectedSubject
        if key == "auto" || (subject == nil && checkingReference) { return true }
        if let unit = Self.unitBySkill[skill.id] {
            return eligible(unit,subject:key)
        }
        guard let latest = skill.history.last, latest.lesson == lesson else { return false }
        return latest.method.hasPrefix("Coach · "+key)
    }

    func scope(_ requested:String? = nil) -> String {
        let key = requested ?? selectedSubject
        guard key != "auto" else {
            return "Automatic focus. Choose from all subjects for new tasks. Always return from a related question to the current step."
        }
        let name = UECPace.subjectName(key) ?? "Math"
        return "Subject focus: \(name). Use only \(name) units (IDs starting with \(key)) for new tasks. Only the subject picker can change this. A related example or question is a brief detour. Return to the same task afterward. Do not switch subjects for review, urgency, old plans or prior messages. Follow the learner’s pace and requested angle."
    }

    private func subjectNotes(_ key:String) -> String {
        let specific:String
        switch key {
        case "P": specific = "Cover 物理基礎 and 物理. From a physical prediction, build a diagram, equation, units check and limiting case. Teach supporting math inside the problem."
        case "I": specific = "Cover 情報Ⅰ, including algorithm traces, boundary cases, data interpretation and unfamiliar variants."
        case "J": specific = "Train Japanese reading and 小論文. Require textual evidence before opinion. Check thesis, evidence, counterarguments, structure, register and particles. Request one targeted rewrite before a model answer."
        default: specific = "Cover 数学Ⅰ・Ⅱ・Ⅲ・A, B 数列 only, C ベクトル and 平面上の曲線と複素数平面 only. Build from secants to limits and calculus as needed. Include proof, graphs and unfamiliar combinations. Exclude B statistical inference."
        }
        return "UEC 電気通信大学 私費外国人留学生選抜, 25 February 2027. " + specific +
        " Coach in plain English with Japanese exam wording. Teach Japanese terms and logically justified written answers. Separate language and conceptual errors. Never invent a score, paper or official rubric."
    }

    private static let decisions = """
    Use prerequisites, checked evidence, delayed retrieval, confidence and remaining time. Repair the earliest gap before advancing. Challenge a confident error with a prediction. For a novice demonstrate one example and fade help on a new case. Skip routine drill after transfer and retest after a delay. Keep review within the chosen subject. Never leak a reserved problem. Leave Feb 24 light. When the time budget is exhausted, offer a short optional step for next time.
    """
    private func proposal(_ key:String) -> String {
        let example = (key == "auto" ? "M" : key)+"1"
        return """
        "directive":{"unit":"\(example)","reason":"Why this step, from evidence or a gap","minutes":8,"task":"One precise self-contained request"}
        Use an eligible syllabus ID. Choose 1–60 whole minutes within the available study time. Keep reason under 400 characters and task under 5000, usually much shorter. Do not reveal the answer or method for a cold test.
        """
    }
    func switchInstructions(_ key:String) -> String {
        if key == "auto" {
            let plan = UECPlan.data
            return [plan.coach,plan.budget,plan.adaptive,scope(key)].joined(separator:"\n")
        }
        return [subjectNotes(key),scope(key),Self.decisions,
                "Choose one step based on the learner's progress in this subject. Do not grade or restart the assessment. Return only a JSON object containing",proposal(key)].joined(separator:"\n")
    }

    func instructions(_ action:Action, allowTimer:Bool = false) -> String {
        if action.passive { return "\n" + scope() }
        let plan = UECPlan.data
        var parts = [diagnostic || selectedSubject == "auto" ? plan.coach + "\n" + plan.budget : subjectNotes(selectedSubject),scope()]
        if diagnostic {
            parts.append("Check all eight initial probes across subjects. Respect intentionally deferred work. Begin the follow-up in Math.")
        } else if checkingReference {
            parts.append("Check the chosen reference as written even if it spans subjects. Return to the selected subject for the follow-up.")
        } else {
            parts.append("Assessment complete. Follow the latest unresolved step. Calendar dates are reference material only.")
        }
        if action == .answer {
            let example = (selectedSubject == "auto" ? "M" : selectedSubject)+"1"
            parts.append(plan.unitCheck.replacingOccurrences(of:"Omit directive.",with:"").replacingOccurrences(of:"M1",with:example))
            parts.append(Self.decisions)
            parts.append("In this same reply include one next step or correction. Put the explanation in message first. Put the new question only in directive.task. The app appends it. Do not ask the learner to navigate or press Continue. Never credit the new task. Add a sibling field")
            parts.append(proposal(selectedSubject))
            if allowTimer { parts.append(Doctrine.optionalTimer) }
        } else if action == .ask {
            parts.append("Answer the question directly without grading, then reconnect to the unresolved step. Omit directive and redirect for ordinary questions, including related examples. Only if the learner explicitly asks to change tasks or move on within this subject, set \"redirect\":true and include the new task only in the following sibling field")
            parts.append(proposal(selectedSubject))
        } else if action == .hint { parts.append("Give a small hint on this step. No assessment or new task.") }
        return "\n"+parts.joined(separator:"\n")
    }
    init() {}
    enum CodingKeys: CodingKey { case index, checked, seen, oral, directive, coverage, subjectFocus }
    init(from decoder:Decoder) throws {
        let c = try decoder.container(keyedBy:CodingKeys.self)
        index = try c.decode(Int.self,forKey:.index)
        checked = try c.decode([Int].self,forKey:.checked)
        seen = try c.decode([Int].self,forKey:.seen)
        oral = try c.decodeIfPresent(OralRound.self,forKey:.oral)
        directive = try c.decodeIfPresent(CoachDirective.self,forKey:.directive)
        subjectFocus = try c.decodeIfPresent(String.self,forKey:.subjectFocus)
        coverage = try c.decodeIfPresent([String:UnitRecord].self,forKey:.coverage) ?? [:]
        if let r = oral {
            guard !diagnostic, UECPlan.data.oral.indices.contains(r.index), (0...2).contains(r.step) else {
                throw Failure("Invalid oral round.")
            }
        }
        let valid = UECPlan.data.rows.indices
        guard valid.contains(index),checked.count <= 71,seen.count <= 71,
              (checked + seen).allSatisfy({valid.contains($0)}) else { throw Failure("Invalid UEC progress.") }
        let ids = Set(UECPlan.data.syllabus.map{$0.id})
        guard UECPace.subjectName(selectedSubject) != nil,
              directive.map({!diagnostic && $0.valid && eligible($0.unit)}) ?? true,
              coverage.allSatisfy({ids.contains($0.key) && $0.value.valid}) else { throw Failure("Invalid Coach lesson or syllabus evidence.") }
    }
    @discardableResult mutating func record(_ checks:[UnitCheck], assisted:Bool, now:Date) -> Set<String> {
        let ids = Set(UECPlan.data.syllabus.map{$0.id})
        var used = Set<String>()
        let at = floor(now.timeIntervalSince1970 * 1000)
        for check in checks.prefix(8) {
            guard ids.contains(check.unit), !used.contains(check.unit) else { continue }
            let result = assisted && check.result == "independent" ? "assisted" : check.result
            let previous = coverage[check.unit]
            guard (previous?.at ?? 0) <= at else { continue }
            var passes = result == "independent" ? 1 : 0
            if passes == 1, let previous, previous.result == "independent" {
                let delayed = at - previous.at >= 86_400_000
                passes = min(previous.passes,9_007_199_254_740_990) + (delayed ? 1 : 0)
            }
            let evidence = check.evidence.trimmingCharacters(in:.whitespacesAndNewlines)
            let record = UnitRecord(result:result,at:at,passes:passes,evidence:evidence)
            if record.valid {
                coverage[check.unit] = record
                used.insert(check.unit)
            }
        }
        return used
    }
}

// This is a workload estimate, never a ranking of lessons. Coach receives the whole graph.
struct UECPace {
    static let timed = [55,56,59,65,66,67]
    static let subjects = [("M","Math"),("P","Physics"),("I","Informatics"),("J","Japanese")]
    static func subjectName(_ key:String) -> String? {
        key == "auto" ? "Mixed" : subjects.first { $0.0 == key }?.1
    }
    static func activity(_ key:String) -> String {
        key == "auto" ? "Automatic focus" : "Study " + (subjectName(key) ?? "Math")
    }
    static var jst:Calendar {
        var calendar = Calendar(identifier:.gregorian)
        calendar.timeZone = TimeZone(identifier:"Asia/Tokyo")!
        return calendar
    }
    static func dateString(_ now:Date) -> String {
        let formatter = StudyTransfer.calendarDate
        formatter.timeZone = jst.timeZone
        return formatter.string(from:now)
    }
    static func sealed(_ index:Int,now:Date = Date()) -> Bool {
        (index == 65 || index == 66) && dateString(now) < UECPlan.data.rows[index].date
    }
    let today:String
    let days:Int
    let capacity:Int
    let remaining:Int
    let minutes:Int
    let firstPass:Int
    let repeated:Int
    let subjectSummary:[String]
    let neglected:[String]
    let reserved:Int?
    let forecast:String
    init(_ book:Notebook, now:Date = Date()) {
        let course = book.lessons[book.active].course ?? Course()
        let progress = course.uec ?? UECProgress()
        let settings = course.settings
        let calendar = Self.jst
        let date = Self.dateString(now)
        today = date
        reserved = Self.timed.first { UECPlan.data.rows[$0].date == date }
        let start = calendar.startOfDay(for:now)
        let exam = calendar.date(from:DateComponents(year:2027,month:2,day:25))!
        let count = max(0,calendar.dateComponents([.day],from:start,to:exam).day ?? 0)
        days = count
        let spent = (book.learning?.work ?? []).filter { calendar.isDate($0.day,inSameDayAs:now) }.reduce(0){$0 + $1.seconds}/60
        var budget = 0, left = 0, ordinaryDays = 0
        let formatter = StudyTransfer.calendarDate
        formatter.timeZone = calendar.timeZone
        for offset in 0..<min(count,3650) {
            guard let day = calendar.date(byAdding:.day,value:offset,to:start) else { continue }
            let allowance = calendar.isDateInWeekend(day) ? settings.weekend : settings.weekday
            let free = max(0,allowance - (offset == 0 ? spent : 0))
            if offset == 0 { left = free }
            let key = formatter.string(from:day)
            if key == "2027-02-24" { continue }
            let timed = Self.timed.first { UECPlan.data.rows[$0].date == key }
            let reserve = timed.map { [59,67].contains($0) ? 75 : 120 } ?? 0
            if timed == nil { ordinaryDays += 1 }
            budget += max(0,free - reserve)
        }
        minutes = left
        capacity = budget * 7 / 10
        let units = UECPlan.data.syllabus
        remaining = units.reduce(0) { total,unit in
            let record = progress.coverage[unit.id]
            if record?.result == "independent" { return total }
            return total + (record?.result == "assisted" ? (unit.minutes+1)/2 : unit.minutes)
        }
        firstPass = progress.coverage.values.filter{$0.passes > 0}.count
        repeated = progress.coverage.values.filter{$0.passes > 1}.count
        subjectSummary = Self.subjects.map { prefix,name in
            let group = units.filter{$0.id.hasPrefix(prefix)}
            let pending = group.filter{(progress.coverage[$0.id]?.passes ?? 0) == 0}
            let remaining = pending.reduce(0) { $0 + (progress.coverage[$1.id]?.result == "assisted" ? ($1.minutes+1)/2 : $1.minutes) }
            return "\(name) · \(pending.count)/\(group.count) still need independent evidence · ~\(remaining) min"
        }
        let activeID = book.lessons[book.active].id
        let first = book.learning?.work.filter { $0.lesson == activeID }.map { $0.day }.min() ?? now
        let cutoffDay = calendar.date(byAdding:.day,value:-4,to:start) ?? start
        neglected = Self.subjects.compactMap { prefix,name in
            let group = units.filter{$0.id.hasPrefix(prefix)}
            guard group.contains(where:{ (progress.coverage[$0.id]?.passes ?? 0) == 0 }) else { return nil }
            let millis = group.compactMap { progress.coverage[$0.id]?.at }.max()
            let last = millis.map { Date(timeIntervalSince1970:$0/1000) } ?? first
            return calendar.startOfDay(for:last) <= cutoffDay ? name : nil
        }
        if days == 0 { forecast = "UEC exam date reached" }
        else if remaining > capacity {
            let gap = remaining-capacity
            let extra = Int(ceil(Double(gap)/0.7/Double(max(1,ordinaryDays))))
            forecast = "Coverage at risk · about \(gap) focused minutes short." +
                (ordinaryDays > 0 ? " Budget about \(extra) extra minutes per regular day." : " Protect timed work and repair the largest gaps.")
        }
        else { forecast = "Estimated cushion · \(capacity-remaining) focused minutes" }
    }
}

extension Lesson {
    mutating func loadUEC(_ index:Int,now:Date = Date()) {
        var c = course ?? Course()
        var u = c.uec ?? UECProgress()
        guard !hasPhotoDraft, u.oral == nil, UECPlan.data.rows.indices.contains(index), !UECPace.sealed(index,now:now), index == 0 || !u.diagnostic else { return }
        let firstAssessment = c.uec == nil && index == 0 && c.timer?.active == nil
        if c.uec == nil {
            goal = UECPlan.data.goal
            c.settings = GoalSettings(date:StudyTransfer.calendarDate.date(from:"2027-02-25"),target:78,weekday:60,weekend:60,reviewPercent:20)
        }
        // Explicit references temporarily take precedence over a subject lock.
        if !u.diagnostic { u.subjectFocus = u.selectedSubject }
        u.directive = nil
        u.index = index
        plan = []
        confidence = "Unrated"
        c.uec = u
        c.quiet = u.diagnostic
        course = c
        phase = u.diagnostic ? .probe : .teach
        focus = u.row.title
        exercise = Exercise(targets:[],start:now,review:false,method:"UEC "+String(index+1))
        assisted = u.seen.contains(index)
        entries.append(Entry(coach:true,text:u.challenge,atMs:StudyTimer.milliseconds(now),origin:"prompt",
                             activity:index == 0 ? "UEC assessment" : "UEC practice",timerMinutes:firstAssessment ? 25 : nil,
                             studyTopics:[u.row.title]))
    }
}

extension Lesson {
    mutating func upgradeUEC() {
        guard var u = course?.uec, goal == "UEC 前期 · 380+/500 · Math, Physics, Informatics, English" else { return }
        goal = UECPlan.data.goal
        if course?.settings.target == 76 { course?.settings.target = 78 }
        let mocks = [59,67]
        let old = u.checked.filter { mocks.contains($0) }
        if !old.isEmpty {
            let dates = old.map { UECPlan.data.rows[$0].date }.joined(separator:", ")
            entries.append(Entry(coach:true,text:"Previous language practice checked on "+dates+". The new Japanese mocks need separate attempts.",origin:"system",activity:"Course update"))
        }
        u.checked.removeAll { mocks.contains($0) }
        u.seen.removeAll { mocks.contains($0) }
        course?.uec = u
        if (u.index == 0 && u.diagnostic) || mocks.contains(u.index) {
            focus = u.row.title
            entries.append(Entry(coach:true,text:u.challenge,origin:"prompt",activity:"Course update"))
        }
    }
}

struct OralRound:Codable, Equatable {
    let index:Int
    var step = 0
    static let skillKeys:Set<String> = Set(UECPlan.data.oral.indices.map { OralRound(index:$0).key })
    var task:OralTask { UECPlan.data.oral[index] }
    var method:String { "Oral \(index + 1)" }
    var name:String { method + " · " + task.subject }
    var key:String { Concept.key(name) }
    var effort:CoachEffort { step == 2 ? .xhigh : .high }
    var stage:String { ["Explain","Defend","Adapt"][step] }
    func question(review:Bool) -> String {
        review ? task.question + "\n\n再挑戦 · " + task.retry : task.question
    }
    func context(lesson:Lesson,answer:String) throws -> (text:String, images:[Data]) {
        var images = [Data]()
        func attach(_ photos:[TaggedPhoto]?) -> [String] {
            (photos ?? []).map { page in
                images.append(page.data)
                return page.reference(images.count)
            }
        }
        let dialogue = lesson.entries.suffix(2 * step + 1).map { e -> [String:Any] in
            var line:[String:Any] = ["speaker":e.coach ? "Examiner" : "Student","text":e.text]
            if let image = e.photo {
                images.append(image)
                line["image"] = String(images.count)
            }
            line["pages"] = attach(e.photos)
            return line
        }
        let review = lesson.exercise?.review == true
        let body:[String:Any] = [
            "step":step, "subject":task.subject, "question":question(review:review),
            "review":review, "why":task.why, "change":task.change, "key":task.key,
            "recent":dialogue, "answer":answer,
            "currentPages":attach(lesson.draftPhotos),
            "timing":lesson.course?.timer?.coachContext() ?? ""
        ]
        let text = String(decoding:try JSONSerialization.data(withJSONObject:body),as:UTF8.self)
        return (text,images)
    }
}

struct OralReply:Decodable {
    var message:String
    var scores:[Int]?
}

extension Notebook {
    func dueOral(now:Date = Date()) -> [OralRound] {
        guard let data = learning else { return [] }
        return UECPlan.data.oral.indices.compactMap { i -> (OralRound,Int,Date)? in
            let r = OralRound(index:i)
            guard let due = data.skills[r.key]?.due, due <= now else { return nil }
            return (r,data.skills[r.key]?.history.last?.success == false ? 0 : 1,due)
        }.sorted { ($0.1,$0.2,$0.0.index) < ($1.1,$1.2,$1.0.index) }.map { $0.0 }
    }

    @discardableResult mutating func startOral(_ index:Int,now:Date = Date()) -> Bool {
        guard UECPlan.data.oral.indices.contains(index), lessons[active].thoughts.isEmpty, !lessons[active].hasPhotoDraft,
              let course = lessons[active].course,
              let progress = course.uec, !course.quiet, !progress.diagnostic, progress.oral == nil,
              course.exams.last.map({$0.percent == nil}) != true else { return false }
        let r = OralRound(index:index)
        let review = learning?.skills[r.key]?.history.isEmpty == false
        var l = lessons[active]
        l.pages.append(SheetData())
        l.page = l.pages.count - 1
        l.course?.uec?.oral = r
        l.course?.quiet = true
        l.assisted = false
        l.exercise = Exercise(targets:[],start:now,review:review,method:r.method)
        l.entries.append(Entry(coach:true,text:r.question(review:review),atMs:StudyTimer.milliseconds(now),origin:"prompt",activity:"Oral exam",studyTopics:[r.name]))
        lessons[active] = l
        return true
    }

    mutating func leaveOral() {
        var l = lessons[active]
        guard l.course?.uec?.oral != nil else { return }
        l.course?.uec?.oral = nil
        l.course?.quiet = false
        l.assisted = false
        l.exercise = nil
        l.entries.append(Entry(coach:true,text:"Round ended without a grade. Return to Study for the written question or another oral round.",atMs:StudyTimer.milliseconds(Date()),origin:"system",activity:"Oral exam"))
        lessons[active] = l
    }

    // A single independent assessment spans all three answers. Never count
    // the intermediate checks or an invalid response as written progress.
    @discardableResult mutating func acceptOral(_ reply:OralReply,answer:String,photo:Data?,photos:[TaggedPhoto]? = nil,now:Date = Date(),requestedAt:Date? = nil) throws -> String {
        var l = lessons[active]
        guard var c = l.course, var r = c.uec?.oral else { throw Failure("No active oral round.") }
        var message = reply.message.trimmingCharacters(in:.whitespacesAndNewlines)
        guard message.utf16.count <= 12000, reply.scores.map({ $0.count == 5 && $0.allSatisfy({(0...2).contains($0)}) }) ?? true else {
            throw Failure("The examiner returned an invalid reply. Your work is still here. Tap Check again.")
        }
        let fallback = message.isEmpty || message == "SILENT"
        let grading = r.step == 2
        if r.step < 2 {
            if fallback { message = r.step == 0 ? r.task.why : r.task.change }
            r.step += 1
            c.uec?.oral = r
        } else {
            guard !message.isEmpty, message != "SILENT", let scores = reply.scores else {
                throw Failure("The examiner returned an incomplete grade. Your work is still here. Tap Check again.")
            }
            let skills = scores.prefix(4)
            let result = skills.contains(0) ? "miss" : (skills.contains(1) ? "assisted" : "independent")
            let labels = ["Concept","Method","Accuracy","Transfer","Japanese clarity"]
            let marks = zip(labels,scores).map { "\($0.0) \($0.1)/2" }.joined(separator:" · ")
            let evidence = marks + "\n" + message
            let check = Judgment(name:r.name,result:result,dimensions:["meaning","execution","transfer"],evidence:evidence)
            var data = learning ?? Learning()
            data.assess([check],lesson:&l,course:&c,now:requestedAt ?? now)
            data.skills[r.key]?.minutes = 8
            learning = data
            c.uec?.oral = nil
            c.quiet = false
            l.assisted = false
            l.exercise = nil
            message = evidence
        }
        l.course = c
        let stamp = StudyTimer.milliseconds(now)
        l.entries.append(Entry(coach:false,photo:photo,photos:photos,text:answer,atMs:StudyTimer.milliseconds(requestedAt ?? now),origin:"learner",activity:"Oral check"))
        if l.draftPhotos == photos { l.draftPhotos = nil }
        l.entries.append(Entry(coach:true,text:message,atMs:stamp,origin:fallback ? "prompt" : "coach",
                               activity:grading ? "Oral grade" : "Oral follow-up", studyTopics:[r.name]))
        lessons[active] = l
        return message
    }
}

extension Notebook {
    // Passed as input data, never interpolated into system instructions.
    func uecContext(choosing:Bool, now:Date = Date(), subjectFocus:String? = nil) -> String {
        let l = lessons[active]
        guard let c = l.course, let progress = c.uec else { return "" }
        let pace = UECPace(self,now:now)
        let plan = UECPlan.data
        let selected = subjectFocus ?? progress.selectedSubject
        let switching = choosing && subjectFocus != nil
        let mixed = selected == "auto" || (!choosing && progress.checkingReference)
        let prior = switching ? "none" : progress.directive?.unit ?? "none"
        let graph = plan.syllabus.filter { unit in
            mixed || progress.eligible(unit.id,subject:selected)
        }.map { unit -> String in
            let needs = unit.needs.filter { mixed || progress.eligible($0,subject:selected) }
            let label = "\(unit.id) \(unit.title) | needs \(needs.joined(separator:",")) | \(unit.minutes)m"
            guard let record = progress.coverage[unit.id] else { return label + " | unknown" }
            let date = UECPace.dateString(Date(timeIntervalSince1970:record.at/1000))
            return label + " | \(date) \(record.result) x\(record.passes) \(record.evidence)"
        }
        let reserve = UECPace.timed.map { plan.rows[$0].date + " " + plan.rows[$0].title }
        let oral = (learning?.skills ?? [:]).values.filter { OralRound.skillKeys.contains($0.id) }
            .compactMap { $0.history.last }.sorted { $0.date > $1.date }.prefix(6).map {
                "\(UECPace.dateString($0.date)) \($0.method) \($0.result) \($0.evidence.prefix(300))"
            }
        let summary = mixed ? pace.subjectSummary : pace.subjectSummary.filter { $0.hasPrefix(UECPace.subjectName(selected) ?? "Math") }
        let global = mixed ? "Other priorities \(pace.neglected). Reserved dates \(reserve). Oral evidence \(oral)." : ""
        let context = """
        JST \(pace.today), \(pace.days) study days left until 2027-02-25. Time remaining today \(pace.minutes) min. Weekday \(c.settings.weekday), weekend \(c.settings.weekend) min.
        First-pass estimate \(pace.remaining) min vs focused capacity \(pace.capacity) min. \(pace.forecast). \(summary.joined(separator:", ")).
        Subject \(selected). Active unit \(prior). \(global) 2027-02-24 is light recall only.
        Syllabus with prerequisites and independent pass counts
        \(graph.joined(separator:"\n"))
        """
        if !choosing { return context }
        let schedule = DailyPlan(self,now:now)
        let recent = (learning?.skills ?? [:]).values.compactMap { skill -> String? in
            guard let a = skill.history.last, a.lesson == l.id, progress.relevant(skill,lesson:l.id,subject:selected) else { return nil }
            return "\(UECPace.dateString(a.date)) \(skill.name) \(a.method) \(a.result) \(a.seconds)s incl pauses, confidence \(a.confidence), delayed \(a.delayed). \(a.evidence.prefix(140))"
        }.sorted(by:>).prefix(18)
        return """
        \(context)
        Goal \(l.goal). Tone \(prefs.personality).
        Recent evidence, due skills and exam feedback. Generic estimates are secondary to the UEC forecast above.
        \(teachingContext(.daily,plan:schedule,targets:[],subjectFocus:selected))
        Recent checks \(Array(recent))
        Previously attempted references (no automatic credit) \(mixed ? progress.checked.map{plan.rows[$0].title} : [])
        Previous task \(switching ? "subject changed" : progress.directive?.task ?? "see history")
        \(switching ? "" : l.coachHistory)
        Study material excerpts \(c.syllabus.prefix(18000))
        """
    }

    mutating func chooseUEC(_ d:CoachDirective,now:Date = Date(), timerMinutes:Int? = nil, requestedAt:Date? = nil, subjectFocus:String? = nil) throws {
        var l = lessons[active]
        guard let c = l.course, let u = c.uec, !u.diagnostic, !c.quiet, u.oral == nil,
              c.exams.last.map({$0.percent == nil}) != true, l.thoughts.isEmpty, !l.hasPhotoDraft else {
            throw Failure("Finish the current task before asking Coach for another lesson.")
        }
        guard d.valid, let unit = d.topic else { throw Failure("Coach returned an incomplete lesson. Please retry.") }
        let selected = subjectFocus ?? u.selectedSubject
        guard UECPace.subjectName(selected) != nil, u.eligible(d.unit,subject:selected) else {
            throw Failure("Coach offered a task outside this subject. Your current work is unchanged. Try selecting the subject again.")
        }
        l.course?.uec?.subjectFocus = selected
        l.course?.uec?.directive = d
        l.phase = .teach
        l.focus = unit.title
        l.plan = []
        l.assisted = false
        l.confidence = "Unrated"
        l.exercise = Exercise(targets:[],start:now,review:(u.coverage[unit.id]?.passes ?? 0) > 0,method:"Coach · "+unit.id)
        l.pages.append(SheetData())
        l.page = l.pages.count-1
        let stamp = StudyTimer.milliseconds(now)
        let target = timerMinutes.flatMap { l.allowsTimerOffer(.daily) && (1...d.minutes).contains($0) ? $0 : nil }
        let action = UECPace.activity(selected)
        l.entries.append(Entry(coach:false,text:action,atMs:StudyTimer.milliseconds(requestedAt ?? now),origin:"action",activity:action))
        l.entries.append(Entry(coach:true,text:d.task,atMs:stamp,origin:"coach",activity:action,timerMinutes:target,studyTopics:[unit.title]))
        lessons[active] = l
    }
}
