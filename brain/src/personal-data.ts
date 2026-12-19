// These namespaces represent other people, credentials or application plumbing, not original spaces.
const reserved = /^(?:window|shared|shares|sources|connections|explore|secrets|linked-[a-f0-9]{24})$/;
export const sensitive =
	/(?:password|passwd|secret|cookie|credential|authorization|access[-_]?key|api[-_]?key|private[-_]?key|token|invitation|invite|webhook|session[-_]?id)/i;
export const originalSpace = (s: string) => /^[a-z0-9][a-z0-9-]{0,62}$/.test(s) && !reserved.test(s);
export const privateText =
	/(?:spaces-[\w-]+:|\beyJ[\w-]+\.[\w-]+\.[\w-]+|\/s\/[\w-]+#|\b(?:github_pat_|xox[abpr]-|AKIA)[\w.-]{10,}|-----BEGIN [^\n]*PRIVATE KEY|\bbearer\s+\S+|\b(?:sk-[a-zA-Z0-9_-]{16,}|gh[pousr]_\w{16,})|(?:password|token|secret|api[-_]?key|authorization)\s*['"]?\s*[:=]|https?:\/\/[^\s/]*:[^\s/]*@)/i;
export function originalKey(key: string) {
	return (
		/^[a-z0-9][a-z0-9-]*(\/[a-zA-Z0-9][a-zA-Z0-9._-]*)+$/.test(key) &&
		key.length <= 240 &&
		!sensitive.test(key) &&
		!key.includes("/commands/") &&
		!privateText.test(key)
	);
}
