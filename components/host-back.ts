"use client";

import type { InteractionLayersController } from "./interaction-layers";

/**
 * The Android Back button. The app shell calls `window.__lhHostBack()` and
 * falls back to page history, then to leaving the app, when it returns false.
 *
 * Order: the topmost dialog or popup closes first, through the same Escape
 * path the keyboard uses; then the most recently registered surface (phone
 * drawer, full-screen side thread, find bar). Escape is never sent when no
 * layer is open: on a session page it would abort the running turn.
 */
type BackHandler = () => boolean;
const handlers: BackHandler[] = [];

/** A handler returns true when it consumed Back. Last registered runs first. */
export function registerBackHandler(handler: BackHandler): () => void {
	handlers.push(handler);
	return () => {
		const index = handlers.lastIndexOf(handler);
		if (index >= 0) handlers.splice(index, 1);
	};
}

export function runBackHandlers(): boolean {
	for (let index = handlers.length - 1; index >= 0; index--) {
		try {
			if (handlers[index]!()) return true;
		} catch { /* a broken surface must not trap the learner in the app */ }
	}
	return false;
}

declare global {
	interface Window {
		__lhHostBack?: () => boolean;
	}
}

export function installHostBack(controller: InteractionLayersController): () => void {
	const back = () => {
		const open = controller.getSnapshot().some((layer) => layer.kind === "modal" || layer.kind === "popup");
		if (open) {
			const target = document.activeElement instanceof HTMLElement ? document.activeElement : document.body;
			target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
			return true;
		}
		return runBackHandlers();
	};
	window.__lhHostBack = back;
	return () => { if (window.__lhHostBack === back) delete window.__lhHostBack; };
}
