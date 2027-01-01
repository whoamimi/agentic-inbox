// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { ReactNode } from "react";

interface SectionProps {
	title: string;
	description?: ReactNode;
	/** Shown at the right of the title. */
	action?: ReactNode;
	children?: ReactNode;
}

/** A titled card, used on the settings and account pages. */
export default function Section({ title, description, action, children }: SectionProps) {
	return (
		<section className="rounded-lg border border-kumo-line bg-kumo-base p-5">
			<div className="flex items-center justify-between gap-3">
				<h2 className="text-sm font-medium text-kumo-default">{title}</h2>
				{action}
			</div>
			{description && <p className="text-xs text-kumo-subtle mt-1">{description}</p>}
			{children && <div className="mt-4">{children}</div>}
		</section>
	);
}

/** Rows separated by lines, or a note when there are none. */
export function Rows({ empty, children }: { empty: string; children: ReactNode[] }) {
	if (children.length === 0) return <p className="text-sm text-kumo-subtle">{empty}</p>;
	return <ul className="divide-y divide-kumo-line list-none m-0 p-0">{children}</ul>;
}

export function Row({ children }: { children: ReactNode }) {
	return <li className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2.5 first:pt-0 last:pb-0 text-sm">{children}</li>;
}
