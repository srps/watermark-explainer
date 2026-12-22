// Puts the live writer together from the environment it runs in.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ModelTokenizer } from "../shared/tokenizer.ts";
import { startEngine, type Engine } from "./engine.ts";
import { CONTEXT, createHandler, SECONDS_PER_RUN } from "./handler.ts";
import { closedLimits, memoryLimits, redisLimits, type Limits, type LimitSettings } from "./limits.ts";

const number = (name: string, fallback: number) => {
  const value = Number(process.env[name] ?? fallback);
  return Number.isFinite(value) && value >= 0 ? value : fallback;
};

function chooseLimits(): Limits {
  const settings: LimitSettings = {
    // 31 such days come to 3.4 of the 4 processor hours in Vercel's free plan.
    secondsPerDay: number("LIVE_SECONDS_PER_DAY", 400),
    runsPerVisitorPerHour: number("LIVE_RUNS_PER_VISITOR", 10),
    secondsPerRun: SECONDS_PER_RUN
  };
  const url = process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return redisLimits(url, token, settings);
  return process.env.VERCEL ? closedLimits : memoryLimits(settings);
}

export function createLiveWriter(keepAlive?: (work: Promise<unknown>) => void) {
  const file = (path: string) => join(process.cwd(), path);
  const shipped = file("model/bin/llama-server");
  const tokenizer = new ModelTokenizer(JSON.parse(readFileSync(file("public/model/tokenizer.json"), "utf8")));
  const threads = String(number("LIVE_THREADS", 1));
  let starting: Promise<Engine> | null = null;
  let running: Engine | null = null;

  const model = () => {
    starting ??= startEngine({
      binary: process.platform === "linux" && existsSync(shipped) ? shipped : "llama-server",
      model: file("model/lfm2.5-230m-english-q4.gguf"),
      tokenizer, slots: 2, context: CONTEXT,
      args: ["-t", threads, "-tb", threads, "-ngl", "0", "--no-warmup", "--cache-ram", "0"]
    }).then((engine) => {
      running = engine;
      void engine.stopped.then(() => { starting = running = null; });
      return engine;
    }, (error: unknown) => {
      starting = null;
      throw error;
    });
    return starting;
  };

  return {
    handle: createHandler({
      tokenizer, model, keepAlive,
      limits: chooseLimits(),
      processorSeconds: () => {
        const { user, system } = process.cpuUsage();
        return (user + system) / 1e6 + (running?.processorSeconds() ?? 0);
      }
    }),
    stop: () => running?.stop()
  };
}
