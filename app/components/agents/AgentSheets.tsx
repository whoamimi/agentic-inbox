// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, LinkButton } from "@cloudflare/kumo";
import { PlusIcon, UserCircleIcon } from "@phosphor-icons/react";
import { useRef } from "react";
import { Link } from "react-router";
import AgentFace from "~/components/AgentFace";
import { Sheet, Sheets, toggleSheet } from "~/components/Sheets";
import StatusMark from "~/components/StatusMark";
import { useAgentSummary } from "~/hooks/useAgentSummary";
import { useSheetPages } from "~/hooks/useSheetPages";
import { useSuspendAgent } from "~/hooks/useSuspendAgent";
import { formatDateTime } from "~/lib/utils";
import { useApprovals } from "~/queries/mailboxes";
import type { Mailbox, PolicyDecision } from "~/types";

const draftsToReview = (count: number) =>
	`${count} ${count === 1 ? "draft" : "drafts"} to review`;

const SENDING: Record<PolicyDecision, string> = {
	approve: "Asks you first",
	allow: "Goes ahead",
	deny: "Stopped",
};

const PRIMARY =
	"flex min-h-[54px] flex-1 items-center justify-center rounded-2xl border-0 bg-kumo-brand text-[17px] font-semibold no-underline active:scale-[.97]";
const SECONDARY =
	"min-h-[54px] flex-1 rounded-2xl border-2 border-solid border-[#4a5662] bg-transparent text-[17px] font-semibold text-kumo-default active:scale-[.97]";

function AgentRow({
	agent,
	isSelected,
	onSelect,
}: {
	agent: Mailbox;
	isSelected: boolean;
	onSelect: () => void;
}) {
	const { name, unread, drafts } = useAgentSummary(agent.id);
	const isSuspended = agent.status === "suspended";
	let note = agent.email;
	if (isSuspended) note = "Suspended";
	else if (drafts > 0) note = draftsToReview(drafts);

	return (
		<button
			type="button"
			onClick={onSelect}
			aria-pressed={isSelected}
			className="flex max-h-[132px] min-h-[64px] flex-[1_1_72px] items-center gap-3.5 rounded-2xl border-0 bg-transparent px-3 text-left text-kumo-default active:bg-kumo-fill"
		>
			<AgentFace
				seed={agent.id}
				className={`size-[52px] ${isSuspended ? "opacity-40" : ""}`}
			/>
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[17px] font-semibold tracking-[-0.01em]">
					{name}
				</span>
				<span
					className={`mt-0.5 block truncate text-[15px] ${drafts > 0 ? "text-kumo-link" : "text-kumo-subtle"}`}
				>
					{note}
				</span>
			</span>
			{isSuspended && <StatusMark status="stopped" className="size-4" />}
			{unread > 0 && (
				<span
					className="font-mono text-sm font-medium text-kumo-strong"
					aria-label={`${unread} unread`}
				>
					{unread}
				</span>
			)}
		</button>
	);
}

function Passport({
	agent,
	onDelete,
}: {
	agent: Mailbox;
	onDelete: (agent: Mailbox) => void;
}) {
	const { name, unread, drafts } = useAgentSummary(agent.id);
	const { suspend, resume, isBusy } = useSuspendAgent();
	const canManage = agent.capabilities.includes("manage");
	const isSuspended = agent.status === "suspended";
	const { data: approvals = [] } = useApprovals(
		isSuspended ? undefined : agent.id,
	);
	const requests = approvals.filter((a) => a.status === "pending").length;

	// Requests first: an agent is waiting for an answer to those
	let notice: { to: string; text: string } | undefined;
	if (requests > 0) {
		notice = {
			to: `/mailbox/${agent.id}/approvals`,
			text: `${requests} ${requests === 1 ? "request needs" : "requests need"} approval`,
		};
	} else if (drafts > 0) {
		notice = {
			to: `/mailbox/${agent.id}/emails/draft`,
			text: draftsToReview(drafts),
		};
	}
	const facts = [
		["Name", name],
		isSuspended
			? ["Status", "Suspended, rejects new mail"]
			: ["Unread", unread > 0 ? `${unread} in the inbox` : "Nothing new"],
		["Sending", SENDING[agent.policy.agentSend]],
		[
			"Expires",
			agent.expiresAt ? formatDateTime(agent.expiresAt) : "Never",
		],
	];

	return (
		<div className="flex flex-1 flex-col gap-[18px] px-5 pb-5 pt-1">
			<div className="flex min-h-[120px] flex-1 items-center justify-center rounded-3xl bg-kumo-fill">
				<AgentFace
					seed={agent.id}
					className={`size-[min(52vw,24vh,280px)] ${isSuspended ? "opacity-40" : ""}`}
				/>
			</div>
			<p className="font-mono text-[15px] [overflow-wrap:anywhere]">
				{agent.email}
			</p>
			<dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-2.5 text-base leading-snug">
				{facts.map(([label, value]) => (
					<div key={label} className="contents">
						<dt className="text-kumo-subtle">{label}</dt>
						<dd className="min-w-0 truncate">{value}</dd>
					</div>
				))}
			</dl>
			{notice && (
				<Link
					to={notice.to}
					className="flex min-h-14 items-center gap-3.5 rounded-2xl bg-[var(--night-notice)] px-4 text-base font-semibold text-kumo-default no-underline"
				>
					<StatusMark status="needs-you" />
					{notice.text}
				</Link>
			)}
			<div className="flex gap-2.5">
				{!isSuspended && (
					<Link to={`/mailbox/${agent.id}/emails/inbox`} className={PRIMARY}>
						Open inbox
					</Link>
				)}
				{isSuspended && canManage && (
					<button
						type="button"
						disabled={isBusy}
						onClick={() => resume(agent)}
						className={PRIMARY}
					>
						Resume
					</button>
				)}
				{canManage && (
					<button
						type="button"
						disabled={isBusy}
						onClick={() => (isSuspended ? onDelete(agent) : suspend(agent))}
						className={SECONDARY}
					>
						{isSuspended ? "Delete" : "Suspend"}
					</button>
				)}
			</div>
		</div>
	);
}

/** Phone and tablet home: the list of agents, with a passport to pull up. */
export default function AgentSheets({
	agents,
	selected,
	onSelect,
	onCreate,
	onDelete,
}: {
	agents: Mailbox[];
	selected: Mailbox;
	onSelect: (id: string) => void;
	onCreate?: () => void;
	onDelete: (agent: Mailbox) => void;
}) {
	const { scrollerRef, headerRef, pages } = useSheetPages(agents, 72, true);
	const passportRef = useRef<HTMLElement>(null);

	const rows = (page: Mailbox[]) => (
		<div className="flex flex-1 flex-col px-2 pb-2">
			{page.map((agent) => (
				<AgentRow
					key={agent.id}
					agent={agent}
					isSelected={agent.id === selected.id}
					onSelect={() => {
						onSelect(agent.id);
						toggleSheet(passportRef.current);
					}}
				/>
			))}
		</div>
	);

	return (
		<Sheets ref={scrollerRef}>
			<Sheet>
				<div
					ref={headerRef}
					className="flex items-center justify-between px-5 pb-3.5 pt-[max(18px,env(safe-area-inset-top))]"
				>
					<h1 className="text-[34px] font-semibold leading-tight tracking-[-0.035em]">
						Agents
					</h1>
					<div className="flex items-center gap-1">
						{onCreate && (
							<Button
								variant="ghost"
								shape="square"
								icon={<PlusIcon size={24} />}
								onClick={onCreate}
								aria-label="New agent"
								className="size-12 rounded-full"
							/>
						)}
						<LinkButton
							href="/account"
							variant="ghost"
							shape="square"
							icon={<UserCircleIcon size={26} />}
							aria-label="Account"
							className="size-12 rounded-full"
						/>
						<Link to="/welcome" aria-label="About Mimeus" className="ml-1">
							<img src="/mimeus.svg" alt="" className="h-[46px] w-[50px]" />
						</Link>
					</div>
				</div>
				{pages[0] && rows(pages[0])}
			</Sheet>
			{pages.slice(1).map((page) => (
				<Sheet key={page[0].id} title="More agents" meta={page.length}>
					{rows(page)}
				</Sheet>
			))}
			<Sheet
				ref={passportRef}
				title={<SelectedName id={selected.id} />}
				meta="Passport"
			>
				<Passport agent={selected} onDelete={onDelete} />
			</Sheet>
		</Sheets>
	);
}

function SelectedName({ id }: { id: string }) {
	return <>{useAgentSummary(id).name}</>;
}
