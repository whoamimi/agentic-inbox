// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useKumoToastManager } from "@cloudflare/kumo";
import { useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useParams } from "react-router";
import { Folders } from "shared/folders";
import { ClearanceActions, ClearanceChecks, getDraftChecks } from "~/components/email-panel/Clearance";
import EmailPanelDialogs from "~/components/email-panel/EmailPanelDialogs";
import EmailPanelToolbar from "~/components/email-panel/EmailPanelToolbar";
import ThreadMessage from "~/components/email-panel/ThreadMessage";
import { Sheet, Sheets, toggleSheet } from "~/components/Sheets";
import StatusMark from "~/components/StatusMark";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { splitEmailList, toEmailListValue } from "~/lib/utils";
import api from "~/services/api";
import { useDeleteEmail, useEmail, useMoveEmail, useReplyToEmail, useSendEmail, useThreadReplies, useUpdateEmail } from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { queryKeys } from "~/queries/keys";
import { useApprovals, useMailbox } from "~/queries/mailboxes";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email, Folder, Mailbox } from "~/types";

function EmailPanelSkeleton() {
	return (
		<div className="motion-safe:animate-pulse p-7 space-y-4">
			<div className="h-5 w-2/3 rounded bg-kumo-fill" />
			<div className="flex items-center gap-3"><div className="w-10 h-10 rounded-full bg-kumo-fill" /><div className="space-y-2 flex-1"><div className="h-3 w-40 rounded bg-kumo-fill" /><div className="h-2.5 w-24 rounded bg-kumo-fill" /></div></div>
			<div className="space-y-2 pt-4"><div className="h-2.5 w-full rounded bg-kumo-fill" /><div className="h-2.5 w-5/6 rounded bg-kumo-fill" /><div className="h-2.5 w-4/6 rounded bg-kumo-fill" /><div className="h-2.5 w-3/4 rounded bg-kumo-fill" /></div>
		</div>
	);
}

export default function EmailPanel({ emailId }: { emailId: string }) {
	const { mailboxId, folder } = useParams<{ mailboxId: string; folder: string }>();
	const { data: email } = useEmail(mailboxId, emailId) as { data?: Email };
	const { data: threadRepliesRaw } = useThreadReplies(mailboxId, email?.thread_id) as {
		data?: Email[];
	};
	const updateEmail = useUpdateEmail();
	const deleteEmailMut = useDeleteEmail();
	const moveEmailMut = useMoveEmail();
	const sendEmailMut = useSendEmail();
	const replyMut = useReplyToEmail();
	const { data: folders = [] } = useFolders(mailboxId) as { data?: Folder[] };
	const { data: currentMailbox } = useMailbox(mailboxId) as {
		data?: Mailbox;
	};
	const { closePanel, startCompose } = useUIStore();
	const toastManager = useKumoToastManager();
	const queryClient = useQueryClient();
	const { data: approvals = [] } = useApprovals(mailboxId);
	// An agent may have asked to send a draft that is shown here
	const sendRequestFor = (draftId: string) =>
		approvals.find((a) => a.emailId === draftId && a.action === "send" && a.status === "pending");
	const [isSending, setIsSending] = useState(false);
	const [sourceViewEmail, setSourceViewEmail] = useState<Email | null>(null);
	// Messages the person opened or closed; the rest follow isOpenByDefault
	const [expandedById, setExpandedById] = useState<Record<string, boolean>>({});
	const [previewImage, setPreviewImage] = useState<{ url: string; filename: string } | null>(null);
	const isDraftFolder = folder === Folders.DRAFT;
	const isDesktop = useIsDesktop();
	const clearanceRef = useRef<HTMLElement>(null);

	const threadReplies = useMemo(() => {
		if (!threadRepliesRaw || !email) return [];
		return threadRepliesRaw.filter((e) => e.id !== email.id);
	}, [threadRepliesRaw, email]);

	const allMessages = useMemo(() => {
		if (!email) return [];
		return [email, ...threadReplies].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
	}, [email, threadReplies]);

	const draftMessageIds = useMemo(() => {
		const ids = new Set<string>();
		for (const msg of allMessages) { if (msg.folder_id === Folders.DRAFT) ids.add(msg.id); else if (isDraftFolder && msg.id === emailId) ids.add(msg.id); }
		return ids;
	}, [allMessages, isDraftFolder, emailId]);

	const ownAddresses = useMemo(() => {
		const aliases = currentMailbox?.aliases?.map((a) => a.address) ?? [];
		return [currentMailbox?.email ?? "", ...aliases].map((a) => a.toLowerCase());
	}, [currentMailbox]);

	const lastReceivedMessage = useMemo(() => {
		const received = allMessages.filter((msg) => !draftMessageIds.has(msg.id) && !ownAddresses.includes(msg.sender.toLowerCase()));
		if (received.length > 0) return received[0];
		const nonDrafts = allMessages.filter((msg) => !draftMessageIds.has(msg.id));
		return nonDrafts.length > 0 ? nonDrafts[0] : email;
	}, [allMessages, draftMessageIds, ownAddresses, email]);

	const moveToFolders = useMemo(() => { const cur = folder || email?.folder_id; return folders.filter((f) => f.id !== cur); }, [folders, folder, email?.folder_id]);

	if (!email) return <EmailPanelSkeleton />;

	const toggleStar = () => { if (mailboxId) updateEmail.mutate({ mailboxId, id: email.id, data: { starred: !email.starred } }); };
	const handleMove = (folderId: string) => { if (mailboxId) { moveEmailMut.mutate({ mailboxId, id: email.id, folderId }); closePanel(); } };
	const handleDelete = () => { if (mailboxId) { if (!window.confirm("Are you sure you want to delete this email?")) return; deleteEmailMut.mutate({ mailboxId, id: email.id }); closePanel(); } };

	const handleEditDraft = (draftMsg?: Email) => {
		const target = draftMsg || email;
		if (target.in_reply_to) { startCompose({ mode: "reply", originalEmail: allMessages.find((msg) => msg.id === target.in_reply_to), draftEmail: target }); }
		else { startCompose({ mode: "new", originalEmail: undefined, draftEmail: target }); }
	};

	const handleDeleteDraft = async (draftMsg?: Email) => {
		const target = draftMsg || email;
		if (!mailboxId) return;
		if (!window.confirm("Discard this draft?")) return;
		deleteEmailMut.mutate({ mailboxId, id: target.id });
		toastManager.add({ title: "Draft discarded" });
		if (target.id === emailId) closePanel();
	};

	const handleSendDraft = async (draftMsg?: Email) => {
		let target = draftMsg || email;
		if (!mailboxId || !currentMailbox) return;
		setIsSending(true);
		try {
			const request = sendRequestFor(target.id);
			if (request) {
				// Answer the request, so that it is not left waiting
				const { error } = await api.decideApproval(mailboxId, request.id, "approve").finally(() => {
					for (const queryKey of [queryKeys.mailboxes.approvals(mailboxId), ["emails", mailboxId], queryKeys.folders.list(mailboxId)]) queryClient.invalidateQueries({ queryKey });
				});
				if (error) throw new Error(error);
				toastManager.add({ title: "Email sent" });
				if (target.id === emailId) closePanel();
				return;
			}
			if (!target.recipient || !target.subject) { try { const fresh = await api.getEmail(mailboxId, target.id) as Email; if (fresh) target = fresh; } catch {} }
			if (!target.recipient) { toastManager.add({ title: "Cannot send: no recipient set on this draft.", variant: "error" }); return; }
			const toRecipients = splitEmailList(target.recipient);
			if (toRecipients.length === 0) { toastManager.add({ title: "Cannot send: no valid recipient set on this draft.", variant: "error" }); return; }
			const fromName = currentMailbox.settings?.fromName || currentMailbox.name;
			const from = fromName && fromName !== currentMailbox.email ? { email: currentMailbox.email, name: fromName } : currentMailbox.email;
			const originalEmail = target.in_reply_to ? allMessages.find((msg) => msg.id === target.in_reply_to) : undefined;
			const emailData = {
				to: toEmailListValue(toRecipients),
				cc: toEmailListValue(splitEmailList(target.cc)),
				bcc: toEmailListValue(splitEmailList(target.bcc)),
				from,
				subject: target.subject || "(no subject)",
				html: target.body || "",
				text: target.body ? target.body.replace(/<[^>]*>/g, "").trim() : "",
			};
			if (originalEmail) await replyMut.mutateAsync({ mailboxId, emailId: originalEmail.id, email: emailData }); else await sendEmailMut.mutateAsync({ mailboxId, email: emailData });
			await deleteEmailMut.mutateAsync({ mailboxId, id: target.id });
			toastManager.add({ title: "Email sent" });
			if (isDraftFolder) closePanel();
		} catch (err) {
			const message = (err instanceof Error ? err.message : null) || "Failed to send email.";
			toastManager.add({ title: message, variant: "error" });
		} finally { setIsSending(false); }
	};

	const canSend = currentMailbox?.capabilities.includes("send") ?? false;
	const isOpenedDraft = draftMessageIds.has(email.id);
	// The draft up for approval: the one opened, or the newest in the thread
	const draft = isOpenedDraft
		? email
		: allMessages.find((msg) => draftMessageIds.has(msg.id));
	const checks = draft && getDraftChecks(draft, allMessages, {
		mailboxEmail: currentMailbox?.email ?? "",
		canSend,
		requesterName: sendRequestFor(draft.id)?.requesterName,
	});
	const clearanceActions = draft && (
		<ClearanceActions
			isSending={isSending}
			canSend={canSend && splitEmailList(draft.recipient).length > 0}
			onSend={() => handleSendDraft(draft)}
			onEdit={() => handleEditDraft(draft)}
			onDiscard={() => handleDeleteDraft(draft)}
		/>
	);
	const previewImageAt = (url: string, filename: string) =>
		setPreviewImage({ url, filename });

	const toolbar = (
		<EmailPanelToolbar
			email={email}
			isDesktop={!!isDesktop}
			isDraft={isOpenedDraft}
			moveToFolders={moveToFolders}
			onBack={closePanel}
			onReply={() =>
				startCompose({ mode: "reply", originalEmail: lastReceivedMessage })
			}
			onReplyAll={() =>
				startCompose({ mode: "reply-all", originalEmail: lastReceivedMessage })
			}
			onForward={() => startCompose({ mode: "forward", originalEmail: email })}
			onToggleStar={toggleStar}
			onToggleRead={() => {
				if (mailboxId) {
					updateEmail.mutate({
						mailboxId,
						id: email.id,
						data: { read: !email.read },
					});
				}
			}}
			onMove={handleMove}
			onViewSource={() => setSourceViewEmail(email)}
			onDelete={handleDelete}
		/>
	);

	const dialogs = (
		<EmailPanelDialogs
			sourceViewEmail={sourceViewEmail}
			previewImage={previewImage}
			onCloseSource={() => setSourceViewEmail(null)}
			onClosePreview={() => setPreviewImage(null)}
		/>
	);

	// The newest message and the draft up for approval start open, so that
	// nobody approves a reply they have not seen
	const isOpenByDefault = (msg: Email) =>
		msg.id === allMessages[0].id || msg.id === draft?.id;
	const isExpanded = (msg: Email) =>
		expandedById[msg.id] ?? isOpenByDefault(msg);
	const toggleExpand = (msg: Email) =>
		setExpandedById((prev) => ({ ...prev, [msg.id]: !isExpanded(msg) }));

	const renderMessage = (msg: Email, isAlwaysOpen = false) => {
		const isOtherDraft = draftMessageIds.has(msg.id) && msg.id !== draft?.id;
		return (
			<ThreadMessage
				key={msg.id}
				email={msg}
				mailboxId={mailboxId}
				ownAddresses={ownAddresses}
				isDraft={draftMessageIds.has(msg.id)}
				isSending={isOtherDraft && isSending}
				isExpanded={isAlwaysOpen || isExpanded(msg)}
				onToggleExpand={isAlwaysOpen ? undefined : () => toggleExpand(msg)}
				onSendDraft={isOtherDraft ? () => handleSendDraft(msg) : undefined}
				onEditDraft={isOtherDraft ? () => handleEditDraft(msg) : undefined}
				onDeleteDraft={isOtherDraft ? () => handleDeleteDraft(msg) : undefined}
				onViewSource={isAlwaysOpen ? undefined : () => setSourceViewEmail(msg)}
				onPreviewImage={previewImageAt}
			/>
		);
	};

	if (!isDesktop) {
		const others = allMessages.filter(
			(msg) => msg.id !== email.id && msg.id !== draft?.id,
		);
		return (
			<>
				<Sheets>
					<Sheet>
						{toolbar}
						<div className="flex flex-1 flex-col px-5 pb-6 pt-2">
							<h1 className="text-[32px] font-medium leading-[1.1] tracking-[-0.035em] text-balance [overflow-wrap:anywhere]">
								{email.subject || "(no subject)"}
							</h1>
							{draft && (
								<button
									type="button"
									onClick={() => toggleSheet(clearanceRef.current)}
									className="mt-5 flex min-h-14 items-center gap-3.5 rounded-2xl border-0 bg-[var(--night-notice)] px-4 text-left text-base font-semibold text-kumo-default"
								>
									<StatusMark status="needs-you" />
									<span className="flex-1">
										{isOpenedDraft
											? "Waiting for your approval"
											: "A draft reply is waiting for you"}
									</span>
								</button>
							)}
							<div className="pt-1">{renderMessage(email, true)}</div>
						</div>
					</Sheet>
					{draft && checks && (
						<Sheet
							ref={clearanceRef}
							title="Clearance needed"
							meta={<StatusMark status="needs-you" className="size-[22px]" />}
						>
							<div className="flex flex-1 flex-col px-5 pb-5">
								{!isOpenedDraft && renderMessage(draft, true)}
								<ClearanceChecks checks={checks} className="flex-1" />
								{clearanceActions}
							</div>
						</Sheet>
					)}
					{others.length > 0 && (
						<Sheet title="In this conversation" meta={others.length}>
							<div className="flex flex-col px-5 pb-5">
								{others.map((msg) => renderMessage(msg))}
							</div>
						</Sheet>
					)}
				</Sheets>
				{dialogs}
			</>
		);
	}

	return (
		<div className="@container flex h-full flex-col">
			{draft && (
				<div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-3 bg-[var(--night-notice)] px-7 py-4">
					<StatusMark status="needs-you" />
					<div className="min-w-[160px] flex-1">
						<h2 className="text-base font-semibold">Clearance needed</h2>
						<p className="text-sm text-kumo-strong">
							{isOpenedDraft
								? "This draft is waiting for your approval."
								: "A draft reply is waiting for your approval."}
						</p>
					</div>
					{clearanceActions}
				</div>
			)}
			{toolbar}
			<div className="flex min-h-0 flex-1 flex-col gap-x-10 overflow-y-auto px-7 pb-8 pt-4 @[760px]:flex-row">
				<div className="min-w-0 flex-1">
					<h1 className="text-[32px] font-medium leading-[1.12] tracking-[-0.035em] text-balance [overflow-wrap:anywhere]">
						{email.subject || "(no subject)"}
					</h1>
					{allMessages.length > 1 && (
						<p className="mt-2 text-base text-kumo-subtle">
							{allMessages.length} messages in this conversation
						</p>
					)}
					<div className="mt-3">
						{allMessages.length > 1
							? allMessages.map((msg) => renderMessage(msg))
							: renderMessage(email, true)}
					</div>
				</div>
				{checks && (
					<aside
						aria-label="Checks"
						className="shrink-0 @[760px]:sticky @[760px]:top-0 @[760px]:w-[230px] @[760px]:self-start"
					>
						<h2 className="pb-3 text-[19px] font-semibold tracking-[-0.015em]">
							Checks
						</h2>
						<ClearanceChecks checks={checks} />
					</aside>
				)}
			</div>
			{dialogs}
		</div>
	);
}
