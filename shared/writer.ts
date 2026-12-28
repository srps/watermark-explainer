// Turns a language model into a watermarked (or plain) writer. The model
// supplies the odds for the next token; the sampler in shared/ picks one; the
// pick is appended and the model is asked again.
import { makeRng } from "./synthid.ts";
import { WatermarkSampler, type BaseCandidate, type StepResult } from "./watermark.ts";
import type { ModelTokenizer } from "./tokenizer.ts";

export interface NextToken {
  id: number;
  text: string;
  logprob: number;
}

/** Anything that can continue a token sequence. `slot` names an independent
 * text, so a backend can keep one cache per text. */
export interface Model {
  next(slot: number, ids: number[], count: number, signal?: AbortSignal): Promise<NextToken[]>;
}

export interface WriteOptions {
  prompt: number[];
  key: string;
  watermark: boolean;
  temperature: number;
  seed: number;
  slot: number;
  /** Stops the model in the middle of a step. */
  signal?: AbortSignal;
}

export const TOP_K = 40;
export const MAX_TOKENS = 200;
/** Leaves room for the reply in the model's context window. */
export const MAX_PROMPT_CHARACTERS = 1500;
/** `<|endoftext|>` and `<|im_end|>` in the shipped vocabulary. */
const END_TOKENS = new Set([2, 4]);
/** Rarer candidates than this are dropped. They would almost never be drawn. */
const MIN_PROBABILITY = 1e-4;

/**
 * llama.cpp settings that return the odds for the next token. It insists on
 * sampling a token too, and drops the odds when that token ends the text or
 * is half a character, so its pick is pinned to "a" and ignored. The odds are
 * read before the pin is applied.
 */
export function oddsRequest(tokenizer: ModelTokenizer, count: number) {
  const [pin] = tokenizer.encode("a");
  return { n_probs: count, top_k: 1, logit_bias: [[pin.id, 1000] as [number, number]] };
}

export async function* write(model: Model, options: WriteOptions): AsyncGenerator<StepResult> {
  yield* writeWith(model, options, new WatermarkSampler({ ...options, rng: makeRng(options.seed) }));
}

/** Writes with any sampler that picks a token from the model's odds. */
export async function* writeWith<Step extends { chosenId: number }>(
  model: Model,
  options: Pick<WriteOptions, "prompt" | "temperature" | "slot" | "signal">,
  sampler: { step(base: BaseCandidate[]): Step }
): AsyncGenerator<Step> {
  const ids = [...options.prompt];
  for (let i = 0; i < MAX_TOKENS; i++) {
    const step = sampler.step(candidates(await model.next(options.slot, ids, TOP_K, options.signal), options.temperature));
    if (END_TOKENS.has(step.chosenId)) return;
    ids.push(step.chosenId);
    yield step;
  }
}

/** The model's odds after temperature, most likely first. */
function candidates(next: NextToken[], temperature: number): BaseCandidate[] {
  const top = Math.max(...next.map((token) => token.logprob));
  const weighted = next.map(({ id, text, logprob }) => ({
    id,
    text: END_TOKENS.has(id) ? "[end]" : text,
    prob: Math.exp((logprob - top) / temperature)
  }));
  const total = weighted.reduce((sum, c) => sum + c.prob, 0);
  const kept = weighted.filter((c) => c.prob / total >= MIN_PROBABILITY).sort((a, b) => b.prob - a.prob);
  const keptTotal = kept.reduce((sum, c) => sum + c.prob, 0);
  // Rounded before sampling, so odds sent as text replay to the same picks.
  return kept.map((c) => ({ ...c, prob: Number((c.prob / keptTotal).toPrecision(5)) }));
}
