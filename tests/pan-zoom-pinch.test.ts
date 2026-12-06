/**
 * Pure tests for the two-finger pinch math (components/pan-zoom.ts): the
 * touch twin of the wheel zoom the plan popup and the diagram overlay run.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ZOOM_MAX, fitGraphView, fitZoomFor, pinchedGraphView } from "../components/pan-zoom.ts";

describe("pinchedGraphView", () => {
	const box = { w: 800, h: 400 };
	const viewport = { w: 400, h: 300 };
	const floor = fitZoomFor(box, viewport);
	const start = { x: -40, y: 20, zoom: 1 };
	const from = { a: { x: 150, y: 150 }, b: { x: 250, y: 150 } };

	it("spreading the fingers zooms about their midpoint", () => {
		const out = pinchedGraphView(start, from, { a: { x: 100, y: 150 }, b: { x: 300, y: 150 } }, floor, box, viewport);
		assert.equal(out.zoom, 2);
		// The content under the midpoint (200,150) is still under it.
		assert.equal((200 - out.x) / out.zoom, (200 - start.x) / start.zoom);
		assert.equal((150 - out.y) / out.zoom, (150 - start.y) / start.zoom);
	});

	it("two fingers moving together pan without zooming", () => {
		const out = pinchedGraphView(start, from, { a: { x: 180, y: 110 }, b: { x: 280, y: 110 } }, floor, box, viewport);
		assert.deepEqual(out, { zoom: 1, x: start.x + 30, y: start.y - 40 });
	});

	it("is measured from the pinch start, so the same fingers give the same view", () => {
		const to = { a: { x: 120, y: 140 }, b: { x: 290, y: 170 } };
		assert.deepEqual(
			pinchedGraphView(start, from, to, floor, box, viewport),
			pinchedGraphView(start, from, to, floor, box, viewport),
		);
	});

	it("pinching in past the floor re-fits and re-centers", () => {
		const out = pinchedGraphView(start, from, { a: { x: 199, y: 150 }, b: { x: 201, y: 150 } }, floor, box, viewport);
		assert.deepEqual(out, fitGraphView(box, viewport, floor));
	});

	it("clamps at ZOOM_MAX", () => {
		const out = pinchedGraphView(start, from, { a: { x: -1000, y: 150 }, b: { x: 1400, y: 150 } }, floor, box, viewport);
		assert.equal(out.zoom, ZOOM_MAX);
	});

	it("pinches out from the fitted view", () => {
		const fitted = fitGraphView(box, viewport, floor);
		const out = pinchedGraphView(fitted, from, { a: { x: 100, y: 150 }, b: { x: 300, y: 150 } }, floor, box, viewport);
		assert.equal(out.zoom, floor * 2);
	});

	it("ignores a degenerate start (both fingers on one point)", () => {
		const same = { a: { x: 10, y: 10 }, b: { x: 10, y: 10 } };
		assert.equal(pinchedGraphView(start, same, from, floor, box, viewport), start);
	});
});
