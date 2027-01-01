// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { routeAgentRequest } from "agents";
import { Hono } from "hono";
import { createRequestHandler } from "react-router";
import { AGENT_PERMISSIONS, USER_ID_HEADER } from "./agent/identity";
import { type InboundEmail, receiveEmail } from "./inbound";
import { app as apiApp } from "./index";
import { authenticate, isSameOrigin } from "./lib/authn";
import { authorizeMailbox } from "./lib/authz";
import { AuthorizationError, handleError } from "./lib/errors";
import { runMaintenance } from "./lib/lifecycle";
import type { AppEnv } from "./lib/mailbox";
import { handleOAuthRequest, isOAuthPath, oauthConsentRoutes } from "./oauth";
import { authRoutes } from "./routes/auth";
import type { Env } from "./types";

export { MailboxDO } from "./durableObject";
export { EmailAgent } from "./agent";
export { EmailMCP } from "./mcp";

declare module "react-router" {
	export interface AppLoadContext {
		cloudflare: {
			env: Env;
			ctx: ExecutionContext;
		};
	}
}

const requestHandler = createRequestHandler(
	() => import("virtual:react-router/server-build"),
	import.meta.env.MODE,
);

// Main app that wraps the API and adds React Router fallback
const app = new Hono<AppEnv>();
app.onError(handleError);

// -- OAuth ----------------------------------------------------------

// MCP clients and OAuth endpoints carry their own credentials, never the
// user's cookie, so they are handled before anything that looks at one.
app.use("*", async (c, next) => {
	if (!isOAuthPath(new URL(c.req.url).pathname)) return next();
	return handleOAuthRequest(c.req.raw, c.env, c.executionCtx as ExecutionContext);
});

// -- Authentication -------------------------------------------------

// Cookies and Access credentials are sent along with requests that other sites
// trigger. Refuse those wherever they could change something. WebSockets count:
// browsers let any site open one.
app.use("*", async (c, next) => {
	const isRead = c.req.method === "GET" || c.req.method === "HEAD";
	const isWebSocket = c.req.header("upgrade")?.toLowerCase() === "websocket";
	if ((!isRead || isWebSocket) && !isSameOrigin(c.req.raw)) {
		return c.json({ error: "Cross-site request refused" }, 403);
	}
	return next();
});

// Sign-in itself has to work for people who are not signed in.
app.route("/api/auth", authRoutes);

const PUBLIC_PAGES = new Set(["/welcome", "/login", "/signup", "/forgot", "/complete"]);

// Every request past this point has a principal, or is a page that shows
// nobody's data.
app.use("*", async (c, next) => {
	const { pathname, search } = new URL(c.req.url);
	// `/login.data` and the like: React Router's requests for a page's data.
	const isPublic = PUBLIC_PAGES.has(pathname.replace(/\.data$/, "")) || pathname === "/__manifest";
	if (isPublic) return next();

	const principal = await authenticate(c.env, c.req.raw);
	if (principal) {
		c.set("principal", principal);
		return next();
	}
	const isPage = c.req.method === "GET" && !/^\/(api|agents)\//.test(pathname);
	if (!isPage) return c.json({ error: "Sign in to continue" }, 401);
	return c.redirect(`/login?next=${encodeURIComponent(pathname.replace(/\.data$/, "") + search)}`);
});

app.route("/", oauthConsentRoutes);

// -- API and agents -------------------------------------------------

// Mount the API routes
app.route("/", apiApp);
app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

// Agent WebSocket routing - must be before React Router catch-all.
// routeAgentRequest would reach any Durable Object by name, so only let it see
// the mailbox assistant, and only under the name of a mailbox the user can use.
app.all("/agents/:agent/:mailbox/*", async (c) => {
	if (c.req.param("agent") !== "email-agent") throw new AuthorizationError(404, "Agent not found");
	const mailbox = await authorizeMailbox(c.env, c.var.principal, c.req.param("mailbox"), ...AGENT_PERMISSIONS);

	const url = new URL(c.req.url);
	const rest = url.pathname.split("/").slice(4).join("/");
	url.pathname = `/agents/email-agent/${mailbox.doName}${rest ? `/${rest}` : ""}`;
	const headers = new Headers(c.req.raw.headers);
	headers.set(USER_ID_HEADER, c.var.principal.userId);
	const response = await routeAgentRequest(new Request(url, new Request(c.req.raw, { headers })), c.env);
	return response ?? c.text("Agent not found", 404);
});
app.all("/agents/*", (c) => c.text("Agent not found", 404));

// React Router catch-all: serves the SPA for all non-API routes
app.all("*", async (c) => {
	const response = await requestHandler(c.req.raw, {
		cloudflare: { env: c.env, ctx: c.executionCtx as ExecutionContext },
	});
	const headers = new Headers(response.headers);
	// Keep other sites from framing the app and tricking people into clicking.
	headers.set("X-Frame-Options", "DENY");
	return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
});

// Export the Hono app as the default export with an email handler
export default {
	fetch: app.fetch,
	async email(event: InboundEmail, env: Env, ctx: ExecutionContext) {
		try {
			await receiveEmail(event, env, ctx);
		} catch (e) {
			console.error("Failed to process incoming email:", (e as Error).message, (e as Error).stack);
			// Re-throw so Cloudflare's email routing can retry delivery or bounce the message.
			// Swallowing the error would silently drop the email.
			throw e;
		}
	},
	async scheduled(_event: ScheduledController, env: Env, _ctx: ExecutionContext) {
		await runMaintenance(env);
	},
};
