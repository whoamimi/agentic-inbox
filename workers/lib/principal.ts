// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Who is acting, and the vocabulary of what they can do.
 *
 * Every mailbox operation takes a Principal. There are two kinds: a person, and
 * an agent working for a person or for a mailbox. An agent can never do more
 * than the person or mailbox behind it.
 */

export const PLATFORM_TENANT_ID = "tenant_platform";

/** What a principal can do with one mailbox. */
export const CAPABILITIES = [
	"read", // see mail, threads, folders, attachments
	"draft", // create, edit and discard drafts
	"organize", // mark read, star, move, manage folders
	"delete", // permanently delete mail
	"send", // send as the mailbox, approve agent sends
	"manage", // settings, addresses, sharing, suspend, delete the mailbox
] as const;
export type Capability = (typeof CAPABILITIES)[number];

/** What an agent can be granted. Managing a mailbox is for people only. */
export const AGENT_CAPABILITIES = ["read", "draft", "organize", "delete", "send"] as const satisfies readonly Capability[];
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

export type Role = "owner" | "admin" | "member";

export interface UserPrincipal {
	type: "user";
	userId: string;
	tenantId: string;
	role: Role;
	email: string;
	name: string;
	/** How this request was authenticated. */
	via: "access" | "session" | "dev" | "internal";
}

/** An external client that a user authorized through OAuth. */
export interface OAuthAgentPrincipal {
	type: "agent";
	kind: "oauth";
	agentId: string;
	name: string;
	tenantId: string;
	/** The person this agent acts for, with their current role. */
	user: UserPrincipal;
	capabilities: AgentCapability[];
	mailboxIds: string[];
}

/** The assistant built into a mailbox. Confined to that one mailbox. */
export interface MailboxAgentPrincipal {
	type: "agent";
	kind: "mailbox";
	agentId: string;
	name: string;
	tenantId: string;
	capabilities: AgentCapability[];
	mailboxIds: string[];
}

export type AgentPrincipal = OAuthAgentPrincipal | MailboxAgentPrincipal;
export type Principal = UserPrincipal | AgentPrincipal;

/** Stable label for receipts, approvals and the audit log. */
export function principalLabel(principal: Principal): string {
	return principal.type === "user" ? `user:${principal.userId}` : `agent:${principal.agentId}`;
}

export function isTenantAdmin(principal: UserPrincipal): boolean {
	return principal.role === "owner" || principal.role === "admin";
}

export function parseCapabilities(list: string): Capability[] {
	const given = new Set(list.split(","));
	return CAPABILITIES.filter((c) => given.has(c));
}

// ── OAuth scopes ───────────────────────────────────────────────────

const SCOPE_PREFIX = "mail:";

export const AGENT_SCOPES = AGENT_CAPABILITIES.map((c) => `${SCOPE_PREFIX}${c}`);

export function scopesToCapabilities(scopes: readonly string[]): AgentCapability[] {
	return AGENT_CAPABILITIES.filter((c) => scopes.includes(`${SCOPE_PREFIX}${c}`));
}
