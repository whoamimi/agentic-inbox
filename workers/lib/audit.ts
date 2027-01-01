// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { Env } from "../types";
import { newId } from "./crypto";
import { type Principal, principalLabel } from "./principal";

export interface AuditEntry {
	action: string;
	target?: string | null;
	outcome: "ok" | "denied" | "pending" | "error";
	detail?: string;
}

/**
 * Record a security-relevant action. Never throws: losing an audit row must not
 * undo or block an action that has already happened.
 */
export async function audit(env: Env, principal: Principal, entry: AuditEntry): Promise<void> {
	try {
		await env.IDENTITY_DB.prepare(
			`INSERT INTO audit_log (id, tenant_id, principal, action, target, outcome, detail, created_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
		)
			.bind(
				newId("aud"),
				principal.tenantId,
				principalLabel(principal),
				entry.action,
				entry.target ?? null,
				entry.outcome,
				entry.detail ?? null,
				Date.now(),
			)
			.run();
	} catch (e) {
		console.error("Audit write failed:", entry.action, (e as Error).message);
	}
}
