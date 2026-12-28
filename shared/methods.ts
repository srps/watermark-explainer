// Three published ways to watermark a word choice, behind one interface, so
// the Compare page can run the same model through each of them.
import { KeyedStream } from "./blake3.ts";
import { sha256 } from "./sha256.ts";
import { drawUniforms, makeConfig, pickWithDraws, gValues, updateProbs, utf8Bytes, VERDICT_THRESHOLDS, type Verdict } from "./synthid.ts";
import { TEXTGRAIN, textGrainOdds, textGrainScore } from "./textgrain.ts";
import { detectTokenIds, type BaseCandidate } from "./watermark.ts";

export type MethodId = "synthid" | "textgrain" | "keyed";

export interface Reading {
  verdict: Verdict;
  pValue: number;
  /** Words that counted as evidence. */
  scored: number;
}

export interface Method {
  id: MethodId;
  /** How many preceding tokens the mark is keyed to. */
  context: number;
  /** The odds the next word is really drawn from. */
  odds(key: string, contextIds: number[], ids: number[], probs: number[]): number[];
  detect(ids: number[], key: string): Reading;
}

export const METHODS: Record<MethodId, Method> = {
  synthid: {
    id: "synthid",
    context: 4,
    odds(key, contextIds, ids, probs) {
      const config = makeConfig(key);
      return updateProbs(probs, ids.map((id) => gValues(config, contextIds, id)));
    },
    detect(ids, key) {
      const { verdict, pValue, n } = detectTokenIds(ids, key);
      return { verdict, pValue, scored: n };
    }
  },
  textgrain: {
    id: "textgrain",
    context: TEXTGRAIN.context,
    odds: (key, contextIds, ids, probs) => textGrainOdds(keyBytes(key), contextIds, ids, probs),
    detect: (ids, key) => sumOfScores(ids, TEXTGRAIN.context, (contextIds, id) => textGrainScore(keyBytes(key), contextIds, id))
  },
  // Aaronson's 2022 rule: the key gives every word a fixed number between 0
  // and 1, and the word with the largest u^(1/p) is written. vLLM ships this
  // rule, and Mistral's Keyrings builds on it. The hash here is this site's.
  keyed: {
    id: "keyed",
    context: 4,
    odds(key, contextIds, ids, probs) {
      const draw = keyedDraws(key, contextIds);
      const winner = pickWithDraws(probs, ids.map(draw));
      return probs.map((_, i) => (i === winner ? 1 : 0));
    },
    detect: (ids, key) => sumOfScores(ids, 4, (contextIds, id) => -Math.log1p(-keyedDraws(key, contextIds)(id)))
  }
};

export interface MethodStep {
  chosenId: number;
  /** The model's odds, and the odds the word was drawn from. */
  probs: number[];
  odds: number[];
}

/** Writes one text with one method. Like the main sampler, it leaves a word
 * unmarked until the context is full and when the context has occurred before. */
export class MethodSampler {
  private readonly method: Method | null;
  private readonly key: string;
  private readonly rng: () => number;
  private readonly ids: number[];
  private readonly contexts: Contexts;

  /** `opening` holds tokens already written. A null method writes plain text. */
  constructor(method: Method | null, key: string, rng: () => number, opening: number[] = []) {
    this.method = method;
    this.key = key;
    this.rng = rng;
    this.contexts = new Contexts(method?.context ?? 0);
    this.ids = [];
    for (const id of opening) this.accept(id);
  }

  step(base: BaseCandidate[]): MethodStep {
    const probs = base.map((c) => c.prob);
    const contextIds = this.contexts.enter(this.ids);
    const odds = this.method && contextIds ? this.method.odds(this.key, contextIds, base.map((c) => c.id), probs) : probs;
    const chosenId = base[pickWithDraws(odds, drawUniforms(probs, this.rng))].id;
    this.ids.push(chosenId);
    return { chosenId, probs, odds };
  }

  private accept(id: number) {
    this.contexts.enter(this.ids);
    this.ids.push(id);
  }
}

/** Remembers which contexts a text has used. */
class Contexts {
  private readonly length: number;
  private readonly seen = new Set<string>();

  constructor(length: number) {
    this.length = length;
  }

  /** The context for the word after `ids`, or null if it can't carry a mark. */
  enter(ids: number[]): number[] | null {
    if (ids.length < this.length) return null;
    const contextIds = ids.slice(ids.length - this.length);
    const name = contextIds.join();
    if (this.seen.has(name)) return null;
    this.seen.add(name);
    return contextIds;
  }
}

/** For both methods whose word scores follow an exponential distribution with
 * mean 1 in unmarked text. Their sum then has a Gamma distribution. */
function sumOfScores(ids: number[], context: number, score: (contextIds: number[], id: number) => number): Reading {
  const contexts = new Contexts(context);
  let total = 0;
  let scored = 0;
  ids.forEach((id, i) => {
    const contextIds = contexts.enter(ids.slice(0, i));
    if (!contextIds) return;
    total += score(contextIds, id);
    scored++;
  });
  const pValue = gammaTail(scored, total);
  const { minNgrams, pStrong, pLikely } = VERDICT_THRESHOLDS;
  const verdict = scored < minNgrams ? "inconclusive" : pValue <= pStrong ? "strong" : pValue <= pLikely ? "likely" : "none";
  return { verdict, pValue, scored };
}

/** Chance that `n` such scores add up to `total` or more. */
export function gammaTail(n: number, total: number): number {
  if (n === 0 || total === 0) return 1;
  let logTerm = -total;
  let sum = Math.exp(logTerm);
  for (let j = 1; j < n; j++) {
    logTerm += Math.log(total / j);
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}

/** This site's keys are readable strings; both methods need 32 bytes. */
export function keyBytes(key: string): Uint8Array {
  return sha256(utf8Bytes(key));
}

function keyedDraws(key: string, contextIds: number[]): (id: number) => number {
  const label = utf8Bytes("keyed-draw\0");
  const message = new Uint8Array(label.length + 4 * contextIds.length);
  message.set(label);
  const view = new DataView(message.buffer);
  contextIds.forEach((id, i) => view.setUint32(label.length + 4 * i, id, true));
  const stream = new KeyedStream(keyBytes(key), message);
  return (id) => (stream.word(id) + 0.5) / 2 ** 32;
}
