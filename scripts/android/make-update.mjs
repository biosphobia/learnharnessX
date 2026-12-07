/**
 * make-update.mjs — assemble the files of one Android release.
 *
 *   node scripts/android/make-update.mjs <apk> [out-directory]
 *
 * Writes into android/app/build/update/ (or the given directory):
 *   learnharness-android-<version>.apk   the signed APK
 *   server-<version>.zip                 the server payload inside that APK
 *   android-update.json                  what the app's updater reads
 *   android-update.json.sig              its signature
 *
 * The signature is SHA-256 with the APK signing key, read from the same
 * keystore variables Gradle uses (LH_ANDROID_KEYSTORE, …_PASSWORD,
 * LH_ANDROID_KEY_ALIAS, LH_ANDROID_KEY_PASSWORD). The app verifies it against
 * the certificate it is installed with. Needs keytool and openssl.
 */
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { shellFingerprint } from "./shell-fingerprint.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const fail = (message) => {
	console.error(`[android-update] ${message}`);
	process.exit(1);
};

const [apkArgument, outArgument] = process.argv.slice(2);
if (!apkArgument) fail("usage: node scripts/android/make-update.mjs <apk> [out-directory]");
const apk = path.resolve(apkArgument);
const out = path.resolve(outArgument ?? path.join(ROOT, "android", "app", "build", "update"));
const payload = path.join(ROOT, "android", "app", "src", "main", "assets", "server.zip");
for (const file of [apk, payload]) if (!fs.existsSync(file)) fail(`missing ${path.relative(ROOT, file)}; run the release build first.`);

const environment = (name) => process.env[name] ?? fail(`${name} is not set (see docs/android.md).`);
const keystore = environment("LH_ANDROID_KEYSTORE");
const storePassword = environment("LH_ANDROID_KEYSTORE_PASSWORD");
const alias = environment("LH_ANDROID_KEY_ALIAS");
const keyPassword = environment("LH_ANDROID_KEY_PASSWORD");

const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
const parts = version.split("-")[0].split(".").map(Number);
if (parts.length !== 3 || parts.some((part) => !Number.isInteger(part))) fail(`package.json version ${version} is not MAJOR.MINOR.PATCH.`);
// The same arithmetic as android/app/build.gradle.kts.
const versionCode = parts[0] * 1_000_000 + parts[1] * 1_000 + parts[2];

const sha256 = (file) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const entry = (file, name) => ({ name, sha256: sha256(file), size: fs.statSync(file).size });

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
const apkName = `learnharness-android-${version}.apk`;
const payloadName = `server-${version}.zip`;
fs.copyFileSync(apk, path.join(out, apkName));
fs.copyFileSync(payload, path.join(out, payloadName));

const manifest = `${JSON.stringify({
	schema: 1,
	package: "ai.learnharness.android",
	version: parts.join("."),
	versionCode,
	shell: shellFingerprint(),
	payload: entry(payload, payloadName),
	apk: entry(apk, apkName),
}, null, "\t")}\n`;
fs.writeFileSync(path.join(out, "android-update.json"), manifest);

// Read the private key without leaving it on disk: keytool converts the
// entry to a throwaway PKCS#12 file in a private directory, openssl prints
// its key, and the directory is removed before signing.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "lh-sign-"));
let pem;
try {
	const transfer = path.join(scratch, "key.p12");
	const secrets = { ...process.env, LH_SRC_STORE: storePassword, LH_SRC_KEY: keyPassword };
	execFileSync("keytool", ["-importkeystore", "-noprompt", "-srckeystore", keystore, "-srcalias", alias, "-srcstorepass:env", "LH_SRC_STORE", "-srckeypass:env", "LH_SRC_KEY",
		"-destkeystore", transfer, "-deststoretype", "PKCS12", "-deststorepass:env", "LH_SRC_STORE", "-destkeypass:env", "LH_SRC_STORE"], { env: secrets, stdio: ["ignore", "ignore", "pipe"] });
	pem = execFileSync("openssl", ["pkcs12", "-in", transfer, "-nocerts", "-nodes", "-passin", "env:LH_SRC_STORE"], { env: secrets, stdio: ["ignore", "pipe", "pipe"] });
} catch (error) {
	fail(`could not read the signing key: ${String(error.stderr ?? error.message).trim().split("\n").pop()}`);
} finally {
	fs.rmSync(scratch, { recursive: true, force: true });
}
const key = createPrivateKey(pem);
if (!["rsa", "ec"].includes(key.asymmetricKeyType)) fail(`unsupported signing key type ${key.asymmetricKeyType}; use RSA or EC.`);
fs.writeFileSync(path.join(out, "android-update.json.sig"), sign("sha256", Buffer.from(manifest), key));

console.log(`[android-update] ${version} (code ${versionCode}) → ${path.relative(ROOT, out)}`);
for (const name of fs.readdirSync(out).sort()) console.log(`  ${name}`);
