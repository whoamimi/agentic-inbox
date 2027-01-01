// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Badge, Button, Input, Loader, Select } from "@cloudflare/kumo";
import { CaretLeftIcon } from "@phosphor-icons/react";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link as RouterLink } from "react-router";
import Section, { Row, Rows } from "~/components/Section";
import { useAction } from "~/hooks/useAction";
import { signOut } from "~/lib/auth";
import { useMe } from "~/queries/account";
import { queryKeys } from "~/queries/keys";
import api from "~/services/api";
import type { Me, Member, Role } from "~/types";

export function meta() {
	return [{ title: "Account — Agentic Inbox" }];
}

const ROLE_LABELS: Record<Role, string> = { owner: "Owner", admin: "Administrator", member: "Member" };

const SCOPE_LABELS: Record<string, string> = {
	"mail:read": "read",
	"mail:draft": "write drafts",
	"mail:organize": "organize",
	"mail:delete": "delete",
	"mail:send": "send",
};

function ConnectedAgents({ me }: { me: Me }) {
	const { data: agents = [] } = useQuery({ queryKey: queryKeys.agents, queryFn: () => api.listAgents() });
	const { run, isBusy } = useAction(queryKeys.agents);
	return (
		<Section title="Connected agents" description="AI assistants that were given access over MCP.">
			<Rows empty="None. Connect one from the MCP tab next to a mailbox.">
				{agents.map((a) => (
					<Row key={a.id}>
						<div className="min-w-0 flex-1">
							<div className="truncate">{a.name}</div>
							<div className="text-xs text-kumo-subtle break-words">
								Can {a.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(", ")} in {a.mailboxes || "no mailbox"}
								{a.userEmail !== me.email && ` for ${a.userEmail}`}
							</div>
						</div>
						<Button
							variant="ghost"
							size="sm"
							disabled={isBusy}
							aria-label={`Disconnect ${a.name}`}
							onClick={() => run(() => api.revokeAgent(a.id), "Agent disconnected")}
						>
							Disconnect
						</Button>
					</Row>
				))}
			</Rows>
		</Section>
	);
}

function Domains() {
	const [domain, setDomain] = useState("");
	const { data: domains = [] } = useQuery({ queryKey: queryKeys.domains, queryFn: () => api.listDomains() });
	const { run, isBusy } = useAction(queryKeys.domains, queryKeys.config);

	const handleAdd = async (e: FormEvent) => {
		e.preventDefault();
		if (await run(() => api.claimDomain(domain))) setDomain("");
	};

	return (
		<Section
			title="Your domains"
			description="Prove that a domain is yours to create mailboxes on it. Its mail must also be routed to this server, which the operator sets up."
		>
			<Rows empty="No domains added.">
				{domains.map((d) => (
					<Row key={d.domain}>
						<div className="min-w-0 flex-1">
							<div>{d.domain}</div>
							{!d.verified && (
								<div className="text-xs text-kumo-subtle mt-1">
									Add this {d.record.type} record, then verify:
									<div className="mt-1 font-mono break-all text-kumo-default">{d.record.name}</div>
									<div className="font-mono break-all text-kumo-default">{d.record.value}</div>
								</div>
							)}
						</div>
						{d.verified ? (
							<Badge variant="secondary">Verified</Badge>
						) : (
							<Button
								variant="secondary"
								size="sm"
								disabled={isBusy}
								onClick={() => run(() => api.verifyDomain(d.domain), "Domain verified")}
							>
								Verify
							</Button>
						)}
						<Button
							variant="ghost"
							size="sm"
							disabled={isBusy}
							aria-label={`Remove ${d.domain}`}
							onClick={() => run(() => api.releaseDomain(d.domain), "Domain removed")}
						>
							Remove
						</Button>
					</Row>
				))}
			</Rows>
			<form onSubmit={handleAdd} className="mt-4 flex items-end gap-2">
				<div className="flex-1">
					<Input
						label="Add a domain"
						placeholder="example.com"
						value={domain}
						onChange={(e) => setDomain(e.target.value)}
						required
					/>
				</div>
				<Button type="submit" variant="secondary" loading={isBusy}>
					Add
				</Button>
			</form>
		</Section>
	);
}

function Members({ me }: { me: Me }) {
	const { data: members = [] } = useQuery({ queryKey: queryKeys.members, queryFn: () => api.listMembers() });
	const { run, isBusy } = useAction(queryKeys.members, queryKeys.me);
	const canChange = me.role === "owner";
	const update = (m: Member, change: Partial<Pick<Member, "role" | "status">>) =>
		run(() => api.updateMember(m.id, { role: m.role, status: m.status, ...change }), "Member updated");

	return (
		<Section
			title="Members"
			description="Owners and administrators can use every mailbox. Members can use their own and those shared with them."
		>
			<Rows empty="">
				{members.map((m) => (
					<Row key={m.id}>
						<div className="min-w-0 flex-1 truncate">
							{m.email}
							{m.id === me.id && <span className="text-kumo-subtle"> (you)</span>}
						</div>
						{m.status === "disabled" && <Badge variant="secondary">Disabled</Badge>}
						{canChange ? (
							<>
								<Select
									aria-label={`Role of ${m.email}`}
									value={m.role}
									disabled={isBusy}
									onValueChange={(role) => role && update(m, { role: role as Role })}
									renderValue={(role) => ROLE_LABELS[role as Role]}
								>
									{(Object.keys(ROLE_LABELS) as Role[]).map((role) => (
										<Select.Option key={role} value={role}>
											{ROLE_LABELS[role]}
										</Select.Option>
									))}
								</Select>
								{m.id !== me.id && (
									<Button
										variant="ghost"
										size="sm"
										disabled={isBusy}
										onClick={() => update(m, { status: m.status === "active" ? "disabled" : "active" })}
									>
										{m.status === "active" ? "Disable" : "Enable"}
									</Button>
								)}
							</>
						) : (
							<span className="text-kumo-subtle">{ROLE_LABELS[m.role]}</span>
						)}
					</Row>
				))}
			</Rows>
		</Section>
	);
}

function AuditLog() {
	const [isOpen, setIsOpen] = useState(false);
	const { data: entries } = useQuery({
		queryKey: queryKeys.audit,
		queryFn: () => api.listAudit(),
		enabled: isOpen,
		refetchOnMount: "always",
	});
	return (
		<Section
			title="Activity"
			description="Changes to access and settings, and what agents did or were refused."
			action={
				<Button variant="ghost" size="sm" onClick={() => setIsOpen(!isOpen)}>
					{isOpen ? "Hide" : "Show"}
				</Button>
			}
		>
			{isOpen &&
				(entries ? (
					<Rows empty="Nothing yet.">
						{entries.map((e) => (
							<Row key={e.id}>
								<div className="min-w-0 flex-1 break-words">
									{e.action}
									{e.detail && <span className="text-kumo-subtle"> · {e.detail}</span>}
									<div className="text-xs text-kumo-subtle break-all">
										{new Date(e.createdAt).toLocaleString()} · {e.principal}
										{e.target && ` · ${e.target}`}
									</div>
								</div>
								{e.outcome !== "ok" && <Badge variant="secondary">{e.outcome}</Badge>}
							</Row>
						))}
					</Rows>
				) : (
					<Loader size="sm" />
				))}
		</Section>
	);
}

export default function AccountRoute() {
	const { data: me } = useMe();
	return (
		<div className="min-h-screen bg-kumo-recessed">
			<div className="mx-auto max-w-2xl px-4 py-8 md:px-6 md:py-16">
				<RouterLink to="/" className="inline-flex items-center gap-1.5 text-sm text-kumo-subtle no-underline mb-3">
					<CaretLeftIcon size={14} />
					Mailboxes
				</RouterLink>
				<h1 className="text-2xl font-bold text-kumo-default mb-8">Account</h1>
				{me ? (
					<div className="space-y-6">
						<Section
							title={me.email}
							description={ROLE_LABELS[me.role]}
							action={
								me.via !== "dev" && (
									<Button variant="secondary" size="sm" onClick={() => signOut(me)}>
										Sign out
									</Button>
								)
							}
						/>
						<ConnectedAgents me={me} />
						{me.isAdmin && (
							<>
								<Domains />
								<Members me={me} />
								<AuditLog />
							</>
						)}
					</div>
				) : (
					<div className="flex justify-center py-20">
						<Loader size="lg" />
					</div>
				)}
			</div>
		</div>
	);
}
