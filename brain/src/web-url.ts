// A page is an HTTP request target, not a domain. Never discard query parameters.
export function pageKey(raw: unknown): string | undefined {
	if (typeof raw !== 'string' || raw.length > 8192 || !/^https?:\/\//i.test(raw)) return;
	const url = URL.parse(raw);
	if (!url || url.username || url.password) return;
	url.hash = '';
	return url.href;
}

export function cites(text: string, key: string): boolean {
	for (const [raw] of text.matchAll(/\bhttps?:\/\/[^\s<>"'`]+/gi)) {
		let link = raw.replace(/[.,;!]+$/, '');
		for (const [left, right] of [['(', ')'], ['[', ']']] as const)
			if (link.endsWith(right) && link.split(right).length > link.split(left).length) link = link.slice(0, -1);
		if (pageKey(raw) === key || pageKey(link) === key) return true;
	}
	return false;
}
