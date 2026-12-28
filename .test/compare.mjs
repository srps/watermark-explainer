// Measures the three methods of the Compare page on the shipped model and
// records the rewrites it plays. Needs `llama-server` on the PATH.
// Usage: npm run compare
import { readFileSync, writeFileSync } from "node:fs";
import { CONTENT_TYPES } from "../shared/contentTypes.ts";
import { METHODS, MethodSampler } from "../shared/methods.ts";
import { makeRng } from "../shared/synthid.ts";
import { replay } from "../shared/take.ts";
import { writeWith } from "../shared/writer.ts";
import { tokenizer, withModel } from "./llama.mjs";

const RUNS = 24;
const REWRITES = 6;
const REWRITE_KEYS = 8;
const REWRITE_TYPES = ["story", "letter", "explanation"];
const SLOTS = 24;
const TEMPERATURE = 0.7;
const KEY = "demo-key-001";
/** Every rewrite starts with the same words, enough to fill any method's context. */
const OPENING_TOKENS = 4;

const methods = Object.values(METHODS);
const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const mean = (list) => list.reduce((sum, x) => sum + x, 0) / list.length;
const entropy = (probs) => -probs.reduce((sum, p) => (p > 0 ? sum + p * Math.log(p) : sum), 0);
const flagged = ({ verdict }) => verdict === "strong" || verdict === "likely";
const recorded = (id) => JSON.parse(readFileSync(new URL(`../public/recorded/${id}.json`, import.meta.url)));

const runs = CONTENT_TYPES.flatMap((type) => [...methods, null].flatMap((method) =>
  Array.from({ length: RUNS }, (_, run) => ({ type, method, key: run === 0 ? KEY : `measure-${run}`, seed: run + 1, opening: [] }))));
const rewrites = CONTENT_TYPES.filter((type) => REWRITE_TYPES.includes(type.id)).flatMap((type) => {
  const opening = replay(recorded(type.id)).plain.slice(0, OPENING_TOKENS).map((s) => s.chosenId);
  return [...methods, null].flatMap((method) => Array.from({ length: REWRITE_KEYS * REWRITES }, (_, i) => {
    const group = Math.floor(i / REWRITES);
    return { type, method, group, key: group === 0 ? KEY : `rewrite-${group}`, seed: 1000 + i, opening };
  }));
});

const queue = [...runs, ...rewrites];
const total = queue.length;
await withModel(SLOTS, (model) => Promise.all(Array.from({ length: SLOTS }, async (_, slot) => {
  for (let job = queue.shift(); job; job = queue.shift()) {
    const sampler = new MethodSampler(job.method, job.key, makeRng(job.seed), job.opening);
    const prompt = [...tokenizer.chatPrompt(job.type.prompt), ...job.opening];
    job.ids = [...job.opening];
    job.before = job.after = 0;
    for await (const step of writeWith(model, { prompt, temperature: TEMPERATURE, slot }, sampler)) {
      job.ids.push(step.chosenId);
      job.before += entropy(step.probs);
      job.after += entropy(step.odds);
    }
    if (queue.length % 100 === 0) console.log(`${total - queue.length} of ${total}`);
  }
})));

const types = {};
for (const type of CONTENT_TYPES) {
  const of = (method) => runs.filter((r) => r.type === type && r.method === method);
  types[type.id] = Object.fromEntries(methods.map((method) => [method.id, {
    detected: of(method).filter((r) => flagged(method.detect(r.ids, r.key))).length,
    tooShort: of(method).filter((r) => method.detect(r.ids, r.key).verdict === "inconclusive").length,
    falseAlarms: of(null).filter((r) => flagged(method.detect(r.ids, r.key))).length
  }]));
}

/** Tokens two texts share before they part, not counting the given opening. */
const shared = (a, b) => {
  const parts = a.findIndex((id, i) => id !== b[i]);
  return (parts < 0 ? a.length : parts) - OPENING_TOKENS;
};
const variety = {};
const randomness = {};
for (const method of [...methods, null]) {
  const name = method?.id ?? "plain";
  const mine = rewrites.filter((r) => r.method === method);
  const sets = REWRITE_TYPES.flatMap((id) => Array.from({ length: REWRITE_KEYS }, (_, group) => mine.filter((r) => r.type.id === id && r.group === group).map((r) => r.ids)));
  variety[name] = {
    different: Number(mean(sets.map((set) => new Set(set.map(String)).size)).toFixed(1)),
    sharedTokens: median(sets.flatMap((set) => set.flatMap((a, i) => set.slice(i + 1).map((b) => shared(a, b)))))
  };
  const free = runs.filter((r) => r.method === method);
  randomness[name] = Number((free.reduce((sum, r) => sum + r.after, 0) / free.reduce((sum, r) => sum + r.before, 0)).toFixed(2));
}

for (const id of REWRITE_TYPES) {
  const mine = rewrites.filter((r) => r.type.id === id && r.group === 0);
  const texts = {};
  for (const token of mine.flatMap((r) => r.ids)) texts[token] ??= tokenizer.decode([token]);
  const out = {
    prompt: mine[0].type.prompt, key: KEY, openingTokens: OPENING_TOKENS, texts,
    rewrites: Object.fromEntries(methods.map((method) => [method.id, mine.filter((r) => r.method === method).map((r) => r.ids)]))
  };
  writeFileSync(new URL(`../public/recorded/rewrites-${id}.json`, import.meta.url), JSON.stringify(out));
}
const out = { runs: RUNS, temperature: TEMPERATURE, types, rewrites: REWRITES, rewriteSets: REWRITE_TYPES.length * REWRITE_KEYS, variety, randomness };
writeFileSync(new URL("../shared/compared.json", import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(JSON.stringify(out, null, 1));
