// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { type FormEvent, useState } from "react";
import Section, { Row, RowButton, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { queryKeys } from "~/queries/keys";
import { useMailboxes } from "~/queries/mailboxes";
import api from "~/services/api";
import type { Mailbox } from "~/types";

/** What the agent handles, and which agent it turns to for help. */
export default function TeamSettings({ mailbox }: { mailbox: Mailbox }) {
	const { data: mailboxes = [] } = useMailboxes();
	const { run, isBusy } = useAction(queryKeys.mailboxes.all);
	const [agentRole, setAgentRole] = useState(mailbox.agentRole);
	const [reportsTo, setReportsTo] = useState(mailbox.reportsTo ?? "");
	const canManage = mailbox.capabilities.includes("manage");

	const managers = mailboxes.filter((m) => m.id !== mailbox.id && m.capabilities.includes("manage"));
	// Someone else may have chosen a mailbox that this person cannot manage.
	const isHidden = reportsTo !== "" && !managers.some((m) => m.id === reportsTo);
	const reports = mailboxes.filter((m) => m.reportsTo === mailbox.id);

	const handleSave = (e: FormEvent) => {
		e.preventDefault();
		run(() => api.updateTeam(mailbox.id, { agentRole, reportsTo: reportsTo || null }), "Team saved");
	};

	return (
		<Section
			title="Team"
			meta={reports.length > 0 ? reports.length : undefined}
			description="This agent passes new mail to the agents that report to it, and asks the one it reports to for help. Passing mail on copies it, so people who can read the other agent's mail can read it too."
		>
			{reports.length > 0 && (
				<Rows empty="">
					{reports.map((m) => (
						<Row
							key={m.id}
							title={m.email}
							detail={`Reports to this agent. ${m.agentRole ? `Handles: ${m.agentRole}` : "Say what it handles in its own settings, so that mail finds it."}`}
						/>
					))}
				</Rows>
			)}
			<form onSubmit={handleSave} className="flex flex-col gap-4 max-lg:mt-auto">
				<Input
					label="What this agent handles"
					className="w-full"
					placeholder="Invoices, payments and refunds"
					maxLength={500}
					value={agentRole}
					disabled={!canManage}
					onChange={(e) => setAgentRole(e.target.value)}
				/>
				<label className="flex flex-col gap-1.5 text-base font-medium">
					Reports to
					<select
						value={reportsTo}
						disabled={!canManage}
						onChange={(e) => setReportsTo(e.target.value)}
						className="h-11 w-full rounded-xl border border-solid border-kumo-line bg-kumo-control px-3 text-base font-normal text-kumo-default [color-scheme:dark]"
					>
						<option value="">A person</option>
						{managers.map((m) => (
							<option key={m.id} value={m.id}>
								{m.email}
							</option>
						))}
						{isHidden && (
							<option value={reportsTo}>
								{mailboxes.find((m) => m.id === reportsTo)?.email ?? "An agent you have no access to"}
							</option>
						)}
					</select>
				</label>
				{canManage && (
					<RowButton type="submit" loading={isBusy} className="lg:self-start">
						Save team
					</RowButton>
				)}
			</form>
		</Section>
	);
}
