// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Loader } from "@cloudflare/kumo";
import type { ReactNode } from "react";
import { useParams } from "react-router";
import Section, { Row, Rows, SectionPage } from "~/components/Section";
import StatusMark from "~/components/StatusMark";
import { useAction } from "~/hooks/useAction";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { queryKeys } from "~/queries/keys";
import { useApprovals, useMailbox } from "~/queries/mailboxes";
import { useEmail } from "~/queries/emails";
import api from "~/services/api";
import type { Approval } from "~/types";
import { formatDateTime, htmlToPlainText } from "~/lib/utils";

const ACTION_LABELS = { send: "Send", delete: "Delete" } as const;
const STATUS_LABELS: Record<string, string> = {
	executed: "Done",
	rejected: "Rejected",
	expired: "Expired",
	failed: "Failed",
	cancelled: "Email changed or gone",
	approved: "In progress",
};

const requestTitle = (a: Approval) =>
	`${ACTION_LABELS[a.action]}: ${a.subject || "(no subject)"}`;
const requestedBy = (a: Approval) =>
	`Asked by ${a.requesterName}, ${formatDateTime(a.createdAt)}`;

/** Where the links in a message really go. The plain text below hides that. */
function linkTargets(html: string): string[] {
	const doc = new DOMParser().parseFromString(html, "text/html");
	return [...new Set([...doc.querySelectorAll("a[href]")].map((a) => a.getAttribute("href")!))];
}

/** The email an agent wants to send or delete, and the decision about it. */
function PendingApproval({ mailboxId, approval }: { mailboxId: string; approval: Approval }) {
	const { data: mailbox } = useMailbox(mailboxId);
	// Show the message itself, so people decide on what it says and not on a summary.
	const { data: email } = useEmail(mailboxId, approval.emailId);
	const { run, isBusy } = useAction(
		queryKeys.mailboxes.approvals(mailboxId),
		["emails", mailboxId],
		queryKeys.folders.list(mailboxId),
	);
	const isSend = approval.action === "send";
	const links = email && isSend ? linkTargets(email.body ?? "") : [];
	const canDecide = mailbox?.capabilities.includes(approval.action) ?? false;
	const decide = (decision: "approve" | "reject") =>
		run(
			async () => {
				// The decision can be recorded and the sending or deleting still fail.
				const { error } = await api.decideApproval(mailboxId, approval.id, decision);
				if (error) throw new Error(error);
			},
			decision === "reject" ? "Rejected" : isSend ? "Email sent" : "Email deleted",
		);

	const people: [string, ReactNode][] = isSend
		? [
				["To", approval.recipient],
				["Cc", email?.cc],
				["Bcc", email?.bcc],
			]
		: [["From", email?.sender]];

	return (
		<div className="flex flex-1 flex-col gap-4">
			<dl className="m-0 grid grid-cols-[52px_1fr] gap-x-3 gap-y-1.5 text-base">
				{people
					.filter(([, value]) => value)
					.map(([label, value]) => (
						<div key={label} className="contents">
							<dt className="text-kumo-subtle">{label}</dt>
							<dd className="m-0 [overflow-wrap:anywhere]">{value}</dd>
						</div>
					))}
			</dl>
			<div className="flex-1 whitespace-pre-wrap rounded-2xl bg-kumo-control p-5 text-base leading-normal [overflow-wrap:anywhere] lg:max-h-96 lg:overflow-y-auto">
				{email ? htmlToPlainText(email.body ?? "") : <Loader size="sm" />}
			</div>
			{links.length > 0 && (
				<div className="text-[15px] text-kumo-subtle">
					Links to:
					<ul className="m-0 mt-1 list-none p-0 [overflow-wrap:anywhere]">
						{links.map((href) => (
							<li key={href} className="text-kumo-strong">
								{href}
							</li>
						))}
					</ul>
				</div>
			)}
			{canDecide ? (
				<div className="flex gap-2.5">
					<Button
						variant="primary"
						// Nothing to approve until it can be read.
						disabled={isBusy || !email}
						onClick={() => decide("approve")}
						className="h-11 justify-center rounded-xl px-5 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-[2] max-lg:rounded-2xl max-lg:text-[17px]"
					>
						{isSend ? "Approve and send" : "Approve and delete"}
					</Button>
					<Button
						variant="secondary"
						disabled={isBusy}
						onClick={() => decide("reject")}
						className="h-11 justify-center rounded-xl bg-transparent px-5 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
					>
						Reject
					</Button>
				</div>
			) : (
				<p className="text-base text-kumo-subtle">
					You do not have permission to decide this.
				</p>
			)}
		</div>
	);
}

export default function ApprovalsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const isDesktop = useIsDesktop();
	const { data: approvals } = useApprovals(mailboxId);

	if (!approvals || !mailboxId) {
		return (
			<div className="flex flex-1 items-center justify-center py-20">
				<Loader size="lg" />
			</div>
		);
	}
	const pending = approvals.filter((a) => a.status === "pending");
	const decided = approvals.filter((a) => a.status !== "pending");
	// A phone opens on the first request instead of on a list of sheets
	const first = isDesktop ? undefined : pending[0];

	return (
		<SectionPage
			title="Clearance"
			intro={
				first
					? undefined
					: "Agents ask here before they send email or delete it for good."
			}
			sections={
				<>
					{pending
						.filter((a) => a !== first)
						.map((a) => (
							<Section
								key={a.id}
								title={requestTitle(a)}
								description={requestedBy(a)}
								meta={
									<StatusMark status="needs-you" className="size-[22px]" />
								}
							>
								<PendingApproval mailboxId={mailboxId} approval={a} />
							</Section>
						))}
					{decided.length > 0 && (
						<Section title="Earlier requests" meta={decided.length}>
							<Rows empty="">
								{decided.map((a) => (
									<Row
										key={a.id}
										title={requestTitle(a)}
										detail={
											<>
												{requestedBy(a)}
												{a.error && (
													<span className="block text-kumo-default">
														{a.error}
													</span>
												)}
											</>
										}
									>
										<span className="text-[15px] text-kumo-strong">
											{STATUS_LABELS[a.status] ?? a.status}
										</span>
									</Row>
								))}
							</Rows>
						</Section>
					)}
				</>
			}
		>
			{first && (
				<div className="mt-3 flex flex-1 flex-col">
					<h2 className="flex items-start gap-3 text-[19px] font-semibold leading-snug tracking-[-0.015em] [overflow-wrap:anywhere]">
						<StatusMark status="needs-you" className="mt-1 size-[18px]" />
						{requestTitle(first)}
					</h2>
					<p className="mb-4 mt-1 text-[15px] text-kumo-subtle">
						{requestedBy(first)}
					</p>
					{/* A fresh one for each request, so no state carries over */}
					<PendingApproval
						key={first.id}
						mailboxId={mailboxId}
						approval={first}
					/>
				</div>
			)}
			{pending.length === 0 && (
				<div className="flex flex-1 flex-col items-center justify-center py-10 text-center">
					<img src="/mimeus.svg" alt="" className="w-44" />
					<p className="mt-6 text-lg text-kumo-strong">
						Nothing is waiting for you.
					</p>
				</div>
			)}
		</SectionPage>
	);
}
