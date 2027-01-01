// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { ReactNode } from "react";
import { Link } from "react-router";
import AgentFace from "~/components/AgentFace";
import { Sheet, Sheets } from "~/components/Sheets";
import StatusMark from "~/components/StatusMark";

const TAGLINE =
	"Give AI agents an identity of their own, without giving up control of yours.";

export function meta() {
	return [
		{ title: "Mimeus · A passport for every AI agent" },
		{ name: "description", content: TAGLINE },
	];
}

const STEPS: {
	name: string;
	title: string;
	text: string;
	art: ReactNode;
}[] = [
	{
		name: "Passport",
		title: "An identity of its own",
		text: "Every agent has its own name, email address and inbox, separate from yours.",
		art: (
			<span className="flex aspect-square w-[min(62vw,32vh,320px)] items-center justify-center rounded-[36px] bg-kumo-fill">
				<AgentFace seed="passport" className="size-[84%]" />
			</span>
		),
	},
	{
		name: "Inbox",
		title: "Mail, already handled",
		text: "New mail is routed to the right agent, which reads it and drafts the reply.",
		art: (
			<StatusMark status="allowed" className="size-[min(56vw,30vh,300px)]" />
		),
	},
	{
		name: "Clearance",
		title: "You have the last word",
		text: "The built-in agent can only draft. You approve, edit or discard before anything is sent.",
		art: (
			<StatusMark status="needs-you" className="size-[min(56vw,30vh,300px)]" />
		),
	},
	{
		name: "Instructions",
		title: "Your rules, in plain words",
		text: "Write how each agent should behave, and change it whenever you like.",
		art: (
			<span className="flex w-[min(70vw,360px)] flex-col gap-5">
				{["w-full", "w-4/5", "w-11/12", "w-2/5"].map((width) => (
					<span
						key={width}
						className={`h-5 rounded-full bg-[var(--night-allowed)] ${width}`}
					/>
				))}
			</span>
		),
	},
];

export default function WelcomeRoute() {
	return (
		<>
			{/* Phones and tablets */}
			<main className="flex h-dvh flex-col lg:hidden">
				<Sheets>
					<Sheet>
						<div className="flex flex-1 flex-col px-6 pb-6 pt-[max(22px,env(safe-area-inset-top))]">
							<span className="text-xl font-semibold tracking-[-0.01em]">
								Mimeus
							</span>
							<div className="flex min-h-[180px] flex-1 items-center justify-center">
								<img
									src="/mimeus.svg"
									alt="The Mimeus robot, winking"
									className="w-[min(100%,46vh)]"
								/>
							</div>
							<h1 className="text-[clamp(42px,12.6vw,76px)] font-medium leading-[.98] tracking-[-0.05em] text-balance">
								A passport for every AI agent
							</h1>
							<p className="mt-4 text-lg leading-[1.45] text-kumo-strong">
								{TAGLINE}
							</p>
							<Link
								to="/"
								className="mt-5 flex min-h-[56px] items-center justify-center rounded-2xl bg-kumo-brand text-[17px] font-semibold no-underline active:scale-[.97]"
							>
								Open your agents
							</Link>
						</div>
					</Sheet>
					{STEPS.map((step) => (
						<Sheet key={step.name} title={step.name}>
							<div className="flex min-h-[190px] flex-1 items-center justify-center px-6 py-2">
								{step.art}
							</div>
							<div className="px-6 pb-9">
								<h2 className="text-[clamp(32px,9.4vw,52px)] font-medium leading-[1.04] tracking-[-0.04em] text-balance">
									{step.title}
								</h2>
								<p className="mt-3.5 max-w-[32em] text-[17px] leading-normal text-kumo-strong">
									{step.text}
								</p>
							</div>
						</Sheet>
					))}
				</Sheets>
			</main>

			{/* Desktop */}
			<div className="relative hidden min-h-dvh flex-col overflow-hidden lg:flex">
				<img
					src="/mimeus.svg"
					alt="The Mimeus robot, winking"
					className="absolute bottom-[55px] right-0 w-[min(57.6vw,95vh)] translate-x-[21.7%] [clip-path:inset(0_0_10%_0)]"
				/>
				<header className="relative flex items-center justify-between px-[clamp(20px,3.4vw,48px)] py-6">
					<span className="text-xl font-semibold tracking-[-0.01em]">
						Mimeus
					</span>
				</header>
				<main className="relative flex flex-1 flex-col justify-end gap-16 px-[clamp(20px,3.4vw,48px)] pb-12">
					<div className="flex max-w-[660px] flex-col items-start gap-6">
						<h1 className="text-[clamp(46px,7vw,100px)] font-medium leading-[.98] tracking-[-0.05em]">
							A passport for every AI agent
						</h1>
						<p className="max-w-[29em] text-xl leading-normal text-kumo-strong">
							{TAGLINE}
						</p>
						<Link
							to="/"
							className="flex min-h-[52px] items-center rounded-xl bg-kumo-brand px-6 text-[17px] font-semibold no-underline transition-colors hover:bg-kumo-brand-hover"
						>
							Open your agents
						</Link>
					</div>
					<ul className="m-0 grid list-none grid-cols-4 gap-px overflow-hidden rounded-2xl bg-kumo-line p-0">
						{STEPS.map((step) => (
							<li key={step.name} className="bg-kumo-base px-6 pb-6 pt-5">
								<h2 className="text-[17px] font-semibold tracking-[-0.01em]">
									{step.name}
								</h2>
								<p className="mt-1.5 text-base leading-normal text-kumo-strong">
									{step.text}
								</p>
							</li>
						))}
					</ul>
				</main>
			</div>
		</>
	);
}
