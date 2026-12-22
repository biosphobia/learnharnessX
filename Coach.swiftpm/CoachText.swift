import Foundation

// Render a view of the original answer. Keep notebook text, sync and model history unchanged.
struct CoachBlock: Equatable {
    enum Style: Equatable { case paragraph, heading, bullet, numbered(Int), code, visual, quote }
    let style: Style
    let text: String
    var number: Int? {
        if case .numbered(let n) = style { return n }
        return nil
    }

    private static let marker = try! NSRegularExpression(pattern: #"(?<!\S)([1-9][0-9]?)[)）](?=\s)"#)
    private static let ordered = try! NSRegularExpression(pattern: #"^([1-9][0-9]?)[.．](?=\s)"#)
    private static let heading = try! NSRegularExpression(pattern: #"^#{1,6}\s+"#)
    // Recognize complete consecutive inline lists saved in older notebooks. Don't
    // break decimals, function arguments, negative signs, or an isolated "1)".
    static func parse(_ message: String) -> [CoachBlock] {
        var result = [CoachBlock]()
        var code: [String]? = nil
        var visual = false
        var figures = 0
        let normalized = message.replacingOccurrences(of:"\r\n",with:"\n").replacingOccurrences(of:"\r",with:"\n")
        for raw in normalized.components(separatedBy:"\n") {
            let line = raw.trimmingCharacters(in:.whitespacesAndNewlines)
            if code != nil {
                if line == "```" {
                    let body = (code ?? []).joined(separator:"\n")
                    if !visual {
                        result.append(CoachBlock(style:.code,text:body))
                    } else if figures < 3 {
                        // Incomplete figures never appear as source while the reply streams.
                        result.append(CoachBlock(style:.visual,text:body.utf16.count <= 2400 ? body : ""))
                        figures += 1
                    } else if figures == 3 {
                        result.append(CoachBlock(style:.quote,text:"Only the first three figures are shown."))
                        figures += 1
                    }
                    code = nil
                    visual = false
                } else { code?.append(raw) }
                continue
            }
            if line.hasPrefix("```") {
                visual = line.dropFirst(3).trimmingCharacters(in:.whitespaces).lowercased() == "visual"
                code = []
                continue
            }
            if line.isEmpty || line == "`" || line == "``" { continue }
            let source = line as NSString
            let range = NSRange(location:0,length:source.length)
            if let prefix = heading.firstMatch(in:line,range:range) {
                result.append(CoachBlock(style:.heading,text:source.substring(from:NSMaxRange(prefix.range))))
                continue
            }
            if line.hasPrefix("UEC · ") && result.isEmpty {
                result.append(CoachBlock(style:.heading,text:line))
                continue
            }
            if line.hasPrefix("> ") {
                result.append(CoachBlock(style:.quote,text:String(line.dropFirst(2))))
                continue
            }
            if ["- ","* ","• "].contains(where:line.hasPrefix) {
                result.append(CoachBlock(style:.bullet,text:String(line.dropFirst(2))))
                continue
            }
            if let first = ordered.firstMatch(in:line,range:range), let n = Int(source.substring(with:first.range(at:1))) {
                let text = source.substring(from:NSMaxRange(first.range)).trimmingCharacters(in:.whitespaces)
                result.append(CoachBlock(style:.numbered(n),text:text))
                continue
            }
            let marks = marker.matches(in:line,range:range)
            let numbers = marks.map { Int(source.substring(with:$0.range(at:1))) ?? 0 }
            let inline = marks.count > 1 && numbers.first == 1 &&
                numbers.enumerated().allSatisfy { $0.element == $0.offset+1 }
            let count = inline ? marks.count : (marks.first?.range.location == 0 ? 1 : 0)
            if count == 0 {
                result.append(CoachBlock(style:.paragraph,text:line))
                continue
            }
            if marks[0].range.location > 0 {
                let intro = source.substring(to:marks[0].range.location).trimmingCharacters(in:.whitespaces)
                result.append(CoachBlock(style:.paragraph,text:intro))
            }
            for i in 0..<count {
                let start = NSMaxRange(marks[i].range)
                let end = i+1 < count ? marks[i+1].range.location : source.length
                let text = source.substring(with:NSRange(location:start,length:end-start)).trimmingCharacters(in:.whitespaces)
                result.append(CoachBlock(style:.numbered(numbers[i]),text:text))
            }
        }
        if visual, figures < 3 {
            // MessageStream holds incomplete fences back during generation.
            // In saved messages an unfinished block needs a readable fallback.
            result.append(CoachBlock(style:.visual,text:""))
        } else if !visual, let lines = code, !lines.isEmpty {
            result.append(CoachBlock(style:.code,text:lines.joined(separator:"\n")))
        }
        return result
    }

    // Constrain styling to explicit, paired Markdown. In particular '*' and '_'
    // in products and subscripts must not disappear in an inline Markdown parser.
    enum Inline: Equatable { case plain(String), bold(String), italic(String), code(String) }
    private static let emphasis = try! NSRegularExpression(
        pattern: #"`([^`\n]+)`|\*\*([^*\n]+)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])"#
    )
    static func runs(_ line:String) -> [Inline] {
        let s = line as NSString
        var end = 0
        var parts:[Inline] = []
        for run in emphasis.matches(in:line,range:NSRange(location:0,length:s.length)) {
            if run.range.location > end {
                parts.append(.plain(s.substring(with:NSRange(location:end,length:run.range.location-end))))
            }
            if run.range(at:1).location != NSNotFound { parts.append(.code(s.substring(with:run.range(at:1)))) }
            else if run.range(at:2).location != NSNotFound { parts.append(.bold(s.substring(with:run.range(at:2)))) }
            else { parts.append(.italic(s.substring(with:run.range(at:3)))) }
            end = NSMaxRange(run.range)
        }
        if end < s.length { parts.append(.plain(s.substring(from:end))) }
        return parts
    }
}

#if canImport(SwiftUI)
import SwiftUI

struct CoachText: View {
    let blocks:[CoachBlock]
    init(_ text:String) { blocks = CoachBlock.parse(text) }
    init(blocks:[CoachBlock]) { self.blocks = blocks }

    private func inline(_ line:String) -> Text {
        CoachBlock.runs(line).reduce(Text(verbatim:"")) { output, part in
            switch part {
            case .plain(let s): return output + Text(verbatim:s)
            case .bold(let s): return output + Text(verbatim:s).bold()
            case .italic(let s): return output + Text(verbatim:s).italic()
            case .code(let s): return output + Text(verbatim:s).font(.system(.body,design:.monospaced))
            }
        }
    }

    @ViewBuilder private func row(_ block:CoachBlock) -> some View {
        switch block.style {
        case .heading:
            inline(block.text).font(.headline).foregroundStyle(DeskTheme.accent).accessibilityAddTraits(.isHeader)
        case .numbered(let number):
            HStack(alignment:.firstTextBaseline,spacing:12) {
                Text("\(number)").font(.system(.subheadline,design:.rounded,weight:.bold)).monospacedDigit()
                    .foregroundStyle(DeskTheme.accent).frame(minWidth:32,minHeight:28)
                    .background(DeskTheme.accent.opacity(0.13),in:RoundedRectangle(cornerRadius:8))
                inline(block.text).frame(maxWidth:.infinity,alignment:.leading)
            }.padding(12).background(DeskTheme.raised,in:RoundedRectangle(cornerRadius:12))
            .accessibilityElement(children:.combine)
        case .bullet:
            HStack(alignment:.firstTextBaseline,spacing:10) {
                Text("•").bold().foregroundStyle(DeskTheme.accent)
                inline(block.text)
            }
        case .visual:
            CoachFigure(source:block.text)
        case .code:
            ScrollView(.horizontal) {
                Text(verbatim:block.text).font(.system(.body,design:.monospaced))
                    .fixedSize(horizontal:true,vertical:true).padding(12)
            }.background(.black.opacity(0.22),in:RoundedRectangle(cornerRadius:12))
        case .quote:
            inline(block.text).padding(.leading,14)
                .overlay(alignment:.leading) { Capsule().fill(.mint.opacity(0.7)).frame(width:3) }
        case .paragraph:
            inline(block.text)
        }
    }

    var body:some View {
        VStack(alignment:.leading,spacing:12) {
            ForEach(blocks.indices,id:\.self) { i in
                row(blocks[i]).fixedSize(horizontal:false,vertical:true)
            }
        }
        .font(.body).lineSpacing(5).lineLimit(nil).textSelection(.enabled)
        .frame(maxWidth:.infinity,alignment:.leading)
    }
}

// The board remains usable while a student works through long prompts. Paging
// changes only the visible portion of the prompt, never the answer or timer.
struct CoachExcerpt:View {
    let value:String
    let diagnostic:Bool
    var fullHeight = false
    @Binding var index:Int
    let open:()->Void

    var body:some View {
        let all = CoachBlock.parse(value)
        let questions = all.filter { $0.number != nil }
        // Older saved assessments include a Japanese probe. Keep them readable
        // without adding it to the seven-question intensive assessment.
        let count = questions.count
        let paged = diagnostic && (7...8).contains(count) && questions.compactMap(\.number) == Array(1...count)
        let current = max(0,min(index,count-1))
        let shown = paged ? [questions[current]] : all
        VStack(alignment:.leading,spacing:6) {
            if paged {
                HStack {
                    Button("All \(count) questions",action:open)
                    Spacer()
                    Button { index = max(0,current-1) } label: { Image(systemName:"chevron.left").deskIcon() }
                        .disabled(current == 0).accessibilityLabel("Previous question")
                    Text("Q\(current+1) of \(count)").monospacedDigit().font(.subheadline.weight(.medium))
                    Button { index = min(count-1,current+1) } label: { Image(systemName:"chevron.right").deskIcon() }
                        .disabled(current == count-1).accessibilityLabel("Next question")
                }
                Text("No notes · Explain one step for each answer. Write ? if unsure.").font(.footnote).foregroundStyle(.secondary)
            }
            if fullHeight {
                CoachText(blocks:shown)
            } else {
                ViewThatFits(in:.vertical) {
                    CoachText(blocks:shown).fixedSize(horizontal:false,vertical:true)
                    ScrollView { CoachText(blocks:shown).padding(.trailing,6) }
                        .scrollIndicators(.visible).id(index)
                }.frame(maxHeight:166)
            }
        }
    }
}

struct QuickCheckRows:View {
    @ObservedObject var s:Session
    let check:QuickCheck
    let onPick:()->Void

    var body:some View {
        let draft = s.lesson.thoughts
        let selected = check.selected(in:draft)
        VStack(alignment:.leading,spacing:7) {
            Text("Choose one, then tap Check.").font(.subheadline).foregroundStyle(DeskTheme.muted)
            ForEach(check.answers,id:\.self) { answer in
                let chosen = answer == selected
                Button {
                    guard !s.busy, s.lesson.pick(answer,for:check.entryID) else { return }
                    onPick()
                } label: {
                    HStack(spacing:10) {
                        Text(verbatim:String(answer.prefix(1))).font(.subheadline.bold())
                            .foregroundStyle(DeskTheme.accent).frame(width:26,height:26)
                            .background(DeskTheme.accent.opacity(0.12),in:Circle())
                        Text(verbatim:answer == "?" ? "Not sure" : String(answer.dropFirst(3)))
                            .foregroundStyle(DeskTheme.text).multilineTextAlignment(.leading)
                            .fixedSize(horizontal:false,vertical:true)
                            .frame(maxWidth:.infinity,alignment:.leading)
                        if chosen { Image(systemName:"checkmark").foregroundStyle(DeskTheme.accent) }
                    }
                    .padding(.horizontal,10).padding(.vertical,6).frame(minHeight:44)
                    .background(chosen ? DeskTheme.accent.opacity(0.12) : DeskTheme.raised,in:RoundedRectangle(cornerRadius:12))
                    .overlay(RoundedRectangle(cornerRadius:12).strokeBorder(chosen ? DeskTheme.accent : DeskTheme.line))
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(chosen ? .isSelected : [])
                .disabled(s.busy || check.toggling(answer,in:draft).utf16.count > 20_000)
            }
        }
    }
}

struct CoachReader:View {
    @ObservedObject var s:Session
    @Environment(\.dismiss) var dismiss

    var body:some View {
        let quick = s.streaming.isEmpty ? s.lesson.quickCheck : nil
        let text = s.streaming.isEmpty ? (quick?.body ?? s.lesson.entries.last(where:{$0.coach})?.text ?? "") : s.streaming
        NavigationStack {
            ScrollView {
                VStack(alignment:.leading,spacing:12) {
                    if s.course.timer?.active == nil { PromptTimerOffer(s:s) }
                    else { TimerStrip(s:s) }
                    CoachText(text).padding(18).deskSurface()
                    if let quick { QuickCheckRows(s:s,check:quick) { dismiss() } }
                }.frame(maxWidth:720,alignment:.leading).padding(24)
            }
            .background(slate)
            .navigationTitle(s.course.uec?.diagnostic == true ? "Starting assessment" : "Coach")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { Button("Done") { dismiss() } }
        }.presentationDetents([.large])
    }
}
#endif
