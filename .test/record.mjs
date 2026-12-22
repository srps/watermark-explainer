// Records one take per content type for instant playback, and measures how
// often each type is detected. Needs `llama-server` on the PATH.
// Usage: npm run record
import { mkdirSync, writeFileSync } from "node:fs";
import { MAX_TOKENS, write } from "../shared/writer.ts";
import { CONTENT_TYPES } from "../shared/contentTypes.ts";
import { replay } from "../shared/take.ts";
import { detectTokenIds } from "../shared/watermark.ts";
import { tokenizer, withModel } from "./llama.mjs";

const RUNS = 24;
const SLOTS = 24;
const TEMPERATURE = 0.7;
const KEY = "demo-key-001";
const outDir = new URL("../public/recorded/", import.meta.url);
mkdirSync(outDir, { recursive: true });

const median = (list) => [...list].sort((a, b) => a - b)[list.length >> 1];
const flagged = (d) => d.verdict === "strong" || d.verdict === "likely";

await withModel(SLOTS, async (model) => {
  const jobs = CONTENT_TYPES.flatMap((type) =>
    Array.from({ length: RUNS }, (_, run) => [true, false].map((watermark) => ({ type, run, watermark }))).flat()
  );
  const queue = [...jobs];
  await Promise.all(Array.from({ length: SLOTS }, async (_, slot) => {
    for (let job = queue.shift(); job; job = queue.shift()) {
      const key = job.run === 0 ? KEY : `measure-${job.run}`;
      job.steps = [];
      for await (const step of write(model, {
        prompt: tokenizer.chatPrompt(job.type.prompt), key, watermark: job.watermark, temperature: TEMPERATURE, seed: job.run + 1, slot
      })) job.steps.push(step);
      job.detection = detectTokenIds(job.steps.map((s) => s.chosenId), key);
    }
  }));

  const measured = {};
  for (const type of CONTENT_TYPES) {
    const marked = jobs.filter((j) => j.type === type && j.watermark);
    const plain = jobs.filter((j) => j.type === type && !j.watermark);
    measured[type.id] = {
      detected: marked.filter((j) => flagged(j.detection)).length,
      tooShort: marked.filter((j) => j.detection.verdict === "inconclusive").length,
      falseAlarms: plain.filter((j) => flagged(j.detection)).length,
      medianZ: Number(median(marked.map((j) => j.detection.z)).toFixed(1)),
      medianTokens: median(marked.map((j) => j.steps.length)),
      bits: Number(median(marked.map((j) => j.steps.reduce((sum, s) => sum + s.entropy / Math.LN2, 0) / j.steps.length)).toFixed(2))
    };

    const texts = {};
    const odds = (steps) => steps.map((s) => s.candidates.flatMap((c) => {
      texts[c.id] = c.text;
      return [c.id, Number(c.baseProb.toPrecision(5))];
    }));
    const recorded = {
      settings: { prompt: type.prompt, key: KEY, temperature: TEMPERATURE, seed: 1 },
      texts, marked: odds(marked[0].steps), plain: odds(plain[0].steps)
    };
    const same = (steps, job) => steps.map((s) => s.chosenId).join() === job.steps.map((s) => s.chosenId).join();
    const played = replay(recorded);
    if (!same(played.marked, marked[0]) || !same(played.plain, plain[0])) throw new Error(`${type.id}: the recording does not replay`);
    writeFileSync(new URL(`${type.id}.json`, outDir), JSON.stringify(recorded));
    console.log(type.id.padEnd(13), JSON.stringify(measured[type.id]), "\n   ", tokenizer.decode(marked[0].steps.map((s) => s.chosenId)).slice(0, 260).replaceAll("\n", " / "));
  }
  writeFileSync(new URL("../shared/measured.json", import.meta.url), `${JSON.stringify({ runs: RUNS, temperature: TEMPERATURE, maxTokens: MAX_TOKENS, types: measured }, null, 2)}\n`);
});
