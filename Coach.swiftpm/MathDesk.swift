import SwiftUI
struct MathDesk:View {
    @State private var expression = "(x+2)^2"
    @State private var compare = "x^2+4x+4"
    @State private var x = 1.0
    @Environment(\.dismiss) var dismiss
    var body:some View {
        NavigationStack {
            Form {
                Section("Polynomial in x") {
                    TextField("f(x)",text:$expression)
                    TextField("Compare with…",text:$compare)
                    Text("Use + − * /, parentheses and nonnegative powers through 32. Division by constants only. Results use floating point.").font(.footnote)
                }.autocorrectionDisabled().textInputAutocapitalization(.never)
                if let p = try? Polynomial.parse(expression) {
                    Section("Local calculation") {
                        Text("Expanded · "+p.description)
                        Text("Derivative · "+p.slope.description)
                        Text("Antiderivative · "+p.integral.description+" + C")
                        Text(Polynomial.check(expression+"="+compare))
                        Slider(value:$x,in:-5...5,step:0.1)
                        Text("x = \(x,specifier:"%.1f")   f(x) = \(p.at(x),specifier:"%.5g")   slope = \(p.slope.at(x),specifier:"%.5g")")
                        Curve(p:p,x:x).frame(height:210)
                        Text("x from −5 to 5 · vertical scale fits the curve").font(.caption)
                    }.textSelection(.enabled)
                } else { Text("Check the expression or degree.") }
            }.navigationTitle("Math check").toolbar { Button("Done") { dismiss() } }
        }
    }
}
struct Curve:View {
    let p:Polynomial
    let x:Double
    var body:some View {
        Canvas { c,size in
            let xs = (0...200).map{Double($0)/20-5}
            let values = xs.map { abs(p.at($0)) }
            guard let peak = values.max(),peak.isFinite else { return }
            func point(_ t:Double) -> CGPoint {
                CGPoint(x:size.width*CGFloat((t+5)/10),y:size.height*CGFloat(0.5-0.45*(p.at(t)/max(1,peak))))
            }
            var axes = Path()
            axes.move(to:CGPoint(x:0,y:size.height/2))
            axes.addLine(to:CGPoint(x:size.width,y:size.height/2))
            axes.move(to:CGPoint(x:size.width/2,y:0))
            axes.addLine(to:CGPoint(x:size.width/2,y:size.height))
            c.stroke(axes,with:.color(.secondary))
            var path = Path()
            path.move(to:point(-5))
            for t in xs { path.addLine(to:point(t)) }
            c.stroke(path,with:.color(.mint),lineWidth:2)
            let dot = point(x)
            c.fill(Path(ellipseIn:CGRect(x:dot.x-5,y:dot.y-5,width:10,height:10)),with:.color(.orange))
        }
    }
}
