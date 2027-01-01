// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { forwardRef, type ReactNode } from "react";

/**
 * Full-screen panels for phones and tablets. Swiping up pulls the next sheet
 * over the current one; see the "Sheets" section in index.css.
 */
export const Sheets = forwardRef<
	HTMLDivElement,
	{ children: ReactNode; className?: string }
>(function Sheets({ children, className = "" }, ref) {
	return (
		<div ref={ref} className={`sheets ${className}`}>
			{children}
		</div>
	);
});

/** Brings a panel to the top, or back down if it is already raised. */
export function toggleSheet(sheet: HTMLElement | null | undefined) {
	const scroller = sheet?.parentElement;
	if (!sheet || !scroller) return;
	const isRaised = scroller.scrollTop >= sheet.offsetTop - 2;
	const previous = sheet.previousElementSibling as HTMLElement | null;
	const target = isRaised && previous ? previous : sheet;
	scroller.scrollTo({
		top: target.offsetTop,
		behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches
			? "auto"
			: "smooth",
	});
}

export const Sheet = forwardRef<
	HTMLElement,
	{
		/** Shown on the edge that peeks up. Leave out for the first panel. */
		title?: ReactNode;
		meta?: ReactNode;
		children: ReactNode;
	}
>(function Sheet({ title, meta, children }, ref) {
	return (
		<section ref={ref} className="sheet">
			<div className={`sheet-body ${title ? "sheet-raised" : ""}`}>
				{title && (
					<button
						type="button"
						onClick={(e) => toggleSheet(e.currentTarget.closest("section"))}
						className="flex h-[76px] shrink-0 flex-col items-center gap-2.5 border-0 bg-transparent px-5 pt-2.5 text-kumo-default"
					>
						<span className="h-1 w-[38px] rounded-full bg-[#66727e]" />
						<span className="flex w-full items-center justify-between gap-3 text-left text-[19px] font-semibold tracking-[-0.015em]">
							<span className="min-w-0 truncate">{title}</span>
							{meta !== undefined && (
								<span className="shrink-0 text-[15px] font-normal text-kumo-subtle">
									{meta}
								</span>
							)}
						</span>
					</button>
				)}
				{children}
			</div>
		</section>
	);
});
