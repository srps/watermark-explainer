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
  synthid: { name: "SynthID-Text", how: "The key flips 30 coins for every word. In each of 30 rounds, words that came up heads take odds from words that didn't. The dice then pick from the new odds." },
  textgrain: { name: "textGrain", how: "The key sorts the vocabulary into 32 groups and raises or lowers each group. It aims to use up about 36% of the randomness in the choice. The dice do the rest." },
  keyed: { name: "Keyed draw", how: "The key gives every word a fixed lucky number. The word with the best mix of luck and odds is written. No dice are rolled." }
};

export function Compare() {
  return (
    <div>
      <SectionTitle
        level={1}
        sub="Claude, the Gemini app, and ChatGPT in the EU mark text by letting a secret key influence which words get picked. The methods differ. Here are three published ones, run on the same small model."
        title="Three ways to mark a text"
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
        <SectionTitle sub="These are real odds from the model on this site. Change the key and see what each method does to them." title="The same choice, three times" />
        <OneChoice />
      </section>

      <section className="mb-14">
        <SectionTitle
          sub="Every version below has the same prompt, the same key, and the same first few words. Only the dice change."
          title="Ask for the text again"
        />
        <Rewrites />
        <Variety />
      </section>

      <section className="mb-14">
        <SectionTitle sub="Each method has its own detector, which needs the text and the key." title="How often the mark is found" />
        <Detection />
      </section>

      <section>
        <SectionTitle sub="What each company has said in public, as of December 2026." title="Who uses what" />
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
          <Button onClick={() => { setTries(tries + 1); setKey(`key-${tries}`); setAverage(null); }} tone="primary">Try another key</Button>
          <KeyInput label="key" onChange={(next) => { setKey(next); setAverage(null); }} value={key} />
          <Button aria-pressed={average !== null} className="aria-pressed:border-emerald-500/70 aria-pressed:text-emerald-200" onClick={() => (average ? setAverage(null) : startAverage())} tone="choice">Average {MANY_KEYS} keys</Button>
          <Button onClick={() => { setPlace((place + 1) % places.length); setAverage(null); }}>Another choice</Button>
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
            ? `Averaged over ${average.keys} keys, all three methods come close to the model's own odds, and more keys bring them closer. None of them favors a word for good.`
            : "The white tick is where the model started. With one key, the keyed draw settles on a single word. SynthID-Text often comes close to that, while textGrain usually leaves several words in play."}
          {sharedGroup ? " Words in the same textGrain group rise or fall together." : ""}
          {" "}Models write in pieces of words, so a row can be the start of a longer word.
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
        <Button className="sm:ml-auto" icon="replay" onClick={() => setVersion((version + 1) % count)} tone="primary">{version + 1 < count ? "Write it again" : "Back to version 1"}</Button>
        <span aria-live="polite" className="text-xs text-neutral-400 tabular-nums">version {version + 1} of {count}</span>
      </div>
      {data ? (
        <div className="grid gap-3 md:grid-cols-3">
          {IDS.map((id) => <Version data={data} id={id} key={id} version={version} />)}
        </div>
      ) : <Loading failed={failed} />}
      <p className="mt-3 text-xs leading-5 text-neutral-400">
        Prompt: “{type.prompt}” Gray words are the same as in version 1, up to the point where the two part.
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
        {version === 0 ? "The first version." : same ? "The same text as version 1." : `Parts from version 1 after ${split} tokens.`}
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
      <h3 className="text-base font-semibold text-neutral-100">Measured over {compared.rewriteSets * compared.rewrites} texts per method</h3>
      <table className="mt-2 w-full table-fixed text-left">
        <thead>
          <tr className="align-bottom text-[11px] text-neutral-400 sm:text-xs">
            <td className="w-[32%] pb-2" />
            <th className="pb-2 pr-2 font-medium" scope="col">no mark</th>
            {IDS.map((id) => <th className="pb-2 pr-2 font-medium" key={id} scope="col">{ABOUT[id].name}</th>)}
          </tr>
        </thead>
        <tbody>
          {row(`different texts in ${compared.rewrites} tries`, (id) => compared.variety[id].different.toFixed(1))}
          {row("tokens two versions share before they part", (id) => compared.variety[id].sharedTokens)}
          {row("randomness left in each choice", (id) => `${Math.round(compared.randomness[id] * 100)}%`)}
        </tbody>
      </table>
      <p className="reading-rail mt-4 text-sm leading-6 text-neutral-400">
        The keyed draw can still vary when a phrase comes back. All three methods leave a repeated phrase unmarked, so the dice decide there.
        Real services add their own ways to keep answers varied. Mistral's published Keyrings design gives each request one of several sets of keys.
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
        <caption className="pb-3 text-left text-xs leading-5 text-neutral-400">Marked texts found, out of {compared.runs} per kind of text and method</caption>
        <thead>
          <tr className="text-[11px] text-neutral-400 sm:text-xs">
            <th className="w-[31%] pb-2 font-medium" scope="col">kind of text</th>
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
        A text counts as found when chance would explain it at most once in a hundred. On {compared.runs * CONTENT_TYPES.length} texts without a mark,
        the detectors raised {IDS.map((id) => `${alarms(id)} (${ABOUT[id].name})`).join(", ")} false alarms. This was a separate run
        from the Content types page, so counts can differ by one or two. The numbers come from this site's small model and the settings in the
        published papers. The companies use bigger models and settings they haven't published, so the table can't say whose watermark works best.
      </p>
    </Card>
  );
}

// ---------------------------------------------------------------------------

interface Provider { who: string; method: string; known: string; href: string }

const PROVIDERS: Provider[] = [
  { who: "Claude", method: "A version of SynthID-Text", known: "Anthropic names the method. It has not published its settings.", href: "https://www.anthropic.com/news/claude-text-watermark" },
  { who: "Gemini app", method: "SynthID-Text", known: "Google names the method and has published code for it.", href: "https://deepmind.google/models/synthid/" },
  { who: "Grok API", method: "SynthID-Text", known: "Off unless a customer turns it on.", href: "https://docs.grok.com/developers/advanced-api-usage/watermarking" },
  { who: "ChatGPT and Codex", method: "textGrain", known: "On for eligible text in the EU. OpenAI has published code, but not the settings it uses.", href: "https://openai.com/index/eu-text-provenance/" },
  { who: "Mistral", method: "Not named", known: "Chat answers are marked, and API customers can opt in. Mistral has published Keyrings, which builds on the keyed draw, without saying that its products use it.", href: "https://mistral.ai/news/keyrings-textorca-watermark/" },
  { who: "Microsoft 365 Copilot", method: "Not named", known: "Microsoft says generated text carries a watermark, and gives no method.", href: "https://learn.microsoft.com/en-us/copilot/manage/content-provenance-ai-generated" }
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
        The keyed draw also ships in vLLM, a popular tool for running open models. This site's textGrain gives the same odds as OpenAI's published
        code, and its SynthID-Text is checked against Google DeepMind's. The keyed draw follows the published rule with this site's own hash. More designs
        are on the{" "}
        <Link className={LINK_CLASS} to="/limits">Limits page</Link>.
      </p>
    </>
  );
}
