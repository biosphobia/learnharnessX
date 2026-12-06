/**
 * observeSelectionActions on a touch screen: a long-press and the native
 * handles give no mouseup, so the toolbar follows selectionchange once the
 * selection settles. The mouse path is pinned alongside (it must not move).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { observeSelectionActions, resolveSelectionActionPosition, TOUCH_SETTLE_MS } from "../components/selection-actions.ts";

type Listener = (event: Record<string, unknown>) => void;

function harness() {
	const listeners = new Map<string, Listener[]>();
	const target = (name: string) => ({
		addEventListener: (type: string, listener: Listener) => { listeners.set(`${name}:${type}`, [...(listeners.get(`${name}:${type}`) ?? []), listener]); },
		removeEventListener: (type: string, listener: Listener) => { listeners.set(`${name}:${type}`, (listeners.get(`${name}:${type}`) ?? []).filter((entry) => entry !== listener)); },
	});
	let now = 0;
	let nextId = 1;
	const timers = new Map<number, { at: number; run: () => void }>();
	class FakeNode { closest() { return null; } }
	const inside = new FakeNode();
	const selection = { isCollapsed: true };
	const view = {
		...target("view"),
		Node: FakeNode,
		setTimeout: (run: () => void, delay: number) => { timers.set(nextId, { at: now + delay, run }); return nextId++; },
		clearTimeout: (id: number) => { timers.delete(id); },
		requestAnimationFrame: (run: () => void) => { timers.set(nextId, { at: now, run }); return nextId++; },
		cancelAnimationFrame: (id: number) => { timers.delete(id); },
	};
	const document = { ...target("document"), defaultView: view, getSelection: () => selection };
	const element = { ...target("element"), ownerDocument: document, contains: (node: unknown) => node === inside };
	const shown: { pointer: unknown; touch: boolean }[] = [];
	const dismissed: string[] = [];
	const observer = observeSelectionActions({
		element: element as unknown as HTMLElement,
		getActionElement: () => null,
		restoreAfterScroll: true,
		onSelection: (pointer, touch) => shown.push({ pointer, touch }),
		onDismiss: (reason) => dismissed.push(reason),
	});
	return {
		observer, shown, dismissed, selection, listeners,
		fire(name: string, type: string, event: Record<string, unknown> = {}) {
			for (const listener of listeners.get(`${name}:${type}`) ?? []) listener({ target: inside, button: 0, defaultPrevented: false, ...event });
		},
		advance(ms: number) {
			now += ms;
			for (let ran = true; ran;) {
				ran = false;
				for (const [id, timer] of timers) if (timer.at <= now) { timers.delete(id); timer.run(); ran = true; }
			}
		},
		select(collapsed = false) { selection.isCollapsed = collapsed; observer.selectionChanged(); },
	};
}

describe("observeSelectionActions — touch", () => {
	it("shows after a long-press selection settles, with no mouseup at all", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.select(); // the long-press selects a word while the finger is down
		h.advance(1000);
		assert.equal(h.shown.length, 0, "never while the finger is down");
		h.fire("document", "pointerup", { pointerType: "touch" });
		h.advance(TOUCH_SETTLE_MS - 1);
		assert.equal(h.shown.length, 0);
		h.advance(1);
		assert.deepEqual(h.shown, [{ pointer: null, touch: true }]);
	});

	it("a pointercancel (the browser took the gesture over) ends the press too", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.selection.isCollapsed = false;
		h.fire("view", "pointercancel", { pointerType: "touch" });
		h.advance(TOUCH_SETTLE_MS);
		assert.deepEqual(h.shown, [{ pointer: null, touch: true }]);
		assert.deepEqual(h.dismissed, []);
	});

	it("dragging a native handle hides the toolbar and waits for the selection to rest", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.selection.isCollapsed = false;
		h.fire("document", "pointerup", { pointerType: "touch" });
		h.advance(TOUCH_SETTLE_MS);
		assert.equal(h.shown.length, 1);
		// Handles are browser chrome: only selectionchange reaches the page.
		h.select();
		assert.deepEqual(h.dismissed, ["cancel"]);
		h.advance(200);
		h.select();
		h.advance(200);
		assert.equal(h.shown.length, 1, "each change restarts the wait");
		h.advance(100);
		assert.equal(h.shown.length, 2);
	});

	it("a lifted finger with nothing selected schedules nothing", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.fire("document", "pointerup", { pointerType: "touch" });
		h.advance(1000);
		assert.equal(h.shown.length, 0);
	});

	it("the synthesized mouseup after a tap does not report a pointer selection", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.fire("document", "pointerup", { pointerType: "touch" });
		h.fire("document", "mouseup", { detail: 1, clientX: 5, clientY: 5 });
		h.advance(1000);
		assert.equal(h.shown.length, 0);
	});

	it("a key press returns selectionchange to the immediate keyboard path", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "touch" });
		h.fire("document", "pointerup", { pointerType: "touch" });
		h.fire("document", "keydown", { key: "Shift" });
		h.select();
		h.advance(0);
		assert.deepEqual(h.shown, [{ pointer: null, touch: false }]);
	});
});

describe("observeSelectionActions — mouse (unchanged)", () => {
	it("reports at the pointer on mouseup, immediately", () => {
		const h = harness();
		h.fire("document", "pointerdown", { pointerType: "mouse" });
		h.select();
		h.advance(1000);
		assert.equal(h.shown.length, 0);
		h.fire("document", "pointerup", { pointerType: "mouse" });
		h.advance(1000);
		assert.equal(h.shown.length, 0, "pointerup alone means nothing to a mouse");
		h.fire("document", "mouseup", { detail: 1, clientX: 40, clientY: 50 });
		h.advance(0);
		assert.deepEqual(h.shown, [{ pointer: { x: 40, y: 50 }, touch: false }]);
	});

	it("a mouse pointercancel still dismisses", () => {
		const h = harness();
		h.select();
		h.advance(0);
		assert.equal(h.shown.length, 1);
		h.fire("view", "pointercancel", { pointerType: "mouse" });
		assert.deepEqual(h.dismissed, ["cancel"]);
	});
});

describe("resolveSelectionActionPosition — touch", () => {
	const bounds = { left: 0, top: 60, right: 390, bottom: 700 };
	const viewport = { width: 390, height: 844 };
	const selectionRect = { left: 40, top: 200, right: 180, bottom: 222 };
	it("sits below the selection, clear of the handles, ignoring the pointer", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect, pointer: { x: 100, y: 210 }, viewport, touch: true }), { x: 40, y: 250 });
	});
	it("stays inside the bounds", () => {
		assert.deepEqual(resolveSelectionActionPosition({ bounds, selectionRect: { left: 2, top: 670, right: 100, bottom: 690 }, pointer: null, viewport, touch: true }), { x: 8, y: 692 });
	});
});
