// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import { PlusIcon } from "@phosphor-icons/react";
import { useRef } from "react";
import { Link } from "react-router";
import AgentFace from "~/components/AgentFace";
import { Sheet, Sheets, toggleSheet } from "~/components/Sheets";
import StatusMark from "~/components/StatusMark";
import { useAgentSummary } from "~/hooks/useAgentSummary";
import { useSheetPages } from "~/hooks/useSheetPages";
import type { Mailbox } from "~/types";

function AgentRow({
	account,
	isSelected,
	onSelect,
}: {
	account: Mailbox;
	isSelected: boolean;
	onSelect: () => void;
}) {
	const { name, unread, drafts } = useAgentSummary(account.id);

	return (
		<button
			type="button"
			onClick={onSelect}
			aria-pressed={isSelected}
			className="flex max-h-[132px] min-h-[64px] flex-[1_1_72px] items-center gap-3.5 rounded-2xl border-0 bg-transparent px-3 text-left text-kumo-default active:bg-kumo-fill"
		>
			<AgentFace seed={account.id} className="size-[52px]" />
			<span className="min-w-0 flex-1">
				<span className="block truncate text-[17px] font-semibold tracking-[-0.01em]">
					{name}
				</span>
				<span
					className={`mt-0.5 block truncate text-[15px] ${drafts > 0 ? "text-kumo-link" : "text-kumo-subtle"}`}
				>
					{drafts > 0
						? `${drafts} ${drafts === 1 ? "draft" : "drafts"} to review`
						: account.email}
				</span>
			</span>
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
	account,
	onDelete,
}: {
	account: Mailbox;
	onDelete?: (account: Mailbox) => void;
}) {
	const { name, unread, drafts, hasCustomInstructions } = useAgentSummary(
		account.id,
	);
	const facts = [
		["Name", name],
		["Unread", unread > 0 ? `${unread} in the inbox` : "Nothing new"],
		["Instructions", hasCustomInstructions ? "Your own" : "Built in"],
	];

	return (
		<div className="flex flex-1 flex-col gap-[18px] px-5 pb-5 pt-1">
			<div className="flex min-h-[120px] flex-1 items-center justify-center rounded-3xl bg-kumo-fill">
				<AgentFace
					seed={account.id}
					className="size-[min(52vw,24vh,280px)]"
				/>
			</div>
			<p className="font-mono text-[15px] [overflow-wrap:anywhere]">
				{account.email}
			</p>
			<dl className="grid grid-cols-[104px_1fr] gap-x-3 gap-y-2.5 text-base leading-snug">
				{facts.map(([label, value]) => (
					<div key={label} className="contents">
						<dt className="text-kumo-subtle">{label}</dt>
						<dd className="min-w-0 truncate">{value}</dd>
					</div>
				))}
			</dl>
			{drafts > 0 && (
				<Link
					to={`/mailbox/${account.id}/emails/draft`}
					className="flex min-h-14 items-center gap-3.5 rounded-2xl bg-[var(--night-notice)] px-4 text-base font-semibold text-kumo-default no-underline"
				>
					<StatusMark status="needs-you" />
					{drafts} {drafts === 1 ? "draft" : "drafts"} to review
				</Link>
			)}
			<div className="flex gap-2.5">
				<Link
					to={`/mailbox/${account.id}/emails/inbox`}
					className="flex min-h-[54px] flex-1 items-center justify-center rounded-2xl bg-kumo-brand text-[17px] font-semibold no-underline active:scale-[.97]"
				>
					Open inbox
				</Link>
				{onDelete && (
					<button
						type="button"
						onClick={() => onDelete(account)}
						className="min-h-[54px] flex-1 rounded-2xl border-2 border-[#4a5662] bg-transparent text-[17px] font-semibold text-kumo-default active:scale-[.97]"
					>
						Delete
					</button>
				)}
			</div>
		</div>
	);
}

/** Phone and tablet home: the list of agents, with a passport to pull up. */
export default function AgentSheets({
	accounts,
	selected,
	onSelect,
	onCreate,
	onDelete,
}: {
	accounts: Mailbox[];
	selected: Mailbox;
	onSelect: (id: string) => void;
	onCreate?: () => void;
	onDelete?: (account: Mailbox) => void;
}) {
	const { scrollerRef, headerRef, pages } = useSheetPages(accounts, 72, true);
	const passportRef = useRef<HTMLElement>(null);

	const rows = (page: Mailbox[]) => (
		<div className="flex flex-1 flex-col px-2 pb-2">
			{page.map((account) => (
				<AgentRow
					key={account.id}
					account={account}
					isSelected={account.id === selected.id}
					onSelect={() => {
						onSelect(account.id);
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
					<div className="flex items-center gap-2">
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
						<Link to="/welcome" aria-label="About Mimeus">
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
				<Passport account={selected} onDelete={onDelete} />
			</Sheet>
		</Sheets>
	);
}

function SelectedName({ id }: { id: string }) {
	return <>{useAgentSummary(id).name}</>;
}
