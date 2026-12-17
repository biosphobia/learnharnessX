import Foundation

// Portable interchange with the same local layout engine as the phone.
// Only typed drawing primitives cross into the native view.
struct FigureScene:Decodable, Sendable {
    struct Item:Decodable, Sendable {
        enum Kind:String, Decodable, Sendable { case path, circle, text }
        let kind:Kind
        let points:[CGPoint]?
        let x,y,r,width,size:CGFloat?
        let stroke,fill,text,color,align:String?
        let closed,dashed,bold:Bool?
    }
    let width,height:CGFloat
    let title,alt:String
    let items:[Item]

    static func decode(_ json:String) -> FigureScene? {
        guard json.utf8.count <= 1_000_000,
              let scene = try? JSONDecoder().decode(FigureScene.self,from:Data(json.utf8)),
              (1...2048).contains(scene.width), (1...2048).contains(scene.height),
              (1...1500).contains(scene.items.count) else { return nil }
        return scene
    }
}

#if canImport(SwiftUI) && canImport(JavaScriptCore)
import SwiftUI
import JavaScriptCore

// A single serial, off-main compiler for the app. Reuse the loaded engine
// and a bounded cache when a reply streams, reflows or reopens in History.
private actor FigureCompiler {
    static let shared = FigureCompiler()
    private var engine:JSContext?
    private var recent:[(String,FigureScene?)] = []

    func draw(_ source:String) -> FigureScene? {
        guard !source.isEmpty, source.utf16.count <= 2400 else { return nil }
        if let cached = recent.first(where:{ $0.0 == source }) { return cached.1 }
        let scene = compile(source)
        if recent.count >= 24 { recent.removeFirst() }
        recent.append((source,scene))
        return scene
    }

    private func compile(_ source:String) -> FigureScene? {
        if engine == nil {
            guard let context = JSContext() else { return nil }
            // The only script here ships with Coach. Pass untrusted model
            // output and imported notebook text strictly as string arguments.
            context.evaluateScript(CoachFigureEngine.source)
            guard context.exception == nil else { return nil }
            engine = context
        }
        guard let context = engine else { return nil }
        context.exception = nil
        guard let draw = context.objectForKeyedSubscript("drawCoachFigure"), draw.isObject,
              let value = draw.call(withArguments:[source]), context.exception == nil,
              value.isString, let json = value.toString() else { return nil }
        return FigureScene.decode(json)
    }
}

private let figureInk = Color(red:11/255.0,green:25/255.0,blue:33/255.0)

private func ink(_ hex:String?) -> Color? {
    guard let hex, hex.first == "#", hex.count == 7 || hex.count == 9,
          let raw = UInt32(hex.dropFirst(),radix:16) else { return nil }
    let rgba = hex.count == 9 ? raw : (raw << 8) | 255
    return Color(.sRGB,red:Double(rgba >> 24)/255,green:Double((rgba >> 16) & 255)/255,
                 blue:Double((rgba >> 8) & 255)/255,opacity:Double(rgba & 255)/255)
}

private extension FigureScene.Item {
    func paint(_ context:inout GraphicsContext) {
        var path = Path()
        switch kind {
        case .text:
            guard let x, let y, let size, let text, let tint = ink(color) else { return }
            let anchor:UnitPoint = align == "start" ? .leading : align == "end" ? .trailing : .center
            let label = Text(verbatim:text).font(.system(size:size,weight:bold == true ? .bold : .regular))
                .foregroundColor(tint)
            context.draw(label,at:CGPoint(x:x,y:y),anchor:anchor)
            return
        case .path:
            guard let points, let first = points.first else { return }
            path.move(to:first)
            for point in points.dropFirst() { path.addLine(to:point) }
            if closed == true { path.closeSubpath() }
        case .circle:
            guard let x, let y, let r, r > 0 else { return }
            path.addEllipse(in:CGRect(x:x-r,y:y-r,width:2*r,height:2*r))
        }
        if let tint = ink(fill) { context.fill(path,with:.color(tint)) }
        if let tint = ink(stroke), let width, width > 0 {
            let style = StrokeStyle(lineWidth:width,lineCap:.round,lineJoin:.round,
                                    dash:dashed == true ? [5,4] : [])
            context.stroke(path,with:.color(tint),style:style)
        }
    }
}

private struct FigureCanvas:View {
    let scene:FigureScene
    var body:some View {
        Canvas { context,size in
            let scale = min(size.width/scene.width,size.height/scene.height)
            context.translateBy(x:(size.width-scene.width*scale)/2,y:(size.height-scene.height*scale)/2)
            context.scaleBy(x:scale,y:scale)
            for item in scene.items { item.paint(&context) }
        }
        .aspectRatio(scene.width/scene.height,contentMode:.fit)
        .background(figureInk)
        .clipped()
        .accessibilityLabel(scene.alt)
    }
}

struct CoachFigure:View {
    let source:String
    @State private var loaded:String?
    @State private var scene:FigureScene?
    @State private var expanded = false

    var body:some View {
        Group {
            if loaded != source {
                ProgressView("Drawing…").frame(maxWidth:.infinity,minHeight:110)
            } else if let scene {
                Button { expanded = true } label: {
                    VStack(alignment:.leading,spacing:0) {
                        HStack {
                            Text(verbatim:scene.title).font(.subheadline.weight(.semibold))
                            Spacer(minLength:4)
                            Image(systemName:"arrow.up.left.and.arrow.down.right").deskIcon()
                                .foregroundStyle(DeskTheme.accent)
                        }
                        .padding(.leading,12).padding(.vertical,4).foregroundStyle(DeskTheme.text)
                        FigureCanvas(scene:scene)
                    }
                    .frame(maxWidth:.infinity)
                    .deskSurface(radius:12,color:DeskTheme.raised)
                    .clipShape(RoundedRectangle(cornerRadius:12,style:.continuous))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .frame(maxWidth:560)
                .frame(maxWidth:.infinity)
                .accessibilityLabel(Text(verbatim:scene.alt))
                .accessibilityHint("Open figure for zooming")
                .fullScreenCover(isPresented:$expanded) { FigureReader(scene:scene) }
            } else {
                Label("Figure unavailable. Ask Coach to redraw it.",systemImage:"photo")
                    .font(.footnote).foregroundStyle(DeskTheme.muted)
            }
        }
        .task(id:source) {
            let result = await FigureCompiler.shared.draw(source)
            guard !Task.isCancelled else { return }
            scene = result
            loaded = source
        }
    }
}

private struct FigureReader:View {
    let scene:FigureScene
    @Environment(\.dismiss) private var dismiss
    @State private var zoom:CGFloat = 1
    @GestureState private var pinch:CGFloat = 1

    var body:some View {
        NavigationStack {
            GeometryReader { area in
                let fit = min(area.size.width/scene.width,area.size.height/scene.height)
                let scale = fit * min(4,max(1,zoom*pinch))
                ScrollView([.horizontal,.vertical]) {
                    FigureCanvas(scene:scene)
                        .frame(width:scene.width*scale,height:scene.height*scale)
                        .frame(minWidth:area.size.width,minHeight:area.size.height)
                }
                .simultaneousGesture(MagnifyGesture()
                    .updating($pinch) { value,state,_ in state = value.magnification }
                    .onEnded { value in zoom = min(4,max(1,zoom*value.magnification)) })
            }
            .background(figureInk)
            .safeAreaInset(edge:.bottom) {
                HStack(spacing:16) {
                    Button { zoom = max(1,zoom-0.5) } label: { Image(systemName:"minus.magnifyingglass").deskIcon() }
                        .accessibilityLabel("Zoom out").disabled(zoom <= 1)
                    Button("Fit figure") { zoom = 1 }.buttonStyle(StudyButton())
                    Button { zoom = min(4,zoom+0.5) } label: { Image(systemName:"plus.magnifyingglass").deskIcon() }
                        .accessibilityLabel("Zoom in").disabled(zoom >= 4)
                }
                .frame(maxWidth:.infinity).padding(.vertical,6).background(DeskTheme.panel)
            }
            .navigationTitle(scene.title).navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
#endif
