// The study caller sends a fresh instructions + user packet, just like iPad.
// No tool history, prompt-cache session or encrypted reasoning is replayed.
export function studyPayload(payload: Record<string, unknown>): Record<string, unknown> {
	const input = payload.input;
	if (!Array.isArray(input) || input.length !== 2 || input[0]?.role !== "developer"
		|| typeof input[0].content !== "string" || input[1]?.role !== "user" || payload.tools || payload.instructions) return payload;
	const effort = (payload.reasoning as { effort?: string } | undefined)?.effort;
	return {
		model: payload.model, store: false, stream: true, instructions: input[0].content, input: [input[1]],
		...(effort && { reasoning: { effort } }),
	};
}

// Only fixed suggestions and the wire status can reach the UI. Provider error
// text may contain the rejected data URL, the prompt or account identifiers.
export function androidCoachError(message: string, dispatched: boolean, status?: number): string {
	const http = status && status >= 300 && status < 600 ? " (HTTP " + status + ")" : "";
	const hint = (what: string, action: string) => what + http + ". " + action;
	if (status === 401 || /invalid_grant|invalid_user|token_expired|session expired/i.test(message))
		return hint("ChatGPT sign-in expired", "Reconnect in Plan.");
	if (/usage_limit_exceeded|insufficient_quota|quota exceeded/i.test(message))
		return hint("ChatGPT usage limit reached", "Check your plan or workspace usage before retrying.");
	if (status === 429 || /rate_limit|too many requests/i.test(message))
		return hint("ChatGPT is limiting requests", "Wait before retrying. If this continues, check plan usage.");
	if (status === 403 || /insufficient_scope|permission_denied|authorization_context/i.test(message))
		return hint("ChatGPT denied access", "Check plan permissions and the model in Plan.");
	if (status === 413 || /request_too_large|image_too_large|payload too large|request too large/i.test(message))
		return hint("The upload is too large", "Keep the originals and try cropped pages.");
	if (status === 408 || status === 504 || /timeout|timed out|ETIMEDOUT/i.test(message))
		return hint("ChatGPT timed out", "Check the connection and retry when ready.");
	if ((status && status >= 500) || /server_error|server_overloaded/i.test(message))
		return hint("ChatGPT service error", "Wait a moment and retry.");
	if (/invalid[_ ]image|invalid_base64|image_parse|image_too_small|image.*(decode|corrupt)|unsupported_image/i.test(message))
		return hint("ChatGPT could not read an image", "Check the page previews and reattach any damaged photo.");
	if (/image.*not supported|does not support.*image|vision.*unsupported/i.test(message))
		return hint("This model rejected images", "Choose a model that accepts photos in Plan.");
	if (status === 404 || /model_not_found|model_not_available|unsupported_model|unknown model|catalog|selected model/i.test(message))
		return hint("The selected model is unavailable", "Check the model list in Plan.");
	if (/context_length_exceeded|context window|too many tokens/i.test(message))
		return hint("This lesson exceeds the model’s context", "Reduce the attached reference material.");
	if (/unsupported_parameter|unsupported_value|reasoning[._ ]effort|unknown_parameter/i.test(message))
		return hint("The model rejected a request setting", "Test Coach in Plan or choose another available model.");
	if (http) return hint("ChatGPT rejected the request", "Use Test Coach in Plan to check text alone.");
	if (/ENOTFOUND|EAI_AGAIN|dns lookup/i.test(message))
		return "The phone could not find the ChatGPT server (DNS). Try another network.";
	if (/CERT_|certificate|UNABLE_TO_VERIFY|ERR_TLS|ERR_SSL/i.test(message))
		return "The secure ChatGPT connection failed (TLS). Check automatic date and time or try another network.";
	if (/redirect/i.test(message)) return "ChatGPT redirected the request. Check for a Wi-Fi sign-in page.";
	if (/abort|cancel/i.test(message)) return "The request stopped or the connection closed. Retry when ready.";
	if (/background/i.test(message)) return "ChatGPT background use is off. Check account settings.";
	if (!dispatched) return "Coach could not start the request. Check the account and model in Plan.";
	if (status || /incomplete|interrupted|terminal|stop reason/i.test(message))
		return "The Coach reply ended before completion. Retry when ready.";
	return "No response from ChatGPT. Try another network, then use Test Coach in Plan.";
}
