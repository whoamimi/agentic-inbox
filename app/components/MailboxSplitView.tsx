// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { ReactNode } from "react";
import ComposePanel from "~/components/ComposePanel";
import EmailPanel from "~/components/EmailPanel";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { usePanelHistory } from "~/hooks/usePanelHistory";
import { useUIStore } from "~/hooks/useUIStore";

interface MailboxSplitViewProps {
	selectedEmailId: string | null;
	isComposing: boolean;
	children: ReactNode;
}

export default function MailboxSplitView({
	selectedEmailId,
	isComposing,
	children,
}: MailboxSplitViewProps) {
	const isDesktop = useIsDesktop();
	const { closePanel } = useUIStore();
	const isPanelOpen = selectedEmailId !== null || isComposing;
	usePanelHistory(isDesktop === false, isPanelOpen, closePanel);

	if (!isDesktop) {
		if (isComposing) return <ComposePanel />;
		if (selectedEmailId) {
			return <EmailPanel key={selectedEmailId} emailId={selectedEmailId} />;
		}
		return <>{children}</>;
	}

	return (
		<div className="flex h-full gap-2">
			<section className="flex w-[clamp(300px,30%,420px)] shrink-0 flex-col overflow-hidden rounded-2xl bg-kumo-base">
				{children}
			</section>
			<section className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-2xl bg-kumo-base">
				{isComposing && selectedEmailId ? (
					<div className="flex h-full flex-col overflow-y-auto">
						<div className="h-[62%] min-h-[420px] shrink-0">
							<ComposePanel />
						</div>
						<div className="border-0 border-t border-solid border-kumo-line">
							<EmailPanel key={selectedEmailId} emailId={selectedEmailId} />
						</div>
					</div>
				) : isComposing ? (
					<ComposePanel />
				) : selectedEmailId ? (
					<EmailPanel key={selectedEmailId} emailId={selectedEmailId} />
				) : (
					<div className="flex flex-1 flex-col items-center justify-center gap-6 px-6 text-center">
						<img src="/mimeus.svg" alt="" className="w-48" />
						<p className="text-lg text-kumo-subtle">
							Pick a message to read it here.
						</p>
					</div>
				)}
			</section>
		</div>
	);
}
