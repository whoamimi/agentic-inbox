// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { Button, Loader, Pagination } from "@cloudflare/kumo";
import { ArrowLeftIcon, MagnifyingGlassIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { getFolderDisplayName } from "shared/folders";
import MailboxSplitView from "~/components/MailboxSplitView";
import MessageRow from "~/components/messages/MessageRow";
import MessageSheets from "~/components/messages/MessageSheets";
import SearchBox from "~/components/messages/SearchBox";
import { useIsDesktop } from "~/hooks/useIsDesktop";
import { useUpdateEmail } from "~/queries/emails";
import { useSearchEmails, SEARCH_PAGE_SIZE } from "~/queries/search";
import { useUIStore } from "~/hooks/useUIStore";
import type { Email } from "~/types";

function highlightTerms(text: string, query: string): React.ReactNode {
	if (!query || !text) return text;
	const freeText = query.replace(/\b(?:from|to|subject|in|is|has|before|after):"[^"]*"/gi, "").replace(/\b(?:from|to|subject|in|is|has|before|after):\S+/gi, "").trim();
	if (!freeText) return text;
	try {
		const escaped = freeText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
		const regex = new RegExp(`(${escaped})`, "gi");
		const parts = text.split(regex);
		if (parts.length === 1) return text;
		// Use case-insensitive string comparison instead of regex.test() with g flag,
		// which has stateful lastIndex causing alternating true/false results.
		const lowerEscaped = escaped.toLowerCase();
		return parts.map((part, i) => part.toLowerCase() === lowerEscaped ? <mark key={i} className="rounded-sm bg-[var(--night-notice)] px-0.5 text-kumo-default">{part}</mark> : part);
	} catch { return text; }
}

export default function SearchResultsRoute() {
	const { mailboxId } = useParams<{ mailboxId: string }>();
	const [searchParams] = useSearchParams();
	const navigate = useNavigate();
	const isDesktop = useIsDesktop();
	const { selectedEmailId, isComposing, selectEmail, closePanel } = useUIStore();
	const updateEmail = useUpdateEmail();
	const urlQuery = searchParams.get("q") || "";
	const [page, setPage] = useState(1);
	const searchKey = useMemo(
		() => `${mailboxId ?? ""}::${urlQuery}`,
		[mailboxId, urlQuery],
	);
	const prevSearchKeyRef = useRef(searchKey);
	const searchChanged = prevSearchKeyRef.current !== searchKey;
	const currentPage = searchChanged ? 1 : page;

	useEffect(() => {
		if (!searchChanged) {
			return;
		}

		prevSearchKeyRef.current = searchKey;
		setPage(1);
		closePanel();
	}, [closePanel, searchChanged, searchKey]);

	const { data: searchData, isLoading } = useSearchEmails(
		mailboxId,
		urlQuery,
		currentPage,
	);
	const results = searchData?.results ?? [];
	const totalCount = searchData?.totalCount ?? 0;

	const handleRowClick = (email: Email) => { selectEmail(email.id); if (!email.read && mailboxId) updateEmail.mutate({ mailboxId, id: email.id, data: { read: true } }); };

	const renderRow = (email: Email) => {
		const folderName = (email as Email & { folder_name?: string }).folder_name;
		return (
			<MessageRow
				key={email.id}
				email={email}
				isDesktop={!!isDesktop}
				isSelected={selectedEmailId === email.id}
				onOpen={() => handleRowClick(email)}
				highlight={(text) => highlightTerms(text, urlQuery)}
				folderLabel={folderName ? getFolderDisplayName(folderName) : undefined}
			/>
		);
	};

	const summary = isLoading
		? "Searching..."
		: urlQuery
			? `${totalCount} result${totalCount !== 1 ? "s" : ""}`
			: "Subjects, senders and message text";

	const empty = isLoading ? (
		<div className="flex flex-1 items-center justify-center py-16">
			<Loader size="lg" />
		</div>
	) : (
		<div className="flex flex-1 flex-col items-center justify-center px-6 py-12 text-center">
			<MagnifyingGlassIcon size={48} weight="thin" className="mb-4 text-kumo-subtle" />
			<h2 className="mb-2 text-[19px] font-semibold tracking-[-0.015em]">
				{urlQuery ? "No results" : "Search this inbox"}
			</h2>
			<p className="max-w-xs text-base leading-normal text-kumo-subtle">
				{urlQuery
					? `Nothing matched "${urlQuery}". Try different words or check the spelling.`
					: "Type a word, or narrow it down:"}
			</p>
			<p className="mt-4 flex max-w-sm flex-wrap justify-center gap-2 font-mono text-sm text-kumo-strong">
				{["from:name", "is:unread", "has:attachment", "before:2026-01-01"].map((tip) => (
					<code key={tip} className="rounded-md bg-kumo-fill px-2 py-1">
						{tip}
					</code>
				))}
			</p>
		</div>
	);

	const pagination = totalCount > SEARCH_PAGE_SIZE && (
		<div className="flex shrink-0 justify-center px-4 py-3">
			<Pagination page={currentPage} setPage={setPage} perPage={SEARCH_PAGE_SIZE} totalCount={totalCount} />
		</div>
	);

	const header = (
		<div className={`flex flex-col gap-4 ${isDesktop ? "shrink-0 px-4 pb-3 pt-5" : "px-4 pb-2 pt-[max(18px,env(safe-area-inset-top))]"}`}>
			<div className="flex items-center gap-2">
				<Button
					variant="ghost"
					shape="square"
					icon={<ArrowLeftIcon size={isDesktop ? 18 : 22} />}
					onClick={() => navigate(`/mailbox/${mailboxId}/emails/inbox`)}
					aria-label="Back to inbox"
					className={isDesktop ? "" : "size-11 rounded-full"}
				/>
				<div className="min-w-0">
					<h1 className={`font-semibold leading-tight ${isDesktop ? "text-[22px] tracking-[-0.02em]" : "text-[28px] tracking-[-0.03em]"}`}>
						Search
					</h1>
					<p className="truncate text-sm text-kumo-subtle" aria-live="polite">{summary}</p>
				</div>
			</div>
			<SearchBox autoFocus={!urlQuery} />
		</div>
	);

	return (
		<MailboxSplitView selectedEmailId={selectedEmailId} isComposing={isComposing}>
			{isDesktop ? (
				<>
					{header}
					<div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 pb-2">
						{results.length > 0 ? results.map(renderRow) : empty}
					</div>
					{pagination}
				</>
			) : (
				<MessageSheets
					key={`${searchKey}/${currentPage}`}
					emails={results}
					moreTitle="More results"
					renderRow={renderRow}
					empty={empty}
					footer={pagination}
					header={header}
				/>
			)}
		</MailboxSplitView>
	);
}
