// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Tooltip } from "@cloudflare/kumo";
import {
	ArrowBendUpLeftIcon,
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	StarIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import type { KeyboardEvent, ReactNode } from "react";
import { formatListDate } from "shared/dates";
import { Folders } from "shared/folders";
import { getSnippetText } from "~/lib/utils";
import type { Email } from "~/types";

export function hasUnread(email: Email): boolean {
	return email.thread_unread_count !== undefined
		? email.thread_unread_count > 0
		: !email.read;
}

function formatParticipants(email: Email): string {
	if (!email.participants) return email.sender.split("@")[0];
	const names = [
		...new Set(email.participants.split(",").map((p) => p.trim().split("@")[0])),
	];
	if (names.length <= 3) return names.join(", ");
	return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

interface MessageRowProps {
	email: Email;
	isSelected?: boolean;
	isDesktop: boolean;
	onOpen: () => void;
	/** Wraps matching words, used by search. */
	highlight?: (text: string) => ReactNode;
	folderLabel?: string;
	onToggleStar?: () => void;
	onToggleRead?: () => void;
	onDelete?: () => void;
}

export default function MessageRow({
	email,
	isSelected,
	isDesktop,
	onOpen,
	highlight = (text) => text,
	folderLabel,
	onToggleStar,
	onToggleRead,
	onDelete,
}: MessageRowProps) {
	const isDraft = email.folder_id === Folders.DRAFT;
	const unread = !isDraft && hasUnread(email);
	const needsReview = email.has_draft || isDraft;
	const snippet = getSnippetText(email.snippet);

	const handleKeyDown = (e: KeyboardEvent) => {
		if (e.target !== e.currentTarget) return;
		if (e.key === "Enter" || e.key === " ") {
			e.preventDefault();
			onOpen();
		}
	};

	return (
		<div
			role="button"
			tabIndex={0}
			aria-current={isSelected || undefined}
			onClick={onOpen}
			onKeyDown={handleKeyDown}
			className={`group relative flex min-w-0 cursor-pointer flex-col justify-center text-left transition-colors ${
				isDesktop
					? `gap-0.5 rounded-xl py-3 pl-6 pr-4 text-[15px] ${isSelected ? "bg-kumo-fill" : "hover:bg-kumo-tint"}`
					: "max-h-[max(138px,19cqh)] min-h-[88px] flex-[1_1_88px] gap-1 rounded-2xl py-2 pl-6 pr-3 text-[17px] active:bg-kumo-fill"
			}`}
		>
			{unread && (
				<span
					role="img"
					aria-label="Unread"
					className={`absolute left-2 size-2 rounded-full bg-kumo-brand ${isDesktop ? "top-[19px]" : "top-1/2 -translate-y-1/2"}`}
				/>
			)}

			<span
				className={`flex items-center gap-2 ${isDesktop ? "text-sm" : "text-[15px]"}`}
			>
				<span
					className={`truncate ${unread ? "font-semibold text-kumo-default" : "font-medium text-kumo-strong"}`}
				>
					{highlight(
						isDraft
							? `To ${email.recipient || "no one yet"}`
							: formatParticipants(email),
					)}
				</span>
				{!isDraft && (email.thread_count ?? 1) > 1 && (
					<span className="shrink-0 font-mono text-[13px] text-kumo-subtle">
						{email.thread_count}
					</span>
				)}
				{email.needs_reply && !needsReview && (
					<ArrowBendUpLeftIcon
						size={15}
						weight="bold"
						aria-label="Needs a reply"
						className="shrink-0 text-kumo-strong"
					/>
				)}
				{folderLabel && (
					<span className="shrink-0 rounded-md bg-kumo-fill px-1.5 py-0.5 text-[13px] text-kumo-strong">
						{folderLabel}
					</span>
				)}
				<span
					className={`ml-auto flex shrink-0 items-center gap-1.5 text-kumo-subtle ${onDelete && isDesktop ? "group-focus-within:invisible group-hover:invisible" : ""}`}
				>
					{email.starred && (
						<StarIcon
							size={14}
							weight="fill"
							aria-label="Starred"
							className="text-kumo-default"
						/>
					)}
					{formatListDate(email.date)}
				</span>
			</span>

			<span
				className={`truncate ${unread ? "text-kumo-default" : "text-kumo-strong"}`}
			>
				{highlight(email.subject || "(no subject)")}
			</span>

			<span
				className={`min-h-[1.4em] truncate ${isDesktop ? "text-sm" : "text-[15px]"} ${needsReview ? "text-kumo-link" : "text-kumo-subtle"}`}
			>
				{needsReview ? "Draft, waiting for you" : snippet && highlight(snippet)}
			</span>

			{isDesktop && onToggleStar && onToggleRead && onDelete && (
				<span
					className="absolute right-2 top-1.5 hidden items-center rounded-lg bg-kumo-fill group-focus-within:flex group-hover:flex"
					onClick={(e) => e.stopPropagation()}
				>
					<Tooltip content={email.starred ? "Unstar" : "Star"} asChild>
						<Button
							variant="ghost"
							shape="square"
							className="size-8"
							icon={
								<StarIcon size={16} weight={email.starred ? "fill" : "regular"} />
							}
							onClick={onToggleStar}
							aria-label={email.starred ? "Unstar" : "Star"}
						/>
					</Tooltip>
					<Tooltip content={email.read ? "Mark unread" : "Mark read"} asChild>
						<Button
							variant="ghost"
							shape="square"
							className="size-8"
							icon={
								email.read ? (
									<EnvelopeSimpleIcon size={16} />
								) : (
									<EnvelopeOpenIcon size={16} />
								)
							}
							onClick={onToggleRead}
							aria-label={email.read ? "Mark unread" : "Mark read"}
						/>
					</Tooltip>
					<Tooltip content="Delete" asChild>
						<Button
							variant="ghost"
							shape="square"
							className="size-8"
							icon={<TrashIcon size={16} />}
							onClick={onDelete}
							aria-label="Delete"
						/>
					</Tooltip>
				</span>
			)}
		</div>
	);
}
