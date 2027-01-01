// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, DropdownMenu, Tooltip } from "@cloudflare/kumo";
import {
	ArrowBendDoubleUpLeftIcon,
	ArrowBendUpLeftIcon,
	ArrowBendUpRightIcon,
	CaretLeftIcon,
	CodeIcon,
	DotsThreeIcon,
	EnvelopeOpenIcon,
	EnvelopeSimpleIcon,
	FolderSimpleIcon,
	type Icon,
	StarIcon,
	TrashIcon,
	XIcon,
} from "@phosphor-icons/react";
import type { Email, Folder } from "~/types";

interface EmailPanelToolbarProps {
	email: Email;
	isDesktop: boolean;
	/** A draft is edited or sent, not replied to. */
	isDraft: boolean;
	moveToFolders: Folder[];
	onBack: () => void;
	onReply: () => void;
	onReplyAll: () => void;
	onForward: () => void;
	onToggleStar: () => void;
	onToggleRead: () => void;
	onMove: (folderId: string) => void;
	onViewSource: () => void;
	onDelete: () => void;
}

interface Action {
	label: string;
	icon: Icon;
	run: () => void;
	isFilled?: boolean;
}

function ActionButton({ action, size = 18 }: { action: Action; size?: number }) {
	const ActionIcon = action.icon;
	return (
		<Tooltip content={action.label} side="bottom" asChild>
			<Button
				variant="ghost"
				shape="square"
				className="max-lg:size-11 max-lg:rounded-full"
				icon={
					<ActionIcon size={size} weight={action.isFilled ? "fill" : "regular"} />
				}
				onClick={action.run}
				aria-label={action.label}
			/>
		</Tooltip>
	);
}

export default function EmailPanelToolbar({
	email,
	isDesktop,
	isDraft,
	moveToFolders,
	onBack,
	onReply,
	onReplyAll,
	onForward,
	onToggleStar,
	onToggleRead,
	onMove,
	onViewSource,
	onDelete,
}: EmailPanelToolbarProps) {
	const reply: Action = {
		label: "Reply",
		icon: ArrowBendUpLeftIcon,
		run: onReply,
	};
	const respond: Action[] = isDraft
		? []
		: [
				{
					label: "Reply all",
					icon: ArrowBendDoubleUpLeftIcon,
					run: onReplyAll,
				},
				{ label: "Forward", icon: ArrowBendUpRightIcon, run: onForward },
			];
	const mark: Action[] = [
		{
			label: email.starred ? "Unstar" : "Star",
			icon: StarIcon,
			run: onToggleStar,
			isFilled: email.starred,
		},
		{
			label: email.read ? "Mark as unread" : "Mark as read",
			icon: email.read ? EnvelopeSimpleIcon : EnvelopeOpenIcon,
			run: onToggleRead,
		},
	];
	const source: Action = {
		label: "View source",
		icon: CodeIcon,
		run: onViewSource,
	};
	const remove: Action = { label: "Delete", icon: TrashIcon, run: onDelete };

	const folderItems = (
		<DropdownMenu.Group>
			<DropdownMenu.Label>Move to</DropdownMenu.Label>
			{moveToFolders.map((f) => (
				<DropdownMenu.Item
					key={f.id}
					icon={<FolderSimpleIcon size={16} />}
					onClick={() => onMove(f.id)}
					className="gap-2.5 max-lg:min-h-11"
				>
					{f.name}
				</DropdownMenu.Item>
			))}
		</DropdownMenu.Group>
	);

	if (!isDesktop) {
		return (
			<div className="flex items-center justify-between pl-2 pr-3 pt-[max(8px,env(safe-area-inset-top))]">
				<button
					type="button"
					onClick={onBack}
					className="flex min-h-12 items-center gap-1 rounded-xl border-0 bg-transparent px-2 text-[17px] font-medium text-kumo-link"
				>
					<CaretLeftIcon size={22} weight="bold" />
					Back
				</button>
				<div className="flex">
					{!isDraft && <ActionButton action={reply} size={22} />}
					<DropdownMenu>
						<DropdownMenu.Trigger
							render={
								<Button
									variant="ghost"
									shape="square"
									icon={<DotsThreeIcon size={26} weight="bold" />}
									aria-label="More actions"
									className="size-11 rounded-full"
								/>
							}
						/>
						<DropdownMenu.Content>
							{[...respond, ...mark, source, remove].map((action) => (
								<DropdownMenu.Item
									key={action.label}
									icon={<action.icon size={18} />}
									onClick={action.run}
									className="min-h-11 gap-3"
								>
									{action.label}
								</DropdownMenu.Item>
							))}
							{moveToFolders.length > 0 && <DropdownMenu.Separator />}
							{moveToFolders.length > 0 && folderItems}
						</DropdownMenu.Content>
					</DropdownMenu>
				</div>
			</div>
		);
	}

	return (
		<div className="flex shrink-0 items-center gap-0.5 px-4 pt-3">
			{!isDraft && <ActionButton action={reply} />}
			{respond.map((action) => (
				<ActionButton key={action.label} action={action} />
			))}
			{mark.map((action) => (
				<ActionButton key={action.label} action={action} />
			))}
			{moveToFolders.length > 0 && (
				<DropdownMenu>
					<DropdownMenu.Trigger
						render={
							<Button
								variant="ghost"
								shape="square"
								icon={<FolderSimpleIcon size={18} />}
								aria-label="Move to folder"
								title="Move to folder"
							/>
						}
					/>
					<DropdownMenu.Content>{folderItems}</DropdownMenu.Content>
				</DropdownMenu>
			)}
			<div className="ml-auto flex items-center gap-0.5">
				<ActionButton action={source} />
				<ActionButton action={remove} />
				<ActionButton action={{ label: "Close", icon: XIcon, run: onBack }} />
			</div>
		</div>
	);
}
