// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Checkbox, Input } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import Section, { Row, RowButton, Rows } from "~/components/Section";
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
	manage: "Manage agent",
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
			title="People"
			meta={grants.length > 0 ? grants.length : "Only you"}
			description="Who else can use this agent, besides its owner and your organization's administrators. You can add people from your organization who have signed in before."
		>
			{grants.length > 0 && (
				<Rows empty="">
					{grants.map((g) => (
						<Row
							key={g.userId}
							title={g.email}
							detail={g.capabilities.map((c) => CAPABILITY_LABELS[c]).join(", ")}
						>
							<RowButton
								disabled={isBusy}
								aria-label={`Remove access for ${g.email}`}
								onClick={() => run(() => api.removeGrant(mailbox.id, g.userId), "Access removed")}
							>
								Remove
							</RowButton>
						</Row>
					))}
				</Rows>
			)}
			<form onSubmit={handleShare} className="flex flex-col gap-4 max-lg:mt-auto">
				<Input
					label="Share with"
					className="w-full"
					type="email"
					autoCapitalize="none"
					placeholder="colleague@example.com"
					value={email}
					onChange={(e) => setEmail(e.target.value)}
					required
				/>
				<div className="grid grid-cols-2 gap-x-5 gap-y-1 [&>*]:min-h-10 [&>*]:items-center">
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
				<RowButton type="submit" loading={isBusy} className="lg:self-start">
					Share
				</RowButton>
			</form>
		</Section>
	);
}
