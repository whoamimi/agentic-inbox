// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Select, Switch } from "@cloudflare/kumo";
import Section from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox, MailboxPolicy, PolicyDecision } from "~/types";

const DECISIONS: { value: PolicyDecision; label: string }[] = [
	{ value: "approve", label: "Ask a person first" },
	{ value: "allow", label: "Allow without asking" },
	{ value: "deny", label: "Never" },
];

export default function AgentPolicySettings({ mailbox }: { mailbox: Mailbox }) {
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const { policy } = mailbox;
	const disabled = isBusy || !mailbox.capabilities.includes("manage");
	const save = (change: Partial<MailboxPolicy>) =>
		run(() => api.updatePolicy(mailbox.id, { ...policy, ...change }), "Agent permissions saved");

	const decision = (label: string, key: "agentSend" | "agentDelete") => (
		<Select
			label={label}
			value={policy[key]}
			disabled={disabled}
			onValueChange={(value) => value && save({ [key]: value as PolicyDecision })}
			renderValue={(value) => DECISIONS.find((d) => d.value === value)?.label}
		>
			{DECISIONS.map((d) => (
				<Select.Option key={d.value} value={d.value}>
					{d.label}
				</Select.Option>
			))}
		</Select>
	);

	return (
		<Section
			title="What agents may do"
			description="Applies to the built-in assistant and to every connected MCP client, whatever they were told to do."
		>
			<div className="grid gap-4 sm:grid-cols-2">
				{decision("Send email", "agentSend")}
				{decision("Permanently delete email", "agentDelete")}
			</div>
			<div className="mt-4">
				<Switch
					label="Handle new mail: draft a reply, pass it on, or ask for help"
					checked={policy.autoDraft}
					disabled={disabled}
					onCheckedChange={(autoDraft: boolean) => save({ autoDraft })}
				/>
			</div>
		</Section>
	);
}
