// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useQuery } from "@tanstack/react-query";
import Section, { Row, Rows } from "~/components/Section";
import StatusMark, { type Status } from "~/components/StatusMark";
import { formatDateTime } from "~/lib/utils";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { AgentEvent } from "~/types";

const KINDS: Record<AgentEvent["kind"], { label: string; status: Status }> = {
	approval: { label: "Asked first", status: "needs-you" },
	escalated: { label: "Needs a person", status: "needs-you" },
	blocked: { label: "Set aside", status: "stopped" },
	failed: { label: "Failed", status: "stopped" },
	handed_off: { label: "Passed on", status: "allowed" },
};

/** What the agent passed on, could not do, or needed a person for. */
export default function AgentActivity({ mailboxId }: { mailboxId: string }) {
	const { data: events = [] } = useQuery({
		queryKey: queryKeys.mailboxes.events(mailboxId),
		queryFn: () => api.listEvents(mailboxId),
		refetchOnMount: "always",
	});

	return (
		<Section
			title="Activity"
			description="Anything that needs a person is also emailed to the agent's owner, at the address they sign in with."
		>
			<Rows empty="Nothing yet.">
				{events.map((e) => (
					<Row
						key={e.id}
						title={e.subject || "(no subject)"}
						detail={
							<>
								{e.detail}
								<span className="block">
									{formatDateTime(e.createdAt)}
									{e.notifiedAt ? ", emailed to the owner" : ""}
								</span>
								{e.notifyError && (
									<span className="block text-kumo-default">No email went out. {e.notifyError}</span>
								)}
							</>
						}
					>
						<span className="flex items-center gap-2 text-[15px] text-kumo-strong">
							<StatusMark status={KINDS[e.kind].status} className="size-4" />
							{KINDS[e.kind].label}
						</span>
					</Row>
				))}
			</Rows>
		</Section>
	);
}
