// Copyright (c) 2026 Cloudflare, Inc.
// Licensed under the Apache 2.0 license found in the LICENSE file or at:
//     https://opensource.org/licenses/Apache-2.0

import { useLayoutEffect, useRef, useState } from "react";

const PEEK = 76;
const SHEET_TITLE = 76;

/**
 * Splits a list into screenfuls, so that a phone shows whole rows and the
 * next sheet always starts on a fresh row.
 *
 * @param rowHeight    smallest comfortable height of one row, in pixels
 * @param alwaysPeeks  true when another sheet follows the list
 */
export function useSheetPages<T>(
	items: T[],
	rowHeight: number,
	alwaysPeeks = false,
) {
	const scrollerRef = useRef<HTMLDivElement>(null);
	const headerRef = useRef<HTMLDivElement>(null);
	const [size, setSize] = useState({ screen: 0, header: 0 });

	useLayoutEffect(() => {
		const scroller = scrollerRef.current;
		if (!scroller) return;
		const measure = () =>
			setSize({
				screen: scroller.clientHeight,
				header: headerRef.current?.offsetHeight ?? 0,
			});
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(scroller);
		if (headerRef.current) observer.observe(headerRef.current);
		return () => observer.disconnect();
	}, []);

	const rowsIn = (space: number) => Math.max(1, Math.floor(space / rowHeight));
	const pages: T[][] = [];

	if (size.screen > 0 && items.length > 0) {
		const firstSpace = size.screen - size.header - 8;
		const fitsOnOne =
			!alwaysPeeks && items.length * rowHeight <= firstSpace;
		const first = fitsOnOne ? items.length : rowsIn(firstSpace - PEEK);
		const rest = rowsIn(size.screen - SHEET_TITLE - PEEK - 8);
		pages.push(items.slice(0, first));
		for (let i = first; i < items.length; i += rest) {
			pages.push(items.slice(i, i + rest));
		}
	}

	return { scrollerRef, headerRef, pages };
}
