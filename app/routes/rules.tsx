// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Loader } from "@cloudflare/kumo";
import { useParams } from "react-router";
import { SectionPage } from "~/components/Section";
import AgentPolicySettings from "~/components/settings/AgentPolicySettings";
import SharingSettings from "~/components/settings/SharingSettings";
import { useMailbox } from "~/queries/mailboxes";

export default function RulesRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const { data: mailbox } = useMailbox(mailboxId);

	if (!mailbox) {
		return (
			<div className="flex flex-1 items-center justify-center py-20">
				<Loader size="lg" />
			</div>
		);
	}

	return (
		<SectionPage
			title="Rules"
			intro="Checked every time, for the built-in agent and every connected app, whatever they were told to do."
			sections={
				mailbox.capabilities.includes("manage") && (
					<SharingSettings mailbox={mailbox} />
				)
			}
		>
			<AgentPolicySettings mailbox={mailbox} />
		</SectionPage>
	);
}
