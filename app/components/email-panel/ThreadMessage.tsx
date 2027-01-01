// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Tooltip } from "@cloudflare/kumo";
import {
	CaretDownIcon,
	CaretUpIcon,
	CodeIcon,
	PaperPlaneTiltIcon,
	PencilSimpleIcon,
	TrashIcon,
} from "@phosphor-icons/react";
import { formatDetailDate, formatShortDate, getSnippetText } from "~/lib/utils";
import type { Email } from "~/types";
import MessageBody from "./MessageBody";
import Sender from "./Sender";

interface ThreadMessageProps {
	email: Email;
	mailboxId?: string;
	/** Every address this agent writes from, in lower case. */
	ownAddresses: string[];
	isDraft?: boolean;
	isSending?: boolean;
	isExpanded: boolean;
	/** Leave out when the message is always open. */
	onToggleExpand?: () => void;
	onSendDraft?: () => void;
	onEditDraft?: () => void;
	onDeleteDraft?: () => void;
	onViewSource?: () => void;
	onPreviewImage?: (url: string, filename: string) => void;
}

export default function ThreadMessage({
	email,
	mailboxId,
	ownAddresses,
	isDraft,
	isSending,
	isExpanded,
	onToggleExpand,
	onSendDraft,
	onEditDraft,
	onDeleteDraft,
	onViewSource,
	onPreviewImage,
}: ThreadMessageProps) {
	const isSelf =
		isDraft || ownAddresses.includes(email.sender.toLowerCase());
	const senderLabel = isDraft ? "Draft" : isSelf ? "You" : email.sender;

	if (!isExpanded) {
		return (
			<button
				type="button"
				onClick={onToggleExpand}
				aria-expanded={false}
				className="flex min-h-[68px] w-full items-center gap-3.5 border-0 border-t border-solid border-kumo-line bg-transparent py-3 text-left"
			>
				<Sender address={isSelf ? mailboxId || email.sender : email.sender} isSelf={isSelf} />
				<span className="min-w-0 flex-1">
					<span className="flex items-center justify-between gap-3">
						<span
							className={`truncate text-[15px] font-semibold ${isDraft ? "text-kumo-link" : "text-kumo-default"}`}
						>
							{senderLabel}
						</span>
						<span className="shrink-0 text-sm text-kumo-subtle">
							{formatShortDate(email.date)}
						</span>
					</span>
					<span className="mt-0.5 block truncate text-sm text-kumo-subtle">
						{getSnippetText(email.body?.slice(0, 2000), 120)}
					</span>
				</span>
				<CaretDownIcon size={16} className="shrink-0 text-kumo-subtle" />
			</button>
		);
	}

	return (
		<article className="border-0 border-t border-solid border-kumo-line py-5 first:border-t-0">
			<header className="mb-4 flex items-center gap-3.5">
				<Sender address={isSelf ? mailboxId || email.sender : email.sender} isSelf={isSelf} />
				<div className="min-w-0 flex-1">
					<div
						className={`truncate text-[15px] font-semibold max-lg:text-base ${isDraft ? "text-kumo-link" : ""}`}
					>
						{senderLabel}
					</div>
					<div className="truncate text-sm text-kumo-subtle max-lg:text-[15px]">
						{/* On phones an open message shows one detail, so names fit */}
						<span className={onToggleExpand || isSelf ? "" : "max-lg:hidden"}>
							To {email.recipient || "no one yet"}
						</span>
						{!onToggleExpand && !isSelf && (
							<span className="lg:hidden">{formatDetailDate(email.date)}</span>
						)}
					</div>
				</div>
				<span
					className={`shrink-0 text-sm text-kumo-subtle ${onToggleExpand ? "" : "max-lg:hidden"}`}
				>
					{onToggleExpand
						? formatShortDate(email.date)
						: formatDetailDate(email.date)}
				</span>
				{onViewSource && (
					<Tooltip content="View source" side="bottom" asChild>
						<Button
							variant="ghost"
							shape="square"
							className="-ml-2 max-lg:size-11"
							icon={<CodeIcon size={16} />}
							onClick={onViewSource}
							aria-label="View source"
						/>
					</Tooltip>
				)}
				{onToggleExpand && (
					<Button
						variant="ghost"
						shape="square"
						className="-ml-3 max-lg:size-11"
						icon={<CaretUpIcon size={16} />}
						onClick={onToggleExpand}
						aria-expanded
						aria-label="Collapse message"
					/>
				)}
			</header>

			<MessageBody
				email={email}
				mailboxId={mailboxId}
				onPreviewImage={onPreviewImage}
			/>

			{onSendDraft && (
				<div className="mt-4 flex gap-2">
					<Button
						variant="primary"
						icon={<PaperPlaneTiltIcon size={16} />}
						onClick={onSendDraft}
						loading={isSending}
						disabled={isSending}
					>
						{isSending ? "Sending..." : "Approve and send"}
					</Button>
					<Button
						variant="ghost"
						icon={<PencilSimpleIcon size={16} />}
						onClick={onEditDraft}
						disabled={isSending}
					>
						Edit
					</Button>
					<Button
						variant="ghost"
						icon={<TrashIcon size={16} />}
						onClick={onDeleteDraft}
						disabled={isSending}
					>
						Discard
					</Button>
				</div>
			)}
		</article>
	);
}
