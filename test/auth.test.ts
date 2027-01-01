// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { hashPassword, verifyPassword } from "../workers/lib/crypto";
import { all, createPlatformUser, createUser, env, ORIGIN, request } from "./helpers";

const json = (path: string, body: unknown, headers: Record<string, string> = {}, overrides = {}) =>
	request(
		path,
		{
			method: "POST",
			headers: { "Content-Type": "application/json", origin: ORIGIN, ...headers },
			body: JSON.stringify(body),
		},
		overrides,
	);

const cookieOf = (res: Response) => res.headers.get("set-cookie")!.split(";")[0];

async function emailedToken(to: string, purpose: string): Promise<string> {
	const message = (await env.FAKES.sent()).filter((m) => m.to === to).at(-1);
	return message!.text!.match(new RegExp(`/complete#${purpose}=([\\w-]+)`))![1];
}

describe("without signing in", () => {
	it("refuses the API and agents, and sends pages to the login page", async () => {
		for (const path of ["/api/v1/mailboxes", "/api/v1/me", "/api/v1/config", "/api/v1/nope", "/agents/email-agent/x"]) {
			expect((await request(path)).status, path).toBe(401);
		}
		const page = await request("/mailbox/mbx_1/emails/inbox?x=1");
		expect(page.status).toBe(302);
		expect(page.headers.get("location")).toBe(`/login?next=${encodeURIComponent("/mailbox/mbx_1/emails/inbox?x=1")}`);
	});

	it("does not ask to sign in for the introduction page", async () => {
		// Pages are not built in tests, so only the missing redirect tells.
		expect((await request("/welcome")).headers.get("location")).toBeNull();
	});

	it("ignores an Access header when Access is not configured", async () => {
		expect((await request("/api/v1/me", { headers: { "cf-access-jwt-assertion": "x" } })).status).toBe(401);
	});

	it("does not trust identity headers from the client", async () => {
		const headers = { "x-inbox-user-id": "usr_1", "x-inbox-agent-id": "agent_1" };
		expect((await request("/api/v1/me", { headers })).status).toBe(401);
		expect((await request("/mcp", { method: "POST", headers, body: "{}" })).status).toBe(401);
	});
});

describe("sign-up", () => {
	const email = "new.person@people.test";
	const password = "correct horse battery";

	it("creates an account in its own tenant once the emailed link is used", async () => {
		expect((await json("/api/auth/signup", { email: "New.Person@People.test" })).status).toBe(202);
		const token = await emailedToken(email, "signup");

		expect((await json("/api/auth/complete", { token, password: "short" })).status).toBe(400);
		const done = await json("/api/auth/complete", { token, password, name: "New" });
		expect(done.status).toBe(201);
		const me = await (await request("/api/v1/me", { headers: { cookie: cookieOf(done) } })).json();
		expect(me).toMatchObject({ email, role: "owner", via: "session" });
		expect((me as { tenantId: string }).tenantId).not.toBe("tenant_platform");

		expect((await json("/api/auth/complete", { token, password })).status).toBe(410);
		// Tokens and passwords are stored hashed.
		const stored = JSON.stringify([
			await all("SELECT * FROM auth_tokens"),
			await all("SELECT * FROM user_identities"),
			await all("SELECT * FROM sessions"),
		]);
		for (const secret of [token, password, cookieOf(done).split("=")[1]]) expect(stored).not.toContain(secret);
	});

	it("answers the same for an address that already has an account", async () => {
		const res = await json("/api/auth/signup", { email });
		expect(res.status).toBe(202);
		expect(await res.json()).toEqual({ status: "sent" });
		expect((await env.FAKES.sent()).at(-1)!.subject).toBe("You already have an account");
	});

	it("signs in and out", async () => {
		expect((await json("/api/auth/login", { email, password: "wrong password" })).status).toBe(401);
		expect((await json("/api/auth/login", { email: "nobody@people.test", password })).status).toBe(401);
		const login = await json("/api/auth/login", { email, password });
		expect(login.status).toBe(200);
		expect(login.headers.get("set-cookie")).toMatch(/HttpOnly; SameSite=Lax/);
		const cookie = cookieOf(login);
		expect((await request("/api/v1/me", { headers: { cookie } })).status).toBe(200);
		await json("/api/auth/logout", {}, { cookie });
		expect((await request("/api/v1/me", { headers: { cookie } })).status).toBe(401);
	});

	it("resets the password and signs out everywhere", async () => {
		const old = cookieOf(await json("/api/auth/login", { email, password }));
		expect((await json("/api/auth/forgot", { email: "nobody@people.test" })).status).toBe(202);
		expect(await env.FAKES.sent()).toEqual([]);
		await json("/api/auth/forgot", { email });
		const token = await emailedToken(email, "reset");
		// A reset link is not a sign-up link.
		expect((await json("/api/auth/complete", { token, password })).status).toBe(410);
		expect((await json("/api/auth/reset", { token, password: "another long password" })).status).toBe(200);
		expect((await request("/api/v1/me", { headers: { cookie: old } })).status).toBe(401);
		expect((await json("/api/auth/login", { email, password })).status).toBe(401);
		expect((await json("/api/auth/login", { email, password: "another long password" })).status).toBe(200);
	});

	it("can be closed, and limits attempts", async () => {
		expect((await json("/api/auth/signup", { email: "x@people.test" }, {}, { SIGNUP_MODE: "closed" })).status).toBe(403);
		const AUTH_RATE_LIMITER = { limit: async () => ({ success: false }) };
		expect((await json("/api/auth/login", { email, password }, {}, { AUTH_RATE_LIMITER })).status).toBe(429);
	});
});

it("checks passwords against their own salt", async () => {
	const [a, b] = await Promise.all([hashPassword("same password"), hashPassword("same password")]);
	expect(a).not.toBe(b);
	expect(await verifyPassword("same password", a)).toBe(true);
	expect(await verifyPassword("other password", a)).toBe(false);
	expect(await verifyPassword("", null)).toBe(false);
});

describe("sessions", () => {
	it("stop working when they expire or the user is disabled", async () => {
		const user = await createUser();
		await env.IDENTITY_DB.prepare("UPDATE users SET status = 'disabled' WHERE id = ?").bind(user.user.userId).run();
		expect((await user.get("/api/v1/me")).status).toBe(401);
		await env.IDENTITY_DB.prepare("UPDATE users SET status = 'active' WHERE id = ?").bind(user.user.userId).run();
		expect((await user.get("/api/v1/me")).status).toBe(200);
		await env.IDENTITY_DB.prepare("UPDATE sessions SET expires_at = 1 WHERE user_id = ?").bind(user.user.userId).run();
		expect((await user.get("/api/v1/me")).status).toBe(401);
	});

	it("cannot be used from another site", async () => {
		const { cookie } = await createUser();
		const create = (headers: Record<string, string>) =>
			request("/api/v1/domains", {
				method: "POST",
				headers: { cookie, "Content-Type": "application/json", ...headers },
				body: JSON.stringify({ domain: "csrf.test" }),
			});
		expect((await create({ origin: "https://evil.test" })).status).toBe(403);
		expect((await create({ origin: "null" })).status).toBe(403);
		expect((await create({ "sec-fetch-site": "same-site" })).status).toBe(403);
		expect((await create({ origin: ORIGIN })).status).toBe(201);
		const socket = { cookie, upgrade: "websocket", origin: "https://evil.test" };
		expect((await request("/agents/email-agent/x", { headers: socket })).status).toBe(403);
	});
});

describe("Cloudflare Access", () => {
	const team = "https://team.access.test";
	const access = { POLICY_AUD: "aud-1", TEAM_DOMAIN: team };
	let sign: (claims: Record<string, unknown>, options?: { audience?: string; issuer?: string }) => Promise<string>;

	beforeAll(async () => {
		const { publicKey, privateKey } = await generateKeyPair("RS256");
		const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
		const realFetch = globalThis.fetch;
		vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
			const url = input instanceof Request ? input.url : String(input);
			return url === `${team}/cdn-cgi/access/certs` ? Response.json({ keys: [jwk] }) : realFetch(input, init);
		});
		sign = (claims, { audience = "aud-1", issuer = team } = {}) =>
			new SignJWT(claims)
				.setProtectedHeader({ alg: "RS256", kid: "k1" })
				.setIssuer(issuer)
				.setAudience(audience)
				.setExpirationTime("5m")
				.sign(privateKey);
	});

	const me = async (token: string) => request("/api/v1/me", { headers: { "cf-access-jwt-assertion": token } }, access);

	it("makes the first person the owner and later ones members", async () => {
		// Two requests at once, as a browser sends them, must give one user.
		const first = await sign({ sub: "u1", email: "First@team.test" });
		const [a, b] = await Promise.all([me(first), me(first)]);
		const [one, two] = (await Promise.all([a.json(), b.json()])) as { id: string }[];
		expect(one).toMatchObject({ email: "first@team.test", role: "owner", tenantId: "tenant_platform", via: "access" });
		expect(two.id).toBe(one.id);
		expect(await (await me(await sign({ sub: "u2", email: "second@team.test" }))).json()).toMatchObject({ role: "member" });
	});

	it("keeps an Access user apart from a password user with the same address", async () => {
		const passwordUser = await createUser({ email: "shared@team.test" });
		const res = (await (await me(await sign({ sub: "u3", email: "shared@team.test" }))).json()) as { id: string };
		expect(res.id).not.toBe(passwordUser.user.userId);
	});

	it("refuses tokens that are not valid here, and service tokens", async () => {
		const claims = { sub: "u1", email: "first@team.test" };
		expect((await me(await sign(claims, { audience: "other" }))).status).toBe(403);
		expect((await me(await sign(claims, { issuer: "https://other.test" }))).status).toBe(403);
		expect((await me("garbage")).status).toBe(403);
		expect((await me(await sign({ common_name: "bot" }))).status).toBe(403);
	});
});

describe("members", () => {
	it("lets only an owner change roles, and never removes the last one", async () => {
		const owner = await createUser();
		const admin = await createUser({ tenantId: owner.user.tenantId, role: "admin" });
		const change = (by: typeof owner, id: string, role: string, status = "active") =>
			by.put(`/api/v1/members/${id}`, { role, status });
		expect((await change(admin, admin.user.userId, "owner")).status).toBe(403);
		expect((await change(owner, owner.user.userId, "member")).status).toBe(409);
		expect((await change(owner, admin.user.userId, "owner")).status).toBe(200);
		expect((await change(owner, owner.user.userId, "member")).status).toBe(200);
		expect((await owner.get("/api/v1/members")).status).toBe(403);
		const outsider = await createPlatformUser();
		expect((await change(outsider, admin.user.userId, "member")).status).toBe(409);
	});
});

afterEach(() => vi.clearAllMocks());
