import SwiftUI
import WebKit

struct PluginWeb:UIViewRepresentable {
    let item:StudyPlugin
    final class Guard:NSObject,WKNavigationDelegate,WKUIDelegate {
        var started = false
        var stopped = false
        func webView(_ webView:WKWebView,decidePolicyFor action:WKNavigationAction,decisionHandler:@escaping (WKNavigationActionPolicy)->Void) {
            let url = action.request.url?.absoluteString ?? ""
            let initial = action.targetFrame?.isMainFrame == true && !started && url == "about:blank"
            if initial { started = true }
            let frame = action.targetFrame?.isMainFrame == false && (url == "about:srcdoc" || url == "about:blank")
            decisionHandler(initial || frame ? .allow : .cancel)
        }
        func webView(_ webView:WKWebView,requestMediaCapturePermissionFor origin:WKSecurityOrigin,initiatedByFrame frame:WKFrameInfo,type:WKMediaCaptureType,decisionHandler:@escaping (WKPermissionDecision)->Void) {
            decisionHandler(.deny)
        }
        func webViewWebContentProcessDidTerminate(_ webView:WKWebView) {
            started = false
            webView.loadHTMLString("<body style='background:#101c22;color:white'>Tool stopped. Close and reopen, edit or restore the previous version.</body>",baseURL:nil)
        }
    }
    func makeCoordinator() -> Guard { Guard() }
    func makeUIView(context:Context) -> WKWebView {
        let cfg = WKWebViewConfiguration()
        cfg.websiteDataStore = .nonPersistent()
        cfg.mediaTypesRequiringUserActionForPlayback = .all
        cfg.preferences.javaScriptCanOpenWindowsAutomatically = false
        let web = WKWebView(frame:.zero,configuration:cfg)
        let delegate = context.coordinator
        web.navigationDelegate = delegate
        web.uiDelegate = delegate
        web.allowsLinkPreview = false
        web.allowsBackForwardNavigationGestures = false
        let source = item.current.code
        let filters = ["http","https","ws","wss","ftp","file"].map { scheme in
            #"{"trigger":{"url-filter":"^\#(scheme):"},"action":{"type":"block"}}"#
        }
        let rules = "[" + filters.joined(separator:",") + "]"
        WKContentRuleListStore.default().compileContentRuleList(forIdentifier:"CoachNoNetworkV1",encodedContentRuleList:rules) { [weak web] list,_ in
            guard let web, !delegate.stopped else { return }
            guard let list else {
                web.loadHTMLString("<body style='background:#101c22;color:white'>Cannot load offline restrictions. Plugin disabled.</body>",baseURL:nil)
                return
            }
            web.configuration.userContentController.add(list)
            web.loadHTMLString(PluginPage.html(source),baseURL:nil)
        }
        return web
    }
    func updateUIView(_ web:WKWebView,context:Context) {}
    static func dismantleUIView(_ web:WKWebView,coordinator:Guard) {
        coordinator.stopped = true
        web.stopLoading()
        web.navigationDelegate = nil
        web.uiDelegate = nil
        web.loadHTMLString("",baseURL:nil)
    }
}
