import SwiftUI
import PhotosUI
import ImageIO
import UniformTypeIdentifiers

// Downsample before decoding. Re-encode upright without copying source metadata.
private enum PaperJPEG {
    static func make(_ data:Data) throws -> Data {
        guard let source = CGImageSourceCreateWithData(data as CFData, nil) else {
            throw Failure("Select a readable photo.")
        }
        for edge in [1800, 1440, 1152, 960] {
            let options:[CFString:Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true,
                kCGImageSourceThumbnailMaxPixelSize:edge
            ]
            guard let page = CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary) else {
                throw Failure("Could not read this photo.")
            }
            for quality in [0.83, 0.7] {
                let bytes = NSMutableData()
                guard let target = CGImageDestinationCreateWithData(bytes as CFMutableData,UTType.jpeg.identifier as CFString,1,nil) else { continue }
                CGImageDestinationAddImage(target,page,[kCGImageDestinationLossyCompressionQuality:quality] as CFDictionary)
                if CGImageDestinationFinalize(target), bytes.length <= TaggedPhoto.maxBytes {
                    return bytes as Data
                }
            }
        }
        throw Failure("This photo is too large. Crop to the page and try again.")
    }
}

struct PhotoButton:View {
    @Binding var photos:[TaggedPhoto]?
    var exam = false
    var hasLegacy = false
    @State private var show = false
    var body:some View {
        Button { show = true } label:{
            HStack(spacing:3) {
                Image(systemName:"photo.on.rectangle.angled")
                if let count = photos?.count, count > 0 { Text(String(count)).monospacedDigit().bold() }
            }.frame(minWidth:40,minHeight:44)
        }
        .accessibilityLabel("Attach photos or edit tags")
        .accessibilityValue("\(photos?.count ?? 0) attached")
        .sheet(isPresented:$show) {
            WorkPhotoEditor(photos:$photos,exam:exam,limit:TaggedPhoto.limit - (hasLegacy ? 1 : 0))
        }
    }
}

private struct WorkPhotoEditor:View {
    @Binding var photos:[TaggedPhoto]?
    let exam:Bool
    let limit:Int
    @Environment(\.dismiss) private var dismiss
    @State private var selection:[PhotosPickerItem] = []
    @State private var loading = false
    @State private var status = ""
    private var pages:[TaggedPhoto] { photos ?? [] }

    var body:some View {
        let snapshot = pages
        NavigationStack {
            List {
                Section {
                    if pages.count < limit {
                        PhotosPicker(selection:$selection,maxSelectionCount:limit-pages.count,
                                     selectionBehavior:.ordered,matching:.images) {
                            Label("Select photos · \(pages.count) of \(limit)",systemImage:"photo.badge.plus")
                        }.disabled(loading)
                    } else { Text("All \(limit) pages attached.") }
                    if loading { ProgressView("Preparing photos…") }
                    if !status.isEmpty { Text(status).foregroundStyle(.orange) }
                } footer:{
                    Text(exam ? "Photos stay with this question. Coach receives them when grading the mock. The exam clock keeps running." : "Select in reading order. Photos go to Coach with Check, Ask or Hint and stay in the notebook. Live feedback does not send them.")
                }
                ForEach(snapshot.indices,id:\.self) { i in
                    let page = snapshot[i]
                    Section {
                        if let pic = UIImage(data:page.data) {
                            Image(uiImage:pic).resizable().scaledToFit().frame(maxWidth:.infinity,maxHeight:260)
                        }
                        TextField("Optional tag · Q3 or page 2",text:Binding(
                            get:{ pages.indices.contains(i) ? pages[i].tag : "" },
                            set:{ text in
                                guard pages.indices.contains(i) else { return }
                                var next = pages
                                next[i].tag = TaggedPhoto.label(text)
                                photos = next
                            }
                        )).textFieldStyle(.roundedBorder).accessibilityLabel("Tag for page \(i+1)")
                        HStack {
                            Button("Earlier") { move(i,-1) }.disabled(i == 0)
                            Button("Later") { move(i,1) }.disabled(i == pages.count-1)
                            Spacer()
                            Button("Remove",role:.destructive) {
                                var next = pages
                                guard next.indices.contains(i) else { return }
                                next.remove(at:i)
                                photos = next.isEmpty ? nil : next
                            }
                        }.buttonStyle(.borderless)
                    } header:{ Text("Page \(i+1)") }
                }.disabled(loading)
            }
            .navigationTitle("Photos of your work").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() }.disabled(loading) }
            .interactiveDismissDisabled(loading)
            .task(id:selection) {
                guard !selection.isEmpty else { return }
                let batch = selection
                loading = true
                status = ""
                defer { loading = false; selection = [] }
                var failures = 0
                for item in batch {
                    guard !Task.isCancelled, pages.count < limit else { return }
                    do {
                        guard let data = try await item.loadTransferable(type:Data.self) else {
                            throw Failure("Photo unavailable.")
                        }
                        let jpeg = try await Task.detached(priority:.userInitiated) {
                            try PaperJPEG.make(data)
                        }.value
                        guard !Task.isCancelled, pages.count < limit else { return }
                        photos = pages + [TaggedPhoto(tag:"",data:jpeg)]
                    } catch { failures += 1 }
                }
                if failures > 0 { status = "\(failures) could not be attached. Try selecting a cropped copy from Photos." }
            }
        }
    }
    private func move(_ i:Int,_ by:Int) {
        var next = pages
        guard next.indices.contains(i), next.indices.contains(i+by) else { return }
        next.swapAt(i,i+by)
        photos = next
    }
}

struct AttachedPhotos:View {
    let photos:[TaggedPhoto]?
    init(_ photos:[TaggedPhoto]?) { self.photos = photos }
    var body:some View {
        if let photos, !photos.isEmpty {
            DisclosureGroup("\(photos.count) attached · View pages") {
                ForEach(photos.indices,id:\.self) { i in
                    let page = photos[i]
                    Text(page.tag.isEmpty ? "Page \(i+1)" : "Page \(i+1) · "+page.tag).font(.caption.bold())
                    if let pic = UIImage(data:page.data) {
                        Image(uiImage:pic).resizable().scaledToFit()
                    }
                }
            }
        }
    }
}
