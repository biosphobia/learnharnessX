/**
 * A refused send keeps the server's response body as its error message so the
 * model/key refusal flow can parse it. An ordinary input refusal is the plain
 * envelope `{"error": "<guidance for the learner>"}` and nothing else; that
 * guidance is what the learner should read, not its JSON. Returns undefined
 * for every other message, which is then shown as it is.
 */
export function plainSendRefusal(message: string): string | undefined {
	if (!message.startsWith("{")) return undefined;
	try {
		const body = JSON.parse(message) as unknown;
		if (body === null || typeof body !== "object" || Array.isArray(body)) return undefined;
		const keys = Object.keys(body);
		const error = (body as { error?: unknown }).error;
		return keys.length === 1 && typeof error === "string" && error.trim() ? error : undefined;
	} catch { return undefined; }
}
