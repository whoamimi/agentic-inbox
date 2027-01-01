// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import DOMPurify from "dompurify";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

/**
 * Mail that sets its own colors or layout was designed for a white page, so it
 * keeps one. Everything else follows the app's dark theme. The app's own quote
 * block carries a text color, which the dark style below replaces.
 */
function hasOwnDesign(html: string): boolean {
	const markup = html.replace(/<blockquote\b[^>]*>/gi, "");
	return (
		/<(table|font|center)\b/i.test(markup) ||
		/\sbgcolor\s*=/i.test(markup) ||
		/\sstyle\s*=\s*(["'])(?:(?!\1).)*?(?<![\w-])(color|background(-color|-image)?)\s*:/i.test(
			markup,
		)
	);
}

const LIGHT = {
	scheme: "light",
	ground: "#ffffff",
	text: "#1a1a1a",
	link: "#1f6fa8",
	quote: "#6b7280",
	rule: "#d1d5db",
	code: "#f3f4f6",
};

const DARK = {
	scheme: "dark",
	ground: "transparent",
	text: "#dde1e5",
	link: "#4a96cf",
	quote: "#aab3bc",
	rule: "#39424b",
	code: "#22282e",
};

/**
 * Renders email HTML inside a sandboxed iframe.
 *
 * Security model:
 * - DOMPurify sanitises the HTML before injection.
 * - The iframe sandbox does NOT include `allow-same-origin`, so even if
 *   DOMPurify has a bypass the attacker's code runs in an opaque origin
 *   with no access to the parent page's cookies, DOM, or API.
 * - Because the iframe is cross-origin we cannot read `contentDocument`
 *   for auto-sizing. Instead, the injected HTML includes a tiny inline
 *   script that posts its body height to the parent via `postMessage`.
 *   The `allow-scripts` flag is required for this, but scripts inside
 *   the opaque-origin sandbox cannot access anything useful.
 * - A strict CSP meta tag blocks external resource loads inside the
 *   iframe as a defense-in-depth layer.
 */
export default function EmailIframe({ body }: { body: string }) {
	const iframeRef = useRef<HTMLIFrameElement>(null);
	const [height, setHeight] = useState(100);
	const isDesigned = useMemo(() => hasOwnDesign(body), [body]);

	// Listen for height reports from the sandboxed iframe
	const handleMessage = useCallback(
		(event: MessageEvent) => {
			// Only accept messages from our own iframe
			if (event.source !== iframeRef.current?.contentWindow) return;
			if (
				event.data &&
				typeof event.data === "object" &&
				event.data.__emailIframeHeight &&
				typeof event.data.height === "number" &&
				event.data.height > 0
			) {
				setHeight(event.data.height);
			}
		},
		[],
	);

	useEffect(() => {
		window.addEventListener("message", handleMessage);
		return () => window.removeEventListener("message", handleMessage);
	}, [handleMessage]);

	useEffect(() => {
		const iframe = iframeRef.current;
		if (!iframe || !body) return;

		const cleanBody = DOMPurify.sanitize(body, {
			USE_PROFILES: { html: true },
			FORBID_TAGS: ["style"],
			ADD_ATTR: ["target"],
			FORCE_BODY: true,
		});

		const theme = isDesigned ? LIGHT : DARK;

		// Height-reporting script: sends the content height to the parent, and
		// again whenever it changes (late images, rotation). Runs inside the
		// opaque-origin sandbox so it has zero access to the parent page; it can
		// only postMessage.
		const heightScript = `<script>
				new ResizeObserver(function () {
					var h = Math.ceil(document.body.getBoundingClientRect().height);
					if (h > 0) parent.postMessage({ __emailIframeHeight: true, height: h }, "*");
				}).observe(document.body);
			<\/script>`;

		// Use srcdoc so the iframe is truly sandboxed (no same-origin access).
		// We can't use doc.write() because that requires allow-same-origin.
		iframe.srcdoc = `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data: cid: https:; script-src 'unsafe-inline';">
<style>
* { box-sizing: border-box; }
html {
	background: ${theme.ground};
	color-scheme: ${theme.scheme};
}
body {
	font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
	font-size: 16px;
	line-height: 1.6;
	color: ${theme.text};
	padding: ${isDesigned ? "20px" : "0"};
	margin: 0;
	word-wrap: break-word;
	overflow-wrap: break-word;
	overflow-x: auto;
	overflow-y: hidden;
}
[style*="position: fixed"], [style*="position:fixed"], [style*="position: absolute"], [style*="position:absolute"] {
	position: relative !important;
}
a { color: ${theme.link}; }
img { max-width: 100%; height: auto; }
blockquote {
	border-left: 2px solid ${theme.rule} !important;
	padding-left: 1em;
	margin-left: 0;
	color: ${theme.quote} !important;
}
pre {
	background: ${theme.code};
	padding: 12px;
	border-radius: 6px;
	overflow-x: auto;
	font-size: 14px;
}
table { border-collapse: collapse; max-width: 100%; }
td, th { padding: 4px 8px; }
p { margin: 0 0 0.75em; }
body > :last-child, body > p:last-of-type { margin-bottom: 0; }
h1, h2, h3 { margin: 8px 0 4px; }
ul, ol { padding-left: 20px; margin: 4px 0; }
</style>
</head>
<body>${cleanBody}${heightScript}</body>
</html>`;
	}, [body, isDesigned]);

	return (
		<iframe
			ref={iframeRef}
			className={`block w-full border-0 ${isDesigned ? "rounded-xl bg-white" : ""}`}
			// A frame with a different color scheme than the page is drawn opaque
			style={{ height, colorScheme: isDesigned ? "light" : "dark" }}
			sandbox="allow-scripts allow-popups allow-top-navigation-by-user-activation"
			title="Email content"
		/>
	);
}
