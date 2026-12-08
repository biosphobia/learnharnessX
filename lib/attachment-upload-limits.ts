/** One uploaded attachment (hosted mode). The same allowance as a notes
 * import file; the picker checks it before sending and the server enforces
 * it on the bytes actually received. */
export const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
export const ATTACHMENT_TOO_LARGE_MESSAGE = "Too large. Max 25 MB per file.";
