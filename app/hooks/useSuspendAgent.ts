// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox } from "~/types";

/** Stop an agent without losing anything, and start it again. */
export function useSuspendAgent() {
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);

	return {
		isBusy,
		suspend: async (agent: Mailbox) =>
			window.confirm(
				`Suspend ${agent.email}? New mail to it will be rejected until you resume it.`,
			) &&
			run(() => api.setMailboxStatus(agent.id, "suspended"), "Agent suspended"),
		resume: (agent: Mailbox) =>
			run(() => api.setMailboxStatus(agent.id, "active"), "Agent resumed"),
	};
}
