/** Touch screens: the soft keyboard's Enter is a newline for the focused
 *  field; the window-level submit must stand down while one is focused. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { softKeyboardOwnsEnter } from "../components/enter-submits.ts";

describe("softKeyboardOwnsEnter (touch: Enter in a field is a newline)", () => {
	const el = (tag: string, extra: Record<string, unknown> = {}) => ({ tagName: tag, ...extra }) as unknown as Element;

	it("never applies with a mouse — desktop Enter is unchanged", () => {
		assert.equal(softKeyboardOwnsEnter(false, el("TEXTAREA")), false);
	});

	it("a focused field owns Enter on a touch screen", () => {
		assert.equal(softKeyboardOwnsEnter(true, el("TEXTAREA")), true);
		assert.equal(softKeyboardOwnsEnter(true, el("INPUT")), true);
		assert.equal(softKeyboardOwnsEnter(true, el("DIV", { isContentEditable: true })), true);
	});

	it("a hardware keyboard with no field focused still submits", () => {
		assert.equal(softKeyboardOwnsEnter(true, el("BODY")), false);
		assert.equal(softKeyboardOwnsEnter(true, el("BUTTON")), false);
		assert.equal(softKeyboardOwnsEnter(true, null), false);
	});

	it("sees a field focused inside a shadow root", () => {
		assert.equal(softKeyboardOwnsEnter(true, el("X-HOST", { shadowRoot: { activeElement: el("TEXTAREA") } })), true);
	});
});
