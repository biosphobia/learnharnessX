import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { computeMenuPlacement, menuAnchorRect, viewportNudgeX, type MenuSide } from "../components/menu-shell.tsx";

/**
 * The shared menu shell's placement decision (fix wave chunk B): the
 * pure math behind every dropdown's anchoring — side preference, the
 * honest-fit flip, the 60vh cap, alignment. The DOM effects (portal,
 * measure-then-show, re-placement on scroll/resize) are live-verified;
 * this pins the geometry.
 */

const rect = (top: number, bottom: number) => ({ top, bottom, left: 100, right: 300 });
const viewport = (height: number) => ({ width: 1280, height });

describe("computeMenuPlacement — side", () => {
	it("keeps the preferred side when it shows the whole menu", () => {
		for (const preferred of ["up", "down"] as MenuSide[]) {
			const p = computeMenuPlacement(rect(400, 440), viewport(800), 300, preferred, "right");
			assert.equal(p.side, preferred);
		}
	});

	it("flips when the preferred side cannot hold the content and the other is roomier", () => {
		// Anchor 30px above the viewport bottom: down has ~2px of room,
		// up has ~380. A 300px menu must flip UP despite preferring down.
		const p = computeMenuPlacement(rect(770, 800), viewport(800), 300, "down", "right");
		assert.equal(p.side, "up");
		// ...and mirrors: an anchor at the very top preferring up flips down.
		const q = computeMenuPlacement(rect(0, 30), viewport(800), 300, "up", "right");
		assert.equal(q.side, "down");
	});

	it("stays put when neither side fits better (the roomier side already preferred)", () => {
		// Short viewport: down has 450, up has 200 — a 600px menu stays
		// down (capped gracefully) because up is NOT roomier.
		const p = computeMenuPlacement(rect(150, 190), viewport(650), 600, "down", "right");
		assert.equal(p.side, "down");
	});

	it("nothing measured yet (contentHeight ≤ 0) keeps the preferred side", () => {
		const p = computeMenuPlacement(rect(770, 800), viewport(800), 0, "down", "right");
		assert.equal(p.side, "down");
	});
});

describe("computeMenuPlacement — cap + position", () => {
	it("caps at 60vh when the side has more room than that", () => {
		// Anchor high: 648px below it — more than 60vh(480) → the cap is 60vh.
		const p = computeMenuPlacement(rect(100, 140), viewport(800), 300, "down", "right");
		assert.equal(p.maxHeight, 0.6 * 800);
		assert.equal(p.style.top, 144); // anchor bottom + GAP(4)
		assert.equal(p.style.right, 1280 - 300); // right-aligned to the anchor
	});

	it("caps at the side's available room when 60vh exceeds it", () => {
		// Anchor at 500/800: down room = 800 − 8 − 544 = 248 < 480. The
		// short content (100) fits down — no flip — so the cap binds at 248.
		const p = computeMenuPlacement(rect(500, 540), viewport(800), 100, "down", "right");
		assert.equal(p.side, "down");
		assert.equal(p.maxHeight, 248);
	});

	it("never crushes below the usability floor, even against a tiny side", () => {
		// Anchor 30px above the bottom, both sides thin: capped to the
		// floor, not a 2px sliver — the cap overflows rather than crushes.
		const p = computeMenuPlacement(rect(30, 60), viewport(90), 300, "down", "right");
		assert.equal(p.maxHeight, 96);
	});

	it("up-side menus anchor their BOTTOM above the anchor's top", () => {
		const p = computeMenuPlacement(rect(400, 440), viewport(800), 300, "up", "right");
		assert.equal(p.style.bottom, 800 - 400 + 4); // viewport − anchor.top − GAP
		assert.ok(!("top" in p.style));
	});

	it("left alignment keys off the anchor's left edge", () => {
		const p = computeMenuPlacement(rect(400, 440), viewport(800), 300, "down", "left");
		assert.equal(p.style.left, 100);
		assert.ok(!("right" in p.style));
	});
});
describe("computeMenuPlacement — horizontal clamp", () => {
	const at = (left: number, right: number) => ({ top: 400, bottom: 440, left, right });
	const phone = { width: 360, height: 800 };

	it("a menu that fits places exactly as it does without a measured width", () => {
		for (const align of ["left", "right"] as const) {
			const bare = computeMenuPlacement(rect(400, 440), viewport(800), 300, "down", align);
			const measured = computeMenuPlacement(rect(400, 440), viewport(800), 300, "down", align, 180);
			assert.deepEqual(measured, bare);
			// 100..300 anchor, 180 wide: fits a 360 phone on either edge too.
			assert.deepEqual(
				computeMenuPlacement(rect(400, 440), phone, 300, "down", align, 180),
				computeMenuPlacement(rect(400, 440), phone, 300, "down", align),
			);
		}
	});

	it("right-aligned: shifts in when the menu's left edge would leave the viewport", () => {
		// Anchor right edge at 200, menu 288 wide → left edge at −88.
		const p = computeMenuPlacement(at(160, 200), phone, 300, "down", "right", 288);
		assert.equal(p.style.right, 360 - 8 - 288); // left edge lands on the 8px margin
		assert.ok(!("maxWidth" in p.style));
	});

	it("left-aligned: shifts in when the menu's right edge would leave the viewport", () => {
		const p = computeMenuPlacement(at(200, 240), phone, 300, "down", "left", 288);
		assert.equal(p.style.left, 360 - 8 - 288);
		assert.ok(!("maxWidth" in p.style));
	});

	it("keeps the margin when the anchor itself hugs or crosses an edge", () => {
		assert.equal(computeMenuPlacement(at(-20, 20), phone, 300, "down", "left", 100).style.left, 8);
		assert.equal(computeMenuPlacement(at(340, 380), phone, 300, "down", "right", 100).style.right, 8);
	});

	it("a menu wider than the viewport is capped to it, margins on both sides", () => {
		for (const width of [320, 360, 390]) {
			for (const align of ["left", "right"] as const) {
				const p = computeMenuPlacement(at(40, 120), { width, height: 800 }, 300, "down", align, 400);
				assert.equal(p.style.maxWidth, width - 16);
				assert.equal(p.style[align], 8);
			}
		}
	});

	it("a menu already sitting at its cap keeps the cap (no flapping)", () => {
		const p = computeMenuPlacement(at(40, 120), phone, 300, "down", "left", 344);
		assert.equal(p.style.maxWidth, 344);
		assert.equal(p.style.left, 8);
	});

	it("the clamp never touches the vertical decision", () => {
		const bare = computeMenuPlacement(at(160, 200), phone, 300, "up", "right");
		const p = computeMenuPlacement(at(160, 200), phone, 300, "up", "right", 352);
		assert.equal(p.side, bare.side);
		assert.equal(p.maxHeight, bare.maxHeight);
		assert.equal(p.style.bottom, bare.style.bottom);
	});
});
describe("viewportNudgeX — the bespoke popovers' phone clamp", () => {
	it("is 0 for a rect inside the margins", () => {
		assert.equal(viewportNudgeX({ left: 8, right: 352 }, 360), 0);
		assert.equal(viewportNudgeX({ left: 40, right: 296 }, 360), 0);
	});
	it("pulls a rect crossing the left edge to the 8px margin", () => {
		assert.equal(viewportNudgeX({ left: -60, right: 228 }, 360), 68);
	});
	it("pulls a rect crossing the right edge to the 8px margin", () => {
		assert.equal(viewportNudgeX({ left: 150, right: 406 }, 360), -54);
	});
	it("a rect as wide as the room pins its left edge to the margin", () => {
		assert.equal(viewportNudgeX({ left: 30, right: 374 }, 360), -22);
	});
});
describe("menuAnchorRect — the anchor seam", () => {
	const doc = { querySelector: () => ({ getBoundingClientRect: () => ({ top: 1, bottom: 2, left: 3, right: 4 }) }) } as unknown as Pick<Document, "querySelector">;
	it("prefers a virtual anchor rect when it yields one", () => {
		assert.deepEqual(menuAnchorRect({ getAnchorRect: () => ({ top: 10, bottom: 20, left: 30, right: 40 }), anchorTestid: "x" }, doc), { top: 10, bottom: 20, left: 30, right: 40 });
	});
	it("falls back to the element seam when the virtual anchor is gone", () => {
		assert.deepEqual(menuAnchorRect({ getAnchorRect: () => null, anchorTestid: "x" }, doc), { top: 1, bottom: 2, left: 3, right: 4 });
	});
	it("is null with no anchor at all", () => {
		assert.equal(menuAnchorRect({}, doc), null);
	});
});
