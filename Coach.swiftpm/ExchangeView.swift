import SwiftUI
import UniformTypeIdentifiers

struct NotesDocument:FileDocument {
    static let type = UTType(filenameExtension:"md",conformingTo:.text) ?? .plainText
    static var readableContentTypes:[UTType] { [type] }
    let data:Data
    init(data:Data) { self.data = data }
    init(configuration:ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else { throw Failure("Missing document.") }
        data = bytes
    }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents:data)
    }
}

struct ExchangeView:View {
    @ObservedObject var s:Session
    @State private var picking = false
    @State private var exporting = false
    @State private var all = false
    @State private var history = false
    @State private var typed = false
    @State private var report = ""
    @State private var pending:[AndroidSession] = []
    @State private var errors:[String] = []
    @State private var openIndex:Int?
    @State private var document:NotesDocument?
    @State private var filename = ""
    @State private var preview = false
    @State private var reading = false
    @Environment(\.dismiss) var dismiss

    var body:some View {
        Form {
            NavigationLink("Switch devices · full notebook") { HandoffView(s:s) }
            Section("Android to iPad") {
                Text("On Android, long-press a lesson and select Export as Markdown. Save the .md files somewhere you can open in Files on iPad.")
                Button("Choose session files…") { picking = true }
                    .disabled(s.busy || reading)
                if reading { ProgressView("Reading sessions") }
                if !pending.isEmpty {
                    ForEach(pending.indices,id:\.self) { i in
                        Text("\(pending[i].title) · \(pending[i].entries.count) entries").lineLimit(2)
                    }
                    Text("Only matching session histories are extended. Different versions stay separate. Imported text can inform future Coach requests.")
                        .font(.footnote)
                    Button("Import \(pending.count) sessions") {
                        do {
                            let result = try s.importAndroid(pending)
                            openIndex = result.index
                            report = result.summary
                            pending = []
                        } catch { report = error.localizedDescription }
                    }.disabled(s.busy)
                    Button("Cancel selection",role:.cancel) { pending = [] }
                }
                ForEach(errors.indices,id:\.self) { i in Text(errors[i]).foregroundStyle(.orange) }
                if let i = openIndex, s.book.lessons.indices.contains(i) {
                    Button("Select \(s.book.lessons[i].goal)") {
                        s.openLesson(i)
                        dismiss()
                    }.disabled(s.busy)
                }
            }
            if !report.isEmpty { Section("Last transfer") { Text(report).textSelection(.enabled) } }
            Section("iPad to Android") {
                Toggle("All lessons",isOn:$all)
                if !all { Text("Current lesson · "+s.lesson.goal) }
                Text("Includes established ideas, reasoning and evidence. Omits imported Android entries, ink, account data and settings.")
                    .font(.footnote)
                Toggle("Include iPad discussion",isOn:$history)
                if history { Text("Discussion can include references to speech, older voice messages and submitted work.").foregroundStyle(.orange) }
                Toggle("Include typed pages",isOn:$typed)
                Button("Preview notes") {
                    do {
                        let data = try AndroidNotes.export(all ? s.book.lessons : [s.lesson],history:history,typed:typed)
                        filename = all ? "coach-study.md" : "coach-" + s.lesson.id.uuidString.lowercased() + ".md"
                        document = NotesDocument(data:data)
                        preview = true
                    } catch { report = error.localizedDescription }
                }
                Text("On Android, use Graph → Extract files → Files. Extraction can consume model usage. To continue a discussion, attach the notes in a new lesson instead.")
            }
        }
        .navigationTitle("Android transfer")
        .navigationBarTitleDisplayMode(.inline)
        .fileImporter(isPresented:$picking,allowedContentTypes:[.data],allowsMultipleSelection:true) { result in
            do {
                let urls = try result.get()
                reading = true
                report = ""
                openIndex = nil
                pending = []
                errors = []
                Task {
                    let batch = await Task.detached(priority:.userInitiated) { readAndroidFiles(urls) }.value
                    pending = batch.0
                    errors = batch.1
                    reading = false
                }
            } catch { report = error.localizedDescription }
        }
        .sheet(isPresented:$preview) {
            NavigationStack {
                ScrollView {
                    Text(String(decoding:document?.data ?? Data(),as:UTF8.self)).textSelection(.enabled).padding()
                }
                .navigationTitle("Review shared text")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement:.cancellationAction) { Button("Cancel") { preview = false } }
                    ToolbarItem(placement:.confirmationAction) { Button("Save…") { exporting = true } }
                }
                .fileExporter(isPresented:$exporting,document:document,contentType:NotesDocument.type,defaultFilename:filename) { result in
                    do { report = "Saved " + (try result.get()).lastPathComponent }
                    catch { report = error.localizedDescription }
                    preview = false
                }
            }
        }
    }
}
private func readAndroidFiles(_ urls:[URL]) -> ([AndroidSession],[String]) {
    var batch:[AndroidSession] = []
    var errors:[String] = []
    var remaining = AndroidSession.maxBytes
    for url in urls {
        let access = url.startAccessingSecurityScopedResource()
        defer { if access { url.stopAccessingSecurityScopedResource() } }
        do {
            guard ["md","markdown","txt"].contains(url.pathExtension.lowercased()) else { throw Failure("Choose a Markdown export.") }
            let handle = try FileHandle(forReadingFrom:url)
            defer { try? handle.close() }
            let data = try handle.read(upToCount:remaining+1) ?? Data()
            guard data.count <= remaining else { throw Failure("Import in batches of up to 25 MB.") }
            remaining -= data.count
            batch.append(try AndroidSession(data:data,fallback:url.deletingPathExtension().lastPathComponent))
        } catch { errors.append(url.lastPathComponent + " · " + error.localizedDescription) }
    }
    return (batch,errors)
}
