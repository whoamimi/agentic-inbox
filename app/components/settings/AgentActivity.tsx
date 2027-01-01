// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import Section, { Row, Rows } from "~/components/Section";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { AgentEvent } from "~/types";

const KIND_LABELS: Record<AgentEvent["kind"], string> = {
	approval: "Asked for approval",
	escalated: "Needs a person",
	blocked: "Set aside",
	failed: "Failed",
	handed_off: "Passed on",
};

export default function AgentActivity({ mailboxId }: { mailboxId: string }) {
	const { data: events = [] } = useQuery({
		queryKey: queryKeys.mailboxes.events(mailboxId),
		queryFn: () => api.listEvents(mailboxId),
		refetchOnMount: "always",
	});

	return (
		<Section
			title="Agent activity"
			description="Anything that needs a person is also emailed to the mailbox's owner, at the address they sign in with."
		>
			<Rows empty="Nothing yet.">
				{events.map((e) => (
					<Row key={e.id}>
						<div className="min-w-0 flex-1">
							<div className="truncate">{e.subject || "(no subject)"}</div>
							<div className="text-xs text-kumo-subtle break-words">{e.detail}</div>
							<div className="text-xs text-kumo-subtle">
								{new Date(e.createdAt).toLocaleString()}
								{e.notifiedAt ? ", emailed to the owner" : ""}
							</div>
							{e.notifyError && <div className="text-xs text-kumo-danger break-words">No email went out. {e.notifyError}</div>}
						</div>
						<Badge variant={e.kind === "failed" ? "destructive" : "secondary"}>{KIND_LABELS[e.kind]}</Badge>
					</Row>
				))}
			</Rows>
		</Section>
	);
}
