import SwiftUI

struct TranscriptView:View {
    @ObservedObject var s:Session
    @State private var search = ""
    @State private var deleteScope = ""
    private var visible:[SpokenLine] {
        s.lines.reversed().filter { search.isEmpty || $0.text.localizedCaseInsensitiveContains(search) }
    }
    var body:some View {
        List {
            Section {
                Toggle("Save speech as text on this iPad",isOn:$s.keepSpeech)
                Toggle("Let Coach recall saved speech",isOn:$s.recallSpeech)
                Text("Current speech goes to Coach as text. Recall also sends up to five excerpts from this lesson with a request. Turn recall off to keep saved text out of new requests. No audio recordings are saved.").font(.footnote)
                if !s.archiveWarning.isEmpty { Text(s.archiveWarning).foregroundStyle(.orange) }
            }
            Section("This lesson · \(s.lines.count) phrases") {
                if visible.isEmpty {
                    Text(search.isEmpty ? "Turn on the Blackboard microphone to capture your thinking." : "No matching speech.").foregroundStyle(.secondary)
                }
                ForEach(visible) { line in
                    VStack(alignment:.leading,spacing:6) {
                        Text("Page \(line.page) · \(line.when.formatted())\(line.partial ? " · Partial" : "")")
                            .font(.caption).foregroundStyle(.secondary)
                        Text(line.text).textSelection(.enabled)
                    }.swipeActions {
                        Button("Delete",role:.destructive) { s.deleteSpeech(line.id) }
                    }
                }
            }
            Section {
                Button("Delete this lesson’s transcripts",role:.destructive) { deleteScope = "lesson" }
                Button("Delete all transcripts on this iPad",role:.destructive) { deleteScope = "all" }
                Text("Deleting stops the microphone and cancels pending replies. It cannot retract earlier requests or remove references already in lesson history.").font(.footnote)
            }
        }
        .navigationTitle("Voice transcripts")
        .searchable(text:$search,prompt:"Search this lesson")
        .confirmationDialog(deleteScope == "all" ? "Delete all saved speech on this iPad?" : "Delete this lesson’s saved speech?",isPresented:Binding(get:{ !deleteScope.isEmpty },set:{ if !$0 { deleteScope = "" } }),titleVisibility:.visible) {
            Button("Delete",role:.destructive) { s.deleteSpeech(nil,all:deleteScope == "all") }
            Button("Cancel",role:.cancel) {}
        }
    }
}
