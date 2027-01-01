// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import {
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import StatusMark, { type Status } from "~/components/StatusMark";
import { splitEmailList } from "~/lib/utils";
import type { Email } from "~/types";

interface Check {
	status: Status;
	title: string;
	detail: string;
}

/** What can be said for certain about a draft before it is sent. */
export function getDraftChecks(
	draft: Email,
	conversation: Email[],
	{
		mailboxEmail,
		canSend,
		requesterName,
	}: {
		mailboxEmail: string;
		canSend: boolean;
		/** The agent or app that asked to send this, if one did. */
		requesterName?: string;
	},
): Check[] {
	const recipients = [draft.recipient, draft.cc, draft.bcc].flatMap((list) =>
		splitEmailList(list),
	);
	const writers = new Set(conversation.map((m) => m.sender.toLowerCase()));
	const newcomers = recipients.filter((r) => !writers.has(r.toLowerCase()));

	let recipient: Check;
	if (splitEmailList(draft.recipient).length === 0) {
		recipient = {
			status: "stopped",
			title: "No recipient",
			detail: "Edit the draft to add one before it can be sent.",
		};
	} else if (newcomers.length > 0) {
		recipient = {
			status: "needs-you",
			title: newcomers.length === 1 ? "New recipient" : "New recipients",
			detail: `${newcomers.join(", ")} ${newcomers.length === 1 ? "has" : "have"} not written in this conversation.`,
		};
	} else {
		recipient = {
			status: "allowed",
			title: "Known recipient",
			detail: `${recipients.join(", ")} wrote in this conversation.`,
		};
	}

	return [
		recipient,
		{
			status: "allowed",
			title: "Sends as this agent",
			detail: mailboxEmail,
		},
		canSend
			? {
					status: "needs-you",
					title: "Your approval",
					detail: requesterName
						? `${requesterName} asked to send this.`
						: "This draft has not been sent.",
				}
			: {
					status: "stopped",
					title: "Someone else's approval",
					detail: "You do not have permission to send for this agent.",
				},
	];
}

export function ClearanceChecks({
	checks,
	className = "",
}: {
	checks: Check[];
	className?: string;
}) {
	return (
		<ol className={`m-0 list-none p-0 ${className}`}>
			{checks.map((check) => (
				<li
					key={check.title}
					className="flex items-start gap-3.5 border-t border-kumo-line py-4"
				>
					<StatusMark status={check.status} className="mt-0.5 size-[18px]" />
					<span className="min-w-0">
						<span className="block text-[15px] font-semibold max-lg:text-[17px]">
							{check.title}
						</span>
						<span className="mt-0.5 block text-sm leading-normal text-kumo-subtle [overflow-wrap:anywhere] max-lg:text-[15px]">
							{check.detail}
						</span>
					</span>
				</li>
			))}
		</ol>
	);
}

export function ClearanceActions({
	isSending,
	canSend,
	onSend,
	onEdit,
	onDiscard,
}: {
	isSending: boolean;
	canSend: boolean;
	onSend: () => void;
	onEdit: () => void;
	onDiscard: () => void;
}) {
	return (
		<div className="flex flex-wrap items-center gap-2 max-lg:gap-2.5">
			<Button
				variant="primary"
				icon={<PaperPlaneTiltIcon size={17} />}
				onClick={onSend}
				loading={isSending}
				disabled={isSending || !canSend}
				className="h-10 justify-center rounded-xl px-4 text-[15px] font-semibold max-lg:h-14 max-lg:w-full max-lg:rounded-2xl max-lg:text-[17px]"
			>
				{isSending ? "Sending..." : "Approve and send"}
			</Button>
			<Button
				variant="secondary"
				icon={<PencilSimpleIcon size={17} />}
				onClick={onEdit}
				disabled={isSending}
				className="h-10 justify-center rounded-xl bg-transparent px-4 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
			>
				Edit
			</Button>
			<Button
				variant="secondary"
				icon={<TrashIcon size={17} />}
				onClick={onDiscard}
				disabled={isSending}
				className="h-10 justify-center rounded-xl bg-transparent px-4 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
			>
				Discard
			</Button>
		</div>
	);
}
