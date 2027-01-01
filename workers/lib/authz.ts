// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * The one place that decides who may do what to a mailbox.
 *
 * The REST API, the MCP server, the built-in agent and approvals all call
 * authorizeMailbox(). It reads current state on every call, so removing a
 * grant, disabling a user or revoking an agent takes effect immediately.
 */

import type { Env } from "../types";
import { AuthorizationError } from "./errors";
import { getMailboxByRef, isUsable, listTenantMailboxes, type MailboxRecord } from "./mailbox-store";
import {
	CAPABILITIES,
	isTenantAdmin,
	parseCapabilities,
	scopesToCapabilities,
	type AgentCapability,
	type Capability,
	type MailboxAgentPrincipal,
	type OAuthAgentPrincipal,
	type Principal,
	type Role,
	type UserPrincipal,
} from "./principal";

export interface AuthorizedMailbox extends MailboxRecord {
	/** Everything this principal may do with this mailbox. */
	capabilities: readonly Capability[];
}

const NOT_FOUND = "Mailbox not found";

async function userCapabilities(
	env: Env,
	user: UserPrincipal,
	mailbox: MailboxRecord,
): Promise<readonly Capability[]> {
	if (mailbox.tenantId !== user.tenantId) return [];
	if (isTenantAdmin(user) || mailbox.ownerUserId === user.userId) return CAPABILITIES;
	const grant = await env.IDENTITY_DB.prepare(
		"SELECT capabilities FROM mailbox_grants WHERE mailbox_id = ? AND user_id = ?",
	)
		.bind(mailbox.id, user.userId)
		.first<{ capabilities: string }>();
	return grant ? parseCapabilities(grant.capabilities) : [];
}

/** Everything `principal` may do with `mailbox`. Empty means it is invisible. */
export async function getCapabilities(
	env: Env,
	principal: Principal,
	mailbox: MailboxRecord,
): Promise<readonly Capability[]> {
	if (mailbox.tenantId !== principal.tenantId) return [];
	if (principal.type === "user") return userCapabilities(env, principal, mailbox);
	if (!principal.mailboxIds.includes(mailbox.id)) return [];
	if (principal.kind === "mailbox") return principal.capabilities;
	// An OAuth agent is limited by its scopes and by what its user can do now.
	const user = await userCapabilities(env, principal.user, mailbox);
	return principal.capabilities.filter((c) => user.includes(c));
}

/**
 * Resolve a mailbox by id or address and check that `principal` may use it.
 *
 * @throws AuthorizationError 404 if the principal cannot see the mailbox,
 *   403 if it can see it but lacks a required capability or it is suspended.
 */
export async function authorizeMailbox(
	env: Env,
	principal: Principal,
	ref: string,
	...required: Capability[]
): Promise<AuthorizedMailbox> {
	const mailbox = await getMailboxByRef(env, ref);
	if (!mailbox || mailbox.status === "deleting" || mailbox.status === "deleted") {
		throw new AuthorizationError(404, NOT_FOUND);
	}
	const capabilities = await getCapabilities(env, principal, mailbox);
	if (capabilities.length === 0) throw new AuthorizationError(404, NOT_FOUND);

	// Someone who manages a suspended mailbox can still manage it, so they can
	// resume or delete it. Nothing else works until then.
	if (!isUsable(mailbox) && !(required.length === 1 && required[0] === "manage")) {
		throw new AuthorizationError(403, "This mailbox is suspended or has expired");
	}
	const missing = required.find((c) => !capabilities.includes(c));
	if (missing) throw new AuthorizationError(403, `This requires the "${missing}" permission on the mailbox`);
	return { ...mailbox, capabilities };
}

/** The mailboxes `principal` can see, with what it may do in each. */
export async function listAuthorizedMailboxes(env: Env, principal: Principal): Promise<AuthorizedMailbox[]> {
	const visible: AuthorizedMailbox[] = [];
	for (const mailbox of await listTenantMailboxes(env, principal.tenantId)) {
		const capabilities = await getCapabilities(env, principal, mailbox);
		if (capabilities.length > 0) visible.push({ ...mailbox, capabilities });
	}
	return visible;
}

export function requireTenantAdmin(user: UserPrincipal): void {
	if (!isTenantAdmin(user)) throw new AuthorizationError(403, "This requires an administrator");
}

// ── Loading principals ─────────────────────────────────────────────

/** Load a user who is allowed to act now, or null if disabled or suspended. */
export async function loadUser(
	env: Env,
	userId: string,
	via: UserPrincipal["via"],
): Promise<UserPrincipal | null> {
	const row = await env.IDENTITY_DB.prepare(
		`SELECT u.id, u.tenant_id, u.role, u.email, u.name
		 FROM users u JOIN tenants t ON t.id = u.tenant_id
		 WHERE u.id = ? AND u.status = 'active' AND t.status = 'active'`,
	)
		.bind(userId)
		.first<{ id: string; tenant_id: string; role: Role; email: string; name: string }>();
	return row && {
		type: "user",
		userId: row.id,
		tenantId: row.tenant_id,
		role: row.role,
		email: row.email,
		name: row.name,
		via,
	};
}

/**
 * Load an OAuth agent. `tokenScopes` are the scopes of the presented token,
 * which may be narrower than what the user consented to, never wider.
 */
export async function loadOAuthAgent(
	env: Env,
	agentId: string,
	tokenScopes: readonly string[],
): Promise<OAuthAgentPrincipal | null> {
	const row = await env.IDENTITY_DB.prepare(
		"SELECT id, tenant_id, user_id, name, scopes FROM agents WHERE id = ? AND revoked_at IS NULL",
	)
		.bind(agentId)
		.first<{ id: string; tenant_id: string; user_id: string; name: string; scopes: string }>();
	if (!row) return null;
	const user = await loadUser(env, row.user_id, "internal");
	if (!user || user.tenantId !== row.tenant_id) return null;

	const { results } = await env.IDENTITY_DB.prepare("SELECT mailbox_id FROM agent_mailboxes WHERE agent_id = ?")
		.bind(agentId)
		.all<{ mailbox_id: string }>();
	const consented = scopesToCapabilities(row.scopes.split(" "));
	const presented = scopesToCapabilities(tokenScopes);
	return {
		type: "agent",
		kind: "oauth",
		agentId: row.id,
		name: row.name,
		tenantId: row.tenant_id,
		user,
		capabilities: consented.filter((c) => presented.includes(c)),
		mailboxIds: results.map((r) => r.mailbox_id),
	};
}

const MAILBOX_AGENT_CAPABILITIES: readonly AgentCapability[] = ["read", "draft", "organize", "send"];

/**
 * The assistant that lives in `mailbox` and can touch nothing else.
 *
 * @param limit - What it may do at most. In a chat this is what the person
 *   chatting may do, so nobody can use the assistant to go beyond their access.
 */
export function mailboxAgent(mailbox: MailboxRecord, limit: readonly Capability[]): MailboxAgentPrincipal {
	return {
		type: "agent",
		kind: "mailbox",
		agentId: `assistant-${mailbox.id}`,
		name: "Mailbox assistant",
		tenantId: mailbox.tenantId,
		capabilities: MAILBOX_AGENT_CAPABILITIES.filter((c) => limit.includes(c)),
		mailboxIds: [mailbox.id],
	};
}
