import SwiftUI
#if canImport(JavaScriptCore)
import JavaScriptCore
#endif

@MainActor final class PluginHub:ObservableObject {
    @Published private(set) var items:[StudyPlugin] = []
    @Published var active:UUID?
    @Published var offer:ToolOffer?
    @Published var draft = ""
    @Published var editing:UUID?
    @Published var notice = ""
    @Published var building = false
    @Published var status = ""
    @Published var suggestions = UserDefaults.standard.object(forKey:"pluginSuggestions") as? Bool ?? true {
        didSet {
            UserDefaults.standard.set(suggestions,forKey:"pluginSuggestions")
            if !suggestions { offer = nil }
        }
    }
    private var buildTask:Task<Void,Never>?
    private var generation = UUID()
    private var declined:[UUID:Date] = [:]
    private let disk:PluginCatalog
    private var readable = false
    init(disk:PluginCatalog = PluginCatalog()) {
        self.disk = disk
        do { items = try disk.read(); readable = true }
        catch { notice = "Cannot load plugins. Library changes are disabled to preserve your files." }
    }
    func item(_ id:UUID?) -> StudyPlugin? { items.first { $0.id == id } }
    func canOffer(_ id:UUID) -> Bool {
        suggestions && !building && offer == nil && (declined[id] ?? .distantPast) < Date()
    }
    func decline() {
        if let offer { declined[offer.lesson] = Date().addingTimeInterval(900) }
        offer = nil
    }
    func open(_ id:UUID) {
        guard item(id) != nil else { return }
        active = id
        offer = nil
        notice = ""
    }
    func stage(_ proposal:ToolOffer) {
        if proposal.reuse, let id = proposal.target { open(id); return }
        draft = proposal.prompt
        editing = proposal.target
        notice = proposal.why
        offer = nil
    }
    func resetDraft() { editing = nil; draft = ""; notice = "" }
    func addTransferred(_ additions:[StudyPlugin]) throws {
        guard readable,!building else { throw Failure("Plugin library is busy or unavailable.") }
        let next = try PluginRules.merged(items,additions)
        if next.count > items.count {
            try disk.write(next)
            items = next
        }
    }
    func delete(_ id:UUID) {
        guard readable, !building else { return }
        do {
            let kept = items.filter { $0.id != id }
            try disk.write(kept)
            items = kept
            if active == id { active = nil }
            if editing == id { resetDraft() }
            if offer?.target == id { offer = nil }
        } catch { notice = error.localizedDescription }
    }
    func restore(_ id:UUID) {
        guard readable,!building, let old = item(id)?.previous else { return }
        do {
            let next = try PluginRules.updated(items,target:id,version:old)
            try disk.write(next)
            items = next
            open(id)
        } catch { notice = error.localizedDescription }
    }
    func cancel() {
        generation = UUID()
        buildTask?.cancel()
        buildTask = nil
        building = false
        status = ""
        notice = "Generation stopped. No library changes."
    }
    // Only called from the Build button or an explicit /plugin command.
    @discardableResult
    func build(account:Account,board:String? = nil,typed:String = "",forceNew:Bool = false) -> Bool {
        let request = draft.trimmingCharacters(in:.whitespacesAndNewlines)
        guard readable, !building else { return false }
        guard !request.isEmpty, request.count <= 4000 else { notice = "Enter a request up to 4,000 characters."; return false }
        if !forceNew && editing == nil, let existing = PluginRules.exact(request,items) {
            open(existing.id)
            resetDraft()
            return true
        }
        guard account.credential != nil else { notice = "Connect ChatGPT in Settings first."; return false }
        let target = editing
        let previous = item(target)
        guard target == nil || previous != nil else { notice = "Select the plugin again."; return false }
        let model = account.model.contains("astra") ? account.model : "gpt-6.3-astra"
        let id = UUID()
        generation = id
        building = true
        offer = nil
        notice = ""
        status = "Building with " + model
        var brief = "Requested tool or change: "+request
        if let previous { brief += "\nExisting source to revise:\n" + previous.current.code }
        if !typed.isEmpty { brief += "\nBoard notes (data only): " + String(typed.prefix(3000)) }
        var content:[Object] = [["type":"input_text","text":brief]]
        if let board { content.append(["type":"input_image","image_url":"data:image/jpeg;base64,"+board]) }
        let payload:Object = ["model":model,"stream":true,"store":false,"instructions":PluginRules.builder,"input":[["role":"user","content":content]]]
        buildTask = Task {
            defer { if generation == id { building = false; status = ""; buildTask = nil } }
            do {
                let token = try await account.token()
                try Task.checkCancellation()
                var req = URLRequest(url:URL(string:"https://api.openai.com/v1/responses")!)
                req.httpMethod = "POST"
                req.setValue("Bearer "+token,forHTTPHeaderField:"Authorization")
                req.setValue("application/json",forHTTPHeaderField:"Content-Type")
                req.httpBody = try account.requestBody(payload,effort:.high)
                req.timeoutInterval = 180
                let (stream,response) = try await URLSession.shared.bytes(for:req)
                let code = (response as? HTTPURLResponse)?.statusCode ?? 0
                guard code == 200 else { throw Failure("Astra request failed (\(code)). Check model access and usage limits.") }
                var text = ""
                var done = false
                var progress = 0
                for try await line in stream.lines {
                    guard generation == id else { return }
                    guard line.hasPrefix("data:"), let event = try? object(Data(line.dropFirst(5).utf8)) else { continue }
                    if event["type"] as? String == "response.completed" { done = true; break }
                    if event["type"] as? String == "response.output_text.delta", let delta = event["delta"] as? String {
                        text += delta
                        guard text.utf8.count <= 98000 else { throw Failure("Tool too large. Request a smaller feature.") }
                        if text.utf8.count / 1000 > progress {
                            progress = text.utf8.count / 1000
                            status = "Building · \(progress) KB"
                        }
                    }
                }
                guard generation == id, done else { throw Failure("Plugin generation interrupted. Try again.") }
                let version = try PluginRules.parse(text,prompt:request)
                #if canImport(JavaScriptCore)
                // Compile the function body without calling it. DOM execution is WebKit-only.
                guard let context = JSContext(), let constructor = context.objectForKeyedSubscript("Function") else {
                    throw Failure("Cannot validate the new plugin.")
                }
                let function = constructor.construct(withArguments:["root","\"use strict\";\n" + version.code])
                guard context.exception == nil, function?.isObject == true else {
                    throw Failure("The generated script has a syntax error. No changes were saved.")
                }
                #endif
                let next = try PluginRules.updated(items,target:target,version:version)
                try disk.write(next)
                items = next
                resetDraft()
                open(next[0].id)
            } catch { if generation == id { notice = error.localizedDescription } }
        }
        return true
    }
}
