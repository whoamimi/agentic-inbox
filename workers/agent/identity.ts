// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { Capability } from "../lib/principal";

/** Set by app.ts on requests to EmailAgent, after removing any the client sent. */
export const USER_ID_HEADER = "x-inbox-user-id";

/**
 * What a person needs in order to talk to a mailbox's assistant. Its chat
 * history is shared and it can do all of these things, so all are required.
 */
export const AGENT_PERMISSIONS = ["read", "draft", "organize"] as const satisfies readonly Capability[];
