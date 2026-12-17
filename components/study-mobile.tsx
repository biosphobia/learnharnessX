"use client";
import { useEffect, useState } from "react";
import type { StudyTool } from "../src/server/study-tools";
export function SwitchDevices({ blocked, load, revision }: { revision?:number; blocked: boolean; load: (f: FormData) => void }) {
	const [incoming, set] = useState<{ file: File; summary: string; count: number }>(),
		[error, warn] = useState(""),
		[include, toggle] = useState(false),
        [accept, allow] = useState(false);
    const [size,measure] = useState<number>();
    useEffect(()=>{
        const cancel=new AbortController();
        measure(undefined);
        fetch("/api/android-study?size=1"+(include?"&plugins=1":""),{signal:cancel.signal,cache:"no-store"})
            .then(res=>res.ok?res.json():undefined).then(result=>{
                if (!cancel.signal.aborted) measure(result?.bytes);
            }).catch(()=>{});
        return ()=>cancel.abort();
    },[include,revision]);
	return (
		<section>
			<h2>Switch devices</h2>
			<p>Send your newest notebook privately. Import before studying on the other device. Exam clocks keep running.</p>
			<small>Includes study history, work, photos, papers and keys. Account and local voice archive stay here.</small>
			<label>
				<input type="checkbox" checked={include} onChange={(e) => toggle(e.target.checked)} /> Include my plugins and
				prompts
			</label>
            {size!==undefined && <>
                <p className="subtle">Notebook · {size>0&&size<100000?"<0.1":(size/1e6).toFixed(1)} of 100 MB</p>
                <progress className="sync-space" aria-label="Notebook transfer size" max={100000000} value={Math.min(size,100000000)} style={{"--fill":size>80000000?"#ffd6a6":"#68e1c7"} as React.CSSProperties}/>
                {size>80000000&&<p>{size>100000000?"Over the transfer limit. Try excluding plugins. Your local notebook is intact.":"Close to the transfer limit. Export a backup before adding more pages."}</p>}
            </>}
            {size!==undefined&&size>100000000?null:blocked ? (
				<p>Finish saving or submit your draft first.</p>
			) : (
				<a
					className="go"
					href={"/api/android-study?export=1" + (include ? "&plugins=1" : "")}
					download={"Coach-" + Date.now() + ".json"}
				>
					Export to Downloads
				</a>
			)}
			<label>
				Import from iPad
				<input
					type="file"
					disabled={blocked}
					accept=".json,application/json"
					onChange={async (e) => {
						const file = e.target.files?.[0];
						e.target.value = "";
						set(undefined);
						allow(false);
						warn("");
						if (!file) return;
						try {
							if (file.size > 100000000) throw Error();
							const { format, book, created, plugins } = JSON.parse(await file.text());
							if (format !== "Coach/1" || !book.lessons[book.active] || !Number.isFinite(created)) throw Error();
							set({
								file,
								summary: [
									book.lessons[book.active].goal || "New subject",
									new Date(created).toLocaleString(),
									book.lessons.length + " subjects",
									Math.floor(book.learning.work.reduce((n: number, x: { seconds: number }) => n + x.seconds, 0) / 60) +
										" min",
								].join(" · "),
								count: Array.isArray(plugins) ? plugins.length : 0,
							});
						} catch {
							warn("Choose a Coach notebook under 100 MB. Nothing was imported.");
						}
					}}
				/>
			</label>
			{error && <p>{error}</p>}
			{incoming && (
				<>
					<p>{incoming.summary}</p>
					{incoming.count > 0 && (
						<label>
							<input type="checkbox" checked={accept} onChange={(e) => allow(e.target.checked)} /> Add plugins (
							{incoming.count}) from this trusted copy
						</label>
					)}
					<p>Coach keeps a local backup and refuses conflicting copies.</p>
					<button
						disabled={blocked}
						className="go"
						onClick={() => {
							const f = new FormData();
							f.set("file", incoming.file);
							f.set("kind", "handoff");
							if (accept) f.set("plugins", "yes");
							load(f);
						}}
					>
						Load notebook
					</button>{" "}
					<button onClick={() => set(undefined)}>Cancel</button>
				</>
			)}
		</section>
	);
}
export function ToolView({ item, close }: { item: StudyTool; close: () => void }) {
	useEffect(() => {
        const escape = (e: KeyboardEvent) => { if (e.key === "Escape") close(); };
        window.addEventListener("keydown", escape);
        return () => window.removeEventListener("keydown", escape);
    }, [close]);
    const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <style>*{box-sizing:border-box}body{margin:0;padding:14px;background:#0b151b;color:#edf8f7;font:16px/1.45 -apple-system,system-ui,sans-serif;color-scheme:dark;overflow-wrap:anywhere}
 h2,h3,p{margin:.45em 0}h2{font-size:21px}h3,output{color:#68e1c7}small{color:#afc3cc}
 button,select,input,textarea{font:inherit;max-width:100%;min-height:44px;accent-color:#68e1c7}
 button{border:1px solid #355c60;color:#68e1c7;border-radius:12px;background:#132d34;padding:7px 15px}
 button:active{background:#204248}canvas,svg,img{max-width:100%}#error{color:#ffbd93;white-space:pre-wrap}</style>
 <div id="error" role="alert"></div><div id="root"></div>
 <script>const failed=()=>{document.getElementById('error').textContent='This plugin ran into an error. Close it, then edit or restore it.'};
 window.addEventListener('error',failed); window.addEventListener('unhandledrejection',failed);
 for(const key of ['open','RTCPeerConnection','webkitRTCPeerConnection','Worker','SharedWorker']){try{Object.defineProperty(window,key,{value:undefined,configurable:false})}catch{}}
 </script><script>(function(root){"use strict";
 ${item.current.code}
 })(document.getElementById('root'));</script>`;
	const wrapper =
		'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; frame-src about:; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'"><iframe title="Interactive study tool" style="position:fixed;inset:0;width:100%;height:100%;border:none" sandbox="allow-scripts" srcdoc="' +
		html.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;") +
		'"></iframe>';
	return (
		<div className="viewer" role="dialog" aria-modal="true" aria-label={item.current.title}>
            <style>{`
                .study .tool-title{display:flex;align-items:center;gap:12px}
                .study .tool-title b{flex:1;overflow:hidden;white-space:nowrap;text-overflow:ellipsis}
                .study .viewer iframe{min-height:0;border:1px solid #304851;border-radius:14px;background:#0b151b}
            `}</style>
            <div className="tool-title">
                <button type="button" onClick={close}>Done</button>
                <b>{item.current.title}</b>
                <small>v{item.version}</small>
            </div>
			<iframe
				title={item.current.title}
				sandbox="allow-scripts"
				referrerPolicy="no-referrer"
				allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'"
				srcDoc={wrapper}
			/>
		</div>
	);
}
