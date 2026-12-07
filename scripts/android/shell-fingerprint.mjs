/**
 * shell-fingerprint.mjs — identify the Android shell and Node runtime.
 *
 * Prints the SHA-256 over everything an APK carries besides the server
 * payload: the Gradle project, the app's sources, resources and injected
 * bridge, and the pinned Node runtime. Two releases with the same
 * fingerprint differ only in their server payload, so an installed app can
 * move between them without a new APK (Updater.kt).
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

const ANDROID = path.resolve(import.meta.dirname, "..", "..", "android");
/** Generated per build, or not part of the installed app. */
const SKIP = new Set(["app/src/main/assets/server.zip", "app/src/main/assets/server.stamp", "app/src/main/jniLibs"]);
const INPUTS = ["settings.gradle.kts", "build.gradle.kts", "gradle.properties", "gradle/wrapper/gradle-wrapper.properties", "node-runtime.lock.json", "app/build.gradle.kts", "app/src/main"];

export function shellFingerprint(root = ANDROID) {
	const files = [];
	const walk = (relative) => {
		if (SKIP.has(relative)) return;
		const full = path.join(root, relative);
		if (fs.statSync(full).isDirectory()) {
			for (const name of fs.readdirSync(full).sort()) walk(`${relative}/${name}`);
		} else files.push(relative);
	};
	for (const input of INPUTS) walk(input);
	const hash = createHash("sha256");
	for (const file of files) {
		const content = fs.readFileSync(path.join(root, file));
		hash.update(`${file}\0${content.length}\0`).update(content);
	}
	return hash.digest("hex");
}

if (import.meta.url === new URL(process.argv[1], "file://").href) console.log(shellFingerprint());
