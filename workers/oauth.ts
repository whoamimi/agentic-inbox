// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * OAuth for MCP clients.
 *
 * Each client (an "agent") gets its own credentials by sending the user to
 * /authorize, where they choose what it may do and in which mailboxes. That
 * choice is stored as a row in `agents`. A token only points at the row, and
 * the row is read again on every tool call (see authz.ts), so narrowing the
 * user's access or revoking the agent works at once, not when a token expires.
 */

import {
	AuthorizationError as OAuthRequestError,
	OAuthAuthorizationServer,
	type OAuthResourceContext,
	OAuthResourceServer,
} from "@cloudflare/workers-oauth-provider";
import { Hono } from "hono";
import { audit } from "./lib/audit";
import { type AuthorizedMailbox, listAuthorizedMailboxes } from "./lib/authz";
import { newId } from "./lib/crypto";
import { escapeHtml } from "./lib/email-helpers";
import type { AppEnv } from "./lib/mailbox";
import { AGENT_CAPABILITIES, type AgentCapability, AGENT_SCOPES } from "./lib/principal";
import { EmailMCP } from "./mcp";
import { AGENT_ID_HEADER, AGENT_SCOPES_HEADER, type AgentProps } from "./mcp/identity";
import type { Env } from "./types";

// ── Serving /mcp ───────────────────────────────────────────────────

const mcpHandler = EmailMCP.serve("/mcp", { binding: "EMAIL_MCP" });

function sessionNotFound(): Response {
	return Response.json(
		{ jsonrpc: "2.0", error: { code: -32001, message: "Session not found" }, id: null },
		{ status: 404 },
	);
}

/** Runs only after the bearer token has been validated for this resource. */
async function serveMcp(request: Request, env: Env, ctx: OAuthResourceContext<AgentProps>): Promise<Response> {
	const { agentId } = ctx.props;
	const sessionId = request.headers.get("mcp-session-id");
	if (sessionId) {
		// A session id is not a credential. Without this check, one agent that
		// learned another's id could read its responses or end its session.
		const stub = env.EMAIL_MCP.get(env.EMAIL_MCP.idFromName(`streamable-http:${sessionId}`));
		if ((await stub.getOwner()) !== agentId) return sessionNotFound();
	}
	const headers = new Headers(request.headers);
	headers.delete("authorization"); // the Durable Object has no use for it
	headers.set(AGENT_ID_HEADER, agentId);
	headers.set(AGENT_SCOPES_HEADER, ctx.auth.scope.join(" "));
	return mcpHandler.fetch(new Request(request, { headers }), env, ctx as unknown as ExecutionContext);
}

// ── Servers ────────────────────────────────────────────────────────

interface Servers {
	authorization: OAuthAuthorizationServer<Env>;
	resource: OAuthResourceServer<Env, AgentProps>;
}

const serversByOrigin = new Map<string, Servers>();

/** Tokens are bound to a URL, so there is one pair of servers per origin. */
function getServers(env: Env, requestOrigin: string): Servers {
	const origin = env.PUBLIC_ORIGIN ? new URL(env.PUBLIC_ORIGIN).origin : requestOrigin;
	let servers = serversByOrigin.get(origin);
	if (!servers) {
		const resource = `${origin}/mcp`;
		const authorization = new OAuthAuthorizationServer<Env>({
			issuer: origin,
			authorizeEndpoint: "/authorize",
			tokenEndpoint: "/oauth/token",
			clientRegistrationEndpoint: "/oauth/register",
			clientIdMetadataDocumentEnabled: true,
			scopesSupported: [...AGENT_SCOPES, "offline_access"],
			resources: [resource],
			defaultResource: resource,
		});
		servers = {
			authorization,
			resource: new OAuthResourceServer<Env, AgentProps>({
				resourceMetadata: { resource, authorization_servers: [origin], resource_name: "Mimeus" },
				requiredScopes: ["mail:read"],
				handler: { fetch: serveMcp },
				validateToken: (env) => (resource, token) =>
					authorization.validateToken<AgentProps>(resource, token, env),
			}),
		};
		serversByOrigin.set(origin, servers);
	}
	return servers;
}

/** Paths that authenticate with OAuth credentials instead of a signed-in user. */
export function isOAuthPath(pathname: string): boolean {
	return (
		pathname === "/mcp" ||
		pathname.startsWith("/mcp/") ||
		pathname.startsWith("/oauth/") ||
		pathname.startsWith("/.well-known/oauth-")
	);
}

export async function handleOAuthRequest(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
	const { origin, pathname } = new URL(request.url);
	const { authorization, resource } = getServers(env, origin);
	if (pathname === "/oauth/register" && request.method === "POST") {
		// Anyone can register a client, so keep them from filling up storage.
		const ip = request.headers.get("cf-connecting-ip") ?? "local";
		const { success } = await env.AUTH_RATE_LIMITER.limit({ key: `register:${ip}` });
		if (!success) return Response.json({ error: "temporarily_unavailable" }, { status: 429 });
	}
	const isResource =
		pathname === "/mcp" || pathname.startsWith("/mcp/") || pathname.startsWith("/.well-known/oauth-protected-resource");
	return (isResource ? resource : authorization).fetch(request, env, ctx);
}

// ── Revoking ───────────────────────────────────────────────────────

/** Cut an agent off. The first step is enough; the second cleans up its tokens. */
export async function revokeAgent(env: Env, origin: string, agentId: string, userId: string): Promise<void> {
	await env.IDENTITY_DB.prepare("UPDATE agents SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL")
		.bind(Date.now(), agentId)
		.run();
	const oauth = getServers(env, origin).authorization.getOAuthApi(env);
	let cursor: string | undefined;
	do {
		const page = await oauth.listUserGrants(userId, { cursor });
		for (const grant of page.items) {
			if (grant.metadata?.agentId === agentId) await oauth.revokeGrant(grant.id, userId);
		}
		cursor = page.cursor;
	} while (cursor);
}

// ── Consent page ───────────────────────────────────────────────────

const SCOPE_LABELS: Record<AgentCapability, string> = {
	read: "Read email",
	draft: "Write, edit and discard drafts",
	organize: "Mark as read and move email",
	delete: "Delete email permanently",
	send: "Send email",
};

function page(title: string, body: string, headers: Headers, status = 200): Response {
	headers.set("Content-Type", "text/html; charset=utf-8");
	headers.set("Cache-Control", "no-store");
	// Not "no-referrer": browsers would then send the form with "Origin: null",
	// which looks cross-site and is refused.
	headers.set("Referrer-Policy", "same-origin");
	headers.set("X-Frame-Options", "DENY");
	// Added to, not replacing, any policy the OAuth library set. There is no
	// form-action: browsers apply it to the redirect back to the client too.
	headers.append("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
	return new Response(
		`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title><style>
/* The app's Night desk theme. Keep the colors in step with app/index.css. */
:root{color-scheme:dark;accent-color:#4a96cf}
body{font:16px/1.5 system-ui,sans-serif;max-width:30rem;margin:0 auto;padding:max(6vh,1.5rem) 1.5rem 2rem;background:#0a0b0d;color:#eceef1}
h1{font-size:2rem;line-height:1.1;font-weight:500;letter-spacing:-.035em;margin:0 0 1rem;overflow-wrap:anywhere}h2{font-size:1.2rem;letter-spacing:-.015em;margin:2rem 0 .5rem}
label{display:flex;gap:.8rem;align-items:center;min-height:3rem;border-top:1px solid #262c33;overflow-wrap:anywhere}p{margin:.5rem 0}
input{width:1.25rem;height:1.25rem;margin:0;flex:none}
.note{color:#aab3bc;font-size:.95rem}.warn{background:#13293a;border-radius:1rem;padding:.9rem 1.1rem;font-size:.95rem}
code{word-break:break-all}.actions{display:flex;gap:.65rem;margin-top:2rem}
button{font:inherit;font-weight:600;flex:1;min-height:3.4rem;border-radius:1rem;border:1px solid #39424b;background:transparent;color:inherit;cursor:pointer}
button.primary{background:#4a96cf;border-color:#4a96cf;color:#0a0b0d}button:disabled{opacity:.5;cursor:default}
:focus-visible{outline:2px solid #4a96cf;outline-offset:2px}
</style></head><body>${body}</body></html>`,
		{ status, headers },
	);
}

function errorPage(message: string): Response {
	return page(
		"Cannot connect",
		`<h1>Cannot connect this app</h1><p>${escapeHtml(message)}</p><p class="note">Go back to the app and start again.</p>`,
		new Headers(),
		400,
	);
}

function requestFailed(e: unknown): Response {
	// The library sets redirectTo only after checking that it belongs to the client.
	if (e instanceof OAuthRequestError) {
		return e.redirectTo ? Response.redirect(e.redirectTo, 302) : errorPage(e.description);
	}
	console.error("Authorization request failed:", (e as Error).message);
	return errorPage("The app sent an authorization request that is not valid.");
}

export const oauthConsentRoutes = new Hono<AppEnv>();

oauthConsentRoutes.get("/authorize", async (c) => {
	const user = c.var.principal;
	const oauth = getServers(c.env, new URL(c.req.url).origin).authorization.getOAuthApi(c.env);
	let client: Awaited<ReturnType<typeof oauth.describeConsent>>;
	let consent: Awaited<ReturnType<typeof oauth.beginConsent>>;
	try {
		const request = await oauth.parseAuthRequest(c.req.raw);
		client = await oauth.describeConsent(request);
		consent = await oauth.beginConsent(request);
	} catch (e) {
		return requestFailed(e);
	}

	const mailboxes = await listAuthorizedMailboxes(c.env, user);
	const requested = AGENT_CAPABILITIES.filter((cap) => client.scope.includes(`mail:${cap}`));
	const preselected: readonly AgentCapability[] = requested.length > 0 ? requested : ["read", "draft"];

	const scopeRow = (cap: AgentCapability) => {
		if (cap === "read") return `<label><input type="checkbox" checked disabled> ${SCOPE_LABELS.read}</label>`;
		const checked = preselected.includes(cap) ? " checked" : "";
		return `<label><input type="checkbox" name="scope" value="${cap}"${checked}> ${SCOPE_LABELS[cap]}</label>`;
	};
	const mailboxRow = (m: AuthorizedMailbox) =>
		`<label><input type="checkbox" name="mailbox" value="${escapeHtml(m.id)}"${mailboxes.length === 1 ? " checked" : ""}> ${escapeHtml(m.email)}</label>`;

	return page(
		"Connect an app",
		`<h1>Let ${escapeHtml(client.clientName)} use your email?</h1>
<p class="note">${
			client.clientDomain
				? `From <strong>${escapeHtml(client.clientDomain)}</strong>.`
				: "The app chose this name itself. It has not been verified."
		} After you decide, you return to <code>${escapeHtml(client.redirectHost)}</code>. You are signed in as ${escapeHtml(user.email)}.</p>
${client.redirectIsLoopback ? '<p class="warn">This goes to an app on your own computer. Continue only if you started connecting it just now.</p>' : ""}
<form method="post" action="/authorize">
<input type="hidden" name="handle" value="${escapeHtml(consent.handle)}">
<h2>In these inboxes</h2>
${mailboxes.length > 0 ? mailboxes.map(mailboxRow).join("\n") : '<p class="note">You have no agents yet. Create one first.</p>'}
<h2>It may</h2>
${AGENT_CAPABILITIES.map(scopeRow).join("\n")}
<p class="note">Sending and deleting also follow each agent's rules, which ask for your approval every time unless you change them.</p>
<div class="actions"><button class="primary" name="decision" value="allow"${mailboxes.length === 0 ? " disabled" : ""}>Allow</button>
<button name="decision" value="deny">Cancel</button></div></form>`,
		consent.headers,
	);
});

oauthConsentRoutes.post("/authorize", async (c) => {
	const user = c.var.principal;
	const origin = new URL(c.req.url).origin;
	const oauth = getServers(c.env, origin).authorization.getOAuthApi(c.env);
	const form = await c.req.formData();
	const handle = String(form.get("handle") ?? "");

	const redirect = (location: string, headers: Headers) => {
		headers.set("Location", location);
		headers.set("Cache-Control", "no-store");
		return new Response(null, { status: 302, headers });
	};

	try {
		if (form.get("decision") !== "allow") {
			const denied = await oauth.denyConsent(c.req.raw, handle);
			return redirect(denied.redirectTo, denied.headers);
		}

		const chosen = form.getAll("mailbox").map(String);
		// Only mailboxes this user can see now, whatever the form says.
		const mailboxes = (await listAuthorizedMailboxes(c.env, user)).filter((m) => chosen.includes(m.id));
		if (mailboxes.length === 0) return errorPage("Choose at least one inbox.");
		const wanted = form.getAll("scope").map(String);
		const scope = AGENT_CAPABILITIES.filter((cap) => cap === "read" || wanted.includes(cap)).map((cap) => `mail:${cap}`);

		const approved = await oauth.approveConsent(c.req.raw, handle, { scope });
		const { clientId } = approved.request;
		const { clientName } = await oauth.describeConsent(approved.request);

		const agentId = newId("agent");
		const now = Date.now();
		const db = c.env.IDENTITY_DB;
		await db.batch([
			// Connecting again replaces the earlier connection. An https client id is
			// shared by every installation of that app, so there each one is kept.
			...(clientId.startsWith("https://")
				? []
				: [
						db
							.prepare("UPDATE agents SET revoked_at = ? WHERE user_id = ? AND client_id = ? AND revoked_at IS NULL")
							.bind(now, user.userId, clientId),
					]),
			db
				.prepare(
					"INSERT INTO agents (id, tenant_id, user_id, client_id, name, scopes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
				)
				.bind(agentId, user.tenantId, user.userId, clientId, clientName.slice(0, 200), scope.join(" "), now),
			...mailboxes.map((m) =>
				db.prepare("INSERT INTO agent_mailboxes (agent_id, mailbox_id) VALUES (?, ?)").bind(agentId, m.id),
			),
		]);
		const { redirectTo } = await oauth.completeAuthorization({
			request: approved.request,
			userId: user.userId,
			metadata: { agentId },
			scope,
			props: { agentId, userId: user.userId } satisfies AgentProps,
		});
		await audit(c.env, user, {
			action: "agent.connect",
			target: agentId,
			outcome: "ok",
			detail: `${clientName.slice(0, 200)}: ${scope.join(" ")} on ${mailboxes.map((m) => m.id).join(", ")}`,
		});
		return redirect(redirectTo, approved.headers);
	} catch (e) {
		return requestFailed(e);
	}
});
