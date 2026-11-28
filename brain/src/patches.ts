// What changed in a conversation's view since a revision the window already has, so the window is sent that and
// not the whole conversation. A long chat is hundreds of kilobytes (each command's output is kept), resent several
// times a second while the agent works; what changes is the newest step or two of the newest turn.
//
// The ledger keeps, for each turn, the revision at which its own fields last changed and the revision at which each
// of its steps last changed, compared as JSON. `since(rev)` gives the turns with anything newer: their fields when
// those changed, their number of steps, and the steps that changed, by index. The window puts them in place
// (`applyPatch` in `seed/lib/turns.js`); turns that did not change are not sent and keep what the window drew.
import { randomBytes } from "node:crypto";

/** This run of the brain. Revisions start again at 1 in the next one, so a revision of another run means nothing. */
export const EPOCH = randomBytes(6).toString("hex");

type Turn = { readonly steps: readonly unknown[] } & Record<string, unknown>;
/** What a chat's view is made of, as far as the ledger is concerned: turns of steps, and fields beside them. */
export type Viewed = { readonly turns: readonly Turn[] } & Record<string, unknown>;

/** A turn that changed: its place, its fields without its steps when they changed, how many steps it has, and those that changed. */
export type TurnPatch = { at: number; head?: Record<string, unknown>; length: number; steps: [number, unknown][] };
/**
 * What changed since `since`: the fields beside the turns (always, they are small), how many turns there are and those
 * that changed. `full` when `since` was not of this run or ahead of it: the window starts from no turns.
 */
export type Patch = { epoch: string; rev: number; full: boolean; length: number; fields: Record<string, unknown>; turns: TurnPatch[] };

const headOf = (turn: Turn): Record<string, unknown> => {
	const { steps: _steps, ...head } = turn;
	return head;
};
const fieldsOf = (view: Viewed): Record<string, unknown> => {
	const { turns: _turns, ...fields } = view;
	return fields;
};

export class Ledger {
	private view: Viewed = { turns: [] };
	private rev = 0;
	private fields = "";
	private heads: string[] = [];
	private headAt: number[] = [];
	private steps: string[][] = [];
	private stepAt: number[][] = [];
	/** When each turn's number of steps last changed: steps taken off its end change no step that is left. */
	private lengthAt: number[] = [];

	/** Takes the view as of `rev` and says whether anything in it changed. `rev` only grows. */
	update(view: Viewed, rev: number): boolean {
		let changed = false;
		const fields = JSON.stringify(fieldsOf(view));
		if (fields !== this.fields) ((this.fields = fields), (changed = true));
		if (view.turns.length !== this.heads.length) changed = true;
		this.heads.length = this.headAt.length = this.steps.length = this.stepAt.length = this.lengthAt.length = view.turns.length;
		view.turns.forEach((turn, i) => {
			const head = JSON.stringify(headOf(turn));
			if (head !== this.heads[i]) ((this.heads[i] = head), (this.headAt[i] = rev), (changed = true));
			const steps = (this.steps[i] ??= []);
			const at = (this.stepAt[i] ??= []);
			if (turn.steps.length !== steps.length || this.lengthAt[i] === undefined) ((this.lengthAt[i] = rev), (changed = true));
			steps.length = at.length = turn.steps.length;
			turn.steps.forEach((step, j) => {
				const json = JSON.stringify(step);
				if (json !== steps[j]) ((steps[j] = json), (at[j] = rev), (changed = true));
			});
		});
		this.view = view;
		if (changed) this.rev = rev;
		return changed;
	}

	/** What changed after `since`, a revision of the run `epoch`; everything when that is not this run's. */
	since(since: number, epoch: string | undefined): Patch {
		const full = epoch !== EPOCH || since > this.rev || since <= 0;
		const after = full ? 0 : since;
		const turns: TurnPatch[] = [];
		this.view.turns.forEach((turn, i) => {
			const at = this.stepAt[i] ?? [];
			const changed: [number, unknown][] = [];
			at.forEach((rev, j) => {
				if (rev > after) changed.push([j, turn.steps[j]]);
			});
			const headChanged = (this.headAt[i] ?? 0) > after;
			if (headChanged || changed.length > 0 || (this.lengthAt[i] ?? 0) > after)
				turns.push({ at: i, ...(headChanged ? { head: headOf(turn) } : {}), length: turn.steps.length, steps: changed });
		});
		return { epoch: EPOCH, rev: this.rev, full, length: this.view.turns.length, fields: fieldsOf(this.view), turns };
	}
}
