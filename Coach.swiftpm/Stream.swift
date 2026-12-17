import Foundation

struct MessageStream {
    private var raw = ""
    private var spoken = ""
    private(set) var visible = ""
    private(set) var display = ""
    private var messageComplete = false

    // Decode JSON escapes before reading fences. A delta may split an escaped
    // newline, backtick or surrogate pair. Keep the last good prefix in that case.
    private mutating func updateVisible() {
        guard !messageComplete,
              let key = raw.range(of:#""message"\s*:\s*""#,options:.regularExpression) else { return }
        let start = raw.index(before:key.upperBound)
        var escaped = false
        var end = raw.endIndex
        for i in raw[key.upperBound...].indices {
            if escaped { escaped = false; continue }
            if raw[i] == "\\" { escaped = true }
            else if raw[i] == "\"" {
                end = raw.index(after:i)
                messageComplete = true
                break
            }
        }
        let json = String(raw[start..<end]) + (messageComplete ? "" : "\"")
        if let value = try? JSONDecoder().decode(String.self,from:Data(json.utf8)) {
            visible = value == "SILENT" ? "" : value
        }
    }

    // Speech and replay use the same projection. The stored reply and visible
    // message still contain the original instructions for local drawing.
    private static func presentation(_ text:String) -> (speech:String,display:String) {
        guard text.contains("```") else { return (text,text) }
        let normalized = text.replacingOccurrences(of:"\r\n",with:"\n").replacingOccurrences(of:"\r",with:"\n")
        let lines = normalized.components(separatedBy:"\n")
        var speech = [String]()
        var fenced = false
        var visualStart:Int?
        for (index,line) in lines.enumerated() {
            let marker = line.trimmingCharacters(in:.whitespaces)
            if fenced {
                if marker == "```" { fenced = false; visualStart = nil }
            } else if marker.hasPrefix("```") {
                fenced = true
                if marker.dropFirst(3).trimmingCharacters(in:.whitespaces).lowercased() == "visual" {
                    visualStart = index
                }
            } else { speech.append(line) }
        }
        let display = visualStart.map { lines.prefix($0).joined(separator:"\n") } ?? text
        return (speech.joined(separator:"\n"),display)
    }

    static func speechText(_ text:String) -> String { presentation(text).speech }

    func remainingSpeech(_ message:String) -> String {
        let text = Self.speechText(message)
        return text.hasPrefix(spoken) ? String(text.dropFirst(spoken.count)) : text
    }

    mutating func feed(_ delta:String) -> String? {
        raw += delta
        updateVisible()
        let (v,prefix) = Self.presentation(visible)
        display = prefix
        guard v.hasPrefix(spoken) else { return nil }
        let pending = v.dropFirst(spoken.count)
        for i in pending.indices where ".?!".contains(pending[i]) {
            let after = pending.index(after:i)
            if after < pending.endIndex && pending[after].isWhitespace {
                let sentence = String(pending[...i])
                spoken += sentence
                return sentence
            }
        }
        return nil
    }
    func finish() throws -> Reply {
        guard let a = raw.firstIndex(of:"{"), let b = raw.lastIndex(of:"}"), a < b else { throw Failure("Coach returned an incomplete answer. Try again.") }
        return try JSONDecoder().decode(Reply.self,from:Data(raw[a...b].utf8))
    }
}

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ message:String) { errorDescription = message }
}

// Error bodies can echo notebook data. Only map known codes to fixed local copy.
enum CoachResponse {
    case delta(String), completed, other

    static func network(_ error:URLError) -> Failure {
        switch error.code {
        case .notConnectedToInternet, .dataNotAllowed: return Failure("ChatGPT is offline on this device. Check Wi-Fi or cellular data.")
        case .cannotFindHost, .dnsLookupFailed: return Failure("Could not find the ChatGPT server. Try another network.")
        case .timedOut: return Failure("ChatGPT timed out. Retry once your connection is stable.")
        case .secureConnectionFailed, .serverCertificateUntrusted, .serverCertificateHasBadDate,
             .serverCertificateNotYetValid, .serverCertificateHasUnknownRoot:
            return Failure("Could not verify the ChatGPT connection. Check the device clock and network.")
        default: return Failure("The connection to ChatGPT was interrupted. Check your network and retry.")
        }
    }

    private static func rejected(_ status:Int?, _ body:[String:Any]) -> Failure {
        let error = body["error"] as? [String:Any] ?? body
        let code = (error["code"] as? String ?? error["type"] as? String ?? "").lowercased()
        let suffix = status.map { " (HTTP \($0))" } ?? ""
        func issue(_ message:String) -> Failure { Failure(message + suffix) }
        if status == 401 || code == "invalid_grant" { return issue("Reconnect ChatGPT in Settings.") }
        if status == 413 || code == "request_too_large" || code == "context_length_exceeded" {
            return issue("This request is too large. Try smaller photos or shorten the material.")
        }
        if code.hasSuffix("usage_limit_exceeded") || code == "insufficient_quota" {
            return issue("ChatGPT usage limit reached. Check plan or workspace usage before retrying.")
        }
        if status == 429 || code == "rate_limit_exceeded" {
            return issue("ChatGPT is limiting requests. Wait before retrying and check usage if it continues.")
        }
        if status == 403 || code == "permission_denied" || code == "insufficient_scope" {
            return issue("Check ChatGPT plan permissions and workspace access in Settings.")
        }
        if status == 404 || code == "model_not_found" || code == "unsupported_model" {
            return issue("Refresh the model list in Settings and choose an available model.")
        }
        if code.contains("image") || code == "invalid_base64" {
            return issue("ChatGPT rejected an image. Check the selected model supports photos and reattach a clear JPEG.")
        }
        if status == 408 || (status ?? 0) >= 500 || code == "server_error" || code == "overloaded" {
            return issue("ChatGPT is temporarily unavailable. Try again in a few minutes.")
        }
        if code == "unsupported_parameter" || code == "unsupported_value" {
            return issue("This model rejected a request setting. Check the selected model in Settings.")
        }
        return issue("ChatGPT could not process this request. Check the model and attachments.")
    }

    static func http(_ status:Int, body:Data) -> Failure {
        let data = try? JSONSerialization.jsonObject(with:body) as? [String:Any]
        return rejected(status, data ?? [:])
    }

    static func event(_ line:String) throws -> CoachResponse {
        guard line.hasPrefix("data:") else { return .other }
        let interrupted = Failure("ChatGPT returned an incomplete reply. Try again.")
        guard let obj = try? JSONSerialization.jsonObject(with:Data(line.dropFirst(5).utf8)) as? [String:Any],
              let type = obj["type"] as? String else { throw interrupted }
        let response = obj["response"] as? [String:Any] ?? [:]
        if type == "error" || obj["error"] is [String:Any] { throw rejected(nil, obj) }
        if type == "response.failed" || response["error"] is [String:Any] { throw rejected(nil, response) }
        switch type {
        case "response.incomplete", "response.cancelled": throw interrupted
        case "response.completed":
            guard response["status"] as? String == "completed",
                  response["error"] == nil || response["error"] is NSNull else { throw interrupted }
            return .completed
        case "response.output_text.delta":
            guard let delta = obj["delta"] as? String else { throw interrupted }
            return .delta(delta)
        default: return .other
        }
    }
}
