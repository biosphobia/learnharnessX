// Regenerate the browser / Home Screen icon set from build/icon.png (the
// 512×512 app icon: a dark squircle on a transparent canvas).
//
//   public/icons/icon-192.png     — web manifest
//   public/icons/icon-512.png     — web manifest
//   public/apple-touch-icon.png   — iOS / iPadOS Home Screen (180×180)
//
// iOS paints transparent pixels black and applies its own corner mask, so the
// Apple icon is the same artwork on an opaque square of the squircle's own
// fill colour: its rounded corners disappear into the square.
//
// Committed outputs; rerun only when build/icon.png changes:
// `node scripts/make-web-icons.mjs`.
import { Resvg } from "@resvg/resvg-js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const source = `data:image/png;base64,${readFileSync(path.join(root, "build", "icon.png")).toString("base64")}`;
const BACKGROUND = "#141414"; // the squircle's own fill

/** `opaque` fills the square before drawing the artwork. */
function render(size, { opaque = false } = {}) {
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 512 512">${
		opaque ? `<rect width="512" height="512" fill="${BACKGROUND}"/>` : ""
	}<image width="512" height="512" xlink:href="${source}"/></svg>`;
	return new Resvg(svg, { fitTo: { mode: "width", value: size } }).render().asPng();
}

mkdirSync(path.join(root, "public", "icons"), { recursive: true });
for (const [file, png] of [
	[path.join("public", "icons", "icon-192.png"), render(192)],
	[path.join("public", "icons", "icon-512.png"), render(512)],
	[path.join("public", "apple-touch-icon.png"), render(180, { opaque: true })],
]) {
	writeFileSync(path.join(root, file), png);
	console.log(`${file}  ${(png.length / 1024).toFixed(1)} KB`);
}
