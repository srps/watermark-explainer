// A take is one prompt written twice from the same dice: once with the
// watermark and once without. Recorded takes store only the model's odds. The
// sampler replays them, so a recording cannot drift from the live code.
import { makeRng } from "./synthid.ts";
import { WatermarkSampler, type StepResult } from "./watermark.ts";

export interface TakeSettings {
  prompt: string;
  key: string;
  temperature: number;
  seed: number;
}

export type RunName = "marked" | "plain";

export interface Take {
  settings: TakeSettings;
  marked: StepResult[];
  plain: StepResult[];
}

export interface RecordedTake {
  settings: TakeSettings;
  /** Token ID to text. */
  texts: Record<number, string>;
  /** For each step, `[id, probability, id, probability, ...]`. */
  marked: number[][];
  plain: number[][];
}

export function replay({ settings, texts, marked, plain }: RecordedTake): Take {
  return {
    settings,
    marked: marked.map(replayer(settings, "marked", texts)),
    plain: plain.map(replayer(settings, "plain", texts))
  };
}

/** Turns one run's odds back into sampled steps, in order. */
export function replayer({ key, seed }: TakeSettings, run: RunName, texts: Record<number, string>): (odds: number[]) => StepResult {
  const sampler = new WatermarkSampler({ watermark: run === "marked", key, rng: makeRng(seed) });
  return (odds) => {
    const base = [];
    for (let i = 0; i < odds.length; i += 2) base.push({ id: odds[i], text: texts[odds[i]], prob: odds[i + 1] });
    return sampler.step(base);
  };
}

/** One line of a live take on its way from the server. `texts` holds only the
 * tokens this take has not mentioned before. */
export type LiveLine = { run: RunName; odds: number[]; texts: Record<number, string> } | { done: true };

/** Why the server will not write a take. */
export type Refusal = "invalid" | "visitor" | "budget" | "busy" | "down" | "off";

/** Where the two runs first differ, or null while they still agree. */
export function forkIndex({ marked, plain }: Pick<Take, "marked" | "plain">): number | null {
  const shared = Math.min(marked.length, plain.length);
  for (let i = 0; i < shared; i++) if (marked[i].chosenId !== plain[i].chosenId) return i;
  return null;
}

/** True when the same dice would have picked another word without the watermark. */
export function changedByWatermark(step: StepResult): boolean {
  return step.plainIndex !== step.chosenIndex;
}

const STARTS_WORD = /^[^\p{L}\p{N}'’]/u;

/** The words around one pick. A pick can be a piece of a word, so this reads
 * on to where the word ends, and starts at `from` or where that word began.
 * Empty when the pick is only spacing or punctuation. */
export function wordAt(steps: StepResult[], index: number, from = wordStart(steps, index)): string {
  if (!/[\p{L}\p{N}]/u.test(steps[index].chosenToken)) return "";
  let end = index + 1;
  while (end < steps.length && !STARTS_WORD.test(steps[end].chosenToken)) end++;
  const text = steps.slice(from, end).map((s) => s.chosenToken).join("");
  return text.trim().replace(/[^\p{L}\p{N}]+$/u, "") || text.trim();
}

/** Where the word that holds this pick begins. */
export function wordStart(steps: StepResult[], index: number): number {
  let start = index;
  while (start > 0 && !STARTS_WORD.test(steps[start].chosenToken)) start--;
  return start;
}

/** The words the two runs wrote where they split, whole. Both start at the
 * same place, so "Ray Theory" is set against "Rayzer" and not against "zer". */
export function forkWords({ marked, plain }: Pick<Take, "marked" | "plain">, fork: number): Record<RunName, string> {
  const from = Math.min(wordStart(marked, fork), wordStart(plain, fork));
  return { marked: wordAt(marked, fork, from), plain: wordAt(plain, fork, from) };
}

/** Five letters skip most words like "the" and "from", which show little. */
const PLAIN_WORD = /^\s\p{L}{5,}$/u;

/** The changed pick that is easiest to follow: a whole word that replaced the
 * whole word the model favored most. Null if the run has none. */
export function clearestChange(marked: StepResult[]): number | null {
  let best: number | null = null;
  const favored = (i: number) => marked[i].candidates[marked[i].plainIndex].baseProb;
  marked.forEach((step, i) => {
    const next = marked[i + 1]?.chosenToken;
    if (!changedByWatermark(step) || next === undefined || !STARTS_WORD.test(next)) return;
    if (!PLAIN_WORD.test(step.chosenToken) || !PLAIN_WORD.test(step.candidates[step.plainIndex].text)) return;
    if (best === null || favored(i) > favored(best)) best = i;
  });
  return best;
}
