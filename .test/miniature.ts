// A hand-authored stand-in for a language model: scripted next-token odds and
// a whitespace tokenizer. The accuracy harness uses it because its
// distributions are fixed and small enough to reason about.
import { fnv1a } from "../shared/synthid.ts";
import {
  detectTokenIds,
  WatermarkSampler,
  type BaseCandidate,
  type DetectionResult,
  type GenOptions,
  type StepResult
} from "../shared/watermark.ts";

// ---------------------------------------------------------------------------
// Token IDs
// ---------------------------------------------------------------------------

/**
 * Stable token ID from a token's surface form — the miniature's tokenizer.
 * Any two occurrences of the same surface form share an ID (which is what
 * lets the detector rebuild the generator's contexts from text alone), and
 * the ID never depends on position, scenario, or run.
 */
export function tokenId(surface: string): number {
  // Two independent FNV-1a hashes → 30-bit positive ID. Callers validate the
  // surface-to-ID mapping and reject a collision instead of silently merging
  // two distinct tokens.
  const a = fnv1a("id-a\u0000" + surface);
  const b = fnv1a("id-b\u0000" + surface);
  return ((a ^ Math.imul(b, 0x9e3779b1)) >>> 0) % 0x3fffffff;
}

function assertUniqueTokenIds(entries: { id: number; text: string }[]): void {
  const surfacesById = new Map<number, string>();
  for (const entry of entries) {
    const previous = surfacesById.get(entry.id);
    if (previous !== undefined && previous !== entry.text) {
      throw new Error(`token ID collision between ${JSON.stringify(previous)} and ${JSON.stringify(entry.text)}`);
    }
    surfacesById.set(entry.id, entry.text);
  }
}

export interface CandidateInput {
  /** Stable ID for this surface form (tokenId(text)). */
  id: number;
  /** Surface form, including leading whitespace ("\n  if", " overcast."). */
  text: string;
  /** Relative likelihood weight (normalised internally). */
  w: number;
}

export interface StepSpec {
  candidates: CandidateInput[];
}

export interface TraceResult {
  steps: StepResult[];
  text: string;
  tokenIds: number[];
}

function normalize(spec: StepSpec): BaseCandidate[] {
  if (spec.candidates.length === 0) {
    throw new Error("a generation step must contain at least one candidate");
  }
  for (const candidate of spec.candidates) {
    if (!Number.isFinite(candidate.w) || candidate.w < 0) {
      throw new Error("candidate weights must be finite and non-negative");
    }
  }
  const total = spec.candidates.reduce((s, c) => s + c.w, 0);
  if (!(total > 0) || !Number.isFinite(total)) {
    throw new Error("candidate weights must contain positive finite mass");
  }
  return spec.candidates.map((c) => ({
    id: c.id,
    text: c.text,
    prob: c.w / total
  }));
}

/** Join raw surface forms (which embed their own whitespace) into text. */
export function renderTokens(tokens: string[]): string {
  return tokens.join("");
}

/** Run a hand-authored sequence of distributions through the sampler. */
export function generateTrace(specs: StepSpec[], opts: GenOptions): TraceResult {
  assertUniqueTokenIds(specs.flatMap((spec) => spec.candidates));
  const sampler = new WatermarkSampler(opts);
  const steps = specs.map((spec) => sampler.step(normalize(spec)));
  return {
    steps,
    text: renderTokens(steps.map((s) => s.chosenToken)),
    tokenIds: steps.map((s) => s.chosenId)
  };
}

// ---------------------------------------------------------------------------
// Text ⇄ token IDs (lossless round-trip)
// ---------------------------------------------------------------------------

/**
 * Tokenize plain text exactly the way the generator emits tokens: each
 * piece is a whitespace prefix followed by one non-whitespace run — the
 * canonical surface form of every scenario token. A final whitespace-only
 * run is kept as its own token. JavaScript's Unicode-aware whitespace class
 * preserves tabs, line separators, non-breaking spaces, and other pasted
 * spacing rather than silently dropping them. IDs are derived with
 * tokenId(), so pasted text lands on the SAME IDs the generator used, for
 * every scenario (prose, code, translation alike).
 */
export function tokenize(text: string): { ids: number[]; surfaces: string[] } {
  const surfaces = text.match(/\s*\S+|\s+/gu) ?? [];
  const entries = surfaces.map((surface) => ({ id: tokenId(surface), text: surface }));
  assertUniqueTokenIds(entries);
  return { ids: entries.map((entry) => entry.id), surfaces };
}

/** Detect directly on pasted text. */
export function detectText(text: string, key: string, opts?: { depth?: number; ngramLen?: number }): DetectionResult & { surfaces: string[] } {
  const { ids, surfaces } = tokenize(text);
  const result = detectTokenIds(ids, key, opts);
  return { ...result, surfaces };
}
