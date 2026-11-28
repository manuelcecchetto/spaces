/**
 * The name a model is shown by. Claude Code names a model the Anthropic catalogue does not know yet by its own
 * label and " (Claude Code)", such as "Fable (Claude Code)" for claude-fable-5-2, which says neither the family nor
 * the version. Such a model is named from its id instead, as T3 Code does (`formatModelSlugName`): "Claude Fable 5.2".
 */
export function modelName(model: { id: string; name: string }): string {
	if (!model.name.endsWith("(Claude Code)")) return model.name;
	const fromId = nameFromId(model.id);
	return fromId ?? model.name.replace(/\s*\(Claude Code\)$/u, "");
}

/** "claude-fable-5-2" is "Claude Fable 5.2", "claude-haiku-4-5-20251001" "Claude Haiku 4.5"; another id, nothing. */
function nameFromId(id: string): string | undefined {
	const found = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(?:\[[^\]]*\])?$/u.exec(id);
	if (found === null) return undefined;
	const [, family = "", major, minor] = found;
	return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)} ${major}${minor === undefined ? "" : `.${minor}`}`;
}
