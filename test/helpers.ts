// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { createExecutionContext, type D1Migration, waitOnExecutionContext } from "cloudflare:test";
import { env as rawEnv } from "cloudflare:workers";
import { expect } from "vitest";
import worker from "../workers/app";
import type { InboundEmail } from "../workers/inbound";
import { loadUser } from "../workers/lib/authz";
import { newId } from "../workers/lib/crypto";
import { PLATFORM_TENANT_ID, type Role, type UserPrincipal } from "../workers/lib/principal";
import { createSession } from "../workers/lib/authn";
import type { Env } from "../workers/types";

export interface SentMessage {
	to: string | string[];
	cc?: string[];
	from: string | { email: string; name: string };
	subject: string;
	html?: string;
	text?: string;
	headers?: Record<string, string>;
}

interface TestEnv extends Env {
	BUCKET: R2Bucket;
	TEST_MIGRATIONS: D1Migration[];
	FAKES: {
		sent(): Promise<SentMessage[]>;
		aiCalls(): Promise<{ model: string; system: string; text: string; tools: string[] }[]>;
		failNextSend(reason: string): Promise<void>;
		/** What the chat model does with emails whose subject contains `subject`. */
		onEmail(subject: string, tool: string, input: unknown, mailbox?: string): Promise<void>;
		reset(): Promise<void>;
	};
}

export const env = rawEnv as unknown as TestEnv;
export const ORIGIN = "https://inbox.test";

/** Send a request through the Worker and wait for its background work. */
export async function request(path: string, init: RequestInit = {}, overrides: Partial<Env> = {}): Promise<Response> {
	const ctx = createExecutionContext();
	const response = await worker.fetch(
		new Request(new URL(path, ORIGIN), { redirect: "manual", ...init }),
		{ ...env, ...overrides } as Env,
		ctx,
	);
	await waitOnExecutionContext(ctx);
	return response;
}

export interface Client {
	user: UserPrincipal;
	cookie: string;
	get(path: string): Promise<Response>;
	post(path: string, body?: unknown): Promise<Response>;
	put(path: string, body?: unknown): Promise<Response>;
	del(path: string): Promise<Response>;
}

export function clientFor(user: UserPrincipal, cookie: string): Client {
	const send = (method: string) => (path: string, body?: unknown) =>
		request(path, {
			method,
			headers: { cookie, origin: ORIGIN, "Content-Type": "application/json" },
			...(body === undefined ? {} : { body: JSON.stringify(body) }),
		});
	return { user, cookie, get: send("GET"), post: send("POST"), put: send("PUT"), del: send("DELETE") };
}

/** Create a user directly in the database and sign them in. */
export async function createUser(options: { tenantId?: string; role?: Role; email?: string } = {}): Promise<Client> {
	const id = newId("usr");
	const { role = "owner", email = `${id}@people.test` } = options;
	const tenantId = options.tenantId ?? newId("tenant");
	await env.IDENTITY_DB.batch([
		env.IDENTITY_DB.prepare("INSERT OR IGNORE INTO tenants (id, name, created_at) VALUES (?, 'Test', 0)").bind(tenantId),
		env.IDENTITY_DB.prepare(
			"INSERT INTO users (id, tenant_id, role, email, name, created_at) VALUES (?, ?, ?, ?, 'Test', 0)",
		).bind(id, tenantId, role, email),
	]);
	const cookie = (await createSession(env, id)).split(";")[0];
	return clientFor((await loadUser(env, id, "session"))!, cookie);
}

/** A user in the operator's tenant, who may use corp.test. */
export const createPlatformUser = (role: Role = "owner") => createUser({ tenantId: PLATFORM_TENANT_ID, role });

export interface MailboxResponse {
	id: string;
	email: string;
	status: string;
	capabilities: string[];
	aliases?: { address: string; isPrimary: boolean }[];
}

let counter = 0;
export const uniqueAddress = (domain = "corp.test") => `box${++counter}-${Date.now().toString(36)}@${domain}`;

export async function createMailbox(
	client: Client,
	email = uniqueAddress(),
	extra: Record<string, unknown> = {},
): Promise<MailboxResponse> {
	const res = await client.post("/api/v1/mailboxes", { email, name: "Box", ...extra });
	expect(res.status, await res.clone().text()).toBe(201);
	return res.json();
}

/** Deliver a raw message and report whether it was rejected. */
export async function deliver(options: {
	to: string;
	from?: string;
	headers?: Record<string, string>;
	body?: string;
	raw?: string;
}): Promise<{ rejected: string | null }> {
	const headers = { From: "Ann <ann@outside.test>", Subject: "Hello", "Message-ID": `<${crypto.randomUUID()}@outside.test>`, ...options.headers };
	const raw =
		options.raw ??
		`${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join("\r\n")}\r\n\r\n${options.body ?? "Hi there, how are you?"}\r\n`;
	const bytes = new TextEncoder().encode(raw);
	let rejected: string | null = null;
	const event: InboundEmail = {
		to: options.to,
		from: options.from ?? "ann@outside.test",
		raw: new Response(bytes).body!,
		rawSize: bytes.byteLength,
		setReject: (reason) => void (rejected = reason),
	};
	const ctx = createExecutionContext();
	await worker.email(event, env, ctx);
	await waitOnExecutionContext(ctx);
	return { rejected };
}

export interface EmailRow {
	id: string;
	subject: string;
	sender: string;
	recipient: string;
	thread_id: string;
	delivered_to?: string | null;
	attachments?: { id: string; filename: string }[];
	body?: string;
}

export async function listFolder(client: Client, mailboxId: string, folder: string): Promise<EmailRow[]> {
	const res = await client.get(`/api/v1/mailboxes/${mailboxId}/emails?folder=${folder}`);
	expect(res.status).toBe(200);
	return ((await res.json()) as { emails: EmailRow[] }).emails;
}

export async function all<T>(sql: string, ...params: unknown[]): Promise<T[]> {
	return (await env.IDENTITY_DB.prepare(sql).bind(...params).all<T>()).results;
}

/** A multipart message with one attachment. */
export const messageWithAttachment = (to: string) =>
	[
		"From: Ann <ann@outside.test>",
		`To: ${to}`,
		"Subject: Report",
		`Message-ID: <${crypto.randomUUID()}@outside.test>`,
		"MIME-Version: 1.0",
		'Content-Type: multipart/mixed; boundary="b"',
		"",
		"--b",
		"Content-Type: text/plain",
		"",
		"See attached.",
		"--b",
		'Content-Type: text/plain; name="report.txt"',
		'Content-Disposition: attachment; filename="report.txt"',
		"",
		"secret numbers",
		"--b--",
		"",
	].join("\r\n");
