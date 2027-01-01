// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Working out who sent a request.
 *
 * People sign in through Cloudflare Access or with an email and password.
 * Either way the result is a UserPrincipal read fresh from the database. MCP
 * clients do not come through here: they use OAuth (see oauth.ts).
 */

import { createRemoteJWKSet, jwtVerify } from "jose";
import type { Env } from "../types";
import { loadUser } from "./authz";
import { hashToken, newId, randomToken } from "./crypto";
import { AuthorizationError } from "./errors";
import { importLegacyMailboxes } from "./mailbox-store";
import { PLATFORM_TENANT_ID, type Role, type UserPrincipal } from "./principal";

// ── Sessions ───────────────────────────────────────────────────────

export const SESSION_MS = 14 * 24 * 60 * 60 * 1000;

// The __Host- prefix makes browsers refuse the cookie unless it is Secure and
// bound to this exact host, so a sibling subdomain cannot plant one. Plain HTTP
// during local development cannot satisfy that.
const SESSION_COOKIE = import.meta.env.DEV ? "session" : "__Host-session";

function sessionCookie(value: string, maxAgeSeconds: number): string {
	const secure = import.meta.env.DEV ? "" : "; Secure";
	return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

function readSessionToken(request: Request): string | null {
	for (const part of (request.headers.get("cookie") ?? "").split(";")) {
		const [name, value] = part.trim().split("=", 2);
		if (name === SESSION_COOKIE && value) return value;
	}
	return null;
}

/** Start a session and return the Set-Cookie value for it. */
export async function createSession(env: Env, userId: string): Promise<string> {
	const token = randomToken();
	const now = Date.now();
	await env.IDENTITY_DB.prepare(
		"INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)",
	)
		.bind(await hashToken(token), userId, now, now + SESSION_MS)
		.run();
	return sessionCookie(token, SESSION_MS / 1000);
}

/** End the request's session and return the Set-Cookie value that clears it. */
export async function destroySession(env: Env, request: Request): Promise<string> {
	const token = readSessionToken(request);
	if (token) {
		await env.IDENTITY_DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await hashToken(token)).run();
	}
	return sessionCookie("", 0);
}

async function authenticateSession(env: Env, request: Request): Promise<UserPrincipal | null> {
	const token = readSessionToken(request);
	if (!token) return null;
	const session = await env.IDENTITY_DB.prepare("SELECT user_id FROM sessions WHERE token_hash = ? AND expires_at > ?")
		.bind(await hashToken(token), Date.now())
		.first<{ user_id: string }>();
	return session && loadUser(env, session.user_id, "session");
}

// ── Platform users (Access and local development) ──────────────────

/**
 * Find or create the operator-tenant user behind an external identity. The
 * first one to arrive owns the tenant; later ones get `defaultRole`.
 */
async function platformUser(
	env: Env,
	identity: { provider: "access" | "dev"; subject: string; email: string },
	defaultRole: Role,
	via: UserPrincipal["via"],
): Promise<UserPrincipal | null> {
	const find = () =>
		env.IDENTITY_DB.prepare("SELECT user_id FROM user_identities WHERE provider = ? AND subject = ?")
			.bind(identity.provider, identity.subject)
			.first<{ user_id: string }>();

	let row = await find();
	if (!row) {
		const userId = newId("usr");
		const now = Date.now();
		// One transaction. If a concurrent request created the identity first,
		// neither statement writes anything and the lookup below finds its user.
		await env.IDENTITY_DB.batch([
			env.IDENTITY_DB.prepare(
				`INSERT INTO users (id, tenant_id, role, email, name, created_at)
				 SELECT ?1, ?2,
					CASE WHEN EXISTS (SELECT 1 FROM users WHERE tenant_id = ?2 AND role = 'owner') THEN ?3 ELSE 'owner' END,
					?4, ?5, ?6
				 WHERE NOT EXISTS (SELECT 1 FROM user_identities WHERE provider = ?7 AND subject = ?8)`,
			).bind(
				userId,
				PLATFORM_TENANT_ID,
				defaultRole,
				identity.email,
				identity.email.split("@")[0],
				now,
				identity.provider,
				identity.subject,
			),
			env.IDENTITY_DB.prepare(
				`INSERT INTO user_identities (provider, subject, user_id, created_at)
				 SELECT ?, ?, id, ? FROM users WHERE id = ?`,
			).bind(identity.provider, identity.subject, now, userId),
		]);
		row = await find();
	}
	// Mailboxes from before the identity database become visible here.
	await importLegacyMailboxes(env);
	return row && loadUser(env, row.user_id, via);
}

// ── Cloudflare Access ──────────────────────────────────────────────

export function accessConfigured(env: Env): boolean {
	return Boolean(env.POLICY_AUD && env.TEAM_DOMAIN);
}

function getAccessUrls(teamDomain: string) {
	const certsPath = "/cdn-cgi/access/certs";
	const teamUrl = new URL(teamDomain);
	const issuer = teamUrl.origin;
	const certsUrl = teamUrl.pathname.endsWith(certsPath)
		? teamUrl
		: new URL(certsPath, issuer);

	return { issuer, certsUrl };
}

// createRemoteJWKSet caches keys inside the returned function, so keep it.
const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

async function authenticateAccess(env: Env, token: string): Promise<UserPrincipal | null> {
	const { issuer, certsUrl } = getAccessUrls(env.TEAM_DOMAIN!);
	let keys = keySets.get(certsUrl.href);
	if (!keys) keySets.set(certsUrl.href, (keys = createRemoteJWKSet(certsUrl)));

	let claims: { sub?: string; email?: unknown };
	try {
		({ payload: claims } = await jwtVerify(token, keys, { issuer, audience: env.POLICY_AUD }));
	} catch {
		throw new AuthorizationError(403, "Invalid or expired Access token");
	}
	// Service tokens have no subject. They are not people, and agents use OAuth.
	if (!claims.sub || typeof claims.email !== "string") {
		throw new AuthorizationError(403, "Access service tokens cannot sign in. Connect through /mcp instead.");
	}
	const role: Role = env.ACCESS_DEFAULT_ROLE === "admin" ? "admin" : "member";
	const email = claims.email.toLowerCase();
	return platformUser(env, { provider: "access", subject: `${issuer}|${claims.sub}`, email }, role, "access");
}

// ── Entry point ────────────────────────────────────────────────────

/**
 * Identify the person making a request, or return null if nobody is signed in.
 *
 * @throws AuthorizationError if an Access token is present but not valid.
 */
export async function authenticate(env: Env, request: Request): Promise<UserPrincipal | null> {
	// Without Access configured the header proves nothing, so it is ignored.
	const accessToken = request.headers.get("cf-access-jwt-assertion");
	if (accessToken && accessConfigured(env)) return authenticateAccess(env, accessToken);

	const user = await authenticateSession(env, request);
	if (user) return user;

	// `import.meta.env.DEV` is compiled to `false` in production builds.
	if (import.meta.env.DEV && env.AUTH_DEV_BYPASS !== "off") {
		return platformUser(env, { provider: "dev", subject: "local", email: "dev@localhost" }, "owner", "dev");
	}
	return null;
}

/**
 * True unless a browser says the request came from another site. Requests from
 * outside a browser carry neither header, and no cookies to abuse either.
 */
export function isSameOrigin(request: Request): boolean {
	const origin = request.headers.get("origin");
	if (origin) return origin === new URL(request.url).origin;
	const site = request.headers.get("sec-fetch-site");
	return site === null || site === "same-origin" || site === "none";
}
