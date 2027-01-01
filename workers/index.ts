// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { type Context, Hono } from "hono";
import { z } from "zod";
import { deleteLegacyFiles, readAttachment } from "./lib/attachments";
import { audit } from "./lib/audit";
import { listAuthorizedMailboxes, type AuthorizedMailbox } from "./lib/authz";
import { configuredAddresses, usableDomains } from "./lib/domains";
import { AuthorizationError, handleError } from "./lib/errors";
import {
	beginDeletion,
	createMailbox,
	finishDeletion,
	MAX_DISPOSABLE_MS,
	MIN_DISPOSABLE_MS,
	updateSettings,
} from "./lib/lifecycle";
import { deleteEmail, isDraft } from "./lib/mail-actions";
import { mailbox, type MailboxContext } from "./lib/mailbox";
import { type Alias, listAliases } from "./lib/mailbox-store";
import { CAPABILITIES, isTenantAdmin, PLATFORM_TENANT_ID } from "./lib/principal";
import type { EmailFull } from "./lib/schemas";
import { mailboxAdminRoutes } from "./routes/mailbox-admin";
import { orgRoutes } from "./routes/org";
import { handleReplyEmail, handleForwardEmail, handleSendEmail } from "./routes/reply-forward";
import { Folders } from "../shared/folders";

type AppContext = Context<MailboxContext>;

// -- Request body schemas (kept for validation) ---------------------

// Settings are stored as given. The agent's security rules are kept apart from
// agentSystemPrompt, so a custom prompt cannot remove them.
const Settings = z
	.record(z.any())
	.refine((s) => JSON.stringify(s).length <= 64 * 1024, "Settings are too large");

const CreateMailboxBody = z
	.object({
		email: z.string().email().max(254),
		name: z.string().min(1).max(200),
		settings: Settings.optional(),
		kind: z.enum(["standard", "disposable"]).default("standard"),
		/** How long a disposable mailbox lives. */
		ttlSeconds: z
			.number()
			.int()
			.min(MIN_DISPOSABLE_MS / 1000)
			.max(MAX_DISPOSABLE_MS / 1000)
			.optional(),
	})
	.refine((b) => (b.kind === "disposable") === (b.ttlSeconds !== undefined), {
		message: "ttlSeconds is required for disposable mailboxes, and only for those",
	});

const DraftBody = z.object({
	to: z.string().optional(),
	cc: z.string().optional(),
	bcc: z.string().optional(),
	subject: z.string().optional(),
	body: z.string(),
	in_reply_to: z.string().optional(),
	thread_id: z.string().optional(),
	draft_id: z.string().optional(),
});

// -- Helpers --------------------------------------------------------

function slugify(text: string) { // can return "" for non-alphanumeric input
	return text.toString().toLowerCase()
		.replace(/\s+/g, "-").replace(/[^\w-]+/g, "")
		.replace(/--+/g, "-").replace(/^-+/, "").replace(/-+$/, "");
}

function intQuery(c: AppContext, key: string): number | undefined {
	const v = c.req.query(key);
	if (!v) return undefined;
	const n = Number(v);
	return Number.isNaN(n) ? undefined : n;
}

function boolQuery(c: AppContext, key: string): boolean | undefined {
	const v = c.req.query(key);
	if (v === undefined || v === "") return undefined;
	return v === "true" || v === "1";
}

function toMailboxResponse(m: AuthorizedMailbox, aliases?: Alias[]) {
	return {
		id: m.id,
		email: m.email,
		name: typeof m.settings.fromName === "string" && m.settings.fromName ? m.settings.fromName : m.email,
		kind: m.kind,
		status: m.status,
		expiresAt: m.expiresAt,
		capabilities: m.capabilities,
		policy: m.policy,
		reportsTo: m.reportsTo,
		agentRole: m.agentRole,
		...(aliases ? { aliases } : {}),
	};
}

// -- App ------------------------------------------------------------

/**
 * The REST API. It expects `c.var.principal` to be set: app.ts authenticates
 * every request before it gets here. Each mailbox route then names the
 * permissions it needs with `mailbox(...)`.
 */
const app = new Hono<MailboxContext>();
app.onError(handleError);

// -- Config ---------------------------------------------------------

app.get("/api/v1/me", (c) => {
	const { userId, email, name, role, tenantId, via } = c.var.principal;
	return c.json({ id: userId, email, name, role, tenantId, via, isAdmin: isTenantAdmin(c.var.principal) });
});

app.get("/api/v1/config", async (c) => {
	const { principal } = c.var;
	return c.json({
		domains: await usableDomains(c.env, principal.tenantId),
		// The operator's own address list is no business of other tenants.
		emailAddresses: principal.tenantId === PLATFORM_TENANT_ID ? configuredAddresses(c.env) : [],
	});
});

// -- Mailboxes ------------------------------------------------------

app.get("/api/v1/mailboxes", async (c) => {
	const mailboxes = await listAuthorizedMailboxes(c.env, c.var.principal);
	return c.json(mailboxes.map((m) => toMailboxResponse(m)));
});

app.post("/api/v1/mailboxes", async (c) => {
	const { principal } = c.var;
	const body = CreateMailboxBody.parse(await c.req.json());
	const created = await createMailbox(c.env, principal, {
		email: body.email,
		name: body.name,
		settings: body.settings,
		kind: body.kind,
		ttlMs: body.ttlSeconds && body.ttlSeconds * 1000,
	});
	await audit(c.env, principal, { action: "mailbox.create", target: created.id, outcome: "ok", detail: created.email });
	return c.json({ ...toMailboxResponse({ ...created, capabilities: CAPABILITIES }), settings: created.settings }, 201);
});

app.get("/api/v1/mailboxes/:mailboxId", mailbox("read"), async (c) => {
	const m = c.var.mailbox;
	return c.json({ ...toMailboxResponse(m, await listAliases(c.env, m.id)), settings: m.settings });
});

app.put("/api/v1/mailboxes/:mailboxId", mailbox("manage"), async (c) => {
	const { settings } = z.object({ settings: Settings }).parse(await c.req.json());
	const m = { ...c.var.mailbox, settings };
	await updateSettings(c.env, m.id, settings);
	await audit(c.env, c.var.principal, { action: "mailbox.settings", target: m.id, outcome: "ok" });
	return c.json({ ...toMailboxResponse(m, await listAliases(c.env, m.id)), settings });
});

app.delete("/api/v1/mailboxes/:mailboxId", mailbox("manage"), async (c) => {
	const { id, email } = c.var.mailbox;
	// Access and delivery stop here. Erasing the data can take a while, so it
	// continues after the response, and the cron trigger picks it up if cut off.
	await beginDeletion(c.env, id);
	await audit(c.env, c.var.principal, { action: "mailbox.delete", target: id, outcome: "ok", detail: email });
	c.executionCtx.waitUntil(
		finishDeletion(c.env, id).catch((e) => console.error(`Deleting mailbox ${id} failed, will retry:`, (e as Error).message)),
	);
	return c.json({ id, status: "deleting" }, 202);
});

app.route("/", mailboxAdminRoutes);
app.route("/", orgRoutes);

// -- Emails ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/emails", mailbox("read"), async (c: AppContext) => {
	const folder = c.req.query("folder");
	const thread_id = c.req.query("thread_id");
	const threaded = boolQuery(c, "threaded");
	const page = intQuery(c, "page");
	const limit = intQuery(c, "limit");
	const sortColumn = c.req.query("sortColumn") as any;
	const sortDirection = c.req.query("sortDirection") as "ASC" | "DESC" | undefined;
	const stub = c.var.mailboxStub;

	if (threaded && folder) {
		const emails = await (stub as any).getThreadedEmails({ folder, page, limit });
		const totalCount = await (stub as any).countThreadedEmails(folder);
		return c.json({ emails, totalCount });
	}
	const emails = await stub.getEmails({ folder, thread_id, page, limit, sortColumn, sortDirection });
	if (folder) {
		const totalCount = await stub.countEmails({ folder, thread_id });
		return c.json({ emails, totalCount });
	}
	return c.json(emails);
});

app.post("/api/v1/mailboxes/:mailboxId/emails", mailbox("send"), handleSendEmail);

app.post("/api/v1/mailboxes/:mailboxId/drafts", mailbox("draft"), async (c: AppContext) => {
	const { to, cc, bcc, subject, body, in_reply_to, thread_id, draft_id } = DraftBody.parse(await c.req.json());
	const { mailbox: m, mailboxStub: stub } = c.var;
	const messageId = crypto.randomUUID();
	const now = new Date().toISOString();
	await stub.createEmail(Folders.DRAFT, {
		id: messageId, subject: subject || "", sender: m.email,
		recipient: (to || "").toLowerCase(), cc: cc?.toLowerCase() || null, bcc: bcc?.toLowerCase() || null,
		date: now, body, in_reply_to: in_reply_to || null, email_references: null,
		thread_id: thread_id || in_reply_to || messageId,
	}, []);
	// Replace the old version only once the new one is safe, and only if it
	// really is a draft: this route must not become a way to delete mail.
	if (draft_id && isDraft((await stub.getEmail(draft_id)) as EmailFull | null)) {
		await deleteEmail(c.env, m, stub, draft_id);
	}
	return c.json({ id: messageId, status: "draft", subject: subject || "", recipient: to || "", date: now }, 201);
});

app.get("/api/v1/mailboxes/:mailboxId/emails/:id", mailbox("read"), async (c: AppContext) => {
	const email = await c.var.mailboxStub.getEmail(c.req.param("id")!);
	if (!email) return c.json({ error: "Email not found" }, 404);
	return new Response(JSON.stringify(email), {
		headers: { "Content-Type": "application/json" },
	});
});

app.put("/api/v1/mailboxes/:mailboxId/emails/:id", mailbox("organize"), async (c: AppContext) => {
	const { read, starred } = (await c.req.json()) as { read?: boolean; starred?: boolean };
	const email = await c.var.mailboxStub.updateEmail(c.req.param("id")!, { read, starred });
	return email ? c.json(email) : c.json({ error: "Email not found" }, 404);
});

app.delete("/api/v1/mailboxes/:mailboxId/emails/:id", mailbox("read"), async (c: AppContext) => {
	const id = c.req.param("id")!;
	const { mailbox: m, mailboxStub: stub } = c.var;
	const email = (await stub.getEmail(id)) as EmailFull | null;
	if (!email) return c.json({ error: "Not found" }, 404);
	const needed = isDraft(email) ? "draft" : "delete";
	if (!m.capabilities.includes(needed)) {
		throw new AuthorizationError(403, `This requires the "${needed}" permission on the mailbox`);
	}
	await deleteEmail(c.env, m, stub, id);
	return c.body(null, 204);
});

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/move", mailbox("organize"), async (c: AppContext) => {
	const { folderId } = (await c.req.json()) as { folderId: string };
	const success = await c.var.mailboxStub.moveEmail(c.req.param("id")!, folderId);
	return success ? c.json({ status: "moved" }) : c.json({ error: "Folder not found" }, 400);
});

// -- Threads --------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/threads/:threadId", mailbox("read"), async (c: AppContext) => {
	return c.json(await (c.var.mailboxStub as any).getThreadEmails(c.req.param("threadId")!));
});

app.post("/api/v1/mailboxes/:mailboxId/threads/:threadId/read", mailbox("organize"), async (c: AppContext) => {
	await c.var.mailboxStub.markThreadRead(c.req.param("threadId")!);
	return c.json({ status: "marked_read" });
});

// -- Reply / Forward ------------------------------------------------

app.post("/api/v1/mailboxes/:mailboxId/emails/:id/reply", mailbox("send"), handleReplyEmail);
app.post("/api/v1/mailboxes/:mailboxId/emails/:id/forward", mailbox("send"), handleForwardEmail);

// -- Folders --------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/folders", mailbox("read"), async (c: AppContext) => c.json(await c.var.mailboxStub.getFolders()));

app.post("/api/v1/mailboxes/:mailboxId/folders", mailbox("organize"), async (c: AppContext) => {
	const { name } = (await c.req.json()) as { name: string };
	const slug = slugify(name);
	if (!slug) return c.json({ error: "Folder name must contain alphanumeric characters" }, 400);
	const f = await c.var.mailboxStub.createFolder(slug, name);
	return f ? c.json(f, 201) : c.json({ error: "Folder with this name already exists" }, 409);
});

app.put("/api/v1/mailboxes/:mailboxId/folders/:id", mailbox("organize"), async (c: AppContext) => {
	const { name } = (await c.req.json()) as { name: string };
	const f = await c.var.mailboxStub.updateFolder(c.req.param("id")!, name);
	return f ? c.json(f) : c.json({ error: "Folder not found" }, 404);
});

// Deleting a folder deletes the mail in it.
app.delete("/api/v1/mailboxes/:mailboxId/folders/:id", mailbox("organize", "delete"), async (c: AppContext) => {
	const attachments = await c.var.mailboxStub.deleteFolder(c.req.param("id")!);
	if (!attachments) return c.json({ error: "Folder not found or cannot be deleted" }, 400);
	await deleteLegacyFiles(c.env, c.var.mailbox, attachments);
	return c.body(null, 204);
});

// -- Search ---------------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/search", mailbox("read"), async (c: AppContext) => {
	const searchOpts: Record<string, unknown> = {
		query: c.req.query("query") || "", folder: c.req.query("folder"), from: c.req.query("from"),
		to: c.req.query("to"), subject: c.req.query("subject"), date_start: c.req.query("date_start"),
		date_end: c.req.query("date_end"), is_read: boolQuery(c, "is_read"),
		is_starred: boolQuery(c, "is_starred"), has_attachment: boolQuery(c, "has_attachment"),
	};
	const stub = c.var.mailboxStub as any;
	const emails = await stub.searchEmails({ ...searchOpts, page: intQuery(c, "page"), limit: intQuery(c, "limit") });
	const totalCount = await stub.countSearchResults(searchOpts);
	return c.json({ emails, totalCount });
});

// -- Attachments ----------------------------------------------------

app.get("/api/v1/mailboxes/:mailboxId/emails/:emailId/attachments/:attachmentId", mailbox("read"), async (c: AppContext) => {
	const emailId = c.req.param("emailId")!;
	const attachmentId = c.req.param("attachmentId")!;
	const attachment = await c.var.mailboxStub.getAttachment(attachmentId);
	if (!attachment) return c.json({ error: "Attachment not found" }, 404);
	if (attachment.email_id !== emailId) return c.json({ error: "Attachment not found" }, 404);
	const content = await readAttachment(c.env, c.var.mailbox, c.var.mailboxStub, attachment);
	if (!content) return c.json({ error: "Attachment file not found" }, 404);
	const headers = new Headers();
	headers.set("Content-Type", attachment.mimetype);
	// The type comes from the sender. Keep browsers from guessing another one.
	headers.set("X-Content-Type-Options", "nosniff");
	const sanitized = attachment.filename.replace(/[\x00-\x1f"\\]/g, "_");
	headers.set("Content-Disposition", `attachment; filename="${sanitized}"; filename*=UTF-8''${encodeURIComponent(attachment.filename)}`);
	return new Response(content, { headers });
});

export { app };
