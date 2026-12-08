"use client";

import { useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import type { PluginSurfaceTarget } from "@/src/core";
import { cn } from "@/lib/utils";
import { findSurfaceBoundary } from "./plugin-surface-targets";
import { usePhoneLayout } from "./use-viewport";

/** How a session and its pane share the page body. */
export type SessionSplitLayout = "row" | "column" | "sheet";
/** Wide bodies place the pane beside the session, tall ones below it; a
 *  phone-width window has room for neither and shows the pane as a sheet. */
export function sessionSplitLayout(size: { width: number; height: number }, phone: boolean): SessionSplitLayout {
	return phone ? "sheet" : size.width >= size.height ? "row" : "column";
}

export const SESSION_PANEL_MIN = 0.2;
export const SESSION_PANEL_MAX = 0.8;
export const SESSION_PANEL_DEFAULT = 0.5;
export function clampSessionPanelSize(fraction: number): number {
	return Number.isFinite(fraction) ? Math.min(SESSION_PANEL_MAX, Math.max(SESSION_PANEL_MIN, fraction)) : SESSION_PANEL_DEFAULT;
}
const sizeKey = (layout: "row" | "column") => `lh.session-panel.size.${layout}`;
function savedSize(layout: "row" | "column"): number {
	try {
		const saved = window.localStorage.getItem(sizeKey(layout));
		return saved === null ? SESSION_PANEL_DEFAULT : clampSessionPanelSize(Number(saved));
	} catch { return SESSION_PANEL_DEFAULT; }
}

/** The session body plus the slot a plugin pane mounts into (openSessionPanel).
 *  With no pane open this is one flex box around the unchanged body. */
export function SessionSplit({ target, children }: { target: PluginSurfaceTarget | undefined; children: ReactNode }) {
	const root = useRef<HTMLDivElement>(null);
	const slot = useRef<HTMLDivElement>(null);
	const phone = usePhoneLayout();
	const [wide, setWide] = useState(true);
	useLayoutEffect(() => {
		const element = root.current;
		if (!element || typeof ResizeObserver === "undefined") return;
		const measure = () => setWide(sessionSplitLayout({ width: element.clientWidth, height: element.clientHeight }, false) === "row");
		const observer = new ResizeObserver(measure);
		observer.observe(element); measure();
		return () => observer.disconnect();
	}, []);
	useLayoutEffect(() => {
		const boundary = findSurfaceBoundary(target), element = slot.current;
		if (!boundary || !element) return;
		boundary.panelSlot = element;
		return () => { if (boundary.panelSlot === element) boundary.panelSlot = null; };
	}, [target]);
	const layout: SessionSplitLayout = phone ? "sheet" : wide ? "row" : "column";
	return <div ref={root} data-session-split="" data-layout={layout}
		className={cn("group/split relative flex min-h-0 min-w-0 flex-1", layout === "column" ? "flex-col" : "flex-row")}>
		{children}
		<div ref={slot} data-session-panel-slot="" style={{ display: "contents" }} />
	</div>;
}

/** The pane itself: divider, frame and host controls around plugin content.
 *  Not an interaction layer: the session beside it keeps focus, Escape and
 *  shortcuts exactly as without a pane. */
export function SessionPanelFrame({ pluginId, title, close, children }: {
	pluginId?: string;
	title: string;
	/** The learner closed the pane: notify its owner and dispose it. */
	close: () => void;
	children: ReactNode;
}) {
	const frame = useRef<HTMLElement>(null);
	const [full, setFull] = useState(false);
	const [sizes, setSizes] = useState({ row: SESSION_PANEL_DEFAULT, column: SESSION_PANEL_DEFAULT });
	useLayoutEffect(() => { setSizes({ row: savedSize("row"), column: savedSize("column") }); }, []);
	const split = () => frame.current?.closest<HTMLElement>("[data-session-split]") ?? null;
	const layoutOf = (element: HTMLElement | null) => element?.dataset.layout === "column" ? "column" as const : "row" as const;
	const resize = (layout: "row" | "column", fraction: number) => {
		const next = clampSessionPanelSize(fraction);
		setSizes(current => ({ ...current, [layout]: next }));
		try { window.localStorage.setItem(sizeKey(layout), next.toFixed(4)); } catch { /* the size simply is not remembered */ }
	};
	const drag = useRef<number | null>(null);
	const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
		if (event.button !== 0 && event.pointerType === "mouse") return;
		event.preventDefault();
		drag.current = event.pointerId;
		event.currentTarget.setPointerCapture(event.pointerId);
	};
	const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
		const container = split();
		if (drag.current !== event.pointerId || !container) return;
		const rect = container.getBoundingClientRect(), layout = layoutOf(container);
		if (!rect.width || !rect.height) return;
		resize(layout, layout === "column" ? (rect.bottom - event.clientY) / rect.height : (rect.right - event.clientX) / rect.width);
	};
	const endDrag = (event: PointerEvent<HTMLDivElement>) => {
		if (drag.current !== event.pointerId) return;
		drag.current = null;
		if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
		const layout = layoutOf(split());
		const grow = layout === "column" ? "ArrowUp" : "ArrowLeft", shrink = layout === "column" ? "ArrowDown" : "ArrowRight";
		if (event.key !== grow && event.key !== shrink) return;
		event.preventDefault();
		resize(layout, sizes[layout] + (event.key === grow ? 0.04 : -0.04));
	};
	const covering = "absolute inset-0 z-[95] basis-auto";
	return <>
		<div role="separator" tabIndex={0} aria-label={`Resize ${title}`} data-session-panel-divider=""
			aria-valuemin={SESSION_PANEL_MIN * 100} aria-valuemax={SESSION_PANEL_MAX * 100}
			onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={endDrag} onPointerCancel={endDrag} onKeyDown={onKeyDown}
			className={cn(
				"group/divider relative z-[1] flex shrink-0 touch-none select-none items-center justify-center bg-border/60 outline-none transition-colors hover:bg-primary/40 focus-visible:bg-primary/60",
				"group-data-[layout=row]/split:w-1.5 group-data-[layout=row]/split:cursor-col-resize group-data-[layout=column]/split:h-1.5 group-data-[layout=column]/split:cursor-row-resize",
				"group-data-[layout=sheet]/split:hidden", full && "hidden",
			)}>
			{/* A wider grab area than the painted line, for fingers and pens. */}
			<span aria-hidden className="absolute group-data-[layout=row]/split:inset-y-0 group-data-[layout=row]/split:-inset-x-2 group-data-[layout=column]/split:inset-x-0 group-data-[layout=column]/split:-inset-y-2" />
			<span aria-hidden className="rounded-full bg-muted-foreground/60 group-data-[layout=row]/split:h-8 group-data-[layout=row]/split:w-0.5 group-data-[layout=column]/split:h-0.5 group-data-[layout=column]/split:w-8" />
		</div>
		<aside ref={frame} data-session-panel="" data-session-panel-full={full ? "" : undefined} data-plugin-shortcut-owner={pluginId} aria-label={title}
			style={{ "--session-panel-row": `${sizes.row * 100}%`, "--session-panel-column": `${sizes.column * 100}%` } as CSSProperties}
			className={cn(
				"relative flex min-h-0 min-w-0 shrink-0 grow-0 flex-col overflow-hidden bg-background",
				"group-data-[layout=row]/split:basis-[var(--session-panel-row)] group-data-[layout=column]/split:basis-[var(--session-panel-column)]",
				"group-data-[layout=sheet]/split:absolute group-data-[layout=sheet]/split:inset-0 group-data-[layout=sheet]/split:z-[95] group-data-[layout=sheet]/split:basis-auto",
				full && covering,
			)}>
			<div className="min-h-0 w-full flex-1">{children}</div>
			<div className="absolute right-2 top-2 z-10 flex gap-1">
				<button type="button" onClick={() => setFull(value => !value)} aria-pressed={full}
					aria-label={full ? "Show beside the session" : "Use the full page"} title={full ? "Show beside the session" : "Use the full page"}
					className="size-7 rounded-sm bg-background/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground group-data-[layout=sheet]/split:hidden">
					<svg viewBox="0 0 16 16" className="mx-auto size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
						{full ? <path d="M6 2.5V6H2.5M10 13.5V10h3.5M10 2.5V6h3.5M6 13.5V10H2.5" /> : <path d="M2.5 6V2.5H6M13.5 10v3.5H10M10 2.5h3.5V6M6 13.5H2.5V10" />}
					</svg>
				</button>
				<button type="button" onClick={close} aria-label="Close" title="Close"
					className="size-7 rounded-sm bg-background/80 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground">
					<svg viewBox="0 0 16 16" className="mx-auto size-3.5" fill="none" stroke="currentColor" strokeWidth="1.5">
						<path d="M4 4l8 8M12 4l-8 8" />
					</svg>
				</button>
			</div>
		</aside>
	</>;
}
