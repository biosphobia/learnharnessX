import SwiftUI
import Network
import CryptoKit
import Security
import SafariServices

typealias Object = [String:Any]
func object(_ data:Data) throws -> Object {
    guard let o = try JSONSerialization.jsonObject(with:data) as? Object else { throw Failure("Unexpected server response.") }
    return o
}
func randomValue() -> String { UUID().uuidString + UUID().uuidString }
extension Data {
    var url64: String { base64EncodedString().replacingOccurrences(of:"+",with:"-").replacingOccurrences(of:"/",with:"_").replacingOccurrences(of:"=",with:"") }
    init(from64 s:String) throws {
        let b = s.replacingOccurrences(of:"-",with:"+").replacingOccurrences(of:"_",with:"/")
        guard let d = Data(base64Encoded:b + String(repeating:"=",count:(4-b.count%4)%4)) else { throw Failure("Malformed sign-in data.") }
        self = d
    }
}
struct LoginPage: Identifiable { let id = UUID(); let url: URL }
struct Browser: UIViewControllerRepresentable {
    let url: URL
    func makeUIViewController(context:Context) -> SFSafariViewController { SFSafariViewController(url:url) }
    func updateUIViewController(_ v:SFSafariViewController,context:Context) {}
}
struct Credential: Codable {
    let client, subject, token, refresh: String
    let expires: Date
}
enum Vault {
    static let query: Object = [kSecClass as String:kSecClassGenericPassword,kSecAttrService as String:"org.learnharnessx.coachpad",kSecAttrAccount as String:"login"]
    static func read() -> Credential? {
        var q = query
        q[kSecReturnData as String] = true
        var value: CFTypeRef?
        guard SecItemCopyMatching(q as CFDictionary,&value) == errSecSuccess, let d = value as? Data else { return nil }
        return try? JSONDecoder().decode(Credential.self,from:d)
    }
    static func save(_ c:Credential) throws {
        let attrs:Object = [kSecValueData as String:try JSONEncoder().encode(c),kSecAttrAccessible as String:kSecAttrAccessibleWhenUnlockedThisDeviceOnly]
        var status = SecItemUpdate(query as CFDictionary,attrs as CFDictionary)
        if status == errSecItemNotFound { status = SecItemAdd(query.merging(attrs){ _,v in v } as CFDictionary,nil) }
        guard status == errSecSuccess else { throw Failure("Keychain unavailable. Run the app full screen and reconnect.") }
    }
}
func validateID(_ jwt:String, client:String, nonce:String) async throws -> String {
    let err = Failure("Could not verify this sign-in. Reconnect in Coach settings.")
    let parts = jwt.components(separatedBy:".")
    guard parts.count == 3 else { throw err }
    let header = try object(Data(from64:parts[0]))
    let claims = try object(Data(from64:parts[1]))
    let audiences = claims["aud"] as? [String] ?? [claims["aud"] as? String ?? ""]
    guard header["alg"] as? String == "RS256", let kid = header["kid"] as? String,
          claims["iss"] as? String == "https://auth.openai.com", audiences.contains(client),
          claims["nonce"] as? String == nonce, let sub = claims["sub"] as? String, !sub.isEmpty,
          let exp = claims["exp"] as? Double, exp > Date().timeIntervalSince1970 else { throw err }
    let (data,_) = try await URLSession.shared.data(from:URL(string:"https://auth.openai.com/.well-known/jwks.json")!)
    guard let keys = try object(data)["keys"] as? [Object],
          let key = keys.first(where:{ $0["kid"] as? String == kid && $0["kty"] as? String == "RSA" }),
          let n = key["n"] as? String, let e = key["e"] as? String else { throw err }
    func der(_ tag:UInt8,_ bytes:Data) -> Data {
        let count = bytes.count
        var prefix = Data([tag])
        if count < 128 { prefix.append(UInt8(count)) }
        else if count < 256 { prefix.append(contentsOf:[129,UInt8(count)]) }
        else { prefix.append(contentsOf:[130,UInt8(truncatingIfNeeded:count>>8),UInt8(truncatingIfNeeded:count)]) }
        return prefix + bytes
    }
    func integer(_ s:String) throws -> Data {
        let d = try Data(from64:s)
        guard !d.isEmpty, d.count < 2048 else { throw err }
        return der(2,d[0] > 127 ? Data([0])+d : d)
    }
    let bytes = try der(48,integer(n)+integer(e))
    let attrs:Object = [kSecAttrKeyType as String:kSecAttrKeyTypeRSA,kSecAttrKeyClass as String:kSecAttrKeyClassPublic]
    guard let pub = SecKeyCreateWithData(bytes as CFData,attrs as CFDictionary,nil),
          SecKeyVerifySignature(pub,.rsaSignatureMessagePKCS1v15SHA256,Data((parts[0]+"."+parts[1]).utf8) as CFData,try Data(from64:parts[2]) as CFData,nil) else { throw err }
    return sub
}
@MainActor final class Account: ObservableObject {
    @Published var page: LoginPage?
    @Published var models = [String]()
    @Published var lastEffort = ""
    private var efforts:[String:[String]] = [:]
    func requestBody(_ payload:Object, effort:CoachEffort) throws -> Data {
        let id = payload["model"] as? String ?? ""
        let supported = efforts[id]
        let data = try JSONSerialization.data(withJSONObject:effort.payload(payload,supported:supported),options:.withoutEscapingSlashes)
        lastEffort = effort.resolved(model:id,supported:supported)?.label ?? "Model default"
        return data
    }
    // All Coach paths wait for a successful terminal event before saving changes.
    func respond(_ payload:Object, effort:CoachEffort, timeout:TimeInterval, onText:(String)throws->Void) async throws {
        do {
            let access = try await token()
            try Task.checkCancellation()
            var req = URLRequest(url:URL(string:resource+"/responses")!)
            req.httpMethod = "POST"
            req.timeoutInterval = timeout
            req.setValue("Bearer "+access,forHTTPHeaderField:"Authorization")
            req.setValue("application/json",forHTTPHeaderField:"Content-Type")
            req.httpBody = try requestBody(payload,effort:effort)
            let (bytes,response) = try await URLSession.shared.bytes(for:req)
            guard let status = (response as? HTTPURLResponse)?.statusCode else { throw Failure("Invalid ChatGPT response.") }
            guard status == 200 else {
                var body = Data()
                do {
                    for try await byte in bytes.prefix(16384) { body.append(byte) }
                } catch { try Task.checkCancellation() }
                throw CoachResponse.http(status,body:body)
            }
            for try await line in bytes.lines {
                try Task.checkCancellation()
                switch try CoachResponse.event(line) {
                case .delta(let text): try onText(text)
                case .completed: return
                case .other: continue
                }
            }
            throw Failure("The ChatGPT response ended early. Try again.")
        } catch let error as URLError {
            try Task.checkCancellation()
            throw CoachResponse.network(error)
        }
    }
    @Published var model = UserDefaults.standard.string(forKey:"model") ?? "gpt-6.3-astra"
    @Published var status = ""
    @Published var credential = Vault.read()
    private var listener: NWListener?
    private var epoch = UUID()
    private let resource = "https://api.openai.com/v1"
    private let scopes = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct"
    private var refreshing: Task<String,Error>?
    func cancelLogin() { listener?.cancel(); listener = nil; page = nil }
    func logout() {
        cancelLogin()
        epoch = UUID()
        refreshing?.cancel()
        refreshing = nil
        SecItemDelete(Vault.query as CFDictionary)
        credential = nil
        models = []
        efforts = [:]
        lastEffort = ""
        status = "Disconnected on this device."
    }
    func login() {
        cancelLogin()
        status = "Starting sign-in…"
        let params = NWParameters.tcp
        params.requiredLocalEndpoint = .hostPort(host:"127.0.0.1",port:.any)
        do {
            let server = try NWListener(using:params)
            listener = server
            let state = randomValue(), nonce = randomValue(), verifier = randomValue()
            let host = UserDefaults.standard.string(forKey:"host") ?? "urn:uuid:"+UUID().uuidString.lowercased()
            UserDefaults.standard.set(host,forKey:"host")
            let client = UserDefaults.standard.string(forKey:"client")
            server.stateUpdateHandler = { [weak self,weak server] stage in
                Task { @MainActor in
                    guard let self, let server, self.listener === server else { return }
                    if case .failed = stage { self.status = "Local sign-in listener unavailable."; self.cancelLogin() }
                    guard case .ready = stage, let port = server.port else { return }
                    let redirect = "http://127.0.0.1:\(port.rawValue)/auth/callback"
                    var params = ["client_id":client ?? "dynamic_agent_client","response_type":"code","scope":self.scopes,"resource":self.resource,"redirect_uri":redirect,"ext_agent_host_id":host,"state":state,"nonce":nonce,"code_challenge_method":"S256","code_challenge":Data(SHA256.hash(data:Data(verifier.utf8))).url64]
                    if client == nil { params["agent_name_hint"] = "Coach" }
                    var url = URLComponents(string:"https://auth.openai.com/api/accounts/authorize")!
                    url.queryItems = params.map { URLQueryItem(name:$0.key,value:$0.value) }
                    self.page = LoginPage(url:url.url!)
                }
            }
            server.newConnectionHandler = { [weak self,weak server] conn in
                conn.start(queue:.main)
                conn.receive(minimumIncompleteLength:1,maximumLength:16384) { data,_,_,_ in
                    Task { @MainActor in
                        guard let self, let server, self.listener === server, let port = server.port,
                              let data, let line = String(data:data,encoding:.utf8), line.hasPrefix("GET /auth/callback?"),
                              let path = line.split(separator:" ").dropFirst().first,
                              let items = URLComponents(string:String(path))?.queryItems,
                              items.first(where:{ $0.name == "state" })?.value == state else { conn.cancel(); return }
                        let response = "HTTP/1.1 200 OK\r\nContent-Type: text/plain\r\nCache-Control: no-store\r\nConnection: close\r\n\r\nReturn to Coach."
                        conn.send(content:Data(response.utf8),completion:.contentProcessed { _ in conn.cancel() })
                        self.cancelLogin()
                        func value(_ key:String) -> String? { items.first(where:{ $0.name == key })?.value }
                        guard value("error") == nil, let code = value("code"), let issued = value("client_id") ?? client, issued != "dynamic_agent_client", client == nil || client == issued else { self.status = "Sign-in cancelled or incomplete."; return }
                        self.status = "Verifying account…"
                        do {
                            _ = try await self.exchange(["grant_type":"authorization_code","client_id":issued,"code":code,"code_verifier":verifier,"redirect_uri":"http://127.0.0.1:\(port.rawValue)/auth/callback"],nonce:nonce)
                            await self.catalog()
                        } catch { self.status = error.localizedDescription }
                    }
                }
            }
            server.start(queue:.main)
        } catch { status = error.localizedDescription }
    }
    func exchange(_ fields:[String:String],nonce:String?) async throws -> String {
        let current = epoch
        var body = URLComponents()
        body.queryItems = fields.merging(["resource":resource]) { _, value in value }.map { URLQueryItem(name:$0.key,value:$0.value) }
        var req = URLRequest(url:URL(string:"https://auth.openai.com/api/accounts/oauth/token")!)
        req.httpMethod = "POST"
        req.setValue("application/x-www-form-urlencoded",forHTTPHeaderField:"Content-Type")
        req.httpBody = body.percentEncodedQuery?.replacingOccurrences(of:"+",with:"%2B").data(using:.utf8)
        let (d,response) = try await URLSession.shared.data(for:req)
        guard (response as? HTTPURLResponse)?.statusCode == 200 else { throw Failure("ChatGPT sign-in expired or unavailable. Reconnect.") }
        let dict = try object(d)
        guard let token = dict["access_token"] as? String, let refresh = dict["refresh_token"] as? String,
              let seconds = dict["expires_in"] as? Double, let client = fields["client_id"],
              let scope = dict["scope"] as? String, Set(scope.split(separator:" ")).isSuperset(of:["resource.invoke","chatgpt.tokens.use.direct"]) else { throw Failure("Grant ChatGPT plan usage when signing in.") }
        let sub:String
        if let nonce { sub = try await validateID(dict["id_token"] as? String ?? "",client:client,nonce:nonce) }
        else if let old = credential { sub = old.subject } else { throw CancellationError() }
        guard current == epoch else { throw CancellationError() }
        let c = Credential(client:client,subject:sub,token:token,refresh:refresh,expires:Date().addingTimeInterval(seconds))
        try Vault.save(c)
        credential = c
        UserDefaults.standard.set(client,forKey:"client")
        return token
    }
    func token() async throws -> String {
        guard let c = credential else { throw Failure("Open Settings and continue with ChatGPT first.") }
        if c.expires > Date() { return c.token }
        if let refreshing { return try await refreshing.value }
        let job = Task { try await exchange(["client_id":c.client,"grant_type":"refresh_token","refresh_token":c.refresh],nonce:nil) }
        refreshing = job
        defer { refreshing = nil }
        return try await job.value
    }
    func catalog() async {
        do {
            var req = URLRequest(url:URL(string:resource+"/models")!)
            req.setValue("Bearer " + (try await token()),forHTTPHeaderField:"Authorization")
            let (d,_) = try await URLSession.shared.data(for:req)
            guard let list = try object(d)["models"] as? [Object] else { throw Failure("Model list unavailable. Reconnect or retry.") }
            efforts = [:]
            for item in list {
                guard let id = item["slug"] as? String,
                      let options = item["supported_reasoning_levels"] as? [Any] else { continue }
                efforts[id] = options.compactMap { option in
                    if let name = option as? String { return name }
                    return (option as? Object)?["effort"] as? String
                }
            }
            models = list.filter { $0["visibility"] as? String == "list" }.compactMap { $0["slug"] as? String }
            status = models.contains(model) ? "Connected" : "Choose a model available on your plan."
        } catch { status = error.localizedDescription }
    }
}
