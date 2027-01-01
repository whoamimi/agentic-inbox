// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Managing an organization (tenant): its members, its domains, the agents
 * connected to it, and its audit log.
 */

import { Hono } from "hono";
import { z } from "zod";
import { audit } from "../lib/audit";
import { requireTenantAdmin } from "../lib/authz";
import { claimDomain, listTenantDomains, releaseDomain, verifyDomain } from "../lib/domains";
import { AppError, AuthorizationError } from "../lib/errors";
import type { MailboxContext } from "../lib/mailbox";
import { isTenantAdmin } from "../lib/principal";
import { revokeAgent } from "../oauth";

export const orgRoutes = new Hono<MailboxContext>();

// ── Members ────────────────────────────────────────────────────────

orgRoutes.get("/api/v1/members", async (c) => {
	requireTenantAdmin(c.var.principal);
	const { results } = await c.env.IDENTITY_DB.prepare(
		"SELECT id, email, name, role, status, created_at AS createdAt FROM users WHERE tenant_id = ? ORDER BY email",
	)
		.bind(c.var.principal.tenantId)
		.all();
	return c.json(results);
});

orgRoutes.put("/api/v1/members/:userId", async (c) => {
	const { principal } = c.var;
	if (principal.role !== "owner") throw new AuthorizationError(403, "Only an owner can change members");
	const userId = c.req.param("userId");
	const body = z
		.object({ role: z.enum(["owner", "admin", "member"]), status: z.enum(["active", "disabled"]) })
		.parse(await c.req.json());
	// The condition keeps at least one active owner, whoever is being changed.
	const res = await c.env.IDENTITY_DB.prepare(
		`UPDATE users SET role = ?1, status = ?2 WHERE id = ?3 AND tenant_id = ?4
		 AND ((?1 = 'owner' AND ?2 = 'active') OR EXISTS (
			SELECT 1 FROM users o WHERE o.tenant_id = ?4 AND o.role = 'owner' AND o.status = 'active' AND o.id != ?3))`,
	)
		.bind(body.role, body.status, userId, principal.tenantId)
		.run();
	if (res.meta.changes === 0) throw new AppError(409, "No such member, or they are the only active owner");
	if (body.status === "disabled") {
		await c.env.IDENTITY_DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(userId).run();
	}
	await audit(c.env, principal, {
		action: "member.update",
		target: userId,
		outcome: "ok",
		detail: `${body.role}, ${body.status}`,
	});
	return c.json({ status: "ok" });
});

// ── Domains ────────────────────────────────────────────────────────

orgRoutes.get("/api/v1/domains", async (c) => {
	return c.json(await listTenantDomains(c.env, c.var.principal.tenantId));
});

orgRoutes.post("/api/v1/domains", async (c) => {
	requireTenantAdmin(c.var.principal);
	const { domain } = z.object({ domain: z.string().max(260) }).parse(await c.req.json());
	return c.json(await claimDomain(c.env, c.var.principal.tenantId, domain), 201);
});

orgRoutes.post("/api/v1/domains/:domain/verify", async (c) => {
	requireTenantAdmin(c.var.principal);
	const domain = await verifyDomain(c.env, c.var.principal.tenantId, c.req.param("domain"));
	await audit(c.env, c.var.principal, { action: "domain.verify", target: domain.domain, outcome: "ok" });
	return c.json(domain);
});

orgRoutes.delete("/api/v1/domains/:domain", async (c) => {
	requireTenantAdmin(c.var.principal);
	const domain = c.req.param("domain");
	await releaseDomain(c.env, c.var.principal.tenantId, domain);
	await audit(c.env, c.var.principal, { action: "domain.release", target: domain, outcome: "ok" });
	return c.body(null, 204);
});

// ── Connected agents ───────────────────────────────────────────────

orgRoutes.get("/api/v1/agents", async (c) => {
	const { principal } = c.var;
	const { results } = await c.env.IDENTITY_DB.prepare(
		`SELECT a.id, a.name, a.scopes, a.created_at AS createdAt, u.email AS userEmail,
			(SELECT group_concat(al.address, ', ') FROM agent_mailboxes am
			 JOIN mailbox_aliases al ON al.mailbox_id = am.mailbox_id AND al.is_primary = 1 AND al.status = 'active'
			 WHERE am.agent_id = a.id) AS mailboxes
		 FROM agents a JOIN users u ON u.id = a.user_id
		 WHERE a.tenant_id = ? AND a.revoked_at IS NULL AND (? OR a.user_id = ?) ORDER BY a.created_at DESC`,
	)
		.bind(principal.tenantId, isTenantAdmin(principal) ? 1 : 0, principal.userId)
		.all<{ scopes: string; mailboxes: string | null }>();
	return c.json(results.map((r) => ({ ...r, scopes: r.scopes.split(" "), mailboxes: r.mailboxes ?? "" })));
});

orgRoutes.delete("/api/v1/agents/:agentId", async (c) => {
	const { principal } = c.var;
	const agent = await c.env.IDENTITY_DB.prepare("SELECT id, user_id, name FROM agents WHERE id = ? AND tenant_id = ?")
		.bind(c.req.param("agentId"), principal.tenantId)
		.first<{ id: string; user_id: string; name: string }>();
	if (!agent || (agent.user_id !== principal.userId && !isTenantAdmin(principal))) {
		throw new AppError(404, "Agent not found");
	}
	await revokeAgent(c.env, new URL(c.req.url).origin, agent.id, agent.user_id);
	await audit(c.env, principal, { action: "agent.revoke", target: agent.id, outcome: "ok", detail: agent.name });
	return c.body(null, 204);
});

// ── Audit log ──────────────────────────────────────────────────────

orgRoutes.get("/api/v1/audit", async (c) => {
	requireTenantAdmin(c.var.principal);
	const { results } = await c.env.IDENTITY_DB.prepare(
		`SELECT id, principal, action, target, outcome, detail, created_at AS createdAt
		 FROM audit_log WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 100`,
	)
		.bind(c.var.principal.tenantId)
		.all();
	return c.json(results);
});
