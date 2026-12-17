// From the repository root:
// swiftc -parse-as-library Coach.swiftpm/CoachText.swift tests/handoff/formatting.swift -o /tmp/coach-format && /tmp/coach-format
import Foundation

@main struct FormattingChecks {
    static func main() throws {
        let source = try String(contentsOfFile:"curriculum/uec.tsv",encoding:.utf8)
        let question = String(source.split(separator:"\n")[0].split(separator:"|")[1])
        let legacy = question.replacingOccurrences(of:"\\n",with:" ")
        let spaced = question.replacingOccurrences(of:"\\n",with:"\n")
        for text in [legacy,spaced] {
            let blocks = CoachBlock.parse("UEC · 2026-12-16 · Starting point\n\n" + text + "\n\nCheck when ready.")
            precondition(blocks.first?.style == .heading)
            precondition(blocks.compactMap(\.number) == Array(1...8))
            precondition(blocks.first { $0.number == 4 }?.text.contains("x²") == true)
            precondition(blocks.first { $0.number == 8 }?.text.contains("自習室") == true)
            precondition(blocks.last?.text == "Check when ready.")
        }
        let list = CoachBlock.parse("## Compare\n1. **First**\n2. *Second*\n- Boundary\n> Why?\n```swift\n  let v = 2*3*4\n```")
        precondition(list.map(\.style) == [.heading,.numbered(1),.numbered(2),.bullet,.quote,.code])
        precondition(list.last?.text == "  let v = 2*3*4")
        precondition(CoachBlock.runs("**First** *then* `a_b`") == [.bold("First"),.plain(" "),.italic("then"),.plain(" "),.code("a_b")])
        for line in ["x_1 = 2*3*4", "f(1) = 2.5 and g(2) = -6.2", "Compare x < 1. Then x < 2. Why?", "区間 [0, 1) の値", "t = 1.25"] {
            precondition(CoachBlock.parse(line) == [CoachBlock(style:.paragraph,text:line)])
            precondition(CoachBlock.runs(line) == [.plain(line)])
        }
        precondition(CoachBlock.parse("仮定 🌊 1) x² 2) 条件").last?.text == "条件")
        print("Coach text · old and new assessment, mixed Japanese, Unicode math, code and headings passed")
    }
}
