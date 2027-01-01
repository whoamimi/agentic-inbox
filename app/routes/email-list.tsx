// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Pagination, Tooltip } from "@cloudflare/kumo";
import {
	ArchiveIcon,
	ArrowsClockwiseIcon,
	EnvelopeSimpleIcon,
	FileIcon,
	MagnifyingGlassIcon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	TrashIcon,
	TrayIcon,
} from "@phosphor-icons/react";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router";
import { FOLDER_DISPLAY_NAMES, Folders } from "shared/folders";
import MailboxSplitView from "~/components/MailboxSplitView";
import FolderPicker from "~/components/messages/FolderPicker";
import MessageRow, { hasUnread } from "~/components/messages/MessageRow";
import MessageSheets from "~/components/messages/MessageSheets";
import SearchBox from "~/components/messages/SearchBox";
import StatusMark from "~/components/StatusMark";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import {
	useDeleteEmail,
	useEmails,
	useMarkThreadRead,
	useUpdateEmail,
} from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { queryKeys } from "~/queries/keys";
import { useApprovals, useMailbox } from "~/queries/mailboxes";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email } from "~/types";

const PAGE_SIZE = 25;

const FOLDER_EMPTY_STATES: Record<
	string,
	{
		icon: React.ReactNode;
		title: string;
		description: string;
		showCompose?: boolean;
	}
> = {
	[Folders.INBOX]: {
		icon: <TrayIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "Your inbox is empty",
		description:
			"New emails will appear here when they arrive. Send an email to get the conversation started.",
		showCompose: true,
	},
	[Folders.SENT]: {
		icon: (
			<PaperPlaneTiltIcon size={48} weight="thin" className="text-kumo-subtle" />
		),
		title: "No sent emails",
		description: "Emails you send will show up here.",
		showCompose: true,
	},
	[Folders.DRAFT]: {
		icon: <FileIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "No drafts",
		description: "Emails you're still working on will be saved here.",
		showCompose: true,
	},
	[Folders.ARCHIVE]: {
		icon: <ArchiveIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "Archive is empty",
		description:
			"Move emails here to keep your inbox clean without deleting them.",
	},
	[Folders.TRASH]: {
		icon: <TrashIcon size={48} weight="thin" className="text-kumo-subtle" />,
		title: "Trash is empty",
		description:
			"Deleted emails will appear here. You can restore them or permanently delete them.",
	},
};

function EmailListSkeleton() {
	return (
		<div className="flex flex-col gap-1 px-4 motion-safe:animate-pulse">
			{Array.from({ length: 6 }, (_, i) => (
				<div key={i} className="flex flex-col gap-2.5 py-4 pl-2">
					<div className="h-3 w-28 rounded bg-kumo-fill" />
					<div className="h-3.5 w-4/5 rounded bg-kumo-fill" />
					<div className="h-3 w-3/5 rounded bg-kumo-fill" />
				</div>
			))}
		</div>
	);
}

function FolderEmptyState({
	folder,
	onCompose,
}: {
	folder?: string;
	onCompose: () => void;
}) {
	const config = (folder && FOLDER_EMPTY_STATES[folder]) || {
		icon: (
			<EnvelopeSimpleIcon size={48} weight="thin" className="text-kumo-subtle" />
		),
		title: "No emails",
		description: "This folder is empty.",
	};

	return (
		<div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
			<div className="mb-4">{config.icon}</div>
			<h2 className="mb-2 text-[19px] font-semibold tracking-[-0.015em]">
				{config.title}
			</h2>
			<p className="mb-6 max-w-xs text-base leading-normal text-kumo-subtle">
				{config.description}
			</p>
			{"showCompose" in config && config.showCompose && (
				<Button
					variant="primary"
					icon={<PencilSimpleIcon size={17} />}
					onClick={onCompose}
					className="h-11 rounded-xl px-5 text-[15px] font-semibold"
				>
					Compose
				</Button>
			)}
		</div>
	);
}

export default function EmailListRoute() {
	const { mailboxId, folder } = useParams<{
		mailboxId: string;
		folder: string;
	}>();
	const {
		selectedEmailId,
		isComposing,
		selectEmail,
		closePanel,
		startCompose,
	} = useUIStore();
	const [page, setPage] = useState(1);
	const isDesktop = useIsDesktop();
	const navigate = useNavigate();

	const queryClient = useQueryClient();
	const updateEmail = useUpdateEmail();
	const markThreadRead = useMarkThreadRead();
	const deleteEmail = useDeleteEmail();

	const params = useMemo(
		() => ({
			folder: folder || "",
			page: String(page),
			limit: String(PAGE_SIZE),
		}),
		[folder, page],
	);

	const {
		data: emailData,
		isFetching: isRefreshing,
	} = useEmails(mailboxId, params, { refetchInterval: 30_000 });

	const emails = emailData?.emails ?? [];
	const totalCount = emailData?.totalCount ?? 0;

	const { data: folders = [] } = useFolders(mailboxId);
	const { data: mailbox } = useMailbox(mailboxId);
	const { data: approvals = [] } = useApprovals(mailboxId);
	const requests = approvals.filter((a) => a.status === "pending").length;

	const folderName = useMemo(() => {
		if (folder && FOLDER_DISPLAY_NAMES[folder]) return FOLDER_DISPLAY_NAMES[folder];
		const found = folders.find((f) => f.id === folder);
		if (found) return found.name;
		return folder ? folder.charAt(0).toUpperCase() + folder.slice(1) : "Inbox";
	}, [folders, folder]);

	// Track folder identity to detect folder changes vs page changes
	const prevFolderRef = useRef<string | undefined>(undefined);

	useEffect(() => {
		const folderChanged = prevFolderRef.current !== `${mailboxId}/${folder}`;
		prevFolderRef.current = `${mailboxId}/${folder}`;

		if (folderChanged) {
			closePanel();
			setPage(1);
		}
	}, [mailboxId, folder, closePanel]);

	const toggleStar = (email: Email) => {
		if (mailboxId)
			updateEmail.mutate({
				mailboxId,
				id: email.id,
				data: { starred: !email.starred },
			});
	};

	const handleDelete = (emailId: string) => {
		if (mailboxId) {
			const confirmed = window.confirm("Are you sure you want to delete this email?");
			if (!confirmed) return;
			deleteEmail.mutate({ mailboxId, id: emailId });
			if (selectedEmailId === emailId) closePanel();
		}
	};

	const handleRefresh = () => {
		if (mailboxId) {
			queryClient.invalidateQueries({ queryKey: ["emails", mailboxId] });
			queryClient.invalidateQueries({
				queryKey: queryKeys.folders.list(mailboxId),
			});
		}
	};

	const handleRowClick = (email: Email) => {
		selectEmail(email.id);
		if (mailboxId && hasUnread(email)) {
			if (email.thread_id && email.thread_count && email.thread_count > 1) {
				markThreadRead.mutate({
					mailboxId,
					threadId: email.thread_id,
				});
			} else {
				updateEmail.mutate({
					mailboxId,
					id: email.id,
					data: { read: true },
				});
			}
		}
	};

	const renderRow = (email: Email) => (
		<MessageRow
			key={email.id}
			email={email}
			isDesktop={!!isDesktop}
			isSelected={selectedEmailId === email.id}
			onOpen={() => handleRowClick(email)}
			onToggleStar={() => toggleStar(email)}
			onToggleRead={() => {
				if (mailboxId)
					updateEmail.mutate({
						mailboxId,
						id: email.id,
						data: { read: !email.read },
					});
			}}
			onDelete={() => handleDelete(email.id)}
		/>
	);

	const empty =
		isRefreshing && emails.length === 0 ? (
			<EmailListSkeleton />
		) : (
			<FolderEmptyState folder={folder} onCompose={() => startCompose()} />
		);

	const pagination = totalCount > PAGE_SIZE && (
		<div className="flex shrink-0 justify-center px-4 py-3">
			<Pagination
				page={page}
				setPage={setPage}
				perPage={PAGE_SIZE}
				totalCount={totalCount}
			/>
		</div>
	);

	const refreshButton = (
		<Tooltip content={isRefreshing ? "Refreshing..." : "Refresh"} side="bottom" asChild>
			<Button
				variant="ghost"
				shape="square"
				icon={
					<ArrowsClockwiseIcon
						size={isDesktop ? 18 : 22}
						className={isRefreshing ? "motion-safe:animate-spin" : ""}
					/>
				}
				onClick={handleRefresh}
				disabled={isRefreshing}
				aria-label="Refresh"
				className={isDesktop ? "" : "size-11 rounded-full"}
			/>
		</Tooltip>
	);

	return (
		<MailboxSplitView selectedEmailId={selectedEmailId} isComposing={isComposing}>
			{isDesktop ? (
				<>
					<div className="flex shrink-0 flex-col gap-4 px-4 pb-3 pt-5">
						<div className="flex items-start justify-between gap-2 pl-2">
							<div className="min-w-0">
								<h1 className="truncate text-[22px] font-semibold leading-tight tracking-[-0.02em]">
									{folderName}
								</h1>
								<p className="mt-1 truncate font-mono text-sm text-kumo-subtle">
									{mailbox?.email}
								</p>
							</div>
							{refreshButton}
						</div>
						<SearchBox />
					</div>
					<div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
						{emails.length > 0 ? emails.map(renderRow) : empty}
					</div>
					{pagination}
				</>
			) : (
				<MessageSheets
					key={`${mailboxId}/${folder}/${page}`}
					emails={emails}
					moreTitle="Earlier"
					renderRow={renderRow}
					empty={empty}
					footer={pagination}
					header={
						<div className="px-5 pb-2 pt-[max(18px,env(safe-area-inset-top))]">
							<div className="flex items-center justify-between gap-2">
								<div className="min-w-0 flex-1">
									<FolderPicker
										mailboxId={mailboxId}
										folder={folder || Folders.INBOX}
										folders={folders}
									/>
								</div>
								<div className="-mr-2 flex shrink-0">
									{refreshButton}
									<Button
										variant="ghost"
										shape="square"
										icon={<MagnifyingGlassIcon size={22} />}
										onClick={() => navigate(`/mailbox/${mailboxId}/search`)}
										aria-label="Search"
										className="size-11 rounded-full"
									/>
									<Button
										variant="ghost"
										shape="square"
										icon={<PencilSimpleIcon size={22} />}
										onClick={() => startCompose()}
										aria-label="Compose"
										className="size-11 rounded-full"
									/>
								</div>
							</div>
							<p className="mt-1 truncate font-mono text-sm text-kumo-subtle">
								{mailbox?.email}
							</p>
							{requests > 0 && folder === Folders.INBOX && (
								<Link
									to={`/mailbox/${mailboxId}/approvals`}
									className="mt-3 flex min-h-14 items-center gap-3.5 rounded-2xl bg-[var(--night-notice)] px-4 text-base font-semibold text-kumo-default no-underline"
								>
									<StatusMark status="needs-you" />
									{requests} {requests === 1 ? "request needs" : "requests need"}{" "}
									approval
								</Link>
							)}
						</div>
					}
				/>
			)}
		</MailboxSplitView>
	);
}
