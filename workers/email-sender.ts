// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Email sending via Cloudflare Email Service binding.
 *
 * Uses the `send_email` Worker binding (`env.EMAIL.send()`) to send emails.
 *
 * Nothing is sent without a SendingIdentity, and the only ways to get one are
 * the two functions below that check the sender. Every message gets a row in
 * `delivery_receipts` before it is handed over, so a send is never unrecorded.
 *
 * See: https://developers.cloudflare.com/email-service/api/send-emails/workers-api/
 */

import { authorizeMailbox } from "./lib/authz";
import { newId } from "./lib/crypto";
import { domainOf, usableDomains } from "./lib/domains";
import { AppError, AuthorizationError } from "./lib/errors";
import { listAliases, type MailboxRecord, normalizeAddress } from "./lib/mailbox-store";
import { PLATFORM_TENANT_ID, type Principal, principalLabel } from "./lib/principal";
import type { Env } from "./types";

export interface SendEmailParams {
	to: string | string[];
	subject: string;
	html?: string;
	text?: string;
	cc?: string | string[];
	bcc?: string | string[];
	replyTo?: string | { email: string; name: string };
	attachments?: {
		content: string; // base64 encoded
		filename: string;
		type: string;
		disposition: "attachment" | "inline";
		contentId?: string;
	}[];
	headers?: Record<string, string>;
}

// ── Sending identities ─────────────────────────────────────────────

/** Proof that a From address was checked. Cannot be built outside this file. */
export class SendingIdentity {
	// A private member makes the type nominal: no object literal satisfies it.
	#checked = true;
	private constructor(
		readonly address: string,
		readonly name: string | undefined,
		readonly principal: string,
		readonly tenantId: string | null,
		readonly mailboxId: string | null,
	) {}

	static isValid(value: unknown): value is SendingIdentity {
		return typeof value === "object" && value !== null && #checked in value;
	}

	/**
	 * Check that `principal` may send from `from` as this mailbox.
	 *
	 * Requires the send permission, an address the mailbox holds now, and a
	 * domain its tenant may still use.
	 *
	 * @throws AuthorizationError if any of those fails.
	 */
	static async forMailbox(
		env: Env,
		principal: Principal,
		mailboxRef: string,
		from?: string | { email: string; name: string },
	): Promise<SendingIdentity> {
		const mailbox = await authorizeMailbox(env, principal, mailboxRef, "send");
		const address = normalizeAddress(typeof from === "object" ? from.email : (from ?? mailbox.email));
		const aliases = await listAliases(env, mailbox.id);
		if (!aliases.some((a) => a.address === address)) {
			throw new AuthorizationError(403, "From address must be one of this mailbox's addresses");
		}
		if (!(await usableDomains(env, mailbox.tenantId)).includes(domainOf(address))) {
			throw new AuthorizationError(403, `Sending from ${domainOf(address)} is not authorized`);
		}
		const name = typeof from === "object" ? from.name : undefined;
		return new SendingIdentity(address, name, principalLabel(principal), mailbox.tenantId, mailbox.id);
	}

	/**
	 * The mailbox's own address, for notices to the people behind it. Only
	 * events.ts uses this, and it chooses the recipients itself. Such notices do
	 * not count towards what the mailbox may send.
	 */
	static async forNotices(env: Env, mailbox: MailboxRecord): Promise<SendingIdentity> {
		if (!(await usableDomains(env, mailbox.tenantId)).includes(domainOf(mailbox.email))) {
			throw new AuthorizationError(403, `Sending from ${domainOf(mailbox.email)} is not authorized`);
		}
		return new SendingIdentity(mailbox.email, "Agentic Inbox", "system", mailbox.tenantId, null);
	}

	/** The operator's own address, for sign-up and password emails. */
	static system(env: Env): SendingIdentity {
		if (!env.AUTH_EMAIL_FROM) throw new AppError(503, "Email sign-up is not configured");
		return new SendingIdentity(normalizeAddress(env.AUTH_EMAIL_FROM), "Agentic Inbox", "system", null, null);
	}
}

// ── Quotas ─────────────────────────────────────────────────────────

const HOUR = 60 * 60 * 1000;
const MAILBOX_HOURLY = 20;
const MAILBOX_DAILY = 100;
const TENANT_DAILY = 200;

/**
 * Quotas are counted from receipts. They survive deleting mail or a whole
 * mailbox, so neither can be used to reset the count.
 */
async function assertQuota(env: Env, identity: SendingIdentity): Promise<void> {
	if (!identity.mailboxId) return;
	const now = Date.now();
	const mailbox = await env.IDENTITY_DB.prepare(
		`SELECT COUNT(*) AS day, COALESCE(SUM(created_at > ?), 0) AS hour
		 FROM delivery_receipts WHERE mailbox_id = ? AND created_at > ?`,
	)
		.bind(now - HOUR, identity.mailboxId, now - 24 * HOUR)
		.first<{ day: number; hour: number }>();
	if ((mailbox?.hour ?? 0) >= MAILBOX_HOURLY) {
		throw new AppError(429, `Rate limit exceeded: max ${MAILBOX_HOURLY} emails per hour per mailbox`);
	}
	if ((mailbox?.day ?? 0) >= MAILBOX_DAILY) {
		throw new AppError(429, `Rate limit exceeded: max ${MAILBOX_DAILY} emails per day per mailbox`);
	}
	if (identity.tenantId === PLATFORM_TENANT_ID) return;
	const tenant = await env.IDENTITY_DB.prepare(
		"SELECT COUNT(*) AS day FROM delivery_receipts WHERE tenant_id = ? AND created_at > ?",
	)
		.bind(identity.tenantId, now - 24 * HOUR)
		.first<{ day: number }>();
	if ((tenant?.day ?? 0) >= TENANT_DAILY) {
		throw new AppError(429, `Rate limit exceeded: max ${TENANT_DAILY} emails per day per organization`);
	}
}

// ── Sending ────────────────────────────────────────────────────────

function toList(value: string | string[] | undefined): string[] {
	return value === undefined ? [] : Array.isArray(value) ? value : [value];
}

/** Provider errors that need more than the provider's own words. */
const EXPLANATIONS: Record<string, string> = {
	E_RECIPIENT_PLAN_RESTRICTED:
		"On Cloudflare's free plan, email can only be sent to verified destination addresses of the account. Add and verify this address under Email Routing, or send this message from another mail app.",
};

export interface Delivery {
	receiptId: string;
	/** Hand the message to Email Service and record the result. */
	send: () => Promise<{ messageId: string }>;
	/** Record that the message was never handed over, and why. */
	abandon: (reason: string) => Promise<void>;
}

/**
 * Check quota and write the receipt, without sending yet. Routes use this to
 * report quota errors to the caller and then send in the background.
 *
 * @param emailId - The copy in the Sent folder that this receipt belongs to.
 * @throws AppError 429 over quota. Any failure to record also throws, so a
 *   message that cannot be recorded is not sent.
 */
export async function prepareDelivery(
	env: Env,
	identity: SendingIdentity,
	params: SendEmailParams,
	emailId: string | null,
): Promise<Delivery> {
	if (!SendingIdentity.isValid(identity)) throw new Error("A checked SendingIdentity is required to send");
	await assertQuota(env, identity);

	const receiptId = newId("rcpt");
	const now = Date.now();
	const recipients = { to: toList(params.to), cc: toList(params.cc), bcc: toList(params.bcc) };
	await env.IDENTITY_DB.prepare(
		`INSERT INTO delivery_receipts
			(id, tenant_id, mailbox_id, email_id, principal, from_address, recipients, status, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?)`,
	)
		.bind(
			receiptId,
			identity.tenantId,
			identity.mailboxId,
			emailId,
			identity.principal,
			identity.address,
			JSON.stringify(recipients),
			now,
			now,
		)
		.run();

	const finish = async (status: "accepted" | "failed", fields: { messageId?: string; code?: string; error?: string }) => {
		try {
			await env.IDENTITY_DB.prepare(
				`UPDATE delivery_receipts
				 SET status = ?, provider_message_id = ?, error_code = ?, error = ?, updated_at = ? WHERE id = ?`,
			)
				.bind(status, fields.messageId ?? null, fields.code ?? null, fields.error ?? null, Date.now(), receiptId)
				.run();
		} catch (e) {
			// The outcome stands either way. Maintenance marks the row `unknown`.
			console.error(`Updating receipt ${receiptId} to ${status} failed:`, (e as Error).message);
		}
	};

	return {
		receiptId,
		send: async () => {
			let messageId: string;
			try {
				// The local stand-in for Email Service returns nothing.
				messageId = (await env.EMAIL.send(buildMessage(identity, params) as any))?.messageId ?? "";
			} catch (e) {
				const { code = (e as Error).message.match(/\bE_[A-Z_]+\b/)?.[0], message } = e as Error & { code?: string };
				const error = new Error(EXPLANATIONS[code ?? ""] ?? message, { cause: e });
				await finish("failed", { code, error: error.message });
				throw error;
			}
			await finish("accepted", { messageId });
			return { messageId };
		},
		abandon: (reason) => finish("failed", { error: reason }),
	};
}

/**
 * Send an email now and record the outcome.
 *
 * @returns The id assigned by Email Service and the receipt id
 * @throws On quota, validation or delivery errors (the last have `.code`)
 */
export async function sendEmail(
	env: Env,
	identity: SendingIdentity,
	params: SendEmailParams,
	emailId: string | null,
): Promise<{ messageId: string; receiptId: string }> {
	const delivery = await prepareDelivery(env, identity, params, emailId);
	const { messageId } = await delivery.send();
	return { messageId, receiptId: delivery.receiptId };
}

function buildMessage(identity: SendingIdentity, params: SendEmailParams): Record<string, unknown> {
	const message: Record<string, unknown> = {
		to: params.to,
		from: identity.name ? { email: identity.address, name: identity.name } : identity.address,
		subject: params.subject,
	};

	if (params.html) message.html = params.html;
	if (params.text) message.text = params.text;
	if (params.cc) message.cc = params.cc;
	if (params.bcc) message.bcc = params.bcc;
	if (params.replyTo) message.replyTo = params.replyTo;

	if (params.headers && Object.keys(params.headers).length > 0) {
		message.headers = params.headers;
	}

	if (params.attachments && params.attachments.length > 0) {
		message.attachments = params.attachments.map((att) => ({
			content: att.content,
			filename: att.filename,
			type: att.type,
			disposition: att.disposition,
			...(att.contentId ? { contentId: att.contentId } : {}),
		}));
	}
	return message;
}
