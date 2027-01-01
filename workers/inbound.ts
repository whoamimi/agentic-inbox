// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Receiving email from Cloudflare Email Routing.
 *
 * The destination comes from the SMTP envelope (`event.to`), the address this
 * copy is being delivered to. The To and Cc headers are only text the sender
 * wrote: they do not list BCC recipients, they can name other people's
 * addresses, and they need not mention the real recipient at all.
 */

import { getAgentByName } from "agents";
import PostalMime from "postal-mime";
import { Folders } from "../shared/folders";
import { attachmentKey, safeFilename, type StoredAttachment } from "./lib/attachments";
import { getMailboxStub } from "./lib/email-helpers";
import { deleteAttachmentFiles } from "./lib/mail-actions";
import {
	getMailboxByAddress,
	importLegacyMailboxes,
	isUsable,
	type MailboxRecord,
	normalizeAddress,
} from "./lib/mailbox-store";
import type { Env } from "./types";

/** The parts of ForwardableEmailMessage used here. */
export interface InboundEmail {
	/** Envelope recipient (RCPT TO). */
	to: string;
	/** Envelope sender (MAIL FROM). Empty for bounces. */
	from: string;
	raw: ReadableStream;
	rawSize: number;
	setReject(reason: string): void;
}

const MAX_EMAIL_SIZE = 25 * 1024 * 1024;

async function streamToArrayBuffer(stream: ReadableStream, streamSize: number) {
	if (streamSize <= 0) throw new Error(`Invalid stream size: ${streamSize}`);
	const result = new Uint8Array(streamSize);
	let bytesRead = 0;
	const reader = stream.getReader();
	while (true) {
		const { done, value } = await reader.read();
		if (done) break;
		if (bytesRead + value.length > streamSize) { reader.cancel(); throw new Error(`Stream exceeds declared size`); }
		result.set(value, bytesRead);
		bytesRead += value.length;
	}
	return result;
}

async function resolveMailbox(env: Env, address: string): Promise<MailboxRecord | null> {
	let mailbox = await getMailboxByAddress(env, address);
	if (!mailbox) {
		// Mail can arrive after an upgrade before anyone has opened the app.
		await importLegacyMailboxes(env);
		mailbox = await getMailboxByAddress(env, address);
	}
	return mailbox && isUsable(mailbox) ? mailbox : null;
}

function extractMsgId(s: string): string {
	const m = s.match(/<([^>]+)>/);
	return m ? m[1] : s.trim().split(/\s+/)[0];
}

/**
 * Deliver one message. Rejects mail for addresses that reach no mailbox, so
 * the sender is told. Throws on internal failures, which makes Email Routing
 * report a failed delivery instead of losing the message silently.
 */
export async function receiveEmail(event: InboundEmail, env: Env, _ctx: ExecutionContext): Promise<void> {
	const deliveredTo = normalizeAddress(event.to);
	const mailbox = await resolveMailbox(env, deliveredTo);
	if (!mailbox) {
		event.setReject("550 5.1.1 No such mailbox");
		return;
	}
	if (event.rawSize > MAX_EMAIL_SIZE) {
		event.setReject("552 5.3.4 Message too large");
		return;
	}

	const parsed = await new PostalMime().parse(await streamToArrayBuffer(event.raw, event.rawSize));
	const addresses = (list?: { address?: string }[]) =>
		(list ?? []).map((t) => t.address?.toLowerCase()).filter(Boolean).join(", ");
	// The From header is what people see and reply to. Fall back to the envelope.
	const sender = (parsed.from?.address || event.from || "").toLowerCase();
	const subject = parsed.subject || "";

	const stub = getMailboxStub(env, mailbox);
	const messageId = crypto.randomUUID();

	const inReplyTo = parsed.inReplyTo ? extractMsgId(parsed.inReplyTo) : null;
	const references = parsed.references ? parsed.references.split(/\s+/).filter(Boolean).map(extractMsgId) : [];
	let threadId = references[0] || inReplyTo || messageId;
	if (!inReplyTo && references.length === 0) {
		const subjectThread = await stub.findThreadBySubject(subject, sender || undefined);
		if (subjectThread) threadId = subjectThread;
	}

	const stored: StoredAttachment[] = [];
	try {
		for (const att of parsed.attachments ?? []) {
			const attachment = { id: crypto.randomUUID(), email_id: messageId, filename: safeFilename(att.filename) };
			await env.BUCKET.put(attachmentKey(mailbox, attachment), att.content);
			stored.push({
				...attachment,
				mimetype: att.mimeType,
				size: typeof att.content === "string" ? att.content.length : att.content.byteLength,
				content_id: att.contentId || null,
				disposition: att.disposition || "attachment",
			});
		}

		await stub.createEmail(
			Folders.INBOX,
			{
				id: messageId,
				subject,
				sender,
				// A BCC often arrives with no To header. Show where it was delivered.
				recipient: addresses(parsed.to) || deliveredTo,
				cc: addresses(parsed.cc) || null,
				bcc: addresses(parsed.bcc) || null,
				date: new Date().toISOString(), // uses receive time, not the email's Date header
				body: parsed.html || parsed.text || "",
				in_reply_to: inReplyTo,
				email_references: references.length > 0 ? JSON.stringify(references) : null,
				thread_id: threadId,
				message_id: parsed.messageId ? extractMsgId(parsed.messageId) : null,
				raw_headers: JSON.stringify(parsed.headers),
				delivered_to: deliveredTo,
			},
			stored,
		);
	} catch (e) {
		// Without the email row nothing would ever refer to these files again.
		await deleteAttachmentFiles(env, mailbox, stored).catch(() => {});
		throw e;
	}

	// An empty envelope sender marks a bounce, which nobody should answer.
	if (!mailbox.policy.autoDraft || !sender || !event.from) return;
	try {
		const agent = await getAgentByName(env.EMAIL_AGENT, mailbox.doName);
		await agent.enqueueNewEmail({ emailId: messageId, sender, subject, threadId });
	} catch (e) {
		// The mail is safely stored. Failing here would only make it arrive twice.
		console.error("Auto-draft trigger failed:", (e as Error).message);
	}
}
