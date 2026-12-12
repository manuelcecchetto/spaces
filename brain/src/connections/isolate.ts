// A worker per evaluation is deliberate. Neither a blocked guest nor a rejected promise survives the deadline.
import { Worker } from "node:worker_threads";
let running = 0;
// Shared by every caller, including hosted loops, views and local activations.
export const hasEvaluationCapacity = () => running < 4;
export async function isolate(input: unknown): Promise<string> {
	if (!hasEvaluationCapacity()) throw Error("All evaluation slots are busy");
	const worker = new Worker(new URL("./guest.ts", import.meta.url), {
		workerData: input,
		env: {},
		execArgv: [],
		resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 3 },
	});
	running++;
	try {
		return await new Promise<string>((resolve, reject) => {
			const fail = () => reject(Error("Unsupported view or evaluation limit exceeded"));
			const timer = setTimeout(fail, 1800);
			worker.once("message", (v) => {
				clearTimeout(timer);
				if (typeof v === "string" && v.length <= 400000) resolve(v);
				else fail();
			});
			worker.once("error", fail);
			worker.once("exit", () => {
				clearTimeout(timer);
				fail();
			});
		});
	} finally {
		await worker.terminate();
		running--;
	}
}
