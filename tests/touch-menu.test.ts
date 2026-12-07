import assert from "node:assert/strict";
import { test } from "node:test";
import { LONG_PRESS_MS, LONG_PRESS_SLOP, createLongPressTracker } from "../components/touch-menu.ts";

function harness() {
	const fired: { target: unknown; clientX: number; clientY: number }[] = [];
	let pending: (() => void) | null = null;
	let delay = 0;
	const marked = { marked: true };
	const tracker = createLongPressTracker({
		findTarget: (target) => ((target as unknown) === marked ? (marked as unknown as Element) : null),
		fire: (target, point) => fired.push({ target, ...point }),
		setTimer: (run, ms) => { pending = run; delay = ms; return 1; },
		clearTimer: () => { pending = null; },
	});
	const press = (overrides: Partial<{ pointerType: string; isPrimary: boolean; target: unknown }> = {}) =>
		tracker.down({ pointerId: 7, pointerType: "touch", clientX: 100, clientY: 200, isPrimary: true, target: marked as unknown as EventTarget, ...overrides } as Parameters<typeof tracker.down>[0]);
	return { tracker, fired, press, elapse: () => { const run = pending; pending = null; run?.(); }, armed: () => pending !== null, delay: () => delay };
}

test("a still finger press on an opted-in element fires once at the press point", () => {
	const h = harness();
	h.press();
	assert.equal(h.delay(), LONG_PRESS_MS);
	h.elapse();
	assert.deepEqual(h.fired.map(({ clientX, clientY }) => ({ clientX, clientY })), [{ clientX: 100, clientY: 200 }]);
	assert.equal(h.tracker.consumeFired(), true, "the click that follows the lift is swallowed");
	assert.equal(h.tracker.consumeFired(), false, "only once");
});

test("mouse, pen and secondary touches never arm a long press", () => {
	for (const overrides of [{ pointerType: "mouse" }, { pointerType: "pen" }, { isPrimary: false }]) {
		const h = harness();
		h.press(overrides);
		assert.equal(h.armed(), false);
	}
});

test("elements that did not opt in are left alone (text selection keeps its long press)", () => {
	const h = harness();
	h.press({ target: {} });
	assert.equal(h.armed(), false);
});

test("moving past the slop, lifting, or a native menu cancels the press", () => {
	const moved = harness();
	moved.press();
	moved.tracker.move({ pointerId: 7, clientX: 100 + LONG_PRESS_SLOP + 1, clientY: 200 });
	assert.equal(moved.armed(), false);

	const jitter = harness();
	jitter.press();
	jitter.tracker.move({ pointerId: 7, clientX: 100 + LONG_PRESS_SLOP - 1, clientY: 200 });
	assert.equal(jitter.armed(), true, "finger jitter inside the slop keeps it armed");

	const lifted = harness();
	lifted.press();
	lifted.tracker.end({ pointerId: 7 });
	assert.equal(lifted.armed(), false);
	assert.equal(lifted.tracker.consumeFired(), false, "a short tap still clicks");

	const native = harness();
	native.press();
	native.tracker.nativeMenu();
	assert.equal(native.armed(), false);
});

test("another pointer's move or lift does not cancel the press", () => {
	const h = harness();
	h.press();
	h.tracker.move({ pointerId: 8, clientX: 900, clientY: 900 });
	h.tracker.end({ pointerId: 8 });
	assert.equal(h.armed(), true);
});
