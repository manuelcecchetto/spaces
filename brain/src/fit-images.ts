// Images that enter a conversation from a tool's result (a Cua Driver screenshot, a Paper MCP picture, code mode's
// `image()`) are fitted to the conversation model's limits before they are stored: decoded,
// turned upright, shrunk and re-encoded as `read` does with the same processor, with a note to the model
// saying what changed (so it can map coordinates back). An image within the limits passes as it is. Without it, a
// picture too large for the provider was stored and failed every later request of the conversation.
//
// It is pi-durable's own `fit-images` extension; the brain only hands it a processor. Photon (WebAssembly, in a worker
// thread that exits 30 s after its last image) is loaded when the first image arrives, not at start.
import type { Extension } from "@earendil-works/pi-durable";
import { createFitImagesExtension } from "@earendil-works/pi-durable/images/fit";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";

/** A processor that loads Photon at its first image. `load` is for tests. */
export function lazyProcessor(load: () => Promise<ImageProcessor> = async () => (await import("@earendil-works/pi-durable/images/node")).createNodePhotonImages()): ImageProcessor {
	let loading: Promise<ImageProcessor> | undefined;
	return {
		prepare: async (bytes, mimeType, limits) => {
			loading ??= load().catch((error: unknown) => {
				// A load that failed is tried again at the next image.
				loading = undefined;
				throw error;
			});
			return (await loading).prepare(bytes, mimeType, limits);
		},
	};
}

/** The `fit-images` extension with `processor`, the one `read` is given too (`agent.ts`). */
export const fitImages = (processor: ImageProcessor): Extension => createFitImagesExtension(processor);
