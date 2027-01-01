// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import {
	Button,
	Dialog,
	Input,
	Loader,
	Select,
	Text,
	useKumoToastManager,
} from "@cloudflare/kumo";
import { useQuery } from "@tanstack/react-query";
import { type FormEvent, useEffect, useRef, useState } from "react";
import AgentGrid from "~/components/agents/AgentGrid";
import AgentSheets from "~/components/agents/AgentSheets";
import DeleteAgentDialog from "~/components/agents/DeleteAgentDialog";
import NoAgents from "~/components/agents/NoAgents";
import MobileTabs from "~/components/MobileTabs";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { useUIStore } from "~/hooks/useUIStore";
import api from "~/services/api";
import { useMe } from "~/queries/account";
import { useCreateMailbox, useMailboxes } from "~/queries/mailboxes";
import { queryKeys } from "~/queries/keys";
import type { Mailbox } from "~/types";

// How long an agent can live, in seconds.
const LIFETIMES = [
	{ value: "", label: "Until I delete it" },
	{ value: "3600", label: "1 hour" },
	{ value: "86400", label: "1 day" },
	{ value: "604800", label: "7 days" },
	{ value: "2592000", label: "30 days" },
];

export function meta() {
	return [{ title: "Agents · Mimeus" }];
}

export default function HomeRoute() {
	const toastManager = useKumoToastManager();
	const isDesktop = useIsDesktop();
	const { currentMailboxId, setCurrentMailbox } = useUIStore();
	const { data: mailboxes = [], refetch: refetchMailboxes, isFetched: mailboxesFetched } = useMailboxes();
	const createMailbox = useCreateMailbox();
	const { data: me } = useMe();

	const { data: configData } = useQuery({
		queryKey: queryKeys.config,
		queryFn: () => api.getConfig(),
		staleTime: Infinity, // config rarely changes
	});

	const domains = configData?.domains ?? [];
	const emailAddresses = configData?.emailAddresses ?? [];

	const [isCreateOpen, setIsCreateOpen] = useState(false);
	const [newPrefix, setNewPrefix] = useState("");
	const [selectedDomain, setSelectedDomain] = useState("");
	const [newName, setNewName] = useState("");
	const [lifetime, setLifetime] = useState("");
	const [isCreating, setIsCreating] = useState(false);
	const [createError, setCreateError] = useState<string | null>(null);
	const [agentToDelete, setAgentToDelete] = useState<Mailbox | null>(null);

	// Set default domain when config loads
	useEffect(() => {
		if (domains.length > 0 && !selectedDomain) {
			setSelectedDomain(domains[0]);
		}
	}, [domains, selectedDomain]);

	// Auto-create mailboxes from config (run once when both data sources are ready)
	const autoCreateDone = useRef(false);
	useEffect(() => {
		if (autoCreateDone.current) return;
		if (emailAddresses.length === 0 || !mailboxesFetched || !me) return;
		// Configured addresses belong to the organization, so only its
		// administrators can create them.
		if (!me.isAdmin) return;
		const existingEmails = new Set(
			mailboxes.map((m) => m.email.toLowerCase()),
		);
		const toCreate = emailAddresses.filter(
			(addr) => !existingEmails.has(addr.toLowerCase()),
		);
		if (toCreate.length === 0) {
			autoCreateDone.current = true;
			return;
		}
		autoCreateDone.current = true;
		let cancelled = false;
		Promise.all(
			toCreate.map((addr) => {
				const localPart = addr.split("@")[0] || addr;
				return api.createMailbox(addr, localPart).catch(() => {});
			}),
		).then(() => { if (!cancelled) refetchMailboxes(); });
		return () => { cancelled = true; };
	}, [emailAddresses, mailboxes, mailboxesFetched, me, refetchMailboxes]);

	const handleCreate = async (e: FormEvent) => {
		e.preventDefault();
		setCreateError(null);
		if (!newPrefix || !selectedDomain) {
			setCreateError("Please fill in all fields");
			return;
		}
		const email = `${newPrefix}@${selectedDomain}`;
		const name = newName || newPrefix;
		setIsCreating(true);
		try {
			await createMailbox.mutateAsync({
				email,
				name,
				ttlSeconds: lifetime ? Number(lifetime) : undefined,
			});
			toastManager.add({ title: "Agent created" });
			setIsCreateOpen(false);
			setNewPrefix("");
			setNewName("");
			setLifetime("");
		} catch (err: unknown) {
			const message = (err instanceof Error ? err.message : null) || "Could not create the agent";
			setCreateError(message);
		} finally {
			setIsCreating(false);
		}
	};

	const isLoading = !configData || !mailboxesFetched;
	const selected =
		mailboxes.find((m) => m.id === currentMailboxId) ?? mailboxes[0];
	const onCreate =
		domains.length > 0 ? () => setIsCreateOpen(true) : undefined;

	return (
		<div className="flex h-dvh flex-col bg-kumo-recessed">
			{isDesktop === null || isLoading ? (
				<div className="flex flex-1 items-center justify-center">
					<Loader size="lg" />
				</div>
			) : mailboxes.length === 0 ? (
				<NoAgents
					onCreate={onCreate}
					canAddDomain={me?.isAdmin ?? false}
				/>
			) : isDesktop ? (
				<AgentGrid
					agents={mailboxes}
					domains={domains}
					onCreate={onCreate}
					onDelete={setAgentToDelete}
				/>
			) : (
				<AgentSheets
					agents={mailboxes}
					selected={selected}
					onSelect={setCurrentMailbox}
					onCreate={onCreate}
					onDelete={setAgentToDelete}
				/>
			)}
			{isDesktop === false && (
				<MobileTabs
					mailboxId={selected?.status === "active" ? selected.id : undefined}
				/>
			)}

			{/* Create Dialog */}
			<Dialog.Root open={isCreateOpen} onOpenChange={setIsCreateOpen}>
				<Dialog size="sm" className="p-6">
					<Dialog.Title className="text-base font-semibold mb-5">
						New agent
					</Dialog.Title>
					<form onSubmit={handleCreate} className="space-y-4">
						{createError && (
							<Text variant="error" size="sm">
								{createError}
							</Text>
						)}
						<div>
							<span className="text-sm font-medium text-kumo-default mb-1.5 block">
								Email address
							</span>
							<div className="flex items-center gap-2">
								<div className="min-w-0 flex-1">
									<Input
										className="w-full"
										aria-label="Address prefix"
										placeholder="invoices"
										autoCapitalize="none"
										value={newPrefix}
										onChange={(e) => setNewPrefix(e.target.value)}
										required
									/>
								</div>
								<span className="text-base text-kumo-subtle">@</span>
								{domains.length > 1 ? (
									<div className="min-w-0 flex-1">
							<Select
								aria-label="Domain"
								value={selectedDomain}
								onValueChange={(value) => {
									if (value) setSelectedDomain(value);
								}}
							>
											{domains.map((d) => (
												<Select.Option key={d} value={d}>
													{d}
												</Select.Option>
											))}
										</Select>
									</div>
								) : (
									<span className="min-w-0 break-all text-base text-kumo-subtle">
										{selectedDomain || "no domain"}
									</span>
								)}
							</div>
						</div>
						<Input
							label="Name (optional)"
							placeholder="Invoice assistant"
							size="sm"
							value={newName}
							onChange={(e) => setNewName(e.target.value)}
						/>
						<Select
							label="Keep this agent"
							value={lifetime}
							onValueChange={(value) => setLifetime(value ?? "")}
							renderValue={(value) =>
								LIFETIMES.find((l) => l.value === value)?.label
							}
						>
							{LIFETIMES.map((l) => (
								<Select.Option key={l.value} value={l.value}>
									{l.label}
								</Select.Option>
							))}
						</Select>
						{lifetime && (
							<p className="text-sm text-kumo-subtle">
								The agent and everything in its inbox are deleted when this
								time is up.
							</p>
						)}
						<div className="flex justify-end gap-2 pt-2">
							<Dialog.Close
								render={(props) => (
									<Button {...props} variant="secondary" size="sm">
										Cancel
									</Button>
								)}
							/>
							<Button
								type="submit"
								variant="primary"
								loading={isCreating}
								disabled={!selectedDomain}
							>
								Create
							</Button>
						</div>
					</form>
				</Dialog>
			</Dialog.Root>

			<DeleteAgentDialog
				agent={agentToDelete}
				onClose={() => setAgentToDelete(null)}
			/>
		</div>
	);
}
