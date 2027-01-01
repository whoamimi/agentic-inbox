// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import PostalMime from "postal-mime";
import { type NewAttachment, safeFilename } from "./attachments";

/** Set on notices this app sends, so that its own agents do not answer them. */
export const NOTICE_HEADER = "X-Agentic-Inbox-Notice";

/** What the mail server said about a message, as opposed to what it contains. */
export interface Envelope {
	/** RCPT TO: the address this copy was delivered to. */
	to: string;
	/** MAIL FROM. Empty for bounces. */
	from: string;
}

function extractMsgId(s: string): string {
	const m = s.match(/<([^>]+)>/);
	return m ? m[1] : s.trim().split(/\s+/)[0];
}

/** Turn a raw message into what the mailbox stores. */
export async function parseEmail(raw: ArrayBuffer, envelope: Envelope) {
	const parsed = await new PostalMime().parse(raw);
	const addresses = (list?: { address?: string }[]) =>
		(list ?? []).map((t) => t.address?.toLowerCase()).filter(Boolean).join(", ");
	const header = (name: string) =>
		parsed.headers.find((h) => h.key.toLowerCase() === name.toLowerCase())?.value.trim().toLowerCase();

	const id = crypto.randomUUID();
	const inReplyTo = parsed.inReplyTo ? extractMsgId(parsed.inReplyTo) : null;
	const references = parsed.references ? parsed.references.split(/\s+/).filter(Boolean).map(extractMsgId) : [];

	const attachments: NewAttachment[] = (parsed.attachments ?? []).map((att) => {
		const content = typeof att.content === "string" ? new TextEncoder().encode(att.content) : new Uint8Array(att.content);
		return {
			id: crypto.randomUUID(),
			email_id: id,
			filename: safeFilename(att.filename),
			mimetype: att.mimeType,
			size: content.byteLength,
			content_id: att.contentId || null,
			disposition: att.disposition || "attachment",
			content,
		};
	});

	return {
		email: {
			id,
			subject: parsed.subject || "",
			// The From header is what people see and reply to. Fall back to the envelope.
			sender: (parsed.from?.address || envelope.from || "").toLowerCase(),
			// A BCC often arrives with no To header. Show where it was delivered.
			recipient: addresses(parsed.to) || envelope.to,
			cc: addresses(parsed.cc) || null,
			bcc: addresses(parsed.bcc) || null,
			date: new Date().toISOString(), // uses receive time, not the email's Date header
			body: parsed.html || parsed.text || "",
			in_reply_to: inReplyTo,
			email_references: references.length > 0 ? JSON.stringify(references) : null,
			/** Null if the message does not say which conversation it belongs to. */
			thread_id: references[0] || inReplyTo || null,
			message_id: parsed.messageId ? extractMsgId(parsed.messageId) : null,
			raw_headers: JSON.stringify(parsed.headers),
			delivered_to: envelope.to,
		},
		attachments,
		/** Bounces, vacation replies and our own notices. Answering them can loop. */
		isAutoReply:
			!envelope.from ||
			(header("auto-submitted")?.startsWith("auto-replied") ?? false) ||
			header(NOTICE_HEADER) !== undefined,
	};
}
