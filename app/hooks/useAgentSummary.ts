// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useEmails } from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { useMailbox } from "~/queries/mailboxes";
import { Folders } from "shared/folders";

const DRAFT_PARAMS = { folder: Folders.DRAFT, page: "1", limit: "1" };

/** Name, unread mail and waiting drafts for one agent's mailbox. */
export function useAgentSummary(mailboxId: string | undefined) {
	const { data: mailbox } = useMailbox(mailboxId);
	const { data: folders } = useFolders(mailboxId);
	const { data: drafts } = useEmails(mailboxId, DRAFT_PARAMS);

	return {
		mailbox,
		name: mailbox?.settings?.fromName || mailboxId?.split("@")[0] || "",
		unread: folders?.find((f) => f.id === Folders.INBOX)?.unreadCount ?? 0,
		drafts: drafts?.totalCount ?? 0,
		hasCustomInstructions: !!mailbox?.settings?.agentSystemPrompt?.trim(),
	};
}
