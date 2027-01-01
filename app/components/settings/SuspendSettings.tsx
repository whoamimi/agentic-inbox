// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import { useNavigate } from "react-router";
import Section from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox } from "~/types";

export default function SuspendSettings({ mailbox }: { mailbox: Mailbox }) {
	const navigate = useNavigate();
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);

	const handleSuspend = async () => {
		if (!window.confirm(`Suspend ${mailbox.email}? New mail to it will be rejected until you resume it.`)) return;
		if (await run(() => api.setMailboxStatus(mailbox.id, "suspended"), "Mailbox suspended")) navigate("/");
	};

	return (
		<Section
			title="Suspend this mailbox"
			description="Stops all mail, people and agents from using it, and keeps what is in it. Resume it from the list of mailboxes."
			action={
				<Button variant="secondary" size="sm" loading={isBusy} onClick={handleSuspend}>
					Suspend
				</Button>
			}
		/>
	);
}
