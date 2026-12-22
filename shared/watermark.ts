// Generation + detection glue: runs next-token distributions through the
// cross-validated SynthID-Text core (shared/synthid.ts) and exposes the
// detector to the UI. The distributions come either from the real language
// model (client/model/) or from the hand-authored fixtures in .test/.
//
// The mechanism here is the published one (Dathathri et al., Nature 2024):
//
//   Generation, per token:
//     1. context = the previous ngramLen-1 token IDs,
//     2. if the context already occurred, the repetition mask applies and the
//        token is sampled from the BASE distribution (no bias),
//     3. otherwise each candidate receives `depth` keyed g-value bits and the
//        base probabilities pass through the tournament probability-update
//        recurrence, which shifts mass toward g=1 candidates layer by layer,
//     4. the next token is sampled from that distribution (still random —
//        the watermark changes the odds, not the outcome).
//
//   Detection, from token IDs ALONE — no model, no logits:
//     recompute contexts, g-values and the repetition mask with the key, and
//     run a disclosed weighted keyed-coin z score.

import {
  analyzeTokens,
  contextHash,
  drawUniforms,
  gValuesForCandidates,
  makeConfig,
  pickWithDraws,
  updateProbs,
  verdictFromAnalysis,
  type SynthIdConfig,
  type TokenAnalysis,
  type Verdict
} from "./synthid.ts";

export interface GenOptions {
  watermark: boolean;
  key: string;
  /** Watermarking depth (layers). Defaults to the paper's 30. */
  depth?: number;
  /** Context window + 1. Defaults to the paper's 5. */
  ngramLen?: number;
  /** Source of randomness. Defaults to Math.random. */
  rng?: () => number;
}

export interface CandidateView {
  id: number;
  text: string;
  /** The model's distribution before watermarking. */
  baseProb: number;
  /** The distribution actually sampled from (after the update rule). */
  sampledProb: number;
  /** g-value per layer (empty when the step was not watermarked). */
  gValues: number[];
  /** Fraction of layers with g = 1. */
  gMean: number;
}

export interface StepResult {
  candidates: CandidateView[];
  chosenIndex: number;
  /** Surface form of the chosen token (may carry leading whitespace). */
  chosenToken: string;
  chosenId: number;
  /** Preceding token IDs fed to the hash. */
  contextIds: number[];
  /** Entropy of the base distribution (nats) — shown as "how open the
   * choice was"; it does NOT gate the watermark. */
  entropy: number;
  /** True when the tournament update was applied at this step. */
  watermarked: boolean;
  /** True when the context had occurred before (repetition mask). */
  repeatedContext: boolean;
  /** g-values of the chosen token (empty if the step was not watermarked). */
  gOfChosen: number[];
  /** Total-variation distance between the model and sampled distributions.
   * Zero means the tournament ran but had no odds to move. */
  effectSize: number;
  /** What this step's random draw would have picked from the model's own
   * distribution. Differs from chosenIndex exactly when the watermark changed
   * the outcome. */
  plainIndex: number;
}

function entropyOf(dist: { prob: number }[]): number {
  let h = 0;
  for (const c of dist) {
    if (c.prob > 0) h -= c.prob * Math.log(c.prob);
  }
  return h;
}

export interface BaseCandidate {
  id: number;
  text: string;
  prob: number;
}

/**
 * The watermarking sampler for one text. It owns the token history that both
 * the ngram context and the repetition mask depend on, so callers only supply
 * the next distribution.
 */
export class WatermarkSampler {
  private readonly config: SynthIdConfig;
  private readonly watermark: boolean;
  private readonly rng: () => number;
  private readonly ids: number[] = [];
  private readonly history: bigint[] = [];

  constructor(opts: GenOptions) {
    this.config = makeConfig(opts.key, { depth: opts.depth, ngramLen: opts.ngramLen });
    this.watermark = opts.watermark;
    this.rng = opts.rng ?? Math.random;
  }

  /** Sample the next token and append it. */
  step(base: BaseCandidate[]): StepResult {
    const { contextIds, full, repeated } = this.enterContext();
    const baseProbs = base.map((c) => c.prob);
    const watermarked = this.watermark && full && !repeated;
    const gvs = watermarked
      ? gValuesForCandidates(this.config, contextIds, base.map((c) => c.id))
      : base.map(() => [] as number[]);
    const probs = watermarked ? updateProbs(baseProbs, gvs) : baseProbs;
    const draws = drawUniforms(baseProbs, this.rng);
    const chosenIndex = pickWithDraws(probs, draws);
    const chosen = base[chosenIndex];
    this.ids.push(chosen.id);

    return {
      candidates: base.map((c, j) => ({
        id: c.id,
        text: c.text,
        baseProb: c.prob,
        sampledProb: probs[j],
        gValues: gvs[j],
        gMean: gvs[j].length === 0 ? 0 : gvs[j].reduce((s, g) => s + g, 0) / gvs[j].length
      })),
      chosenIndex,
      chosenToken: chosen.text,
      chosenId: chosen.id,
      contextIds,
      entropy: entropyOf(base),
      watermarked,
      repeatedContext: repeated,
      gOfChosen: gvs[chosenIndex],
      effectSize: 0.5 * probs.reduce((sum, p, j) => sum + Math.abs(p - baseProbs[j]), 0),
      plainIndex: pickWithDraws(baseProbs, draws)
    };
  }

  /** Repetition mask, exactly as at detection: a context only counts the
   * first time it occurs, and only full contexts enter the history. */
  private enterContext(): { contextIds: number[]; full: boolean; repeated: boolean } {
    const window = this.config.ngramLen - 1;
    const contextIds = window === 0 ? [] : this.ids.slice(-window);
    const full = contextIds.length === window;
    if (!full) return { contextIds, full, repeated: false };
    const hash = contextHash(this.config, contextIds);
    const repeated = this.history.includes(hash);
    this.history.unshift(hash);
    if (this.history.length > this.config.contextHistorySize) this.history.pop();
    return { contextIds, full, repeated };
  }
}

// ---------------------------------------------------------------------------
// Detection (token IDs in, verdict out — no logits anywhere)
// ---------------------------------------------------------------------------

export interface DetectionResult extends TokenAnalysis { verdict: Verdict; }

/**
 * Detect the watermark in a sequence of token IDs. Everything the detector
 * uses is recomputable from the IDs + the key: contexts, g-values, masks.
 * The weighted statistic is standardised under the keyed-coin null, so its
 * score threshold changes with text length. The reported p-value and verdict
 * are derived from this same statistic.
 */
export function detectTokenIds(
  tokenIds: number[],
  key: string,
  opts?: { depth?: number; ngramLen?: number }
): DetectionResult {
  const config = makeConfig(key, { depth: opts?.depth, ngramLen: opts?.ngramLen });
  const analysis = analyzeTokens(tokenIds, config);
  return { ...analysis, verdict: verdictFromAnalysis(analysis) };
}
