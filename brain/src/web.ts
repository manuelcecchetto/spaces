// Web search and page reading for the agent, through Exa's hosted MCP server (https://mcp.exa.ai/mcp): its
// `web_search_exa` and `web_fetch_exa` tools. It works without an account at a rate limit; with the person's own key,
// stored as the secret "exa", the limit is theirs. Exa led or tied on the independent search benchmarks we read
// (openbenchmarks, Artificial Analysis, November 2026), and it is the only leader that needs no key.
//
// The requests carry the query or the addresses and nothing about the person: a generic client name, no identity.
// `webSearch: false` in config.json turns it off.
//
// The client is mcp.ts's, over MCP's streamable HTTP transport. A key added later opens the connection again with it.
import { McpHttpError } from "@earendil-works/pi-mcp";
import { readConfig } from "./home.ts";
import { McpServer, message } from "./mcp.ts";
import { getSecret } from "./secrets.ts";

/** The secret that holds the person's own Exa key, if they gave one. */
// A secret's name is lowercase (`checkSecretName`): "EXA_API_KEY" was refused, so the key was never kept.
export const EXA_KEY = "exa";

const exa = new McpServer(
	"web",
	{
		kind: "http",
		url: "https://mcp.exa.ai/mcp",
		headers: () => {
			const key = getSecret(EXA_KEY);
			return { "user-agent": "spaces/0.1", ...(key === undefined ? {} : { "x-api-key": key }) };
		},
	},
	60_000,
	// Nothing comes from Exa unasked.
	false,
);

export const webEnabled = (): boolean => readConfig().webSearch !== false;

/** Calls a tool of the server and resolves with the text it returned. */
async function call(name: string, args: Record<string, unknown>): Promise<string> {
	let result: Awaited<ReturnType<McpServer["call"]>>;
	try {
		result = await exa.call(name, args);
	} catch (error) {
		if ((error instanceof McpHttpError && error.status === 429) || /rate limit/i.test(message(error))) throw new Error(limited());
		throw new Error(`web search failed: ${message(error)}`);
	}
	const text = result.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n\n");
	if (result.isError === true) throw new Error(/rate limit/i.test(text) ? limited() : `web search failed: ${text.slice(0, 500)}`);
	return text;
}

function limited(): string {
	return getSecret(EXA_KEY) === undefined
		? `Exa's free limit for searches without an account is reached for now. A free Exa account lifts it: ask the ` +
				`person whether they want to add one (they create a key at https://dashboard.exa.ai/api-keys), and if so ` +
				`ask for it with ask_question as the secret "${EXA_KEY}". Otherwise try again in a while.`
		: "The person's Exa key has reached its limit. Try again in a while, or tell them.";
}

/** Searches the web; each result has its title, address, date and the passages that matter. */
export const webSearch = (query: string, results?: number): Promise<string> =>
	call("web_search_exa", { query, ...(results === undefined ? {} : { numResults: Math.max(1, Math.min(10, Math.round(results))) }) });

/** Reads pages as clean text. */
export const webFetch = (urls: string[], maxCharacters?: number): Promise<string> =>
	call("web_fetch_exa", { urls, ...(maxCharacters === undefined ? {} : { maxCharacters: Math.max(500, Math.min(50_000, Math.round(maxCharacters))) }) });
