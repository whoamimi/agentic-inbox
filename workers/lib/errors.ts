// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { Context } from "hono";
import { ZodError } from "zod";

/** An error whose message is safe to show to the caller. */
export class AppError extends Error {
	constructor(
		readonly status: 400 | 401 | 403 | 404 | 409 | 410 | 429 | 502 | 503,
		message: string,
	) {
		super(message);
		this.name = "AppError";
	}
}

/**
 * The caller may not do this. A mailbox the caller cannot see at all is
 * reported as 404, so the response does not reveal that it exists.
 */
export class AuthorizationError extends AppError {
	constructor(status: 401 | 403 | 404, message: string) {
		super(status, message);
		this.name = "AuthorizationError";
	}
}

/** Turn a thrown error into a response without leaking internals. */
export function handleError(error: Error, c: Context): Response {
	if (error instanceof AppError) return c.json({ error: error.message }, error.status);
	if (error instanceof ZodError) {
		const issue = error.issues[0];
		const field = issue?.path.join(".");
		return c.json({ error: field ? `${field}: ${issue.message}` : (issue?.message ?? "Invalid request") }, 400);
	}
	if (error instanceof SyntaxError) return c.json({ error: "Invalid JSON" }, 400);
	console.error("Unhandled error:", error.message, error.stack);
	return c.json({ error: "Internal error" }, 500);
}
