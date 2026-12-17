"use client";
import { useState } from "react";
import type { StudyTool } from "../src/server/study-tools";
export function SwitchDevices({ blocked, load }: { blocked: boolean; load: (f: FormData) => void }) {
	const [incoming, set] = useState<{ file: File; summary: string; count: number }>(),
		[error, warn] = useState(""),
		[include, toggle] = useState(false),
		[accept, allow] = useState(false);
	return (
		<section>
			<h2>Switch devices</h2>
			<p>Send your newest notebook privately. Import before studying on the other device. Exam clocks keep running.</p>
			<small>Includes study history, work, photos, papers and keys. Account and local voice archive stay here.</small>
			<label>
				<input type="checkbox" checked={include} onChange={(e) => toggle(e.target.checked)} /> Include my plugins and
				prompts
			</label>
			{blocked ? (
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
	const html = `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <style>*{box-sizing:border-box}body{padding:8px;background:#101c22;color:#efffff;font:16px/1.45 system-ui;color-scheme:dark}input,button,select,textarea{font:inherit;min-height:44px;accent-color:#69efd1}canvas,svg,input{max-width:100%}button,output,h3{color:#69efd1}</style>
 <div id="error"></div><div id="root"></div>
 <script>window.onerror=()=>{document.getElementById('error').textContent='Plugin error. Edit or restore this tool.'};
 for(const key of ['open','RTCPeerConnection','webkitRTCPeerConnection','Worker','SharedWorker']){try{Object.defineProperty(window,key,{value:undefined,configurable:false})}catch{}}
 </script><script>(function(root){"use strict";
 ${item.current.code}
 })(document.getElementById('root'));</script>`;
	const wrapper =
		'<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; frame-src about:; script-src \'unsafe-inline\'; style-src \'unsafe-inline\'"><iframe style="position:fixed;inset:0;width:100%;height:100%;border:none" sandbox="allow-scripts" srcdoc="' +
		html.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;") +
		'"></iframe>';
	return (
		<div className="viewer">
			<div className="line">
				<button onClick={close}>Done</button>
				<b>{item.current.title}</b>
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
