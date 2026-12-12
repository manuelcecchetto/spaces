// Development only: a model that works without a provider, so a long turn can be watched in a test window again
// and again. With `SPACES_DEV_MODEL` set, the brain has the model `spaces-dev/synthetic`. A message such as
// "synthetic 200 3000" makes it work for 200 steps (thinking as long as `SPACES_DEV_THINK` says, see `thinking`), each some thinking, a sentence and a command whose output is
// about 3000 characters, streamed at a few hundred tokens a second, and then answer. "synthetic pictures" reads a
// picture of the app (its result is a picture) and answers with pictures in its text: two on their own line, one in
// the middle of a sentence. "synthetic links <space>" answers with a link to that space. "synthetic files <path>…" answers with a link to each file. "synthetic blocks" answers with what answer.js draws (file and space rows, stats, charts, a diagram). "synthetic math" answers with formulas (math.js). "synthetic read <path>" reads that file and answers. "synthetic tool <name> {json}" calls any tool once. "synthetic fail <error>" fails on "synthetic" and answers on "synthetic-2". "synthetic compact 12 20000" works
// like "synthetic 12 20000" and calls `compact_context` halfway (`context-gc.ts`); as the summarizer of a compaction it
// answers with a summary that repeats the checkpoint's "Completed phase" line, so a check can see the instructions
// arrived. Anything else is answered at once. The commands are `seq`, run by the agent's own bash tool in the space's
// folder.
import { fauxAssistantMessage, fauxProvider, fauxText, fauxThinking, fauxToolCall, type FauxResponseFactory } from "@earendil-works/pi-ai";
import type { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { join } from "node:path";
import { LIVE } from "./home.ts";

/**
 * A step's thinking. With `SPACES_DEV_THINK=<n>` it is n paragraphs of markdown with inline code, as a real model's
 * long thinking is, and every 20th step ten times as long: the conversation that made scrolling slow held 191 of
 * them, 508,000 characters in all, the longest 22,000 (2026-11-19).
 */
function thinking(step: number, steps: number): string {
	const paragraphs = Number(process.env.SPACES_DEV_THINK) || 0;
	if (paragraphs === 0) return `Step ${step} of ${steps}: checking the next part, then running a command to see its output.`;
	return Array.from(
		{ length: step % 20 === 0 ? paragraphs * 10 : paragraphs },
		(_, k) =>
			`I'm checking whether \`state()\` in step ${step} still parses the \`:via:\` marker once \`fileIdOfTag\` appends it (${k}), and whether \`verifyMany\` should throw \`content_restricted\` when the reader is someone other than the owner, so a held copy only counts as owned when the sharing path is unchanged and the \`sharePointTree\` read goes through \`ProjectFolders.checkLinked\`.`,
	).join("\n\n");
}

/** Registers the model when `SPACES_DEV_MODEL` is set. */
export function loadDevModel(models: ModelRuntime): void {
	if (!process.env.SPACES_DEV_MODEL) return;
	const handle = fauxProvider({
		provider: "spaces-dev",
		// Two, so switching models (also in the middle of a run) can be tried; both answer the same way.
		models: [
			{ id: "synthetic", name: "Synthetic (development)", reasoning: true, contextWindow: 1_000_000 },
			{ id: "synthetic-2", name: "Synthetic 2 (development)", reasoning: true, contextWindow: 500_000 },
		],
		tokensPerSecond: Number(process.env.SPACES_DEV_MODEL_SPEED) || 400,
	});
	const respond: FauxResponseFactory = (context, _options, _state, model) => {
		// Endless: each answer queues the next.
		handle.appendResponses([respond]);
		const messages = context.messages;
		const words = (message: (typeof messages)[number] | undefined): string =>
			message === undefined
				? ""
				: typeof message.content === "string"
					? message.content
					: message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
		if (messages.some((message) => (message.role as string) === "system" && words(message).startsWith("You are a context summarization assistant"))) {
			const source = words(messages.at(-1));
			const phase = /^Completed phase: (.*)$/m.exec(source)?.[1] ?? "none given";
			const request = /synthetic compact \d+(?: \d+)?/.exec(source)?.[0] ?? "";
			const last = Math.max(0, ...[...source.matchAll(/Step (\d+)\./g)].map((match) => Number(match[1])));
			return fauxAssistantMessage(fauxText(`## Goal\nRequest: ${request}\n\n## Progress\nStep ${last}. was the last.\nCompleted phase: ${phase}`));
		}
		const asked = messages.findLastIndex((message) => message.role === "user");
		const said = asked < 0 ? undefined : messages[asked];
		const text =
			said === undefined ? "" : typeof said.content === "string" ? said.content : said.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");
		// A compacting run counts its progress from what it wrote ("Step N."), which a summary keeps when it replaces the
		// messages, and finds its request in the summary once the person's message is summarized away.
		const all = messages.map(words).join("\n");
		const compacting = /synthetic\s+compact\s/.test(text) || /Request: synthetic compact/.test(text);
		if (compacting) {
			const [, total = "0", length = "1500"] = /synthetic compact (\d+)(?: (\d+))?/.exec(all) ?? [];
			const reached = Math.max(0, ...[...all.matchAll(/Step (\d+)\./g)].map((match) => Number(match[1])));
			const tidied = /Completed phase:/.test(all) || messages.some((message) => message.role === "assistant" && message.content.some((part) => part.type === "toolCall" && part.name === "compact_context"));
			const middle = Math.floor(Number(total) / 2);
			if (!tidied && reached === middle)
				return fauxAssistantMessage(
					[
						fauxText("The first half is done; tidying the context before the second."),
						fauxToolCall("compact_context", {
							completed_phase: `first ${middle} synthetic steps, every command ran`,
							next_focus: "the remaining synthetic steps",
							keep: ["each step runs seq in the space folder"],
							verification: [`${middle} commands finished`],
						}),
					],
					{ stopReason: "toolUse" },
				);
			if (reached < Number(total)) {
				const lines = Math.max(1, Math.round(Number(length) / 5));
				return fauxAssistantMessage(
					[fauxText(`Step ${reached + 1}. Part ${reached + 1} of ${total}; the command prints ${lines} lines.`), fauxToolCall("bash", { command: `seq 1 ${lines}` })],
					{ stopReason: "toolUse" },
				);
			}
			return fauxAssistantMessage(fauxText(`Done after ${total} steps, with the context tidied halfway.`));
		}
		const [, steps = "0", size = "1500"] = /synthetic\s+(\d+)(?:\s+(\d+))?/.exec(text) ?? [];
		const done = messages.slice(asked + 1).filter((message) => message.role === "assistant").length;
		// A fresh synthetic turn can demonstrate consumption of a separately selected observation.
		const increment = /^synthetic increment (\d{1,8})$/.exec(text);
		if (increment) return fauxAssistantMessage(fauxText(`Next: ${Number(increment[1]) + 1}`));
		const reading = /synthetic\s+read\s+(\S+)/.exec(text)?.[1];
		if (reading !== undefined)
			return done === 0
				? fauxAssistantMessage([fauxToolCall("read", { path: reading })], { stopReason: "toolUse" })
				: fauxAssistantMessage(fauxText(`Read ${reading}.`));
		// "synthetic fail <words>" fails on the model "synthetic" with those words as the provider's error (a usage limit
		// is not retried, a 503 is) and answers on any other, to try what moves a conversation after a failure.
		const failing = /synthetic\s+fail\s+(.+)/s.exec(text)?.[1];
		if (failing !== undefined)
			return model.id === "synthetic"
				? fauxAssistantMessage([], { stopReason: "error", errorMessage: failing.trim() })
				: fauxAssistantMessage(fauxText(`Answered on ${model.id}.`));
		// "synthetic tool <name> {json}" calls that tool once with those arguments and answers with what came back.
		const calling = /synthetic\s+tool\s+(\S+)(?:\s+(\{.*\}))?/s.exec(text);
		if (calling?.[1] !== undefined) {
			if (done === 0) return fauxAssistantMessage([fauxToolCall(calling[1], JSON.parse(calling[2] ?? "{}"))], { stopReason: "toolUse" });
			const result = messages.at(-1);
			const said = result?.role === "toolResult" ? result.content.map((part) => (part.type === "text" ? part.text : "")).join("") : "";
			return fauxAssistantMessage(fauxText(`The tool answered: ${said}`));
		}
		// "synthetic files <path> <path>…" answers with a markdown link to each file, as an answer citing documents does.
		const filing = /synthetic\s+files\s+(.+)/s.exec(text)?.[1];
		if (filing !== undefined)
			return fauxAssistantMessage(fauxText(filing.trim().split(/\s+/).map((path) => `- [${path.split("/").pop()}](${path})`).join("\n")));
		const linking = /synthetic\s+links\s+(\S+)/.exec(text)?.[1];
		if (linking !== undefined) return fauxAssistantMessage(fauxText(`Open [the space](space:${linking}), or [a page](https://example.com).`));
		if (/synthetic\s+math/.test(text)) {
			// What math.js draws: formulas in a sentence and on their own, in a list, a heading and a fenced block,
			// money that must stay words, code that must stay code, and TeX that cannot be read.
			return fauxAssistantMessage(
				fauxText(
					[
						"## The Gaussian integral",
						"",
						"For $a > 0$ the integral of $e^{-ax^2}$ over $\\mathbb{R}$ is",
						"",
						"$$\\int_{-\\infty}^{\\infty} e^{-ax^2}\\,dx = \\sqrt{\\frac{\\pi}{a}}$$",
						"",
						"so with **$a = 1$** it is $\\sqrt{\\pi} \\approx 1.772$. It cost $5 or $10, and `$PATH` stays code.",
						"",
						"- Euler: \\(e^{i\\pi} + 1 = 0\\)",
						"- A matrix: $\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}$, whose determinant is $ad - bc$",
						"- Not TeX: $\\frac{1}{$",
						"",
						"\\begin{align} f(x) &= \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(0)}{n!} x^n \\\\ &= f(0) + f'(0)\\,x + \\cdots \\end{align}",
						"",
						"```latex",
						"\\left\\{ \\begin{array}{ll} x^2 & x \\ge 0 \\\\ -x & x < 0 \\end{array} \\right.",
						"```",
						"",
						"A paragraph with no maths stays plain markdown, with a [link](https://example.com).",
					].join("\n"),
				),
			);
		}
		if (/synthetic\s+blocks/.test(text)) {
			// What answer.js draws itself: file and space rows, a figure strip, both charts and a diagram.
			const docs = join(LIVE, "prompts");
			return fauxAssistantMessage(
				fauxText(
					[
						"**Sources**",
						"",
						`- [app.md](${join(docs, "app.md")}): the guide`,
						`- [role.md](${join(docs, "role.md")}) and [DESIGN.md](${join(LIVE, "DESIGN.md")}): who the agent is, and the design`,
						`- Folders: [prompts](${docs})`,
						"- [Reading](space:reading): a space",
						"",
						`A sentence with [a file](${join(docs, "app.md")}) in it stays a sentence.`,
						"",
						"```stats",
						'{ "items": [{ "label": "Users", "value": "1,240", "delta": "+12%" }, { "label": "Cost", "value": "$1,065", "delta": "-8%" }] }',
						"```",
						"",
						"```chart",
						'{ "title": "Cost per week", "unit": "$", "data": [["W1", 120], ["W2", 300], ["W3", 210]] }',
						"```",
						"",
						"```chart",
						'{ "title": "Runs per day", "kind": "columns", "data": [["Mon", 12], ["Tue", 30], ["Wed", 22], ["Thu", 41]] }',
						"```",
						"",
						"```mermaid",
						"stateDiagram-v2",
						"  direction LR",
						"  [*] --> Cart",
						"  Cart --> Paying : pay",
						"  Paying --> Paid",
						"  Paying --> Failed : card declined",
						"  class Paid ok",
						"  class Failed bad",
						"```",
					].join("\n"),
				),
			);
		}
		if (/synthetic\s+pictures/.test(text)) {
			const art = (name: string) => join(LIVE, "assets", "onboarding", "diary", name);
			if (done === 0) return fauxAssistantMessage([fauxText("Reading the picture."), fauxToolCall("read", { path: art("cake.png") })], { stopReason: "toolUse" });
			return fauxAssistantMessage(
				fauxText(
					`Here are two pictures side by side:\n\n![Peonies](${art("peonies.png")}) ![Picnic](${art("picnic.png")})\n\nAnd one alone:\n\n![Cake](${art("cake.png")})\n\nOne in a sentence, ![the app](${join(LIVE, "assets", "spaces.png")}), comes after the text. A web one stays text: ![web](https://example.com/a.png).`,
				),
			);
		}
		if (done < Number(steps)) {
			const lines = Math.max(1, Math.round(Number(size) / 5));
			return fauxAssistantMessage(
				[
					fauxThinking(thinking(done + 1, Number(steps))),
					fauxText(`Step ${done + 1}. Looking at part ${done + 1} of the work; the command below prints ${lines} lines.`),
					fauxToolCall("bash", { command: `seq 1 ${lines}` }),
				],
				{ stopReason: "toolUse" },
			);
		}
		return fauxAssistantMessage(
			fauxText(
				`Done after ${steps} steps.\n\n- **First:** every step ran a command.\n- **Second:** the outputs were about ${size} characters each.\n\nNothing else to do.`,
			),
		);
	};
	handle.setResponses([respond]);
	models.registerNativeProvider(handle.provider as Parameters<ModelRuntime["registerNativeProvider"]>[0]);
}
