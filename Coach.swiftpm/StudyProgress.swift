import Foundation

/// A read-only view of notebook evidence. One study block may produce several
/// checks. Only the block contributes time, never the checks or stopwatch.
struct StudyProgress {
    enum Span: Int, CaseIterable {
        case today = 1, week = 7, month = 28, all = 0
        var label: String {
            switch self {
            case .today: return "Today"
            case .week: return "7 days"
            case .month: return "28 days"
            case .all: return "All time"
            }
        }
    }

    struct Event {
        enum Kind {
            case work(Int, Bool)
            case check(String, Attempt)
            case conversation(Entry, Int)
            case exam(String, Int?, Int)
            case timer(TimerRun, Double)
        }
        let date: Date
        let course: String
        let kind: Kind
    }

    struct Counts {
        var activeDays = 0
        var seconds = 0, review = 0, blocks = 0
        var checks = 0, independent = 0, helped = 0, delayed = 0, retained = 0
        var replies = 0, learner = 0, prompts = 0, actions = 0, photos = 0
        var exams = 0, scores: [Int] = []
        var sessions = 0, timerMS = 0.0, marks = 0, offers = 0, accepted = 0
        var topics = Set<String>(), assigned = Set<String>()
        var replyTypes: [String:Int] = [:]
        var mastered = 0
        var recovered: [String] = []

        var studied: Bool { seconds > 0 || checks + learner + exams + marks > 0 || timerMS > 0 }
        var accuracy: Int? { checks > 0 ? independent * 100 / checks : nil }
        var recall: Int? { delayed > 0 ? retained * 100 / delayed : nil }
        var average: Int? { scores.isEmpty ? nil : scores.reduce(0,+) / scores.count }

        mutating func add(_ event: Event) {
            switch event.kind {
            case let .work(elapsed, isReview):
                blocks += 1
                seconds += min(Int.max - seconds, elapsed)
                if isReview { review += min(Int.max - review, elapsed) }
            case let .check(name, a):
                topics.insert(name)
                checks += 1
                if a.success { independent += 1 }
                if a.result == "assisted" { helped += 1 }
                if a.delayed {
                    delayed += 1
                    if a.success { retained += 1 }
                }
            case let .conversation(entry, count):
                assigned.formUnion(entry.studyTopics ?? [])
                if entry.timerMinutes != nil { offers += 1 }
                if entry.timerChoice == "started" { accepted += 1 }
                photos += count
                switch entry.origin {
                case "coach":
                    replies += 1
                    if let activity = entry.activity, !activity.isEmpty { replyTypes[activity, default: 0] += 1 }
                case "learner": learner += 1
                case "prompt": prompts += 1
                case "action": actions += 1
                default: break
                }
            case let .exam(_, score, count):
                exams += 1
                photos += count
                if let score { scores.append(score) }
            case let .timer(run, duration):
                sessions += 1
                timerMS += duration
                marks += run.marks.count
            }
        }
    }

    struct Day: Identifiable {
        let date: Date
        var id: Date { date }
        var events: [Event]
        var counts: Counts
        var courses: [String] { Set(events.map(\.course)).sorted() }
    }

    let span: Span
    let current: Counts
    let previous: Counts?
    let days: [Day]
    let chart: [Day]
    let streak: Int
    let best: Int
    let undated: Int
    let undatedCoachSide: Int
    let undatedPhotos: Int

    init(_ book: Notebook, span: Span = .week, only: UUID? = nil,
         now: Date = Date(), calendar: Calendar = .current) {
        self.span = span
        let today = calendar.startOfDay(for: now)
        func shifted(_ date: Date, _ by: Int) -> Date {
            calendar.date(byAdding: .day, value: by, to: date) ?? date
        }
        let start = span == .all ? Date.distantPast : shifted(today, 1 - span.rawValue)
        let prior = span == .all ? Date.distantPast : shifted(start, -span.rawValue)
        let end = shifted(today, 1)
        let study = book.learning ?? Learning()
        var titles: [UUID:String] = [:]
        for lesson in book.lessons {
            titles[lesson.id] = lesson.course?.uec != nil ? "UEC" : (lesson.goal.isEmpty ? (lesson.androidTitle ?? "Study") : lesson.goal)
        }
        var grouped: [Date:[Event]] = [:]
        var unknown = 0, oldCoachSide = 0, oldPhotos = 0
        func log(_ id: UUID, _ date: Date, _ kind: Event.Kind) {
            guard only == nil || only == id, date < end else { return }
            grouped[calendar.startOfDay(for: date), default: []].append(
                Event(date: date, course: titles[id] ?? "Study", kind: kind))
        }
        for block in study.work {
            log(block.lesson, block.day, .work(max(0, block.seconds), block.review))
        }
        for skill in study.skills.values {
            for a in skill.history { log(a.lesson, a.date, .check(skill.name, a)) }
        }
        for lesson in book.lessons where only == nil || lesson.id == only {
            for e in lesson.entries {
                let count = (e.photos?.count ?? 0) + (e.photo == nil ? 0 : 1)
                guard let stamp = e.atMs else {
                    unknown += 1
                    if e.coach { oldCoachSide += 1 }
                    oldPhotos += count
                    continue
                }
                log(lesson.id, Date(timeIntervalSince1970: stamp / 1000),
                    .conversation(e, count))
            }
            for run in lesson.course?.timer?.runs ?? [] {
                log(lesson.id, run.startDate, .timer(run, run.duration(now)))
            }
            for exam in lesson.course?.exams ?? [] {
                guard let end = exam.submitted else { continue }
                let count = exam.questions.reduce(0) { total, q in
                    total + (q.photos?.count ?? 0) + (q.photo == nil ? 0 : 1)
                }
                log(lesson.id, end, .exam(exam.title, exam.percent, count))
            }
        }
        undated = unknown
        undatedCoachSide = oldCoachSide
        undatedPhotos = oldPhotos
        var total = Counts(), before = Counts(), list: [Day] = []
        var streak = 0, longest = 0, last: Date?
        for key in grouped.keys.sorted() {
            let events = grouped[key] ?? []
            var daily = Counts()
            for event in events {
                daily.add(event)
                if key >= start { total.add(event) }
                else if key >= prior { before.add(event) }
            }
            if daily.studied {
                if key >= start { total.activeDays += 1 }
                else if key >= prior { before.activeDays += 1 }
                streak = last.map { shifted($0, 1) == key } == true ? streak + 1 : 1
                longest = max(longest, streak)
                last = key
            }
            if key >= start {
                list.append(Day(date: key, events: events.sorted { $0.date > $1.date }, counts: daily))
            }
        }
        // Mastery is shared across courses. Include only topics tested in the
        // period and never use a later check to score the previous period.
        for skill in study.skills.values {
            guard total.topics.contains(skill.name) || before.topics.contains(skill.name) else { continue }
            var snapshot = skill
            snapshot.history.removeAll { $0.date >= end }
            if total.topics.contains(skill.name), snapshot.level == "Mastered" { total.mastered += 1 }
            if total.topics.contains(skill.name) {
                let scoped = snapshot.history.filter { only == nil || only == $0.lesson }
                if let latest = scoped.last, latest.success,
                   let earlier = scoped.dropLast().last, !earlier.success,
                   calendar.startOfDay(for: earlier.date) < calendar.startOfDay(for: latest.date) {
                    total.recovered.append(skill.name)
                }
            }
            if before.topics.contains(skill.name) {
                snapshot.history.removeAll { $0.date >= start }
                if snapshot.level == "Mastered" { before.mastered += 1 }
            }
        }
        total.recovered.sort()
        current = total
        previous = span == .all ? nil : before
        self.streak = last.map { $0 >= shifted(today, -1) } == true ? streak : 0
        best = longest
        days = list.reversed()
        let available = Dictionary(uniqueKeysWithValues: list.map { ($0.date, $0) })
        let count = span == .all ? 28 : span.rawValue
        chart = (0..<count).map { i in
            let day = shifted(today, i + 1 - count)
            return available[day] ?? Day(date: day, events: [], counts: Counts())
        }
    }

    static func duration(_ seconds: Int) -> String {
        if seconds < 60 { return "\(seconds)s" }
        if seconds < 3600 { return "\(seconds / 60)m \(seconds % 60)s" }
        return "\(seconds / 3600)h \(seconds / 60 % 60)m"
    }
}
