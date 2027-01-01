// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/**
 * Hono middleware for routes that act on one mailbox.
 *
 * `mailbox("send")` resolves the mailbox named in the URL, by id or address,
 * and checks that the signed-in user has every listed permission on it. Only
 * then does it set `c.var.mailbox` and `c.var.mailboxStub`. A route that
 * forgets this middleware has neither, so it fails instead of leaking.
 */
import { createMiddleware } from "hono/factory";
import type { MailboxDO } from "../durableObject";
import type { Env } from "../types";
import { authorizeMailbox, type AuthorizedMailbox } from "./authz";
import { getMailboxStub } from "./email-helpers";
import type { Capability, UserPrincipal } from "./principal";

export type AppEnv = {
	Bindings: Env;
	Variables: {
		principal: UserPrincipal;
	};
};

export type MailboxContext = {
	Bindings: Env;
	Variables: AppEnv["Variables"] & {
		mailbox: AuthorizedMailbox;
		mailboxStub: DurableObjectStub<MailboxDO>;
	};
};

export function mailbox(...required: [Capability, ...Capability[]]) {
	return createMiddleware<MailboxContext>(async (c, next) => {
		const ref = c.req.param("mailboxId");
		if (!ref) return c.json({ error: "Mailbox ID required" }, 400);
		const authorized = await authorizeMailbox(c.env, c.var.principal, ref, ...required);
		c.set("mailbox", authorized);
		c.set("mailboxStub", getMailboxStub(c.env, authorized));
		await next();
	});
}
