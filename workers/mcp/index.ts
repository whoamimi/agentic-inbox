// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { McpAgent } from "agents/mcp";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
	toolListMailboxes,
	toolListEmails,
	toolGetEmail,
	toolGetThread,
	toolSearchEmails,
	toolDraftReply,
	toolDraftEmail,
	toolUpdateDraft,
	toolDeleteEmail,
	toolSendReply,
	toolSendEmail,
	toolSendDraft,
	toolMarkEmailRead,
	toolMoveEmail,
	type ToolContext,
} from "../lib/tools";
import { loadOAuthAgent } from "../lib/authz";
import { AGENT_ID_HEADER, AGENT_SCOPES_HEADER, type AgentProps } from "./identity";
import { Folders, FOLDER_TOOL_DESCRIPTION, MOVE_FOLDER_TOOL_DESCRIPTION } from "../../shared/folders";
import type { Env } from "../types";

/** Wrap a plain result object into MCP content format. */
function mcpText(result: unknown) {
	return {
		content: [
			{ type: "text" as const, text: JSON.stringify(result, null, 2) },
		],
	};
}

/** Wrap an error string into MCP error format. */
function mcpError(message: string) {
	return {
		content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }],
		isError: true as const,
	};
}

/**
 * Wrap a result that may contain an `error` field into MCP format,
 * automatically setting isError when appropriate.
 */
function mcpResult(result: unknown) {
	if (result && typeof result === "object" && "error" in result) return mcpError(String(result.error));
	return mcpText(result);
}

const SEND_POLICY_NOTE =
	"Depending on the mailbox's policy this may save a draft and ask a person to approve it. If the status is approval_required, nothing was sent.";

/** The part of the MCP SDK's request context used here. */
type ToolExtra = { requestInfo?: { headers: Record<string, string | string[] | undefined> } };

/**
 * EmailMCP — exposes email tools over the Model Context Protocol.
 *
 * Clients (ProtoAgent, Claude Code, Cursor, etc.) connect to the
 * `/mcp` endpoint and can list mailboxes, read/search emails,
 * draft replies, send messages, and manage folders.
 *
 * Who is calling comes from headers that oauth.ts sets on every request after
 * checking the token. Each tool call loads that agent's current permissions.
 */
export class EmailMCP extends McpAgent<Cloudflare.Env, unknown, AgentProps> {
	server = new McpServer({
		name: "agentic-inbox",
		version: "1.0.0",
	});

	/** The agent that opened this session. Used to keep others out of it. */
	async getOwner(): Promise<string | null> {
		return (await this.ctx.storage.get<AgentProps>("props"))?.agentId ?? null;
	}

	async init() {
		const env = this.env as unknown as Env;

		/** Identify the calling agent, then run a tool as it. */
		const asCaller = async (extra: ToolExtra, run: (ctx: ToolContext) => Promise<unknown>) => {
			const header = (name: string) => String(extra.requestInfo?.headers[name] ?? "");
			const principal = await loadOAuthAgent(env, header(AGENT_ID_HEADER), header(AGENT_SCOPES_HEADER).split(" "));
			if (!principal) return mcpError("This connection was revoked. Connect again to continue.");
			return mcpResult(await run({ env, principal }));
		};

		const mailboxId = z
			.string()
			.describe("The mailbox to use: its id or email address, from list_mailboxes");

		// ── list_mailboxes ─────────────────────────────────────────
		this.server.tool(
			"list_mailboxes",
			"List the mailboxes you can use, and what you may do in each. `sending` and `deleting` say whether that needs a person's approval ('approve'), happens directly ('allow') or is refused ('deny').",
			{},
			async (_args, extra) => asCaller(extra, (ctx) => toolListMailboxes(ctx)),
		);

		// ── list_emails ────────────────────────────────────────────
		this.server.tool(
			"list_emails",
			"List emails in a mailbox folder. Returns email metadata (id, subject, sender, recipient, date, read/starred status, thread_id).",
			{
				mailboxId,
				folder: z
					.string()
					.default(Folders.INBOX)
					.describe(FOLDER_TOOL_DESCRIPTION),
				limit: z
					.number()
					.default(20)
					.describe("Maximum number of emails to return"),
				page: z
					.number()
					.default(1)
					.describe("Page number for pagination"),
			},
			async ({ mailboxId, folder, limit, page }, extra) =>
				asCaller(extra, (ctx) => toolListEmails(ctx, mailboxId, { folder, limit, page })),
		);

		// ── get_email ──────────────────────────────────────────────
		this.server.tool(
			"get_email",
			"Get a single email with its full body content. Use this to read the actual content of an email.",
			{
				mailboxId,
				emailId: z.string().describe("The email ID to retrieve"),
			},
			async ({ mailboxId, emailId }, extra) => asCaller(extra, (ctx) => toolGetEmail(ctx, mailboxId, emailId)),
		);

		// ── get_thread ─────────────────────────────────────────────
		this.server.tool(
			"get_thread",
			"Get all emails in a conversation thread. Returns all messages sorted chronologically.",
			{
				mailboxId,
				threadId: z
					.string()
					.describe("The thread_id to retrieve all messages for"),
			},
			async ({ mailboxId, threadId }, extra) => asCaller(extra, (ctx) => toolGetThread(ctx, mailboxId, threadId)),
		);

		// ── search_emails ──────────────────────────────────────────
		this.server.tool(
			"search_emails",
			"Search for emails matching a query across subject and body fields.",
			{
				mailboxId,
				query: z.string().describe("Search query to match against subject and body"),
				folder: z
					.string()
					.optional()
					.describe("Optional folder to restrict search to"),
			},
			async ({ mailboxId, query, folder }, extra) =>
				asCaller(extra, (ctx) => toolSearchEmails(ctx, mailboxId, { query, folder })),
		);

		// ── draft_reply ────────────────────────────────────────────
		this.server.tool(
			"draft_reply",
			"Draft a reply to an email and save it to the Drafts folder. Does NOT send — saves a draft for review.",
			{
				mailboxId,
				originalEmailId: z
					.string()
					.describe("The ID of the email being replied to"),
				to: z.string().email().describe("Recipient email address"),
				subject: z.string().describe("Subject line (usually 'Re: ...')"),
				bodyHtml: z
					.string()
					.describe("The HTML body of the reply"),
			},
			async ({ mailboxId, originalEmailId, to, subject, bodyHtml }, extra) =>
				asCaller(extra, (ctx) =>
					toolDraftReply(ctx, mailboxId, {
						originalEmailId,
						to,
						subject,
						body: bodyHtml,
						isPlainText: false,
						runVerifyDraft: true,
					}),
				),
		);

		// ── create_draft ───────────────────────────────────────────
		this.server.tool(
			"create_draft",
			"Create a new draft email. Can be a new email or a reply draft.",
			{
				mailboxId,
				to: z
					.string()
					.optional()
					.describe("Recipient email address (optional for early drafts)"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the draft"),
				in_reply_to: z
					.string()
					.optional()
					.describe("The ID of the email this draft is replying to (optional)"),
				thread_id: z
					.string()
					.optional()
					.describe("Thread ID to attach this draft to (optional)"),
			},
			async ({ mailboxId, to, subject, bodyHtml, in_reply_to, thread_id }, extra) =>
				asCaller(extra, async (ctx) => {
					const result = await toolDraftEmail(ctx, mailboxId, {
						to: to || "",
						subject,
						body: bodyHtml,
						isPlainText: false,
						runVerifyDraft: true,
						in_reply_to,
						thread_id,
					});
					if ("error" in result) return result;
					// Map the response to match the original create_draft output shape
					return {
						status: "draft_created",
						draftId: result.draftId,
						threadId: result.threadId,
						message: "Draft created in Drafts folder.",
					};
				}),
		);

		// ── update_draft ───────────────────────────────────────────
		this.server.tool(
			"update_draft",
			"Update an existing draft email's content. The draft gets a new ID, and any pending approval for the old version is cancelled.",
			{
				mailboxId,
				draftId: z.string().describe("The ID of the draft to update"),
				to: z
					.string()
					.optional()
					.describe("Updated recipient email address"),
				subject: z.string().optional().describe("Updated subject line"),
				bodyHtml: z.string().optional().describe("Updated HTML body"),
			},
			async ({ mailboxId, draftId, to, subject, bodyHtml }, extra) =>
				asCaller(extra, (ctx) => toolUpdateDraft(ctx, mailboxId, { draftId, to, subject, bodyHtml })),
		);

		// ── delete_email ───────────────────────────────────────────
		this.server.tool(
			"delete_email",
			"Permanently delete an email by ID. Depending on the mailbox's policy this may only ask a person to approve it.",
			{
				mailboxId,
				emailId: z.string().describe("The email ID to delete"),
			},
			async ({ mailboxId, emailId }, extra) => asCaller(extra, (ctx) => toolDeleteEmail(ctx, mailboxId, emailId)),
		);

		// ── send_draft ─────────────────────────────────────────────
		this.server.tool(
			"send_draft",
			`Send a draft that is already saved. ${SEND_POLICY_NOTE}`,
			{
				mailboxId,
				draftId: z.string().describe("The ID of the draft to send"),
			},
			async ({ mailboxId, draftId }, extra) => asCaller(extra, (ctx) => toolSendDraft(ctx, mailboxId, draftId)),
		);

		// ── send_reply ─────────────────────────────────────────────
		this.server.tool(
			"send_reply",
			`Send a reply to an email. Only call after drafting and getting confirmation. ${SEND_POLICY_NOTE}`,
			{
				mailboxId,
				originalEmailId: z
					.string()
					.describe("The ID of the email being replied to"),
				to: z.string().email().describe("Recipient email address"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the reply"),
			},
			async ({ mailboxId, originalEmailId, to, subject, bodyHtml }, extra) =>
				asCaller(extra, (ctx) => toolSendReply(ctx, mailboxId, { originalEmailId, to, subject, bodyHtml })),
		);

		// ── send_email ─────────────────────────────────────────────
		this.server.tool(
			"send_email",
			`Send a new email (not a reply). Only call after getting confirmation. ${SEND_POLICY_NOTE}`,
			{
				mailboxId,
				to: z.string().email().describe("Recipient email address"),
				subject: z.string().describe("Subject line"),
				bodyHtml: z.string().describe("The HTML body of the email"),
			},
			async ({ mailboxId, to, subject, bodyHtml }, extra) =>
				asCaller(extra, (ctx) => toolSendEmail(ctx, mailboxId, { to, subject, bodyHtml })),
		);

		// ── mark_email_read ────────────────────────────────────────
		this.server.tool(
			"mark_email_read",
			"Mark an email as read or unread.",
			{
				mailboxId,
				emailId: z.string().describe("The email ID"),
				read: z.boolean().describe("true to mark as read, false for unread"),
			},
			async ({ mailboxId, emailId, read }, extra) =>
				asCaller(extra, (ctx) => toolMarkEmailRead(ctx, mailboxId, emailId, read)),
		);

		// ── move_email ─────────────────────────────────────────────
		this.server.tool(
			"move_email",
			"Move an email to a different folder (inbox, sent, draft, archive, trash).",
			{
				mailboxId,
				emailId: z.string().describe("The email ID"),
				folderId: z
					.string()
					.describe(MOVE_FOLDER_TOOL_DESCRIPTION),
			},
			async ({ mailboxId, emailId, folderId }, extra) =>
				asCaller(extra, (ctx) => toolMoveEmail(ctx, mailboxId, emailId, folderId)),
		);
	}
}
