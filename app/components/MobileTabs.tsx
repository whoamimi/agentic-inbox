// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import {
	GearSixIcon,
	RobotIcon,
	ShieldCheckIcon,
	TrayIcon,
} from "@phosphor-icons/react";
import { Link, useLocation } from "react-router";

/** Bottom tab bar for phones and tablets. */
export default function MobileTabs({ mailboxId }: { mailboxId?: string }) {
	const { pathname } = useLocation();
	const isHome = pathname === "/" || pathname === "/account";
	const isRules = pathname.endsWith("/rules");
	const isSettings = pathname.endsWith("/settings");

	const tabs = [
		{ label: "Agents", icon: RobotIcon, to: "/", active: isHome },
		{
			label: "Inbox",
			icon: TrayIcon,
			to: mailboxId && `/mailbox/${mailboxId}/emails/inbox`,
			active: !isHome && !isRules && !isSettings,
		},
		{
			label: "Rules",
			icon: ShieldCheckIcon,
			to: mailboxId && `/mailbox/${mailboxId}/rules`,
			active: isRules,
		},
		{
			label: "Settings",
			icon: GearSixIcon,
			to: mailboxId && `/mailbox/${mailboxId}/settings`,
			active: isSettings,
		},
	];

	return (
		<nav
			aria-label="Main"
			className="relative z-10 flex shrink-0 border-t border-kumo-line bg-kumo-control px-3 pb-[env(safe-area-inset-bottom)]"
		>
			{tabs.map(({ label, icon: Icon, to, active }) => {
				const className = `flex min-h-[62px] flex-1 flex-col items-center justify-center gap-1 text-[13px] font-medium no-underline ${
					active ? "text-kumo-default" : "text-kumo-subtle"
				}`;
				const content = (
					<>
						<Icon size={26} weight={active ? "fill" : "regular"} />
						{label}
					</>
				);
				return to ? (
					<Link
						key={label}
						to={to}
						aria-current={active ? "page" : undefined}
						className={className}
					>
						{content}
					</Link>
				) : (
					<span key={label} aria-disabled="true" className={`${className} opacity-40`}>
						{content}
					</span>
				);
			})}
		</nav>
	);
}
