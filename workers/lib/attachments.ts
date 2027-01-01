// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Attachments live in their mailbox's own Durable Object, in the same
 * transaction as the email they belong to, so neither can exist without the
 * other. Mailboxes from earlier versions also have files in R2.
 */
import type { MailboxDO } from "../durableObject";
import type { Env } from "../types";
import { isLegacy, type MailboxRecord } from "./mailbox-store";

export interface AttachmentRef {
	id: string;
	email_id: string;
	filename: string;
}

export interface StoredAttachment extends AttachmentRef {
	mimetype: string;
	size: number;
	content_id: string | null;
	disposition: string | null;
}

export interface NewAttachment extends StoredAttachment {
	content: Uint8Array;
}

/** Sanitize a filename so it is safe in headers, R2 keys and on disk. */
export function safeFilename(filename: string | null | undefined): string {
	return (filename || "untitled").replace(/[\/\\:*?"<>|\x00-\x1f]/g, "_");
}

/** Decode the base64 attachments of an outgoing message. */
export function decodeAttachments(
	emailId: string,
	attachments: { content: string; filename: string; type: string; disposition: string; contentId?: string }[] = [],
): NewAttachment[] {
	return attachments.map((att) => {
		const content = Uint8Array.from(atob(att.content), (c) => c.charCodeAt(0));
		return {
			id: crypto.randomUUID(),
			email_id: emailId,
			filename: safeFilename(att.filename),
			mimetype: att.type,
			size: content.byteLength,
			content_id: att.contentId || null,
			disposition: att.disposition,
			content,
		};
	});
}

/** Where earlier versions kept a file in R2. */
export function legacyAttachmentKey(attachment: AttachmentRef): string {
	return `attachments/${attachment.email_id}/${attachment.id}/${attachment.filename}`;
}

export async function readAttachment(
	env: Env,
	mailbox: MailboxRecord,
	stub: DurableObjectStub<MailboxDO>,
	attachment: AttachmentRef,
): Promise<Uint8Array<ArrayBuffer> | null> {
	const content = await stub.getAttachmentContent(attachment.id);
	if (content) return content;
	if (!isLegacy(mailbox)) return null;
	const file = await env.BUCKET?.get(legacyAttachmentKey(attachment));
	return file ? new Uint8Array(await file.arrayBuffer()) : null;
}

/** Delete the R2 files of emails that are gone. Newer files went with the email. */
export async function deleteLegacyFiles(env: Env, mailbox: MailboxRecord, attachments: AttachmentRef[]): Promise<void> {
	if (!env.BUCKET || !isLegacy(mailbox)) return;
	// R2 accepts at most 1000 keys per call.
	for (let i = 0; i < attachments.length; i += 1000) {
		await env.BUCKET.delete(attachments.slice(i, i + 1000).map(legacyAttachmentKey));
	}
}
