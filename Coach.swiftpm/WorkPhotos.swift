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
            }.frame(minWidth:44,minHeight:44)
                .contentShape(Rectangle())
                .background(photos?.isEmpty == false ? DeskTheme.raised : Color.clear,in:RoundedRectangle(cornerRadius:12))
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
    @State private var done = 0
    @State private var status = ""
    private var pages:[TaggedPhoto] { photos ?? [] }

    var body:some View {
        let snapshot = pages
        NavigationStack {
            List {
                Section {
                    HStack {
                        VStack(alignment:.leading,spacing:5) {
                            Text("Notebook pages").font(.headline)
                            Text("Check that your symbols and working are legible.").font(.caption).foregroundStyle(DeskTheme.muted)
                        }
                        Spacer()
                        Text("\(pages.count) / \(limit)").font(.headline.monospacedDigit())
                            .foregroundStyle(DeskTheme.accent)
                    }.padding(.vertical,4)
                    if pages.count < limit {
                        PhotosPicker(selection:$selection,maxSelectionCount:limit-pages.count,
                                     selectionBehavior:.ordered,matching:.images) {
                            Label(pages.isEmpty ? "Select photos" : "Add more photos", systemImage:"photo.badge.plus")
                                .frame(maxWidth:.infinity,minHeight:44)
                        }.buttonStyle(StudyButton(primary:true)).disabled(loading)
                    } else { Text("All \(limit) pages attached.") }
                    if loading {
                        ProgressView(value:Double(done),total:Double(max(1,selection.count))) {
                            Text("Preparing pages · \(done) of \(selection.count)")
                        }
                    }
                    if !status.isEmpty { Text(status).foregroundStyle(.orange) }
                } footer:{
                    Text(exam ? "Photos stay with this question. Coach receives them when grading the mock. The exam clock keeps running." : "Select in reading order. Photos go to Coach with Check, Ask or Hint and stay in the notebook. Live feedback does not send them.")
                }
                ForEach(snapshot.indices,id:\.self) { i in
                    let page = snapshot[i]
                    Section {
                        PagePreview(data:page.data,label:"Page \(i+1)")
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
                            Button { move(i,-1) } label: { Image(systemName:"arrow.up").deskIcon() }
                                .accessibilityLabel("Move page earlier").disabled(i == 0)
                            Button { move(i,1) } label: { Image(systemName:"arrow.down").deskIcon() }
                                .accessibilityLabel("Move page later").disabled(i == pages.count-1)
                            Spacer()
                            Button("Remove",role:.destructive) {
                                var next = pages
                                guard next.indices.contains(i) else { return }
                                next.remove(at:i)
                                photos = next.isEmpty ? nil : next
                            }
                        }.buttonStyle(.borderless)
                    } header:{ Text("Page \(i+1)") }
                    .listRowBackground(DeskTheme.panel)
                }.disabled(loading)
            }
            .studyList()
            .navigationTitle("Photos of your work").navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() }.disabled(loading) }
            .interactiveDismissDisabled(loading)
            .task(id:selection) {
                guard !selection.isEmpty else { return }
                let batch = selection
                done = 0
                loading = true
                status = ""
                defer { loading = false; selection = [] }
                var failures = [String]()
                for (index,item) in batch.enumerated() {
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
                    } catch { failures.append(String(index + 1)) }
                    done += 1
                }
                if !failures.isEmpty {
                    status = "Couldn’t add selection " + failures.joined(separator:", ") + ". Your other pages are still here. Try a cropped copy from Photos."
                }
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
                    PagePreview(data:page.data,label:"Page \(i+1)")
                }
            }
        }
    }
}

// Keep the list of eight pages lightweight. Decode the complete JPEG only
// when the reader opens a page to check pencil marks or subscripts.
private struct PagePreview: View {
    let data: Data
    let label: String
    @State private var show = false
    @State private var thumbnail: UIImage?

    var body: some View {
        Button { show = true } label: {
            ZStack(alignment:.bottomTrailing) {
                Group {
                    if let thumbnail {
                        Image(uiImage:thumbnail).resizable().scaledToFit()
                    } else {
                        Label("View page",systemImage:"photo")
                    }
                }
                .frame(maxWidth:.infinity,minHeight:110,maxHeight:220)
                Label("Zoom",systemImage:"plus.magnifyingglass")
                    .font(.caption.bold()).foregroundStyle(DeskTheme.text)
                    .padding(8).background(DeskTheme.panel,in:Capsule()).padding(8)
            }
            .deskSurface(radius:12,color:DeskTheme.background)
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Enlarge " + label)
        .task(id:data) {
            let bytes = data
            let image = await Task.detached(priority:.utility) { () -> CGImage? in
                guard let source = CGImageSourceCreateWithData(bytes as CFData,nil) else { return nil }
                let options:[CFString:Any] = [
                    kCGImageSourceCreateThumbnailFromImageAlways:true,
                    kCGImageSourceCreateThumbnailWithTransform:true,
                    kCGImageSourceThumbnailMaxPixelSize:560
                ]
                return CGImageSourceCreateThumbnailAtIndex(source,0,options as CFDictionary)
            }.value
            guard !Task.isCancelled else { return }
            thumbnail = image.map { UIImage(cgImage:$0) }
        }
        .fullScreenCover(isPresented:$show) {
            PageReader(data:data,label:label)
        }
    }
}

private struct PageReader:View {
    let data:Data
    let label:String
    @Environment(\.dismiss) private var dismiss
    @State private var zoom:CGFloat = 1
    @GestureState private var magnification:CGFloat = 1

    var body:some View {
        NavigationStack {
            if let image = UIImage(data:data), image.size.width > 0, image.size.height > 0 {
                GeometryReader { area in
                    let fit = min(area.size.width/image.size.width,area.size.height/image.size.height)
                    let scale = fit * min(5,max(1,zoom*magnification))
                    ScrollView([.horizontal,.vertical]) {
                        Image(uiImage:image).resizable()
                            .frame(width:image.size.width*scale,height:image.size.height*scale)
                            .frame(minWidth:area.size.width,minHeight:area.size.height)
                            .accessibilityLabel(label)
                    }
                    .simultaneousGesture(MagnifyGesture()
                        .updating($magnification) { value,state,_ in state = value.magnification }
                        .onEnded { value in zoom = min(5,max(1,zoom*value.magnification)) })
                }
                .background(DeskTheme.background)
                .safeAreaInset(edge:.bottom) {
                    HStack(spacing:16) {
                        Button { zoom = max(1,zoom - 0.5) } label: { Image(systemName:"minus.magnifyingglass").deskIcon() }
                            .accessibilityLabel("Zoom out").disabled(zoom <= 1)
                        Button("Fit page") { zoom = 1 }.buttonStyle(StudyButton())
                        Button { zoom = min(5,zoom + 0.5) } label: { Image(systemName:"plus.magnifyingglass").deskIcon() }
                            .accessibilityLabel("Zoom in").disabled(zoom >= 5)
                    }.frame(maxWidth:.infinity).padding(.vertical,6).background(DeskTheme.panel)
                }
                .navigationTitle(label).navigationBarTitleDisplayMode(.inline)
                .toolbar { Button("Done") { dismiss() } }
            } else {
                ContentUnavailableView("This page could not be loaded",systemImage:"photo")
                    .toolbar { Button("Close") { dismiss() } }
            }
        }
    }
}
