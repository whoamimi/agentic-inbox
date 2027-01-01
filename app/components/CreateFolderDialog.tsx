// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Dialog, Input } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import { useCreateFolder } from "~/queries/folders";

export default function CreateFolderDialog({
	mailboxId,
	open,
	onOpenChange,
}: {
	mailboxId?: string;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}) {
	const createFolder = useCreateFolder();
	const [name, setName] = useState("");

	const handleSubmit = (e: FormEvent) => {
		e.preventDefault();
		if (!name.trim() || !mailboxId) return;
		createFolder.mutate({ mailboxId, name: name.trim() });
		setName("");
		onOpenChange(false);
	};

	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog size="sm" className="p-6">
				<Dialog.Title className="mb-4 text-base font-semibold">
					New folder
				</Dialog.Title>
				<form onSubmit={handleSubmit} className="space-y-4">
					<Input
						label="Folder name"
						placeholder="e.g. Projects"
						value={name}
						onChange={(e) => setName(e.target.value)}
						required
					/>
					<div className="flex justify-end gap-2">
						<Dialog.Close
							render={(props) => (
								<Button {...props} variant="secondary">
									Cancel
								</Button>
							)}
						/>
						<Button type="submit" variant="primary" disabled={!name.trim()}>
							Create
						</Button>
					</div>
				</form>
			</Dialog>
		</Dialog.Root>
	);
}
