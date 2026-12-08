"use client";

import { quoteFilePath } from "@/src/core";
import { ATTACHMENT_TOO_LARGE_MESSAGE, MAX_ATTACHMENT_BYTES } from "@/lib/attachment-upload-limits";

export const UPLOADING_NOTICE = "Uploading…";
export const UPLOAD_FAILED_NOTICE = "Could not upload. Try again.";

export interface UploadedAttachments {
	/** Absolute paths of the stored copies on the server, in pick order. */
	paths: string[];
	/** Why a file was left out, at most one message per distinct reason. */
	problems: string[];
}

/** Hosted mode: a browser File has no path the server could read, so each
 * picked or dropped file is uploaded and the stored copy's path chips like a
 * desktop path (POST /api/attachments). One at a time; a file that fails is
 * reported and the rest still attach. */
export async function uploadAttachments(files: Iterable<File>): Promise<UploadedAttachments> {
	const paths: string[] = [];
	const problems = new Set<string>();
	for (const file of files) {
		if (file.size > MAX_ATTACHMENT_BYTES) { problems.add(`${file.name}: ${ATTACHMENT_TOO_LARGE_MESSAGE}`); continue; }
		try {
			const response = await fetch(`/api/attachments?name=${encodeURIComponent(file.name)}`, {
				method: "POST",
				headers: { "Content-Type": "application/octet-stream" },
				body: file,
			});
			const body = (await response.json().catch(() => null)) as { path?: unknown; error?: unknown } | null;
			if (!response.ok || typeof body?.path !== "string") {
				problems.add(typeof body?.error === "string" ? `${file.name}: ${body.error}` : UPLOAD_FAILED_NOTICE);
				continue;
			}
			quoteFilePath(body.path); // Same rooted-path validity rule as typed chips.
			paths.push(body.path);
		} catch { problems.add(UPLOAD_FAILED_NOTICE); }
	}
	return { paths, problems: [...problems] };
}
