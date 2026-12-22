// Runs the model with llama.cpp's own server, as a child process that only
// this process can reach.
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { createServer } from "node:net";
import { dirname } from "node:path";
import type { ModelTokenizer } from "../shared/tokenizer.ts";
import { oddsRequest, type Model } from "../shared/writer.ts";

export interface EngineOptions {
  binary: string;
  model: string;
  tokenizer: ModelTokenizer;
  /** Texts written at the same time, and the tokens each may hold. */
  slots: number;
  context: number;
  args?: string[];
}

export interface Engine extends Model {
  /** Processor time used so far. Linux only, 0 elsewhere. */
  processorSeconds(): number;
  stop(): void;
  /** Settles when the process ends for any reason. */
  stopped: Promise<void>;
}

const START_TIMEOUT_MS = 20_000;
/** Units per second in /proc on every Linux that Vercel runs. */
const CLOCK_TICKS = 100;

export async function startEngine({ binary, model, tokenizer, slots, context, args = [] }: EngineOptions): Promise<Engine> {
  const port = await freePort();
  const child = spawn(binary, [
    "-m", model, "--host", "127.0.0.1", "--port", String(port),
    "-np", String(slots), "-c", String(slots * context), "--no-webui", ...args
  ], {
    stdio: "ignore",
    // The shipped libraries sit beside the binary. It gets no other settings,
    // so the counter's password stays in this process.
    env: { PATH: process.env.PATH, HOME: process.env.HOME, LD_LIBRARY_PATH: dirname(binary) }
  });
  let running = true;
  const stopped = new Promise<void>((resolve) => {
    const end = () => { running = false; resolve(); };
    child.once("error", end);
    child.once("exit", end);
  });

  const url = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (!(await fetch(`${url}/health`).then((r) => r.ok, () => false))) {
    if (!running || Date.now() > deadline) {
      child.kill();
      throw new Error("the model did not start");
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }

  return {
    stopped,
    processorSeconds() {
      try {
        // The name in the second field may hold spaces, so count from its end.
        const fields = readFileSync(`/proc/${child.pid}/stat`, "utf8").split(") ").at(-1)!.split(" ");
        return (Number(fields[11]) + Number(fields[12])) / CLOCK_TICKS;
      } catch {
        return 0;
      }
    },
    stop: () => void child.kill(),
    async next(slot, ids, count, signal) {
      const response = await fetch(`${url}/completion`, {
        method: "POST",
        signal,
        body: JSON.stringify({ prompt: ids, ...oddsRequest(tokenizer, count), n_predict: 1, id_slot: slot, cache_prompt: true })
      });
      if (!response.ok) throw new Error(`the model answered HTTP ${response.status}`);
      const { completion_probabilities: [step] } = (await response.json()) as {
        completion_probabilities: { top_logprobs: { id: number; logprob: number }[] }[];
      };
      return step.top_logprobs.map(({ id, logprob }) => ({ id, logprob, text: tokenizer.decode([id]) }));
    }
  };
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address() as { port: number };
      probe.close(() => resolve(port));
    });
  });
}
