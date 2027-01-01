// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { ReactNode } from "react";
import { Sheet, Sheets } from "~/components/Sheets";
import { useSheetPages } from "~/hooks/useSheetPages";
import type { Email } from "~/types";

/** Phone and tablet list: whole rows on each screen, more on the next sheet. */
export default function MessageSheets({
	emails,
	header,
	empty,
	footer,
	moreTitle,
	renderRow,
}: {
	emails: Email[];
	header: ReactNode;
	/** Shown in place of the rows when there are none. */
	empty: ReactNode;
	/** Paging controls, on the last screen. */
	footer?: ReactNode;
	moreTitle: string;
	renderRow: (email: Email) => ReactNode;
}) {
	const { scrollerRef, headerRef, pages } = useSheetPages(emails, 88);
	let shown = pages[0]?.length ?? 0;

	return (
		<Sheets ref={scrollerRef}>
			<Sheet>
				<div ref={headerRef}>{header}</div>
				{emails.length === 0 ? (
					<div className="flex flex-1 flex-col">{empty}</div>
				) : (
					<div className="flex flex-1 flex-col px-1 pb-2">
						{pages[0]?.map(renderRow)}
					</div>
				)}
				{pages.length < 2 && footer}
			</Sheet>
			{pages.slice(1).map((page, i) => {
				const from = shown + 1;
				shown += page.length;
				return (
					<Sheet
						key={page[0].id}
						title={moreTitle}
						meta={from === shown ? `${from}` : `${from} to ${shown}`}
					>
						<div className="flex flex-1 flex-col px-1 pb-2">
							{page.map(renderRow)}
						</div>
						{i === pages.length - 2 && footer}
					</Sheet>
				);
			})}
		</Sheets>
	);
}
