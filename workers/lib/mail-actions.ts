// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Sending and deleting mail, for callers that have already been authorized.
 * The REST routes, the agents' tools and approvals all end up here.
 */

import type { MailboxDO } from "../durableObject";
import { sendEmail, SendingIdentity } from "../email-sender";
import { Folders } from "../../shared/folders";
import type { Env } from "../types";
import { attachmentKey } from "./attachments";
import { buildReferencesChain, buildThreadingHeaders, generateMessageId, getMailboxStub } from "./email-helpers";
import { domainOf } from "./domains";
import { AppError } from "./errors";
import type { MailboxRecord } from "./mailbox-store";
import type { Principal } from "./principal";
import type { EmailFull } from "./schemas";

type Stub = DurableObjectStub<MailboxDO>;

/** Withdraw requests about an email that no longer exists in that form. */
async function cancelApprovals(env: Env, mailboxId: string, emailId: string): Promise<void> {
	await env.IDENTITY_DB.prepare(
		"UPDATE approvals SET status = 'cancelled' WHERE mailbox_id = ? AND email_id = ? AND status = 'pending'",
	)
		.bind(mailboxId, emailId)
		.run();
}

export async function deleteAttachmentFiles(
	env: Env,
	mailbox: MailboxRecord,
	attachments: { id: string; email_id: string; filename: string }[],
): Promise<void> {
	// R2 accepts at most 1000 keys per call.
	for (let i = 0; i < attachments.length; i += 1000) {
		await env.BUCKET.delete(attachments.slice(i, i + 1000).map((a) => attachmentKey(mailbox, a)));
	}
}

/** Delete an email with its attachments. Returns false if there is no such email. */
export async function deleteEmail(env: Env, mailbox: MailboxRecord, stub: Stub, emailId: string): Promise<boolean> {
	const attachments = await stub.deleteEmail(emailId);
	if (attachments === null) return false;
	await deleteAttachmentFiles(env, mailbox, attachments);
	await cancelApprovals(env, mailbox.id, emailId);
	return true;
}

/**
 * A draft that has never been sent. Checking the folder alone is not enough:
 * mail that came from outside must never be sendable or discardable as a draft.
 */
export function isDraft(email: EmailFull | null): email is EmailFull {
	return email !== null && email.folder_id === Folders.DRAFT && !email.message_id && !email.raw_headers;
}

function splitAddresses(list: string | null | undefined): string[] {
	return (list ?? "").split(/[,;]/).map((a) => a.trim()).filter(Boolean);
}

/**
 * Send a saved draft, then move it to Sent. If sending fails the draft stays.
 *
 * @throws AppError if there is no such draft or it cannot be sent.
 */
export async function sendDraft(
	env: Env,
	principal: Principal,
	mailbox: MailboxRecord,
	draftId: string,
): Promise<{ messageId: string; receiptId: string; recipient: string }> {
	const stub = getMailboxStub(env, mailbox);
	const draft = (await stub.getEmail(draftId)) as EmailFull | null;
	if (!isDraft(draft)) throw new AppError(404, "Draft not found");
	const to = splitAddresses(draft.recipient);
	if (to.length === 0) throw new AppError(400, "The draft has no recipient");
	const cc = splitAddresses(draft.cc);
	const bcc = splitAddresses(draft.bcc);

	const identity = await SendingIdentity.forMailbox(env, principal, mailbox.id);
	const { messageId, outgoingMessageId } = generateMessageId(domainOf(identity.address));

	const original = draft.in_reply_to ? ((await stub.getEmail(draft.in_reply_to)) as EmailFull | null) : null;
	const chain = original && buildReferencesChain(original);

	let receiptId: string;
	try {
		({ receiptId } = await sendEmail(
			env,
			identity,
			{
				to,
				...(cc.length > 0 ? { cc } : {}),
				...(bcc.length > 0 ? { bcc } : {}),
				subject: draft.subject,
				html: draft.body ?? "",
				...(chain ? { headers: buildThreadingHeaders(chain.originalMsgId, chain.references) } : {}),
			},
			messageId,
		));
	} catch (e) {
		if (e instanceof AppError) throw e;
		throw new AppError(502, `Failed to send: ${(e as Error).message}`);
	}

	// The message is out. From here on, nothing may report the send as failed.
	try {
		await stub.createEmail(
			Folders.SENT,
			{
				id: messageId,
				subject: draft.subject,
				sender: identity.address,
				recipient: draft.recipient,
				cc: draft.cc ?? null,
				bcc: draft.bcc ?? null,
				date: new Date().toISOString(),
				body: draft.body ?? "",
				in_reply_to: chain?.originalMsgId ?? null,
				email_references: chain ? JSON.stringify(chain.references) : null,
				thread_id: chain?.threadId ?? messageId,
				message_id: outgoingMessageId,
			},
			[],
		);
		await deleteEmail(env, mailbox, stub, draftId);
	} catch (e) {
		console.error(`Filing sent email ${messageId} failed:`, (e as Error).message);
	}
	return { messageId, receiptId, recipient: to.join(", ") };
}
