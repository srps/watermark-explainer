// POST /api/write: writes a take and streams the model's odds, one JSON line
// per token. The browser replays them through the same sampler. Prompts are
// neither logged nor stored.
import type { LiveLine, Refusal, RunName, TakeSettings } from "../shared/take.ts";
import type { ModelTokenizer } from "../shared/tokenizer.ts";
import { MAX_PROMPT_CHARACTERS, MAX_TOKENS, write, type Model } from "../shared/writer.ts";
import type { Admission, Limits } from "./limits.ts";

export const CONTEXT = 1024;
/** Longer runs are cut short, so no run costs more than it reserved. */
export const SECONDS_PER_RUN = 30;
const MAX_KEY_CHARACTERS = 200;
const MAX_WAITING = 3;
const RUNS: RunName[] = ["marked", "plain"];

const STATUS: Record<Refusal, number> = { invalid: 400, visitor: 429, budget: 503, busy: 503, down: 503, off: 503 };
const refuse = (reason: Refusal) => Response.json({ reason }, { status: STATUS[reason], headers: { "Cache-Control": "no-store" } });

export interface HandlerOptions {
  tokenizer: ModelTokenizer;
  limits: Limits;
  /** Starts the model or returns the running one. */
  model(): Promise<Model>;
  /** Processor seconds this process and the model have used since they began. */
  processorSeconds(): number;
  /** Keeps the function running until the promise settles. */
  keepAlive?(work: Promise<unknown>): void;
  secondsPerRun?: number;
}

export function createHandler({ tokenizer, limits, model, processorSeconds, keepAlive, secondsPerRun = SECONDS_PER_RUN }: HandlerOptions): (request: Request) => Promise<Response> {
  // One take at a time: a second one would only slow the first on one core.
  let last: Promise<void> = Promise.resolve();
  let waiting = 0;
  let charged = 0;

  return async (request) => {
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if ((request.headers.get("sec-fetch-site") ?? "same-origin") !== "same-origin") return new Response(null, { status: 403 });
    const order = await readOrder(request);
    const prompt = order && tokenizer.chatPrompt(order.settings.prompt);
    if (!order || !prompt || prompt.length > CONTEXT - MAX_TOKENS) return refuse("invalid");
    if (waiting >= MAX_WAITING) return refuse("busy");

    waiting++;
    const previous = last;
    const own = Promise.withResolvers<void>();
    // A visitor who is refused leaves early, so the next one must still wait
    // for everyone before them.
    last = previous.then(() => own.promise);
    const leave = () => { waiting--; own.resolve(); };

    let admission: Admission;
    try {
      admission = await limits.admit(request.headers.get("x-real-ip") ?? "local");
    } catch (error) {
      console.error("limits:", error instanceof Error ? error.message : "failed");
      leave();
      return refuse("down");
    }
    if (admission.refused !== null) {
      leave();
      return refuse(admission.refused);
    }

    // Everything since the last charge, so starting up is paid for too.
    const { settle } = admission;
    const charge = async () => {
      const used = processorSeconds();
      const seconds = Math.max(0, used - charged);
      charged = used;
      await settle(seconds).catch(() => console.error("limits: a run kept its full reservation"));
    };
    const finished = Promise.withResolvers<void>();
    keepAlive?.(finished.promise);
    const cancelled = new AbortController();
    const send = (controller: ReadableStreamDefaultController<Uint8Array>, line: LiveLine) =>
      controller.enqueue(new TextEncoder().encode(`${JSON.stringify(line)}\n`));

    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        await previous;
        const stop = AbortSignal.any([request.signal, cancelled.signal, AbortSignal.timeout(secondsPerRun * 1000)]);
        const known = new Set<number>();
        let failed = false;
        try {
          const ready = await until(stop, model);
          await Promise.all(order.runs.map(async (run, slot) => {
            for await (const step of write(ready, { ...order.settings, prompt, watermark: run === "marked", slot, signal: stop })) {
              const fresh = step.candidates.filter(({ id }) => !known.has(id));
              fresh.forEach(({ id }) => known.add(id));
              send(controller, {
                run,
                odds: step.candidates.flatMap(({ id, baseProb }) => [id, baseProb]),
                texts: Object.fromEntries(fresh.map(({ id, text }) => [id, text]))
              });
            }
          }));
        } catch (error) {
          if (!stop.aborted) {
            // The missing last line tells the browser that the take is incomplete.
            failed = true;
            console.error("write:", error instanceof Error ? error.message : "failed");
          }
        }
        if (!failed && !cancelled.signal.aborted) send(controller, { done: true });
        await charge();
        leave();
        finished.resolve();
        if (!cancelled.signal.aborted) controller.close();
      },
      cancel: () => cancelled.abort()
    });
    return new Response(body, { headers: { "Content-Type": "application/x-ndjson; charset=utf-8", "Cache-Control": "no-store" } });
  };
}

/** Runs `work`, but stops waiting for it once the signal fires. */
function until<T>(signal: AbortSignal, work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    work().then(resolve, reject);
  });
}

async function readOrder(request: Request): Promise<{ settings: TakeSettings; runs: RunName[] } | null> {
  const body = await request.json().catch(() => null);
  if (typeof body !== "object" || body === null) return null;
  const { prompt, key, temperature, seed, runs } = body as Record<string, unknown>;
  const valid =
    typeof prompt === "string" && prompt.trim() !== "" && prompt.length <= MAX_PROMPT_CHARACTERS &&
    typeof key === "string" && key.length <= MAX_KEY_CHARACTERS &&
    typeof temperature === "number" && temperature >= 0.1 && temperature <= 1.2 &&
    typeof seed === "number" && Number.isSafeInteger(seed) &&
    Array.isArray(runs) && runs.length > 0 && runs.length <= RUNS.length && new Set(runs).size === runs.length && runs.every((run) => RUNS.includes(run));
  return valid ? { settings: { prompt, key, temperature, seed }, runs: runs as RunName[] } : null;
}
