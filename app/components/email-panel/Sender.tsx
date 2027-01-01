// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import AgentFace from "~/components/AgentFace";

/** The agent's own face for its mail, or an initial for everyone else. */
export default function Sender({
	address,
	isSelf,
	className = "size-10",
}: {
	address: string;
	isSelf: boolean;
	className?: string;
}) {
	if (isSelf) return <AgentFace seed={address} className={className} />;
	return (
		<span
			aria-hidden="true"
			className={`flex shrink-0 items-center justify-center rounded-full bg-kumo-fill text-base font-semibold text-kumo-default ${className}`}
		>
			{address.charAt(0).toUpperCase()}
		</span>
	);
}
