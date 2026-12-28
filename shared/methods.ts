// Three published ways to watermark a word choice, behind one interface, so
// the Compare page can run the same model through each of them.
import { GUMBEL_CONTEXT, gumbelDraws } from "./gumbel.ts";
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
  // and 1, and the word with the largest u^(1/p) is written.
  keyed: {
    id: "keyed",
    context: GUMBEL_CONTEXT,
    odds(key, contextIds, ids, probs) {
      const winner = pickWithDraws(probs, ids.map(gumbelDraws(gumbelKey(key), contextIds)));
      return probs.map((_, i) => (i === winner ? 1 : 0));
    },
    // vLLM's detector also scores the first words, whose context is filled up
    // with -1. They carry no mark, so they add a little noise.
    detect: (ids, key) => sumOfScores(ids, GUMBEL_CONTEXT, (contextIds, id) => -Math.log1p(-gumbelDraws(gumbelKey(key), contextIds)(id)), -1)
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
  private readonly filler: number | undefined;
  private readonly seen = new Set<string>();

  /** With a filler, the first words of a text get a filled-up context. */
  constructor(length: number, filler?: number) {
    this.length = length;
    this.filler = filler;
  }

  /** The context for the word after `ids`, or null if it doesn't count. */
  enter(ids: number[]): number[] | null {
    const contextIds = ids.slice(Math.max(0, ids.length - this.length));
    if (contextIds.length < this.length) {
      if (this.filler === undefined) return null;
      while (contextIds.length < this.length) contextIds.unshift(this.filler);
    }
    const name = contextIds.join();
    if (this.seen.has(name)) return null;
    this.seen.add(name);
    return contextIds;
  }
}

/** For both methods whose word scores follow an exponential distribution with
 * mean 1 in unmarked text. Their sum then has a Gamma distribution. */
function sumOfScores(ids: number[], context: number, score: (contextIds: number[], id: number) => number, filler?: number): Reading {
  const contexts = new Contexts(context, filler);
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

/** This site's keys are readable strings. textGrain needs 32 bytes. */
export function keyBytes(key: string): Uint8Array {
  return sha256(utf8Bytes(key));
}

/** vLLM needs a 64-bit number, here the first 8 of those bytes. */
function gumbelKey(key: string): [number, number] {
  const view = new DataView(keyBytes(key).buffer);
  return [view.getUint32(4), view.getUint32(0)];
}
