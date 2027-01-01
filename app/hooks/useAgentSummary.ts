// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useEmails } from "~/queries/emails";
import { useFolders } from "~/queries/folders";
import { useMailboxes } from "~/queries/mailboxes";
import { Folders } from "shared/folders";

const DRAFT_PARAMS = { folder: Folders.DRAFT, page: "1", limit: "1" };

/** Name, unread mail and waiting drafts for one agent's mailbox. */
export function useAgentSummary(mailboxId: string | undefined) {
	const { data: mailboxes } = useMailboxes();
	const mailbox = mailboxes?.find((m) => m.id === mailboxId);
	// A suspended mailbox cannot be read until it is resumed
	const readableId = mailbox?.status === "active" ? mailbox.id : undefined;
	const { data: folders } = useFolders(readableId);
	const { data: drafts } = useEmails(readableId, DRAFT_PARAMS);

	return {
		// Without a name of its own, the server repeats the address
		name:
			mailbox?.name === mailbox?.email
				? (mailbox?.email.split("@")[0] ?? "")
				: (mailbox?.name ?? ""),
		unread: folders?.find((f) => f.id === Folders.INBOX)?.unreadCount ?? 0,
		drafts: drafts?.totalCount ?? 0,
	};
}
