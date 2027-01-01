// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Shared attachment storage logic.
 * Eliminates the triplicated atob → Uint8Array → R2.put pattern.
 */
import type { Env } from "../types";
import { attachmentPrefix, type MailboxRecord } from "./mailbox-store";

type AttachmentOwner = Pick<MailboxRecord, "id" | "doName">;

/** R2 key of one attachment. */
export function attachmentKey(
	mailbox: AttachmentOwner,
	attachment: { id: string; email_id: string; filename: string },
): string {
	return `${attachmentPrefix(mailbox)}/${attachment.email_id}/${attachment.id}/${attachment.filename}`;
}

/** Sanitize a filename to prevent path traversal in R2 keys. */
export function safeFilename(filename: string | null | undefined): string {
	return (filename || "untitled").replace(/[\/\\:*?"<>|\x00-\x1f]/g, "_");
}

export interface StoredAttachment {
	id: string;
	email_id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id: string | null;
	disposition: string;
}

/**
 * Store base64-encoded attachments to R2 and return metadata for the DO.
 */
export async function storeAttachments(
	bucket: Env["BUCKET"],
	mailbox: AttachmentOwner,
	emailId: string,
	attachments?: {
		content: string;
		filename: string;
		type: string;
		disposition: string;
		contentId?: string;
	}[],
): Promise<StoredAttachment[]> {
	if (!attachments?.length) return [];

	const results: StoredAttachment[] = [];
	for (const att of attachments) {
		const attachmentId = crypto.randomUUID();
		const filename = safeFilename(att.filename);
		const key = attachmentKey(mailbox, { id: attachmentId, email_id: emailId, filename });
		const binaryStr = atob(att.content);
		const bytes = Uint8Array.from(binaryStr, (c) => c.charCodeAt(0));
		await bucket.put(key, bytes);
		results.push({
			id: attachmentId,
			email_id: emailId,
			filename,
			mimetype: att.type,
			size: bytes.byteLength,
			content_id: att.contentId || null,
			disposition: att.disposition,
		});
	}
	return results;
}
