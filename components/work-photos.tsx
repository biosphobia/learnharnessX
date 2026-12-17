"use client";

import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ImagePlus, Minus, Plus, X } from "lucide-react";
import { memo, useEffect, useRef, useState } from "react";
import { jpeg, photoLimit, type TaggedPhoto } from "../src/core/android-study/photos";
import { registerBackHandler } from "./host-back";

const byteLimit = 750_000; // Same 1,000,000 base64 characters as the iPad notebook.
const maxEdge = 2200;

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob | null> {
	return new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", quality));
}

function base64(blob: Blob): Promise<string> {
	return new Promise((resolve, reject) => {
		const reader = new FileReader();
		reader.onerror = () => reject(reader.error);
		reader.onload = () => {
			const data = String(reader.result).split(",")[1];
			if (data) resolve(data);
			else reject(Error("Empty JPEG"));
		};
		reader.readAsDataURL(blob);
	});
}

// Some document providers supply no MIME type. Let the browser identify the
// image. Its natural dimensions include the phone camera's EXIF orientation.
async function photograph(file: File): Promise<TaggedPhoto> {
	const url = URL.createObjectURL(file);
	const image = new Image();
	const canvas = document.createElement("canvas");
	let bitmap: ImageBitmap | undefined;
	try {
		await new Promise<void>((resolve, reject) => {
			image.onload = () => resolve();
			image.onerror = () => reject(Error("Could not open photo"));
			image.src = url;
		});
		const width = image.naturalWidth, height = image.naturalHeight;
		if (!width || !height) throw Error("Empty image");
		const edge = Math.max(width, height);
		// Decode straight to the working size where supported. Older WebViews
		// may reject the resize options or ignore EXIF when creating a bitmap.
		if (edge > maxEdge && typeof createImageBitmap === "function") {
			try {
				const resizeWidth = Math.max(1, Math.round(width * maxEdge / edge));
				const resizeHeight = Math.max(1, Math.round(height * maxEdge / edge));
				bitmap = await createImageBitmap(file, { resizeWidth, resizeHeight, resizeQuality: "high", imageOrientation: "from-image" });
				if (bitmap.width !== resizeWidth || bitmap.height !== resizeHeight) {
					bitmap.close();
					bitmap = undefined;
				}
			} catch { /* Draw the loaded image directly. */ }
		}
		const ctx = canvas.getContext("2d", { alpha: false });
		if (!ctx) throw Error("Canvas unavailable");
		// Re-encode into a new opaque canvas to strip location metadata. Try
		// reducing JPEG quality before shrinking fine handwriting further.
		for (let side = Math.min(edge, maxEdge); ; side = Math.floor(side * 0.82)) {
			canvas.width = Math.max(1, Math.round(width * side / edge));
			canvas.height = Math.max(1, Math.round(height * side / edge));
			ctx.imageSmoothingQuality = "high";
			ctx.fillStyle = "#fff";
			ctx.fillRect(0, 0, canvas.width, canvas.height);
			ctx.drawImage(bitmap ?? image, 0, 0, canvas.width, canvas.height);
			for (const quality of [0.89, 0.78]) {
				const blob = await encode(canvas, quality);
				if (blob?.type === "image/jpeg" && blob.size && blob.size <= byteLimit)
					return { data: await base64(blob), tag: "" };
			}
			if (side <= 850) throw Error("Image still too large");
		}
	} finally {
		bitmap?.close();
		canvas.width = canvas.height = 0;
		image.removeAttribute("src");
		URL.revokeObjectURL(url);
	}
}

const photoStyles = `
.study .work-photos{margin:12px 0}
.study .photo-head,.study .photo-actions,.study .photo-controls,.study .photo-bar{display:flex;gap:8px;align-items:center}
.study .photo-head,.study .photo-bar{justify-content:space-between}
.study .photo-head strong{font-size:15px}
.study .photo-count{font-size:13px;color:#afc3cc;white-space:nowrap;font-variant-numeric:tabular-nums}
.study .photo-head label.photo-picker{position:relative;overflow:hidden;display:inline-flex;flex:none;align-items:center;justify-content:center;gap:6px;margin:0;min-height:44px;padding:0 12px;min-width:0;border:1px solid #35615f;border-radius:12px;background:#153331;color:#84ebd7;cursor:pointer;font-size:14px}
.study .photo-picker:focus-within{outline:2px solid #68e1c7;outline-offset:2px}
.study .photo-picker[aria-disabled=true]{opacity:.6}
.study .photo-picker input[type=file]{position:absolute;inset:0;width:100%;height:100%;margin:0;padding:0;opacity:0;cursor:pointer}
.study .work-photos .photo-tip{font-size:13px;color:#afc3cc;line-height:1.4;margin:4px 0}
.study .work-photos .photo-warning{font-size:14px;color:#ffd5ab}
.study .photo-row{display:flex;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #28424b}
.study .photo-row .thumb{position:relative;width:76px;flex-shrink:0;overflow:hidden;padding:0;background:#0b151b;border-radius:10px}
.study .photo-row .thumb img{display:block;width:100%;height:98px;object-fit:contain}
.study .photo-row .thumb span{position:absolute;left:0;bottom:0;padding:3px 7px;border-top-right-radius:8px;background:#0b151be8;color:#edf8f7;font-size:11px;font-weight:650;letter-spacing:.02em}
.study .photo-row .photo-title{flex:1;min-width:0}
.study .photo-title input{margin:0 0 7px;padding:8px 10px;font-size:16px;background:#0b151b}
.study .photo-actions{gap:6px}
.study .photo-actions button,.study .photo-preview button{display:flex;align-items:center;justify-content:center;min-height:44px;min-width:44px;padding:6px 8px;background:#13242c;color:#edf8f7}
.study .photo-actions button:last-child{color:#ffc5b2;margin-left:auto;background:none;border-color:transparent}
.study .photo-actions button:disabled,.study .photo-preview button:disabled{opacity:.35}
.study .photo-preview{position:fixed;inset:0;width:100%;max-width:none;height:100%;max-height:none;border:none;background:#0b151b;color:#edf8f7;margin:0;padding:10px;overflow:hidden;box-sizing:border-box}
.study .photo-preview[open]{display:flex;flex-direction:column;gap:8px}
.study .photo-preview::backdrop{background:#0b151b}
.study .photo-bar strong{display:block;font-size:15px}
.study .photo-bar span{display:block;font-size:14px;color:#afc3cc;overflow-wrap:anywhere}
.study .photo-paper{flex:1;overflow:auto;overscroll-behavior:contain;background:#071014;border-radius:8px}
.study .photo-paper img{display:block;max-width:none;max-height:none;object-fit:contain;cursor:zoom-in}
.study .photo-controls{justify-content:center;gap:6px}
.study .photo-controls button.photo-scale{font-variant-numeric:tabular-nums;color:#68e1c7;min-width:60px}
@media(max-width:340px){.study .photo-row .thumb{width:60px}.study .photo-row{gap:7px}.study .photo-actions{gap:2px}.study .photo-count{display:block}}
`;

function PageViewer({ photos, index, select }: {
	photos: TaggedPhoto[]; index: number; select: (index?: number) => void;
}) {
	const dialog = useRef<HTMLDialogElement>(null);
	const [scale, zoom] = useState(1);
	const photo = photos[index]!;
	useEffect(() => {
		const modal = dialog.current!;
		if (!modal.open) modal.showModal();
		return registerBackHandler(() => { select(); return true; });
	}, [select]);
	return <dialog ref={dialog} className="photo-preview" aria-label="Working preview"
		onCancel={e => { e.preventDefault(); select(); }}>
		<div className="photo-bar">
			<div><strong>Page {index + 1} of {photos.length}</strong><span>{photo.tag}</span></div>
			<button type="button" aria-label="Close preview" onClick={() => select()}><X size={20}/></button>
		</div>
		<div className="photo-paper" key={index}>
			<img style={{ width: scale * 100 + "%", height: scale === 1 ? "100%" : "auto" }} src={jpeg(photo)}
				alt={photo.tag || "Working"} onClick={() => zoom(scale === 1 ? 2 : 1)}/>
		</div>
		<div className="photo-controls">
			<button type="button" disabled={!index} aria-label="Previous page" onClick={() => { zoom(1); select(index - 1); }}><ChevronLeft size={20}/></button>
			<button type="button" disabled={scale === 1} aria-label="Zoom out" onClick={() => zoom(scale - 1)}><Minus size={18}/></button>
			<button type="button" aria-label="Fit page" className="photo-scale" onClick={() => zoom(1)}>{scale === 1 ? "Fit" : scale + "×"}</button>
			<button type="button" disabled={scale === 4} aria-label="Zoom in" onClick={() => zoom(scale + 1)}><Plus size={18}/></button>
			<button type="button" disabled={index + 1 === photos.length} aria-label="Next page" onClick={() => { zoom(1); select(index + 1); }}><ChevronRight size={20}/></button>
		</div>
	</dialog>;
}

export const PhotoStrip = memo(function PhotoStrip({ photos, change, disabled = false }: {
	photos?: TaggedPhoto[]; change?: (pages: TaggedPhoto[]) => void; disabled?: boolean;
}) {
	const [index, select] = useState<number>();
	if (!photos?.length) return null;
	function reorder(i: number, direction: number) {
		const next = photos!.slice();
		next.splice(i + direction, 0, ...next.splice(i, 1));
		change?.(next);
	}
	return <div className="attachments">
		<style href="study-photo-strip" precedence="default">{photoStyles}</style>
		{photos.map((p, i) => <div className="photo-row" key={i}>
			<button type="button" className="thumb" aria-label={"View page " + (i + 1)} onClick={() => select(i)}>
				<img loading="lazy" decoding="async" src={jpeg(p)} alt={p.tag || "Page " + (i + 1)}/>
				<span>PAGE {i + 1}</span>
			</button>
			<div className="photo-title">
				{change ? <>
					<input type="text" disabled={disabled} aria-label={"Tag page " + (i + 1)} maxLength={60}
						placeholder="Tag · Q3 or diagram" value={p.tag}
						onChange={e => change(photos.map((page, k) => k === i ? { ...page, tag: e.target.value } : page))}/>
					<div className="photo-actions">
						<button type="button" aria-label={"Move page " + (i + 1) + " up"} disabled={!i || disabled} onClick={() => reorder(i, -1)}><ArrowUp size={18}/></button>
						<button type="button" aria-label={"Move page " + (i + 1) + " down"} disabled={i + 1 === photos.length || disabled} onClick={() => reorder(i, 1)}><ArrowDown size={18}/></button>
						<button type="button" aria-label={"Remove page " + (i + 1)} disabled={disabled} onClick={() => change(photos.filter((_, k) => k !== i))}>Remove</button>
					</div>
				</> : <div>{p.tag || "View page " + (i + 1)}</div>}
			</div>
		</div>)}
		{index !== undefined && photos[index] && <PageViewer photos={photos} index={index} select={select}/>}
	</div>;
});

export function WorkPhotos({ photos, change, disabled, loading, processing, legacy = false }: {
	photos: TaggedPhoto[]; change: (pages: TaggedPhoto[]) => void; disabled: boolean; loading: boolean;
	processing: (flag: boolean) => void; legacy?: boolean;
}) {
	const [notice, setNotice] = useState("");
	const [progress, setProgress] = useState("");
	const count = photos.length + (legacy ? 1 : 0);
	const blocked = disabled || loading || count >= photoLimit;
	async function append(files: File[]) {
		if (!files.length || blocked) return;
		if (files.length + count > photoLimit) {
			setNotice("Choose up to " + (photoLimit - count) + " more pages. No pages were added.");
			return;
		}
		processing(true);
		setNotice("");
		const next = photos.slice(), failures: string[] = [];
		try {
			// Only one full camera photo is decoded at a time.
			for (const [index, file] of files.entries()) {
				setProgress("Preparing page " + (index + 1) + " of " + files.length + "…");
				try { next.push(await photograph(file)); }
				catch { failures.push(file.name || "Selection " + (index + 1)); }
			}
			if (next.length !== photos.length) change(next);
			if (failures.length)
				setNotice("Could not read " + failures.join(", ") + ". Try a JPEG or PNG saved on this phone. Other pages are kept.");
		} finally {
			setProgress("");
			processing(false);
		}
	}
	return <div className="work-photos">
		<style href="study-photo-strip" precedence="default">{photoStyles}</style>
		<div className="photo-head">
			<div><strong>Working photos</strong> <span className="photo-count">{count} / {photoLimit}</span></div>
			<label className="photo-picker" aria-disabled={blocked}>
				<ImagePlus size={18}/>{count ? "Add more" : "Add photos"}
				<input type="file" multiple accept="image/*" disabled={blocked}
					onChange={ev => {
						const files = Array.from(ev.target.files ?? []);
						ev.target.value = "";
						void append(files);
					}}/>
			</label>
		</div>
		<p role="status" className="photo-tip">{loading ? progress : count ? "Tap a page to zoom. Tags are optional." : "Take photos in Camera, then select your pages here."}</p>
		{notice && <p role="alert" className="photo-warning">{notice}</p>}
		<PhotoStrip photos={photos} change={change} disabled={loading || disabled}/>
	</div>;
}
