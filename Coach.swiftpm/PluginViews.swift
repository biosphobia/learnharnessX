import SwiftUI

struct PluginLibrary:View {
    @ObservedObject var s:Session
    @ObservedObject var hub:PluginHub
    @Environment(\.dismiss) var dismiss
    @State private var query = ""
    @State private var attach = false
    @State private var deletion:StudyPlugin?
    var body:some View {
        NavigationStack {
            List {
                composer
                Section("Saved on this iPad") {
                    ForEach(hub.items.filter { $0.matches(query) }) { item in
                        row(item)
                    }
                    if hub.items.filter({ $0.matches(query) }).isEmpty { Text("No saved plugins match.").foregroundStyle(.secondary) }
                }
                Section {
                    Toggle("Let Coach suggest builds and edits",isOn:$hub.suggestions)
                    Text("Suggestions need your approval. Opening a saved tool uses no Astra tokens. Each build or edit uses your ChatGPT allowance.").font(.footnote)
                }
            }
            .studyList()
            .disabled(!s.pluginsAllowed)
            .navigationTitle("Plugins")
            .navigationBarTitleDisplayMode(.inline)
            .searchable(text:$query,prompt:"Search names, descriptions and prompts")
            .toolbar { Button("Done") { dismiss() } }
            .alert("Delete this plugin and its previous version?",isPresented:Binding(get:{deletion != nil},set:{if !$0 { deletion = nil }}),presenting:deletion) { item in
                Button("Delete",role:.destructive) { hub.delete(item.id) }
                Button("Cancel",role:.cancel) {}
            }
        }
    }
    var composer:some View {
        Section(hub.item(hub.editing).map { "Edit "+$0.current.title } ?? "Create with Astra") {
            TextField(hub.editing == nil ? "Describe an interactive tool…" : "What should change?",text:$hub.draft,axis:.vertical)
                .lineLimit(2...6).disabled(hub.building)
            Toggle("Include current ink and typed page",isOn:$attach).disabled(hub.building)
            if !hub.notice.isEmpty { Text(hub.notice).foregroundStyle(.orange).font(.subheadline) }
            if hub.building {
                HStack { ProgressView(); Text(hub.status); Spacer(); Button("Cancel") { hub.cancel() } }
            } else {
                if hub.editing == nil && !hub.draft.isEmpty {
                    ForEach(Array(PluginRules.ranked(hub.items,for:hub.draft).prefix(2)).filter { tool in
                        hub.draft.split(separator:" ").contains { $0.count >= 4 && tool.matches(String($0)) }
                    }) { tool in
                        Button("Reuse "+tool.current.title) { hub.open(tool.id); dismiss() }
                    }
                }
                let exact = hub.editing == nil && PluginRules.exact(hub.draft,hub.items) != nil
                Button(exact ? "Open saved match" : (hub.editing == nil ? "Build plugin" : "Apply edit with Astra")) { submit(false) }
                    .disabled(hub.draft.trimmingCharacters(in:.whitespacesAndNewlines).isEmpty)
                if exact { Button("Build a separate version") { submit(true) } }
                if hub.editing != nil { Button("Cancel edit") { hub.resetDraft() } }
            }
            Text("Astra receives the request, existing source for edits and any page you choose to include. Generated tools can make mistakes. Don’t enter passwords or personal data.").font(.footnote).foregroundStyle(.secondary)
        }
    }
    func submit(_ force:Bool) {
        guard s.pluginsAllowed else { return }
        if hub.build(account:s.account,board:attach ? s.pad.image() : nil,typed:attach ? s.sheet.typed : "",forceNew:force) { dismiss() }
    }
    func row(_ item:StudyPlugin) -> some View {
        VStack(alignment:.leading,spacing:8) {
            HStack {
                Text(item.current.title).font(.headline)
                Spacer()
                Text("v\(item.version)").font(.caption.monospacedDigit()).foregroundStyle(.secondary)
            }
            Text(item.current.summary).font(.subheadline)
            HStack {
                Button("Open") { hub.open(item.id); dismiss() }
                Button("Edit") { hub.resetDraft(); hub.editing = item.id; query = "" }.disabled(hub.building)
                Spacer()
                Menu {
                    if item.previous != nil { Button("Restore previous version") { hub.restore(item.id); dismiss() } }
                    Button("Delete",role:.destructive) { deletion = item }
                } label: { Image(systemName:"ellipsis.circle").frame(width:44,height:35) }.disabled(hub.building)
            }.buttonStyle(.borderless)
        }
    }
}
struct ToolPane:View {
    @ObservedObject var hub:PluginHub
    let item:StudyPlugin
    @Binding var expanded:Bool
    let edit:()->Void
    var body:some View {
        VStack(spacing:0) {
            HStack {
                Text(item.current.title).font(.headline).lineLimit(1)
                Text("v\(item.version)").font(.caption.monospacedDigit()).foregroundStyle(DeskTheme.muted)
                Spacer()
                Button("Edit",action:edit).disabled(hub.building)
                Button { expanded.toggle() } label:{
                    Image(systemName:expanded ? "arrow.down.right.and.arrow.up.left" : "arrow.up.left.and.arrow.down.right").frame(width:44,height:44)
                }.accessibilityLabel(expanded ? "Dock" : "Expand")
                Button { hub.active = nil; expanded = false } label:{ Image(systemName:"xmark").frame(width:44,height:44) }.accessibilityLabel("Close plugin")
            }.padding(.horizontal,10).tint(DeskTheme.accent)
            Divider()
            PluginWeb(item:item).id(item.id.uuidString+"-"+String(item.version))
        }.background(DeskTheme.panel).clipShape(RoundedRectangle(cornerRadius:16))
        .overlay(RoundedRectangle(cornerRadius:16).stroke(DeskTheme.line).allowsHitTesting(false))
        .shadow(radius:10)
    }
}
