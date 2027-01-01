// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, LinkButton } from "@cloudflare/kumo";
import { PlusIcon, TrashIcon, UserCircleIcon } from "@phosphor-icons/react";
import { Link } from "react-router";
import AgentFace from "~/components/AgentFace";
import StatusMark from "~/components/StatusMark";
import { useAgentSummary } from "~/hooks/useAgentSummary";
import { useSuspendAgent } from "~/hooks/useSuspendAgent";
import { formatDateTime } from "~/lib/utils";
import type { Mailbox } from "~/types";

const CARD = "flex w-full flex-col rounded-2xl bg-kumo-base p-3";
const CARD_STATUS =
	"mt-auto flex min-h-12 items-center gap-2 px-2 pt-2 text-base text-kumo-strong";

function AgentCard({
	agent,
	onDelete,
}: {
	agent: Mailbox;
	onDelete: (agent: Mailbox) => void;
}) {
	const { name, unread, drafts } = useAgentSummary(agent.id);
	const { resume, isBusy } = useSuspendAgent();
	const canManage = agent.capabilities.includes("manage");
	const isSuspended = agent.status === "suspended";

	const identity = (
		<>
			<span className="flex items-center justify-center rounded-xl bg-kumo-fill py-7">
				<AgentFace
					seed={agent.id}
					className={`size-32 ${isSuspended ? "opacity-40" : ""}`}
				/>
			</span>
			<span className="truncate px-2 pt-4 text-[19px] font-semibold tracking-[-0.015em]">
				{name}
			</span>
			<span className="truncate px-2 pt-1 font-mono text-sm text-kumo-subtle">
				{agent.email}
			</span>
			{agent.expiresAt && (
				<span className="px-2 pt-1 text-sm text-kumo-subtle">
					Deletes itself {formatDateTime(agent.expiresAt)}
				</span>
			)}
		</>
	);

	return (
		<li className="group relative flex max-w-[440px]">
			{isSuspended ? (
				<div className={CARD}>
					{identity}
					<span className={CARD_STATUS}>
						<StatusMark status="stopped" className="size-4" />
						<span className="flex-1">Suspended</span>
						{canManage && (
							<Button
								variant="secondary"
								loading={isBusy}
								onClick={() => resume(agent)}
								className="h-10 rounded-xl bg-transparent px-4 font-semibold"
							>
								Resume
							</Button>
						)}
					</span>
				</div>
			) : (
				<Link
					to={`/mailbox/${agent.id}`}
					className={`${CARD} text-kumo-default no-underline transition-colors hover:bg-kumo-tint`}
				>
					{identity}
					<span className={CARD_STATUS}>
						<span>{unread > 0 ? `${unread} unread` : "All read"}</span>
						{drafts > 0 && (
							<span className="ml-2 flex items-center gap-2 text-kumo-link">
								<StatusMark status="needs-you" className="size-4" />
								{drafts} {drafts === 1 ? "draft" : "drafts"} to review
							</span>
						)}
					</span>
				</Link>
			)}
			{canManage && (
				<Button
					variant="ghost"
					shape="square"
					icon={<TrashIcon size={18} />}
					aria-label={`Delete ${agent.email}`}
					onClick={() => onDelete(agent)}
					className="absolute right-5 top-5 opacity-0 transition-opacity focus-visible:opacity-100 group-hover:opacity-100"
				/>
			)}
		</li>
	);
}

export default function AgentGrid({
	agents,
	domains,
	onCreate,
	onDelete,
}: {
	agents: Mailbox[];
	domains: string[];
	onCreate?: () => void;
	onDelete: (agent: Mailbox) => void;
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
					<div className="flex items-center gap-2">
						<LinkButton
							href="/account"
							variant="ghost"
							icon={<UserCircleIcon size={20} />}
							className="h-11 rounded-xl px-4"
						>
							Account
						</LinkButton>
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
					</div>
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
					{agents.map((agent) => (
						<AgentCard key={agent.id} agent={agent} onDelete={onDelete} />
					))}
				</ul>
			</div>
		</div>
	);
}
