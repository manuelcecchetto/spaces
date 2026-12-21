// The conversation engine's run policy, as config.json's `engine` sets it: how a failed request is retried, when the
// context is compacted, how many restarts a task survives, what a failed run does with what waits behind it, and how
// steers and follow-ups are placed. Pi Durable reads it at each use, so an edit applies to the next request.
import type { HarnessSettings } from "@earendil-works/pi-durable";

const object = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Pi Durable's settings from what config.json's `engine` holds: only the fields they know, each of the type they take.
 * Spaces runs each reply's tool calls in order unless the home explicitly opts into parallel rounds.
 */
export function engineSettings(given: unknown): HarnessSettings {
	const out: Record<string, unknown> = { toolExecution: "sequential" };
	if (!object(given)) return out;
	if (given.toolExecution === "parallel") out.toolExecution = "parallel";
	if (object(given.retry)) out.retry = given.retry;
	if (object(given.compaction)) out.compaction = given.compaction;
	if (typeof given.restartLimit === "number" && given.restartLimit >= 1) out.restartLimit = given.restartLimit;
	if (given.afterFailedRun === "keep" || given.afterFailedRun === "continue" || given.afterFailedRun === "withdraw") out.afterFailedRun = given.afterFailedRun;
	for (const key of ["steeringMode", "followUpMode"] as const) if (given[key] === "all" || given[key] === "one-at-a-time") out[key] = given[key];
	return out as HarnessSettings;
}
