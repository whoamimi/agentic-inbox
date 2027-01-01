// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import api from "~/services/api";
import type { Me } from "~/types";

/**
 * Where to go after signing in. Only a path on this site: anything a browser
 * could read as another site would let a link to our login page lead away.
 */
export function safeNext(next: string | null): string {
	if (!next || !/^\/(?![/\\])/.test(next) || /[\\\u0000-\u001f]/.test(next)) return "/";
	return next;
}

export async function signOut(me: Me | undefined): Promise<void> {
	// Access signs people back in on the next request unless its own session ends too.
	if (me?.via === "access") {
		window.location.assign("/cdn-cgi/access/logout");
		return;
	}
	await api.logOut();
	// A full page load, so nothing cached from this account is left in memory.
	window.location.assign("/login");
}
