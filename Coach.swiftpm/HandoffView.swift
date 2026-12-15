import SwiftUI
import UniformTypeIdentifiers

struct HandoffDocument:FileDocument {
    static var readableContentTypes:[UTType] { [.json] }
    let data:Data
    init(_ data:Data) { self.data = data }
    init(configuration:ReadConfiguration) throws {
        guard let data = configuration.file.regularFileContents else { throw Failure("Missing notebook.") }
        self.data = data
    }
    func fileWrapper(configuration:WriteConfiguration) throws -> FileWrapper { FileWrapper(regularFileWithContents:data) }
}

struct HandoffView:View {
    @ObservedObject var s:Session
    @State private var importing = false
    @State private var exporting = false
    @State private var file:HandoffDocument?
    @State private var incoming:StudyTransfer?
    @State private var status = ""
    var body:some View {
        Form {
            Section("Switch devices") {
                Text("Save the latest notebook to a private folder available on both devices. Import it before studying on the other device. Only edit one copy at a time. Exam timers keep running.")
                Text("Includes every lesson, photos, Pencil work, study times, settings, papers and answer keys. Keep the file private. Account credentials, local speech archive and installed tools stay on this device.").font(.footnote)
                Button("Export notebook") {
                    do { file = HandoffDocument(try s.exportTransfer()); exporting = true }
                    catch { status = error.localizedDescription }
                }.disabled(s.busy)
                Button("Choose notebook to import") { importing = true }.disabled(s.busy)
            }
            if let packet = incoming {
                Section("Check before importing") {
                    Text(Date(timeIntervalSince1970:packet.created/1000).formatted())
                    Text("\(packet.book.lessons.count) lessons · \(packet.book.learning?.skills.count ?? 0) skills")
                    Text("A backup of this iPad’s notebook is kept in Documents. Older or conflicting versions are refused.")
                    Button("Load this transfer") {
                        do {
                            try s.receiveTransfer(packet)
                            status = "Loaded · "+s.lesson.goal
                            incoming = nil
                        } catch { status = error.localizedDescription }
                    }.disabled(s.busy)
                    Button("Cancel",role:.cancel) { incoming = nil }
                }
            }
            if !status.isEmpty { Text(status) }
        }
        .navigationTitle("Switch devices")
        .fileExporter(isPresented:$exporting,document:file,contentType:.json,defaultFilename:"Coach-\(Int(Date().timeIntervalSince1970))") { result in
            do { _ = try result.get(); status = "Saved. Import on the other device before continuing." }
            catch { status = error.localizedDescription }
        }
        .fileImporter(isPresented:$importing,allowedContentTypes:[.json]) { result in
            incoming = nil
            do {
                let url = try result.get()
                let access = url.startAccessingSecurityScopedResource()
                defer { if access { url.stopAccessingSecurityScopedResource() } }
                let data = try Data(contentsOf:url,options:.mappedIfSafe)
                guard data.count <= 100_000_000 else { throw Failure("Notebook exceeds 100 MB. Nothing was changed.") }
                incoming = try JSONDecoder().decode(StudyTransfer.self,from:data)
                status = ""
            } catch { status = error.localizedDescription }
        }
    }
}
