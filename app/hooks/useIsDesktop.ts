// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useSyncExternalStore } from "react";

const QUERY = "(min-width: 1024px)";

function subscribe(onChange: () => void) {
	const media = window.matchMedia(QUERY);
	media.addEventListener("change", onChange);
	return () => media.removeEventListener("change", onChange);
}

/**
 * True when the three-column layout fits, false for phones and tablets.
 * Null while rendering on the server, where the screen size is unknown.
 */
export function useIsDesktop(): boolean | null {
	return useSyncExternalStore<boolean | null>(
		subscribe,
		() => window.matchMedia(QUERY).matches,
		() => null,
	);
}
