// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { beforeAll, expect, it } from "vitest";
import { getMailboxByAddress } from "../workers/lib/mailbox-store";
import { type Client, createPlatformUser, createUser, deliver, env, listFolder } from "./helpers";

// A mailbox the way earlier versions stored it: registered in R2 under its
// address, with that address as the name of its Durable Object.
const ADDRESS = "old@corp.test";
const FILE = "attachments/e1/a1/old.txt";

beforeAll(async () => {
	await env.BUCKET.put(`mailboxes/${ADDRESS}.json`, JSON.stringify({ fromName: "Old", agentSystemPrompt: "Be brief." }));
	await env.BUCKET.put(FILE, "old file");
	await env.BUCKET.put("attachments/other/a2/keep.txt", "another mailbox's file");
	await env.MAILBOX.get(env.MAILBOX.idFromName(ADDRESS)).createEmail(
		"inbox",
		{ id: "e1", subject: "From before", sender: "a@b.test", recipient: ADDRESS, date: "2026-01-01T00:00:00Z", body: "x" },
		[{ id: "a1", email_id: "e1", filename: "old.txt", mimetype: "text/plain", size: 8, content_id: null, disposition: "attachment" }],
	);
});

it("takes over mailboxes from the R2 registry with their mail, under a new id", async () => {
	// Mail arriving before anyone has signed in triggers the import.
	expect((await deliver({ to: ADDRESS, headers: { Subject: "After" } })).rejected).toBeNull();
	const mailbox = (await getMailboxByAddress(env, ADDRESS))!;
	expect(mailbox).toMatchObject({ doName: ADDRESS, settings: { fromName: "Old", agentSystemPrompt: "Be brief." } });
	expect(mailbox.id).toMatch(/^mbx_/);

	const owner: Client = await createPlatformUser();
	const subjects = (await listFolder(owner, mailbox.id, "inbox")).map((e) => e.subject);
	expect(subjects.sort()).toEqual(["After", "From before"]);
	const file = await owner.get(`/api/v1/mailboxes/${mailbox.id}/emails/e1/attachments/a1`);
	expect(await file.text()).toBe("old file");

	// It has no individual owner, so only administrators see it until it is shared.
	for (const client of [await createPlatformUser("member"), await createUser()]) {
		expect((await client.get(`/api/v1/mailboxes/${mailbox.id}`)).status).toBe(404);
	}

	// Deleting it takes only its own files, and it does not come back.
	expect((await owner.del(`/api/v1/mailboxes/${mailbox.id}`)).status).toBe(202);
	expect(await env.BUCKET.head(FILE)).toBeNull();
	expect(await env.BUCKET.head(`mailboxes/${ADDRESS}.json`)).toBeNull();
	expect(await env.BUCKET.head("attachments/other/a2/keep.txt")).not.toBeNull();
	expect((await deliver({ to: ADDRESS })).rejected).toContain("No such mailbox");
});
