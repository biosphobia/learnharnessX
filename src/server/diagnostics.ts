/**
 * The text behind Settings → General → "Copy diagnostics": the app's
 * version and host, the recorded empty replies (src/agent/empty-replies.ts)
 * and, where the shell keeps one, the end of the server log. Nothing here
 * is sent anywhere; the owner copies it and decides where it goes.
 */

import * as fs from "node:fs";
import path from "node:path";
import { AUTH_FILE } from "../../config.ts";
import { readEmptyReplies } from "../agent/empty-replies.ts";
import { hostedMode } from "./hosted-access.ts";
import packageJson from "../../package.json";

const LOG_TAIL_CHARS = 40_000;

function host(env: NodeJS.ProcessEnv): string {
	if (env.LH_ANDROID_HOST === "1") return "android";
	if (env.LH_DESKTOP_SERVER === "1") return "desktop";
	return hostedMode(env) ? "hosted" : "browser";
}

/** Android's shell writes the server's output to <files>/logs/server.log, beside the auth file
 *  (android ServerRuntime.kt). The other hosts keep no log file the server can read. */
function serverLogTail(env: NodeJS.ProcessEnv): string {
	if (env.LH_ANDROID_HOST !== "1") return "";
	try {
		const text = fs.readFileSync(path.join(/* turbopackIgnore: true */ path.dirname(AUTH_FILE), "logs", "server.log"), "utf-8");
		return text.slice(-LOG_TAIL_CHARS);
	} catch { return ""; }
}

export function diagnosticsText(env: NodeJS.ProcessEnv = process.env): string {
	const empty = readEmptyReplies().trim();
	const log = serverLogTail(env).trim();
	return [
		`LearnHarness ${packageJson.version} · ${host(env)} · node ${process.version} · ${process.platform}/${process.arch} · ${new Date().toISOString()}`,
		"",
		"== Empty replies (newest last) ==",
		empty || "(none recorded)",
		"",
		"== Server log ==",
		log || "(not available on this host)",
		"",
	].join("\n");
}

export function diagnosticsResponse(): Response {
	return new Response(diagnosticsText(), { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
