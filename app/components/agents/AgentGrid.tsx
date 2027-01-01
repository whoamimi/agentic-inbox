// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import { PlusIcon, TrashIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import AgentFace from "~/components/AgentFace";
import StatusMark from "~/components/StatusMark";
import { useAgentSummary } from "~/hooks/useAgentSummary";
import type { Mailbox } from "~/types";

function AgentCard({
	account,
	onDelete,
}: {
	account: Mailbox;
	onDelete?: (account: Mailbox) => void;
}) {
	const { name, unread, drafts } = useAgentSummary(account.id);

	return (
		<li className="group relative max-w-[440px]">
			<Link
				to={`/mailbox/${account.id}`}
				className="flex h-full flex-col rounded-2xl bg-kumo-base p-3 text-kumo-default no-underline transition-colors hover:bg-kumo-tint"
			>
				<span className="flex items-center justify-center rounded-xl bg-kumo-fill py-7">
					<AgentFace seed={account.id} className="size-32" />
				</span>
				<span className="px-2 pt-4 text-[19px] font-semibold tracking-[-0.015em] truncate">
					{name}
				</span>
				<span className="px-2 pt-1 font-mono text-sm text-kumo-subtle truncate">
					{account.email}
				</span>
				<span className="mt-4 flex min-h-7 items-center gap-4 px-2 pb-1 text-base text-kumo-strong">
					<span>{unread > 0 ? `${unread} unread` : "All read"}</span>
					{drafts > 0 && (
						<span className="flex items-center gap-2 text-kumo-link">
							<StatusMark status="needs-you" className="size-4" />
							{drafts} {drafts === 1 ? "draft" : "drafts"} to review
						</span>
					)}
				</span>
			</Link>
			{onDelete && (
				<Button
					variant="ghost"
					shape="square"
					icon={<TrashIcon size={18} />}
					aria-label={`Delete ${account.email}`}
					onClick={() => onDelete(account)}
					className="absolute right-5 top-5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
				/>
			)}
		</li>
	);
}

export default function AgentGrid({
	accounts,
	domains,
	onCreate,
	onDelete,
}: {
	accounts: Mailbox[];
	domains: string[];
	onCreate?: () => void;
	onDelete?: (account: Mailbox) => void;
}) {
	return (
		<div className="flex-1 overflow-y-auto">
			<div className="mx-auto max-w-[1280px] px-8 pb-16">
				<header className="flex items-center justify-between py-6">
					<Link
						to="/welcome"
						className="flex items-center gap-2.5 text-[19px] font-semibold tracking-[-0.01em] text-kumo-default no-underline"
					>
						<img src="/mimeus.svg" alt="" className="h-10 w-11" />
						Mimeus
					</Link>
					{onCreate && (
						<Button
							variant="primary"
							icon={<PlusIcon size={16} />}
							onClick={onCreate}
							className="h-11 rounded-xl px-5 font-semibold"
						>
							New agent
						</Button>
					)}
				</header>
				<h1 className="mt-12 text-[56px] font-medium leading-none tracking-[-0.045em]">
					Agents
				</h1>
				{domains.length > 0 && (
					<p className="mt-4 font-mono text-base text-kumo-subtle">
						{domains.map((d) => `@${d}`).join(", ")}
					</p>
				)}
				<ul className="mt-10 grid list-none grid-cols-[repeat(auto-fit,minmax(270px,1fr))] gap-3 p-0">
					{accounts.map((account) => (
						<AgentCard key={account.id} account={account} onDelete={onDelete} />
					))}
				</ul>
			</div>
		</div>
	);
}
