// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * What agents did, and what they need a person for.
 *
 * Each event is listed in the mailbox's settings. The ones a person has to act
 * on are also emailed to the mailbox's owner, at the address they sign in with.
 * On the Workers Free plan that address must be a verified destination address
 * of the Cloudflare account. If it is not, the event says why no email went out.
 */

import { sendEmail, SendingIdentity } from "../email-sender";
import type { Env } from "../types";
import { newId } from "./crypto";
import { getMailboxByAddress, type MailboxRecord } from "./mailbox-store";
import { NOTICE_HEADER } from "./parse-email";

export type EventKind =
	| "approval" // an agent is waiting for a decision
	| "escalated" // nobody in the team could deal with this
	| "blocked" // the agent stayed away from a suspicious email
	| "failed" // something did not work
	| "handed_off"; // passed on to another agent, nothing to do

export interface AgentEvent {
	id: string;
	kind: EventKind;
	emailId: string | null;
	subject: string | null;
	detail: string;
	createdAt: number;
	notifiedAt: number | null;
	notifyError: string | null;
}

const HEADLINES: Record<Exclude<EventKind, "handed_off">, string> = {
	approval: "Approval needed",
	escalated: "An email needs you",
	blocked: "Suspicious email set aside",
	failed: "Something went wrong",
};

/** Strangers decide how much mail arrives, so they must not decide this. */
const MAX_NOTICES_PER_HOUR = 10;

/**
 * Subjects come from strangers, and an assistant's words can be steered by them.
 * Without links, a notice from this app cannot be used to lead its reader astray.
 */
const safeLine = (text: string, max: number) =>
	text.replace(/\b(?:https?:\/\/|www\.)\S+/gi, "[link]").replace(/\s+/g, " ").trim().slice(0, max);

/** The mailbox's owner, or its organization's owners if it has none. */
async function peopleBehind(env: Env, mailbox: MailboxRecord): Promise<string[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`SELECT DISTINCT email FROM users WHERE tenant_id = ?1 AND status = 'active'
			AND (id = ?2 OR (role = 'owner' AND NOT EXISTS (
				SELECT 1 FROM users WHERE id = ?2 AND tenant_id = ?1 AND status = 'active'
			))) LIMIT 5`,
	)
		.bind(mailbox.tenantId, mailbox.ownerUserId)
		.all<{ email: string }>();
	return results.map((r) => r.email);
}

async function notify(env: Env, mailbox: MailboxRecord, kind: keyof typeof HEADLINES, event: EventInput): Promise<void> {
	const recent = await env.IDENTITY_DB.prepare(
		"SELECT COUNT(*) AS n FROM agent_events WHERE mailbox_id = ? AND notified_at > ?",
	)
		.bind(mailbox.id, Date.now() - 60 * 60 * 1000)
		.first<{ n: number }>();
	if ((recent?.n ?? 0) >= MAX_NOTICES_PER_HOUR) {
		throw new Error(`Not emailed: more than ${MAX_NOTICES_PER_HOUR} notices within an hour`);
	}

	const to: string[] = [];
	for (const email of await peopleBehind(env, mailbox)) {
		// A notice to an address handled here would be new mail for an agent.
		if (!(await getMailboxByAddress(env, email))) to.push(email);
	}
	if (to.length === 0) throw new Error("Not emailed: nobody has an address outside this app");

	const page = kind === "approval" ? "approvals" : "emails/inbox";
	const origin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : null;
	await sendEmail(
		env,
		await SendingIdentity.forNotices(env, mailbox),
		{
			to,
			subject: `${HEADLINES[kind]}: ${safeLine(event.subject || mailbox.email, 120)}`,
			text: [
				`Mailbox: ${mailbox.email}`,
				...(event.subject ? [`Email: ${safeLine(event.subject, 200)}`] : []),
				"",
				safeLine(event.detail, 1000),
				"",
				origin ? `Open it: ${origin}/mailbox/${mailbox.id}/${page}` : "Open the app to deal with it.",
			].join("\n"),
			headers: { [NOTICE_HEADER]: kind, "X-Auto-Response-Suppress": "All" },
		},
		null,
	);
}

interface EventInput {
	kind: EventKind;
	emailId?: string | null;
	subject?: string | null;
	detail: string;
}

/**
 * Record an event, and email the people behind the mailbox if it needs them.
 * Never throws: what the event is about has already happened.
 */
export async function recordEvent(env: Env, mailbox: MailboxRecord, event: EventInput): Promise<void> {
	const id = newId("evt");
	try {
		await env.IDENTITY_DB.prepare(
			`INSERT INTO agent_events (id, tenant_id, mailbox_id, kind, email_id, subject, detail, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(
				id,
				mailbox.tenantId,
				mailbox.id,
				event.kind,
				event.emailId ?? null,
				event.subject ?? null,
				event.detail.slice(0, 2000),
				Date.now(),
			)
			.run();
		if (event.kind === "handed_off") return;

		let error: string | null = null;
		try {
			await notify(env, mailbox, event.kind, event);
		} catch (e) {
			error = (e as Error).message;
			console.warn(`No notice for event ${id}:`, error);
		}
		await env.IDENTITY_DB.prepare("UPDATE agent_events SET notified_at = ?, notify_error = ? WHERE id = ?")
			.bind(error ? null : Date.now(), error, id)
			.run();
	} catch (e) {
		console.error(`Recording ${event.kind} event failed:`, (e as Error).message);
	}
}

export async function listEvents(env: Env, mailboxId: string): Promise<AgentEvent[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`SELECT id, kind, email_id AS emailId, subject, detail, created_at AS createdAt,
			notified_at AS notifiedAt, notify_error AS notifyError
		 FROM agent_events WHERE mailbox_id = ? ORDER BY created_at DESC LIMIT 50`,
	)
		.bind(mailboxId)
		.all<AgentEvent>();
	return results;
}
