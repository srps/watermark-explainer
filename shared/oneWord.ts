// The introduction's single choice: one sentence, three words that all fit.
// The words and their odds are made up for teaching. What a key does to them
// is the real watermark, run by the same code as the rest of the site.
import { fnv1a, gValues, makeConfig, updateProbs } from "./synthid.ts";

export const SENTENCE = "The old cat is";
export const WORDS = ["cute", "soft", "lazy"];
export const MODEL_ODDS = [0.4, 0.35, 0.25];
/** Picked so that each one favors a different word. */
export const KEYS = ["river", "ember", "winter"];

const wordId = (word: string) => fnv1a(word) >>> 2;
const CONTEXT = ["The", " old", " cat", " is"].map(wordId);
const WORD_IDS = WORDS.map((word) => wordId(" " + word));

/** The odds of each word once this key has tilted them. */
export function oddsWithKey(key: string): number[] {
  const config = makeConfig(key);
  return updateProbs(MODEL_ODDS, WORD_IDS.map((id) => gValues(config, CONTEXT, id)));
}

/** The mean odds of each word over many different keys. */
export function averageOdds(keys: number): number[] {
  const sum = WORDS.map(() => 0);
  for (let n = 0; n < keys; n++) oddsWithKey(`key ${n}`).forEach((p, j) => (sum[j] += p));
  return sum.map((p) => p / keys);
}
