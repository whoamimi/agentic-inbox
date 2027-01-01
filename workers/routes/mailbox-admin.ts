// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Managing one mailbox: its addresses, who else can use it, what its agents may
 * do, the requests they have made, and the record of what it sent.
 */

import { Hono } from "hono";
import { z } from "zod";
import { decideApproval, listApprovals } from "../lib/approvals";
import { audit } from "../lib/audit";
import { AppError, AuthorizationError } from "../lib/errors";
import { listEvents } from "../lib/events";
import { addAlias, removeAlias, setPrimaryAlias, setSuspended, updatePolicy } from "../lib/lifecycle";
import { mailbox, type MailboxContext } from "../lib/mailbox";
import { listAliases } from "../lib/mailbox-store";
import { CAPABILITIES, parseCapabilities, principalLabel } from "../lib/principal";
import { updateTeam } from "../lib/team";

const BASE = "/api/v1/mailboxes/:mailboxId";

export const mailboxAdminRoutes = new Hono<MailboxContext>();

// ── Addresses ──────────────────────────────────────────────────────

const AddressBody = z.object({ address: z.string().trim().email().max(254) });

mailboxAdminRoutes.get(`${BASE}/aliases`, mailbox("read"), async (c) => {
	return c.json(await listAliases(c.env, c.var.mailbox.id));
});

mailboxAdminRoutes.post(`${BASE}/aliases`, mailbox("manage"), async (c) => {
	const { address } = AddressBody.parse(await c.req.json());
	await addAlias(c.env, c.var.mailbox, address);
	await audit(c.env, c.var.principal, { action: "alias.add", target: c.var.mailbox.id, outcome: "ok", detail: address });
	return c.json(await listAliases(c.env, c.var.mailbox.id), 201);
});

mailboxAdminRoutes.put(`${BASE}/aliases/primary`, mailbox("manage"), async (c) => {
	const { address } = AddressBody.parse(await c.req.json());
	await setPrimaryAlias(c.env, c.var.mailbox, address);
	await audit(c.env, c.var.principal, { action: "alias.primary", target: c.var.mailbox.id, outcome: "ok", detail: address });
	return c.json(await listAliases(c.env, c.var.mailbox.id));
});

mailboxAdminRoutes.delete(`${BASE}/aliases/:address`, mailbox("manage"), async (c) => {
	const address = c.req.param("address");
	await removeAlias(c.env, c.var.mailbox, address);
	await audit(c.env, c.var.principal, { action: "alias.remove", target: c.var.mailbox.id, outcome: "ok", detail: address });
	return c.json(await listAliases(c.env, c.var.mailbox.id));
});

// ── Agent policy and suspension ────────────────────────────────────

const Decision = z.enum(["approve", "allow", "deny"]);
const PolicyBody = z.object({ agentSend: Decision, agentDelete: Decision, autoDraft: z.boolean() });

mailboxAdminRoutes.put(`${BASE}/policy`, mailbox("manage"), async (c) => {
	const policy = PolicyBody.parse(await c.req.json());
	await updatePolicy(c.env, c.var.mailbox.id, policy);
	await audit(c.env, c.var.principal, {
		action: "mailbox.policy",
		target: c.var.mailbox.id,
		outcome: "ok",
		detail: JSON.stringify(policy),
	});
	return c.json(policy);
});

mailboxAdminRoutes.put(`${BASE}/team`, mailbox("manage"), async (c) => {
	const team = z
		.object({ agentRole: z.string().trim().max(500), reportsTo: z.string().min(1).nullable() })
		.parse(await c.req.json());
	await updateTeam(c.env, c.var.principal, c.var.mailbox, team);
	await audit(c.env, c.var.principal, {
		action: "mailbox.team",
		target: c.var.mailbox.id,
		outcome: "ok",
		detail: `reports to ${team.reportsTo ?? "a person"}`,
	});
	return c.json({ status: "ok" });
});

mailboxAdminRoutes.get(`${BASE}/events`, mailbox("read"), async (c) => {
	return c.json(await listEvents(c.env, c.var.mailbox.id));
});

mailboxAdminRoutes.put(`${BASE}/status`, mailbox("manage"), async (c) => {
	const { status } = z.object({ status: z.enum(["active", "suspended"]) }).parse(await c.req.json());
	await setSuspended(c.env, c.var.mailbox.id, status === "suspended");
	await audit(c.env, c.var.principal, { action: `mailbox.${status}`, target: c.var.mailbox.id, outcome: "ok" });
	return c.json({ status });
});

// ── Sharing ────────────────────────────────────────────────────────

mailboxAdminRoutes.get(`${BASE}/grants`, mailbox("manage"), async (c) => {
	const { results } = await c.env.IDENTITY_DB.prepare(
		`SELECT g.user_id, g.capabilities, u.email, u.name FROM mailbox_grants g
		 JOIN users u ON u.id = g.user_id WHERE g.mailbox_id = ? ORDER BY u.email`,
	)
		.bind(c.var.mailbox.id)
		.all<{ user_id: string; capabilities: string; email: string; name: string }>();
	return c.json(
		results.map((r) => ({
			userId: r.user_id,
			email: r.email,
			name: r.name,
			capabilities: parseCapabilities(r.capabilities),
		})),
	);
});

mailboxAdminRoutes.put(`${BASE}/grants`, mailbox("manage"), async (c) => {
	const body = z
		.object({ email: z.string().trim().email(), capabilities: z.array(z.enum(CAPABILITIES)) })
		.parse(await c.req.json());
	const { mailbox: m, principal } = c.var;
	const capabilities = CAPABILITIES.filter((cap) => cap === "read" || body.capabilities.includes(cap));
	const beyond = capabilities.find((cap) => !m.capabilities.includes(cap));
	if (beyond) throw new AuthorizationError(403, `You cannot give the "${beyond}" permission without having it`);

	// Only people in the same organization can be given access.
	const { results } = await c.env.IDENTITY_DB.prepare(
		"SELECT id FROM users WHERE tenant_id = ? AND email = ? AND status = 'active'",
	)
		.bind(m.tenantId, body.email.toLowerCase())
		.all<{ id: string }>();
	if (results.length === 0) {
		throw new AppError(404, "Nobody in your organization has signed in with that address");
	}
	const now = Date.now();
	// The same address can belong to more than one identity provider account.
	await c.env.IDENTITY_DB.batch(
		results.map(({ id }) =>
			c.env.IDENTITY_DB.prepare(
				`INSERT INTO mailbox_grants (mailbox_id, user_id, capabilities, granted_by, created_at) VALUES (?, ?, ?, ?, ?)
				 ON CONFLICT(mailbox_id, user_id) DO UPDATE SET
					capabilities = excluded.capabilities, granted_by = excluded.granted_by, created_at = excluded.created_at`,
			).bind(m.id, id, capabilities.join(","), principalLabel(principal), now),
		),
	);
	await audit(c.env, principal, {
		action: "grant.set",
		target: m.id,
		outcome: "ok",
		detail: `${body.email.toLowerCase()}: ${capabilities.join(",")}`,
	});
	return c.json({ status: "ok", capabilities });
});

mailboxAdminRoutes.delete(`${BASE}/grants/:userId`, mailbox("manage"), async (c) => {
	const userId = c.req.param("userId");
	await c.env.IDENTITY_DB.prepare("DELETE FROM mailbox_grants WHERE mailbox_id = ? AND user_id = ?")
		.bind(c.var.mailbox.id, userId)
		.run();
	await audit(c.env, c.var.principal, { action: "grant.remove", target: c.var.mailbox.id, outcome: "ok", detail: userId });
	return c.body(null, 204);
});

// ── Approvals ──────────────────────────────────────────────────────

mailboxAdminRoutes.get(`${BASE}/approvals`, mailbox("read"), async (c) => {
	return c.json(await listApprovals(c.env, c.var.mailbox.id));
});

mailboxAdminRoutes.post(`${BASE}/approvals/:approvalId/:decision{approve|reject}`, mailbox("read"), async (c) => {
	const { approvalId, decision } = c.req.param();
	const approve = decision === "approve";
	return c.json(await decideApproval(c.env, c.var.principal, c.var.mailbox.id, approvalId, approve));
});

// ── Delivery receipts ──────────────────────────────────────────────

mailboxAdminRoutes.get(`${BASE}/receipts`, mailbox("read"), async (c) => {
	const { results } = await c.env.IDENTITY_DB.prepare(
		`SELECT id, email_id AS emailId, principal, from_address AS "from", recipients, status,
			provider_message_id AS providerMessageId, error_code AS errorCode, error,
			created_at AS createdAt, updated_at AS updatedAt
		 FROM delivery_receipts WHERE mailbox_id = ? ORDER BY created_at DESC LIMIT 50`,
	)
		.bind(c.var.mailbox.id)
		.all<{ recipients: string }>();
	return c.json(results.map((r) => ({ ...r, recipients: JSON.parse(r.recipients) })));
});
