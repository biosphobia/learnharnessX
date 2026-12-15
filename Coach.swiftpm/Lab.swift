import SwiftUI

struct RampLab:View {
    @ObservedObject var s:Session
    @Environment(\.dismiss) var dismiss
    @State private var speed = 2.0
    @State private var acceleration = 1.0
    @State private var duration = 4.0
    @State private var predicted = ""
    @State private var reveal = false
    @State private var transfer = ""
    @State private var checked = false
    var displacement:Double { speed*duration + acceleration*duration*duration/2 }
    var explanation:String {
        "Each narrow slice of time contributes velocity times time. Together the slices fill the area below the line. The rectangle gives \(speed*duration) m and the triangle adds \(acceleration*duration*duration/2) m. Total displacement is \(displacement) m."
    }
    var body:some View {
        NavigationStack {
            Form {
                Section("Offline experiment  ·  Motion") {
                    Text("A cart accelerates steadily. How far will it travel? Sketch your reasoning on the Blackboard or predict a distance below.")
                    ChartLine(v:speed,a:acceleration,t:duration,show:reveal)
                        .frame(height:195).padding(8)
                    Stepper("Initial velocity  \(speed, specifier:"%.0f") m/s",value:$speed,in:0...6)
                    Stepper("Acceleration  \(acceleration, specifier:"%.1f") m/s²",value:$acceleration,in:0...4,step:0.5)
                    Stepper("Time  \(duration, specifier:"%.0f") s",value:$duration,in:1...8)
                    Button("Copy problem to Blackboard") {
                        s.openLesson(nil)
                        s.lesson.goal = "Derive displacement from a velocity–time graph"
                        s.sheet.typed = "A cart starts at \(speed) m/s and accelerates at \(acceleration) m/s² for \(duration) s. How far does it travel? Explain with an area."
                        dismiss()
                    }
                }
                Section("Predict") {
                    TextField("Distance in metres",text:$predicted).keyboardType(.decimalPad)
                    Button("Compare my prediction") { reveal = true }.disabled(Double(predicted) == nil)
                    if reveal {
                        Text(abs((Double(predicted) ?? 0)-displacement) < 0.001 ? "Your distance matches. Can you explain the triangle?" : "Look at the area under the line. Which part is missing from your estimate?")
                        Text(explanation)
                        Button("Hear explanation") { s.voice.speak(explanation,s.book.prefs) }
                    }
                }
                if reveal {
                    Section("Try a different situation") {
                        Text("A bike slows steadily from 8 m/s to rest in 3 s. How far does it roll?")
                        TextField("Metres",text:$transfer).keyboardType(.decimalPad)
                        Button("Check") { checked = true }
                        if checked { Text(Double(transfer) == 12 ? "Yes. The triangle is reversed and still has area ½ × 8 × 3 = 12 m." : "Sketch the falling line. How much of an 8 by 3 rectangle lies below it?") }
                    }
                }
            }
            .onChange(of:[speed,acceleration,duration]) { _,_ in reveal = false; checked = false; predicted = ""; transfer = "" }
            .navigationTitle("Motion lab")
            .toolbar { Button("Done") { dismiss() } }
        }
    }
}
struct ChartLine:View {
    let v,a,t:Double
    let show:Bool
    var body:some View {
        Canvas { c,size in
            let x:CGFloat = 35, y = size.height-28, right = size.width-32
            let factor = (y-30)/CGFloat(max(1,v+a*t))
            let first = y-CGFloat(v)*factor, end = y-CGFloat(v+a*t)*factor
            var axes = Path()
            axes.move(to:CGPoint(x:x,y:16)); axes.addLine(to:CGPoint(x:x,y:y)); axes.addLine(to:CGPoint(x:right+10,y:y))
            c.stroke(axes,with:.color(.secondary),lineWidth:1)
            var line = Path()
            line.move(to:CGPoint(x:x,y:first)); line.addLine(to:CGPoint(x:right,y:end))
            c.stroke(line,with:.color(.mint),lineWidth:3)
            if show {
                line.addLine(to:CGPoint(x:right,y:first)); line.closeSubpath()
                c.fill(line,with:.color(.mint.opacity(0.34)))
                c.fill(Path(CGRect(x:x,y:first,width:right-x,height:y-first)),with:.color(.cyan.opacity(0.25)))
            }
            c.draw(Text("v (m/s)").font(.caption),at:CGPoint(x:x+14,y:6))
            c.draw(Text("\(v, specifier:"%.0f")").font(.caption),at:CGPoint(x:15,y:first))
            c.draw(Text("\(v+a*t, specifier:"%.1f")").font(.caption),at:CGPoint(x:right,y:end-15))
            c.draw(Text("\(t, specifier:"%.0f") s").font(.caption),at:CGPoint(x:right,y:y+17))
        }
    }
}
