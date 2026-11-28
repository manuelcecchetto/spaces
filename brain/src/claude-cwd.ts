// The folder a conversation works in, for Claude Code. Claude Code tells the model the directory it was started in
// ("Primary working directory"), and the connector starts it in the brain's own, which is `/` for the app: every
// conversation on Claude was told it worked in `/`, and spent its first step on `pwd` to find out where it was. A
// request reaches the provider with the conversation's Pi session id and nothing else of it, so before each request
// this notes which folder that session's conversation works in (its agent's `cwd`), and the provider asks here
// (`cwdOf`, handed to `createClaudeCodeProvider` in providers.ts, the patch in brain/patches/).
import { AgentDoc, defineExtension, type Extension, GenerationTask, hook, ProviderDoc } from "@earendil-works/pi-durable";

/** The folder of each conversation that made a request in this run of the brain, by its Pi session id. */
const folders = new Map<string, string>();

/** The folder of the conversation a request with this session id belongs to; undefined for one not seen. */
export const cwdOf = (sessionId: string | undefined): string | undefined => (sessionId === undefined ? undefined : folders.get(sessionId));

/** Notes a conversation's folder under its session id. Exported for the test. */
export function note(sessionId: string | undefined, cwd: string | undefined): void {
	if (sessionId === undefined) return;
	if (cwd === undefined) folders.delete(sessionId);
	else folders.set(sessionId, cwd);
}

/** Notes, before each request, the folder of the conversation making it. */
export function claudeCwd(): Extension {
	return defineExtension({
		name: "claude-cwd",
		hooks: [
			hook(GenerationTask, {
				beforeRequest: async (_request, api, context) => {
					// A conversation from before Pi kept a session id gets one at its first request, after this hook;
					// that one request goes out from the brain's folder, as every request did before.
					const [provider, agent] = await Promise.all([
						api.snapshot(ProviderDoc, api.conversationId, context),
						api.snapshot(AgentDoc, api.conversationId, context),
					]);
					note(provider?.sessionId, agent?.cwd);
					return undefined;
				},
			}),
		],
	});
}
