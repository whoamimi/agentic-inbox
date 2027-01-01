// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { CaretDownIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useNavigate } from "react-router";
import {
	FOLDER_DISPLAY_NAMES,
	getFolderDisplayName,
	SYSTEM_FOLDER_IDS,
} from "shared/folders";
import CreateFolderDialog from "~/components/CreateFolderDialog";
import type { Folder } from "~/types";

const NEW_FOLDER = "__new__";
const CLEARANCE = "__clearance__";

/** The screen title doubles as the phone's own picker for switching folder. */
export default function FolderPicker({
	mailboxId,
	folder,
	folders,
}: {
	mailboxId?: string;
	folder: string;
	folders: Folder[];
}) {
	const navigate = useNavigate();
	const [isCreateOpen, setIsCreateOpen] = useState(false);
	const customFolders = folders.filter(
		(f) => !(SYSTEM_FOLDER_IDS as readonly string[]).includes(f.id),
	);
	const label =
		FOLDER_DISPLAY_NAMES[folder] ??
		folders.find((f) => f.id === folder)?.name ??
		getFolderDisplayName(folder);

	return (
		<>
			<h1 className="relative flex w-fit max-w-full items-center gap-2 rounded-lg text-[34px] font-semibold leading-tight tracking-[-0.035em] focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-kumo-brand">
				<span className="truncate">{label}</span>
				<CaretDownIcon size={20} weight="bold" className="shrink-0 text-kumo-subtle" />
				<select
					aria-label="Folder"
					value={folder}
					onChange={(e) => {
						if (e.target.value === NEW_FOLDER) setIsCreateOpen(true);
						else if (e.target.value === CLEARANCE)
							navigate(`/mailbox/${mailboxId}/approvals`);
						else navigate(`/mailbox/${mailboxId}/emails/${e.target.value}`);
					}}
					className="absolute inset-0 size-full cursor-pointer text-base opacity-0"
				>
					{SYSTEM_FOLDER_IDS.map((id) => (
						<option key={id} value={id}>
							{FOLDER_DISPLAY_NAMES[id]}
						</option>
					))}
					<option value={CLEARANCE}>Clearance</option>
					{customFolders.map((f) => (
						<option key={f.id} value={f.id}>
							{f.name}
						</option>
					))}
					<option value={NEW_FOLDER}>New folder…</option>
				</select>
			</h1>
			<CreateFolderDialog
				mailboxId={mailboxId}
				open={isCreateOpen}
				onOpenChange={setIsCreateOpen}
			/>
		</>
	);
}
