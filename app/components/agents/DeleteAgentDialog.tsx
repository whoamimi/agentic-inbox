// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Dialog, useKumoToastManager } from "@cloudflare/kumo";
import { useDeleteMailbox } from "~/queries/mailboxes";

/** Asks before erasing an agent. Open while there is an `agent`. */
export default function DeleteAgentDialog({
	agent,
	onClose,
	onDeleted,
}: {
	agent: { id: string; email: string } | null;
	onClose: () => void;
	onDeleted?: () => void;
}) {
	const toastManager = useKumoToastManager();
	const deleteMailbox = useDeleteMailbox();

	const handleDelete = async () => {
		if (!agent) return;
		try {
			await deleteMailbox.mutateAsync(agent.id);
			toastManager.add({ title: "Agent deleted" });
			onClose();
			onDeleted?.();
		} catch {
			toastManager.add({
				title: "Could not delete the agent",
				variant: "error",
			});
		}
	};

	return (
		<Dialog.Root open={agent !== null} onOpenChange={(open) => !open && onClose()}>
			<Dialog size="sm" className="p-6">
				<Dialog.Title className="mb-2 text-base font-semibold">
					Delete agent
				</Dialog.Title>
				<Dialog.Description className="mb-5 text-sm text-kumo-subtle">
					Are you sure you want to delete{" "}
					<strong className="text-kumo-default">{agent?.email}</strong>? All of
					its mail, attachments and agent history are erased. This cannot be
					undone.
				</Dialog.Description>
				<div className="flex justify-end gap-2">
					<Dialog.Close
						render={(props) => (
							<Button {...props} variant="secondary" size="sm">
								Cancel
							</Button>
						)}
					/>
					<Button
						variant="destructive"
						size="sm"
						loading={deleteMailbox.isPending}
						onClick={handleDelete}
					>
						Delete
					</Button>
				</div>
			</Dialog>
		</Dialog.Root>
	);
}
