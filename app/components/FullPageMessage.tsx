// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

export default function FullPageMessage({
	title,
	description,
}: {
	title: string;
	description: string;
}) {
	return (
		<main className="flex min-h-dvh flex-col items-center justify-center px-6 py-10 text-center">
			<img src="/mimeus.svg" alt="" className="mb-8 w-52" />
			<h1 className="text-[32px] font-medium leading-tight tracking-[-0.035em]">
				{title}
			</h1>
			<p className="mb-7 mt-3 max-w-md text-lg text-kumo-subtle">
				{description}
			</p>
			{/* A full page load, so that it also recovers from a broken app state */}
			<a
				href="/"
				className="flex min-h-12 items-center rounded-xl bg-kumo-brand px-6 text-[17px] font-semibold no-underline"
			>
				Back to agents
			</a>
		</main>
	);
}
