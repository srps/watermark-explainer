// Compare methods: one model, one key, and three published ways to mark a
// word choice. Everything shown is computed here by the code in shared/.
import { useEffect, useMemo, useState } from "preact/hooks";
import type { ComponentChildren } from "preact";
import compared from "../shared/compared.json";
import { CONTENT_TYPES } from "../shared/contentTypes";
import { keyBytes, METHODS, type MethodId } from "../shared/methods";
import { replay, type RecordedTake } from "../shared/take";
import { wordGroups } from "../shared/textgrain";
import type { StepResult } from "../shared/watermark";
import { formatProbability, tokenLabel, VerdictBadge } from "./readings";
import { Link } from "./router";
import { Button, Card, ExternalLink, KeyInput, SectionTitle } from "./ui";
import { readParam, writeParam } from "./urlState";

const LINK_CLASS = "text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200";
const IDS: MethodId[] = ["synthid", "textgrain", "keyed"];
const ABOUT: Record<MethodId, { name: string; how: string }> = {
  synthid: { name: "SynthID-Text", how: "For each candidate word, the key produces 30 values, each 0 or 1. Thirty rounds then move probability towards the words with a 1. The next word is drawn at random from the resulting odds." },
  textgrain: { name: "textGrain", how: "The key sorts the vocabulary into 32 groups and changes the odds of each group. It is set to remove about 36% of the randomness in each choice. The next word is drawn at random from the resulting odds." },
  keyed: { name: "Keyed draw", how: "The key gives every word a number between 0 and 1. The method combines that number with the word's odds and writes the word with the highest score. The same key, preceding words, and odds always give the same word." }
};

export function Compare() {
  return (
    <div>
      <SectionTitle
        level={1}
        sub="Claude, the Gemini app, and ChatGPT in the EU watermark text by using a secret key when they pick words. This page runs three published methods on the same small model so that you can compare them."
        title="Compare watermarking methods"
      />
      <div className="mb-14 grid gap-3 md:grid-cols-3">
        {IDS.map((id) => (
          <Card className="p-4 sm:p-5" key={id}>
            <h2 className="text-base font-semibold text-neutral-100">{ABOUT[id].name}</h2>
            <p className="mt-2 text-sm leading-6 text-neutral-400">{ABOUT[id].how}</p>
          </Card>
        ))}
      </div>

      <section className="mb-14">
        <SectionTitle sub="The model's odds come from a recorded story. Use a different key to see how each method changes them." title="How a key changes the odds of one word" />
        <OneChoice />
      </section>

      <section className="mb-14">
        <SectionTitle
          sub="Each method wrote six versions with the same prompt, key, and opening words. Only the random numbers were different."
          title="Repeating the same prompt"
        />
        <Rewrites />
        <Variety />
      </section>

      <section className="mb-14">
        <SectionTitle sub="Each method has its own detector, which needs only the text and the key." title="Detection rates by type of text" />
        <Detection />
      </section>

      <section>
        <SectionTitle sub="Based on public statements, checked in December 2026." title="Which companies use which method" />
        <WhoUsesWhat />
      </section>
    </div>
  );
}

function useRecording<T>(name: string): { data: T | null; failed: boolean } {
  const [state, setState] = useState<{ name: string; data: T | null; failed: boolean }>({ name, data: null, failed: false });
  useEffect(() => {
    let current = true;
    fetch(`/recorded/${name}.json`)
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`))))
      .then(
        (data: T) => { if (current) setState({ name, data, failed: false }); },
        () => { if (current) setState({ name, data: null, failed: true }); }
      );
    return () => { current = false; };
  }, [name]);
  return state.name === name ? state : { data: null, failed: false };
}

function Loading({ failed }: { failed: boolean }) {
  return (
    <Card className="flex min-h-64 items-center justify-center p-5 text-sm text-neutral-400">
      {failed ? <span role="alert">The recording could not be loaded. Check your connection and reload the page.</span> : "Loading the recording"}
    </Card>
  );
}

// ---------------------------------------------------------------------------

const CHOICES = 6;
const MANY_KEYS = 500;
const ROWS = 6;

/** Keys handled before the page gets to redraw. */
const KEYS_AT_ONCE = 20;

/** The most open choices in a text, in reading order. Skips places where the
 * likeliest tokens are pieces of words, which are hard to read in a table. */
function openChoices(steps: StepResult[]): number[] {
  return steps
    .map((step, i) => ({ i, step }))
    .filter(({ step }) => step.contextIds.length === 4 && !step.repeatedContext && step.candidates.slice(0, ROWS).every((c) => /^ [a-z]{2,}$/.test(c.text)))
    .sort((a, b) => b.step.entropy - a.step.entropy)
    .slice(0, CHOICES)
    .map(({ i }) => i)
    .sort((a, b) => a - b);
}

function OneChoice() {
  const { data, failed } = useRecording<RecordedTake>("story");
  const steps = useMemo(() => (data ? replay(data).plain : null), [data]);
  const places = useMemo(() => (steps ? openChoices(steps) : []), [steps]);
  const [place, setPlace] = useState(0);
  const [key, setKey] = useState("demo-key-001");
  const [tries, setTries] = useState(1);
  /** How many keys the odds are averaged over so far, or null for one key. */
  const [average, setAverage] = useState<{ keys: number; sums: Record<MethodId, number[]> } | null>(null);

  const index = places[place];
  const step = steps?.[index] as StepResult;
  const oddsWith = (id: MethodId, k: string) => METHODS[id].odds(
    k, step.contextIds.slice(-METHODS[id].context), step.candidates.map((c) => c.id), step.candidates.map((c) => c.baseProb)
  );
  useEffect(() => {
    if (!average || average.keys >= MANY_KEYS) return;
    const timer = setTimeout(() => {
      const sums = Object.fromEntries(IDS.map((id) => {
        const sum = [...average.sums[id]];
        for (let n = 0; n < KEYS_AT_ONCE; n++) oddsWith(id, `average-${average.keys + n}`).forEach((p, j) => { sum[j] += p; });
        return [id, sum];
      })) as Record<MethodId, number[]>;
      setAverage({ keys: average.keys + KEYS_AT_ONCE, sums });
    });
    return () => clearTimeout(timer);
  }, [average]);
  const startAverage = () => {
    const zeros = () => step.candidates.map(() => 0);
    setAverage({ keys: 0, sums: { synthid: zeros(), textgrain: zeros(), keyed: zeros() } });
  };
  const averaged = average !== null && average.keys > 0;
  const view = useMemo(() => {
    if (!step) return null;
    const base = step.candidates.map((c) => c.baseProb);
    const result = Object.fromEntries(IDS.map((id) => [id, averaged ? average.sums[id].map((x) => x / average.keys) : oddsWith(id, key)])) as Record<MethodId, number[]>;
    // Each method's favorite, then the model's likeliest words. Averages all
    // end up near the model's odds, so there the model's order is enough.
    const favorites = averaged ? [] : IDS.map((id) => result[id].indexOf(Math.max(...result[id])));
    const rows = [...new Set([...favorites, ...base.map((_, j) => j).sort((a, b) => base[b] - base[a])])]
      .slice(0, ROWS)
      .sort((a, b) => base[b] - base[a]);
    const groups = averaged ? null : wordGroups(keyBytes(key), step.contextIds.slice(-3), step.candidates.map((c) => c.id));
    return { base, result, rows, groups };
  }, [step, key, average]);

  if (!steps || !step || !view) return <Loading failed={failed} />;
  const before = steps.slice(Math.max(0, index - 12), index).map((s) => s.chosenToken).join("").trim();
  const sharedGroup = view.groups && view.rows.some((j) => view.rows.some((k) => k !== j && view.groups![j] === view.groups![k]));

  return (
    <Card>
      <div className="border-b border-neutral-800 p-4 sm:p-5">
        <p className="text-lg leading-8 text-neutral-200">…{before} <span className="border-b-2 border-emerald-500 text-emerald-300">?</span></p>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Button onClick={() => { setTries(tries + 1); setKey(`key-${tries}`); setAverage(null); }} tone="primary">Use a different key</Button>
          <KeyInput label="key" onChange={(next) => { setKey(next); setAverage(null); }} value={key} />
          <Button aria-pressed={average !== null} className="aria-pressed:border-emerald-500/70 aria-pressed:text-emerald-200" onClick={() => (average ? setAverage(null) : startAverage())} tone="choice">Average {MANY_KEYS} keys</Button>
          <Button onClick={() => { setPlace((place + 1) % places.length); setAverage(null); }}>Next example</Button>
        </div>
      </div>
      <div className="p-4 sm:p-5">
        <table className="w-full table-fixed text-left">
          <caption className="sr-only">Odds of each word under each method</caption>
          <thead>
            <tr className="align-bottom text-[11px] text-neutral-400 sm:text-xs">
              <th className="w-[24%] pb-2 font-medium" scope="col">word</th>
              <th className="pb-2 font-medium" scope="col">model</th>
              {IDS.map((id) => <th className="pb-2 pr-2 font-medium" key={id} scope="col">{ABOUT[id].name}</th>)}
            </tr>
          </thead>
          <tbody>
            {view.rows.map((j) => (
              <tr className="border-t border-neutral-900 align-top" key={step.candidates[j].id}>
                <th className="py-2.5 pr-2 text-sm font-semibold break-words text-neutral-100" scope="row">{tokenLabel(step.candidates[j].text)}</th>
                <td className="py-2.5 pr-2 sm:pr-4"><Odds base={view.base[j]} color="bg-sky-500" p={view.base[j]} /></td>
                {IDS.map((id) => (
                  <td className="py-2.5 pr-2 sm:pr-4" key={id}>
                    <Odds base={view.base[j]} color="bg-emerald-500" p={view.result[id][j]} />
                    {id === "textgrain" && view.groups ? <span className="mt-1 block text-[11px] text-neutral-400">group {view.groups[j] + 1}</span> : null}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p aria-live="polite" className="reading-rail mt-4 text-sm leading-6 text-neutral-300">
          {averaged
            ? `This is the average over ${average.keys} keys. For all three methods it is close to the model's original odds, and it gets closer with more keys.`
            : "The white line marks the model's original odds. With one key, the keyed draw puts all the probability on one word. SynthID-Text often puts most of it on one word, and textGrain usually spreads it over several."}
          {sharedGroup ? " textGrain changes the odds of all words in a group by the same factor." : ""}
          {" "}Some rows show only the start of a word, because the model writes in word pieces.
        </p>
      </div>
    </Card>
  );
}

function Odds({ p, base, color }: { p: number; base: number; color: string }) {
  return (
    <>
      <span className="font-mono text-xs tabular-nums text-neutral-200">{p === 1 ? "100%" : formatProbability(p)}</span>
      <span className="relative mt-1 block h-2 bg-neutral-900">
        <span className={`block h-full rounded-r-sm transition-[width] duration-300 motion-reduce:transition-none ${color}`} style={{ width: `${p * 100}%` }} />
        <span aria-hidden="true" className="absolute inset-y-[-2px] w-px bg-neutral-200" style={{ left: `${base * 100}%` }} />
      </span>
    </>
  );
}

// ---------------------------------------------------------------------------

interface RewriteRecording {
  prompt: string;
  key: string;
  openingTokens: number;
  texts: Record<number, string>;
  rewrites: Record<MethodId, number[][]>;
}

const REWRITE_TYPES = CONTENT_TYPES.filter((t) => ["story", "letter", "explanation"].includes(t.id));

function Rewrites() {
  const [type, setType] = useState(() => REWRITE_TYPES.find((t) => t.id === readParam("text")) ?? REWRITE_TYPES[0]);
  const [version, setVersion] = useState(0);
  const { data, failed } = useRecording<RewriteRecording>(`rewrites-${type.id}`);
  const count = compared.rewrites;

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {REWRITE_TYPES.map((t) => (
          <Button aria-pressed={t === type} className="aria-pressed:border-emerald-500/70 aria-pressed:text-emerald-200" key={t.id} onClick={() => { setType(t); setVersion(0); writeParam("text", t.id); }} tone="choice">{t.title}</Button>
        ))}
        <Button className="sm:ml-auto" onClick={() => setVersion((version + 1) % count)} tone="primary">{version + 1 < count ? "Show next version" : "Show version 1"}</Button>
        <span aria-live="polite" className="text-xs text-neutral-400 tabular-nums">version {version + 1} of {count}</span>
      </div>
      {data ? (
        <div className="grid gap-3 md:grid-cols-3">
          {IDS.map((id) => <Version data={data} id={id} key={id} version={version} />)}
        </div>
      ) : <Loading failed={failed} />}
      <p className="mt-3 text-xs leading-5 text-neutral-400">
        Prompt: “{type.prompt}” Gray text is identical to the start of version 1.
      </p>
    </div>
  );
}

function Version({ data, id, version }: { data: RewriteRecording; id: MethodId; version: number }) {
  const first = data.rewrites[id][0];
  const ids = data.rewrites[id][version];
  const reading = useMemo(() => METHODS[id].detect(ids, data.key), [id, ids, data]);
  const parts = ids.findIndex((token, i) => token !== first[i]);
  const same = parts < 0 && ids.length === first.length;
  const split = version === 0 ? 0 : parts < 0 ? ids.length : parts;
  const text = (tokens: number[]) => tokens.map((token) => data.texts[token]).join("");
  return (
    <Card className="flex min-w-0 flex-col">
      <header className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-neutral-900 px-4 py-2">
        <h3 className="text-sm font-semibold text-neutral-100">{ABOUT[id].name}</h3>
        <VerdictBadge verdict={reading.verdict} />
      </header>
      <p className="border-b border-neutral-900 px-4 py-2 text-xs leading-5 text-neutral-300">
        {version === 0 ? "Version 1" : same ? "Identical to version 1" : `Differs from version 1 after ${split} tokens`}
      </p>
      <div className="max-h-80 overflow-y-auto px-4 py-3 text-sm leading-6 whitespace-pre-wrap text-neutral-100" tabIndex={0}>
        <span className="text-neutral-500">{text(ids.slice(0, split))}</span>{text(ids.slice(split))}
      </div>
    </Card>
  );
}

function Variety() {
  const row = (label: string, value: (id: MethodId | "plain") => ComponentChildren) => (
    <tr className="border-t border-neutral-900">
      <th className="py-2.5 pr-3 text-left text-xs font-medium text-neutral-300 sm:text-sm" scope="row">{label}</th>
      {(["plain", ...IDS] as const).map((id) => <td className="py-2.5 pr-2 font-mono text-sm tabular-nums text-neutral-100" key={id}>{value(id)}</td>)}
    </tr>
  );
  return (
    <div className="mt-8">
      <h3 className="text-base font-semibold text-neutral-100">Results from {compared.rewriteSets * compared.rewrites} texts per method</h3>
      <table className="mt-2 w-full table-fixed text-left">
        <thead>
          <tr className="align-bottom text-[11px] text-neutral-400 sm:text-xs">
            <td className="w-[32%] pb-2" />
            <th className="pb-2 pr-2 font-medium" scope="col">no watermark</th>
            {IDS.map((id) => <th className="pb-2 pr-2 font-medium" key={id} scope="col">{ABOUT[id].name}</th>)}
          </tr>
        </thead>
        <tbody>
          {row(`different texts among ${compared.rewrites} versions (average)`, (id) => compared.variety[id].different.toFixed(1))}
          {row("matching tokens before two versions differ (median)", (id) => compared.variety[id].sharedTokens)}
          {row("randomness kept in each choice", (id) => `${Math.round(compared.randomness[id] * 100)}%`)}
        </tbody>
      </table>
      <p className="reading-rail mt-4 text-sm leading-6 text-neutral-400">
        The keyed draw can still produce different versions. When a phrase repeats within a text, all three methods skip the watermark and pick the
        next word at random. <ExternalLink className={LINK_CLASS} href="https://docs.vllm.ai/en/latest/features/watermarking/">vLLM's documentation</ExternalLink>{" "}
        also warns that several answers to one prompt can be identical. Mistral's Keyrings design reduces this by giving each request one of several sets of keys.
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------

function Detection() {
  const alarms = (id: MethodId) => CONTENT_TYPES.reduce((sum, t) => sum + typeOf(t.id)[id].falseAlarms, 0);
  const typeOf = (id: string) => compared.types[id as keyof typeof compared.types];
  return (
    <Card className="p-4 sm:p-5">
      <table className="w-full table-fixed text-left">
        <caption className="pb-3 text-left text-xs leading-5 text-neutral-400">Watermarked texts detected, out of {compared.runs} for each type and method</caption>
        <thead>
          <tr className="text-[11px] text-neutral-400 sm:text-xs">
            <th className="w-[31%] pb-2 font-medium" scope="col">type of text</th>
            {IDS.map((id) => <th className="pb-2 pr-2 font-medium" key={id} scope="col">{ABOUT[id].name}</th>)}
          </tr>
        </thead>
        <tbody>
          {CONTENT_TYPES.map((type) => (
            <tr className="border-t border-neutral-900" key={type.id}>
              <th className="py-2.5 pr-2 text-sm font-medium text-neutral-100" scope="row">{type.title}</th>
              {IDS.map((id) => {
                const { detected, tooShort } = typeOf(type.id)[id];
                return (
                  <td className="py-2.5 pr-3 sm:pr-6" key={id}>
                    <span className="text-xs text-neutral-200 tabular-nums">{tooShort > compared.runs / 2 ? "too short" : detected}</span>
                    <span aria-hidden="true" className="mt-1 block h-2 bg-neutral-900"><span className="block h-full rounded-r-sm bg-emerald-500" style={{ width: `${(detected / compared.runs) * 100}%` }} /></span>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="reading-rail mt-4 text-xs leading-5 text-neutral-400">
        A text counts as detected if text without a watermark would score as high at most 1% of the time. On {compared.runs * CONTENT_TYPES.length} texts
        without a watermark, the false alarms were {IDS.map((id) => `${ABOUT[id].name} ${alarms(id)}`).join(", ")}. These counts come from a separate
        run, so they can differ by one or two from the Content types page. The results apply to this site's small model and the default settings of the
        published code. Anthropic, Google, and OpenAI use larger models and have not published their settings, so this table does not show which company's
        watermark is most reliable.
      </p>
    </Card>
  );
}

// ---------------------------------------------------------------------------

interface Provider { who: string; method: string; known: string; href: string }

const PROVIDERS: Provider[] = [
  { who: "Claude", method: "A version of SynthID-Text", known: "Anthropic has named the method but has not published its settings.", href: "https://www.anthropic.com/news/claude-text-watermark" },
  { who: "Gemini app", method: "SynthID-Text", known: "Google has named the method and published code for it.", href: "https://deepmind.google/models/synthid/" },
  { who: "Grok API", method: "SynthID-Text", known: "Off by default. API customers can turn it on.", href: "https://docs.grok.com/developers/advanced-api-usage/watermarking" },
  { who: "ChatGPT and Codex", method: "textGrain", known: "On for eligible text in the EU. OpenAI has published code but not the settings it uses.", href: "https://openai.com/index/eu-text-provenance/" },
  { who: "Mistral", method: "Not named", known: "Chat answers are watermarked, and API customers can turn it on. Mistral has published a method called Keyrings, which builds on the keyed draw, but has not said whether its products use it.", href: "https://mistral.ai/news/keyrings-textorca-watermark/" },
  { who: "Microsoft 365 Copilot", method: "Not named", known: "Microsoft says that generated text is watermarked but does not name the method.", href: "https://learn.microsoft.com/en-us/copilot/manage/content-provenance-ai-generated" }
];

function WhoUsesWhat() {
  return (
    <>
      <dl className="border-b border-neutral-800">
        {PROVIDERS.map((p) => (
          <div className="grid gap-x-6 gap-y-1 border-t border-neutral-800 py-4 sm:grid-cols-[11rem_13rem_minmax(0,1fr)]" key={p.who}>
            <dt className="text-sm font-semibold text-neutral-100">{p.who}</dt>
            <dd className="text-sm text-emerald-300">{p.method}</dd>
            <dd className="text-sm leading-6 text-neutral-400">{p.known} <ExternalLink className={LINK_CLASS} href={p.href}>Source</ExternalLink></dd>
          </div>
        ))}
      </dl>
      <p className="reading-rail mt-4 text-xs leading-5 text-neutral-400">
        The keyed draw is available in vLLM, software for running open models. The textGrain and keyed draw code on this page gives the same results as
        OpenAI's and vLLM's own code in our tests, and SynthID-Text is checked against Google DeepMind's. The{" "}
        <Link className={LINK_CLASS} to="/limits">Limits page</Link> describes more designs.
      </p>
    </>
  );
}
