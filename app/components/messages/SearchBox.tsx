// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Input } from "@cloudflare/kumo";
import { MagnifyingGlassIcon, XIcon } from "@phosphor-icons/react";
import { type FormEvent, useEffect, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";

export default function SearchBox({
	autoFocus,
	className = "",
}: {
	autoFocus?: boolean;
	className?: string;
}) {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const [searchParams] = useSearchParams();
	const navigate = useNavigate();
	const urlQuery = searchParams.get("q") || "";
	const [query, setQuery] = useState(urlQuery);

	// Keep the field in step with the address bar
	useEffect(() => setQuery(urlQuery), [urlQuery]);

	const handleSubmit = (e: FormEvent) => {
		e.preventDefault();
		const q = query.trim();
		if (!mailboxId || !q) return;
		navigate(`/mailbox/${mailboxId}/search?q=${encodeURIComponent(q)}`);
	};

	const clear = () => {
		setQuery("");
		if (urlQuery) navigate(`/mailbox/${mailboxId}/emails/inbox`);
	};

	return (
		<form
			role="search"
			onSubmit={handleSubmit}
			className={`relative flex items-center ${className}`}
		>
			<MagnifyingGlassIcon
				size={17}
				className="pointer-events-none absolute left-3 z-10 text-kumo-subtle"
			/>
			<Input
				className="w-full rounded-xl pl-9 pr-9"
				aria-label="Search mail"
				placeholder="Search, or try from:name"
				title="Try from:name, is:unread or has:attachment"
				enterKeyHint="search"
				autoFocus={autoFocus}
				value={query}
				onChange={(e) => setQuery(e.target.value)}
				onKeyDown={(e) => e.key === "Escape" && clear()}
			/>
			{query && (
				<button
					type="button"
					onClick={clear}
					aria-label="Clear search"
					className="absolute right-0 flex size-9 items-center justify-center border-0 bg-transparent text-kumo-subtle hover:text-kumo-default max-lg:size-11"
				>
					<XIcon size={15} />
				</button>
			)}
		</form>
	);
}
