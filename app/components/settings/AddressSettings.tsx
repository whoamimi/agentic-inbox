// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import Section, { Row, RowButton, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox } from "~/types";

export default function AddressSettings({ mailbox }: { mailbox: Mailbox }) {
	const [address, setAddress] = useState("");
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const canManage = mailbox.capabilities.includes("manage");
	const aliases = mailbox.aliases ?? [];

	const handleAdd = async (e: FormEvent) => {
		e.preventDefault();
		if (await run(() => api.addAlias(mailbox.id, address), "Address added")) setAddress("");
	};

	return (
		<Section
			title="Addresses"
			meta={aliases.length}
			description="Mail to any of these reaches this agent. It writes from the primary one. Changing addresses does not touch its mail."
		>
			<Rows empty="No addresses.">
				{aliases.map((alias) => (
					<Row
						key={alias.address}
						title={<span className="font-mono text-[15px] font-normal">{alias.address}</span>}
						detail={alias.isPrimary ? "Primary" : undefined}
					>
						{canManage && !alias.isPrimary && (
							<>
								<RowButton
									disabled={isBusy}
									onClick={() => run(() => api.setPrimaryAlias(mailbox.id, alias.address), "Primary address changed")}
								>
									Make primary
								</RowButton>
								<RowButton
									disabled={isBusy}
									aria-label={`Remove ${alias.address}`}
									onClick={() => {
										if (window.confirm(`Stop receiving mail for ${alias.address}?`)) {
											run(() => api.removeAlias(mailbox.id, alias.address), "Address removed");
										}
									}}
								>
									Remove
								</RowButton>
							</>
						)}
					</Row>
				))}
			</Rows>
			{canManage && (
				<form onSubmit={handleAdd} className="flex items-end gap-2 max-lg:mt-auto">
					<div className="min-w-0 flex-1">
						<Input
							label="Add an address"
							className="w-full"
							type="email"
							autoCapitalize="none"
							placeholder="sales@example.com"
							value={address}
							onChange={(e) => setAddress(e.target.value)}
							required
						/>
					</div>
					<RowButton type="submit" loading={isBusy}>
						Add
					</RowButton>
				</form>
			)}
		</Section>
	);
}
