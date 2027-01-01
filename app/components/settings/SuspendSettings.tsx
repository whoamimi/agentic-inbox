// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useState } from "react";
import { useNavigate } from "react-router";
import DeleteAgentDialog from "~/components/agents/DeleteAgentDialog";
import Section, { RowButton } from "~/components/Section";
import { useSuspendAgent } from "~/hooks/useSuspendAgent";
import type { Mailbox } from "~/types";

export default function SuspendSettings({ mailbox }: { mailbox: Mailbox }) {
	const navigate = useNavigate();
	const { suspend, isBusy } = useSuspendAgent();
	const [isDeleteOpen, setIsDeleteOpen] = useState(false);

	return (
		<Section
			title="Suspend or delete"
			description="Suspending stops all mail, people and apps from using this agent, and keeps everything in it. You can resume it from the list of agents. Deleting erases it for good."
		>
			<div className="flex gap-2.5 max-lg:mt-auto">
				<RowButton
					loading={isBusy}
					className="max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
					onClick={async () => {
						if (await suspend(mailbox)) navigate("/");
					}}
				>
					Suspend
				</RowButton>
				<RowButton
					className="max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
					onClick={() => setIsDeleteOpen(true)}
				>
					Delete
				</RowButton>
			</div>
			<DeleteAgentDialog
				agent={isDeleteOpen ? mailbox : null}
				onClose={() => setIsDeleteOpen(false)}
				onDeleted={() => navigate("/")}
			/>
		</Section>
	);
}
