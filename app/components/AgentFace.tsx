// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import type { ReactNode } from "react";

const DOT = { fill: "currentColor", stroke: "none" };

const ANTENNAS: ReactNode[] = [
	<>
		<circle cx="34" cy="7" r="4" />
		<path d="M34 11v8" />
	</>,
	<path d="M25 18l-4-9M41 20l5-9" />,
	<>
		<circle cx="36" cy="5.5" r="3" />
		<path d="M35 9l-5 2.5 8 2-7 3 3 2.5" />
	</>,
	<>
		<circle cx="29.5" cy="8" r="4" />
		<circle cx="38.5" cy="9" r="4" />
		<path d="M34 12v7" />
	</>,
	<path d="M34 19v-5M25 9q9-6 18 2q-9 7-18-2z" />,
];

const EXPRESSIONS: ReactNode[] = [
	<>
		<circle cx="23" cy="36" r="4.6" />
		<circle cx="41" cy="36" r="3.4" {...DOT} />
		<path d="M28 46q4 3.4 8 0" />
	</>,
	<>
		<circle cx="23" cy="36" r="4.6" />
		<circle cx="41" cy="36" r="4.6" />
		<path d="M28 46q4 3.4 8 0" />
	</>,
	<>
		<circle cx="23" cy="36" r="3.4" {...DOT} />
		<path d="M37 38q4-5 8 0" />
		<path d="M28 46q4 3.4 8 0" />
	</>,
	<>
		<path d="M19 36h8M37 36h8" />
		<circle cx="32" cy="47" r="2" />
	</>,
	<>
		<rect x="19" y="32" width="8" height="8" rx="1.5" />
		<rect x="37" y="32" width="8" height="8" rx="1.5" />
		<path d="M29 47h6" />
	</>,
];

/** The same agent always gets the same face. */
function faceFor(seed: string): ReactNode {
	// FNV-1a, mixed once more so that similar seeds still get different faces
	let hash = 0x811c9dc5;
	for (const char of seed.toLowerCase()) {
		hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
	}
	hash = (hash ^ (hash >>> 15)) >>> 0;
	const { length } = ANTENNAS;
	return (
		<>
			{ANTENNAS[hash % length]}
			{EXPRESSIONS[Math.floor(hash / length) % EXPRESSIONS.length]}
		</>
	);
}

export default function AgentFace({
	seed,
	className = "size-10",
}: {
	seed: string;
	className?: string;
}) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 64 64"
			className={`shrink-0 text-white ${className}`}
			fill="none"
			stroke="currentColor"
			strokeWidth="3.6"
			strokeLinecap="round"
			strokeLinejoin="round"
		>
			<g transform="rotate(5 32 37)">
				<path d="M8 33v8M56 33v8" />
				<rect x="11" y="20" width="42" height="35" rx="10" />
				{faceFor(seed)}
			</g>
		</svg>
	);
}
