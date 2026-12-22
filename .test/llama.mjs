// Runs the shipped model file with a local `llama-server`, for the scripts
// that measure or record the real model outside a browser.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { startEngine } from "../server/engine.ts";
import { ModelTokenizer } from "../shared/tokenizer.ts";

const file = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

export const tokenizer = new ModelTokenizer(JSON.parse(readFileSync(file("public/model/tokenizer.json"), "utf8")));

/** Start the server, run `work` with a model, and always stop the server. */
export async function withModel(slots, work) {
  const engine = await startEngine({
    binary: "llama-server", model: file("model/lfm2.5-230m-english-q4.gguf"), tokenizer, slots, context: 512, args: ["-ngl", "99"]
  });
  try {
    return await work(engine);
  } finally {
    engine.stop();
  }
}
