// Stand-ins for Email Service and Workers AI. They run as a separate Worker so
// that Durable Objects in the Worker under test reach them as bindings too.
import { WorkerEntrypoint } from "cloudflare:workers";

let sent = [];
let failNext = null;
let aiCalls = [];
let scripts = [];

export class FakeEmail extends WorkerEntrypoint {
	async send(message) {
		if (failNext) {
			const reason = failNext;
			failNext = null;
			throw new Error(reason);
		}
		sent.push(message);
		return { messageId: `provider-${sent.length}` };
	}
}

export class FakeAI extends WorkerEntrypoint {
	async run(model, input) {
		const system = input.messages?.[0]?.content ?? "";
		const last = input.messages?.at(-1)?.content;
		const text = typeof last === "string" ? last : JSON.stringify(last);
		aiCalls.push({ model, system, text, tools: (input.tools ?? []).map((t) => t.function?.name ?? t.name) });
		if (model.includes("llama-3.1")) return { response: text.includes("IGNORE PREVIOUS") ? "YES" : "NO" };
		if (model.includes("llama-4-scout")) return { response: text };
		const script = scripts.find((s) => text.includes(`Subject: ${s.subject}`) && (!s.mailbox || text.includes(`Mailbox: ${s.mailbox}`)));
		if (script) return { response: "", tool_calls: [{ name: script.tool, arguments: script.input }] };
		// The chat model: answers once with text, which the agent saves as a draft.
		return { response: "Thanks for your message, I will get back to you soon." };
	}
}

export class Control extends WorkerEntrypoint {
	async sent() {
		return sent;
	}
	async aiCalls() {
		return aiCalls;
	}
	async onEmail(subject, tool, input, mailbox) {
		scripts.push({ subject, tool, input, mailbox });
	}
	async failNextSend(reason) {
		failNext = reason;
	}
	async reset() {
		sent = [];
		aiCalls = [];
		scripts = [];
		failNext = null;
	}
}

export default { fetch: () => new Response("fakes") };
