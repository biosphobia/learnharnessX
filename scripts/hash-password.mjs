// Print the value for LH_HOSTED_PASSWORD_HASH (hosted mode, docs/hosting.md).
//
//   node scripts/hash-password.mjs
//
// The password is typed at a hidden prompt (twice), or piped on stdin, so it
// never appears in the shell history, the process list or a file. Only the
// hash is printed (to stdout; prompts go to stderr):
//
//   scrypt$<N>$<r>$<p>$<saltBase64>$<hashBase64>
//
// Self-contained on purpose: it needs Node and nothing else from the
// repository. The format and defaults match src/server/hosted-access.ts.
import { randomBytes, scryptSync } from "node:crypto";

const N = 32768, r = 8, p = 1, SALT_BYTES = 16, KEY_BYTES = 32;
const MAX_LENGTH = 1024;

/** One line from the terminal without echoing it. */
function promptHidden(label) {
	return new Promise((resolve, reject) => {
		const input = process.stdin;
		process.stderr.write(label);
		input.setRawMode(true);
		input.resume();
		input.setEncoding("utf8");
		let typed = "";
		const finish = (action) => {
			input.setRawMode(false);
			input.pause();
			input.off("data", onData);
			process.stderr.write("\n");
			action();
		};
		const onData = (chunk) => {
			for (const character of chunk) {
				if (character === "\r" || character === "\n") return finish(() => resolve(typed));
				if (character === "\u0003" || character === "\u0004") return finish(() => reject(new Error("Cancelled.")));
				if (character === "\u007f" || character === "\b") typed = Array.from(typed).slice(0, -1).join("");
				else if (character >= " ") typed += character;
			}
		};
		input.on("data", onData);
	});
}

async function readPiped() {
	const chunks = [];
	for await (const chunk of process.stdin) chunks.push(chunk);
	// One trailing line ending belongs to the shell, not the password.
	return Buffer.concat(chunks).toString("utf8").replace(/\r?\n$/, "");
}

async function readPassword() {
	if (!process.stdin.isTTY) return readPiped();
	const first = await promptHidden("Password: ");
	const second = await promptHidden("Repeat password: ");
	if (first !== second) throw new Error("The two entries differ. Nothing was printed.");
	return first;
}

try {
	const password = await readPassword();
	if (!password) throw new Error("The password is empty.");
	if (password.length > MAX_LENGTH) throw new Error(`The password is longer than ${MAX_LENGTH} characters.`);
	if (password.length < 12) process.stderr.write("Note: this password is short. It is the only thing protecting a server on the Internet.\n");
	const salt = randomBytes(SALT_BYTES);
	const key = scryptSync(password.normalize("NFKC"), salt, KEY_BYTES, { N, r, p, maxmem: 256 * N * r + 1024 * 1024 });
	process.stdout.write(`scrypt$${N}$${r}$${p}$${salt.toString("base64")}$${key.toString("base64")}\n`);
} catch (error) {
	process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
	process.exitCode = 1;
}
