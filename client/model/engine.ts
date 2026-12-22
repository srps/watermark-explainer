// Loads the language model into the page and writes takes with it, for readers
// who would rather not use the server. There is one engine per page: the model
// is 106 MB and every view shares it.
import { Wllama, type LoadModelParams } from "@wllama/wllama";
import wasmUrl from "@wllama/wllama/esm/wasm/wllama.wasm?url";
import compatWasmUrl from "@wllama/wllama-compat/wasm/wllama.wasm?url";
import { useEffect, useState } from "preact/hooks";
import type { RunName, TakeSettings } from "../../shared/take.ts";
import type { StepResult } from "../../shared/watermark.ts";
import { loadTokenizer } from "./loadTokenizer.ts";
import { oddsRequest, write, type Model } from "../../shared/writer.ts";

/** Where the model file is hosted. Without it, takes are written on the server only. */
const MODEL_URL: string = import.meta.env.VITE_MODEL_URL ?? "";
export const CAN_RUN_HERE = MODEL_URL !== "";
export const MODEL_MEGABYTES = 106;

export type EngineState =
  | { status: "idle" }
  | { status: "loading"; progress: number }
  | { status: "ready"; threads: number }
  | { status: "failed"; reason: string };

let state: EngineState = { status: "idle" };
const listeners = new Set<(state: EngineState) => void>();

function setState(next: EngineState) {
  state = next;
  listeners.forEach((listener) => listener(next));
}

export function useEngineState(): EngineState {
  const [current, setCurrent] = useState(state);
  useEffect(() => {
    setCurrent(state);
    listeners.add(setCurrent);
    return () => void listeners.delete(setCurrent);
  }, []);
  return current;
}

const wllama = new Wllama({ default: wasmUrl }, { suppressNativeLog: true });
wllama.setCompat({ wasm: compatWasmUrl });

/** True when an earlier visit already stored the model on this device. */
export async function isModelCached(): Promise<boolean> {
  if (!CAN_RUN_HERE) return false;
  return wllama.modelManager.getModels().then(
    (models) => models.some((model) => model.url === MODEL_URL),
    () => false
  );
}

let loading: Promise<Model> | null = null;

/** Load the model once. A failed load can be tried again. */
export function loadEngine(): Promise<Model> {
  loading ??= load().catch((error: unknown) => {
    loading = null;
    setState({ status: "failed", reason: error instanceof Error ? error.message : String(error) });
    throw error;
  });
  return loading;
}

async function load(): Promise<Model> {
  setState({ status: "loading", progress: 0 });
  const params: LoadModelParams = {
    n_ctx: 2 * 1024,
    n_parallel: 2,
    n_gpu_layers: 0,
    // Four threads is where llama.cpp stops gaining on a model this small.
    n_threads: Math.max(1, Math.min(4, Math.floor(navigator.hardwareConcurrency / 2)))
  };
  const [tokenizer] = await Promise.all([
    loadTokenizer(),
    wllama.loadModelFromUrl(MODEL_URL, {
      ...params,
      progressCallback: ({ loaded, total }) => setState({ status: "loading", progress: total ? loaded / total : 0 })
    })
  ]);
  const odds = oddsRequest(tokenizer, 0);
  setState({ status: "ready", threads: wllama.getNumThreads() });

  return {
    async next(slot, ids, count) {
      const request = { ...odds, n_probs: count, logprobs: count, prompt: ids, max_tokens: 1, id_slot: slot, cache_prompt: true };
      // wllama forwards the request to llama.cpp, which takes token IDs as a
      // prompt and returns them with the odds. Its types describe neither.
      const response = (await wllama.createCompletion(request as never)) as unknown as {
        choices: { logprobs: { content: { top_logprobs: { id: number; logprob: number }[] }[] } }[];
      };
      return response.choices[0].logprobs.content[0].top_logprobs.map(({ id, logprob }) => ({
        id,
        logprob,
        text: tokenizer.decode([id])
      }));
    }
  };
}

// llama.cpp works on one request at a time, so takes queue behind each other.
let last: Promise<unknown> = Promise.resolve();

/** Write a take on this device. Steps arrive alternately from both runs, so the page can
 * show them side by side. */
export async function writeHere(
  settings: TakeSettings,
  onStep: (run: RunName, step: StepResult) => Promise<void> | void,
  signal: AbortSignal,
  runs: RunName[]
): Promise<void> {
  const previous = last;
  let finish = () => {};
  last = new Promise<void>((resolve) => (finish = resolve));
  try {
    const [model, tokenizer] = await Promise.all([loadEngine(), loadTokenizer(), previous]);
    const prompt = tokenizer.chatPrompt(settings.prompt);
    const active = runs.map((run) => ({
      run,
      steps: write(model, { ...settings, prompt, watermark: run === "marked", slot: run === "marked" ? 0 : 1 })
    }));
    while (active.length > 0 && !signal.aborted) {
      for (const writer of [...active]) {
        const { done, value } = await writer.steps.next();
        if (signal.aborted) return;
        if (done) active.splice(active.indexOf(writer), 1);
        else await onStep(writer.run, value);
      }
    }
  } finally {
    finish();
  }
}
