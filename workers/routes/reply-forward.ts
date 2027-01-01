// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { Context } from "hono";
import type { z } from "zod";
import { prepareDelivery, SendingIdentity } from "../email-sender";
import { decodeAttachments } from "../lib/attachments";
import { domainOf } from "../lib/domains";
import { recordEvent } from "../lib/events";
import type { EmailFull } from "../lib/schemas";
import {
	generateMessageId,
	buildReferencesChain,
	buildThreadingHeaders,
	resolveOriginalEmail,
} from "../lib/email-helpers";
import { SendEmailRequestSchema } from "../lib/schemas";
import { Folders } from "../../shared/folders";
import type { MailboxContext } from "../lib/mailbox";

type AppContext = Context<MailboxContext>;
type SendRequest = z.infer<typeof SendEmailRequestSchema>;

interface Threading {
	/** Omit to start a new thread. */
	threadId?: string;
	inReplyTo?: string;
	references: string[];
}

const join = (value: string | string[]) => (Array.isArray(value) ? value.join(", ") : value);

/**
 * File a message in Sent and deliver it in the background.
 *
 * The sending identity and quota are checked, and the receipt written, before
 * responding. The outcome of the delivery itself ends up on the receipt.
 */
async function send(c: AppContext, body: SendRequest, threading: Threading) {
	const { to, cc, bcc, from, subject, html, text, attachments } = body;
	const { mailbox, mailboxStub: stub } = c.var;

	const identity = await SendingIdentity.forMailbox(c.env, c.var.principal, mailbox.id, from);
	const { messageId, outgoingMessageId } = generateMessageId(domainOf(identity.address));
	const { threadId = messageId, inReplyTo, references } = threading;

	const delivery = await prepareDelivery(
		c.env,
		identity,
		{
			to,
			cc,
			bcc,
			subject,
			html,
			text,
			attachments,
			...(inReplyTo ? { headers: buildThreadingHeaders(inReplyTo, references) } : {}),
		},
		messageId,
	);

	try {
		const attachmentData = decodeAttachments(messageId, attachments);
		const date = new Date().toISOString();
		await stub.createEmail(
			Folders.SENT,
			{
				id: messageId,
				subject,
				sender: identity.address,
				recipient: join(to).toLowerCase(),
				cc: cc ? join(cc).toLowerCase() : null,
				bcc: bcc ? join(bcc).toLowerCase() : null,
				date,
				body: html || text || "",
				in_reply_to: inReplyTo ?? null,
				email_references: references.length > 0 ? JSON.stringify(references) : null,
				thread_id: threadId,
				message_id: outgoingMessageId,
				raw_headers: JSON.stringify([
					{ key: "from", value: identity.name ? `${identity.name} <${identity.address}>` : identity.address },
					{ key: "to", value: join(to) },
					...(cc ? [{ key: "cc", value: join(cc) }] : []),
					...(bcc ? [{ key: "bcc", value: join(bcc) }] : []),
					{ key: "subject", value: subject },
					{ key: "date", value: date },
					{ key: "message-id", value: `<${outgoingMessageId}>` },
					...(inReplyTo ? [{ key: "in-reply-to", value: `<${inReplyTo}>` }] : []),
					...(references.length > 0 ? [{ key: "references", value: references.map((r) => `<${r}>`).join(" ") }] : []),
				]),
			},
			attachmentData,
		);
	} catch (e) {
		await delivery.abandon("The message could not be saved, so it was not sent");
		throw e;
	}

	c.executionCtx.waitUntil(
		delivery
			.send()
			.catch((e) =>
				recordEvent(c.env, mailbox, {
					kind: "failed",
					emailId: messageId,
					subject,
					detail: `Your email to ${join(to)} was not sent. ${(e as Error).message}`,
				}),
			),
	);
	return c.json({ id: messageId, receiptId: delivery.receiptId, status: "sent" }, 202);
}

async function getOriginal(c: AppContext): Promise<EmailFull | null> {
	return (await c.var.mailboxStub.getEmail(c.req.param("id") ?? "")) as EmailFull | null;
}

export async function handleSendEmail(c: AppContext) {
	const body = SendEmailRequestSchema.parse(await c.req.json());
	return send(c, body, {
		threadId: body.thread_id || body.in_reply_to,
		inReplyTo: body.in_reply_to,
		references: body.references ?? [],
	});
}

export async function handleReplyEmail(c: AppContext) {
	const body = SendEmailRequestSchema.parse(await c.req.json());
	const rawOriginal = await getOriginal(c);
	if (!rawOriginal) return c.json({ error: "Original email not found" }, 404);

	const original = await resolveOriginalEmail(c.var.mailboxStub, rawOriginal);
	const { originalMsgId, references, threadId } = buildReferencesChain(original);
	const response = await send(c, body, { threadId, inReplyTo: originalMsgId, references });
	await c.var.mailboxStub.markThreadRead(threadId);
	return response;
}

export async function handleForwardEmail(c: AppContext) {
	const body = SendEmailRequestSchema.parse(await c.req.json());
	if (!(await getOriginal(c))) return c.json({ error: "Original email not found" }, 404);
	return send(c, body, { references: [] });
}
