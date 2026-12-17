"use strict";
const https = require("node:https");
const tls = require("node:tls");

// The OAuth callback can run after the Next request that started it has ended.
// Use a fresh, verified HTTPS socket independent of that request's fetch context.
// No automatic redirects or retries of single-use authorization codes.
function androidAuth(url, options = {}, connect = https.request) {
	return new Promise((resolve, reject) => {
		const target = new URL(url);
		if (!["https://auth.openai.com", "https://api.openai.com"].includes(target.origin)
			|| target.username || target.password) throw new Error("Invalid account endpoint.");
		const body = options.body?.toString();
		const headers = { ...options.headers, "accept-encoding": "identity", "user-agent": "CoachStudy/0.9.1 Android" };
		if (body !== undefined) headers["content-length"] = Buffer.byteLength(body);
		const req = connect(target, {
			method: options.method ?? "GET", signal: options.signal, headers,
			agent: false, ca: tls.rootCertificates, rejectUnauthorized: true,
			autoSelectFamily: true, autoSelectFamilyAttemptTimeout: 400,
		}, (res) => {
			const chunks = [];
			let size = 0;
			res.on("error", reject);
			res.on("data", chunk => {
				size += chunk.length;
				if (size > 4 * 1024 * 1024) {
					res.destroy(Object.assign(new Error("Account response too large"),{code:"invalidResponse"}));
					return;
				}
				chunks.push(chunk);
			});
			res.on("end", () => {
				const status = res.statusCode;
				if (status >= 300 && status < 400) return reject(Object.assign(new Error("Unexpected redirect"), {code:"redirect"}));
				resolve({ ok: status >= 200 && status < 300, status, json: async () => JSON.parse(Buffer.concat(chunks).toString("utf8")) });
			});
		});
		req.on("error", reject);
		req.end(body);
	});
}
module.exports = { androidAuth };
