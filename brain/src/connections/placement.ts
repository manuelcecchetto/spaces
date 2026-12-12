// A placement is a local reference, not a copy of the publisher's files. installSpace checks it normally.
import { createHash } from "node:crypto";
import { ICONS } from "../icons.ts";
import { words } from "./protocol.ts";
export function placement(anchor: string, space: string, title: string, icon: unknown = "file-text") {
	if (typeof icon !== "string" || !ICONS.has(icon)) throw Error("Choose an installed icon");
	if (![anchor, space].every((id) => typeof id === "string" && /^[a-f0-9-]{36}$/.test(id))) throw Error("Invalid source");
	const id =
		"linked-" +
		createHash("sha256")
			.update(anchor + space)
			.digest("hex")
			.slice(0, 24);
	const name = JSON.stringify(words(title, 60).replace(/\s+/g, " "));
	return {
		id,
		files: {
			"main.js": `// Local view. Moving, renaming or deleting this space does not edit its source.
import { ConnectedSpace } from "../../lib/connected.js";
export const name = ${name};
export const icon = ${JSON.stringify(icon)};
export default class Linked extends ConnectedSpace {
  init(_, cx) {
    const space = "${space}";
    super.init({ name, anchor: "${anchor}", space }, cx);
  }
}
`,
		},
	};
}
