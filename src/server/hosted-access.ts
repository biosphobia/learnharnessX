import { scrypt, timingSafeEqual } from "node:crypto";

/** Hosted mode: a single-owner server reached over the network. */
export function hostedMode(env: NodeJS.ProcessEnv = process.env): boolean {
	return Boolean(env.LH_HOSTED_PASSWORD_HASH);
}

/** Hash format: `scrypt$<N>$<r>$<p>$<saltBase64>$<hashBase64>`. */
export function verifyOwnerPassword(password: string, env: NodeJS.ProcessEnv = process.env): Promise<boolean> {
	const parts = (env.LH_HOSTED_PASSWORD_HASH ?? "").split("$");
	if (parts.length !== 6 || parts[0] !== "scrypt") return Promise.resolve(false);
	const [N, r, p] = parts.slice(1, 4).map(Number);
	const salt = Buffer.from(parts[4]!, "base64");
	const expected = Buffer.from(parts[5]!, "base64");
	if (![N, r, p].every((n) => Number.isSafeInteger(n) && n! > 0) || salt.length === 0 || expected.length === 0) return Promise.resolve(false);
	return new Promise((resolve) => {
		scrypt(password, salt, expected.length, { N, r, p, maxmem: 256 * 1024 * 1024 }, (error, derived) => {
			resolve(!error && derived.length === expected.length && timingSafeEqual(derived, expected));
		});
	});
}
