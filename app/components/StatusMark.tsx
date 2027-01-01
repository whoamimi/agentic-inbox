// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

export type Status = "allowed" | "needs-you" | "stopped";

/** Each status has its own shape, so none relies on color alone. */
export default function StatusMark({
	status,
	className = "size-5",
}: {
	status: Status;
	className?: string;
}) {
	return (
		<svg
			aria-hidden="true"
			viewBox="0 0 20 20"
			fill="none"
			stroke="currentColor"
			className={`shrink-0 ${
				status === "needs-you"
					? "text-kumo-brand"
					: "text-[var(--night-allowed)]"
			} ${className}`}
		>
			{status === "allowed" && <circle cx="10" cy="10" r="7" strokeWidth="4" />}
			{status === "needs-you" && (
				<>
					<circle cx="10" cy="10" r="7.5" strokeWidth="3" />
					<path d="M10 2.5a7.5 7.5 0 0 1 0 15z" fill="currentColor" />
				</>
			)}
			{status === "stopped" && (
				<path d="M4 4l12 12m0-12L4 16" strokeWidth="4" strokeLinecap="round" />
			)}
		</svg>
	);
}
