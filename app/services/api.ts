// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type {
	AgentEvent,
	Alias,
	Approval,
	AuditEntry,
	Capability,
	ConnectedAgent,
	Email,
	Folder,
	Grant,
	Mailbox,
	MailboxPolicy,
	Me,
	Member,
	Receipt,
	Role,
	TenantDomain,
} from "~/types";

const REQUEST_TIMEOUT_MS = 30_000;

export class ApiError extends Error {
	status: number;
	body: Record<string, unknown>;

	constructor(status: number, body: Record<string, unknown>) {
		super((body.error as string) || `Request failed: ${status}`);
		this.name = "ApiError";
		this.status = status;
		this.body = body;
	}
}

async function request<T>(
	url: string,
	options: RequestInit = {},
): Promise<T> {
	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

	// Combine caller signal (e.g. TanStack Query abort) with our timeout signal
	const signal = options.signal
		? AbortSignal.any([options.signal, controller.signal])
		: controller.signal;

	try {
		const res = await fetch(url, {
			...options,
			signal,
			headers: {
				"Content-Type": "application/json",
				...(options.headers as Record<string, string>),
			},
		});

		if (!res.ok) {
			const body = await res.json().catch(() => ({}));
			// The session ended. Sign in and come back to this page.
			if (res.status === 401 && !url.startsWith("/api/auth/")) {
				const { pathname, search } = window.location;
				window.location.assign(`/login?next=${encodeURIComponent(pathname + search)}`);
			}
			throw new ApiError(res.status, body as Record<string, unknown>);
		}

		if (res.status === 204) return undefined as T;

		const contentType = res.headers.get("content-type") ?? "";
		if (contentType.includes("application/json")) {
			return res.json() as Promise<T>;
		}
		return res.blob() as unknown as T;
	} finally {
		clearTimeout(timeout);
	}
}

function get<T>(url: string, opts?: { params?: Record<string, string>; responseType?: string; signal?: AbortSignal }) {
	const query = opts?.params ? `?${new URLSearchParams(opts.params)}` : "";
	return request<T>(`${url}${query}`, {
		method: "GET",
		signal: opts?.signal,
		...(opts?.responseType === "blob" ? { headers: { Accept: "*/*" } } : {}),
	});
}

function post<T>(url: string, body?: unknown, opts?: { signal?: AbortSignal }) {
	return request<T>(url, {
		method: "POST",
		signal: opts?.signal,
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function put<T>(url: string, body?: unknown) {
	return request<T>(url, {
		method: "PUT",
		body: body != null ? JSON.stringify(body) : undefined,
	});
}

function del<T>(url: string) {
	return request<T>(url, { method: "DELETE" });
}

// ---------- Typed response shapes ----------

interface EmailListResponse {
	emails: Email[];
	totalCount: number;
}

// ---------- API client ----------

/** What the server says about a message it was asked to send. */
export interface SendResult {
	id: string;
	receiptId: string;
	status: string;
}

const api = {
	// Signing in
	getAuthConfig: () => get<{ signup: boolean; access: boolean }>("/api/auth/config"),
	signUp: (email: string) => post<void>("/api/auth/signup", { email }),
	completeSignUp: (token: string, name: string, password: string) =>
		post<void>("/api/auth/complete", { token, name: name || undefined, password }),
	logIn: (email: string, password: string) => post<void>("/api/auth/login", { email, password }),
	logOut: () => post<void>("/api/auth/logout"),
	forgotPassword: (email: string) => post<void>("/api/auth/forgot", { email }),
	resetPassword: (token: string, password: string) => post<void>("/api/auth/reset", { token, password }),

	// The signed-in user and their organization
	getMe: () => get<Me>("/api/v1/me"),
	listMembers: () => get<Member[]>("/api/v1/members"),
	updateMember: (id: string, change: { role: Role; status: Member["status"] }) =>
		put<void>(`/api/v1/members/${id}`, change),
	listDomains: () => get<TenantDomain[]>("/api/v1/domains"),
	claimDomain: (domain: string) => post<TenantDomain>("/api/v1/domains", { domain }),
	verifyDomain: (domain: string) => post<TenantDomain>(`/api/v1/domains/${domain}/verify`),
	releaseDomain: (domain: string) => del<void>(`/api/v1/domains/${domain}`),
	listAgents: () => get<ConnectedAgent[]>("/api/v1/agents"),
	revokeAgent: (id: string) => del<void>(`/api/v1/agents/${id}`),
	listAudit: () => get<AuditEntry[]>("/api/v1/audit"),

	// Config
	getConfig: () =>
		get<{ domains: string[]; emailAddresses: string[] }>("/api/v1/config"),

	// Mailboxes
	listMailboxes: () => get<Mailbox[]>("/api/v1/mailboxes"),
	/** With `ttlSeconds` the mailbox is disposable and deletes itself. */
	createMailbox: (email: string, name: string, ttlSeconds?: number) =>
		post<Mailbox>("/api/v1/mailboxes", {
			email,
			name,
			...(ttlSeconds ? { kind: "disposable", ttlSeconds } : {}),
		}),
	getMailbox: (mailboxId: string) =>
		get<Mailbox>(`/api/v1/mailboxes/${mailboxId}`),
	updateMailbox: (mailboxId: string, settings: unknown) =>
		put<Mailbox>(`/api/v1/mailboxes/${mailboxId}`, { settings }),
	deleteMailbox: (mailboxId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}`),
	setMailboxStatus: (mailboxId: string, status: Mailbox["status"]) =>
		put<void>(`/api/v1/mailboxes/${mailboxId}/status`, { status }),
	updatePolicy: (mailboxId: string, policy: MailboxPolicy) =>
		put<MailboxPolicy>(`/api/v1/mailboxes/${mailboxId}/policy`, policy),
	updateTeam: (mailboxId: string, team: { agentRole: string; reportsTo: string | null }) =>
		put<void>(`/api/v1/mailboxes/${mailboxId}/team`, team),
	listEvents: (mailboxId: string) => get<AgentEvent[]>(`/api/v1/mailboxes/${mailboxId}/events`),
	addAlias: (mailboxId: string, address: string) =>
		post<Alias[]>(`/api/v1/mailboxes/${mailboxId}/aliases`, { address }),
	setPrimaryAlias: (mailboxId: string, address: string) =>
		put<Alias[]>(`/api/v1/mailboxes/${mailboxId}/aliases/primary`, { address }),
	removeAlias: (mailboxId: string, address: string) =>
		del<Alias[]>(`/api/v1/mailboxes/${mailboxId}/aliases/${encodeURIComponent(address)}`),
	listGrants: (mailboxId: string) => get<Grant[]>(`/api/v1/mailboxes/${mailboxId}/grants`),
	setGrant: (mailboxId: string, email: string, capabilities: Capability[]) =>
		put<void>(`/api/v1/mailboxes/${mailboxId}/grants`, { email, capabilities }),
	removeGrant: (mailboxId: string, userId: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/grants/${userId}`),
	listApprovals: (mailboxId: string) => get<Approval[]>(`/api/v1/mailboxes/${mailboxId}/approvals`),
	decideApproval: (mailboxId: string, id: string, decision: "approve" | "reject") =>
		post<Approval>(`/api/v1/mailboxes/${mailboxId}/approvals/${id}/${decision}`),
	listReceipts: (mailboxId: string) => get<Receipt[]>(`/api/v1/mailboxes/${mailboxId}/receipts`),

	// Emails
	listEmails: (mailboxId: string, params: Record<string, string>, opts?: { signal?: AbortSignal }) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/emails`, { params, signal: opts?.signal }),
	sendEmail: (mailboxId: string, email: unknown) =>
		post<SendResult>(`/api/v1/mailboxes/${mailboxId}/emails`, email),
	getEmail: (mailboxId: string, id: string, opts?: { signal?: AbortSignal }) =>
		get<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, { signal: opts?.signal }),
	updateEmail: (mailboxId: string, id: string, data: unknown) =>
		put<Email>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`, data),
	deleteEmail: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}`),
	moveEmail: (mailboxId: string, id: string, folderId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/emails/${id}/move`, { folderId }),
	getThread: (mailboxId: string, threadId: string, opts?: { signal?: AbortSignal }) =>
		get<Email[]>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}`, { signal: opts?.signal }),
	markThreadRead: (mailboxId: string, threadId: string) =>
		post<void>(`/api/v1/mailboxes/${mailboxId}/threads/${threadId}/read`),
	getAttachment: (mailboxId: string, emailId: string, attachmentId: string) =>
		get<Blob>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/attachments/${attachmentId}`, { responseType: "blob" }),
	saveDraft: (
		mailboxId: string,
		draft: {
			to?: string;
			cc?: string;
			bcc?: string;
			subject?: string;
			body: string;
			in_reply_to?: string;
			thread_id?: string;
			draft_id?: string;
		},
	) => post<{ id: string }>(`/api/v1/mailboxes/${mailboxId}/drafts`, draft),
	replyToEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<SendResult>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/reply`, email),
	forwardEmail: (mailboxId: string, emailId: string, email: unknown) =>
		post<SendResult>(`/api/v1/mailboxes/${mailboxId}/emails/${emailId}/forward`, email),

	// Folders
	listFolders: (mailboxId: string) =>
		get<Folder[]>(`/api/v1/mailboxes/${mailboxId}/folders`),
	createFolder: (mailboxId: string, name: string) =>
		post<Folder>(`/api/v1/mailboxes/${mailboxId}/folders`, { name }),
	updateFolder: (mailboxId: string, id: string, name: string) =>
		put<Folder>(`/api/v1/mailboxes/${mailboxId}/folders/${id}`, { name }),
	deleteFolder: (mailboxId: string, id: string) =>
		del<void>(`/api/v1/mailboxes/${mailboxId}/folders/${id}`),

	// Search
	searchEmails: (mailboxId: string, params: Record<string, string>) =>
		get<EmailListResponse | Email[]>(`/api/v1/mailboxes/${mailboxId}/search`, { params }),
};

export default api;
