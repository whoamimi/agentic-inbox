// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Input, Loader, useKumoToastManager } from "@cloudflare/kumo";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import { useParams } from "react-router";
import AgentFace from "~/components/AgentFace";
import { Sheet, Sheets } from "~/components/Sheets";
import AddressSettings from "~/components/settings/AddressSettings";
import AgentActivity from "~/components/settings/AgentActivity";
import DeliveryReceipts from "~/components/settings/DeliveryReceipts";
import SuspendSettings from "~/components/settings/SuspendSettings";
import TeamSettings from "~/components/settings/TeamSettings";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { useMailbox, useUpdateMailbox } from "~/queries/mailboxes";

// Placeholder shown in the textarea when no custom prompt is set.
// The authoritative default prompt lives in workers/agent/index.ts (DEFAULT_SYSTEM_PROMPT).
const PROMPT_PLACEHOLDER = `You are an email assistant that helps manage this inbox. You read emails, draft replies, and help organize conversations.\n\nWrite like a real person. Short, direct, flowing prose. Plain text only.\n\n(Leave empty to use the full built-in default prompt)`;

export default function SettingsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const toastManager = useKumoToastManager();
	const isDesktop = useIsDesktop();
	const { data: mailbox } = useMailbox(mailboxId);
	const updateMailboxMutation = useUpdateMailbox();

	const [displayName, setDisplayName] = useState("");
	const [agentPrompt, setAgentPrompt] = useState("");
	const [isSaving, setIsSaving] = useState(false);

	// Only when the saved values change: the sections below also refresh the
	// mailbox, and that must not undo what is being typed here.
	const savedName = mailbox?.settings?.fromName || mailbox?.name || "";
	const savedPrompt = mailbox?.settings?.agentSystemPrompt || "";
	useEffect(() => {
		setDisplayName(savedName);
		setAgentPrompt(savedPrompt);
	}, [mailbox?.id, savedName, savedPrompt]);

	const handleSave = async () => {
		if (!mailbox || !mailboxId) return;
		setIsSaving(true);
		const settings = {
			...mailbox.settings,
			fromName: displayName,
			agentSystemPrompt: agentPrompt.trim() || undefined,
		};
		try {
			await updateMailboxMutation.mutateAsync({ mailboxId, settings });
			toastManager.add({ title: "Settings saved" });
		} catch {
			toastManager.add({
				title: "Could not save the settings",
				variant: "error",
			});
		} finally {
			setIsSaving(false);
		}
	};

	if (!mailbox) {
		return (
			<div className="flex flex-1 items-center justify-center py-20">
				<Loader size="lg" />
			</div>
		);
	}

	const isCustomPrompt = agentPrompt.trim().length > 0;
	const canManage = mailbox.capabilities.includes("manage");

	const sections = (
		<>
			<TeamSettings key={mailbox.id} mailbox={mailbox} />
			<AgentActivity mailboxId={mailbox.id} />
			<AddressSettings mailbox={mailbox} />
			<DeliveryReceipts mailboxId={mailbox.id} />
			{canManage && <SuspendSettings mailbox={mailbox} />}
		</>
	);

	const portrait = (
		<div className="flex min-h-[120px] flex-1 items-center justify-center rounded-3xl bg-kumo-fill lg:aspect-square lg:flex-none lg:rounded-2xl">
			<AgentFace
				seed={mailbox.id}
				className="size-[min(52vw,24vh,280px)] lg:size-44"
			/>
		</div>
	);

	const identity = (
		<div className="flex flex-col gap-5">
			<Input
				label="Name"
				className="w-full rounded-xl"
				value={displayName}
				disabled={!canManage}
				onChange={(e) => setDisplayName(e.target.value)}
			/>
			<div>
				<p className="text-base font-medium">Address</p>
				<p className="mt-1.5 font-mono text-[15px] text-kumo-subtle [overflow-wrap:anywhere]">
					{mailbox.email}
				</p>
			</div>
		</div>
	);

	const instructions = (
		<>
			<p
				id="instructions-help"
				className="text-base leading-normal text-kumo-subtle"
			>
				How this agent should write and behave. Leave it empty to use the
				built-in instructions. What it may do is set under Rules.
			</p>
			<textarea
				aria-label="Instructions"
				aria-describedby="instructions-help"
				value={agentPrompt}
				disabled={!canManage}
				onChange={(e) => setAgentPrompt(e.target.value)}
				placeholder={PROMPT_PLACEHOLDER}
				className="min-h-[260px] w-full flex-1 resize-none rounded-2xl border border-solid border-kumo-line bg-kumo-control p-4 font-mono text-[15px] leading-relaxed text-kumo-default placeholder:text-kumo-inactive"
			/>
		</>
	);

	const resetButton = canManage && isCustomPrompt && (
		<Button
			variant="secondary"
			icon={<ArrowCounterClockwiseIcon size={17} />}
			onClick={() => setAgentPrompt("")}
			className="h-11 justify-center rounded-xl bg-transparent px-5 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
		>
			Use built-in
		</Button>
	);

	const saveButton = canManage && (
		<Button
			variant="primary"
			onClick={handleSave}
			loading={isSaving}
			className="h-11 justify-center rounded-xl px-6 text-[15px] font-semibold max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
		>
			Save changes
		</Button>
	);

	if (!isDesktop) {
		return (
			<Sheets>
				<Sheet>
					<div className="flex flex-1 flex-col gap-5 px-5 pb-5 pt-[max(18px,env(safe-area-inset-top))]">
						<h1 className="text-[34px] font-semibold leading-tight tracking-[-0.035em]">
							Settings
						</h1>
						{portrait}
						{identity}
						<div className="flex">{saveButton}</div>
					</div>
				</Sheet>
				<Sheet
					title="Instructions"
					meta={isCustomPrompt ? "Your own" : "Built in"}
				>
					<div className="flex flex-1 flex-col gap-4 px-5 pb-5">
						{instructions}
						<div className="flex gap-2.5">
							{resetButton}
							{saveButton}
						</div>
					</div>
				</Sheet>
				{sections}
			</Sheets>
		);
	}

	return (
		<div className="h-full overflow-y-auto rounded-2xl bg-kumo-base">
			<div className="mx-auto max-w-[1000px] px-10 pb-6 pt-10">
				<h1 className="text-[40px] font-medium leading-none tracking-[-0.04em]">
					Settings
				</h1>
				<div className="mb-10 mt-10 grid grid-cols-[minmax(200px,1fr)_minmax(0,2fr)] gap-12">
					<section aria-label="Identity" className="flex flex-col gap-6">
						{portrait}
						{identity}
					</section>
					<section className="flex flex-col gap-4">
						<div className="flex items-baseline justify-between gap-4">
							<h2 className="text-[22px] font-semibold tracking-[-0.02em]">
								Instructions
							</h2>
							<span className="text-base text-kumo-subtle">
								{isCustomPrompt ? "Your own" : "Built in"}
							</span>
						</div>
						{instructions}
						<div className="flex justify-end gap-2">
							{resetButton}
							{saveButton}
						</div>
					</section>
				</div>
				{sections}
			</div>
		</div>
	);
}
