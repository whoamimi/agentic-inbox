// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useKumoToastManager } from "@cloudflare/kumo";
import { type QueryKey, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

/**
 * Run an API call from a button: tracks that it is busy, shows the outcome in a
 * toast, and refreshes what it changed. Resolves to whether it worked.
 */
export function useAction(...invalidates: QueryKey[]) {
	const queryClient = useQueryClient();
	const toastManager = useKumoToastManager();
	const [isBusy, setIsBusy] = useState(false);

	const run = async (action: () => Promise<unknown>, done?: string): Promise<boolean> => {
		setIsBusy(true);
		try {
			await action();
			if (done) toastManager.add({ title: done });
			return true;
		} catch (e) {
			toastManager.add({ title: e instanceof Error ? e.message : "Something went wrong", variant: "error" });
			return false;
		} finally {
			// Also after a failure: it often means this page was out of date.
			for (const queryKey of invalidates) queryClient.invalidateQueries({ queryKey });
			setIsBusy(false);
		}
	};
	return { run, isBusy };
}
