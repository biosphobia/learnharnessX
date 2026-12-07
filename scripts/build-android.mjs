/**
 * build-android.mjs — build the Android app end to end.
 *
 *   node scripts/build-android.mjs            arm64 debug APK (devices)
 *   node scripts/build-android.mjs --emulator x86_64 debug APK (emulators)
 *   node scripts/build-android.mjs --skip-server   reuse the existing server payload
 *   node scripts/build-android.mjs --release  signed arm64 APK plus the update
 *                                             files of a release (needs the
 *                                             signing key; see docs/android.md)
 *
 * Steps: Next standalone build → payload curation (shared with desktop) →
 * repackaged Node runtime → Android server asset → Gradle.
 * Needs: JDK 17+, the Android SDK (ANDROID_HOME), ar, tar, zip, patchelf.
 * See docs/android.md.
 */
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { shellFingerprint } from "./android/shell-fingerprint.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const args = new Set(process.argv.slice(2));
const emulator = args.has("--emulator");
const release = args.has("--release");
if (release && emulator) {
	console.error("[android] --release builds the device APK only.");
	process.exit(1);
}
const abi = emulator ? "x86_64" : "arm64-v8a";
const flavor = emulator ? "X86_64" : "Arm64";

function step(label, command, commandArgs, options = {}) {
	console.log(`\n[android] ${label}`);
	const result = spawnSync(command, commandArgs, { cwd: ROOT, stdio: "inherit", shell: process.platform === "win32", ...options });
	if (result.status !== 0) {
		console.error(`[android] failed: ${label}`);
		process.exit(result.status ?? 1);
	}
}

if (!process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT && !fs.existsSync(path.join(ROOT, "android", "local.properties"))) {
	console.error("[android] Set ANDROID_HOME to your Android SDK (or create android/local.properties with sdk.dir).");
	process.exit(1);
}

if (!args.has("--skip-server")) {
	step("Building the server", "npm", ["run", "build"]);
	step("Curating the server payload", process.execPath, ["scripts/build-server.mjs"]);
}
step(`Preparing the Node runtime (${abi})`, process.execPath, ["scripts/android/prepare-node-runtime.mjs", abi]);
step("Assembling the server asset", process.execPath, ["scripts/android/build-payload.mjs"]);
const type = release ? "release" : "debug";
const gradleArgs = ["--no-daemon", `-PlhShellFingerprint=${shellFingerprint()}`];
// Testing the updater: point a debug build at a feed of your own.
if (process.env.LH_ANDROID_UPDATE_FEED) gradleArgs.push(`-PlhUpdateFeed=${process.env.LH_ANDROID_UPDATE_FEED}`);
step(`Building the APK (${abi}, ${type})`, path.join(ROOT, "android", process.platform === "win32" ? "gradlew.bat" : "gradlew"), [...gradleArgs, `:app:assemble${flavor}${release ? "Release" : "Debug"}`], { cwd: path.join(ROOT, "android") });

const apk = path.join("android", "app", "build", "outputs", "apk", emulator ? "x86_64" : "arm64", type, `app-${emulator ? "x86_64" : "arm64"}-${type}.apk`);
console.log(`\n[android] APK: ${apk}`);
if (release) step("Assembling the update files", process.execPath, ["scripts/android/make-update.mjs", apk]);
