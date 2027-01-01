// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button } from "@cloudflare/kumo";
import { PlusIcon } from "@phosphor-icons/react";

export default function NoAgents({
	isConfigured,
	onCreate,
}: {
	isConfigured: boolean;
	onCreate: () => void;
}) {
	return (
		<div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
			<img src="/mimeus.svg" alt="" className="mb-8 w-52" />
			<h1 className="text-[32px] font-medium leading-tight tracking-[-0.035em]">
				No agents yet
			</h1>
			<p className="mt-3 mb-7 max-w-sm text-lg text-kumo-subtle">
				{isConfigured
					? "Your addresses are configured. Their agents will appear here in a moment."
					: "Create an agent to give it its own email address and inbox."}
			</p>
			{!isConfigured && (
				<Button
					variant="primary"
					icon={<PlusIcon size={18} />}
					onClick={onCreate}
					className="h-12 rounded-xl px-6 text-lg font-semibold"
				>
					New agent
				</Button>
			)}
		</div>
	);
}
