/**
 * build-payload.mjs — turn the curated standalone server into the Android
 * app's server asset.
 *
 * Input:  .next/standalone after `npm run build` + scripts/build-server.mjs.
 * Output: android/app/src/main/assets/server.zip and server.stamp (git-ignored).
 *
 * The standalone trace carries the BUILD machine's native modules. This
 * script removes them and installs the Android builds of the same pinned
 * versions (PDF canvas and SVG renderer; both publish android-arm64 only).
 * Symlinks (Next's external-module links) cannot travel in the zip the app
 * extracts, and copying their targets would load each package twice. They
 * are listed in links.json instead; the app recreates them after unpacking.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const STANDALONE = path.join(ROOT, ".next", "standalone");
const STAGE = path.join(ROOT, "android", ".payload-stage");
const ASSETS = path.join(ROOT, "android", "app", "src", "main", "assets");

/** Wrapper package → the Android native package its loader requires. */
const ANDROID_NATIVE = [
	{ wrapper: "@napi-rs/canvas", native: "@napi-rs/canvas-android-arm64" },
	{ wrapper: "@resvg/resvg-js", native: "@resvg/resvg-js-android-arm64" },
];

/** Never part of the Android runtime: sources already compiled into .next
 * and repo documents the trace sweeps in. electron/ stays: the server-owned
 * subscription sign-in shares modules with the desktop shell. */
const REMOVE = ["android", "electron-builder.yml", "tests", "build", "docs", "examples", "skills", "components", "app", "lib", "AGENTS.md", "CONTRIBUTING.md", "SECURITY.md", "README.md", "eslint.config.mjs", "postcss.config.mjs", "components.json", "tsconfig.json", "package-lock.json"];

const fail = (message) => {
	console.error(`[android-payload] ${message}`);
	process.exit(1);
};

if (!fs.existsSync(path.join(STANDALONE, "server.js")) || !fs.existsSync(path.join(STANDALONE, ".next", "static"))) {
	fail("the curated standalone server is missing. Run `npm run build` and `node scripts/build-server.mjs` first.");
}

fs.rmSync(STAGE, { recursive: true, force: true });
fs.cpSync(STANDALONE, STAGE, { recursive: true, verbatimSymlinks: true });
for (const entry of REMOVE) fs.rmSync(path.join(STAGE, entry), { recursive: true, force: true });

// Drop every host-platform native binary, then install the Android ones.
const modules = path.join(STAGE, "node_modules");
const removed = [];
for (const scope of ["@napi-rs", "@resvg", "@img"]) {
	const directory = path.join(modules, scope);
	if (!fs.existsSync(directory)) continue;
	for (const name of fs.readdirSync(directory)) {
		if (/-(linux|darwin|win32|freebsd)-|^sharp-libvips|^sharp-(linux|darwin|win32)/.test(name)) {
			fs.rmSync(path.join(directory, name), { recursive: true, force: true });
			removed.push(`${scope}/${name}`);
		}
	}
}
// Local dictation's sherpa-onnx runtime ships unscoped per-platform packages
// and has no Android build: the host one the trace carried goes too.
const HOST_SHERPA = /^sherpa-onnx-(linux|darwin|win)-/;
for (const name of fs.existsSync(modules) ? fs.readdirSync(modules) : []) {
	if (HOST_SHERPA.test(name)) {
		fs.rmSync(path.join(modules, name), { recursive: true, force: true });
		removed.push(name);
	}
}
// Next links externals under .next/node_modules/<name>-<hash>; the copies of
// host-native packages there go too.
const hashed = path.join(STAGE, ".next", "node_modules");
if (fs.existsSync(hashed)) {
	for (const name of fs.readdirSync(hashed)) {
		if (HOST_SHERPA.test(name)) fs.rmSync(path.join(hashed, name), { recursive: true, force: true });
	}
	for (const scope of fs.readdirSync(hashed).filter((name) => name.startsWith("@"))) {
		for (const name of fs.readdirSync(path.join(hashed, scope))) {
			if (/-(linux|darwin|win32|freebsd)-/.test(name)) fs.rmSync(path.join(hashed, scope, name), { recursive: true, force: true });
		}
	}
}

const packDirectory = path.join(ROOT, "android", ".node-runtime-cache", "npm");
fs.mkdirSync(packDirectory, { recursive: true });
for (const { wrapper, native } of ANDROID_NATIVE) {
	const wrapperManifest = path.join(ROOT, "node_modules", wrapper, "package.json");
	if (!fs.existsSync(wrapperManifest)) fail(`${wrapper} is not installed; run npm ci.`);
	const { version, optionalDependencies = {} } = JSON.parse(fs.readFileSync(wrapperManifest, "utf8"));
	const pinned = optionalDependencies[native] ?? version;
	const tarball = path.join(packDirectory, `${native.replace("@", "").replace("/", "-")}-${pinned}.tgz`);
	if (!fs.existsSync(tarball)) {
		execFileSync("npm", ["pack", `${native}@${pinned}`, "--pack-destination", packDirectory, "--silent"], { stdio: ["ignore", "ignore", "inherit"] });
	}
	if (!fs.existsSync(tarball)) fail(`npm pack did not produce ${path.basename(tarball)}.`);
	const target = path.join(modules, native);
	fs.rmSync(target, { recursive: true, force: true });
	fs.mkdirSync(target, { recursive: true });
	execFileSync("tar", ["-xzf", tarball, "-C", target, "--strip-components=1"]);
	if (!fs.readdirSync(target).some((file) => file.endsWith(".node"))) fail(`${native}@${pinned} contains no native binary.`);
	console.log(`[android-payload] native: ${native}@${pinned}`);
}

// Replace every symlink with a links.json row. Targets must stay inside the
// payload; the app refuses anything else too.
const links = [];
const collectLinks = (directory) => {
	for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const full = path.join(directory, entry.name);
		if (entry.isSymbolicLink()) {
			const target = fs.readlinkSync(full);
			const resolved = path.resolve(directory, target);
			if (path.isAbsolute(target) || path.relative(STAGE, resolved).startsWith("..")) fail(`REFUSING: link ${path.relative(STAGE, full)} → ${target} leaves the payload.`);
			if (!fs.existsSync(resolved)) fail(`REFUSING: link ${path.relative(STAGE, full)} → ${target} has no target in the payload.`);
			links.push({ path: path.relative(STAGE, full).split(path.sep).join("/"), target: target.split(path.sep).join("/") });
			fs.rmSync(full);
		} else if (entry.isDirectory()) collectLinks(full);
	}
};
collectLinks(STAGE);
fs.writeFileSync(path.join(STAGE, "links.json"), `${JSON.stringify(links, null, "\t")}\n`);
console.log(`[android-payload] links: ${links.length}`);

// Safety net shared with the desktop packager: no data or secrets in the payload.
for (const leak of ["data", "auth.json", ".env", ".env.local"]) {
	if (fs.existsSync(path.join(STAGE, leak))) fail(`REFUSING: payload contains ${leak}.`);
}
const stray = [];
const walk = (directory) => {
	for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) walk(full);
		else if (entry.name.endsWith(".node") && !/android/.test(entry.name)) stray.push(path.relative(STAGE, full));
		// The trace must never pull a previous build of the app into the next one.
		else if (entry.name.endsWith(".apk")) stray.push(path.relative(STAGE, full));
	}
};
walk(STAGE);
if (stray.length) fail(`REFUSING: non-Android native binaries or app packages remain:\n  ${stray.join("\n  ")}`);

// Deterministic zip (sorted, fixed timestamps) so the stamp only changes when content does.
fs.mkdirSync(ASSETS, { recursive: true });
const zip = path.join(ASSETS, "server.zip");
fs.rmSync(zip, { force: true });
const files = [];
const list = (directory) => {
	for (const entry of fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const full = path.join(directory, entry.name);
		if (entry.isDirectory()) list(full);
		else files.push(path.relative(STAGE, full));
	}
};
list(STAGE);
const epoch = new Date("2020-01-01T00:00:00Z");
for (const file of files) fs.utimesSync(path.join(STAGE, file), epoch, epoch);
execFileSync("zip", ["-q", "-X", "-6", zip, "-@"], { cwd: STAGE, input: files.join("\n") });

const stamp = createHash("sha256").update(fs.readFileSync(zip)).digest("hex");
fs.writeFileSync(path.join(ASSETS, "server.stamp"), `${stamp}\n`);
fs.rmSync(STAGE, { recursive: true, force: true });
console.log(`[android-payload] ${files.length} files, ${(fs.statSync(zip).size / 1048576).toFixed(1)} MiB → ${path.relative(ROOT, zip)}`);
if (removed.length) console.log(`[android-payload] removed host natives: ${removed.join(", ")}`);
