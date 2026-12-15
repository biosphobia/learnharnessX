import PencilKit
import SwiftUI

enum Tool: String, CaseIterable {
    case pen = "pencil.tip", marker = "highlighter", erase = "eraser", select = "lasso"
}
@MainActor final class Pad: ObservableObject {
    let view = PKCanvasView()
    @Published var tool = Tool.pen
    @Published var color = 0
    static let colors:[UIColor] = [.white,.systemMint,.systemYellow,.systemPink,.systemCyan]
    var loaded: UUID?
    var onEdit:(()->Void)?
    init() {
        view.overrideUserInterfaceStyle = .dark
        view.backgroundColor = .clear
        view.isOpaque = false
        view.contentSize = CGSize(width:2200,height:3000)
        view.minimumZoomScale = 0.35
        view.maximumZoomScale = 4
        view.alwaysBounceVertical = true
    }
    func load(_ page:SheetData) {
        loaded = nil
        view.drawing = (try? PKDrawing(data:page.ink)) ?? PKDrawing()
        view.undoManager?.removeAllActions()
        view.setZoomScale(1,animated:false)
        view.setContentOffset(.zero,animated:false)
        loaded = page.id
    }
    func image() -> String? {
        let drawing = view.drawing
        guard !drawing.strokes.isEmpty else { return nil }
        let rect = drawing.bounds.insetBy(dx:-24,dy:-24)
        let scale = min(2,1800/max(rect.width,rect.height))
        let fmt = UIGraphicsImageRendererFormat()
        fmt.scale = 1
        fmt.opaque = true
        let size = CGSize(width:rect.width*scale,height:rect.height*scale)
        var image:UIImage?
        view.traitCollection.performAsCurrent {
            image = UIGraphicsImageRenderer(size:size,format:fmt).image { c in
                UIColor(red:0.055,green:0.10,blue:0.12,alpha:1).setFill()
                c.fill(CGRect(origin:.zero,size:size))
                drawing.image(from:rect,scale:scale).draw(in:CGRect(origin:.zero,size:size))
            }
        }
        return image?.jpegData(compressionQuality:0.87)?.base64EncodedString()
    }
}
struct Blackboard: UIViewRepresentable {
    @ObservedObject var pad:Pad
    let pencilOnly:Bool
    final class Delegate:NSObject,PKCanvasViewDelegate {
        weak var pad:Pad?
        func canvasViewDrawingDidChange(_ canvasView:PKCanvasView) { pad?.onEdit?() }
    }
    func makeCoordinator() -> Delegate { Delegate() }
    func makeUIView(context:Context) -> PKCanvasView {
        context.coordinator.pad = pad
        pad.view.delegate = context.coordinator
        return pad.view
    }
    func updateUIView(_ view:PKCanvasView,context:Context) {
        view.drawingPolicy = pencilOnly ? .pencilOnly : .anyInput
        let ink = Pad.colors[pad.color]
        switch pad.tool {
        case .pen: view.tool = PKInkingTool(.pen,color:ink,width:3)
        case .marker: view.tool = PKInkingTool(.marker,color:ink,width:18)
        case .erase: view.tool = PKEraserTool(.vector)
        case .select: view.tool = PKLassoTool()
        }
    }
}
struct Paper:View {
    let style:String
    var body:some View {
        Canvas { c,size in
            guard style != "Plain" else { return }
            var path = Path()
            for x in stride(from:CGFloat(0),through:size.width,by:26) {
                if style == "Grid" {
                    path.move(to:CGPoint(x:x,y:0)); path.addLine(to:CGPoint(x:x,y:size.height))
                } else {
                    for y in stride(from:CGFloat(0),through:size.height,by:26) {
                        path.addEllipse(in:CGRect(x:x,y:y,width:1.6,height:1.6))
                    }
                }
            }
            if style == "Grid" {
                for y in stride(from:CGFloat(0),through:size.height,by:26) {
                    path.move(to:CGPoint(x:0,y:y)); path.addLine(to:CGPoint(x:size.width,y:y))
                }
                c.stroke(path,with:.color(.white.opacity(0.11)),lineWidth:0.7)
            } else { c.fill(path,with:.color(.white.opacity(0.22))) }
        }.allowsHitTesting(false)
    }
}
