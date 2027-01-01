// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { CaretDownIcon } from "@phosphor-icons/react";
import StatusMark, { type Status } from "~/components/StatusMark";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox, MailboxPolicy } from "~/types";

interface Outcome<T> {
	value: T;
	label: string;
	status: Status;
}

const DECISIONS: Outcome<MailboxPolicy["agentSend"]>[] = [
	{ value: "approve", label: "It asks you first", status: "needs-you" },
	{ value: "allow", label: "It goes ahead", status: "allowed" },
	{ value: "deny", label: "It is stopped", status: "stopped" },
];

const AUTO_DRAFT: Outcome<"on" | "off">[] = [
	{ value: "on", label: "It replies in a draft, passes it on or asks", status: "allowed" },
	{ value: "off", label: "It waits for you to ask", status: "stopped" },
];

/** One rule. The whole row opens the device's own picker. */
function Rule<T extends string>({
	when,
	value,
	outcomes,
	disabled,
	onChange,
}: {
	when: string;
	value: T;
	outcomes: Outcome<T>[];
	disabled: boolean;
	onChange: (value: T) => void;
}) {
	const current = outcomes.find((o) => o.value === value) ?? outcomes[0];
	return (
		<li className="relative flex max-h-[140px] min-h-[88px] flex-1 items-center gap-4 border-t border-kumo-line has-[:focus-visible]:rounded-xl has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-kumo-brand lg:min-h-[96px]">
			<StatusMark status={current.status} className="size-[22px]" />
			<span className="min-w-0 flex-1">
				<span className="block text-[15px] text-kumo-subtle">{when}</span>
				<span className="mt-0.5 block text-[19px] font-semibold tracking-[-0.015em]">
					{current.label}
				</span>
			</span>
			{!disabled && (
				<CaretDownIcon size={18} weight="bold" className="shrink-0 text-kumo-subtle" />
			)}
			<select
				aria-label={when}
				value={value}
				disabled={disabled}
				onChange={(e) => onChange(e.target.value as T)}
				className="absolute inset-0 size-full cursor-pointer text-base opacity-0 [color-scheme:dark] disabled:cursor-default"
			>
				{outcomes.map((o) => (
					<option key={o.value} value={o.value}>
						{o.label}
					</option>
				))}
			</select>
		</li>
	);
}

/** What agents may do on their own, and what needs a person. */
export default function AgentPolicySettings({ mailbox }: { mailbox: Mailbox }) {
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const { policy } = mailbox;
	const disabled = isBusy || !mailbox.capabilities.includes("manage");
	const save = (change: Partial<MailboxPolicy>) =>
		run(() => api.updatePolicy(mailbox.id, { ...policy, ...change }), "Rules saved");

	return (
		<ul className="m-0 mt-6 flex flex-1 list-none flex-col p-0 lg:mt-10">
			<Rule
				when="When it wants to send email"
				value={policy.agentSend}
				outcomes={DECISIONS}
				disabled={disabled}
				onChange={(agentSend) => save({ agentSend })}
			/>
			<Rule
				when="When it wants to delete email for good"
				value={policy.agentDelete}
				outcomes={DECISIONS}
				disabled={disabled}
				onChange={(agentDelete) => save({ agentDelete })}
			/>
			<Rule
				when="When new mail arrives"
				value={policy.autoDraft ? "on" : "off"}
				outcomes={AUTO_DRAFT}
				disabled={disabled}
				onChange={(value) => save({ autoDraft: value === "on" })}
			/>
		</ul>
	);
}
