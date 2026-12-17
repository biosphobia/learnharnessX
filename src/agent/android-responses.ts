import https from "node:https";
import type { IncomingMessage } from "node:http";
import { Readable } from "node:stream";
import { rootCertificates } from "node:tls";

const endpoint = "https://api.openai.com/v1/responses";

/** The SDK sends a JSON string. Match Android account discovery's verified
 * HTTPS transport, but expose the live response to the SDK's SSE parser. */
export const androidResponses: typeof fetch = async (input, init) => {
	const url = input instanceof URL ? input.href : input;
	if (url !== endpoint || init?.method !== "POST" || typeof init.body !== "string") {
		throw new TypeError("Invalid Android ChatGPT request.");
	}
	const { body, signal } = init;
	signal?.throwIfAborted();
	const headers = new Headers(init.headers);
	headers.delete("host");
	headers.delete("transfer-encoding");
	headers.set("content-length", String(Buffer.byteLength(body)));
	headers.set("accept-encoding", "identity");

	const options = {
		method: "POST", headers: Object.fromEntries(headers), signal: signal ?? undefined,
		agent: false as const, ca: [...rootCertificates], rejectUnauthorized: true,
		autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 400,
		timeout: 300_000, // socket inactivity, not the total time spent reasoning
	};
	return new Promise<Response>((resolve, reject) => {
		let incoming: IncomingMessage | undefined;
		const req = https.request(endpoint, options, (res) => {
			try {
				const status = res.statusCode ?? 0;
				if (status >= 300 && status < 400) throw new Error("Unexpected ChatGPT redirect.");
				const responseHeaders = new Headers();
				for (const [name, value] of Object.entries(res.headers)) {
					if (Array.isArray(value)) for (const item of value) responseHeaders.append(name, item);
					else if (value !== undefined) responseHeaders.set(name, value);
				}
				const empty = status === 204 || status === 205;
				if (empty) res.resume();
				else incoming = res;
				const stream = empty ? null : Readable.toWeb(res) as ReadableStream<Uint8Array>;
				resolve(new Response(stream, { status, headers: responseHeaders }));
			} catch (error) {
				res.destroy();
				reject(error);
			}
		});
		req.on("timeout", () => {
			// Destroying only the request after headers masks the timeout as a reset.
			(incoming ?? req).destroy(Object.assign(new Error("ChatGPT request timed out."), { code: "ETIMEDOUT" }));
		});
		req.on("error", reject);
		req.end(body);
	});
};
