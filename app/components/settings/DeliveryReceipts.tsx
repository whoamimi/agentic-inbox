// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useQuery } from "@tanstack/react-query";
import Section, { Row, Rows } from "~/components/Section";
import StatusMark from "~/components/StatusMark";
import { formatDateTime } from "~/lib/utils";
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
			title="Deliveries"
			description="“Accepted” means the mail service took the message. The recipient's server can still refuse it later."
		>
			<Rows empty="Nothing has been sent yet.">
				{receipts.map((r) => (
					<Row
						key={r.id}
						title={[...r.recipients.to, ...r.recipients.cc, ...r.recipients.bcc].join(", ")}
						detail={
							<>
								{formatDateTime(r.createdAt)} from {r.from}
								{r.error && <span className="block text-kumo-default">{r.error}</span>}
							</>
						}
					>
						<span className="flex items-center gap-2 text-[15px] text-kumo-strong">
							{r.status === "accepted" && <StatusMark status="allowed" className="size-4" />}
							{r.status === "failed" && <StatusMark status="stopped" className="size-4" />}
							{STATUS_LABELS[r.status] ?? r.status}
						</span>
					</Row>
				))}
			</Rows>
		</Section>
	);
}
