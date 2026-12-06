"use client";

/**
 * Long-press opens context menus on touch screens.
 *
 * Several actions live only in right-click menus (session and folder rows,
 * graph nodes). A finger cannot right-click, and browsers disagree about
 * firing `contextmenu` on a long press, so elements opt in with
 * `data-touch-menu` and get one synthesized `contextmenu` event at the press
 * point after LONG_PRESS_MS without moving. Existing onContextMenu handlers
 * run unchanged. The opt-in keeps a long press on lesson text free to start
 * a text selection.
 */
export const TOUCH_MENU_ATTRIBUTE = "data-touch-menu";
export const LONG_PRESS_MS = 500;
export const LONG_PRESS_SLOP = 10;

export interface LongPressTracker {
	down(event: { pointerId: number; pointerType: string; clientX: number; clientY: number; target: EventTarget | null; isPrimary: boolean }): void;
	move(event: { pointerId: number; clientX: number; clientY: number }): void;
	end(event: { pointerId: number }): void;
	/** A native contextmenu during the press means the browser handled it. */
	nativeMenu(): void;
	/** True once per fired press: the caller swallows the click that follows. */
	consumeFired(): boolean;
	dispose(): void;
}

/** Timer and geometry only; `fire` and `findTarget` carry the DOM. */
export function createLongPressTracker(options: {
	findTarget(target: EventTarget | null): Element | null;
	fire(target: Element, point: { clientX: number; clientY: number }): void;
	setTimer?: (run: () => void, ms: number) => unknown;
	clearTimer?: (handle: unknown) => void;
}): LongPressTracker {
	const setTimer = options.setTimer ?? ((run, ms) => setTimeout(run, ms));
	const clearTimer = options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>));
	let press: { pointerId: number; x: number; y: number; timer: unknown } | null = null;
	let fired = false;
	const cancel = () => {
		if (press) clearTimer(press.timer);
		press = null;
	};
	return {
		down(event) {
			cancel();
			fired = false;
			if (event.pointerType !== "touch" || !event.isPrimary) return;
			const target = options.findTarget(event.target);
			if (!target) return;
			const point = { clientX: event.clientX, clientY: event.clientY };
			press = {
				pointerId: event.pointerId, x: event.clientX, y: event.clientY,
				timer: setTimer(() => {
					press = null;
					fired = true;
					options.fire(target, point);
				}, LONG_PRESS_MS),
			};
		},
		move(event) {
			if (press && event.pointerId === press.pointerId && Math.hypot(event.clientX - press.x, event.clientY - press.y) > LONG_PRESS_SLOP) cancel();
		},
		end(event) {
			if (press && event.pointerId === press.pointerId) cancel();
		},
		nativeMenu: cancel,
		consumeFired() {
			const was = fired;
			fired = false;
			return was;
		},
		dispose: cancel,
	};
}

/** Install once per window. Returns the uninstaller. */
export function installTouchMenus(doc: Document = document): () => void {
	let synthesizing = false;
	const tracker = createLongPressTracker({
		findTarget: (target) => target instanceof Element ? target.closest(`[${TOUCH_MENU_ATTRIBUTE}]`) : null,
		fire(_, point) {
			const element = doc.elementFromPoint(point.clientX, point.clientY);
			if (!element?.closest(`[${TOUCH_MENU_ATTRIBUTE}]`)) return;
			synthesizing = true;
			try {
				element.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, composed: true, button: 2, buttons: 2, clientX: point.clientX, clientY: point.clientY, view: doc.defaultView }));
			} finally {
				synthesizing = false;
			}
		},
	});
	const down = (event: PointerEvent) => tracker.down(event);
	const move = (event: PointerEvent) => tracker.move(event);
	const end = (event: PointerEvent) => tracker.end(event);
	const menu = () => { if (!synthesizing) tracker.nativeMenu(); };
	// Lifting the finger after a fired press must not also activate the row.
	const click = (event: MouseEvent) => {
		if (!tracker.consumeFired()) return;
		event.preventDefault();
		event.stopPropagation();
	};
	doc.addEventListener("pointerdown", down, true);
	doc.addEventListener("pointermove", move, true);
	doc.addEventListener("pointerup", end, true);
	doc.addEventListener("pointercancel", end, true);
	doc.addEventListener("contextmenu", menu, true);
	doc.addEventListener("click", click, true);
	return () => {
		tracker.dispose();
		doc.removeEventListener("pointerdown", down, true);
		doc.removeEventListener("pointermove", move, true);
		doc.removeEventListener("pointerup", end, true);
		doc.removeEventListener("pointercancel", end, true);
		doc.removeEventListener("contextmenu", menu, true);
		doc.removeEventListener("click", click, true);
	};
}
