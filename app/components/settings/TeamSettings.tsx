// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Input, Select } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import Section, { Row, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { useMailboxes } from "~/queries/mailboxes";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Mailbox } from "~/types";

const A_PERSON = "person";

export default function TeamSettings({ mailbox }: { mailbox: Mailbox }) {
	const { data: mailboxes = [] } = useMailboxes();
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const [agentRole, setAgentRole] = useState(mailbox.agentRole);
	const [reportsTo, setReportsTo] = useState(mailbox.reportsTo ?? A_PERSON);
	const canManage = mailbox.capabilities.includes("manage");

	const managers = mailboxes.filter((m) => m.id !== mailbox.id && m.capabilities.includes("manage"));
	const reports = mailboxes.filter((m) => m.reportsTo === mailbox.id);
	const nameOf = (id: string) =>
		id === A_PERSON ? "Nobody, it asks a person" : (mailboxes.find((m) => m.id === id)?.email ?? "Another mailbox");

	const handleSave = (e: FormEvent) => {
		e.preventDefault();
		run(
			() => api.updateTeam(mailbox.id, { agentRole, reportsTo: reportsTo === A_PERSON ? null : reportsTo }),
			"Agent team saved",
		);
	};

	return (
		<Section
			title="Agent team"
			description="The assistant passes new mail down to the assistants that report to it, and up when it needs help. At the top it asks a person. Passing mail on copies it, so people with access to the other mailbox can read it."
		>
			<form onSubmit={handleSave} className="space-y-4">
				<Input
					label="What this assistant handles"
					placeholder="Invoices, payments and refunds"
					maxLength={500}
					value={agentRole}
					disabled={!canManage}
					onChange={(e) => setAgentRole(e.target.value)}
				/>
				<Select
					label="Reports to"
					value={reportsTo}
					disabled={!canManage}
					onValueChange={(value) => value && setReportsTo(value as string)}
					renderValue={(value) => nameOf(value as string)}
				>
					{[A_PERSON, ...managers.map((m) => m.id)].map((id) => (
						<Select.Option key={id} value={id}>
							{nameOf(id)}
						</Select.Option>
					))}
				</Select>
				{canManage && (
					<div className="flex justify-end">
						<Button type="submit" variant="secondary" loading={isBusy}>
							Save team
						</Button>
					</div>
				)}
			</form>
			<h3 className="text-xs font-medium text-kumo-subtle mt-4 mb-2">Reports to this assistant</h3>
			<Rows empty="No other assistants.">
				{reports.map((m) => (
					<Row key={m.id}>
						<span className="break-all">{m.email}</span>
						<span className="min-w-0 flex-1 text-kumo-subtle">{m.agentRole || "No description yet"}</span>
					</Row>
				))}
			</Rows>
		</Section>
	);
}
