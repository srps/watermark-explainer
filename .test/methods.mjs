// Checks the three methods of the Compare page: textGrain against OpenAI's
// reference code, the keyed draw against vLLM's, and all of them for what the page says they do.
// Usage: node .test/methods.mjs [method]. With a method, runs its slower
// statistical checks. Without one, runs everything else.
import { readFileSync } from "node:fs";
import { KeyedStream } from "../shared/blake3.ts";
import { gammaTail, keyBytes, METHODS, MethodSampler } from "../shared/methods.ts";
import { makeRng } from "../shared/synthid.ts";
import { WatermarkSampler } from "../shared/watermark.ts";

let failed = 0;
const check = (ok, name) => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}`);
};
const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;

const only = process.argv[2];

// The same made-up model for every method: 12 candidates, uneven odds.
const base = (rng) => {
  const weights = Array.from({ length: 12 }, () => rng() ** 3 + 0.01);
  const total = weights.reduce((a, b) => a + b, 0);
  return weights.map((w) => ({ id: Math.floor(rng() * 16385), text: "", prob: w / total }));
};
const write = (method, key, seed, length = 120) => {
  const model = makeRng(seed + 5000);
  const sampler = new MethodSampler(method, key, makeRng(seed));
  return Array.from({ length }, () => sampler.step(base(model)).chosenId);
};

if (only) {
  const method = METHODS[only];
  const probs = [0.5, 0.25, 0.15, 0.1];
  const KEYS = 4000;
  const mean = probs.map(() => 0);
  for (let k = 0; k < KEYS; k++) method.odds(`key-${k}`, [11, 12, 13, 14].slice(-method.context), [1, 2, 3, 4], probs).forEach((p, j) => { mean[j] += p / KEYS; });
  // Four standard errors of a mean of 4,000 values between 0 and 1.
  check(mean.every((p, j) => near(p, probs[j], 4 * Math.sqrt((probs[j] * (1 - probs[j])) / KEYS))), `${method.id}: averaged over keys, the odds are the model's`);

  const runs = Array.from({ length: 100 }, (_, i) => i);
  const hits = runs.filter((i) => method.detect(write(method, `k${i}`, i), `k${i}`).pValue <= 0.01).length;
  const alarms = runs.filter((i) => method.detect(write(null, "", i), `k${i}`).pValue <= 0.01).length;
  const wrong = runs.filter((i) => method.detect(write(method, `k${i}`, i), `other${i}`).pValue <= 0.01).length;
  check(hits === 100, `${method.id}: found in ${hits} of 100 marked texts`);
  // Six or more by chance happens once in about 1,900 tries.
  check(alarms < 6 && wrong < 6, `${method.id}: ${alarms} false alarms in 100 plain texts, ${wrong} with a wrong key`);
} else {
  const blake = new KeyedStream(Uint8Array.from({ length: 32 }, (_, i) => i), new TextEncoder().encode("abc"));
  const bytes = Buffer.alloc(8);
  bytes.writeUInt32LE(blake.word(16 * 5 + 3), 0);
  bytes.writeUInt32LE(blake.word(16 * 5 + 4), 4);
  check(bytes.toString("hex") === "2dd983aaa7ae0a58", "BLAKE3 output matches the official package");

  const reference = JSON.parse(readFileSync(new URL("xval-textgrain.json", import.meta.url)));
  const { textgrain } = METHODS;
  const marked = reference.steps.filter((s) => s.marked);
  const sampler = new Set();
  let worst = 0;
  let sameEligibility = true;
  reference.steps.forEach((step, i) => {
    const contextIds = reference.ids.slice(i, i + 3);
    const eligible = !sampler.has(contextIds.join());
    sampler.add(contextIds.join());
    if (eligible !== step.marked) sameEligibility = false;
    const odds = eligible ? textgrain.odds(reference.key, contextIds, step.ids, step.probs) : step.probs;
    odds.forEach((p, j) => { worst = Math.max(worst, Math.abs(p - step.odds[j])); });
  });
  check(marked.length < reference.steps.length && sameEligibility, "textGrain skips the same repeated contexts as the reference");
  check(worst < 1e-9, `textGrain odds match the reference over ${reference.steps.length} choices (largest gap ${worst.toExponential(1)})`);
  const found = textgrain.detect(reference.ids, reference.key);
  check(found.scored === reference.scored && near(found.pValue / reference.pValue, 1, 1e-9), "textGrain detector gives the reference's p-value");

  const vllm = JSON.parse(readFileSync(new URL("xval-vllm.json", import.meta.url)));
  const { keyed } = METHODS;
  const same = vllm.steps.filter((s) => s.ids[keyed.odds(vllm.key, s.context, s.ids, s.probs).indexOf(1)] === s.chosen).length;
  check(same === vllm.steps.length, `keyed draw writes the same word as vLLM in ${same} of ${vllm.steps.length} choices`);
  check(
    vllm.texts.every((t) => {
      const reading = keyed.detect(t.ids, vllm.key);
      return reading.scored === t.scored && near(reading.pValue / t.pValue, 1, 1e-9);
    }),
    `keyed draw detector gives vLLM's p-value for ${vllm.texts.length} texts`
  );

  check(near(gammaTail(1, 2), Math.exp(-2), 1e-12) && near(gammaTail(1000, 1000), 0.4957947558197845, 1e-9), "Gamma tail matches known values");
  check(keyBytes("demo-key-001").length === 32, "keys expand to 32 bytes");

  const model = makeRng(77);
  const steps = Array.from({ length: 150 }, () => base(model));
  const site = new WatermarkSampler({ watermark: true, key: "same", rng: makeRng(3) });
  const shared = new MethodSampler(METHODS.synthid, "same", makeRng(3));
  check(steps.every((s) => site.step(s).chosenId === shared.step(s).chosenId), "synthid: picks the same words as the site's main sampler");

  const compared = JSON.parse(readFileSync(new URL("../shared/compared.json", import.meta.url)));
  for (const id of ["story", "letter", "explanation"]) {
    const { key, openingTokens, texts, rewrites } = JSON.parse(readFileSync(new URL(`../public/recorded/rewrites-${id}.json`, import.meta.url)));
    const all = Object.values(rewrites).flat();
    const opening = all[0].slice(0, openingTokens).join();
    check(Object.values(rewrites).every((list) => list.length === compared.rewrites), `${id}: ${compared.rewrites} rewrites per method`);
    check(all.every((ids) => ids.slice(0, openingTokens).join() === opening && ids.every((token) => texts[token] !== undefined)), `${id}: rewrites share their opening and have every token's text`);
    check(Object.values(METHODS).every((method) => rewrites[method.id].every((ids) => method.detect(ids, key).pValue <= 0.01)), `${id}: every recorded rewrite is found by its own detector`);
  }
}

console.log(`\nmethods: ${failed} failed`);
process.exit(failed ? 1 : 0);
