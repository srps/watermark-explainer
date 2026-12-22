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
