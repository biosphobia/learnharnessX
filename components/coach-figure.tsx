"use client";

import { Maximize2, Minus, Plus, X } from "lucide-react";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { figure, type Scene } from "../src/core/android-study/coach-figure";
import { registerBackHandler } from "./host-back";

// Only the local layout engine supplies shapes. Labels are always plain text.
const Drawing = memo(function Drawing({ scene }: { scene: Scene }) {
	return (
		<svg role="img" aria-label={scene.alt} viewBox={`0 0 ${scene.width} ${scene.height}`}
			fontFamily="system-ui, sans-serif" fontWeight="400" strokeLinecap="round" strokeLinejoin="round">
			{scene.items.map((item, i) => {
				switch (item.kind) {
					case "path":
						return <path key={i} d={"M" + item.points.map(p => p.join(",")).join("L") + (item.closed ? "Z" : "")}
							stroke={item.stroke} strokeWidth={item.width} fill={item.fill ?? "none"}
							strokeDasharray={item.dashed ? "5 4" : undefined} />;
					case "circle":
						return <circle key={i} cx={item.x} cy={item.y} r={item.r} fill={item.fill}
							stroke={item.stroke} strokeWidth={item.width} />;
					case "text":
						return <text key={i} x={item.x} y={item.y} fill={item.color} textAnchor={item.align}
							dominantBaseline="central" fontSize={item.size} fontWeight={item.bold ? 650 : 400}>{item.text}</text>;
				}
			})}
		</svg>
	);
});

const styles = `
.study button.figure-card{display:block;width:100%;max-width:560px;margin:14px auto;padding:0;overflow:hidden;
 text-align:left;background:#0b1921;color:#ecf9f6;border:1px solid #315059;border-radius:15px;cursor:zoom-in}
.study .figure-card>span,.figure-reader .figure-header,.figure-reader .figure-controls{display:flex;align-items:center;gap:10px}
.study .figure-card>span{justify-content:space-between;padding:11px 13px;min-height:44px;border-bottom:1px solid #233c45}
.study .figure-card>span svg{color:#76e6cd}
.study .figure-card>svg,.figure-reader .figure-paper svg{display:block;max-width:none;width:100%;height:auto}
.figure-reader{position:fixed;inset:0;width:100%;height:100%;margin:0;max-width:none;max-height:none;
 box-sizing:border-box;padding:10px max(10px,env(safe-area-inset-right)) max(10px,env(safe-area-inset-bottom)) max(10px,env(safe-area-inset-left));
 background:#0b1921;color:#edf8f7;overflow:hidden;overscroll-behavior:contain;border:none;font:16px/1.45 system-ui,sans-serif}
.figure-reader[open]{display:flex;flex-direction:column;gap:8px}
.figure-reader::backdrop{background:#0b1921}
.figure-reader .figure-header{justify-content:space-between;overflow-wrap:anywhere}
.figure-reader .figure-header strong{max-height:18vh;overflow:auto}
.figure-reader .figure-controls{justify-content:center}
.figure-reader button{display:flex;align-items:center;justify-content:center;gap:5px;flex-shrink:0;min-width:44px;
 min-height:44px;padding:7px 11px;border-radius:12px;border:1px solid #34505a;background:#142831;color:#eaf8f6;font-weight:600;cursor:pointer}
.figure-reader button:disabled{opacity:.4}
.figure-reader button:focus-visible{outline:2px solid #68e1c7;outline-offset:1px}
.figure-reader button.fit{font-variant-numeric:tabular-nums;color:#85efdb;min-width:64px}
.figure-reader .figure-paper{display:flex;flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;container-type:size}
.figure-reader .figure-paper svg{flex:none;margin:auto;cursor:zoom-in}
`;

// A portal keeps the Close control usable even while the study form is saving.
function Reader({ scene, dismiss }: { scene: Scene; dismiss: () => void }) {
	const dialog = useRef<HTMLDialogElement>(null);
	const paper = useRef<HTMLDivElement>(null);
	const [scale, zoom] = useState(1);
	const center = useRef({ x: 0.5, y: 0.5 });
	useEffect(() => {
		const el = dialog.current!;
		if (!el.open) el.showModal();
		return registerBackHandler(() => { el.close(); return true; });
	}, []);
	function changeScale(next: number, tap?: { clientX: number; clientY: number }) {
		const viewport = paper.current!;
		const box = viewport.getBoundingClientRect();
		const image = viewport.querySelector("svg")!.getBoundingClientRect();
		center.current = {
			x: ((tap?.clientX ?? box.left + box.width / 2) - image.left) / image.width,
			y: ((tap?.clientY ?? box.top + box.height / 2) - image.top) / image.height,
		};
		zoom(next);
	}
	useLayoutEffect(() => {
		const viewport = paper.current!;
		const image = viewport.querySelector("svg")!.getBoundingClientRect();
		viewport.scrollLeft = center.current.x * image.width - viewport.clientWidth / 2;
		viewport.scrollTop = center.current.y * image.height - viewport.clientHeight / 2;
	}, [scale]);
	return createPortal(
		<dialog ref={dialog} className="figure-reader" aria-label={scene.title} onClose={dismiss}>
			<div className="figure-header">
				<strong>{scene.title}</strong>
				<button type="button" aria-label="Close figure" onClick={() => dialog.current!.close()}><X size={20} /></button>
			</div>
			<div className="figure-paper" ref={paper}
				onClick={e => { if ((e.target as Element).closest("svg")) changeScale(scale === 1 ? 2 : 1, e); }}>
				<div style={{ margin:"auto", flex:"none", width:`min(${scale * 100}cqw,${scale * 100 * scene.width / scene.height}cqh)` }}>
					<Drawing scene={scene} />
				</div>
			</div>
			<div className="figure-controls">
				<button type="button" aria-label="Zoom out" disabled={scale === 1} onClick={() => changeScale(scale - 1)}><Minus size={18} /></button>
				<button type="button" aria-label="Fit figure" className="fit" onClick={() => changeScale(1)}>{scale === 1 ? "Fit" : scale + "×"}</button>
				<button type="button" aria-label="Zoom in" disabled={scale === 4} onClick={() => changeScale(scale + 1)}><Plus size={18} /></button>
			</div>
		</dialog>, document.body,
	);
}

export function CoachFigure({ body }: { body: string }) {
	const [expanded, setExpanded] = useState(false);
	const scene = useMemo(() => body ? figure(body) : null, [body]);
	if (!scene) return <p className="subtle">Figure unavailable. Ask Coach to redraw it.</p>;
	return (
		<>
			<style href="coach-figure" precedence="default">{styles}</style>
			<button type="button" className="figure-card" aria-label={"Enlarge " + scene.title}
				aria-description={scene.alt} aria-haspopup="dialog" onClick={() => setExpanded(true)}>
				<span>{scene.title}<Maximize2 size={17} aria-hidden /></span>
				<Drawing scene={scene} />
			</button>
			{expanded && <Reader scene={scene} dismiss={() => setExpanded(false)} />}
		</>
	);
}
