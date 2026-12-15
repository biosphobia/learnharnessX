import Foundation

enum PluginPage {
    // The host supplies the entire outer document. Plugin source is confined to a
    // sandbox without same-origin access, form submission, popups or navigation.
    static func html(_ code:String) -> String {
        let child = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'">
        <style>
        *{box-sizing:border-box}body{margin:0;padding:16px;color:#f2f8fa;background:#101c22;font:16px/1.42 -apple-system,system-ui,sans-serif;color-scheme:dark}
        h2,h3{margin:.45em 0}h3,output{color:#69efd1}small{color:#aec4ce}button,select,input,textarea{font:inherit;max-width:100%;accent-color:#69efd1}input,button,select{min-height:40px}
        button{border:1px solid #69efd158;color:#69efd1;border-radius:10px;background:#163138;padding:5px 14px}canvas,svg{max-width:100%}#error{color:#ffb798;white-space:pre-wrap}
        </style></head><body><div id="error"></div><div id="root"></div>
        <script>
        window.addEventListener('error',event=>{document.querySelector('#error').textContent='Plugin error: '+event.message+'. Edit or restore this tool.'});
        for(const key of ['RTCPeerConnection','webkitRTCPeerConnection','open','Worker','SharedWorker']) {
          try{Object.defineProperty(window,key,{value:undefined,configurable:false})}catch{}
        }
        </script>
        <script>
        (function(root){"use strict";
        \(code)
        })(document.getElementById("root"));
        </script></body></html>
        """
        let escaped = child.replacingOccurrences(of:"&",with:"&amp;").replacingOccurrences(of:"\"",with:"&quot;").replacingOccurrences(of:"<",with:"&lt;").replacingOccurrences(of:">",with:"&gt;")
        return """
        <!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src 'self' about:; style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
        <style>body{margin:0;background:#101c22}iframe{position:fixed;inset:0;width:100%;height:100%;border:none}</style></head>
        <body><iframe title="Interactive study tool" sandbox="allow-scripts" allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-write 'none'; clipboard-read 'none'" srcdoc="\(escaped)"></iframe></body></html>
        """
    }
}
