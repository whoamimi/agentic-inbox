// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Agents working as a team.
 *
 * Each mailbox's agent can report to the agent of another mailbox. Mail goes
 * down to an agent that handles its subject, and up when an agent needs help.
 * From the top it goes to a person.
 *
 * An agent still only reaches its own mailbox. Passing mail on is done here,
 * between mailboxes that a person with control over both has connected.
 */

import { getAgentByName } from "agents";
import { Folders } from "../../shared/folders";
import type { Env } from "../types";
import type { NewAttachment } from "./attachments";
import { readAttachment } from "./attachments";
import { audit } from "./audit";
import { authorizeMailbox, mailboxAgent } from "./authz";
import { getMailboxStub } from "./email-helpers";
import { AppError } from "./errors";
import { recordEvent } from "./events";
import { getMailboxById, isUsable, listReports, type MailboxRecord } from "./mailbox-store";
import type { UserPrincipal } from "./principal";
import type { EmailFull } from "./schemas";

/** An email on its way through the team. */
export interface Assignment {
	emailId: string;
	sender: string;
	subject: string;
	threadId: string;
	/** Mailboxes it has already been through. It never returns to one. */
	path?: string[];
	/** What the agent that passed it on had to say. */
	note?: { from: string; text: string };
}

/**
 * Set what a mailbox's agent handles and who it reports to. Connecting two
 * mailboxes lets mail move between them, so it takes control over both.
 */
export async function updateTeam(
	env: Env,
	user: UserPrincipal,
	mailbox: MailboxRecord,
	team: { agentRole: string; reportsTo: string | null },
): Promise<void> {
	if (team.reportsTo && team.reportsTo !== mailbox.reportsTo) {
		const manager = await authorizeMailbox(env, user, team.reportsTo, "manage");
		const loop = await env.IDENTITY_DB.prepare(
			`WITH RECURSIVE above(id) AS (
				SELECT ?1 UNION SELECT m.reports_to FROM mailboxes m JOIN above ON m.id = above.id WHERE m.reports_to IS NOT NULL
			) SELECT 1 FROM above WHERE id = ?2`,
		)
			.bind(manager.id, mailbox.id)
			.first();
		if (loop) throw new AppError(400, `${manager.email} already reports to this mailbox`);
		team = { ...team, reportsTo: manager.id };
	}
	await env.IDENTITY_DB.prepare("UPDATE mailboxes SET agent_role = ?, reports_to = ? WHERE id = ?")
		.bind(team.agentRole, team.reportsTo, mailbox.id)
		.run();
}

/** Who this agent can pass an email down to. */
export async function findDelegates(env: Env, mailbox: MailboxRecord, path: string[]): Promise<MailboxRecord[]> {
	return (await listReports(env, mailbox)).filter((m) => !path.includes(m.id));
}

/** The nearest agent above that can take mail and has not had this email yet. */
async function findManager(env: Env, mailbox: MailboxRecord, path: string[]): Promise<MailboxRecord | null> {
	const seen = new Set([mailbox.id]);
	let next = mailbox.reportsTo;
	while (next && !seen.has(next)) {
		seen.add(next);
		const manager = await getMailboxById(env, next);
		if (!manager || manager.tenantId !== mailbox.tenantId) return null;
		if (isUsable(manager) && !path.includes(manager.id)) return manager;
		next = manager.reportsTo;
	}
	return null;
}

/** Copy an email to another mailbox and have its agent deal with it. */
async function handOff(
	env: Env,
	from: MailboxRecord,
	to: MailboxRecord,
	assignment: Assignment,
	text: string,
): Promise<void> {
	const source = getMailboxStub(env, from);
	const original = (await source.getEmail(assignment.emailId)) as EmailFull | null;
	if (!original) throw new AppError(404, "Email not found");

	const emailId = crypto.randomUUID();
	const attachments: NewAttachment[] = [];
	for (const a of original.attachments ?? []) {
		const content = await readAttachment(env, from, source, { ...a, email_id: original.id });
		if (!content) continue;
		attachments.push({
			id: crypto.randomUUID(),
			email_id: emailId,
			filename: a.filename,
			mimetype: a.mimetype,
			size: a.size,
			content_id: a.content_id ?? null,
			disposition: a.disposition ?? null,
			content,
		});
	}
	await getMailboxStub(env, to).createEmail(
		Folders.INBOX,
		{
			id: emailId,
			subject: original.subject,
			sender: original.sender,
			recipient: original.recipient,
			cc: original.cc,
			bcc: original.bcc,
			date: original.date,
			body: original.body ?? "",
			in_reply_to: original.in_reply_to,
			email_references: original.email_references,
			thread_id: original.thread_id,
			message_id: original.message_id,
			raw_headers: original.raw_headers,
			delivered_to: original.delivered_to,
		},
		attachments,
	);

	await audit(env, mailboxAgent(from, ["read"]), {
		action: "email.handoff",
		target: `${from.id}/${original.id}`,
		outcome: "ok",
		detail: `to ${to.id}/${emailId}`,
	});
	await recordEvent(env, from, {
		kind: "handed_off",
		emailId: original.id,
		subject: original.subject,
		detail: `Passed on to ${to.email}: ${text}`,
	});

	if (!to.policy.autoDraft) {
		// No agent will pick it up there, so tell the person who reads that mailbox.
		await recordEvent(env, to, {
			kind: "escalated",
			emailId,
			subject: original.subject,
			detail: `Passed on by ${from.email}: ${text}`,
		});
		return;
	}
	const agent = await getAgentByName(env.EMAIL_AGENT, to.doName);
	await agent.enqueueNewEmail({
		emailId,
		sender: original.sender,
		subject: original.subject,
		threadId: original.thread_id ?? emailId,
		path: [...(assignment.path ?? []), from.id],
		note: { from: from.email, text },
	});
}

/** Pass an email down to an agent that reports to this one. */
export async function delegate(
	env: Env,
	mailbox: MailboxRecord,
	assignment: Assignment,
	address: string,
	note: string,
): Promise<string> {
	const delegates = await findDelegates(env, mailbox, assignment.path ?? []);
	const to = delegates.find((m) => m.email === address.trim().toLowerCase());
	if (!to) throw new AppError(403, "You can only delegate to the teammates listed");
	await handOff(env, mailbox, to, assignment, note);
	return to.email;
}

/** Pass an email up, to the next agent or else to a person. */
export async function escalate(
	env: Env,
	mailbox: MailboxRecord,
	assignment: Assignment,
	reason: string,
): Promise<string> {
	const manager = await findManager(env, mailbox, assignment.path ?? []);
	if (manager) {
		await handOff(env, mailbox, manager, assignment, reason);
		return manager.email;
	}
	await recordEvent(env, mailbox, {
		kind: "escalated",
		emailId: assignment.emailId,
		subject: assignment.subject,
		detail: reason,
	});
	return "a person";
}
