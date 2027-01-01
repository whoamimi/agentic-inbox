// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Shared tool business logic for the Agent and MCP server.
 *
 * Every tool takes a ToolContext saying who is calling, and a mailbox id or
 * address. It authorizes the caller on that mailbox before touching it, and
 * returns a plain object with an `error` field when it cannot do what was asked.
 * The Agent and MCP server wrap these results in their own response formats.
 *
 * Sending and deleting go one step further: when an agent asks, the mailbox's
 * policy decides whether it happens, needs a person's approval, or is refused.
 */

import type { EmailFull } from "./schemas";
import { requestApproval } from "./approvals";
import { audit } from "./audit";
import { authorizeMailbox, type AuthorizedMailbox, listAuthorizedMailboxes } from "./authz";
import {
	getMailboxStub,
	getFullEmail,
	getFullThread,
	buildQuotedReplyBlock,
	textToHtml,
} from "./email-helpers";
import { AppError, AuthorizationError } from "./errors";
import { deleteEmail, isDraft, sendDraft } from "./mail-actions";
import type { Capability, Principal } from "./principal";
import { verifyDraft } from "./ai";
import { Folders } from "../../shared/folders";
import type { MailboxDO } from "../durableObject";
import type { Env } from "../types";

export interface ToolContext {
	env: Env;
	principal: Principal;
}

export type ToolError = { error: string };

type Target = { mailbox: AuthorizedMailbox; stub: DurableObjectStub<MailboxDO> };

/**
 * Authorize the caller, then run the tool. Expected failures become a result
 * the model can read; anything else is a bug and propagates.
 */
async function withMailbox<T>(
	ctx: ToolContext,
	tool: string,
	mailboxRef: string,
	required: Capability[],
	run: (target: Target) => Promise<T>,
): Promise<T | ToolError> {
	try {
		const mailbox = await authorizeMailbox(ctx.env, ctx.principal, mailboxRef, ...required);
		return await run({ mailbox, stub: getMailboxStub(ctx.env, mailbox) });
	} catch (e) {
		if (!(e instanceof AppError)) throw e;
		if (e instanceof AuthorizationError) {
			await audit(ctx.env, ctx.principal, {
				action: `tool.${tool}`,
				target: mailboxRef.slice(0, 320),
				outcome: "denied",
				detail: e.message,
			});
		}
		return { error: e.message };
	}
}

// ── list_mailboxes ─────────────────────────────────────────────────

export async function toolListMailboxes(ctx: ToolContext) {
	const mailboxes = await listAuthorizedMailboxes(ctx.env, ctx.principal);
	return mailboxes.map((m) => ({
		id: m.id,
		email: m.email,
		permissions: m.capabilities,
		sending: m.policy.agentSend,
		deleting: m.policy.agentDelete,
	}));
}

// ── list_emails ────────────────────────────────────────────────────

export async function toolListEmails(
	ctx: ToolContext,
	mailboxRef: string,
	params: { folder: string; limit: number; page: number },
) {
	return withMailbox(ctx, "list_emails", mailboxRef, ["read"], ({ stub }) =>
		stub.getEmails({
			folder: params.folder,
			limit: params.limit,
			page: params.page,
			sortColumn: "date",
			sortDirection: "DESC",
		}),
	);
}

// ── get_email ──────────────────────────────────────────────────────

export async function toolGetEmail(ctx: ToolContext, mailboxRef: string, emailId: string) {
	return withMailbox(ctx, "get_email", mailboxRef, ["read"], async ({ stub }) => {
		const email = await getFullEmail(stub, emailId);
		if (!email) throw new AppError(404, "Email not found");
		return email;
	});
}

// ── get_thread ─────────────────────────────────────────────────────

export async function toolGetThread(ctx: ToolContext, mailboxRef: string, threadId: string) {
	return withMailbox(ctx, "get_thread", mailboxRef, ["read"], ({ stub }) => getFullThread(stub, threadId));
}

// ── search_emails ──────────────────────────────────────────────────

export async function toolSearchEmails(
	ctx: ToolContext,
	mailboxRef: string,
	params: { query: string; folder?: string },
): Promise<unknown> {
	return withMailbox<unknown>(ctx, "search_emails", mailboxRef, ["read"], ({ stub }) =>
		(stub as unknown as { searchEmails(o: { query: string; folder?: string }): Promise<unknown> }).searchEmails({
			query: params.query,
			folder: params.folder,
		}),
	);
}

// ── Drafting ───────────────────────────────────────────────────────

/** Clean up a body written by a model and make sure it is HTML. */
async function prepareBody(
	env: Env,
	body: string,
	options: { isPlainText?: boolean; runVerifyDraft?: boolean },
): Promise<string> {
	let processed = body.trim();
	if (options.runVerifyDraft) {
		processed = await verifyDraft(env.AI, processed);
		if (!processed) {
			throw new AppError(502, "Draft verification failed — body could not be verified. Please try again.");
		}
	}
	return options.isPlainText ? textToHtml(processed) : processed;
}

interface SavedDraft {
	draftId: string;
	threadId: string;
	recipient: string;
	subject: string;
	body: string;
}

async function saveDraft(
	{ mailbox, stub }: Target,
	draft: {
		to: string;
		cc?: string | null;
		bcc?: string | null;
		subject: string;
		body: string;
		inReplyTo?: string | null;
		references?: string | null;
		threadId?: string | null;
	},
): Promise<SavedDraft> {
	const draftId = crypto.randomUUID();
	const threadId = draft.threadId || draftId;
	const recipient = draft.to.toLowerCase();
	await stub.createEmail(
		Folders.DRAFT,
		{
			id: draftId,
			subject: draft.subject,
			sender: mailbox.email,
			recipient,
			cc: draft.cc ?? null,
			bcc: draft.bcc ?? null,
			date: new Date().toISOString(),
			body: draft.body,
			in_reply_to: draft.inReplyTo || null,
			email_references: draft.references || null,
			thread_id: threadId,
		},
		[],
	);
	return { draftId, threadId, recipient, subject: draft.subject, body: draft.body };
}

/** Save a reply to an email as a draft, with the original quoted below it. */
async function saveReplyDraft(
	target: Target,
	params: { originalEmailId: string; to: string; subject: string; body: string },
): Promise<SavedDraft> {
	const original = (await target.stub.getEmail(params.originalEmailId)) as EmailFull | null;
	if (!original) throw new AppError(404, "Original email not found");
	const quoted = buildQuotedReplyBlock({
		date: original.date,
		sender: original.sender || params.to,
		body: original.body ?? undefined,
	});
	return saveDraft(target, {
		to: params.to,
		subject: params.subject,
		body: params.body + quoted,
		inReplyTo: original.id,
		threadId: original.thread_id || original.id,
	});
}

/**
 * Shared draft-reply logic.
 *
 * @param params.body - The reply body. Plain text or HTML, see isPlainText.
 * @param params.runVerifyDraft - Run the AI clean-up pass on the body first.
 */
export async function toolDraftReply(
	ctx: ToolContext,
	mailboxRef: string,
	params: {
		originalEmailId: string;
		to: string;
		subject: string;
		body: string;
		isPlainText?: boolean;
		runVerifyDraft?: boolean;
	},
) {
	return withMailbox(ctx, "draft_reply", mailboxRef, ["draft"], async (target) => {
		const body = await prepareBody(ctx.env, params.body, params);
		const draft = await saveReplyDraft(target, { ...params, body });
		return {
			status: "draft_saved",
			draftId: draft.draftId,
			message: "Draft saved to Drafts folder. Review it and confirm to send.",
			draft: {
				originalEmailId: params.originalEmailId,
				to: params.to,
				subject: params.subject,
				body: params.isPlainText ? params.body.trim() : draft.body,
			},
		};
	});
}

/** Draft a new email. With `in_reply_to` it joins that email's thread. */
export async function toolDraftEmail(
	ctx: ToolContext,
	mailboxRef: string,
	params: {
		to: string;
		subject: string;
		body: string;
		isPlainText?: boolean;
		runVerifyDraft?: boolean;
		in_reply_to?: string;
		thread_id?: string;
	},
) {
	return withMailbox(ctx, "draft_email", mailboxRef, ["draft"], async (target) => {
		const body = await prepareBody(ctx.env, params.body, params);
		let threadId = params.thread_id;
		if (!threadId && params.in_reply_to) {
			const original = (await target.stub.getEmail(params.in_reply_to)) as EmailFull | null;
			threadId = original?.thread_id || params.in_reply_to;
		}
		const draft = await saveDraft(target, {
			to: params.to,
			subject: params.subject,
			body,
			inReplyTo: params.in_reply_to,
			threadId,
		});
		return {
			status: "draft_saved",
			draftId: draft.draftId,
			threadId: draft.threadId,
			message: "Draft saved to Drafts folder. Review it and confirm to send.",
			draft: {
				to: params.to,
				subject: params.subject,
				body: params.isPlainText ? params.body.trim() : body,
			},
		};
	});
}

/**
 * Replace a draft with an edited copy. The copy gets a new id, so an approval
 * given for the old text can never apply to the new text.
 */
export async function toolUpdateDraft(
	ctx: ToolContext,
	mailboxRef: string,
	params: { draftId: string; to?: string; subject?: string; bodyHtml?: string },
) {
	return withMailbox(ctx, "update_draft", mailboxRef, ["draft"], async (target) => {
		const old = (await target.stub.getEmail(params.draftId)) as EmailFull | null;
		if (!isDraft(old)) throw new AppError(404, "Draft not found");
		const body =
			params.bodyHtml === undefined
				? (old.body ?? "")
				: await prepareBody(ctx.env, params.bodyHtml, { runVerifyDraft: true });
		const draft = await saveDraft(target, {
			to: params.to ?? old.recipient,
			cc: old.cc,
			bcc: old.bcc,
			subject: params.subject ?? old.subject,
			body,
			inReplyTo: old.in_reply_to,
			references: old.email_references,
			threadId: old.thread_id === old.id ? null : old.thread_id,
		});
		await deleteEmail(ctx.env, target.mailbox, target.stub, params.draftId);
		return {
			status: "draft_updated",
			newDraftId: draft.draftId,
			oldDraftId: params.draftId,
			message: "Draft updated in Drafts folder.",
		};
	});
}

export async function toolDiscardDraft(ctx: ToolContext, mailboxRef: string, draftId: string) {
	return withMailbox(ctx, "discard_draft", mailboxRef, ["draft"], async ({ mailbox, stub }) => {
		const email = (await stub.getEmail(draftId)) as EmailFull | null;
		if (!email) throw new AppError(404, "Draft not found");
		if (!isDraft(email)) throw new AppError(400, "Cannot discard: email is not a draft");
		await deleteEmail(ctx.env, mailbox, stub, draftId);
		return { status: "discarded", draftId };
	});
}

// ── Organizing ─────────────────────────────────────────────────────

export async function toolMarkEmailRead(ctx: ToolContext, mailboxRef: string, emailId: string, read: boolean) {
	return withMailbox(ctx, "mark_email_read", mailboxRef, ["organize"], async ({ stub }) => {
		if (!(await stub.updateEmail(emailId, { read }))) throw new AppError(404, "Email not found");
		return { status: "updated", emailId, read };
	});
}

export async function toolMoveEmail(ctx: ToolContext, mailboxRef: string, emailId: string, folderId: string) {
	return withMailbox(ctx, "move_email", mailboxRef, ["organize"], async ({ stub }) => {
		if (!(await stub.moveEmail(emailId, folderId))) throw new AppError(400, "Failed to move email");
		return { status: "moved", emailId, folder: folderId };
	});
}

// ── Actions the mailbox's policy decides on ────────────────────────

/**
 * What the policy says about this caller doing this. People are never gated:
 * the policy is about what agents do on their own.
 */
function policyFor(ctx: ToolContext, mailbox: AuthorizedMailbox, action: "send" | "delete") {
	if (ctx.principal.type === "user") return "allow";
	return action === "send" ? mailbox.policy.agentSend : mailbox.policy.agentDelete;
}

function assertNotForbidden(ctx: ToolContext, mailbox: AuthorizedMailbox, action: "send" | "delete"): void {
	if (policyFor(ctx, mailbox, action) === "deny") {
		throw new AuthorizationError(403, `This mailbox does not let agents ${action} email`);
	}
}

/** Send a saved draft, or ask for approval, whichever the policy calls for. */
async function submitDraft(ctx: ToolContext, { mailbox }: Target, draft: { id: string; to: string; subject: string }) {
	assertNotForbidden(ctx, mailbox, "send");
	const { principal } = ctx;
	if (principal.type === "agent" && policyFor(ctx, mailbox, "send") !== "allow") {
		const approvalId = await requestApproval(ctx.env, principal, mailbox, {
			action: "send",
			emailId: draft.id,
			recipient: draft.to,
			subject: draft.subject,
		});
		return {
			status: "approval_required" as const,
			approvalId,
			draftId: draft.id,
			message: `Nothing has been sent. A person must approve sending this to ${draft.to}, under Approvals in the mailbox.`,
		};
	}
	const sent = await sendDraft(ctx.env, principal, mailbox, draft.id);
	await audit(ctx.env, principal, {
		action: "email.send",
		target: `${mailbox.id}/${sent.messageId}`,
		outcome: "ok",
		detail: sent.receiptId,
	});
	return {
		status: "sent" as const,
		messageId: sent.messageId,
		receiptId: sent.receiptId,
		message: `Email sent to ${sent.recipient}`,
	};
}

export async function toolSendDraft(ctx: ToolContext, mailboxRef: string, draftId: string) {
	return withMailbox(ctx, "send_draft", mailboxRef, ["send"], async (target) => {
		const draft = (await target.stub.getEmail(draftId)) as EmailFull | null;
		if (!isDraft(draft)) throw new AppError(404, "Draft not found");
		if (!draft.recipient) throw new AppError(400, "The draft has no recipient");
		const everyone = [draft.recipient, draft.cc, draft.bcc].filter(Boolean).join(", ");
		return submitDraft(ctx, target, { id: draftId, to: everyone, subject: draft.subject });
	});
}

export async function toolSendReply(
	ctx: ToolContext,
	mailboxRef: string,
	params: { originalEmailId: string; to: string; subject: string; bodyHtml: string },
) {
	return withMailbox(ctx, "send_reply", mailboxRef, ["send"], async (target) => {
		assertNotForbidden(ctx, target.mailbox, "send");
		const body = await prepareBody(ctx.env, params.bodyHtml, { runVerifyDraft: true });
		const draft = await saveReplyDraft(target, { ...params, body });
		return submitDraft(ctx, target, { id: draft.draftId, to: draft.recipient, subject: draft.subject });
	});
}

export async function toolSendEmail(
	ctx: ToolContext,
	mailboxRef: string,
	params: { to: string; subject: string; bodyHtml: string },
) {
	return withMailbox(ctx, "send_email", mailboxRef, ["send"], async (target) => {
		assertNotForbidden(ctx, target.mailbox, "send");
		const body = await prepareBody(ctx.env, params.bodyHtml, { runVerifyDraft: true });
		const draft = await saveDraft(target, { to: params.to, subject: params.subject, body });
		return submitDraft(ctx, target, { id: draft.draftId, to: draft.recipient, subject: draft.subject });
	});
}

/** Permanently delete an email, or ask for approval to. */
export async function toolDeleteEmail(ctx: ToolContext, mailboxRef: string, emailId: string) {
	return withMailbox(ctx, "delete_email", mailboxRef, ["delete"], async ({ mailbox, stub }) => {
		assertNotForbidden(ctx, mailbox, "delete");
		const { principal } = ctx;
		const email = (await stub.getEmail(emailId)) as EmailFull | null;
		if (!email) throw new AppError(404, "Email not found");
		if (principal.type === "agent" && policyFor(ctx, mailbox, "delete") !== "allow") {
			const approvalId = await requestApproval(ctx.env, principal, mailbox, {
				action: "delete",
				emailId,
				recipient: email.sender,
				subject: email.subject,
			});
			return {
				status: "approval_required" as const,
				approvalId,
				emailId,
				message: "Nothing has been deleted. A person must approve this under Approvals in the mailbox.",
			};
		}
		await deleteEmail(ctx.env, mailbox, stub, emailId);
		await audit(ctx.env, principal, { action: "email.delete", target: `${mailbox.id}/${emailId}`, outcome: "ok" });
		return { status: "deleted" as const, emailId };
	});
}
