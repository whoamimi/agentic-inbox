// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Checkbox, Input } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import Section, { Row, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Capability, Mailbox } from "~/types";

const CAPABILITY_LABELS: Record<Capability, string> = {
	read: "Read",
	draft: "Write drafts",
	organize: "Organize",
	delete: "Delete",
	send: "Send",
	manage: "Manage mailbox",
};
const OPTIONAL = ["draft", "organize", "delete", "send", "manage"] as const;

export default function SharingSettings({ mailbox }: { mailbox: Mailbox }) {
	const [email, setEmail] = useState("");
	const [chosen, setChosen] = useState<Capability[]>(["draft", "organize"]);
	const { data: grants = [] } = useQuery({
		queryKey: queryKeys.mailboxes.grants(mailbox.id),
		queryFn: () => api.listGrants(mailbox.id),
	});
	const { run, isBusy } = useAction(queryKeys.mailboxes.grants(mailbox.id));

	const handleShare = async (e: FormEvent) => {
		e.preventDefault();
		const capabilities = chosen.filter((c) => mailbox.capabilities.includes(c));
		if (await run(() => api.setGrant(mailbox.id, email, capabilities), "Access saved")) setEmail("");
	};

	return (
		<Section
			title="People with access"
			description="Besides the mailbox's owner and your organization's administrators. Only people in your organization who have signed in before can be added."
		>
			<Rows empty="Not shared with anyone.">
				{grants.map((g) => (
					<Row key={g.userId}>
						<div className="min-w-0 flex-1">
							<div className="truncate">{g.email}</div>
							<div className="text-xs text-kumo-subtle">
								{g.capabilities.map((c) => CAPABILITY_LABELS[c]).join(", ")}
							</div>
						</div>
						<Button
							variant="ghost"
							size="sm"
							disabled={isBusy}
							aria-label={`Remove access for ${g.email}`}
							onClick={() => run(() => api.removeGrant(mailbox.id, g.userId), "Access removed")}
						>
							Remove
						</Button>
					</Row>
				))}
			</Rows>
			<form onSubmit={handleShare} className="mt-4 space-y-3 border-t border-kumo-line pt-4">
				<Input
					label="Share with"
					type="email"
					placeholder="colleague@example.com"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					required
				/>
				<div className="flex flex-wrap gap-x-5 gap-y-2">
					<Checkbox label={CAPABILITY_LABELS.read} checked disabled />
					{OPTIONAL.map((c) => (
						<Checkbox
							key={c}
							label={CAPABILITY_LABELS[c]}
							checked={chosen.includes(c) && mailbox.capabilities.includes(c)}
							disabled={!mailbox.capabilities.includes(c)}
							onCheckedChange={(checked) =>
								setChosen((current) => (checked ? [...current, c] : current.filter((x) => x !== c)))
							}
						/>
					))}
				</div>
				<div className="flex justify-end">
					<Button type="submit" variant="secondary" loading={isBusy}>
						Share
					</Button>
				</div>
			</form>
		</Section>
	);
}
