// What a failed model request says about the network, and how long it is waited for.
//
// The engine tries a failed request again three times, within about 14 seconds: right for a busy provider, far too short
// for a train in a tunnel. A computer that is offline waits until it is back and then goes on where it was, after the
// tools it already ran; the person can stop it like any other work. A connection that drops halfway gets a longer but
// limited wait: a request the provider will never take can end the same way.
//
// Claude Code can also just fall silent (a network that drops packets, a Mac that slept): its error names no network
// failure, so Claude's address is tried. Not reached, it is waited for like being offline; reached, the ordinary tries
// go on. Only for Claude: its requests go straight to that address, while another provider's may go through a proxy.
import { connect } from "node:tls";
import type { AssistantMessage } from "@earendil-works/pi-ai";

/** The computer has no network: nothing can have reached the provider, so waiting costs nothing. */
const OFFLINE = /(?<![a-z0-9_])(?:ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|ERR_INTERNET_DISCONNECTED)(?![a-z0-9_])/i;
/** The connection was there and went away. ECONNREFUSED is neither: a model on this computer that is not running. */
const DROPPED =
	/(?<![a-z0-9_])(?:EPIPE|ECONNRESET|ECONNABORTED|ETIMEDOUT|UND_ERR_SOCKET|UND_ERR_CONNECT_TIMEOUT)(?![a-z0-9_])|socket hang up|other side closed|connection reset by peer|websocket closed before|connection_failed/i;

/** Claude Code said nothing for its whole time limit. */
const SILENT = /Claude Code stream timed out/i;
export const stalled = (text: string): boolean => SILENT.test(text);

export type Loss = "offline" | "dropped";

export function connectionLoss(text: string): Loss | undefined {
	// A provider's own answer can quote an address that failed on its side: with a status, the network is there.
	// Not a port (`:443`) or a part of an address.
	if (/(?<![a-z0-9:.])[45]\d\d(?![a-z0-9:.])/i.test(text)) return undefined;
	return OFFLINE.test(text) ? "offline" : DROPPED.test(text) ? "dropped" : undefined;
}

/** The provider's address in the error, so a mistyped one is seen for what it is. */
const hostIn = (text: string): string | undefined => /(?:ENOTFOUND|EAI_AGAIN)\s+([a-z0-9-]+(?:\.[a-z0-9-]+)+)/i.exec(text)?.[1];

export const waitingWords = (text: string): string => {
	const host = hostIn(text);
	return `Waiting for the connection${host === undefined ? "" : ` to ${host}`}. This goes on by itself once you are back online.`;
};
export const lostWords = (text: string): string => {
	const host = hostIn(text);
	return `The connection${host === undefined ? "" : ` to ${host}`} was lost before this was finished. Check your internet connection, then send “continue”.`;
};
export const STALLED = "Claude stopped answering before this was finished. Send “continue” to go on.";
export const STALLED_AGAIN = "Claude has gone quiet. Trying again.";

/**
 * Why an address cannot be reached now, or undefined when it can. One that refuses or resets is reached: a firewall that
 * blocks it would otherwise be waited for without end.
 */
export function unreachable(host = "api.anthropic.com", port = 443, ms = 5_000): Promise<string | undefined> {
	return new Promise((resolve) => {
		const socket = connect({ host, port, servername: host });
		const end = (why: string | undefined) => (clearTimeout(timer), socket.destroy(), resolve(why));
		const timer = setTimeout(() => end(`connect ETIMEDOUT ${host}`), ms);
		socket.once("secureConnect", () => end(undefined));
		socket.on("error", (error) => {
			const why = `${error.message} ${(error as { code?: string }).code ?? ""}`;
			end(connectionLoss(why) === "offline" || why.includes("ETIMEDOUT") ? why : undefined);
		});
	});
}

const OFFLINE_EVERY = 10_000;
const DROPS = 7;

type Failed = Pick<AssistantMessage, "stopReason" | "errorMessage"> & { readonly provider?: string };

/** `waitForConnection`, once Claude's address was tried for a failure that does not say whether the network is there. */
export async function waitOrProbe(message: Failed, attempt: number, probe: () => Promise<string | undefined> = unreachable): Promise<{ ms: number; free: boolean; error?: string } | undefined> {
	const said = waitForConnection(message, attempt);
	const text = message.errorMessage ?? "";
	const unsure = message.stopReason === "error" && (stalled(text) || (/^claude-code(-|$)/.test(message.provider ?? "") && connectionLoss(text) === "dropped"));
	if (!unsure) return said;
	const why = await probe();
	return why === undefined ? said : { ms: OFFLINE_EVERY, free: true, error: why };
}

/**
 * When the engine tries again after a failure of the network (`retry.wait`, our patch of pi-durable): `free` waits do
 * not use up the tries other failures have. Nothing for any other failure, which keeps the engine's own policy.
 */
export function waitForConnection(message: Pick<AssistantMessage, "stopReason" | "errorMessage">, attempt: number): { ms: number; free: boolean } | undefined {
	if (message.stopReason !== "error") return undefined;
	const loss = connectionLoss(message.errorMessage ?? "");
	if (loss === "offline") return { ms: OFFLINE_EVERY, free: true };
	if (loss === "dropped" && attempt <= DROPS) return { ms: Math.min(30_000, 2_000 * 2 ** (attempt - 1)), free: false };
	return undefined;
}
