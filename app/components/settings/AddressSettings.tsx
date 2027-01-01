// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge, Button, Input } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import Section, { Row, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox } from "~/types";

export default function AddressSettings({ mailbox }: { mailbox: Mailbox }) {
	const [address, setAddress] = useState("");
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const canManage = mailbox.capabilities.includes("manage");

	const handleAdd = async (e: FormEvent) => {
		e.preventDefault();
		if (await run(() => api.addAlias(mailbox.id, address), "Address added")) setAddress("");
	};

	return (
		<Section
			title="Addresses"
			description="Mail to any of these arrives here. New messages are sent from the primary one. The mailbox keeps its contents when its addresses change."
		>
			<Rows empty="">
				{(mailbox.aliases ?? []).map((alias) => (
					<Row key={alias.address}>
						<span className="min-w-0 flex-1 break-all">{alias.address}</span>
						{alias.isPrimary && <Badge variant="secondary">Primary</Badge>}
						{canManage && !alias.isPrimary && (
							<>
								<Button
									variant="ghost"
									size="sm"
									disabled={isBusy}
									onClick={() => run(() => api.setPrimaryAlias(mailbox.id, alias.address), "Primary address changed")}
								>
									Make primary
								</Button>
								<Button
									variant="ghost"
									size="sm"
									disabled={isBusy}
									aria-label={`Remove ${alias.address}`}
									onClick={() => {
										if (window.confirm(`Stop receiving mail for ${alias.address}?`)) {
											run(() => api.removeAlias(mailbox.id, alias.address), "Address removed");
										}
									}}
								>
									Remove
								</Button>
							</>
						)}
					</Row>
				))}
			</Rows>
			{canManage && (
				<form onSubmit={handleAdd} className="mt-4 flex items-end gap-2">
					<div className="flex-1">
						<Input
							label="Add an address"
							type="email"
							placeholder="sales@example.com"
							value={address}
							onChange={(e) => setAddress(e.target.value)}
							required
						/>
					</div>
					<Button type="submit" variant="secondary" loading={isBusy}>
						Add
					</Button>
				</form>
			)}
		</Section>
	);
}
