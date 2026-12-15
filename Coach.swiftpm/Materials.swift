import UIKit
import PDFKit
import Vision

enum Intake {
    static func text(_ image:UIImage) -> String {
        guard let cg = image.cgImage else { return "" }
        let req = VNRecognizeTextRequest()
        req.recognitionLevel = .accurate
        req.usesLanguageCorrection = false
        try? VNImageRequestHandler(cgImage:cg,options:[:]).perform([req])
        return req.results?.compactMap { $0.topCandidates(1).first?.string }.joined(separator:"\n") ?? ""
    }
    static func read(_ url:URL,kind:Resource.Kind) throws -> Resource {
        let granted = url.startAccessingSecurityScopedResource()
        defer { if granted { url.stopAccessingSecurityScopedResource() } }
        let file = try FileHandle(forReadingFrom:url)
        defer { try? file.close() }
        guard let data = try file.read(upToCount:32_000_001),data.count <= 32_000_000 else { throw Failure("Select a file under 32 MB.") }
        var item = Resource(name:url.lastPathComponent,kind:kind,text:"")
        if data.starts(with:Data("%PDF-".utf8)) {
            guard let doc = PDFDocument(data:data), !doc.isLocked,doc.pageCount > 0 else { throw Failure("The PDF is locked or unreadable.") }
            let full = !item.study
            guard doc.pageCount <= (full ? 16 : 250) else { throw Failure("Split into up to 16 pages for reserved exams and keys, or 250 for study.") }
            for i in 0..<doc.pageCount {
                try autoreleasepool {
                    guard let page = doc.page(at:i) else { throw Failure("Missing PDF page.") }
                    var content = page.string ?? ""
                    if full || i < 4 || content.count < 20 {
                        let pic = page.thumbnail(of:CGSize(width:1350,height:1750),for:.mediaBox)
                        if content.count < 20 { content = text(pic) }
                        if full || i < 4, let jpeg = pic.jpegData(compressionQuality:0.78) { item.images.append(jpeg) }
                    }
                    item.text += "\n[Page \(i+1)]\n"+content
                }
            }
        } else if let image = UIImage(data:data) {
            let factor = min(1,1800/max(image.size.width,image.size.height))
            let size = CGSize(width:image.size.width*factor,height:image.size.height*factor)
            let fmt = UIGraphicsImageRendererFormat()
            fmt.scale = 1
            let pic = UIGraphicsImageRenderer(size:size,format:fmt).image { _ in image.draw(in:CGRect(origin:.zero,size:size)) }
            item.text = text(pic)
            if let jpeg = pic.jpegData(compressionQuality:0.8) { item.images = [jpeg] }
        } else if let content = String(data:data,encoding:.utf8), !content.contains("\0") {
            item.text = content
        } else { throw Failure("Choose PDF, image, Markdown or UTF-8 text.") }
        guard item.text.count <= 900000, !item.text.isEmpty || !item.images.isEmpty else { throw Failure("Choose a smaller, nonempty document.") }
        return item
    }
}
