import SwiftUI

struct StudyProgressView: View {
    @ObservedObject var s: Session
    @State private var span = StudyProgress.Span.week
    @State private var currentOnly = false

    var body: some View {
        TimelineView(.periodic(from: .now, by: 60)) { tick in
            let data = StudyProgress(s.book, span: span, only: currentOnly ? s.lesson.id : nil, now: tick.date)
            Form {
                Section {
                    Picker("Period", selection: $span) {
                        ForEach(StudyProgress.Span.allCases, id: \.self) { Text($0.label).tag($0) }
                    }.pickerStyle(.segmented)
                    if s.book.lessons.count > 1 {
                        Picker("Courses", selection: $currentOnly) {
                            Text("All courses").tag(false)
                            Text("Current course").tag(true)
                        }
                    }
                    if currentOnly { Text(s.lesson.goal).font(.subheadline).foregroundStyle(.secondary) }
                }
                ProgressHighlights(data: data)
                ProgressEvidence(data: data)
                ProgressActivity(data: data)
                ProgressJournal(data: data)
            }.studyList()
        }
        .navigationTitle("Your progress").navigationBarTitleDisplayMode(.inline)
    }
}

private struct ProgressHighlights: View {
    let data: StudyProgress
    private var c: StudyProgress.Counts { data.current }
    private func days(_ count: Int) -> String {
        count == 1 ? "1 day" : "\(count) days"
    }
    private var headline: String {
        if let name = c.recovered.first {
            return "You solved \(name) independently after an earlier struggle."
        }
        if c.retained > 0 {
            return "You recalled earlier material independently on \(c.retained) of \(c.delayed) delayed checks."
        }
        if c.independent > 0 {
            return "You solved \(c.independent) of \(c.checks) skill checks independently. Try explaining one again tomorrow."
        }
        if c.checks > 0 {
            return "You found a starting point. Pick one missed step from your journal and try it again without notes."
        }
        return "Check your work with Coach to see which ideas you can use independently and remember later."
    }
    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .firstTextBaseline) {
                    Text(StudyProgress.duration(c.seconds)).font(.largeTitle.bold())
                    Spacer()
                    Text(c.activeDays == 1 ? "1 study day" : "\(c.activeDays) study days").font(.headline)
                }.monospacedDigit()
                Text(headline).font(.subheadline)
                if data.span != .today { StudyBars(days: data.chart) }
            }.padding(.vertical, 8).listRowBackground(DeskTheme.panel)
            if let p = data.previous {
                let change = c.seconds - p.seconds
                let sign = change == 0 ? "" : (change > 0 ? "+" : "−")
                LabeledContent("Previous period", value: StudyProgress.duration(p.seconds) + " · " + days(p.activeDays))
                LabeledContent("Time change", value: sign + StudyProgress.duration(abs(change)))
            }
            LabeledContent("Review time", value: StudyProgress.duration(c.review))
            LabeledContent("Current streak · personal best", value: days(data.streak) + " · " + days(data.best))
        } header: {
            Text(data.span == .all ? "All recorded work · chart shows 28 days" : "Recorded work")
        } footer: {
            Text("Times run from question to submission and can include pauses. Study days also include learner messages, checks, submitted mocks and timed practice. Streaks use your whole history in this view and allow today to be unfinished.")
        }
    }
}

private struct StudyBars: View {
    let days: [StudyProgress.Day]
    var body: some View {
        let peak = max(1, days.map { $0.counts.seconds }.max() ?? 0)
        VStack(spacing: 5) {
            HStack(alignment: .bottom, spacing: 3) {
                ForEach(days) { day in
                    let count = day.counts
                    let height = max(4, 72 * CGFloat(count.seconds) / CGFloat(peak))
                    RoundedRectangle(cornerRadius: 3)
                        .fill(count.studied ? DeskTheme.accent : Color.secondary.opacity(0.18))
                        .frame(maxWidth: .infinity)
                        .frame(height: height)
                        .accessibilityElement()
                        .accessibilityLabel(day.date.formatted(date: .abbreviated, time: .omitted))
                        .accessibilityValue(count.studied ? StudyProgress.duration(count.seconds) + " recorded" : "No practice recorded")
                }
            }.frame(height: 72, alignment: .bottom)
            if let first = days.first {
                HStack {
                    Text(first.date, format: .dateTime.month(.abbreviated).day())
                    Spacer()
                    Text("Today")
                }.font(.caption).foregroundStyle(.secondary)
            }
        }
    }
}

private struct ProgressEvidence: View {
    let data: StudyProgress
    var body: some View {
        let c = data.current
        let p = data.previous
        Section {
            ProgressRate(label: "Independent", wins: c.independent, checks: c.checks, prior: p?.accuracy)
            ProgressRate(label: "Delayed recall", wins: c.retained, checks: c.delayed, prior: p?.recall)
            LabeledContent("With help · missed", value: "\(c.helped) · \(c.checks - c.independent - c.helped)")
            if !c.topics.isEmpty {
                LabeledContent("Mastered among skills checked", value: "\(c.mastered) / \(c.topics.count)")
                DisclosureGroup("Skills checked") {
                    Text(c.topics.sorted().joined(separator: " · ")).font(.subheadline)
                }
            }
            if !c.recovered.isEmpty {
                DisclosureGroup("Now solving independently · \(c.recovered.count)") {
                    Text(c.recovered.joined(separator: " · ")).font(.subheadline)
                    Text("Your latest check was independent after a miss or assisted attempt on an earlier day.").font(.caption)
                }
            }
            if !c.assigned.isEmpty {
                DisclosureGroup("Lesson topics") {
                    Text(c.assigned.sorted().joined(separator: " · ")).font(.subheadline)
                }
            }
            if let score = c.average {
                LabeledContent("Mock average", value: "\(score)% · \(c.scores.count) graded")
                if let old = p?.average {
                    LabeledContent("Previous mock average", value: "\(old)%")
                }
                Text("Compare papers of similar difficulty. Open the submission day below to see each score.").font(.caption)
            }
        } header: { Text("Learning evidence") } footer: {
            Text("Delayed recall uses checks after a gap. Mastery uses repeated evidence across courses. A lesson topic alone does not count as a pass. Changes compare with the preceding period of the same length.")
        }
    }
}

private struct ProgressRate: View {
    let label: String
    let wins: Int
    let checks: Int
    let prior: Int?
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            if checks == 0 {
                LabeledContent(label, value: "No checks yet")
            } else {
                let percent = wins * 100 / checks
                LabeledContent(label, value: "\(wins) / \(checks) · \(percent)%")
                ProgressView(value: Double(wins), total: Double(checks)).tint(DeskTheme.accent)
                if let prior {
                    let delta = percent - prior
                    Text("Previously \(prior)% · \(delta > 0 ? "+" : "")\(delta) percentage points")
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
        }.monospacedDigit()
    }
}

private struct ProgressActivity: View {
    let data: StudyProgress
    var body: some View {
        let c = data.current
        Section {
            if c.replyTypes.isEmpty {
                LabeledContent("Coach replies", value: String(c.replies))
            } else {
                DisclosureGroup {
                    ForEach(c.replyTypes.keys.sorted(), id: \.self) { type in
                        LabeledContent(type, value: String(c.replyTypes[type] ?? 0))
                    }
                } label: {
                    LabeledContent("Coach replies", value: String(c.replies))
                }
            }
            LabeledContent("Your messages", value: String(c.learner))
            LabeledContent("Submitted photos", value: String(c.photos))
            if c.offers > 0 { LabeledContent("Timer offers started", value: "\(c.accepted) / \(c.offers)") }
            LabeledContent("Timer sessions · marks", value: "\(c.sessions) · \(c.marks)")
            LabeledContent("Stopwatch time", value: StudyTimer.display(c.timerMS))
            DisclosureGroup("More activity") {
                LabeledContent("Recorded work blocks", value: String(c.blocks))
                LabeledContent("Built-in prompts", value: String(c.prompts))
                LabeledContent("Lesson requests", value: String(c.actions))
                LabeledContent("Submitted mocks", value: String(c.exams))
                if let prior = data.previous {
                    LabeledContent("Previous Coach replies", value: String(prior.replies))
                    LabeledContent("Previous messages from you", value: String(prior.learner))
                }
            }
        } header: { Text("Activity") } footer: {
            VStack(alignment: .leading, spacing: 6) {
                Text("Stopwatch sessions belong to their start date. Their time excludes pauses and stays separate from recorded work. Coach replies count saved responses and exclude built-in prompts.")
                if data.undated > 0 {
                    Text("This notebook also has \(data.undated) undated entries including \(data.undatedCoachSide) labeled Coach and \(data.undatedPhotos) photos. They remain in history outside dated counts.")
                }
            }
        }
    }
}

private struct ProgressJournal: View {
    let data: StudyProgress
    var body: some View {
        Section {
            if data.days.isEmpty {
                Text("No activity saved for these dates. Start with a question or choose a longer period.").foregroundStyle(.secondary)
            }
            ForEach(data.days) { day in
                NavigationLink {
                    ProgressDay(day: day)
                } label: {
                    VStack(alignment: .leading, spacing: 5) {
                        LabeledContent(day.date.formatted(date: .abbreviated, time: .omitted),
                                       value: StudyProgress.duration(day.counts.seconds)).font(.headline)
                        Text(day.courses.joined(separator: " · ")).lineLimit(2).font(.subheadline)
                        let topics = day.counts.topics.union(day.counts.assigned)
                        if !topics.isEmpty { Text(topics.sorted().joined(separator: " · ")).lineLimit(2).font(.caption) }
                        Text("\(day.counts.independent) / \(day.counts.checks) independent · \(day.counts.replies) Coach replies")
                            .font(.caption).foregroundStyle(.secondary)
                    }
                }
            }
        } header: { Text("Day by day") } footer: {
            Text("Dates follow this device’s time zone. Open a day to revisit answers, feedback and timer marks.")
        }
    }
}

private struct ProgressDay: View {
    let day: StudyProgress.Day
    var body: some View {
        List {
            Section {
                LabeledContent("Recorded work", value: StudyProgress.duration(day.counts.seconds))
                LabeledContent("Coach replies · your messages", value: "\(day.counts.replies) · \(day.counts.learner)")
                LabeledContent("Checks · delayed recalls passed", value: "\(day.counts.checks) · \(day.counts.retained)")
            }
            Section("Latest first") {
                ForEach(day.events.indices, id: \.self) { index in
                    let event = day.events[index]
                    VStack(alignment: .leading, spacing: 6) {
                        Text(event.date.formatted(date: .omitted, time: .shortened) + " · " + event.course)
                            .font(.caption).foregroundStyle(.secondary)
                        detail(event.kind)
                    }
                }
            }
        }.studyList().navigationTitle(day.date.formatted(date: .abbreviated, time: .omitted))
    }

    @ViewBuilder private func detail(_ kind: StudyProgress.Event.Kind) -> some View {
        switch kind {
        case let .work(seconds, review):
            LabeledContent(review ? "Review" : "Recorded work", value: StudyProgress.duration(seconds))
        case let .check(topic, a):
            DisclosureGroup {
                CoachText(a.evidence)
                if let mistake = a.mistake, !mistake.isEmpty { Text("Gap · " + mistake) }
                if let repair = a.repair, !repair.isEmpty { Text("Try next · " + repair).bold() }
                Text(a.method + " · " + StudyConfidence.label(a.confidence)).font(.caption)
            } label: {
                VStack(alignment: .leading) {
                    Text(topic).bold()
                    Text(a.result.capitalized + (a.delayed ? " · delayed check" : "")).font(.subheadline)
                }
            }
        case let .conversation(entry, _):
            let activity = entry.activity ?? ""
            let names = entry.studyTopics ?? []
            let speaker = ["coach":"Coach","learner":"You","prompt":"Lesson prompt","action":"Request","system":"Notice"][entry.origin ?? ""] ?? "History"
            DisclosureGroup(speaker + (activity.isEmpty ? "" : " · " + activity)) {
                if !names.isEmpty { Text(names.joined(separator: " · ")).bold() }
                if entry.coach { CoachText(entry.text) }
                else { Text(entry.text).textSelection(.enabled) }
                if let minutes = entry.timerMinutes {
                    Text("Timer · \(minutes) min · " + (entry.timerChoice ?? "offered")).font(.caption)
                }
                if let data = entry.photo, let image = UIImage(data: data) {
                    Image(uiImage: image).resizable().scaledToFit()
                }
                AttachedPhotos(entry.photos)
            }
        case let .exam(title, score, _):
            LabeledContent(title, value: score.map { "\($0)%" } ?? "Awaiting grade")
        case let .timer(run, elapsed):
            DisclosureGroup {
                if let target = run.targetMinutes { LabeledContent("Suggested time", value: "\(target) min") }
                ForEach(run.marks.indices, id: \.self) { i in
                    LabeledContent(run.marks[i].label, value: StudyTimer.display(run.split(i)))
                }
                if run.marks.isEmpty { Text("No marks saved").font(.caption) }
            } label: {
                LabeledContent("Stopwatch · " + run.status, value: StudyTimer.display(elapsed))
            }
        }
    }
}
