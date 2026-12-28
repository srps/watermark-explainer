// textGrain, the method behind OpenAI's text watermark (Li et al., 2026).
// Ported to TypeScript from OpenAI's reference implementation,
// https://github.com/openai/textgrain (Copyright OpenAI, Apache License 2.0,
// see licenses/textgrain.txt). Changed: only the parts that mark and score a
// text are here, for the reference's default settings.
// .test/methods.mjs compares both step by step.
import { KeyedStream } from "./blake3.ts";

/** Defaults of the reference and of the paper's experiments. OpenAI has not
 * published the settings it uses in its products. */
export const TEXTGRAIN = { context: 3, groups: 32, columns: 64, budget: 0.36, iterations: 5, tolerance: 1e-3 };

const EULER = 0.5772156649015329;
const GUMBEL_SD = Math.PI / Math.sqrt(6);

function streams(key: Uint8Array, contextIds: number[]): { groups: KeyedStream; scores: KeyedStream } {
  const stream = (label: string) => {
    const bytes = new Uint8Array(label.length + 4 * contextIds.length);
    for (let i = 0; i < label.length; i++) bytes[i] = label.charCodeAt(i);
    const view = new DataView(bytes.buffer);
    contextIds.forEach((id, i) => view.setUint32(label.length + 4 * i, id, true));
    return new KeyedStream(key, bytes);
  };
  return { groups: stream("tg/block/blake3/v1\0"), scores: stream("tg/table/blake3/v1\0") };
}

const groupIn = (groups: KeyedStream, id: number) => groups.word(id) & (TEXTGRAIN.groups - 1);
const uniformIn = (scores: KeyedStream, group: number, column: number) =>
  (scores.word(TEXTGRAIN.groups * column + group) + 0.5) / 2 ** 32;

/** The group the key puts each word in, after this context. */
export function wordGroups(key: Uint8Array, contextIds: number[], ids: number[]): number[] {
  const { groups } = streams(key, contextIds);
  return ids.map((id) => groupIn(groups, id));
}

/** The odds after marking. Groups are favored or not; words inside a group
 * keep their odds relative to each other. */
export function textGrainOdds(key: Uint8Array, contextIds: number[], ids: number[], probs: number[]): number[] {
  const { groups, scores } = streams(key, contextIds);
  const groupOf = ids.map((id) => groupIn(groups, id));
  const present = [...new Set(groupOf.filter((_, i) => probs[i] > 0))].sort((a, b) => a - b);
  const masses = present.map((group) => sum(probs.filter((_, i) => groupOf[i] === group)));
  const table: number[][] = present.map(() => []);
  for (let column = 0; column < TEXTGRAIN.columns; column++) {
    present.forEach((group, i) => {
      table[i].push((-Math.log(-Math.log(uniformIn(scores, group, column))) - EULER) / GUMBEL_SD);
    });
  }
  const plan = transport(masses, table, entropy(probs));
  if (plan === null) return probs.slice();
  return probs.map((p, i) => {
    if (p === 0) return 0;
    const row = present.indexOf(groupOf[i]);
    return (p / masses[row]) * TEXTGRAIN.columns * plan[row][0];
  });
}

/** Evidence from one word. Averages 1 when the text has no mark. */
export function textGrainScore(key: Uint8Array, contextIds: number[], id: number): number {
  const { groups, scores } = streams(key, contextIds);
  return -Math.log1p(-uniformIn(scores, groupIn(groups, id), 0));
}

/**
 * Shares each group's odds out over 64 equally likely columns, sending them
 * where the group scored high. It pushes until the choice has lost `budget` of
 * its randomness (Algorithm A.1). The text is written from one column, so
 * averaged over keys the odds stay the model's. Null when there is no choice
 * to tilt.
 */
function transport(masses: number[], scores: number[][], tokenEntropy: number): number[][] | null {
  const { columns, budget, iterations, tolerance } = TEXTGRAIN;
  const groupEntropy = entropy(masses);
  if (masses.length < 2 || tokenEntropy <= 0) return null;
  const target = Math.min(budget, ((1 - 1e-8) * groupEntropy) / tokenEntropy, Math.log(columns) / tokenEntropy);
  if (target <= 0) return null;

  const logMasses = masses.map(Math.log);
  const logColumns = Math.log(columns);
  const floor = (1e-12 * groupEntropy) / tokenEntropy;
  let logV = new Array<number>(columns).fill(-logColumns);
  let softness = 1;
  for (let iteration = 1; ; iteration++) {
    const kernel = scores.map((row) => row.map((s) => s / softness));
    const rowFactors = () => kernel.map((row, i) => logMasses[i] - logSumExp(row.map((x, j) => x + logV[j])));
    const columnSums = (logU: number[]) => logV.map((_, j) => logSumExp(kernel.map((row, i) => row[j] + logU[i])));
    logV = columnSums(rowFactors()).map((x) => -logColumns - x);
    const center = sum(logV) / columns;
    logV = logV.map((v) => v - center);

    const logU = rowFactors();
    const normalizers = columnSums(logU);
    const plan = repair(kernel.map((row, i) => row.map((s, j) => Math.exp(s + logU[i] - normalizers[j]) / columns)), masses);
    const information = sum(plan.map((row, i) => sum(row.map((cell) => (cell > 0 ? cell * (Math.log(cell) - logMasses[i] + logColumns) : 0)))));
    const spent = Math.max(0, information) / tokenEntropy;
    if (Math.abs(spent - target) <= tolerance || iteration === iterations) return plan;

    const next = Math.exp(Math.min(Math.log(100), Math.max(Math.log(0.01), Math.log(softness) + 0.5 * (Math.log(Math.max(spent, floor)) - Math.log(target)))));
    logV = logV.map((v) => v * (softness / next));
    softness = next;
  }
}

/** Equation A.2: trims rows and columns that hold too much, then shares out what is missing. */
function repair(plan: number[][], masses: number[]): number[][] {
  const { columns } = TEXTGRAIN;
  plan = plan.map((row, i) => {
    const total = sum(row);
    return total > masses[i] ? row.map((x) => x * (masses[i] / total)) : row;
  });
  const columnTotals = () => Array.from({ length: columns }, (_, j) => sum(plan.map((row) => row[j])));
  const shrink = columnTotals().map((total) => Math.min(1, 1 / columns / total));
  plan = plan.map((row) => row.map((x, j) => x * shrink[j]));
  const rowMissing = plan.map((row, i) => Math.max(0, masses[i] - sum(row)));
  const missing = sum(rowMissing);
  if (missing <= 0) return plan;
  const columnMissing = columnTotals().map((total) => Math.max(0, 1 / columns - total));
  return plan.map((row, i) => row.map((x, j) => x + (rowMissing[i] / missing) * columnMissing[j]));
}

function sum(values: number[]): number {
  let total = 0;
  for (const value of values) total += value;
  return total;
}

function entropy(probs: number[]): number {
  return -sum(probs.map((p) => (p > 0 ? p * Math.log(p) : 0)));
}

function logSumExp(values: number[]): number {
  const high = Math.max(...values);
  return high + Math.log(sum(values.map((x) => Math.exp(x - high))));
}
