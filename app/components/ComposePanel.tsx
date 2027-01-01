// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Banner, Button, Input } from "@cloudflare/kumo";
import { FloppyDiskIcon, PaperPlaneTiltIcon, XIcon } from "@phosphor-icons/react";
import { type ComponentProps, useId } from "react";
import { useParams } from "react-router";
import { useComposeForm } from "~/hooks/useComposeForm";
import RichTextEditor from "./RichTextEditor";

function Field({
	label,
	action,
	...input
}: { label: string; action?: React.ReactNode } & ComponentProps<typeof Input>) {
	const id = useId();
	return (
		<div className="flex items-center gap-3">
			<label
				htmlFor={id}
				className="w-16 shrink-0 text-[15px] text-kumo-subtle"
			>
				{label}
			</label>
			<div className="min-w-0 flex-1">
				<Input id={id} type="text" className="w-full rounded-xl" {...input} />
			</div>
			{action}
		</div>
	);
}

export default function ComposePanel() {
	const { mailboxId, folder } = useParams<{
		mailboxId: string;
		folder: string;
	}>();

	const {
		to,
		setTo,
		cc,
		setCc,
		bcc,
		setBcc,
		showCcBcc,
		setShowCcBcc,
		subject,
		setSubject,
		body,
		setBody,
		error,
		isSavingDraft,
		isSending,
		formTitle,
		handleSaveDraft,
		handleSend,
		closeCompose,
		closePanel,
	} = useComposeForm(mailboxId, folder);

	return (
		<div className="flex h-full min-h-0 flex-col bg-kumo-base max-lg:bg-kumo-recessed">
			<div className="flex shrink-0 items-center justify-between px-7 pb-2 pt-4 max-lg:pl-5 max-lg:pr-3 max-lg:pt-[max(12px,env(safe-area-inset-top))]">
				<h1 className="text-[22px] font-semibold tracking-[-0.02em] max-lg:text-[28px] max-lg:tracking-[-0.03em]">
					{formTitle}
				</h1>
				<Button
					variant="ghost"
					shape="square"
					icon={<XIcon size={20} />}
					onClick={closeCompose}
					disabled={isSending}
					aria-label="Close compose"
					className="max-lg:size-11 max-lg:rounded-full"
				/>
			</div>

			<form
				onSubmit={(e) => handleSend(e, closePanel)}
				className="flex min-h-0 flex-1 flex-col"
			>
				<div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-7 py-3 max-lg:px-5">
					{error && <Banner variant="error" text={error} />}
					<Field
						label="To"
						placeholder="name@example.com"
						inputMode="email"
						autoCapitalize="none"
						autoFocus={!to}
						value={to}
						onChange={(e) => setTo(e.target.value)}
						required
						action={
							!showCcBcc && (
								<button
									type="button"
									onClick={() => setShowCcBcc(true)}
									className="min-h-9 shrink-0 rounded-lg border-0 bg-transparent px-1 text-[15px] font-medium text-kumo-link hover:text-kumo-brand-hover max-lg:min-h-11"
								>
									Cc, Bcc
								</button>
							)
						}
					/>
					{showCcBcc && (
						<>
							<Field
								label="Cc"
								placeholder="Separate addresses with commas"
								inputMode="email"
								autoCapitalize="none"
								value={cc}
								onChange={(e) => setCc(e.target.value)}
							/>
							<Field
								label="Bcc"
								placeholder="Separate addresses with commas"
								inputMode="email"
								autoCapitalize="none"
								value={bcc}
								onChange={(e) => setBcc(e.target.value)}
							/>
						</>
					)}
					<Field
						label="Subject"
						value={subject}
						onChange={(e) => setSubject(e.target.value)}
						required
					/>
					<div className="mt-1 min-h-[260px] flex-1">
						<RichTextEditor value={body} onChange={setBody} />
					</div>
				</div>

				<div className="flex shrink-0 items-center gap-2 px-7 pb-5 pt-3 max-lg:gap-2.5 max-lg:px-5 max-lg:pb-[max(16px,env(safe-area-inset-bottom))]">
					<Button
						type="submit"
						variant="primary"
						loading={isSending}
						disabled={isSavingDraft || isSending}
						icon={<PaperPlaneTiltIcon size={17} />}
						className="h-10 justify-center rounded-xl px-5 text-[15px] font-semibold max-lg:order-2 max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
					>
						{isSending ? "Sending..." : "Send"}
					</Button>
					<Button
						variant="secondary"
						loading={isSavingDraft}
						disabled={isSending}
						icon={<FloppyDiskIcon size={17} />}
						onClick={handleSaveDraft}
						className="h-10 justify-center rounded-xl px-4 text-[15px] font-semibold max-lg:order-1 max-lg:h-[54px] max-lg:flex-1 max-lg:rounded-2xl max-lg:text-[17px]"
					>
						{isSavingDraft ? "Saving..." : "Save draft"}
					</Button>
					<Button
						variant="ghost"
						onClick={closeCompose}
						disabled={isSending}
						className="ml-auto h-10 rounded-xl text-[15px] max-lg:hidden"
					>
						Discard
					</Button>
				</div>
			</form>
		</div>
	);
}
