// A frame has only its assigned input, the published knowledge and its own history.
// A child consumes the parent's remaining allowance, not a fresh grant. No tools or RPC.
import { isolate } from './isolate.ts';
import { tag } from './protocol.ts';
import { exact, bound, requireSetup as check, type Offer } from './setup-contract.ts';

type Reply = { kind: 'ask' | 'child'; role: string; text: string; answer: string };
export async function play(
	{ offer, source, knowledge }: { offer: Offer; source: string; knowledge: string }, input: string,
	live: () => void, child: () => void, ask: (prompt: string) => Promise<string>,
) {
	let turns = 0, children = 0;
	async function frame(id: number, role: string, text: string, depth: number, end: number): Promise<string> {
		const history: Reply[] = [];
		for (;;) {
			live();
			const input = { id, role, text, history, knowledge, depth, remaining:end-turns };
			const step = JSON.parse(await isolate({ job:source, input, files:{} }));
			live();
			const next = exact(step.text,8000);
			if (step.kind === 'finish') return next;
			if (step.kind === 'ask') {
				check(Object.keys(step).length === 2 && turns < end);
				turns++;
				history.push({ kind:'ask', role, text:next, answer:exact(await ask(next),8000) });
			} else {
				check(step.kind === 'child' && Object.keys(step).length === 4 && depth < offer.depth && children < offer.children);
				const name = tag(step.role), limit = bound(step.turns,0,end-turns);
				child();
				const answer = await frame(++children,name,next,depth+1,turns+limit);
				history.push({ kind:'child', role:name, text:next, answer });
			}
		}
	}
	return frame(0,'root',input,0,offer.turns);
}
