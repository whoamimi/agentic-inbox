// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { LinkButton, Button } from "@cloudflare/kumo";
import { PlusIcon } from "@phosphor-icons/react";

const ACTION = "h-12 rounded-xl px-6 text-lg font-semibold";

export default function NoAgents({
	onCreate,
	canAddDomain,
}: {
	/** Left out when there is no domain to create an address on. */
	onCreate?: () => void;
	canAddDomain: boolean;
}) {
	let hint = "Create an agent to give it its own email address and inbox.";
	if (!onCreate) {
		hint = canAddDomain
			? "An agent needs an address. Add a domain of yours first."
			: "Ask your administrator to add a domain or share an agent with you.";
	}

	return (
		<div className="flex flex-1 flex-col items-center justify-center px-6 text-center">
			<img src="/mimeus.svg" alt="" className="mb-8 w-52" />
			<h1 className="text-[32px] font-medium leading-tight tracking-[-0.035em]">
				No agents yet
			</h1>
			<p className="mt-3 mb-7 max-w-sm text-lg text-kumo-subtle">{hint}</p>
			{onCreate ? (
				<Button
					variant="primary"
					icon={<PlusIcon size={18} />}
					onClick={onCreate}
					className={ACTION}
				>
					New agent
				</Button>
			) : (
				<LinkButton
					href="/account"
					variant={canAddDomain ? "primary" : "secondary"}
					className={ACTION}
				>
					{canAddDomain ? "Add a domain" : "Your account"}
				</LinkButton>
			)}
		</div>
	);
}
