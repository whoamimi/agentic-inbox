// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useEffect, useRef } from "react";
import { useLocation, useNavigate } from "react-router";

/**
 * On phones an open message covers the list, so the system back gesture should
 * close it rather than leave the inbox. Opening adds a history entry; going
 * back, or navigating elsewhere, closes the message.
 */
export function usePanelHistory(
	isEnabled: boolean,
	isOpen: boolean,
	close: () => void,
) {
	const location = useLocation();
	const navigate = useNavigate();
	const hasEntry = !!(location.state as { panel?: boolean } | null)?.panel;
	const wasOpenRef = useRef(false);
	const hadEntryRef = useRef(false);

	useEffect(() => {
		if (!isEnabled) return;
		const justOpened = isOpen && !wasOpenRef.current;
		const justLeftEntry = hadEntryRef.current && !hasEntry;
		wasOpenRef.current = isOpen;
		hadEntryRef.current = hasEntry;

		if (justOpened && !hasEntry) {
			navigate(`${location.pathname}${location.search}`, {
				state: { panel: true },
				preventScrollReset: true,
			});
		} else if (isOpen && justLeftEntry) {
			close();
		} else if (!isOpen && hasEntry) {
			navigate(-1);
		}
	}, [isEnabled, isOpen, hasEntry, close, navigate, location]);
}
