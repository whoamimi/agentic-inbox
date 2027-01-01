// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { beforeAll, describe, expect, it } from "vitest";
import { all, type Client, createMailbox, createPlatformUser, createUser, deliver, env, type MailboxResponse, ORIGIN, request } from "./helpers";

const REDIRECT = "https://client.test/callback";

async function register(name = "Test client"): Promise<string> {
	const res = await request("/oauth/register", {
		method: "POST",
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify({ client_name: name, redirect_uris: [REDIRECT], token_endpoint_auth_method: "none" }),
	});
	expect(res.status).toBe(201);
	return ((await res.json()) as { client_id: string }).client_id;
}

const b64url = (bytes: ArrayBuffer) =>
	btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

const VERIFIER = "v".repeat(64);

async function authorizeUrl(clientId: string, scope: string): Promise<string> {
	const challenge = b64url(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(VERIFIER)));
	return `/authorize?${new URLSearchParams({
		response_type: "code",
		client_id: clientId,
		redirect_uri: REDIRECT,
		scope,
		state: "st",
		code_challenge: challenge,
		code_challenge_method: "S256",
		resource: `${ORIGIN}/mcp`,
	})}`;
}

/** Go through the consent page as `user`, choosing these scopes and mailboxes. */
async function consent(
	user: Client,
	clientId: string,
	choice: { scopes: string[]; mailboxes: string[]; decision?: string },
): Promise<Response> {
	const page = await user.get(await authorizeUrl(clientId, "mail:read"));
	expect(page.status).toBe(200);
	const html = await page.text();
	const handle = html.match(/name="handle" value="([^"]+)"/)![1];
	const binding = page.headers.getSetCookie().map((c) => c.split(";")[0]);
	const form = new URLSearchParams({ handle, decision: choice.decision ?? "allow" });
	for (const s of choice.scopes) form.append("scope", s);
	for (const m of choice.mailboxes) form.append("mailbox", m);
	return request("/authorize", {
		method: "POST",
		headers: { cookie: [user.cookie, ...binding].join("; "), origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
		body: form.toString(),
	});
}

async function connect(user: Client, choice: { scopes: string[]; mailboxes: string[] }, clientId?: string): Promise<string> {
	const id = clientId ?? (await register());
	const res = await consent(user, id, choice);
	expect(res.status, await res.clone().text()).toBe(302);
	const code = new URL(res.headers.get("location")!).searchParams.get("code")!;
	const token = await request("/oauth/token", {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: new URLSearchParams({
			grant_type: "authorization_code",
			code,
			redirect_uri: REDIRECT,
			client_id: id,
			code_verifier: VERIFIER,
			resource: `${ORIGIN}/mcp`,
		}).toString(),
	});
	expect(token.status, await token.clone().text()).toBe(200);
	return ((await token.json()) as { access_token: string }).access_token;
}

const rpc = (token: string, body: unknown, session?: string, method = "POST") =>
	request("/mcp", {
		method,
		headers: {
			authorization: `Bearer ${token}`,
			"Content-Type": "application/json",
			accept: "application/json, text/event-stream",
			...(session ? { "mcp-session-id": session } : {}),
		},
		...(method === "POST" ? { body: JSON.stringify(body) } : {}),
	});

async function openSession(token: string): Promise<string> {
	const res = await rpc(token, {
		jsonrpc: "2.0",
		id: 1,
		method: "initialize",
		params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } },
	});
	expect(res.status).toBe(200);
	await res.text();
	const session = res.headers.get("mcp-session-id")!;
	await rpc(token, { jsonrpc: "2.0", method: "notifications/initialized" }, session);
	return session;
}

async function call(token: string, session: string, name: string, args: Record<string, unknown> = {}) {
	const res = await rpc(token, { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name, arguments: args } }, session);
	expect(res.status).toBe(200);
	const data = (await res.text()).split("\n").find((l) => l.startsWith("data: "))!.slice(6);
	const { result } = JSON.parse(data) as { result: { isError?: boolean; content: { text: string }[] } };
	return { isError: Boolean(result.isError), value: JSON.parse(result.content[0].text) };
}

describe("MCP over OAuth", () => {
	let owner: Client;
	let allowed: MailboxResponse;
	let other: MailboxResponse;

	beforeAll(async () => {
		owner = await createPlatformUser();
		allowed = await createMailbox(owner);
		other = await createMailbox(owner);
		await deliver({ to: allowed.email });
	});

	it("points clients at the authorization server", async () => {
		const res = await rpc("nope", {});
		expect(res.status).toBe(401);
		expect(res.headers.get("www-authenticate")).toContain(`${ORIGIN}/.well-known/oauth-protected-resource/mcp`);
		const resource = await (await request("/.well-known/oauth-protected-resource/mcp")).json();
		expect(resource).toMatchObject({ resource: `${ORIGIN}/mcp`, authorization_servers: [ORIGIN], scopes_supported: ["mail:read"] });
		const server = (await (await request("/.well-known/oauth-authorization-server")).json()) as Record<string, string[]>;
		expect(server).toMatchObject({ authorization_endpoint: `${ORIGIN}/authorize`, token_endpoint: `${ORIGIN}/oauth/token` });
		expect(server.scopes_supported).toContain("mail:send");
	});

	it("does not accept a login cookie in place of a token", async () => {
		const res = await request("/mcp", { method: "POST", headers: { cookie: owner.cookie, origin: ORIGIN }, body: "{}" });
		expect(res.status).toBe(401);
	});

	it("limits an agent to the mailboxes and actions its user chose", async () => {
		const token = await connect(owner, { scopes: ["draft"], mailboxes: [allowed.id] });
		const session = await openSession(token);

		const list = await call(token, session, "list_mailboxes");
		expect(list.value).toMatchObject([{ id: allowed.id, email: allowed.email, permissions: ["read", "draft"] }]);
		expect((await call(token, session, "list_emails", { mailboxId: allowed.email })).value).toHaveLength(1);
		for (const mailboxId of [other.id, other.email]) {
			expect(await call(token, session, "list_emails", { mailboxId })).toEqual({ isError: true, value: { error: "Mailbox not found" } });
		}
		const message = { mailboxId: allowed.id, to: "x@y.test", subject: "s", bodyHtml: "<p>hello</p>" };
		expect((await call(token, session, "send_email", message)).value.error).toContain('"send"');
		expect((await call(token, session, "create_draft", message)).value.status).toBe("draft_created");
		expect(await env.FAKES.sent()).toEqual([]);
	});

	it("still asks for approval when the agent may send", async () => {
		const token = await connect(owner, { scopes: ["draft", "send"], mailboxes: [allowed.id] });
		const session = await openSession(token);
		const message = { mailboxId: allowed.id, to: "x@y.test", subject: "s", bodyHtml: "<p>hello</p>" };
		expect((await call(token, session, "send_email", message)).value.status).toBe("approval_required");
		// Only the mailbox's owner hears about it.
		expect(await env.FAKES.sent()).toMatchObject([{ to: [owner.user.email], subject: "Approval needed: s" }]);
	});

	it("never gives an agent more than its user has now", async () => {
		const member = await createPlatformUser("member");
		const grants = `/api/v1/mailboxes/${allowed.id}/grants`;
		await owner.put(grants, { email: member.user.email, capabilities: ["read"] });
		const token = await connect(member, { scopes: ["draft", "send"], mailboxes: [allowed.id, other.id] });
		const session = await openSession(token);
		// The mailbox they cannot see was dropped, whatever the form said.
		expect((await call(token, session, "list_mailboxes")).value).toMatchObject([{ id: allowed.id, permissions: ["read"] }]);
		await owner.del(`${grants}/${member.user.userId}`);
		expect((await call(token, session, "list_mailboxes")).value).toEqual([]);
	});

	it("cuts an agent off when it is revoked", async () => {
		const token = await connect(owner, { scopes: [], mailboxes: [allowed.id] });
		const session = await openSession(token);
		const agents = (await (await owner.get("/api/v1/agents")).json()) as { id: string; createdAt: number; mailboxes: string }[];
		expect(agents[0].mailboxes).toBe(allowed.email);
		const outsider = await createUser();
		expect((await outsider.del(`/api/v1/agents/${agents[0].id}`)).status).toBe(404);
		expect((await owner.del(`/api/v1/agents/${agents[0].id}`)).status).toBe(204);
		expect((await rpc(token, { jsonrpc: "2.0", id: 3, method: "tools/list" }, session)).status).toBe(401);
	});

	it("replaces the earlier connection of the same client", async () => {
		const clientId = await register("Repeat");
		await connect(owner, { scopes: ["send"], mailboxes: [allowed.id] }, clientId);
		const token = await connect(owner, { scopes: [], mailboxes: [other.id] }, clientId);
		const rows = await all("SELECT scopes FROM agents WHERE client_id = ? AND revoked_at IS NULL", clientId);
		expect(rows).toEqual([{ scopes: "mail:read" }]);
		expect((await call(token, await openSession(token), "list_mailboxes")).value).toMatchObject([{ id: other.id }]);
	});

	it("keeps agents out of each other's sessions", async () => {
		const a = await connect(owner, { scopes: [], mailboxes: [allowed.id] });
		const b = await connect(owner, { scopes: [], mailboxes: [other.id] });
		const session = await openSession(a);
		expect((await rpc(b, { jsonrpc: "2.0", id: 1, method: "tools/list" }, session)).status).toBe(404);
		expect((await rpc(b, null, session, "GET")).status).toBe(404);
		expect((await rpc(b, null, session, "DELETE")).status).toBe(404);
		expect((await call(a, session, "list_mailboxes")).value).toMatchObject([{ id: allowed.id }]);
	});

	it("needs a signed-in user, and their own browser, to approve", async () => {
		const clientId = await register("<b>Bold</b>");
		const url = await authorizeUrl(clientId, "mail:read mail:send");
		const anonymous = await request(url);
		expect(anonymous.headers.get("location")).toMatch(/^\/login\?next=%2Fauthorize/);

		const page = await owner.get(url);
		expect(page.headers.get("x-frame-options")).toBe("DENY");
		// With "no-referrer" browsers submit the form as "Origin: null", which is refused.
		expect(page.headers.get("referrer-policy")).toBe("same-origin");
		const html = await page.text();
		expect(html).toContain("&lt;b&gt;Bold&lt;/b&gt;");
		expect(html).not.toContain("<b>Bold");
		// Without the cookie that came with the page, the form is worthless.
		const handle = html.match(/name="handle" value="([^"]+)"/)![1];
		const res = await request("/authorize", {
			method: "POST",
			headers: { cookie: owner.cookie, origin: ORIGIN, "Content-Type": "application/x-www-form-urlencoded" },
			body: new URLSearchParams({ handle, decision: "allow", mailbox: allowed.id }).toString(),
		});
		expect(res.headers.get("location") ?? "").not.toContain("code=");
		expect(await all("SELECT 1 FROM agents WHERE client_id = ?", clientId)).toEqual([]);

		const denied = await consent(owner, clientId, { scopes: [], mailboxes: [], decision: "deny" });
		expect(denied.headers.get("location")).toMatch(/^https:\/\/client\.test\/callback\?.*error=access_denied/);
	});
});
