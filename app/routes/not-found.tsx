// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import FullPageMessage from "~/components/FullPageMessage";

export function meta() {
	return [{ title: "Page not found · Mimeus" }];
}

export default function NotFoundRoute() {
	return (
		<FullPageMessage
			title="Page not found"
			description="The page you're looking for doesn't exist or has been moved."
		/>
	);
}
