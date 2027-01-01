// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Public sign-up, sign-in and password reset.
 *
 * Sign-up starts with the email address. The password is chosen only after the
 * emailed link is opened, so nobody can set up an account, and a password they
 * know, on an address that is not theirs.
 */

import { type Context, Hono } from "hono";
import { z } from "zod";
import { sendEmail, SendingIdentity } from "../email-sender";
import { accessConfigured, createSession, destroySession } from "../lib/authn";
import { hashPassword, hashToken, newId, randomToken, verifyPassword } from "../lib/crypto";
import { escapeHtml } from "../lib/email-helpers";
import { AppError } from "../lib/errors";
import type { Env } from "../types";

const TOKEN_TTL_MS = 60 * 60 * 1000;

const Email = z
	.string()
	.trim()
	.max(254)
	.email()
	.transform((e) => e.toLowerCase());
const Password = z.string().min(10, "Use at least 10 characters").max(200);

type AuthContext = Context<{ Bindings: Env }>;

async function rateLimit(c: AuthContext, ...keys: string[]): Promise<void> {
	const ip = c.req.header("cf-connecting-ip") ?? "local";
	for (const key of [`ip:${ip}`, ...keys]) {
		const { success } = await c.env.AUTH_RATE_LIMITER.limit({ key });
		if (!success) throw new AppError(429, "Too many attempts. Wait a minute and try again.");
	}
}

function signupOpen(env: Env): boolean {
	return env.SIGNUP_MODE === "open";
}

function appOrigin(c: AuthContext): string {
	return c.env.PUBLIC_ORIGIN || new URL(c.req.url).origin;
}

/** The token goes in the fragment, which browsers keep out of logs and Referer. */
async function createLink(c: AuthContext, purpose: "signup" | "reset", email: string): Promise<string> {
	const token = randomToken();
	const now = Date.now();
	await c.env.IDENTITY_DB.prepare(
		"INSERT INTO auth_tokens (token_hash, purpose, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
	)
		.bind(await hashToken(token), purpose, email, now, now + TOKEN_TTL_MS)
		.run();
	return `${appOrigin(c)}/complete#${purpose}=${token}`;
}

async function sendLink(
	c: AuthContext,
	to: string,
	message: { subject: string; text: string; button: string; link: string },
): Promise<void> {
	if (import.meta.env.DEV && !c.env.AUTH_EMAIL_FROM) {
		console.log(`[dev] ${message.subject}: ${message.link}`);
		return;
	}
	await sendEmail(
		c.env,
		SendingIdentity.system(c.env),
		{
			to,
			subject: message.subject,
			text: `${message.text}\n\n${message.link}\n`,
			html: `<p>${escapeHtml(message.text)}</p><p><a href="${escapeHtml(message.link)}">${escapeHtml(message.button)}</a></p>`,
		},
		null,
	);
}

async function hasAccount(env: Env, email: string): Promise<boolean> {
	const row = await env.IDENTITY_DB.prepare(
		"SELECT 1 FROM user_identities WHERE provider = 'password' AND subject = ?",
	)
		.bind(email)
		.first();
	return row !== null;
}

/** Use up a token. Atomic, so a link works exactly once. */
async function consumeToken(env: Env, purpose: "signup" | "reset", token: string): Promise<string> {
	const now = Date.now();
	const row = await env.IDENTITY_DB.prepare(
		`UPDATE auth_tokens SET used_at = ?
		 WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > ? RETURNING email`,
	)
		.bind(now, await hashToken(token), purpose, now)
		.first<{ email: string }>();
	if (!row) throw new AppError(410, "This link has expired or was already used");
	return row.email;
}

/** Sending is not awaited, so timing does not reveal whether the address is known. */
function sendInBackground(c: AuthContext, work: () => Promise<void>): void {
	c.executionCtx.waitUntil(work().catch((e) => console.error("Sending an auth email failed:", (e as Error).message)));
}

export const authRoutes = new Hono<{ Bindings: Env }>();

authRoutes.get("/config", (c) => {
	return c.json({ signup: signupOpen(c.env), access: accessConfigured(c.env) });
});

authRoutes.post("/signup", async (c) => {
	if (!signupOpen(c.env)) throw new AppError(403, "Sign-up is closed");
	const { email } = z.object({ email: Email }).parse(await c.req.json());
	await rateLimit(c, `email:${email}`);
	// Fail loudly when the operator has not finished setting up, before promising an email.
	if (!import.meta.env.DEV) SendingIdentity.system(c.env);

	sendInBackground(c, async () => {
		if (await hasAccount(c.env, email)) {
			await sendLink(c, email, {
				subject: "You already have an account",
				text: "Someone asked to sign up for Agentic Inbox with this address, but it already has an account. Sign in instead, or ignore this email if it was not you.",
				button: "Sign in",
				link: `${appOrigin(c)}/login`,
			});
			return;
		}
		await sendLink(c, email, {
			subject: "Finish signing up for Agentic Inbox",
			text: "Open this link within an hour to choose a password and finish signing up. If you did not ask for this, ignore it and no account is created.",
			button: "Finish signing up",
			link: await createLink(c, "signup", email),
		});
	});
	return c.json({ status: "sent" }, 202);
});

authRoutes.post("/complete", async (c) => {
	if (!signupOpen(c.env)) throw new AppError(403, "Sign-up is closed");
	const body = z
		.object({ token: z.string().max(100), name: z.string().trim().max(100).optional(), password: Password })
		.parse(await c.req.json());
	await rateLimit(c);
	const email = await consumeToken(c.env, "signup", body.token);
	if (await hasAccount(c.env, email)) throw new AppError(409, "This address already has an account. Sign in instead.");

	const name = body.name || email.split("@")[0];
	const tenantId = newId("tenant");
	const userId = newId("usr");
	const now = Date.now();
	const passwordHash = await hashPassword(body.password);
	const db = c.env.IDENTITY_DB;
	await db.batch([
		db.prepare("INSERT INTO tenants (id, name, created_at) VALUES (?, ?, ?)").bind(tenantId, name, now),
		db
			.prepare("INSERT INTO users (id, tenant_id, role, email, name, created_at) VALUES (?, ?, 'owner', ?, ?, ?)")
			.bind(userId, tenantId, email, name, now),
		db
			.prepare(
				"INSERT INTO user_identities (provider, subject, user_id, password_hash, created_at) VALUES ('password', ?, ?, ?, ?)",
			)
			.bind(email, userId, passwordHash, now),
	]);
	c.header("Set-Cookie", await createSession(c.env, userId));
	return c.json({ status: "ok" }, 201);
});

authRoutes.post("/login", async (c) => {
	const { email, password } = z.object({ email: Email, password: z.string().max(200) }).parse(await c.req.json());
	await rateLimit(c, `email:${email}`);
	const row = await c.env.IDENTITY_DB.prepare(
		`SELECT i.user_id, i.password_hash, u.status AS user_status, t.status AS tenant_status
		 FROM user_identities i JOIN users u ON u.id = i.user_id JOIN tenants t ON t.id = u.tenant_id
		 WHERE i.provider = 'password' AND i.subject = ?`,
	)
		.bind(email)
		.first<{ user_id: string; password_hash: string; user_status: string; tenant_status: string }>();
	if (!(await verifyPassword(password, row?.password_hash ?? null))) {
		throw new AppError(401, "Wrong email or password");
	}
	if (row!.user_status !== "active" || row!.tenant_status !== "active") {
		throw new AppError(403, "This account is disabled");
	}
	c.header("Set-Cookie", await createSession(c.env, row!.user_id));
	return c.json({ status: "ok" });
});

authRoutes.post("/logout", async (c) => {
	c.header("Set-Cookie", await destroySession(c.env, c.req.raw));
	return c.json({ status: "ok" });
});

authRoutes.post("/forgot", async (c) => {
	const { email } = z.object({ email: Email }).parse(await c.req.json());
	await rateLimit(c, `email:${email}`);
	if (!import.meta.env.DEV) SendingIdentity.system(c.env);
	sendInBackground(c, async () => {
		if (!(await hasAccount(c.env, email))) return;
		await sendLink(c, email, {
			subject: "Reset your Agentic Inbox password",
			text: "Open this link within an hour to choose a new password. If you did not ask for this, ignore it and nothing changes.",
			button: "Choose a new password",
			link: await createLink(c, "reset", email),
		});
	});
	return c.json({ status: "sent" }, 202);
});

authRoutes.post("/reset", async (c) => {
	const { token, password } = z.object({ token: z.string().max(100), password: Password }).parse(await c.req.json());
	await rateLimit(c);
	const email = await consumeToken(c.env, "reset", token);
	const db = c.env.IDENTITY_DB;
	const account = db.prepare("SELECT user_id FROM user_identities WHERE provider = 'password' AND subject = ?");
	const row = await account.bind(email).first<{ user_id: string }>();
	if (!row) throw new AppError(410, "This link has expired or was already used");
	// Sign out everywhere: whoever prompted the reset may still be signed in.
	await db.batch([
		db
			.prepare("UPDATE user_identities SET password_hash = ? WHERE provider = 'password' AND subject = ?")
			.bind(await hashPassword(password), email),
		db.prepare("DELETE FROM sessions WHERE user_id = ?").bind(row.user_id),
		db.prepare("UPDATE auth_tokens SET used_at = ? WHERE email = ? AND used_at IS NULL").bind(Date.now(), email),
	]);
	c.header("Set-Cookie", await createSession(c.env, row.user_id));
	return c.json({ status: "ok" });
});
