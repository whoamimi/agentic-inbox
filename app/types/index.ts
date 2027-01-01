// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

export interface SignatureSettings {
	enabled: boolean;
	text: string;
	html?: string;
}

export interface MailboxSettings {
	fromName?: string;
	forwarding?: { enabled: boolean; email: string };
	signature?: SignatureSettings;
	autoReply?: { enabled: boolean; subject: string; message: string };
	agentSystemPrompt?: string;
}

export type Capability = "read" | "draft" | "organize" | "delete" | "send" | "manage";

export type PolicyDecision = "approve" | "allow" | "deny";

export interface MailboxPolicy {
	agentSend: PolicyDecision;
	agentDelete: PolicyDecision;
	autoDraft: boolean;
}

export interface Alias {
	address: string;
	isPrimary: boolean;
}

export interface Mailbox {
	/** Never changes. The address can. */
	id: string;
	/** The primary address, used for sending. */
	email: string;
	name: string;
	kind: "standard" | "disposable";
	status: "active" | "suspended";
	expiresAt: number | null;
	/** What the signed-in user may do here. */
	capabilities: Capability[];
	policy: MailboxPolicy;
	/** The mailbox whose assistant this one's reports to. */
	reportsTo: string | null;
	agentRole: string;
	// Only when a single mailbox is loaded:
	aliases?: Alias[];
	settings?: MailboxSettings;
}

export interface Grant {
	userId: string;
	email: string;
	name: string;
	capabilities: Capability[];
}

export interface Approval {
	id: string;
	action: "send" | "delete";
	emailId: string;
	requesterName: string;
	recipient: string | null;
	subject: string | null;
	status: string;
	error: string | null;
	createdAt: number;
	expiresAt: number;
	decidedAt: number | null;
}

export interface AgentEvent {
	id: string;
	kind: "approval" | "escalated" | "blocked" | "failed" | "handed_off";
	subject: string | null;
	detail: string;
	createdAt: number;
	notifiedAt: number | null;
	notifyError: string | null;
}

export interface Receipt {
	id: string;
	from: string;
	recipients: { to: string[]; cc: string[]; bcc: string[] };
	status: string;
	error: string | null;
	createdAt: number;
}

export type Role = "owner" | "admin" | "member";

export interface Me {
	id: string;
	email: string;
	name: string;
	role: Role;
	via: "access" | "session" | "dev" | "internal";
	isAdmin: boolean;
}

export interface Member {
	id: string;
	email: string;
	name: string;
	role: Role;
	status: "active" | "disabled";
}

export interface TenantDomain {
	domain: string;
	verified: boolean;
	record: { type: string; name: string; value: string };
}

export interface ConnectedAgent {
	id: string;
	name: string;
	scopes: string[];
	mailboxes: string;
	userEmail: string;
	createdAt: number;
}

export interface AuditEntry {
	id: string;
	principal: string;
	action: string;
	target: string | null;
	outcome: string;
	detail: string | null;
	createdAt: number;
}

export interface Email {
	id: string;
	thread_id?: string | null;
	folder_id?: string | null;
	subject: string;
	sender: string;
	recipient: string;
	cc?: string;
	bcc?: string;
	date: string;
	read: boolean;
	starred: boolean;
	body?: string | null;
	in_reply_to?: string | null;
	email_references?: string | null;
	message_id?: string | null;
	raw_headers?: string | null;
	attachments?: Attachment[];
	snippet?: string | null;
	// Thread aggregate fields (only present in threaded list view)
	thread_count?: number;
	thread_unread_count?: number;
	participants?: string;
	needs_reply?: boolean;
	has_draft?: boolean;
}

export interface Attachment {
	id: string;
	filename: string;
	mimetype: string;
	size: number;
	content_id?: string;
	disposition?: string;
}

export interface Folder {
	id: string;
	name: string;
	unreadCount: number;
}
