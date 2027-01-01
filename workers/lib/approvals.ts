// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Requests by agents that a person has to decide on.
 *
 * An agent can ask for two things: to send a draft, or to delete an email.
 * Someone with that permission on the mailbox approves or rejects it. Approval
 * runs the action as that person, so their permission is what authorizes it.
 */

import type { Env } from "../types";
import { audit } from "./audit";
import { authorizeMailbox } from "./authz";
import { newId } from "./crypto";
import { getMailboxStub } from "./email-helpers";
import { AppError, AuthorizationError } from "./errors";
import { recordEvent } from "./events";
import { deleteEmail, sendDraft } from "./mail-actions";
import type { MailboxRecord } from "./mailbox-store";
import { type AgentPrincipal, type Principal, principalLabel, type UserPrincipal } from "./principal";

const APPROVAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type ApprovalAction = "send" | "delete";

export interface Approval {
	id: string;
	action: ApprovalAction;
	emailId: string;
	requestedBy: string;
	requesterName: string;
	recipient: string | null;
	subject: string | null;
	status: string;
	error: string | null;
	createdAt: number;
	expiresAt: number;
	decidedAt: number | null;
}

interface ApprovalRow {
	id: string;
	action: ApprovalAction;
	email_id: string;
	requested_by: string;
	requester_name: string;
	recipient: string | null;
	subject: string | null;
	status: string;
	error: string | null;
	created_at: number;
	expires_at: number;
	decided_at: number | null;
}

function toApproval(row: ApprovalRow): Approval {
	return {
		id: row.id,
		action: row.action,
		emailId: row.email_id,
		requestedBy: row.requested_by,
		requesterName: row.requester_name,
		recipient: row.recipient,
		subject: row.subject,
		status: row.status,
		error: row.error,
		createdAt: row.created_at,
		expiresAt: row.expires_at,
		decidedAt: row.decided_at,
	};
}

/** Ask for a decision. Asking again while one is pending returns the same request. */
export async function requestApproval(
	env: Env,
	agent: AgentPrincipal,
	mailbox: MailboxRecord,
	request: { action: ApprovalAction; emailId: string; recipient?: string | null; subject?: string | null },
): Promise<string> {
	const now = Date.now();
	const id = newId("apr");
	// A request that ran out but was not swept yet must not block a new one.
	await env.IDENTITY_DB.batch([
		env.IDENTITY_DB.prepare(
			"UPDATE approvals SET status = 'expired' WHERE mailbox_id = ? AND email_id = ? AND status = 'pending' AND expires_at <= ?",
		).bind(mailbox.id, request.emailId, now),
		env.IDENTITY_DB.prepare(
			`INSERT INTO approvals
				(id, tenant_id, mailbox_id, requested_by, requester_name, action, email_id, recipient, subject, created_at, expires_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
			 ON CONFLICT(mailbox_id, action, email_id) WHERE status = 'pending' DO NOTHING`,
		).bind(
			id,
			mailbox.tenantId,
			mailbox.id,
			principalLabel(agent),
			agent.name,
			request.action,
			request.emailId,
			request.recipient ?? null,
			request.subject ?? null,
			now,
			now + APPROVAL_TTL_MS,
		),
	]);
	const row = await env.IDENTITY_DB.prepare(
		"SELECT id FROM approvals WHERE mailbox_id = ? AND action = ? AND email_id = ? AND status = 'pending'",
	)
		.bind(mailbox.id, request.action, request.emailId)
		.first<{ id: string }>();
	if (!row) throw new AppError(409, "The approval request was withdrawn. Try again.");
	await audit(env, agent, {
		action: `email.${request.action}`,
		target: `${mailbox.id}/${request.emailId}`,
		outcome: "pending",
		detail: row.id,
	});
	// Whoever is chatting with the built-in assistant sees the request right there.
	if (row.id === id && agent.kind === "oauth") {
		await recordEvent(env, mailbox, {
			kind: "approval",
			emailId: request.emailId,
			subject: request.subject,
			detail: `${agent.name} asks to ${request.action === "send" ? `send this to ${request.recipient}` : "delete this email permanently"}.`,
		});
	}
	return row.id;
}

/** Recent requests for a mailbox, pending ones first. */
export async function listApprovals(env: Env, mailboxId: string): Promise<Approval[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`SELECT *, CASE WHEN status = 'pending' AND expires_at <= ?1 THEN 'expired' ELSE status END AS status
		 FROM approvals WHERE mailbox_id = ?2
		 ORDER BY (status = 'pending' AND expires_at > ?1) DESC, created_at DESC LIMIT 50`,
	)
		.bind(Date.now(), mailboxId)
		.all<ApprovalRow>();
	return results.map(toApproval);
}

async function setOutcome(env: Env, id: string, status: "executed" | "failed" | "cancelled", error?: string) {
	await env.IDENTITY_DB.prepare("UPDATE approvals SET status = ?, error = ? WHERE id = ?")
		.bind(status, error ?? null, id)
		.run();
}

/**
 * Approve or reject a request. Approving carries out the action straight away.
 *
 * The status change is atomic, so two people deciding at once, or one person
 * clicking twice, cannot send the same email twice.
 */
export async function decideApproval(
	env: Env,
	user: UserPrincipal,
	mailboxRef: string,
	approvalId: string,
	approve: boolean,
): Promise<Approval> {
	// The type already rules agents out. This also covers untyped callers.
	if ((user as Principal).type !== "user") throw new AuthorizationError(403, "Only a person can decide this");
	const mailbox = await authorizeMailbox(env, user, mailboxRef, "read");
	const get = () =>
		env.IDENTITY_DB.prepare("SELECT * FROM approvals WHERE id = ? AND mailbox_id = ?")
			.bind(approvalId, mailbox.id)
			.first<ApprovalRow>();

	const request = await get();
	if (!request) throw new AppError(404, "Approval request not found");
	if (!mailbox.capabilities.includes(request.action)) {
		throw new AuthorizationError(403, `This requires the "${request.action}" permission on the mailbox`);
	}

	const now = Date.now();
	const claimed = await env.IDENTITY_DB.prepare(
		`UPDATE approvals SET status = ?, decided_by = ?, decided_at = ?
		 WHERE id = ? AND status = 'pending' AND expires_at > ? RETURNING id`,
	)
		.bind(approve ? "approved" : "rejected", principalLabel(user), now, approvalId, now)
		.first();
	if (!claimed) throw new AppError(409, "This request was already decided or has expired");

	const target = `${mailbox.id}/${request.email_id}`;
	if (!approve) {
		await audit(env, user, { action: `approval.reject`, target, outcome: "ok", detail: approvalId });
		return toApproval((await get())!);
	}

	try {
		if (request.action === "send") {
			await sendDraft(env, user, mailbox, request.email_id);
		} else if (!(await deleteEmail(env, mailbox, getMailboxStub(env, mailbox), request.email_id))) {
			throw new AppError(404, "Email not found");
		}
		await setOutcome(env, approvalId, "executed");
		await audit(env, user, { action: "approval.approve", target, outcome: "ok", detail: approvalId });
	} catch (e) {
		const message = (e as Error).message;
		const gone = e instanceof AppError && e.status === 404;
		await setOutcome(env, approvalId, gone ? "cancelled" : "failed", message);
		await audit(env, user, { action: "approval.approve", target, outcome: "error", detail: message });
	}
	return toApproval((await get())!);
}
