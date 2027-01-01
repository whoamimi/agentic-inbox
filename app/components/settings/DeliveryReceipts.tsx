// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import Section, { Row, Rows } from "~/components/Section";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";

const STATUS_LABELS: Record<string, string> = {
	queued: "Sending",
	accepted: "Accepted",
	failed: "Failed",
	unknown: "Unknown",
};

export default function DeliveryReceipts({ mailboxId }: { mailboxId: string }) {
	const { data: receipts = [] } = useQuery({
		queryKey: queryKeys.mailboxes.receipts(mailboxId),
		queryFn: () => api.listReceipts(mailboxId),
		// The outcome of a send is only known a moment after it was requested.
		refetchOnMount: "always",
	});

	return (
		<Section
			title="Recent deliveries"
			description="“Accepted” means the mail service took the message for delivery. The recipient's server can still refuse it later."
		>
			<Rows empty="Nothing has been sent yet.">
				{receipts.map((r) => (
					<Row key={r.id}>
						<div className="min-w-0 flex-1">
							<div className="truncate">{[...r.recipients.to, ...r.recipients.cc, ...r.recipients.bcc].join(", ")}</div>
							<div className="text-xs text-kumo-subtle">
								{new Date(r.createdAt).toLocaleString()} from {r.from}
							</div>
							{r.error && <div className="text-xs text-kumo-danger break-words">{r.error}</div>}
						</div>
						<Badge variant={r.status === "failed" ? "destructive" : "secondary"}>
							{STATUS_LABELS[r.status] ?? r.status}
						</Badge>
					</Row>
				))}
			</Rows>
		</Section>
	);
}
