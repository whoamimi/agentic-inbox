// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * The mailbox registry: which mailboxes exist, who owns them, and which
 * addresses reach them. Access decisions live in authz.ts, not here.
 */

import type { Env } from "../types";
import { PLATFORM_TENANT_ID } from "./principal";

export type MailboxStatus = "active" | "suspended" | "deleting" | "deleted";
export type MailboxKind = "standard" | "disposable";

/** What the mailbox's agents may do without a person deciding each time. */
export interface MailboxPolicy {
	agentSend: "approve" | "allow" | "deny";
	agentDelete: "approve" | "allow" | "deny";
	/** Let the agent deal with new mail: draft a reply, pass it on, or ask. */
	autoDraft: boolean;
}

export const DEFAULT_POLICY: MailboxPolicy = {
	agentSend: "approve",
	agentDelete: "approve",
	autoDraft: true,
};

export interface MailboxRecord {
	/** Immutable. Never derived from an address. */
	id: string;
	tenantId: string;
	ownerUserId: string | null;
	/** Name of this mailbox's Durable Objects. */
	doName: string;
	/** Current primary address. May change; do not use it as a key. */
	email: string;
	settings: Record<string, unknown>;
	policy: MailboxPolicy;
	kind: MailboxKind;
	status: MailboxStatus;
	createdAt: number;
	expiresAt: number | null;
	/** The mailbox whose agent this one's agent reports to. */
	reportsTo: string | null;
	/** What this mailbox's agent handles. Shown to the agent above it. */
	agentRole: string;
}

interface MailboxRow {
	id: string;
	tenant_id: string;
	owner_user_id: string | null;
	do_name: string;
	email: string | null;
	settings: string;
	policy: string;
	kind: MailboxKind;
	status: MailboxStatus;
	created_at: number;
	expires_at: number | null;
	reports_to: string | null;
	agent_role: string;
}

const SELECT_MAILBOX = `
	SELECT m.*, (
		SELECT address FROM mailbox_aliases a
		WHERE a.mailbox_id = m.id AND a.is_primary = 1 AND a.status = 'active'
	) AS email
	FROM mailboxes m`;

function parseJson(text: string): Record<string, unknown> {
	try {
		const value = JSON.parse(text);
		return value && typeof value === "object" && !Array.isArray(value) ? value : {};
	} catch {
		return {};
	}
}

function toRecord(row: MailboxRow): MailboxRecord {
	return {
		id: row.id,
		tenantId: row.tenant_id,
		ownerUserId: row.owner_user_id,
		doName: row.do_name,
		email: row.email ?? "",
		settings: parseJson(row.settings),
		policy: { ...DEFAULT_POLICY, ...parseJson(row.policy) },
		kind: row.kind,
		status: row.status,
		createdAt: row.created_at,
		expiresAt: row.expires_at,
		reportsTo: row.reports_to,
		agentRole: row.agent_role,
	};
}

export function normalizeAddress(address: string): string {
	return address.trim().replace(/^<|>$/g, "").toLowerCase();
}

/** True if the mailbox can be used now. A disposable one stops at its expiry. */
export function isUsable(mailbox: MailboxRecord): boolean {
	return mailbox.status === "active" && (mailbox.expiresAt === null || mailbox.expiresAt > Date.now());
}

export async function getMailboxById(env: Env, id: string): Promise<MailboxRecord | null> {
	const row = await env.IDENTITY_DB.prepare(`${SELECT_MAILBOX} WHERE m.id = ?`).bind(id).first<MailboxRow>();
	return row ? toRecord(row) : null;
}

export async function getMailboxByDoName(env: Env, doName: string): Promise<MailboxRecord | null> {
	const row = await env.IDENTITY_DB.prepare(`${SELECT_MAILBOX} WHERE m.do_name = ?`).bind(doName).first<MailboxRow>();
	return row ? toRecord(row) : null;
}

/** Find the mailbox an address currently reaches, whichever alias it is. */
export async function getMailboxByAddress(env: Env, address: string): Promise<MailboxRecord | null> {
	const row = await env.IDENTITY_DB.prepare(
		`${SELECT_MAILBOX} WHERE m.id = (SELECT mailbox_id FROM mailbox_aliases WHERE address = ? AND status = 'active')`,
	)
		.bind(normalizeAddress(address))
		.first<MailboxRow>();
	return row ? toRecord(row) : null;
}

/** Look up a mailbox by its id or by any of its addresses. */
export function getMailboxByRef(env: Env, ref: string): Promise<MailboxRecord | null> {
	return ref.includes("@") ? getMailboxByAddress(env, ref) : getMailboxById(env, ref);
}

/** Every mailbox of a tenant that has not been deleted. */
export async function listTenantMailboxes(env: Env, tenantId: string): Promise<MailboxRecord[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`${SELECT_MAILBOX} WHERE m.tenant_id = ? AND m.status IN ('active', 'suspended') ORDER BY email`,
	)
		.bind(tenantId)
		.all<MailboxRow>();
	return results.map(toRecord);
}

/** Mailboxes whose agents report to this one and can take mail right now. */
export async function listReports(env: Env, mailbox: MailboxRecord): Promise<MailboxRecord[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`${SELECT_MAILBOX} WHERE m.reports_to = ? AND m.tenant_id = ? AND m.status = 'active' ORDER BY email`,
	)
		.bind(mailbox.id, mailbox.tenantId)
		.all<MailboxRow>();
	return results.map(toRecord).filter(isUsable);
}

export interface Alias {
	address: string;
	isPrimary: boolean;
}

export async function listAliases(env: Env, mailboxId: string): Promise<Alias[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		`SELECT address, is_primary FROM mailbox_aliases
		 WHERE mailbox_id = ? AND status = 'active' ORDER BY is_primary DESC, address`,
	)
		.bind(mailboxId)
		.all<{ address: string; is_primary: number }>();
	return results.map((r) => ({ address: r.address, isPrimary: r.is_primary === 1 }));
}

/** Mailboxes imported from the R2 registry kept their Durable Object name. */
export function isLegacy(mailbox: Pick<MailboxRecord, "id" | "doName">): boolean {
	return mailbox.doName !== mailbox.id;
}

// ── Import from the old R2 registry ────────────────────────────────

const LEGACY_IMPORT_KEY = "legacy_import_done";
let legacyImportDone = false;

/**
 * Register mailboxes created before the identity database existed.
 *
 * They were recorded as `mailboxes/<address>.json` in R2. Each gets an
 * immutable id and joins the platform tenant with no individual owner, so the
 * tenant's admins can reach it and share it. Safe to run concurrently and to
 * re-run after a failure; does nothing once it has completed.
 */
export async function importLegacyMailboxes(env: Env): Promise<void> {
	const bucket = env.BUCKET;
	if (legacyImportDone || !bucket) return;
	const db = env.IDENTITY_DB;
	const done = await db.prepare("SELECT 1 FROM app_meta WHERE key = ?").bind(LEGACY_IMPORT_KEY).first();
	if (!done) {
		let cursor: string | undefined;
		do {
			const page = await bucket.list({ prefix: "mailboxes/", cursor });
			for (const object of page.objects) {
				const doName = object.key.slice("mailboxes/".length).replace(/\.json$/, "");
				if (!doName.includes("@")) continue;
				const settings = await (await bucket.get(object.key))?.text();
				const id = `mbx_${crypto.randomUUID().replace(/-/g, "")}`;
				const now = Date.now();
				await db.batch([
					db
						.prepare(
							`INSERT INTO mailboxes (id, tenant_id, do_name, settings, created_at)
							 VALUES (?, ?, ?, ?, ?) ON CONFLICT(do_name) DO NOTHING`,
						)
						.bind(id, PLATFORM_TENANT_ID, doName, JSON.stringify(parseJson(settings ?? "{}")), now),
					// Selects nothing if another run won the insert above.
					db
						.prepare(
							`INSERT INTO mailbox_aliases (address, mailbox_id, tenant_id, is_primary, created_at)
							 SELECT ?, id, tenant_id, 1, ? FROM mailboxes WHERE id = ?
							 ON CONFLICT(address) DO NOTHING`,
						)
						.bind(normalizeAddress(doName), now, id),
				]);
			}
			cursor = page.truncated ? page.cursor : undefined;
		} while (cursor);
		await db
			.prepare("INSERT INTO app_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING")
			.bind(LEGACY_IMPORT_KEY, String(Date.now()))
			.run();
	}
	legacyImportDone = true;
}

/** Test hook: forget that this isolate has already run the import. */
export function resetLegacyImportCache(): void {
	legacyImportDone = false;
}
