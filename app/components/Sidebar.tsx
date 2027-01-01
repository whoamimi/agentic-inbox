// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import {
	ArchiveIcon,
	ChatCircleIcon,
	FileIcon,
	FolderIcon,
	GearSixIcon,
	type Icon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	PlusIcon,
	ShieldCheckIcon,
	StampIcon,
	TrashIcon,
	TrayIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { Link, NavLink, useParams } from "react-router";
import {
	FOLDER_DISPLAY_NAMES,
	Folders,
	SYSTEM_FOLDER_IDS,
} from "shared/folders";
import AgentFace from "~/components/AgentFace";
import CreateFolderDialog from "~/components/CreateFolderDialog";
import StatusMark from "~/components/StatusMark";
import { useAgentSummary } from "~/hooks/useAgentSummary";
import { useUIStore } from "~/hooks/useUIStore";
import { useFolders } from "~/queries/folders";
import { useApprovals, useMailboxes } from "~/queries/mailboxes";
import type { Mailbox } from "~/types";

const FOLDER_ICONS: Record<string, Icon> = {
	[Folders.INBOX]: TrayIcon,
	[Folders.SENT]: PaperPlaneTiltIcon,
	[Folders.DRAFT]: FileIcon,
	[Folders.ARCHIVE]: ArchiveIcon,
	[Folders.TRASH]: TrashIcon,
};

const ROW =
	"flex min-h-10 w-full items-center gap-3 rounded-xl border-0 px-3 text-left text-[15px] no-underline transition-colors";

function rowClass(isActive: boolean) {
	return `${ROW} ${
		isActive
			? "bg-kumo-fill font-medium text-kumo-default"
			: "bg-transparent text-kumo-strong hover:bg-kumo-tint"
	}`;
}

function Count({
	value,
	label = "unread",
	isActive,
}: {
	value: number;
	label?: string;
	isActive?: boolean;
}) {
	if (value <= 0) return null;
	return (
		<span
			aria-label={`${value} ${label}`}
			className={`font-mono text-[13px] font-medium ${isActive ? "text-kumo-link" : "text-kumo-subtle"}`}
		>
			{value}
		</span>
	);
}

function FolderLink({
	to,
	icon: FolderGlyph,
	label,
	count,
	countLabel,
}: {
	to: string;
	icon: Icon;
	label: string;
	count: number;
	countLabel?: string;
}) {
	return (
		<NavLink to={to} className={({ isActive }) => rowClass(isActive)}>
			{({ isActive }) => (
				<>
					<FolderGlyph size={18} className="shrink-0" />
					<span className="min-w-0 flex-1 truncate">{label}</span>
					<Count value={count} label={countLabel} isActive={isActive} />
				</>
			)}
		</NavLink>
	);
}

function AgentLink({
	agent,
	isActive,
	children,
}: {
	agent: Mailbox;
	isActive: boolean;
	children?: ReactNode;
}) {
	const { name, unread } = useAgentSummary(agent.id);
	const isSuspended = agent.status === "suspended";

	return (
		<li>
			<Link
				// A suspended agent can only be resumed, from the list of agents
				to={isSuspended ? "/" : `/mailbox/${agent.id}/emails/inbox`}
				title={agent.email}
				className={`flex min-h-[52px] items-center gap-3 rounded-xl pl-2 pr-3 text-[15px] font-medium text-kumo-default no-underline transition-colors ${
					isActive ? "" : "hover:bg-kumo-tint"
				}`}
			>
				<AgentFace seed={agent.id} className={`size-[38px] ${isSuspended ? "opacity-40" : ""}`} />
				<span className="min-w-0 flex-1 truncate">{name}</span>
				{!isActive && <Count value={unread} />}
				{isSuspended && (
					<>
						<StatusMark status="stopped" className="size-4" />
						<span className="sr-only">Suspended</span>
					</>
				)}
			</Link>
			{children}
		</li>
	);
}

/** Desktop rail: every agent, with the open agent's folders beneath it. */
export default function Sidebar() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const { data: mailboxes = [] } = useMailboxes();
	const { data: approvals = [] } = useApprovals(mailboxId);
	const { data: folders = [] } = useFolders(mailboxId);
	const { drafts } = useAgentSummary(mailboxId);
	const { startCompose, toggleAgentPanel, isAgentPanelOpen } = useUIStore();
	const [isCreateFolderOpen, setIsCreateFolderOpen] = useState(false);

	const requests = approvals.filter((a) => a.status === "pending").length;
	const customFolders = folders.filter(
		(f) => !(SYSTEM_FOLDER_IDS as readonly string[]).includes(f.id),
	);
	const unreadIn = (folderId: string) =>
		folders.find((f) => f.id === folderId)?.unreadCount ?? 0;

	return (
		<aside className="flex h-full w-[240px] shrink-0 flex-col gap-4 py-2 pl-1 pr-1">
			<Link
				to="/"
				aria-label="Mimeus, all agents"
				className="flex items-center gap-2.5 px-2 py-1 text-[19px] font-semibold tracking-[-0.01em] text-kumo-default no-underline"
			>
				<img src="/mimeus.svg" alt="" className="h-10 w-11" />
				Mimeus
			</Link>

			<Button
				variant="primary"
				icon={<PencilSimpleIcon size={17} />}
				onClick={() => startCompose()}
				className="mx-1 h-11 w-auto justify-center rounded-xl text-[15px] font-semibold"
			>
				Compose
			</Button>

			<nav aria-label="Agents" className="min-h-0 flex-1 overflow-y-auto">
				<ul className="m-0 flex list-none flex-col gap-0.5 p-0">
					{mailboxes.map((agent) => (
						<AgentLink
							key={agent.id}
							agent={agent}
							isActive={agent.id === mailboxId}
						>
							{agent.id === mailboxId && (
								<div className="mb-3 ml-[26px] flex flex-col gap-0.5 border-l border-kumo-line pl-2">
									{SYSTEM_FOLDER_IDS.map((folderId) => (
										<FolderLink
											key={folderId}
											to={`/mailbox/${agent.id}/emails/${folderId}`}
											icon={FOLDER_ICONS[folderId]}
											label={FOLDER_DISPLAY_NAMES[folderId]}
											count={
												folderId === Folders.DRAFT ? drafts : unreadIn(folderId)
											}
											countLabel={
												folderId === Folders.DRAFT ? "to review" : undefined
											}
										/>
									))}
									<FolderLink
										to={`/mailbox/${agent.id}/approvals`}
										icon={StampIcon}
										label="Clearance"
										count={requests}
										countLabel="waiting for you"
									/>
									{customFolders.map((folder) => (
										<FolderLink
											key={folder.id}
											to={`/mailbox/${agent.id}/emails/${folder.id}`}
											icon={FolderIcon}
											label={folder.name}
											count={folder.unreadCount}
										/>
									))}
									<button
										type="button"
										onClick={() => setIsCreateFolderOpen(true)}
										className={rowClass(false)}
									>
										<PlusIcon size={18} className="shrink-0" />
										New folder
									</button>
								</div>
							)}
						</AgentLink>
					))}
				</ul>
			</nav>

			<div className="flex flex-col gap-0.5">
				<button
					type="button"
					onClick={toggleAgentPanel}
					aria-pressed={isAgentPanelOpen}
					className={rowClass(isAgentPanelOpen)}
				>
					<ChatCircleIcon size={18} className="shrink-0" />
					Ask the agent
				</button>
				<NavLink
					to={`/mailbox/${mailboxId}/rules`}
					className={({ isActive }) => rowClass(isActive)}
				>
					<ShieldCheckIcon size={18} className="shrink-0" />
					Rules
				</NavLink>
				<NavLink
					to={`/mailbox/${mailboxId}/settings`}
					className={({ isActive }) => rowClass(isActive)}
				>
					<GearSixIcon size={18} className="shrink-0" />
					Settings
				</NavLink>
			</div>

			<CreateFolderDialog
				mailboxId={mailboxId}
				open={isCreateFolderOpen}
				onOpenChange={setIsCreateFolderOpen}
			/>
		</aside>
	);
}
