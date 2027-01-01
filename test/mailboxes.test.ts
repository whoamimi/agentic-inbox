// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { runInDurableObject } from "cloudflare:test";
import { beforeAll, describe, expect, it, vi } from "vitest";
import worker from "../workers/app";
import { getMailboxById } from "../workers/lib/mailbox-store";
import {
	all,
	type Client,
	createMailbox,
	createPlatformUser,
	createUser,
	deliver,
	env,
	listFolder,
	type MailboxResponse,
	messageWithAttachment,
	uniqueAddress,
} from "./helpers";

const DAY = 24 * 60 * 60 * 1000;

describe("tenant isolation and permissions", () => {
	let owner: Client;
	let member: Client;
	let outsider: Client;
	let box: MailboxResponse;
	let emailId: string;

	beforeAll(async () => {
		owner = await createPlatformUser("owner");
		member = await createPlatformUser("member");
		outsider = await createUser();
		box = await createMailbox(owner);
		await deliver({ to: box.email });
		emailId = (await listFolder(owner, box.id, "inbox"))[0].id;
	});

	it("gives every mailbox an id that is not its address", () => {
		expect(box.id).toMatch(/^mbx_[0-9a-f]{32}$/);
	});

	it("hides a mailbox from other tenants and from colleagues without access", async () => {
		for (const client of [outsider, member]) {
			expect(await (await client.get("/api/v1/mailboxes")).json()).not.toContainEqual(expect.objectContaining({ id: box.id }));
			for (const ref of [box.id, box.email]) {
				const base = `/api/v1/mailboxes/${ref}`;
				const attempts = await Promise.all([
					client.get(base),
					client.put(base, { settings: {} }),
					client.del(base),
					client.get(`${base}/emails?folder=inbox`),
					client.get(`${base}/emails/${emailId}`),
					client.del(`${base}/emails/${emailId}`),
					client.post(`${base}/emails`, { to: "x@y.test", from: box.email, subject: "s", text: "t" }),
					client.post(`${base}/emails/${emailId}/reply`, { to: "x@y.test", from: box.email, subject: "s", text: "t" }),
					client.post(`${base}/emails/${emailId}/forward`, { to: "x@y.test", from: box.email, subject: "s", text: "t" }),
					client.post(`${base}/drafts`, { body: "x" }),
					client.get(`${base}/search?query=Hello`),
					client.get(`${base}/folders`),
					client.get(`${base}/receipts`),
					client.get(`${base}/approvals`),
					client.get(`${base}/grants`),
					client.post(`${base}/aliases`, { address: uniqueAddress() }),
					client.get(`/agents/email-agent/${ref}/get-messages`),
				]);
				expect(attempts.map((r) => r.status)).toEqual(attempts.map(() => 404));
			}
		}
		expect(await env.FAKES.sent()).toEqual([]);
		expect(await listFolder(owner, box.id, "inbox")).toHaveLength(1);
	});

	it("limits a colleague to the permissions they were given, until removed", async () => {
		const base = `/api/v1/mailboxes/${box.id}`;
		const grant = (capabilities: string[]) => owner.put(`${base}/grants`, { email: member.user.email, capabilities });

		expect((await grant(["read"])).status).toBe(200);
		expect((await member.get(`${base}/emails/${emailId}`)).status).toBe(200);
		expect((await member.put(`${base}/emails/${emailId}`, { read: true })).status).toBe(403);
		expect((await member.del(`${base}/emails/${emailId}`)).status).toBe(403);
		expect((await member.post(`${base}/drafts`, { body: "x" })).status).toBe(403);
		expect((await member.del(base)).status).toBe(403);
		// The assistant can draft and organize, so reading alone is not enough to use it.
		expect((await member.get(`/agents/email-agent/${box.id}/get-messages`)).status).toBe(403);

		await grant(["read", "draft", "organize"]);
		expect((await member.put(`${base}/emails/${emailId}`, { read: true })).status).toBe(200);
		const draft = (await (await member.post(`${base}/drafts`, { body: "x" })).json()) as { id: string };
		expect((await member.del(`${base}/emails/${draft.id}`)).status).toBe(204);
		const send = { to: "x@y.test", from: box.email, subject: "s", text: "t" };
		expect((await member.post(`${base}/emails`, send)).status).toBe(403);

		expect((await owner.del(`${base}/grants/${member.user.userId}`)).status).toBe(204);
		expect((await member.get(`${base}/emails/${emailId}`)).status).toBe(404);
	});

	it("does not let a manager hand out permissions they lack, or share outside the tenant", async () => {
		const base = `/api/v1/mailboxes/${box.id}`;
		await owner.put(`${base}/grants`, { email: member.user.email, capabilities: ["manage"] });
		const other = await createPlatformUser("member");
		expect((await member.put(`${base}/grants`, { email: other.user.email, capabilities: ["send"] })).status).toBe(403);
		expect((await owner.put(`${base}/grants`, { email: outsider.user.email, capabilities: ["read"] })).status).toBe(404);
		await owner.del(`${base}/grants/${member.user.userId}`);
	});

	it("does not delete ordinary mail through the draft routes", async () => {
		const base = `/api/v1/mailboxes/${box.id}`;
		await owner.put(`${base}/grants`, { email: member.user.email, capabilities: ["draft", "organize"] });
		await member.post(`${base}/drafts`, { body: "x", draft_id: emailId });
		expect((await member.post(`${base}/emails/${emailId}/move`, { folderId: "draft" })).status).toBe(400);
		expect((await owner.get(`${base}/emails/${emailId}`)).status).toBe(200);
		await owner.del(`${base}/grants/${member.user.userId}`);
	});
});

/** How many pieces of attachments a mailbox holds. */
const fileRows = (doName: string) =>
	runInDurableObject(env.MAILBOX.get(env.MAILBOX.idFromName(doName)), (_i, state) =>
		[...state.storage.sql.exec("SELECT 1 FROM attachment_chunks")].length,
	);

describe("domain ownership", () => {
	it("allows only domains the tenant may use", async () => {
		const outsider = await createUser();
		const create = (email: string) => outsider.post("/api/v1/mailboxes", { email, name: "x" });
		expect((await create(uniqueAddress("corp.test"))).status).toBe(403);
		expect((await create("postmaster@shared.test")).status).toBe(403);
		expect((await create("ad.min@shared.test")).status).toBe(403);
		expect((await create("bob+tag@shared.test")).status).toBe(400);
		expect((await create(uniqueAddress("shared.test"))).status).toBe(201);
		expect((await create("me@own.test")).status).toBe(403);

		const claim = await outsider.post("/api/v1/domains", { domain: "own.test" });
		expect(claim.status).toBe(201);
		// Claiming proves nothing until the DNS record has been seen.
		expect((await create("me@own.test")).status).toBe(403);
		await env.IDENTITY_DB.prepare("UPDATE tenant_domains SET verified_at = 1 WHERE domain = 'own.test'").run();
		expect((await create("me@own.test")).status).toBe(201);
		// Another tenant cannot use it, and it cannot be dropped while in use.
		const other = await createUser();
		expect((await other.post("/api/v1/mailboxes", { email: "you@own.test", name: "x" })).status).toBe(403);
		expect((await outsider.del("/api/v1/domains/own.test")).status).toBe(409);
	});
});

it("verifies a domain from its DNS record, for one tenant only", async () => {
	const [first, second] = [await createUser(), await createUser()];
	const records: string[] = [];
	const realFetch = globalThis.fetch;
	const spy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const url = new URL(input instanceof Request ? input.url : String(input));
		if (url.hostname !== "cloudflare-dns.com") return realFetch(input, init);
		expect(url.searchParams.get("name")).toBe("_agentic-inbox.verify.test");
		return Response.json({ Status: 0, Answer: records.map((r) => ({ type: 16, data: `"${r}"` })) });
	});
	try {
		const claim = async (user: Client) => {
			const res = await user.post("/api/v1/domains", { domain: "Verify.test" });
			return ((await res.json()) as { record: { value: string } }).record.value;
		};
		const verify = async (user: Client) => (await user.post("/api/v1/domains/verify.test/verify")).status;
		const [mine, theirs] = [await claim(first), await claim(second)];
		expect(await verify(first)).toBe(400);
		records.push(theirs);
		expect(await verify(first)).toBe(400); // someone else's record proves nothing
		records.push(mine);
		expect(await verify(first)).toBe(200);
		expect(await verify(second)).toBe(409);
		const box = { email: "me@verify.test", name: "x" };
		expect((await first.post("/api/v1/mailboxes", box)).status).toBe(201);
	} finally {
		spy.mockRestore();
	}
});

describe("inbound routing", () => {
	let owner: Client;
	beforeAll(async () => {
		owner = await createPlatformUser();
	});

	it("delivers to the envelope recipient, not to whoever the headers name", async () => {
		const real = await createMailbox(owner);
		const named = await createMailbox(owner);
		await deliver({ to: real.email.toUpperCase(), headers: { To: named.email, Subject: "Mismatch" } });
		expect(await listFolder(owner, named.id, "inbox")).toEqual([]);
		const [email] = await listFolder(owner, real.id, "inbox");
		const full = (await (await owner.get(`/api/v1/mailboxes/${real.id}/emails/${email.id}`)).json()) as Record<string, string>;
		expect(full).toMatchObject({ subject: "Mismatch", recipient: named.email, delivered_to: real.email });
	});

	it("accepts a BCC that has no To header", async () => {
		const box = await createMailbox(owner);
		expect(await deliver({ to: box.email, headers: { Subject: "Blind" } })).toEqual({ rejected: null });
		expect(await listFolder(owner, box.id, "inbox")).toMatchObject([{ subject: "Blind", recipient: box.email }]);
	});

	it("delivers to aliases, and follows an address when it moves", async () => {
		const first = await createMailbox(owner);
		const second = await createMailbox(owner);
		const alias = uniqueAddress();
		const aliases = (id: string) => `/api/v1/mailboxes/${id}/aliases`;
		expect((await owner.post(aliases(first.id), { address: alias })).status).toBe(201);
		await deliver({ to: alias, headers: { Subject: "One" } });
		expect(await listFolder(owner, first.id, "inbox")).toMatchObject([{ subject: "One" }]);

		expect((await owner.post(aliases(second.id), { address: alias })).status).toBe(409);
		expect((await owner.del(`${aliases(first.id)}/${alias}`)).status).toBe(200);
		expect((await owner.post(aliases(second.id), { address: alias })).status).toBe(201);
		await deliver({ to: alias, headers: { Subject: "Two" } });
		expect(await listFolder(owner, first.id, "inbox")).toMatchObject([{ subject: "One" }]);
		expect(await listFolder(owner, second.id, "inbox")).toMatchObject([{ subject: "Two" }]);
	});

	it("keeps the id and the mail when the primary address changes", async () => {
		const box = await createMailbox(owner);
		await deliver({ to: box.email });
		const next = uniqueAddress();
		const base = `/api/v1/mailboxes/${box.id}`;
		await owner.post(`${base}/aliases`, { address: next });
		expect((await owner.del(`${base}/aliases/${box.email}`)).status).toBe(400); // still primary
		expect((await owner.put(`${base}/aliases/primary`, { address: next })).status).toBe(200);
		expect((await owner.del(`${base}/aliases/${box.email}`)).status).toBe(200);
		expect(await (await owner.get(base)).json()).toMatchObject({ id: box.id, email: next });
		expect(await listFolder(owner, box.id, "inbox")).toHaveLength(1);
		expect((await deliver({ to: box.email })).rejected).toContain("No such mailbox");
	});

	it("rejects unknown and suspended addresses", async () => {
		expect((await deliver({ to: uniqueAddress() })).rejected).toContain("No such mailbox");
		const box = await createMailbox(owner);
		await owner.put(`/api/v1/mailboxes/${box.id}/status`, { status: "suspended" });
		expect((await deliver({ to: box.email })).rejected).toContain("No such mailbox");
		expect((await owner.get(`/api/v1/mailboxes/${box.id}/emails?folder=inbox`)).status).toBe(403);
		await owner.put(`/api/v1/mailboxes/${box.id}/status`, { status: "active" });
		expect((await deliver({ to: box.email })).rejected).toBeNull();
	});

	it("leaves no files behind when a message cannot be stored", async () => {
		const box = await createMailbox(owner);
		await env.MAILBOX.get(env.MAILBOX.idFromName(box.id)).beginPurge();
		await expect(deliver({ to: box.email, raw: messageWithAttachment(box.email) })).rejects.toThrow();
		expect(await fileRows(box.id)).toBe(0);
	});

	it("delivers name+detail@ to name@", async () => {
		const box = await createMailbox(owner);
		const to = box.email.replace("@", "+news@");
		expect((await deliver({ to })).rejected).toBeNull();
		const [email] = await listFolder(owner, box.id, "inbox");
		const full = await owner.get(`/api/v1/mailboxes/${box.id}/emails/${email.id}`);
		expect(await full.json()).toMatchObject({ delivered_to: to });
		expect((await deliver({ to: uniqueAddress().replace("@", "+x@") })).rejected).toContain("No such mailbox");
	});

	it("keeps large files whole and deletes them with their email", async () => {
		const box = await createMailbox(owner);
		const bytes = new Uint8Array(2.5 * 1024 * 1024).map((_, i) => (i * 31) % 251);
		let binary = "";
		for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
		const file = { content: btoa(binary), filename: "big.bin", type: "application/octet-stream", disposition: "attachment" };
		const message = { to: "x@y.test", from: box.email, subject: "Big", text: "t", attachments: [file] };
		const { id } = (await (await owner.post(`/api/v1/mailboxes/${box.id}/emails`, message)).json()) as { id: string };
		const path = `/api/v1/mailboxes/${box.id}/emails/${id}`;
		const { attachments } = (await (await owner.get(path)).json()) as { attachments: { id: string }[] };
		const stored = new Uint8Array(await (await owner.get(`${path}/attachments/${attachments[0].id}`)).arrayBuffer());
		expect(stored.length).toBe(bytes.length);
		expect(stored.every((b, i) => b === bytes[i])).toBe(true);
		expect(await fileRows(box.id)).toBe(3);
		expect((await owner.del(path)).status).toBe(204);
		expect(await fileRows(box.id)).toBe(0);
	});
});

describe("deletion", () => {
	let owner: Client;
	beforeAll(async () => {
		owner = await createPlatformUser();
	});

	const rowCounts = (doName: string) =>
		runInDurableObject(env.MAILBOX.get(env.MAILBOX.idFromName(doName)), (_i, state) =>
			[...state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('emails', 'attachment_chunks')")].length,
		);

	it("erases mail, files and chat history, and frees the address", async () => {
		const box = await createMailbox(owner);
		await deliver({ to: box.email, raw: messageWithAttachment(box.email) });
		const [email] = await listFolder(owner, box.id, "inbox");
		const path = `/api/v1/mailboxes/${box.id}/emails/${email.id}`;
		const full = (await (await owner.get(path)).json()) as { attachments: { id: string }[] };
		const file = await owner.get(`${path}/attachments/${full.attachments[0].id}`);
		expect(await file.text()).toContain("secret numbers");
		expect(await fileRows(box.id)).toBe(1);

		const res = await owner.del(`/api/v1/mailboxes/${box.id}`);
		expect(res.status).toBe(202);

		expect((await owner.get(`/api/v1/mailboxes/${box.id}`)).status).toBe(404);
		expect(await rowCounts(box.id)).toBe(0);
		expect(await all("SELECT status, settings FROM mailboxes WHERE id = ?", box.id)).toEqual([
			{ status: "deleted", settings: "{}" },
		]);
		expect((await deliver({ to: box.email })).rejected).toContain("No such mailbox");

		// The same tenant can use the address again, and starts empty.
		const again = await createMailbox(owner, box.email);
		expect(again.id).not.toBe(box.id);
		expect(await listFolder(owner, again.id, "inbox")).toEqual([]);
	});

	it("holds a released address back from other tenants for a while", async () => {
		const before = await createUser();
		const after = await createUser();
		const address = uniqueAddress("shared.test");
		const box = await createMailbox(before, address);
		await before.del(`/api/v1/mailboxes/${box.id}`);
		expect((await after.post("/api/v1/mailboxes", { email: address, name: "x" })).status).toBe(409);
		await env.IDENTITY_DB.prepare("UPDATE mailbox_aliases SET released_at = ? WHERE address = ?")
			.bind(Date.now() - 31 * DAY, address)
			.run();
		expect((await after.post("/api/v1/mailboxes", { email: address, name: "x" })).status).toBe(201);
	});

	it("finishes interrupted deletions and expires disposable mailboxes on schedule", async () => {
		const stuck = await createMailbox(owner);
		await deliver({ to: stuck.email, raw: messageWithAttachment(stuck.email) });
		await env.IDENTITY_DB.prepare("UPDATE mailboxes SET status = 'deleting' WHERE id = ?").bind(stuck.id).run();

		expect((await owner.post("/api/v1/mailboxes", { email: uniqueAddress(), name: "x", kind: "disposable" })).status).toBe(400);
		const temp = await createMailbox(owner, uniqueAddress(), { kind: "disposable", ttlSeconds: 600 });
		await deliver({ to: temp.email, raw: messageWithAttachment(temp.email) });
		await env.IDENTITY_DB.prepare("UPDATE mailboxes SET expires_at = ? WHERE id = ?").bind(Date.now() - 1, temp.id).run();
		// It stops working at its expiry, without waiting for the schedule.
		expect((await deliver({ to: temp.email })).rejected).toContain("No such mailbox");

		await worker.scheduled({} as ScheduledController, env, {} as ExecutionContext);
		for (const { id } of [stuck, temp]) {
			expect((await getMailboxById(env, id))?.status).toBe("deleted");
			expect(await rowCounts(id)).toBe(0);
		}
	});

	it("removes files with an email and with a folder", async () => {
		const box = await createMailbox(owner);
		const base = `/api/v1/mailboxes/${box.id}`;
		const files = () => fileRows(box.id);
		await deliver({ to: box.email, raw: messageWithAttachment(box.email) });
		await deliver({ to: box.email, raw: messageWithAttachment(box.email) });
		const [a, b] = await listFolder(owner, box.id, "inbox");
		expect(await files()).toBe(2);
		expect((await owner.del(`${base}/emails/${a.id}`)).status).toBe(204);
		expect(await files()).toBe(1);
		const folder = (await (await owner.post(`${base}/folders`, { name: "Old" })).json()) as { id: string };
		await owner.post(`${base}/emails/${b.id}/move`, { folderId: folder.id });
		expect((await owner.del(`${base}/folders/${folder.id}`)).status).toBe(204);
		expect(await files()).toBe(0);
	});
});
