// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

/** How the calling agent's identity travels from the OAuth layer to EmailMCP. */

/** What a token carries: who it stands for, never what they may do. */
export type AgentProps = {
	agentId: string;
	userId: string;
};

/** Set on requests to the MCP Durable Object, after removing any the client sent. */
export const AGENT_ID_HEADER = "x-inbox-agent-id";
export const AGENT_SCOPES_HEADER = "x-inbox-agent-scopes";
