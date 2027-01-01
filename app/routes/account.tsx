// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input, Loader } from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useState } from "react";
import { Link } from "react-router";
import MobileTabs from "~/components/MobileTabs";
import Section, { Row, RowButton, Rows, SectionPage } from "~/components/Section";
import StatusMark from "~/components/StatusMark";
import { useAction } from "~/hooks/useAction";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { useUIStore } from "~/hooks/useUIStore";
import { signOut } from "~/lib/auth";
import { formatDateTime } from "~/lib/utils";
import { useMe } from "~/queries/account";
import { queryKeys } from "~/queries/keys";
import { useMailboxes } from "~/queries/mailboxes";
import api from "~/services/api";
import type { Me, Member, Role } from "~/types";

export function meta() {
	return [{ title: "Account · Mimeus" }];
}

const ROLE_LABELS: Record<Role, string> = { owner: "Owner", admin: "Administrator", member: "Member" };

const SCOPE_LABELS: Record<string, string> = {
	"mail:read": "read",
	"mail:draft": "write drafts",
	"mail:organize": "organize",
	"mail:delete": "delete",
	"mail:send": "send",
};

const MONO = "font-mono text-[15px] [overflow-wrap:anywhere]";

function ConnectedApps({ me }: { me: Me }) {
	const { data: apps = [] } = useQuery({ queryKey: queryKeys.agents, queryFn: () => api.listAgents() });
	const { run, isBusy } = useAction(queryKeys.agents);
	return (
		<Section
			title="Connected apps"
			meta={apps.length}
			description="AI apps that can use your agents' inboxes over MCP. To connect one, give it this address and choose what it may do."
		>
			<p className={`rounded-2xl bg-kumo-control p-4 ${MONO}`}>{`${window.location.origin}/mcp`}</p>
			<Rows empty="None connected yet.">
				{apps.map((a) => (
					<Row
						key={a.id}
						title={a.name}
						detail={
							<>
								Can {a.scopes.map((s) => SCOPE_LABELS[s] ?? s).join(", ")} in {a.mailboxes || "no inbox"}
								{a.userEmail !== me.email && ` for ${a.userEmail}`}
							</>
						}
					>
						<RowButton
							disabled={isBusy}
							aria-label={`Disconnect ${a.name}`}
							onClick={() => run(() => api.revokeAgent(a.id), "App disconnected")}
						>
							Disconnect
						</RowButton>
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
			title="Domains"
			meta={domains.length}
			description="Prove that a domain is yours to create agents on it. Its mail must also be routed to this server, which the operator sets up."
		>
			<Rows empty="No domains added.">
				{domains.map((d) => (
					<Row
						key={d.domain}
						title={
							<span className="flex items-center gap-2.5">
								<StatusMark status={d.verified ? "allowed" : "needs-you"} className="size-4" />
								{d.domain}
							</span>
						}
						detail={
							d.verified ? (
								"Verified"
							) : (
								<>
									Add this {d.record.type} record, then verify:
									<span className={`mt-1 block text-kumo-default ${MONO}`}>{d.record.name}</span>
									<span className={`block text-kumo-default ${MONO}`}>{d.record.value}</span>
								</>
							)
						}
					>
						{!d.verified && (
							<RowButton disabled={isBusy} onClick={() => run(() => api.verifyDomain(d.domain), "Domain verified")}>
								Verify
							</RowButton>
						)}
						<RowButton
							disabled={isBusy}
							aria-label={`Remove ${d.domain}`}
							onClick={() => run(() => api.releaseDomain(d.domain), "Domain removed")}
						>
							Remove
						</RowButton>
					</Row>
				))}
			</Rows>
			<form onSubmit={handleAdd} className="flex items-end gap-2 max-lg:mt-auto">
				<div className="min-w-0 flex-1">
					<Input
						label="Add a domain"
						className="w-full"
						placeholder="example.com"
						autoCapitalize="none"
						value={domain}
						onChange={(e) => setDomain(e.target.value)}
						required
					/>
				</div>
				<RowButton type="submit" loading={isBusy}>
					Add
				</RowButton>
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
			meta={members.length}
			description="Owners and administrators can use every agent. Members can use their own and those shared with them."
		>
			<Rows empty="">
				{members.map((m) => (
					<Row
						key={m.id}
						title={m.id === me.id ? `${m.email} (you)` : m.email}
						detail={[canChange ? "" : ROLE_LABELS[m.role], m.status === "disabled" ? "Disabled" : ""]
							.filter(Boolean)
							.join(", ")}
					>
						{canChange && (
							<>
								<select
									aria-label={`Role of ${m.email}`}
									value={m.role}
									disabled={isBusy}
									onChange={(e) => update(m, { role: e.target.value as Role })}
									className="h-11 rounded-xl border border-solid border-kumo-line bg-kumo-control px-3 text-base text-kumo-default [color-scheme:dark] lg:h-10 lg:text-[15px]"
								>
									{(Object.keys(ROLE_LABELS) as Role[]).map((role) => (
										<option key={role} value={role}>
											{ROLE_LABELS[role]}
										</option>
									))}
								</select>
								{m.id !== me.id && (
									<RowButton
										disabled={isBusy}
										onClick={() => update(m, { status: m.status === "active" ? "disabled" : "active" })}
									>
										{m.status === "active" ? "Disable" : "Enable"}
									</RowButton>
								)}
							</>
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
		>
			<RowButton className="self-start" aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
				{isOpen ? "Hide activity" : "Show activity"}
			</RowButton>
			{isOpen &&
				(entries ? (
					<Rows empty="Nothing yet.">
						{entries.map((e) => (
							<Row
								key={e.id}
								title={e.action}
								detail={
									<>
										{e.detail && <span className="block text-kumo-strong">{e.detail}</span>}
										{formatDateTime(e.createdAt)}, {e.principal}
										{e.target && `, ${e.target}`}
									</>
								}
							>
								{e.outcome !== "ok" && <span className="text-[15px] text-kumo-strong">{e.outcome}</span>}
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
	const isDesktop = useIsDesktop();
	const { data: me } = useMe();
	const { data: mailboxes = [] } = useMailboxes();
	const { currentMailboxId } = useUIStore();
	const active = mailboxes.filter((m) => m.status === "active");
	const tabMailbox =
		active.find((m) => m.id === currentMailboxId) ?? active[0];

	if (isDesktop === null || !me) {
		return (
			<div className="flex h-dvh items-center justify-center bg-kumo-recessed">
				<Loader size="lg" />
			</div>
		);
	}

	return (
		<div className="flex h-dvh flex-col overflow-hidden bg-kumo-recessed lg:p-2">
			{isDesktop && (
				<header className="px-3 py-2">
					<Link
						to="/"
						aria-label="Mimeus, all agents"
						className="inline-flex items-center gap-2.5 text-[19px] font-semibold tracking-[-0.01em] text-kumo-default no-underline"
					>
						<img src="/mimeus.svg" alt="" className="h-10 w-11" />
						Mimeus
					</Link>
				</header>
			)}
			<main className="flex min-h-0 flex-1 flex-col">
				<SectionPage
					title="Account"
					sections={
						<>
							<ConnectedApps me={me} />
							{me.isAdmin && (
								<>
									<Domains />
									<Members me={me} />
									<AuditLog />
								</>
							)}
						</>
					}
				>
					<div className="flex flex-1 flex-col gap-5 lg:mt-8 lg:flex-row lg:items-center">
						<div className="flex min-h-[140px] flex-1 items-center justify-center lg:hidden">
							<img src="/mimeus.svg" alt="" className="w-[min(64vw,34vh)]" />
						</div>
						<div className="min-w-0 flex-1">
							<p className="text-[19px] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
								{me.email}
							</p>
							<p className="mt-0.5 text-base text-kumo-subtle">{ROLE_LABELS[me.role]}</p>
						</div>
						{me.via !== "dev" && (
							<RowButton
								onClick={() => signOut(me)}
								className="max-lg:h-[54px] max-lg:w-full max-lg:rounded-2xl max-lg:text-[17px]"
							>
								Sign out
							</RowButton>
						)}
					</div>
				</SectionPage>
			</main>
			{!isDesktop && <MobileTabs mailboxId={tabMailbox?.id} />}
		</div>
	);
}
