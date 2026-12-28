// The detector as a bench: take a text, damage it, and watch the score. It
// loads the model's tokenizer only. The model itself is needed just for the
// optional rewrite.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { evidenceCurve, makeRng } from "../shared/synthid";
import { replay, type RecordedTake } from "../shared/take";
import { detectTokenIds, type DetectionResult } from "../shared/watermark";
import { MAX_PROMPT_CHARACTERS } from "../shared/writer";
import { EvidenceChart, EvidenceLegend } from "./EvidenceChart";
import { isModelCached } from "./model/engine";
import { REFUSALS, ServerRefused, writeTake } from "./model/live";
import { loadTokenizer } from "./model/loadTokenizer";
import type { ModelTokenizer, Piece } from "../shared/tokenizer";
import { formatPValue, RUN_COLORS, tokenLabel, VerdictBadge } from "./readings";
import { Button, Card, KeyInput, SectionTitle } from "./ui";
import { readParam, writeParams } from "./urlState";

const EXAMPLE = "/recorded/story.json";
const DEFAULT_KEY = "demo-key-001";
/** Keeps rescoring fast enough to follow typing. */
const MAX_CHARACTERS = 8000;
const REWRITE = "Retell this in simple words for a child:\n\n";
const MAX_REWRITE_CHARACTERS = MAX_PROMPT_CHARACTERS - REWRITE.length;

interface Examples { marked: string; plain: string }
/** Each is a percentage of the words. */
interface Damage { swapped: number; cutStart: number; cutEnd: number }
const INTACT: Damage = { swapped: 0, cutStart: 0, cutEnd: 0 };

/** Swap a share of the words for others from the same text, then cut
 * words off either end. Raising the share swaps more words and never undoes one. */
function damage(text: string, { swapped, cutStart, cutEnd }: Damage): string {
  const parts = text.split(/(\s+)/);
  const words = parts.flatMap((part, i) => (/\S/.test(part) ? [i] : []));
  const rng = makeRng(1);
  const order = words.map((i) => ({ i, rank: rng(), from: words[Math.floor(rng() * words.length)] })).sort((a, b) => a.rank - b.rank);
  const result = [...parts];
  for (const { i, from } of order.slice(0, Math.round((swapped / 100) * words.length))) result[i] = parts[from];
  // At least one word survives, even when the two cuts overlap.
  const first = Math.max(0, Math.min(words.length - 1, Math.floor((cutStart / 100) * words.length)));
  const last = Math.max(first, Math.ceil((1 - cutEnd / 100) * words.length) - 1);
  return result.slice(cutStart === 0 ? 0 : words[first], (words[last] ?? 0) + 1).join("");
}

export function Detect() {
  const [tokenizer, setTokenizer] = useState<ModelTokenizer | null>(null);
  const [examples, setExamples] = useState<Examples | null>(null);
  const [error, setError] = useState("");
  const [original, setOriginal] = useState(() => readParam("text")?.slice(0, MAX_CHARACTERS) ?? "");
  const [key, setKey] = useState(() => readParam("key") || DEFAULT_KEY);
  const [edits, setEdits] = useState(INTACT);

  useEffect(() => {
    Promise.all([loadTokenizer(), fetch(EXAMPLE).then((r) => r.json() as Promise<RecordedTake>)]).then(
      ([loaded, recorded]) => {
        const take = replay(recorded);
        const text = (run: "marked" | "plain") => loaded.decode(take[run].map((s) => s.chosenId));
        const found = { marked: text("marked"), plain: text("plain") };
        setTokenizer(loaded);
        setExamples(found);
        setOriginal((current) => current || found.marked);
      },
      () => setError("The tokenizer could not be loaded. Check your connection and reload the page.")
    );
  }, []);

  const text = useMemo(() => (edits.swapped === 0 && edits.cutStart === 0 && edits.cutEnd === 0 ? original : damage(original, edits)), [original, edits]);
  const pieces = useMemo(() => tokenizer?.encode(text) ?? [], [tokenizer, text]);
  const result = useMemo(() => detectTokenIds(pieces.map((p) => p.id), key), [pieces, key]);

  const use = (next: string) => {
    setOriginal(next.slice(0, MAX_CHARACTERS));
    setEdits(INTACT);
    writeParams({ text: null, key: null });
  };

  return (
    <div>
      <SectionTitle
        level={1}
        sub="Paste a text and enter a key. The detector does not use the model, the prompt, or the odds, and it runs in your browser."
        title="Run the detector"
      />
      {error ? <p className="mb-4 text-sm text-amber-300" role="alert">{error}</p> : null}

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-2">
        <Card className="p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap gap-2">
            <Button disabled={!examples} onClick={() => { use(examples!.marked); setKey(DEFAULT_KEY); }}>Watermarked story</Button>
            <Button disabled={!examples} onClick={() => { use(examples!.plain); setKey(DEFAULT_KEY); }}>Plain story</Button>
            <Button onClick={() => use("")} tone="quiet">Clear</Button>
          </div>
          <label className="mb-1 block text-xs font-medium text-neutral-300" htmlFor="detector-text">Text to check. Edit it, or paste your own.</label>
          <textarea
            className="h-72 w-full resize-y border border-neutral-700 bg-black p-3 text-base leading-7 text-neutral-200 outline-none focus:border-emerald-500"
            id="detector-text"
            maxLength={MAX_CHARACTERS}
            onInput={(e) => use(e.currentTarget.value)}
            spellcheck={false}
            value={text}
          />
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <KeyInput label="key to test" onChange={setKey} value={key} />
            <Button onClick={() => setKey(key === DEFAULT_KEY ? "some-other-key" : DEFAULT_KEY)} tone="quiet">{key === DEFAULT_KEY ? "Try a wrong key" : "Back to the demo key"}</Button>
          </div>

          <h2 className="mt-6 text-base font-semibold text-neutral-100">Edit the text</h2>
          <DamageSlider label="Words swapped" onChange={(swapped) => setEdits({ ...edits, swapped })} value={edits.swapped} />
          <DamageSlider label="Cut from the start" onChange={(cutStart) => setEdits({ ...edits, cutStart })} value={edits.cutStart} />
          <DamageSlider label="Cut from the end" onChange={(cutEnd) => setEdits({ ...edits, cutEnd })} value={edits.cutEnd} />
          <p className="mt-2 text-xs leading-5 text-neutral-400">
            The detector works without the beginning of the text and without your prompt. After a cut, the score falls mostly because there is less text
            to count.
          </p>
          <Rewrite onText={use} text={text} tokenizer={tokenizer} />
        </Card>

        <Card className="p-4 sm:p-5">
          <Verdict result={result} />
          <EvidenceChart
            length={pieces.length}
            series={[{ name: "this text", color: RUN_COLORS.marked, scores: evidenceCurve(result), tokens: pieces.map((p) => p.text) }]}
          />
          <EvidenceLegend />
          <Layers result={result} />
        </Card>
      </div>

      <Card className="mt-4 p-4 sm:p-5">
        <h2 className="text-base font-semibold text-neutral-100">What the detector sees</h2>
        <p className="reading-rail mt-1 mb-4 text-xs leading-5 text-neutral-400">
          The text cut into the model's tokens. For each one the detector takes the key and the four tokens before it, and flips the same 30 coins the
          watermark used. Green tokens agree with the key, and brighter ones agree more. Struck-through tokens are not scored.
        </p>
        <TokenEvidence pieces={pieces} result={result} />
      </Card>

      <div className="mt-8 grid gap-x-10 gap-y-6 sm:grid-cols-2">
        <div>
          <h2 className="text-sm font-semibold text-neutral-100">What a positive result means</h2>
          <p className="mt-1 text-sm leading-6 text-neutral-400">
            A model using this key probably chose these words. The result does not show who asked for them or who edited them. After a negative
            result, a model may still have written the text.
          </p>
        </div>
        <div>
          <h2 className="text-sm font-semibold text-neutral-100">How production detectors differ</h2>
          <p className="mt-1 text-sm leading-6 text-neutral-400">
            This page weighs the 30 rounds, adds them up, and compares the total with chance. Published SynthID detection can also use a trained
            Bayesian score, and a provider sets its own thresholds.
          </p>
        </div>
      </div>
    </div>
  );
}

function DamageSlider({ label, value, onChange }: { label: string; value: number; onChange: (value: number) => void }) {
  return (
    <label className="mt-3 flex min-h-8 items-center gap-3 text-sm text-neutral-300">
      <span className="w-32 shrink-0">{label}</span>
      <input className="min-w-0 flex-1 accent-emerald-400" max="100" min="0" onInput={(e) => onChange(Number(e.currentTarget.value))} step="5" type="range" value={value} />
      <span className="w-11 text-right font-mono text-xs tabular-nums">{value}%</span>
    </label>
  );
}

function Rewrite({ text, tokenizer, onText }: { text: string; tokenizer: ModelTokenizer | null; onText: (text: string) => void }) {
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState("");
  const running = useRef(new AbortController());
  useEffect(() => () => running.current.abort(), []);

  const rewrite = async () => {
    running.current = new AbortController();
    const ids: number[] = [];
    setWorking(true);
    setProblem("");
    try {
      await writeTake(
        (await isModelCached()) ? "device" : "server",
        { prompt: REWRITE + text, key: "", temperature: 1, seed: 1 },
        (_, step) => {
          ids.push(step.chosenId);
          onText(tokenizer!.decode(ids));
        },
        running.current.signal,
        ["plain"]
      );
    } catch (failure) {
      setProblem(failure instanceof ServerRefused ? REFUSALS[failure.reason] : "The model could not run on this device.");
    }
    setWorking(false);
  };

  return (
    <div className="mt-4">
      <Button disabled={!tokenizer || working || !text.trim() || text.length > MAX_REWRITE_CHARACTERS} onClick={rewrite}>{working ? "Retelling" : "Have an unmarked model retell it"}</Button>
      <p className="mt-2 text-xs leading-5 text-neutral-400">
        {problem
          ? <span className="text-amber-300" role="alert">{problem}</span>
          : text.length > MAX_REWRITE_CHARACTERS
            ? `The model can retell up to ${MAX_REWRITE_CHARACTERS} characters at a time.`
            : "The same model, with its watermark off, tells the passage again in simple words. Any phrase it copies keeps its marks. This sends the text to the site's server, which does not store it."}
      </p>
    </div>
  );
}

function Verdict({ result }: { result: DetectionResult }) {
  return (
    <div aria-live="polite" className="mb-3">
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
        <span className="text-4xl font-bold tracking-tight text-neutral-50 tabular-nums">z {result.z.toFixed(1)}</span>
        <VerdictBadge verdict={result.verdict} />
      </div>
      <p className="mt-2 text-xs leading-5 text-neutral-400">
        {result.n === 0
          ? "Nothing to score yet. Each scored token needs four tokens before it."
          : `Scored ${result.n} tokens${result.masked > 0 ? ` and skipped ${result.masked} repeats` : ""}. Chance alone would score this high with probability p ${formatPValue(result.pValue)}.`}
      </p>
    </div>
  );
}

function Layers({ result }: { result: DetectionResult }) {
  return (
    <div className="mt-5">
      <h2 className="text-sm font-semibold text-neutral-100">Agreement with the key in each round</h2>
      <div aria-hidden="true" className="relative mt-2 grid h-20 gap-0.5" style={{ gridTemplateColumns: `repeat(${result.layerMeans.length}, minmax(0, 1fr))` }}>
        {result.layerMeans.map((mean, i) => (
          <span className="relative" key={i} title={`round ${i + 1}: ${(mean * 100).toFixed(0)}% agree`}>
            <span
              className={"absolute inset-x-0 " + (mean >= 0.5 ? "bottom-1/2 rounded-t-sm bg-emerald-500" : "top-1/2 rounded-b-sm bg-neutral-600")}
              style={{ height: result.n === 0 ? 0 : `${Math.min(50, Math.abs(mean - 0.5) * 150)}%` }}
            />
          </span>
        ))}
        <span className="absolute inset-x-0 top-1/2 h-px bg-neutral-500" />
      </div>
      <p className="mt-1 flex justify-between text-xs text-neutral-400"><span>round 1</span><span>round 30</span></p>
      <p className="mt-1 text-xs leading-5 text-neutral-400">The line is chance, 50%. A marked text rises above it, mostly in the early rounds.</p>
    </div>
  );
}

function TokenEvidence({ pieces, result }: { pieces: Piece[]; result: DetectionResult }) {
  if (pieces.length === 0) return <p className="text-sm text-neutral-400">No text yet.</p>;
  return (
    <p className="max-h-96 overflow-y-auto text-base leading-8 whitespace-pre-wrap text-neutral-200">
      {result.steps.map((step, i) => {
        const agree = step.gValues.reduce((sum, g) => sum + g, 0);
        const strength = step.scored ? Math.max(0, Math.min(1, (agree / step.gValues.length - 0.5) / 0.25)) : 0;
        const [, lead, body] = pieces[i].text.match(/^(\s*)([\s\S]*)$/)!;
        return (
          <span key={i}>
            {lead}
            <span
              className={step.scored ? "px-px" : "text-neutral-500 line-through"}
              style={{ background: strength > 0 ? `rgba(16,185,129,${0.12 + strength * 0.5})` : undefined }}
              title={`“${tokenLabel(pieces[i].text)}”: ${step.scored ? `${agree} of ${step.gValues.length} rounds agree with the key` : step.contextIds.length < 4 ? "not scored, too few tokens before it" : "not scored, repeated context"}`}
            >
              {body}
            </span>
          </span>
        );
      })}
    </p>
  );
}
