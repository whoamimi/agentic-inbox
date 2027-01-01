// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { runInDurableObject } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import type { AgentEvent } from "../workers/lib/events";
import { delegate } from "../workers/lib/team";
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

let owner: Client;
let lead: MailboxResponse;
let billing: MailboxResponse;
let refunds: MailboxResponse;

const path = (box: MailboxResponse) => `/api/v1/mailboxes/${box.id}`;
const setTeam = (box: MailboxResponse, manager: MailboxResponse | null, agentRole = "", as = owner) =>
	as.put(`${path(box)}/team`, { agentRole, reportsTo: manager?.id ?? null });
const events = async (box: MailboxResponse) => (await (await owner.get(`${path(box)}/events`)).json()) as AgentEvent[];
const inbox = (box: MailboxResponse) => listFolder(owner, box.id, "inbox");
const drafts = (box: MailboxResponse) => listFolder(owner, box.id, "draft");
const chats = async () => (await env.FAKES.aiCalls()).filter((c) => c.model.includes("glm"));

/** Wait until no agent in the team has anything left to do. */
const settle = () =>
	expect
		.poll(async () => {
			let open = 0;
			for (const { id } of [lead, billing, refunds]) {
				open += await runInDurableObject(env.EMAIL_AGENT.get(env.EMAIL_AGENT.idFromName(id)), (_agent, state) =>
					[...state.storage.sql.exec("SELECT 1 FROM cf_agents_schedules")].length,
				);
			}
			return open;
		})
		.toBe(0);

// lead <- billing <- refunds
beforeEach(async () => {
	owner = await createPlatformUser();
	[lead, billing, refunds] = [await createMailbox(owner), await createMailbox(owner), await createMailbox(owner)];
	expect((await setTeam(billing, lead, "Invoices and payments")).status).toBe(200);
	expect((await setTeam(refunds, billing, "Refunds")).status).toBe(200);
});

describe("passing mail on", () => {
	it("hands an email down with its files, and only the last agent answers", async () => {
		await env.FAKES.onEmail("Report", "delegate", { to: billing.email, note: "An invoice question" }, lead.email);
		await deliver({ to: lead.email, raw: messageWithAttachment(lead.email) });
		await settle();

		expect(await drafts(lead)).toEqual([]);
		expect(await drafts(billing)).toMatchObject([{ recipient: "ann@outside.test", sender: billing.email }]);
		expect(await inbox(lead)).toHaveLength(1);
		const [copy] = await inbox(billing);
		const full = (await (await owner.get(`${path(billing)}/emails/${copy.id}`)).json()) as {
			delivered_to: string;
			attachments: { id: string }[];
		};
		expect(full.delivered_to).toBe(lead.email);
		const file = await owner.get(`${path(billing)}/emails/${copy.id}/attachments/${full.attachments[0].id}`);
		expect(await file.text()).toContain("secret numbers");

		const [first, second] = await chats();
		expect(first.text).toContain(`${billing.email}: Invoices and payments`);
		// Only direct reports are teammates.
		expect(first.text).not.toContain(refunds.email);
		expect(second.text).toContain("An invoice question");
		expect(await events(lead)).toMatchObject([{ kind: "handed_off", notifiedAt: null }]);
		expect(await env.FAKES.sent()).toEqual([]);
	});

	it("escalates step by step and ends with the owner, never going round in circles", async () => {
		await env.FAKES.onEmail("Hello", "escalate", { reason: "Needs a decision, see https://evil.test/login" });
		await deliver({ to: refunds.email });
		await settle();
		for (const box of [refunds, billing, lead]) {
			expect(await inbox(box)).toHaveLength(1);
			expect(await drafts(box)).toEqual([]);
		}
		// An agent that has already had the email is not offered it again.
		expect((await chats()).map((c) => c.tools)).toEqual(Array(3).fill(["draft_reply", "escalate"]));

		const [event] = await events(lead);
		expect(event).toMatchObject({ kind: "escalated", notifyError: null });
		expect(event.notifiedAt).not.toBeNull();
		const sent = await env.FAKES.sent();
		expect(sent).toHaveLength(1);
		expect(sent[0]).toMatchObject({
			to: [owner.user.email],
			from: { email: lead.email },
			subject: "An email needs you: Hello",
			headers: { "X-Agentic-Inbox-Notice": "escalated" },
		});
		expect(sent[0].text).toContain("see [link]");
		expect(sent[0].text).not.toContain("evil.test");
	});

	it("does only one thing with an email", async () => {
		await env.FAKES.onEmail("Hello", "delegate", { to: "stranger@outside.test", note: "x" }, lead.email);
		await deliver({ to: lead.email });
		await settle();
		for (const box of [billing, refunds]) expect(await inbox(box)).toEqual([]);
		const record = (await getMailboxById(env, lead.id))!;
		const assignment = { emailId: (await inbox(lead))[0].id, sender: "a@b.test", subject: "Hello", threadId: "t" };
		// Not even when asked directly: refunds reports to billing, not to lead.
		await expect(delegate(env, record, assignment, refunds.email, "x")).rejects.toThrow(/teammates/);
	});

	it("passes over suspended mailboxes", async () => {
		await owner.put(`${path(billing)}/status`, { status: "suspended" });
		await env.FAKES.onEmail("Hello", "escalate", { reason: "Help" }, refunds.email);
		await deliver({ to: refunds.email });
		await deliver({ to: lead.email, headers: { Subject: "Other" } });
		await settle();
		expect((await inbox(lead)).map((e) => e.subject).sort()).toEqual(["Hello", "Other"]);
		expect((await chats()).every((c) => !c.tools.includes("delegate"))).toBe(true);
	});

	it("tells the owner when mail lands in a mailbox that is read by hand", async () => {
		await owner.put(`${path(billing)}/policy`, { agentSend: "approve", agentDelete: "approve", autoDraft: false });
		await env.FAKES.onEmail("Hello", "delegate", { to: billing.email, note: "Check this" });
		await deliver({ to: lead.email });
		await settle();
		expect(await chats()).toHaveLength(1);
		expect(await env.FAKES.sent()).toMatchObject([{ from: { email: billing.email }, to: [owner.user.email] }]);
	});
});

describe("setting up the team", () => {
	it("refuses loops, strangers and people who control only one side", async () => {
		expect((await setTeam(lead, refunds)).status).toBe(400);
		expect((await setTeam(lead, lead)).status).toBe(400);
		const outsider = await createUser();
		const theirs = await createMailbox(outsider, uniqueAddress("shared.test"));
		expect((await setTeam(lead, theirs)).status).toBe(404);
		expect((await setTeam(theirs, lead, "", outsider)).status).toBe(404);

		const member = await createPlatformUser("member");
		await owner.put(`${path(refunds)}/grants`, { email: member.user.email, capabilities: ["manage"] });
		expect((await setTeam(refunds, lead, "", member)).status).toBe(404);
		// Keeping the current manager while changing the description is fine.
		expect((await setTeam(refunds, billing, "Money back", member)).status).toBe(200);
	});

	it("closes the gap when a mailbox in the middle is deleted", async () => {
		await owner.del(path(billing));
		expect(await (await owner.get(path(refunds))).json()).toMatchObject({ reportsTo: null, agentRole: "Refunds" });
		expect(await all("SELECT 1 FROM agent_events WHERE mailbox_id = ?", billing.id)).toEqual([]);
	});
});

describe("notices", () => {
	it("says so when a notice or a message could not be sent on the free plan", async () => {
		await env.FAKES.failNextSend("E_RECIPIENT_PLAN_RESTRICTED");
		await owner.post(`${path(lead)}/emails`, { to: "x@outside.test", from: lead.email, subject: "Offer", text: "Hi" });
		expect(await events(lead)).toMatchObject([
			{ kind: "failed", subject: "Offer", detail: expect.stringContaining("free plan"), notifyError: null },
		]);

		await env.FAKES.onEmail("Hello", "escalate", { reason: "Help" });
		await env.FAKES.failNextSend("E_RECIPIENT_PLAN_RESTRICTED");
		await deliver({ to: lead.email });
		await settle();
		expect((await events(lead))[0]).toMatchObject({
			kind: "escalated",
			notifiedAt: null,
			notifyError: expect.stringContaining("free plan"),
		});
	});

	it("stops emailing after ten in an hour, but keeps recording", async () => {
		await env.FAKES.onEmail("Hello", "escalate", { reason: "Help" });
		for (let i = 0; i < 12; i++) await deliver({ to: lead.email });
		await settle();
		expect(await env.FAKES.sent()).toHaveLength(10);
		expect(await events(lead)).toHaveLength(12);
	});

	it("does not answer automatic replies or its own notices", async () => {
		await deliver({ to: lead.email, headers: { "Auto-Submitted": "auto-replied" } });
		await deliver({ to: lead.email, headers: { "X-Agentic-Inbox-Notice": "escalated" } });
		await settle();
		expect(await inbox(lead)).toHaveLength(2);
		expect(await chats()).toEqual([]);

		// An owner whose own address is a mailbox here gets no notice by email.
		await env.IDENTITY_DB.prepare("UPDATE users SET email = ? WHERE id = ?").bind(refunds.email, owner.user.userId).run();
		await env.FAKES.onEmail("Hello", "escalate", { reason: "Help" });
		await deliver({ to: lead.email });
		await settle();
		expect(await env.FAKES.sent()).toEqual([]);
		expect((await events(lead))[0].notifyError).toContain("outside this app");
	});
});
