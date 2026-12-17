import Foundation

enum PluginPage {
    // The host supplies the entire outer document. Plugin source is confined to a
    // sandbox without same-origin access, form submission, popups or navigation.
    static func html(_ code:String) -> String {
        let child = """
        <!doctype html><html><head><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; worker-src 'none'">
        <style>
        *{box-sizing:border-box}body{margin:0;padding:14px;background:#0b151b;color:#edf8f7;font:16px/1.45 -apple-system,system-ui,sans-serif;color-scheme:dark;overflow-wrap:anywhere}
        h2,h3,p{margin:.45em 0}h2{font-size:21px}h3,output{color:#68e1c7}small{color:#afc3cc}
        button,select,input,textarea{font:inherit;max-width:100%;min-height:44px;accent-color:#68e1c7}
        button{border:1px solid #355c60;color:#68e1c7;border-radius:12px;background:#132d34;padding:7px 15px}
        button:active{background:#204248}canvas,svg,img{max-width:100%}#error{color:#ffbd93;white-space:pre-wrap}
        </style></head><body><div id="error" role="alert"></div><div id="root"></div>
        <script>
        const failed=()=>{document.getElementById('error').textContent='This plugin ran into an error. Close it, then edit or restore it.'};
        window.addEventListener('error',failed); window.addEventListener('unhandledrejection',failed);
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
