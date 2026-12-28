// Checks the recorded runs of the real model: what the site plays back must
// be what the detector sees, including after a reader copies the text.
import { existsSync, readFileSync } from "node:fs";
import { ModelTokenizer } from "../shared/tokenizer.ts";
import { CONTENT_TYPES } from "../shared/contentTypes.ts";
import { evidenceCurve } from "../shared/synthid.ts";
import { changedByWatermark, clearestChange, forkIndex, forkWords, replay, wordAt } from "../shared/take.ts";
import { detectTokenIds } from "../shared/watermark.ts";

const read = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const measured = read("../shared/measured.json");
const tokenizerPath = new URL("../public/model/tokenizer.json", import.meta.url);
const tokenizer = existsSync(tokenizerPath) ? new ModelTokenizer(JSON.parse(readFileSync(tokenizerPath))) : null;
let failed = 0;
const check = (ok, name) => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}`);
};

for (const type of CONTENT_TYPES) {
  const recorded = read(`../public/recorded/${type.id}.json`);
  const take = replay(recorded);
  const ids = take.marked.map((s) => s.chosenId);
  const detection = detectTokenIds(ids, recorded.settings.key);
  const curve = evidenceCurve(detection);
  const fork = forkIndex(take);

  check(recorded.settings.prompt === type.prompt, `${type.id}: recorded from the current prompt`);
  check(measured.types[type.id] !== undefined, `${type.id}: has a measured detection rate`);
  check(Math.abs(curve.at(-1) - detection.z) < 1e-9, `${type.id}: evidence curve ends at the reported score`);
  check(
    detection.steps.every((s, i) => s.scored === take.marked[i].watermarked && (!s.scored || s.gValues.join() === take.marked[i].gOfChosen.join())),
    `${type.id}: detector rebuilds the marks from token IDs and key`
  );
  check(fork === null || take.marked[fork] && changedByWatermark(take.marked[fork]), `${type.id}: the runs split where the watermark changed a pick`);
  check(take.plain.every((s) => !changedByWatermark(s)), `${type.id}: nothing is changed in the plain run`);
  if (tokenizer) {
    const pasted = tokenizer.encode(tokenizer.decode(ids)).map((p) => p.id);
    check(detectTokenIds(pasted, recorded.settings.key).verdict === detection.verdict, `${type.id}: pasted text gets the same verdict`);
  }
}

// The examples the home page opens with: words shown whole, and a change that
// is easy to follow.
const EXAMPLES = {
  story: { split: ["island", "seaside"], clearest: ["beyond", "ahead"] },
  letter: { split: ["", ""], clearest: ["towns", "cities"] },
  explanation: { split: ["Rayzer's", "Ray Theory"], clearest: ["colors", "frequencies"] }
};
for (const [id, { split, clearest }] of Object.entries(EXAMPLES)) {
  const take = replay(read(`../public/recorded/${id}.json`));
  const words = forkWords(take, forkIndex(take));
  check([words.plain, words.marked].join() === split.join(), `${id}: the split reads “${words.plain}” and “${words.marked}”`);
  const index = clearestChange(take.marked);
  const step = take.marked[index];
  const shown = [step.candidates[step.plainIndex].text.trim(), wordAt(take.marked, index)];
  check(shown.join() === clearest.join(), `${id}: the example opens on “${shown[1]}” in place of “${shown[0]}”`);
}

if (!tokenizer) console.log("  skip  pasted-text checks: run `npm run model` first");
console.log(`\nrecorded runs: ${failed} failed`);
process.exit(failed ? 1 : 0);
