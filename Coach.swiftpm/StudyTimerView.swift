import SwiftUI

extension Session {
    @discardableResult func changeTimer(_ change: StudyTimer.Change) -> Bool {
        var timer = course.timer ?? StudyTimer()
        guard timer.update(change) else { return false }
        course.timer = timer
        flush()
        return true
    }
}

struct PromptTimerOffer: View {
    @ObservedObject var s: Session
    var body: some View {
        if !s.busy, s.streaming.isEmpty, let offer = s.lesson.timerOffer, let minutes = offer.timerMinutes {
            HStack(spacing:12) {
                Button {
                    choose(offer.id, start:true)
                } label: {
                    Label("Start \(minutes) min timer",systemImage:"stopwatch")
                }.buttonStyle(StudyButton(primary:true))
                Button("Skip") { choose(offer.id, start:false) }
                    .buttonStyle(StudyButton()).accessibilityLabel("Skip optional timer")
            }
            .accessibilityHint("Optional pacing target. The stopwatch keeps running until you finish.")
        }
    }
    private func choose(_ id:UUID, start:Bool) {
        guard !s.busy, s.lesson.respondToTimer(id,start:start) else { return }
        s.flush()
    }
}

struct StudyTimerButton: View {
    @ObservedObject var s: Session
    @State private var show = false
    var body: some View {
        Button { show = true } label: {
            Image(systemName:"stopwatch").deskIcon()
        }
        .accessibilityLabel("Study timer and marks")
        .sheet(isPresented:$show) {
            NavigationStack {
                StudyTimerView(s:s).toolbar { Button("Done") { show = false } }
            }
        }
    }
}

// A periodic read redraws the number only. Pausing and marking write the
// absolute timestamps immediately, even when a Coach reply is in flight.
private struct ElapsedStudyTime: View {
    let run: TimerRun
    var body: some View {
        TimelineView(.periodic(from:.now,by:1)) { tick in
            let elapsed = run.duration(tick.date)
            VStack(alignment:.leading,spacing:2) {
                Text(StudyTimer.display(elapsed))
                    .fontWeight(.semibold)
                    .foregroundStyle(run.since == nil ? DeskTheme.muted : DeskTheme.accent)
                    .accessibilityLabel("Study timer " + run.status)
                    .accessibilityValue(StudyTimer.display(elapsed))
                if let target = run.targetMinutes {
                    let left = Double(target) * 60_000 - elapsed
                    Text(left > 0 ? StudyTimer.display(left)+" to target" : StudyTimer.display(-left)+" past target")
                        .font(.caption).foregroundStyle(.secondary)
                }
                if let mark = run.marks.last {
                    Text("Split "+StudyTimer.display(elapsed-mark.elapsed)).font(.caption)
                }
            }.monospacedDigit()
        }
    }
}

struct TimerStrip: View {
    @ObservedObject var s: Session
    var question: Int? = nil
    @State private var note = ""
    var body: some View {
        if let timer = s.course.timer, let run = timer.active {
            let fallback = question.map { "Q\($0)" } ?? timer.nextLabel
            VStack(alignment:.leading,spacing:4) {
                ScrollView(.horizontal,showsIndicators:false) {
                    HStack(spacing:10) {
                        ElapsedStudyTime(run:run).font(.headline)
                        if run.since != nil {
                            TextField("\(fallback) · optional label",text:$note)
                                .textFieldStyle(.roundedBorder).frame(width:165)
                            Button {
                                let clean = note.trimmingCharacters(in:.whitespacesAndNewlines)
                                if s.changeTimer(.mark(clean.isEmpty ? fallback : clean)) { note = "" }
                            } label: {
                                Label(note.isEmpty ? "Mark "+fallback : "Mark",systemImage:"flag.fill")
                            }
                            .disabled(note.utf16.count > 60)
                            .buttonStyle(StudyButton(primary:true))
                            Button("Pause") { s.changeTimer(.pause) }.buttonStyle(StudyButton())
                        } else {
                            Text("Paused").foregroundStyle(.secondary)
                            Button("Resume") { s.changeTimer(.resume) }.buttonStyle(StudyButton(primary:true))
                        }
                        Button("Finish") { s.changeTimer(.finish); note = "" }.buttonStyle(StudyButton())
                        if let last = run.marks.last {
                            Text(last.label+" · "+StudyTimer.display(run.split(run.marks.count-1)))
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                }
                if note.utf16.count > 60 { Text("Shorten your label to 60 characters.").foregroundStyle(.orange).font(.caption) }
            }
            .onChange(of: run.id) { _,_ in note = "" }
        }
    }
}

private struct LapList: View {
    let run: TimerRun
    var body: some View {
        ForEach(run.marks.indices.reversed(),id:\.self) { index in
            let mark = run.marks[index]
            HStack {
                Text(mark.label).lineLimit(2)
                Spacer()
                Text(StudyTimer.display(run.split(index))).bold()
                Text("at "+StudyTimer.display(mark.elapsed)).foregroundStyle(.secondary)
            }.monospacedDigit()
        }
    }
}

struct StudyTimerView: View {
    @ObservedObject var s: Session
    var body: some View {
        let timer = s.course.timer ?? StudyTimer()
        let past = timer.runs.filter { $0.ended != nil }
        Form {
            Section {
                if let run = timer.active {
                    TimerStrip(s:s)
                    if !run.marks.isEmpty { LapList(run:run) }
                } else {
                    Button("Start timer") { s.changeTimer(.start) }.buttonStyle(StudyButton(primary:true))
                }
            } header: { Text("This course") } footer: {
                Text("Mark each question as you finish it. A mark shows the lap and total elapsed time. Pause for breaks, including when you close the app. Finish saves the session to history.")
            }
            Section {
                LabeledContent("Completed sessions",value:String(past.count))
                TimelineView(.periodic(from:.now,by:1)) { tick in
                    LabeledContent("Total time including active session",value:StudyTimer.display(timer.total(at:tick.date)))
                        .monospacedDigit()
                }
            } footer: {
                Text("Times and labels travel with your notebook. Coach receives totals and up to 12 recent marks from each of your last three sessions for pacing. The stopwatch runs separately from recorded study minutes and the exam countdown.")
            }
            if !past.isEmpty {
                Section("History") {
                    ForEach(past.reversed()) { run in
                        DisclosureGroup {
                            if let target = run.targetMinutes {
                                LabeledContent("Coach target",value:"\(target) min")
                            }
                            LapList(run:run)
                            if let last = run.marks.last, run.elapsed - last.elapsed >= 1000 {
                                LabeledContent("After last mark",value:StudyTimer.display(run.elapsed - last.elapsed))
                            }
                            Text("\(run.marks.count) marks").font(.caption).foregroundStyle(.secondary)
                        } label: {
                            LabeledContent(run.startDate.formatted(date:.abbreviated,time:.shortened),value:StudyTimer.display(run.elapsed))
                        }
                    }
                }
            }
        }
        .studyList().navigationTitle("Study timer").navigationBarTitleDisplayMode(.inline)
    }
}
