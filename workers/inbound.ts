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
import { getMailboxStub } from "./lib/email-helpers";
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

/** Find who gets mail for an address. `name+detail@` reaches `name@` unless it exists itself. */
async function resolveMailbox(env: Env, address: string): Promise<MailboxRecord | null> {
	const find = async () =>
		(await getMailboxByAddress(env, address)) ??
		(address.includes("+") ? await getMailboxByAddress(env, address.replace(/\+[^@]*@/, "@")) : null);
	let mailbox = await find();
	if (!mailbox) {
		// Mail can arrive after an upgrade before anyone has opened the app.
		await importLegacyMailboxes(env);
		mailbox = await find();
	}
	return mailbox && isUsable(mailbox) ? mailbox : null;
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

	// The mailbox parses the message itself. On the Workers Free plan this Worker
	// gets 10 ms of CPU time, too little for a message with attachments.
	const raw = await new Response(event.raw).arrayBuffer();
	const received = await getMailboxStub(env, mailbox).receiveEmail(raw, { to: deliveredTo, from: event.from });

	if (!mailbox.policy.autoDraft || received.isAutoReply || !received.sender) return;
	try {
		const agent = await getAgentByName(env.EMAIL_AGENT, mailbox.doName);
		await agent.enqueueNewEmail({
			emailId: received.emailId,
			sender: received.sender,
			subject: received.subject,
			threadId: received.threadId,
		});
	} catch (e) {
		// The mail is safely stored. Failing here would only make it arrive twice.
		console.error("Auto-draft trigger failed:", (e as Error).message);
	}
}
