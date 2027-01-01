// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Creating, re-addressing and deleting mailboxes.
 *
 * Deletion touches several stores (D1, the mailbox Durable Object, the agent
 * Durable Object, and R2 for old mailboxes), so it cannot be atomic. Instead the mailbox is first
 * marked `deleting`, which stops all access and all delivery at once. The data
 * is then removed in steps that are each safe to repeat, and a cron trigger
 * resumes any deletion that was interrupted.
 */

import { getAgentByName } from "agents";
import type { Env } from "../types";
import { deleteLegacyFiles } from "./attachments";
import { newId } from "./crypto";
import { assertAddressAllowed } from "./domains";
import { AppError } from "./errors";
import {
	DEFAULT_POLICY,
	getMailboxById,
	isLegacy,
	normalizeAddress,
	type MailboxKind,
	type MailboxPolicy,
	type MailboxRecord,
} from "./mailbox-store";
import { PLATFORM_TENANT_ID, type UserPrincipal } from "./principal";

/** How long a released address is held back from other tenants. */
export const ADDRESS_QUARANTINE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_ALIASES = 20;
export const MIN_DISPOSABLE_MS = 5 * 60 * 1000;
export const MAX_DISPOSABLE_MS = 90 * 24 * 60 * 60 * 1000;

const DEFAULT_SETTINGS = {
	forwarding: { enabled: false, email: "" },
	signature: { enabled: false, text: "" },
	autoReply: { enabled: false, subject: "", message: "" },
};

/**
 * Point an address at a mailbox. Succeeds if the address is unused, was
 * released by the same tenant, or was released long enough ago.
 */
async function claimAddress(
	env: Env,
	mailbox: { id: string; tenantId: string },
	address: string,
	isPrimary: boolean,
): Promise<boolean> {
	const now = Date.now();
	const row = await env.IDENTITY_DB.prepare(
		`INSERT INTO mailbox_aliases (address, mailbox_id, tenant_id, is_primary, status, created_at)
		 VALUES (?1, ?2, ?3, ?4, 'active', ?5)
		 ON CONFLICT(address) DO UPDATE SET
			mailbox_id = excluded.mailbox_id, tenant_id = excluded.tenant_id, is_primary = excluded.is_primary,
			status = 'active', created_at = excluded.created_at, released_at = NULL
		 WHERE mailbox_aliases.status = 'released'
			AND (mailbox_aliases.tenant_id = excluded.tenant_id OR mailbox_aliases.released_at < ?6)
		 RETURNING address`,
	)
		.bind(address, mailbox.id, mailbox.tenantId, isPrimary ? 1 : 0, now, now - ADDRESS_QUARANTINE_MS)
		.first();
	return row !== null;
}

export interface CreateMailboxInput {
	email: string;
	name: string;
	settings?: Record<string, unknown>;
	kind?: MailboxKind;
	/** Lifetime of a disposable mailbox. */
	ttlMs?: number;
}

export async function createMailbox(env: Env, user: UserPrincipal, input: CreateMailboxInput): Promise<MailboxRecord> {
	const address = normalizeAddress(input.email);
	await assertAddressAllowed(env, user.tenantId, address);

	const limit = Number(env.MAX_MAILBOXES_PER_USER) || 0;
	if (limit > 0 && user.tenantId !== PLATFORM_TENANT_ID) {
		const row = await env.IDENTITY_DB.prepare(
			"SELECT COUNT(*) AS n FROM mailboxes WHERE owner_user_id = ? AND status != 'deleted'",
		)
			.bind(user.userId)
			.first<{ n: number }>();
		if ((row?.n ?? 0) >= limit) throw new AppError(403, `You can have at most ${limit} mailboxes`);
	}

	const kind = input.kind ?? "standard";
	const now = Date.now();
	const id = newId("mbx");
	const settings = { ...DEFAULT_SETTINGS, ...input.settings, fromName: input.name };
	// The mailbox starts suspended and only becomes active once it owns its
	// address, so losing a race for the address never leaves a usable orphan.
	await env.IDENTITY_DB.prepare(
		`INSERT INTO mailboxes (id, tenant_id, owner_user_id, do_name, settings, policy, kind, status, created_at, expires_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 'suspended', ?, ?)`,
	)
		.bind(
			id,
			user.tenantId,
			user.userId,
			id,
			JSON.stringify(settings),
			JSON.stringify(DEFAULT_POLICY),
			kind,
			now,
			kind === "disposable" ? now + (input.ttlMs ?? MIN_DISPOSABLE_MS) : null,
		)
		.run();
	if (!(await claimAddress(env, { id, tenantId: user.tenantId }, address, true))) {
		await env.IDENTITY_DB.prepare("DELETE FROM mailboxes WHERE id = ?").bind(id).run();
		throw new AppError(409, "That address is not available");
	}
	await env.IDENTITY_DB.prepare("UPDATE mailboxes SET status = 'active' WHERE id = ?").bind(id).run();
	return (await getMailboxById(env, id))!;
}

// ── Addresses ──────────────────────────────────────────────────────

export async function addAlias(env: Env, mailbox: MailboxRecord, input: string): Promise<void> {
	const address = normalizeAddress(input);
	await assertAddressAllowed(env, mailbox.tenantId, address);
	const row = await env.IDENTITY_DB.prepare(
		"SELECT COUNT(*) AS n FROM mailbox_aliases WHERE mailbox_id = ? AND status = 'active'",
	)
		.bind(mailbox.id)
		.first<{ n: number }>();
	if ((row?.n ?? 0) >= MAX_ALIASES) throw new AppError(403, `A mailbox can have at most ${MAX_ALIASES} addresses`);
	if (!(await claimAddress(env, mailbox, address, false))) {
		throw new AppError(409, "That address is not available");
	}
}

/** Make one of the mailbox's own addresses the one it sends from by default. */
export async function setPrimaryAlias(env: Env, mailbox: MailboxRecord, input: string): Promise<void> {
	const address = normalizeAddress(input);
	const owned = await env.IDENTITY_DB.prepare(
		"SELECT 1 FROM mailbox_aliases WHERE address = ? AND mailbox_id = ? AND status = 'active'",
	)
		.bind(address, mailbox.id)
		.first();
	if (!owned) throw new AppError(404, "Address not found on this mailbox");
	await env.IDENTITY_DB.prepare(
		"UPDATE mailbox_aliases SET is_primary = (address = ?) WHERE mailbox_id = ? AND status = 'active'",
	)
		.bind(address, mailbox.id)
		.run();
}

export async function removeAlias(env: Env, mailbox: MailboxRecord, input: string): Promise<void> {
	const res = await env.IDENTITY_DB.prepare(
		`UPDATE mailbox_aliases SET status = 'released', released_at = ?
		 WHERE address = ? AND mailbox_id = ? AND status = 'active' AND is_primary = 0`,
	)
		.bind(Date.now(), normalizeAddress(input), mailbox.id)
		.run();
	if (res.meta.changes === 0) throw new AppError(400, "The primary address cannot be removed");
}

// ── Settings and status ────────────────────────────────────────────

export async function updateSettings(env: Env, mailboxId: string, settings: Record<string, unknown>): Promise<void> {
	await env.IDENTITY_DB.prepare("UPDATE mailboxes SET settings = ? WHERE id = ?")
		.bind(JSON.stringify(settings), mailboxId)
		.run();
}

export async function updatePolicy(env: Env, mailboxId: string, policy: MailboxPolicy): Promise<void> {
	await env.IDENTITY_DB.prepare("UPDATE mailboxes SET policy = ? WHERE id = ?")
		.bind(JSON.stringify(policy), mailboxId)
		.run();
}

export async function setSuspended(env: Env, mailboxId: string, suspended: boolean): Promise<void> {
	await env.IDENTITY_DB.prepare("UPDATE mailboxes SET status = ? WHERE id = ? AND status = ?")
		.bind(suspended ? "suspended" : "active", mailboxId, suspended ? "active" : "suspended")
		.run();
}

// ── Deletion ───────────────────────────────────────────────────────

/** Cut off a mailbox at once. Its data goes in finishDeletion(). */
export async function beginDeletion(env: Env, mailboxId: string): Promise<void> {
	await env.IDENTITY_DB.batch([
		env.IDENTITY_DB.prepare(
			"UPDATE mailboxes SET status = 'deleting' WHERE id = ? AND status IN ('active', 'suspended')",
		).bind(mailboxId),
		env.IDENTITY_DB.prepare(
			"UPDATE approvals SET status = 'cancelled' WHERE mailbox_id = ? AND status = 'pending'",
		).bind(mailboxId),
	]);
}

/**
 * Remove everything a `deleting` mailbox stored. Every step can be repeated,
 * and the row only becomes `deleted` after all of them have succeeded.
 */
export async function finishDeletion(env: Env, mailboxId: string): Promise<void> {
	const mailbox = await getMailboxById(env, mailboxId);
	if (!mailbox || mailbox.status !== "deleting") return;

	// 1. Stop the mailbox object accepting mail. This closes the gap where a
	//    message that passed the status check is stored after the sweep below.
	const stub = env.MAILBOX.get(env.MAILBOX.idFromName(mailbox.doName));
	await stub.beginPurge();

	// 2. Files that earlier versions kept in R2. They all share one prefix, so
	//    only the mailbox knows which are its own. Newer files go in step 4.
	if (env.BUCKET && isLegacy(mailbox)) {
		for (;;) {
			const batch = await stub.listAttachmentRefs(500);
			if (batch.length === 0) break;
			await deleteLegacyFiles(env, mailbox, batch);
			await stub.forgetAttachments(batch.map((a) => a.id));
		}
		// The old registry entry. Left in place, it would look like a live mailbox.
		await env.BUCKET.delete(`mailboxes/${mailbox.doName}.json`);
	}

	// 3. The assistant's chat history and schedule.
	const agent = await getAgentByName(env.EMAIL_AGENT, mailbox.doName);
	try {
		await agent.destroy();
	} catch (e) {
		// destroy() clears storage and then aborts the object, which can surface
		// here as an error even though the data is gone.
		if (!/destroyed/.test((e as Error).message)) throw e;
	}

	// 4. All mail and attachments.
	await stub.purge();

	// 5. Release the addresses and drop access records. Receipts and audit
	//    entries stay: they record what the mailbox did while it existed.
	const db = env.IDENTITY_DB;
	const now = Date.now();
	await db.batch([
		db
			.prepare("UPDATE mailbox_aliases SET status = 'released', is_primary = 0, released_at = ? WHERE mailbox_id = ? AND status = 'active'")
			.bind(now, mailbox.id),
		db.prepare("DELETE FROM mailbox_grants WHERE mailbox_id = ?").bind(mailbox.id),
		db.prepare("DELETE FROM agent_mailboxes WHERE mailbox_id = ?").bind(mailbox.id),
		db.prepare("DELETE FROM approvals WHERE mailbox_id = ?").bind(mailbox.id),
		db.prepare("DELETE FROM agent_events WHERE mailbox_id = ?").bind(mailbox.id),
		// Agents that reported to this one now ask a person instead.
		db.prepare("UPDATE mailboxes SET reports_to = NULL WHERE reports_to = ?").bind(mailbox.id),
		db
			.prepare("UPDATE mailboxes SET status = 'deleted', deleted_at = ?, settings = '{}', agent_role = '', reports_to = NULL WHERE id = ?")
			.bind(now, mailbox.id),
	]);
}

// ── Scheduled maintenance ──────────────────────────────────────────

const MAX_DELETIONS_PER_RUN = 20;

/** Expire disposable mailboxes, resume deletions, and drop stale records. */
export async function runMaintenance(env: Env): Promise<void> {
	const db = env.IDENTITY_DB;
	const now = Date.now();

	const expired = await db
		.prepare(
			`SELECT id FROM mailboxes
			 WHERE kind = 'disposable' AND expires_at <= ? AND status IN ('active', 'suspended') LIMIT 100`,
		)
		.bind(now)
		.all<{ id: string }>();
	for (const { id } of expired.results) await beginDeletion(env, id);

	const pending = await db
		.prepare("SELECT id FROM mailboxes WHERE status = 'deleting' ORDER BY created_at LIMIT ?")
		.bind(MAX_DELETIONS_PER_RUN)
		.all<{ id: string }>();
	for (const { id } of pending.results) {
		try {
			await finishDeletion(env, id);
		} catch (e) {
			// One stuck mailbox must not hold up the others. It is retried next run.
			console.error(`Deleting mailbox ${id} failed, will retry:`, (e as Error).message);
		}
	}

	await db.batch([
		db.prepare("DELETE FROM sessions WHERE expires_at <= ?").bind(now),
		db.prepare("DELETE FROM auth_tokens WHERE expires_at <= ?").bind(now),
		db.prepare("UPDATE approvals SET status = 'expired' WHERE status = 'pending' AND expires_at <= ?").bind(now),
		// A receipt still queued after an hour lost its Worker mid-send. Whether
		// the message went out is not known, so say exactly that.
		db
			.prepare("UPDATE delivery_receipts SET status = 'unknown', updated_at = ? WHERE status = 'queued' AND created_at <= ?")
			.bind(now, now - 60 * 60 * 1000),
	]);
}
