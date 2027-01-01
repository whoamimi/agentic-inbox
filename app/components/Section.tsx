// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import type { ComponentProps, ReactNode } from "react";
import { Sheet, Sheets } from "~/components/Sheets";
import { useIsDesktop } from "~/hooks/useIsDesktop";

/**
 * A page made of `Section`s. On phones and tablets the first panel holds the
 * title and `children`, and every section is a sheet to pull up.
 */
export function SectionPage({
	title,
	intro,
	sections,
	children,
}: {
	title: string;
	intro?: ReactNode;
	sections?: ReactNode;
	children?: ReactNode;
}) {
	const isDesktop = useIsDesktop();

	if (!isDesktop) {
		return (
			<Sheets className="touch">
				<Sheet>
					<div className="flex flex-1 flex-col px-5 pb-5 pt-[max(18px,env(safe-area-inset-top))]">
						<h1 className="text-[34px] font-semibold leading-tight tracking-[-0.035em]">
							{title}
						</h1>
						{intro && (
							<p className="mt-1.5 text-base leading-normal text-kumo-subtle">
								{intro}
							</p>
						)}
						{children}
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
					{title}
				</h1>
				{intro && (
					<p className="mt-4 max-w-[38em] text-lg leading-normal text-kumo-subtle">
						{intro}
					</p>
				)}
				{children}
				{sections && <div className="mt-10">{sections}</div>}
			</div>
		</div>
	);
}

interface SectionProps {
	title: string;
	/** Short status, shown at the right of the title. */
	meta?: ReactNode;
	description?: ReactNode;
	children?: ReactNode;
}

/** One topic: a sheet on phones and tablets, a row of the page on desktop. */
export default function Section({
	title,
	meta,
	description,
	children,
}: SectionProps) {
	const isDesktop = useIsDesktop();

	if (!isDesktop) {
		return (
			<Sheet title={title} meta={meta}>
				<div className="flex flex-1 flex-col gap-4 px-5 pb-5">
					{description && (
						<p className="text-base leading-normal text-kumo-subtle">
							{description}
						</p>
					)}
					{children}
				</div>
			</Sheet>
		);
	}

	return (
		<section className="grid grid-cols-[minmax(200px,1fr)_minmax(0,2fr)] gap-12 border-t border-kumo-line py-9">
			<div>
				<div className="flex items-baseline gap-3">
					<h2 className="text-[19px] font-semibold tracking-[-0.015em] [overflow-wrap:anywhere]">
						{title}
					</h2>
					{meta !== undefined && (
						<span className="shrink-0 text-[15px] text-kumo-subtle">{meta}</span>
					)}
				</div>
				{description && (
					<p className="mt-2 text-[15px] leading-normal text-kumo-subtle">
						{description}
					</p>
				)}
			</div>
			<div className="flex min-w-0 flex-col gap-5">{children}</div>
		</section>
	);
}

/** Rows separated by lines, or a note when there are none. */
export function Rows({
	empty,
	children,
}: {
	empty: string;
	children: ReactNode[];
}) {
	if (children.length === 0) {
		return <p className="text-base text-kumo-strong">{empty}</p>;
	}
	return (
		<ul className="m-0 list-none divide-y divide-kumo-line p-0">{children}</ul>
	);
}

export function Row({
	title,
	detail,
	children,
}: {
	title: ReactNode;
	detail?: ReactNode;
	/** What can be done with it. */
	children?: ReactNode;
}) {
	return (
		<li className="flex min-h-[60px] flex-wrap items-center gap-x-4 gap-y-2 py-3 lg:first:pt-0">
			<div className="min-w-[55%] flex-1">
				<div className="text-base font-medium [overflow-wrap:anywhere]">
					{title}
				</div>
				{detail && (
					<div className="mt-0.5 text-[15px] leading-normal text-kumo-subtle [overflow-wrap:anywhere]">
						{detail}
					</div>
				)}
			</div>
			{children && (
				<div className="flex flex-wrap items-center gap-2">{children}</div>
			)}
		</li>
	);
}

/** A quiet button for one row or form. */
export function RowButton({
	className = "",
	...props
}: ComponentProps<typeof Button>) {
	return (
		<Button
			{...({ variant: "secondary", ...props } as ComponentProps<typeof Button>)}
			className={`h-11 justify-center rounded-xl bg-transparent px-4 text-[15px] font-semibold lg:h-10 ${className}`}
		/>
	);
}
