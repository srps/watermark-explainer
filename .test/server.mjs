// Checks the live writer's server without the real model: what it refuses,
// what it charges, and that the browser rebuilds exactly what it wrote.
import { existsSync, readFileSync } from "node:fs";
import { createHandler, SECONDS_PER_RUN } from "../server/handler.ts";
import { closedLimits, memoryLimits, redisLimits, redisSettings } from "../server/limits.ts";
import { replayer } from "../shared/take.ts";
import { ModelTokenizer } from "../shared/tokenizer.ts";
import { write } from "../shared/writer.ts";

const tokenizerPath = new URL("../public/model/tokenizer.json", import.meta.url);
if (!existsSync(tokenizerPath)) {
  console.log("  skip  run `npm run model` first");
  process.exit(0);
}
const tokenizer = new ModelTokenizer(JSON.parse(readFileSync(tokenizerPath)));
let failed = 0;
const check = (ok, name) => {
  if (!ok) failed++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}`);
};

/** Odds that depend on the text so far, over 40 ordinary tokens. */
const words = Array.from({ length: 40 }, (_, i) => 500 + i * 7);
const fake = {
  async next(_slot, ids) {
    const mix = ids.slice(-3).reduce((sum, id) => (sum * 31 + id) % 9973, 7);
    return words.map((id, i) => ({ id, logprob: -((mix * (i + 1)) % 97) / 20, text: tokenizer.decode([id]) }));
  }
};
const settings = { prompt: "Tell me a story.", key: "test-key", temperature: 0.7, seed: 4 };
const post = (body, headers = {}) => new Request("http://localhost/api/write", { method: "POST", headers, body: JSON.stringify(body) });
const order = { ...settings, runs: ["marked", "plain"] };
const limits = (over = {}) => memoryLimits({ secondsPerDay: 1000, runsPerVisitorPerHour: 100, secondsPerRun: SECONDS_PER_RUN, ...over });
const handler = (over = {}) => createHandler({ tokenizer, limits: limits(), model: async () => fake, processorSeconds: () => 0, ...over });
const lines = async (response) => (await response.text()).trim().split("\n").map((line) => JSON.parse(line));
const refusal = async (response) => `${response.status} ${(await response.json()).reason}`;

{
  const received = await lines(await handler()(post(order)));
  check(received.at(-1).done === true, "a finished take ends with a done line");
  const texts = {};
  const sample = { marked: replayer(settings, "marked", texts), plain: replayer(settings, "plain", texts) };
  const rebuilt = { marked: [], plain: [] };
  for (const { run, odds, texts: fresh } of received.slice(0, -1)) {
    Object.assign(texts, fresh);
    rebuilt[run].push(sample[run](odds));
  }
  for (const run of order.runs) {
    const local = [];
    for await (const step of write(fake, { ...settings, prompt: tokenizer.chatPrompt(settings.prompt), watermark: run === "marked", slot: 0 })) local.push(step);
    check(local.length > 0 && JSON.stringify(local) === JSON.stringify(rebuilt[run]), `${run}: the browser rebuilds all ${local.length} steps exactly`);
  }
}

const bad = [
  ["an empty prompt", { ...order, prompt: " " }], ["a long prompt", { ...order, prompt: "a".repeat(1501) }],
  ["a prompt with too many tokens", { ...order, prompt: "ʘ".repeat(1500) }], ["a missing key", { ...order, key: undefined }],
  ["a wild temperature", { ...order, temperature: 9 }], ["a fractional seed", { ...order, seed: 1.5 }],
  ["no runs", { ...order, runs: [] }], ["repeated runs", { ...order, runs: ["plain", "plain"] }], ["an unknown run", { ...order, runs: ["other"] }], ["no object", null]
];
for (const [name, body] of bad) check((await refusal(await handler()(post(body)))) === "400 invalid", `refuses ${name}`);
check((await handler()(new Request("http://localhost/api/write"))).status === 405, "refuses other methods");
check((await handler()(post(order, { "sec-fetch-site": "cross-site" }))).status === 403, "refuses other sites");

{
  const handle = handler({ limits: limits({ runsPerVisitorPerHour: 2 }) });
  const from = (ip) => handle(post({ ...order, runs: ["plain"] }, { "x-real-ip": ip }));
  await (await from("2001:db8:1:2::1")).text();
  await (await from("2001:db8:1:2:ffff::9")).text();
  check((await refusal(await from("2001:0db8:0001:0002::3"))) === "429 visitor", "one IPv6 network counts as one visitor");
  check((await from("2001:db8:1:3::1")).status === 200, "another network still gets in");
}
{
  let used = 0;
  const handle = handler({ limits: limits({ secondsPerDay: SECONDS_PER_RUN + 9 }), processorSeconds: () => (used += 2.5) });
  let served = 0;
  for (; served < 50; served++) {
    const response = await handle(post(order));
    if (response.status !== 200) { check((await refusal(response)) === "503 budget", "stops when the day's budget is used"); break; }
    await response.text();
  }
  check(served === 4, `runs are charged what they used, not what they reserved (${served} runs)`);
}
{
  const settled = [];
  const counted = { admit: async () => ({ refused: null, settle: async (seconds) => void settled.push(seconds) }) };
  const kept = [];
  const slow = { next: async (...args) => { await new Promise((r) => setTimeout(r, 5)); return fake.next(...args); } };
  const handle = handler({ limits: counted, model: async () => slow, keepAlive: (work) => kept.push(work) });
  const reader = (await handle(post(order))).body.getReader();
  await reader.read();
  await reader.cancel();
  await Promise.all(kept);
  check(settled.length === 1, "a visitor who leaves still gets the unused budget returned");
  check((await handle(post(order))).status === 200, "and the next visitor is served");
}
{
  let busy = 0, most = 0;
  const watched = { next: async (...args) => { most = Math.max(most, ++busy); await new Promise((r) => setTimeout(r, 1)); busy--; return fake.next(...args); } };
  const handle = handler({ model: async () => watched, limits: limits({ runsPerVisitorPerHour: 1 }) });
  const from = (ip) => handle(post({ ...order, runs: ["plain"] }, { "x-real-ip": ip }));
  const first = await from("10.0.0.1");
  const refused = await from("10.0.0.1");
  const second = await from("10.0.0.2");
  await Promise.all([first.text(), second.text()]);
  check(refused.status === 429 && most === 1, "a refused visitor does not let two takes run at once");
}
{
  const settled = [];
  const counted = { admit: async () => ({ refused: null, settle: async (seconds) => void settled.push(seconds) }) };
  const stuck = { next: (_slot, _ids, _count, signal) => new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))) };
  for (const [name, model] of [["model", async () => stuck], ["start", () => new Promise(() => {})]]) {
    const response = await handler({ limits: counted, model, secondsPerRun: 0.05 })(post(order));
    const ended = await Promise.race([response.text().then(() => true), new Promise((r) => setTimeout(r, 1000, false))]);
    check(ended, `the time limit ends a run whose ${name} hangs`);
  }
  check(settled.length === 2, "and both runs are settled");
}
{
  const error = console.error;
  console.error = () => {};
  const down = handler({ limits: { admit: async () => { throw new Error("no counter"); } } });
  check((await refusal(await down(post(order)))) === "503 down", "refuses when the counter is unreachable");
  const broken = handler({ model: async () => { throw new Error("no model"); } });
  check((await (await broken(post(order))).text()) === "", "a model failure sends no done line");
  console.error = error;
}

check((await refusal(await handler({ limits: closedLimits })(post(order)))) === "503 off", "without a counter, live runs are off");
check(redisSettings({ STORE_KV_REST_API_URL: "https://a", STORE_KV_REST_API_TOKEN: "b" })?.token === "b", "finds a database whose settings have a prefix");
check(redisSettings({ KV_REST_API_URL: "https://a", KV_REST_API_READ_ONLY_TOKEN: "b" }) === null, "never uses the read-only password");

if (process.env.TEST_REDIS_URL) {
  const shared = () => redisLimits(process.env.TEST_REDIS_URL, process.env.TEST_REDIS_TOKEN, { secondsPerDay: 100, runsPerVisitorPerHour: 3, secondsPerRun: 30 });
  const [a, b] = [shared(), shared()];
  const answers = await Promise.all(Array.from({ length: 8 }, (_, i) => (i % 2 ? a : b).admit(`10.0.0.${i}`)));
  const admitted = answers.filter((x) => x.refused === null);
  check(admitted.length === 3 && answers.every((x) => x.refused === null || x.refused === "budget"), "redis: eight visitors at once cannot overspend the day");
  await Promise.all(admitted.map((x) => x.settle(1)));
  const again = [];
  for (let i = 0; i < 4; i++) { const x = await a.admit("10.9.9.9"); again.push(x.refused); await x.settle?.(1); }
  check(again.join() === ",,,visitor", "redis: refunds reopen the budget, and one visitor stops at three runs");
}

console.log(`\nserver: ${failed} failed`);
process.exit(failed ? 1 : 0);
