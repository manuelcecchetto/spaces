// finish: a long task runs to its end. A conversation whose space holds a task (`<space>/task`, "A space for a long
// task" in prompts/app.md) does not end its run while that task says "working": when the agent answers, the run goes
// on with a message saying the task is not done and what done means. The agent ends it by setting the task's status:
// "done", "failed" after a real attempt, or "waiting" when it needs the person. Without it, a run stopped at "CI is
// running, the space follows it" and left the waiting, the failures and the review comments to the person.
//
// After TRIES answers in a row that left the task as it was, the run ends. The person's Stop ends it at once. Change
// what done means, the number of tries, or delete this file to let every run end when the agent answers.

/** How many answers in a row may leave a working task unchanged before the run ends anyway. */
const TRIES = 3;

export default function (brain) {
  /** Answers in a row that left a conversation's task as it was, with the task's state then. */
  const unchanged = new Map();

  brain.onYield(async ({ chat, space }) => {
    const task = space === null ? null : await brain.call("data.get", { key: `${space}/task` });
    if (task === null || typeof task !== "object" || Array.isArray(task) || task.status !== "working") {
      unchanged.delete(chat);
      return undefined;
    }
    // A second chat in this space may be answering a question, not running the task.
    const owner = await brain.call("data.about", { key: `${space}/task` });
    if (owner?.by !== `agent:${chat}`) {
      unchanged.delete(chat);
      return undefined;
    }
    const state = JSON.stringify(task);
    const before = unchanged.get(chat);
    const count = before !== undefined && before.state === state ? before.count + 1 : 1;
    unchanged.set(chat, { state, count });
    if (count > TRIES) {
      unchanged.delete(chat);
      console.error(`the task of ${space} still says working after ${TRIES} answers that changed nothing; the run ends`);
      return undefined;
    }
    const title = typeof task.title === "string" ? ` "${task.title}"` : "";
    const now = typeof task.now === "string" ? ` ("${task.now}")` : "";
    return (
      `The task${title} in the space "${space}" still says it is working${now}, so it is not done. Carry on until it is: ` +
      `when its goal is met (for a pull request: CI green on its newest commit, every review comment answered and its ` +
      `thread resolved, the review bots run again on the fix), set its status to "done" with the result. Wait for what ` +
      `runs outside yourself, with a deadline: run the command that watches it (\`gh pr checks <n> --watch --fail-fast\`, ` +
      `\`gh run watch\`) with the bash tool's \`timeout\` (seconds; macOS has no \`timeout\` command) and read how it ended; ` +
      `when it fails, read why, fix it, push, and watch again. If something outside you blocks it, or it needs the ` +
      `person's decision, set the status to "waiting" (or "failed" after a real attempt) with what is needed, and say so. ` +
      `Do not end your turn while it says working.`
    );
  });
}
