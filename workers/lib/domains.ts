// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Which domains a tenant may hold addresses on and send from.
 *
 * - The operator's tenant may use every domain in DOMAINS.
 * - Other tenants may use the domains in SHARED_DOMAINS, a subset of DOMAINS
 *   the operator opens to everyone, minus reserved names such as postmaster.
 * - Any tenant may use a domain whose DNS it has proved it controls.
 */

import type { Env } from "../types";
import { randomToken } from "./crypto";
import { AppError } from "./errors";
import { PLATFORM_TENANT_ID } from "./principal";

const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

/**
 * Names that carry authority on a shared domain (RFC 2142, and the addresses
 * certificate authorities use to prove domain control).
 */
const RESERVED_LOCAL_PARTS = new Set([
	"abuse", "admin", "administrator", "billing", "hostmaster", "info", "mailer-daemon", "no-reply", "noreply",
	"postmaster", "root", "security", "ssladmin", "sslwebmaster", "support", "sysadmin", "webmaster",
]);

function splitList(value: string | undefined): string[] {
	return (value ?? "").split(",").map((d) => d.trim().toLowerCase()).filter(Boolean);
}

export function configuredAddresses(env: Env): string[] {
	return (env.EMAIL_ADDRESSES ?? []).map((a) => a.toLowerCase());
}

/** DOMAINS, plus the domain of any address listed in EMAIL_ADDRESSES. */
export function platformDomains(env: Env): string[] {
	const fromAddresses = configuredAddresses(env).map((a) => a.split("@")[1]).filter(Boolean);
	return [...new Set([...splitList(env.DOMAINS), ...fromAddresses])];
}

export function sharedDomains(env: Env): string[] {
	const platform = platformDomains(env);
	return splitList(env.SHARED_DOMAINS).filter((d) => platform.includes(d));
}

export function domainOf(address: string): string {
	return address.slice(address.lastIndexOf("@") + 1).toLowerCase();
}

/** Every domain `tenantId` may use right now. */
export async function usableDomains(env: Env, tenantId: string): Promise<string[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		"SELECT domain FROM tenant_domains WHERE tenant_id = ? AND verified_at IS NOT NULL ORDER BY domain",
	)
		.bind(tenantId)
		.all<{ domain: string }>();
	const builtin = tenantId === PLATFORM_TENANT_ID ? platformDomains(env) : sharedDomains(env);
	return [...new Set([...builtin, ...results.map((r) => r.domain)])];
}

/** @throws AppError 403 if `tenantId` may not create or hold `address`. */
export async function assertAddressAllowed(env: Env, tenantId: string, address: string): Promise<void> {
	const domain = domainOf(address);
	if (!(await usableDomains(env, tenantId)).includes(domain)) {
		throw new AppError(403, `Your organization has not verified ownership of ${domain}`);
	}
	if (!platformDomains(env).includes(domain)) return;

	const allowlist = configuredAddresses(env);
	if (allowlist.length > 0 && !allowlist.includes(address)) {
		throw new AppError(403, "Mailbox creation is restricted to configured EMAIL_ADDRESSES");
	}
	if (tenantId === PLATFORM_TENANT_ID) return;

	// Tenants who share a domain also share its reputation, so keep names simple
	// enough that one cannot be mistaken for another ("bob+x", "ad.min").
	const localPart = address.slice(0, address.lastIndexOf("@"));
	if (!/^[a-z0-9](?:[a-z0-9._-]{0,62}[a-z0-9])?$/.test(localPart)) {
		throw new AppError(400, "Use only letters, numbers, dots, hyphens and underscores");
	}
	if (RESERVED_LOCAL_PARTS.has(localPart.replace(/[._]/g, ""))) throw new AppError(403, "That address is reserved");
}

// ── Proving control of a domain ────────────────────────────────────

const RECORD_PREFIX = "_agentic-inbox";
const VALUE_PREFIX = "agentic-inbox-verification=";

export interface TenantDomain {
	domain: string;
	verified: boolean;
	record: { type: "TXT"; name: string; value: string };
}

function toTenantDomain(row: { domain: string; verification_token: string; verified_at: number | null }): TenantDomain {
	return {
		domain: row.domain,
		verified: row.verified_at !== null,
		record: { type: "TXT", name: `${RECORD_PREFIX}.${row.domain}`, value: VALUE_PREFIX + row.verification_token },
	};
}

export async function listTenantDomains(env: Env, tenantId: string): Promise<TenantDomain[]> {
	const { results } = await env.IDENTITY_DB.prepare(
		"SELECT domain, verification_token, verified_at FROM tenant_domains WHERE tenant_id = ? ORDER BY domain",
	)
		.bind(tenantId)
		.all<{ domain: string; verification_token: string; verified_at: number | null }>();
	return results.map(toTenantDomain);
}

/** Start claiming a domain. Repeating the claim returns the same DNS record. */
export async function claimDomain(env: Env, tenantId: string, input: string): Promise<TenantDomain> {
	const domain = input.trim().toLowerCase().replace(/\.$/, "");
	if (!DOMAIN_RE.test(domain)) throw new AppError(400, "That is not a valid domain name");
	if (platformDomains(env).includes(domain)) throw new AppError(409, "That domain is managed by the operator");
	const row = await env.IDENTITY_DB.prepare(
		`INSERT INTO tenant_domains (tenant_id, domain, verification_token, created_at) VALUES (?, ?, ?, ?)
		 ON CONFLICT(tenant_id, domain) DO UPDATE SET domain = excluded.domain
		 RETURNING domain, verification_token, verified_at`,
	)
		.bind(tenantId, domain, randomToken(), Date.now())
		.first<{ domain: string; verification_token: string; verified_at: number | null }>();
	return toTenantDomain(row!);
}

async function lookupTxt(name: string): Promise<string[]> {
	const url = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(name)}&type=TXT`;
	const res = await fetch(url, { headers: { Accept: "application/dns-json" } });
	if (!res.ok) throw new AppError(503, "DNS lookup failed. Try again shortly.");
	const body = await res.json<{ Answer?: { type: number; data: string }[] }>();
	return (body.Answer ?? [])
		.filter((a) => a.type === 16)
		// Long TXT values arrive as several quoted strings that belong together.
		.map((a) => (a.data.match(/"((?:[^"\\]|\\.)*)"/g) ?? [a.data]).map((s) => s.replace(/^"|"$/g, "")).join(""));
}

/** @throws AppError if the DNS record is missing or another tenant holds the domain. */
export async function verifyDomain(env: Env, tenantId: string, domain: string): Promise<TenantDomain> {
	const claim = (await listTenantDomains(env, tenantId)).find((d) => d.domain === domain.toLowerCase());
	if (!claim) throw new AppError(404, "Domain not found");
	if (claim.verified) return claim;
	if (!(await lookupTxt(claim.record.name)).includes(claim.record.value)) {
		throw new AppError(400, `No matching TXT record at ${claim.record.name} yet. DNS changes can take a while.`);
	}
	try {
		await env.IDENTITY_DB.prepare("UPDATE tenant_domains SET verified_at = ? WHERE tenant_id = ? AND domain = ?")
			.bind(Date.now(), tenantId, claim.domain)
			.run();
	} catch (e) {
		if ((e as Error).message.includes("UNIQUE")) {
			throw new AppError(409, "Another organization has already verified this domain");
		}
		throw e;
	}
	return { ...claim, verified: true };
}

/** Give up a domain. Refused while any address on it is still in use. */
export async function releaseDomain(env: Env, tenantId: string, domain: string): Promise<void> {
	const inUse = await env.IDENTITY_DB.prepare(
		"SELECT 1 FROM mailbox_aliases WHERE tenant_id = ? AND status = 'active' AND address LIKE '%@' || ? LIMIT 1",
	)
		.bind(tenantId, domain.toLowerCase())
		.first();
	if (inUse) throw new AppError(409, "Remove the addresses on this domain first");
	await env.IDENTITY_DB.prepare("DELETE FROM tenant_domains WHERE tenant_id = ? AND domain = ?")
		.bind(tenantId, domain.toLowerCase())
		.run();
}
