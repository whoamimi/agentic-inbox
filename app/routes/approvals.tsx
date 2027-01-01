// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge, Button, Loader } from "@cloudflare/kumo";
import { useParams } from "react-router";
import Section, { Row, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import { useApprovals, useMailbox } from "~/queries/mailboxes";
import { useEmail } from "~/queries/emails";
import api from "~/services/api";
import type { Approval } from "~/types";
import { htmlToPlainText } from "~/lib/utils";

const ACTION_LABELS = { send: "Send email", delete: "Delete email" } as const;
const STATUS_LABELS: Record<string, string> = {
	executed: "Done",
	rejected: "Rejected",
	expired: "Expired",
	failed: "Failed",
	cancelled: "Email changed or gone",
	approved: "In progress",
};

/** Where the links in a message really go. The plain text below hides that. */
function linkTargets(html: string): string[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	return [...new Set([...doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")!))];
}

function PendingApproval({ mailboxId, approval }: { mailboxId: string; approval: Approval }) {
	const { data: mailbox } = useMailbox(mailboxId);
	// Show the message itself, so people decide on what it says and not on a summary.
	const { data: email } = useEmail(mailboxId, approval.emailId);
	const { run, isBusy } = useAction(
		queryKeys.mailboxes.approvals(mailboxId),
		["emails", mailboxId],
		queryKeys.folders.list(mailboxId),
	);
	const links = email && approval.action === "send" ? linkTargets(email.body ?? "") : [];
	const canDecide = mailbox?.capabilities.includes(approval.action) ?? false;
	const decide = (decision: "approve" | "reject") =>
		run(
			async () => {
				// The decision can be recorded and the sending or deleting still fail.
				const { error } = await api.decideApproval(mailboxId, approval.id, decision);
				if (error) throw new Error(error);
			},
			decision === "reject" ? "Rejected" : approval.action === "send" ? "Email sent" : "Email deleted",
		);

	return (
		<Section
			title={`${ACTION_LABELS[approval.action]}: ${approval.subject || "(no subject)"}`}
			description={`Requested by ${approval.requesterName}, ${new Date(approval.createdAt).toLocaleString()}`}
		>
			<dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm m-0">
				<dt className="text-kumo-subtle">{approval.action === "send" ? "To" : "From"}</dt>
				<dd className="m-0 break-all">{approval.action === "send" ? approval.recipient : email?.sender}</dd>
				{approval.action === "send" && email?.cc && (
					<>
						<dt className="text-kumo-subtle">Cc</dt>
						<dd className="m-0 break-all">{email.cc}</dd>
					</>
				)}
				{approval.action === "send" && email?.bcc && (
					<>
						<dt className="text-kumo-subtle">Bcc</dt>
						<dd className="m-0 break-all">{email.bcc}</dd>
					</>
				)}
			</dl>
			<div className="mt-3 max-h-80 overflow-y-auto whitespace-pre-wrap break-words rounded-md border border-kumo-line bg-kumo-recessed p-3 text-sm">
				{email ? htmlToPlainText(email.body ?? "") : <Loader size="sm" />}
			</div>
			{links.length > 0 && (
				<div className="mt-2 text-xs text-kumo-subtle">
					Links to:
					<ul className="m-0 list-disc break-all pl-4">
						{links.map((href) => (
							<li key={href}>{href}</li>
						))}
					</ul>
				</div>
			)}
			{canDecide ? (
				<div className="mt-4 flex justify-end gap-2">
					<Button variant="secondary" size="sm" disabled={isBusy} onClick={() => decide("reject")}>
						Reject
					</Button>
					<Button
						variant={approval.action === "delete" ? "destructive" : "primary"}
						size="sm"
						// Nothing to approve until it can be read.
						disabled={isBusy || !email}
						onClick={() => decide("approve")}
					>
						{approval.action === "send" ? "Approve and send" : "Approve and delete"}
					</Button>
				</div>
			) : (
				<p className="mt-4 text-xs text-kumo-subtle">You do not have permission to decide this.</p>
			)}
		</Section>
	);
}

export default function ApprovalsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const { data: approvals } = useApprovals(mailboxId);

	if (!approvals || !mailboxId) {
		return (
			<div className="flex justify-center py-20">
				<Loader size="lg" />
			</div>
		);
	}
	const pending = approvals.filter((a) => a.status === "pending");
	const decided = approvals.filter((a) => a.status !== "pending");

	return (
		<div className="max-w-2xl px-4 py-4 md:px-8 md:py-6 h-full overflow-y-auto">
			<h1 className="text-lg font-semibold text-kumo-default mb-1">Approvals</h1>
			<p className="text-sm text-kumo-subtle mb-6">Agents ask here before they send or permanently delete email.</p>
			<div className="space-y-6">
				{pending.length === 0 && <p className="text-sm text-kumo-subtle">Nothing is waiting for you.</p>}
				{pending.map((a) => (
					<PendingApproval key={a.id} mailboxId={mailboxId} approval={a} />
				))}
				{decided.length > 0 && (
					<Section title="Earlier requests">
						<Rows empty="">
							{decided.map((a) => (
								<Row key={a.id}>
									<div className="min-w-0 flex-1">
										<div className="truncate">{a.subject || "(no subject)"}</div>
										<div className="text-xs text-kumo-subtle">
											{ACTION_LABELS[a.action]} · {a.requesterName} · {new Date(a.createdAt).toLocaleString()}
										</div>
										{a.error && <div className="text-xs text-kumo-danger break-words">{a.error}</div>}
									</div>
									<Badge variant="secondary">{STATUS_LABELS[a.status] ?? a.status}</Badge>
								</Row>
							))}
						</Rows>
					</Section>
				)}
			</div>
		</div>
	);
}
