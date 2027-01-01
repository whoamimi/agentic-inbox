// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Outlet, useLocation, useNavigate, useParams } from "react-router";
import AgentSidebar from "~/components/AgentSidebar";
import ComposeEmail from "~/components/ComposeEmail";
import FullPageMessage from "~/components/FullPageMessage";
import MobileTabs from "~/components/MobileTabs";
import Sidebar from "~/components/Sidebar";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { useUIStore } from "~/hooks/useUIStore";
import { queryKeys } from "~/queries/keys";
import { useMailbox } from "~/queries/mailboxes";

export function meta() {
	return [{ title: "Mimeus" }];
}

export default function MailboxRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const { data: mailbox, error } = useMailbox(mailboxId);
	const { pathname, search } = useLocation();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const isDesktop = useIsDesktop();
	const prevMailboxIdRef = useRef<string | undefined>(undefined);
	const {
		isAgentPanelOpen,
		isComposing,
		closePanel,
		closeComposeModal,
		setCurrentMailbox,
	} = useUIStore();

	// Older links have the address where the mailbox ID goes
	useEffect(() => {
		if (!mailbox || mailbox.id === mailboxId) return;
		queryClient.setQueryData(queryKeys.mailboxes.detail(mailbox.id), mailbox);
		const rest = pathname.split("/").slice(3).join("/");
		navigate(`/mailbox/${mailbox.id}/${rest}${search}`, { replace: true });
	}, [mailbox, mailboxId, pathname, search, navigate, queryClient]);

	useEffect(() => {
		if (
			prevMailboxIdRef.current &&
			mailboxId &&
			prevMailboxIdRef.current !== mailboxId
		) {
			closePanel();
			closeComposeModal();
		}

		prevMailboxIdRef.current = mailboxId;
		if (mailboxId) setCurrentMailbox(mailboxId);
	}, [mailboxId, closeComposeModal, closePanel, setCurrentMailbox]);

	if (error && !mailbox) {
		return (
			<FullPageMessage
				title="You can't open this agent"
				description={error.message}
			/>
		);
	}

	// The screen size is unknown on the server, so wait for the browser
	if (isDesktop === null) return <div className="h-dvh bg-kumo-recessed" />;

	if (!isDesktop) {
		return (
			<div className="touch flex h-dvh flex-col overflow-hidden bg-kumo-recessed">
				<main className="flex min-h-0 flex-1 flex-col">
					<Outlet />
				</main>
				{!isComposing && <MobileTabs mailboxId={mailboxId} />}
				<ComposeEmail />
			</div>
		);
	}

	return (
		<div className="relative flex h-dvh gap-2 overflow-hidden bg-kumo-recessed p-2">
			<Sidebar />
			<main className="min-w-0 flex-1">
				<Outlet />
			</main>
			{isAgentPanelOpen && (
				<div className="flex w-[380px] shrink-0 flex-col overflow-hidden rounded-2xl bg-kumo-base max-[1359px]:absolute max-[1359px]:inset-y-2 max-[1359px]:right-2 max-[1359px]:z-20 max-[1359px]:border max-[1359px]:border-kumo-line max-[1359px]:shadow-2xl">
					<AgentSidebar />
				</div>
			)}
			<ComposeEmail />
		</div>
	);
}
