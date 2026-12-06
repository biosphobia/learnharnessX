/**
 * prepare-node-runtime.mjs — repackage Termux's Android build of Node so it
 * can ship inside the APK.
 *
 * Android only lets an app execute files from its native library directory,
 * and only packages files there that are named lib*.so. Termux's node is
 * linked against versioned sonames (libssl.so.3, libicuuc.so.79, …) under a
 * Termux-only RUNPATH, and several of those names collide with unrelated
 * system libraries (libcrypto.so is BoringSSL, libz.so, libsqlite.so).
 *
 * So for each ABI in android/node-runtime.lock.json this script:
 *   1. downloads the pinned .deb files and verifies their SHA-256,
 *   2. walks the DT_NEEDED closure from bin/node,
 *   3. copies each non-system library under a collision-free liblh_*.so
 *      name, rewriting SONAME and every dependent's NEEDED entry,
 *   4. drops the Termux RUNPATH (the shell sets LD_LIBRARY_PATH instead),
 *   5. writes node itself as libnode.so.
 *
 * Output: android/app/src/main/jniLibs/<abi>/ (git-ignored).
 * Needs on PATH: ar, tar (with xz), patchelf.
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const LOCK_FILE = path.join(ROOT, "android", "node-runtime.lock.json");
const CACHE = path.join(ROOT, "android", ".node-runtime-cache");
const OUT = path.join(ROOT, "android", "app", "src", "main", "jniLibs");
const TERMUX_LIB = path.join("data", "data", "com.termux", "files", "usr", "lib");
const TERMUX_NODE = path.join("data", "data", "com.termux", "files", "usr", "bin", "node");

/** Provided by Android itself; never bundled or renamed. */
const SYSTEM_LIBRARIES = new Set(["libc.so", "libm.so", "libdl.so", "liblog.so", "libandroid.so"]);

const run = (command, args, options = {}) => execFileSync(command, args, { stdio: ["ignore", "pipe", "inherit"], ...options }).toString();

function requireTools() {
	for (const [tool, args] of [["ar", ["--version"]], ["tar", ["--version"]], ["patchelf", ["--version"]]]) {
		try {
			run(tool, args);
		} catch {
			throw new Error(`[android-node] '${tool}' is required on PATH (Debian/Ubuntu: apt-get install binutils tar xz-utils patchelf).`);
		}
	}
}

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

async function download(url, destination) {
	const response = await fetch(url);
	if (!response.ok) throw new Error(`[android-node] ${url} answered ${response.status}`);
	fs.writeFileSync(destination, Buffer.from(await response.arrayBuffer()));
}

async function fetchPackage(repository, name, pin, directory) {
	const deb = path.join(directory, `${name}.deb`);
	if (!fs.existsSync(deb) || sha256(deb) !== pin.sha256) {
		await download(`${repository}/${pin.filename.split("/").map(encodeURIComponent).join("/")}`, deb);
	}
	const actual = sha256(deb);
	if (actual !== pin.sha256) throw new Error(`[android-node] ${name}: SHA-256 mismatch (expected ${pin.sha256}, got ${actual}).`);
	const extracted = path.join(directory, `${name}.root`);
	fs.rmSync(extracted, { recursive: true, force: true });
	fs.mkdirSync(extracted, { recursive: true });
	const work = path.join(directory, `${name}.ar`);
	fs.rmSync(work, { recursive: true, force: true });
	fs.mkdirSync(work, { recursive: true });
	run("ar", ["x", deb], { cwd: work });
	const data = fs.readdirSync(work).find((entry) => entry.startsWith("data.tar"));
	if (!data) throw new Error(`[android-node] ${name}: no data archive in the package.`);
	run("tar", ["-xf", path.join(work, data), "-C", extracted]);
	fs.rmSync(work, { recursive: true, force: true });
	return extracted;
}

const needed = (file) => run("patchelf", ["--print-needed", file]).split("\n").map((line) => line.trim()).filter(Boolean);

/** libssl.so.3 → liblh_ssl.so. The NDK's libc++_shared.so keeps its name:
 * no system library uses it, and prebuilt Android addons link against it. */
export function bundledName(soname) {
	if (soname === "libc++_shared.so") return soname;
	const stem = soname.replace(/^lib/, "").replace(/\.so(\.[0-9.]+)?$/, "").replace(/[^A-Za-z0-9]/g, "_");
	return `liblh_${stem}.so`;
}

function findLibrary(roots, soname) {
	for (const root of roots) {
		const candidate = path.join(root, TERMUX_LIB, soname);
		if (fs.existsSync(candidate)) return fs.realpathSync(candidate);
	}
	throw new Error(`[android-node] ${soname} is needed but no pinned package provides it. Add its package to the lock file.`);
}

async function prepareAbi(abi, spec, repository) {
	const cache = path.join(CACHE, abi);
	fs.mkdirSync(cache, { recursive: true });
	const roots = [];
	for (const [name, pin] of Object.entries(spec.packages)) roots.push(await fetchPackage(repository, name, pin, cache));

	const node = roots.map((root) => path.join(root, TERMUX_NODE)).find((file) => fs.existsSync(file));
	if (!node) throw new Error(`[android-node] ${abi}: the nodejs package has no bin/node.`);

	const out = path.join(OUT, abi);
	fs.rmSync(out, { recursive: true, force: true });
	fs.mkdirSync(out, { recursive: true });

	// Breadth-first over the dependency closure; `staged` maps soname → output file.
	const staged = new Map();
	const queue = [{ source: node, target: path.join(out, "libnode.so"), soname: null }];
	const files = [];
	while (queue.length) {
		const item = queue.shift();
		fs.copyFileSync(item.source, item.target);
		fs.chmodSync(item.target, 0o755);
		files.push(item);
		for (const dependency of needed(item.target)) {
			if (SYSTEM_LIBRARIES.has(dependency) || staged.has(dependency)) continue;
			const target = path.join(out, bundledName(dependency));
			staged.set(dependency, target);
			queue.push({ source: findLibrary(roots, dependency), target, soname: dependency });
		}
	}
	for (const item of files) {
		const args = ["--remove-rpath"];
		if (item.soname) args.push("--set-soname", path.basename(item.target));
		for (const dependency of needed(item.target)) {
			const replacement = staged.get(dependency);
			if (replacement) args.push("--replace-needed", dependency, path.basename(replacement));
		}
		run("patchelf", [...args, item.target]);
	}
	// Fail here, not on a device: every remaining dependency must be bundled or a system library.
	for (const item of files) {
		for (const dependency of needed(item.target)) {
			if (!SYSTEM_LIBRARIES.has(dependency) && !fs.existsSync(path.join(out, dependency))) {
				throw new Error(`[android-node] ${abi}: ${path.basename(item.target)} still needs ${dependency}.`);
			}
		}
	}
	const bytes = files.reduce((total, item) => total + fs.statSync(item.target).size, 0);
	console.log(`[android-node] ${abi}: node ${spec.packages.nodejs.version} + ${files.length - 1} libraries, ${(bytes / 1048576).toFixed(1)} MiB → ${path.relative(ROOT, out)}`);
}

async function updateLock(lock) {
	for (const spec of Object.values(lock.abis)) {
		const response = await fetch(`${lock.repository}/dists/stable/main/binary-${spec.termuxArch}/Packages`);
		if (!response.ok) throw new Error(`[android-node] package index answered ${response.status}`);
		const index = new Map();
		for (const block of (await response.text()).split("\n\n")) {
			const fields = Object.fromEntries(block.split("\n").filter((line) => line.includes(": ")).map((line) => [line.slice(0, line.indexOf(": ")), line.slice(line.indexOf(": ") + 2)]));
			if (fields.Package) index.set(fields.Package, fields);
		}
		for (const name of Object.keys(spec.packages)) {
			const entry = index.get(name);
			if (!entry) throw new Error(`[android-node] ${name} is not in the ${spec.termuxArch} index.`);
			spec.packages[name] = { version: entry.Version, filename: entry.Filename, sha256: entry.SHA256 };
		}
	}
	fs.writeFileSync(LOCK_FILE, `${JSON.stringify(lock, null, "\t")}\n`);
	console.log("[android-node] lock file updated; review the version changes before committing.");
}

async function main() {
	const lock = JSON.parse(fs.readFileSync(LOCK_FILE, "utf8"));
	const args = process.argv.slice(2);
	if (args.includes("--update-lock")) return updateLock(lock);
	requireTools();
	const requested = args.filter((arg) => !arg.startsWith("--"));
	const abis = requested.length ? requested : Object.keys(lock.abis);
	for (const abi of abis) {
		if (!lock.abis[abi]) throw new Error(`[android-node] unknown ABI '${abi}'. Known: ${Object.keys(lock.abis).join(", ")}`);
		await prepareAbi(abi, lock.abis[abi], lock.repository);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename) {
	main().catch((error) => {
		console.error(error instanceof Error ? error.message : error);
		process.exit(1);
	});
}
