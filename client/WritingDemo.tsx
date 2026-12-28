// The demo at the heart of the site. A real language model writes one prompt
// twice from the same dice, with and without the watermark, while the
// detector scores both texts.
import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import type { ContentType } from "../shared/contentTypes";
import { evidenceCurve } from "../shared/synthid";
import { changedByWatermark, clearestChange, forkIndex, forkWords, wordAt } from "../shared/take";
import { detectTokenIds, type StepResult } from "../shared/watermark";
import { EvidenceChart, EvidenceLegend } from "./EvidenceChart";
import { Microscope } from "./Microscope";
import type { RunName } from "../shared/take";
import { MAX_PROMPT_CHARACTERS } from "../shared/writer";
import { CAN_RUN_HERE, isModelCached, MODEL_MEGABYTES, useEngineState, type EngineState } from "./model/engine";
import type { Place } from "./model/live";
import { loadTokenizer } from "./model/loadTokenizer";
import { formatProbability, RUN_COLORS, VerdictBadge } from "./readings";
import { navigate } from "./router";
import { Button, Card, KeyInput } from "./ui";
import { useTake } from "./useTake";

const DEFAULT_KEY = "demo-key-001";
const RUN_TITLES: Record<RunName, string> = { marked: "With the watermark", plain: "Without it" };
/** Scoring a long text takes a phone tens of milliseconds, too slow to repeat
 * for every token while the text plays. */
const SCORE_EVERY = 8;

interface Selection { run: RunName; index: number }

/** `types[0]` plays on arrival. More than one shows a row of examples. */
export function WritingDemo({ types }: { types: ContentType[] }) {
  const [type, setType] = useState(types[0]);
  const [prompt, setPrompt] = useState(types[0].prompt);
  const [key, setKey] = useState(DEFAULT_KEY);
  const [temperature, setTemperature] = useState(0.7);
  const [seed, setSeed] = useState(1);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [tab, setTab] = useState<RunName>("marked");
  const { feed, shown, playing, waiting, error, playRecorded, writeLive, skip, again } = useTake(types[0].id);
  const engine = useEngineState();
  const [place, setPlace] = useState<Place>("server");
  // Whoever downloaded the model before already chose to run it themselves.
  useEffect(() => void isModelCached().then((cached) => cached && setPlace("device")), []);

  const steps = useMemo(() => (feed ? { marked: feed.marked.slice(0, shown), plain: feed.plain.slice(0, shown) } : null), [feed, shown]);
  const scored = playing ? shown - (shown % SCORE_EVERY) : shown;
  const readings = useMemo(() => {
    if (!feed) return null;
    const read = (run: RunName) => {
      const detection = detectTokenIds(feed[run].slice(0, scored).map((s) => s.chosenId), feed.settings.key);
      return { verdict: detection.verdict, scores: evidenceCurve(detection) };
    };
    return { marked: read("marked"), plain: read("plain") };
  }, [feed, scored]);
  const fork = steps && forkIndex(steps);

  const write = (nextSeed: number) => {
    setSeed(nextSeed);
    setSelection(null);
    void writeLive({ prompt: prompt.trim(), key, temperature, seed: nextSeed }, place);
  };
  const choose = (next: ContentType) => {
    setType(next);
    setPrompt(next.prompt);
    setSelection(null);
    void playRecorded(next.id);
  };

  const inspected = selection ?? defaultSelection(steps?.marked ?? [], fork, playing);
  const inspectedStep = inspected && steps?.[inspected.run][inspected.index];
  const isLive = feed !== null && feed.source !== "recorded";

  return (
    <Card>
      <form
        className="border-b border-neutral-800 p-4 sm:p-5"
        onSubmit={(e) => { e.preventDefault(); write(seed); }}
      >
        {types.length > 1 ? (
          <div className="mb-3 flex flex-wrap gap-2">
            {types.map((t) => (
              <Button aria-pressed={t === type && prompt === t.prompt} className="aria-pressed:border-emerald-500/70 aria-pressed:text-emerald-200" key={t.id} onClick={() => choose(t)} tone="choice">{t.title}</Button>
            ))}
          </div>
        ) : null}
        <label className="mb-1 block text-xs font-medium text-neutral-300" htmlFor="prompt">Ask the model to write something</label>
        <textarea
          className="field-sizing-content max-h-40 min-h-11 w-full resize-none border border-neutral-700 bg-black px-3 py-2.5 text-base leading-6 text-neutral-100 outline-none focus:border-emerald-500"
          id="prompt"
          maxLength={MAX_PROMPT_CHARACTERS}
          onInput={(e) => setPrompt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
              e.preventDefault();
              e.currentTarget.form?.requestSubmit();
            }
          }}
          value={prompt}
        />
        <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-3">
          <Button disabled={!prompt.trim() || !key || waiting} icon="play" tone="primary" type="submit">{waiting ? "Getting ready" : "Write it live"}</Button>
          {isLive && !playing ? <Button icon="replay" onClick={() => write(seed + 1)}>New dice</Button> : null}
          <KeyInput label="secret key" onChange={setKey} value={key} />
          <label className="flex min-h-11 items-center gap-2 text-xs text-neutral-400 sm:min-h-9">
            room to choose
            <input
              aria-valuetext={`temperature ${temperature.toFixed(1)}`}
              className="w-28 accent-emerald-400"
              max="1.2"
              min="0.1"
              onInput={(e) => setTemperature(Number(e.currentTarget.value))}
              step="0.1"
              type="range"
              value={temperature}
            />
            <span className="w-6 font-mono text-neutral-200 tabular-nums">{temperature.toFixed(1)}</span>
          </label>
        </div>
        <EngineLine engine={engine} error={error} onPlace={setPlace} place={place} speed={isLive && feed.source === place ? feed.tokensPerSecond : 0} waiting={waiting} />
      </form>

      <div aria-label="Runs" className="grid grid-cols-2 gap-1 border-b border-neutral-800 p-2 md:hidden" role="group">
        {(["marked", "plain"] as const).map((run) => (
          <Button aria-pressed={tab === run} className="aria-pressed:border-neutral-400 aria-pressed:text-neutral-100" key={run} onClick={() => setTab(run)} tone="choice">{RUN_TITLES[run]}</Button>
        ))}
      </div>
      <ColorKey />
      <div className="grid grid-cols-[minmax(0,1fr)] md:grid-cols-2 md:divide-x md:divide-neutral-800">
        {(["marked", "plain"] as const).map((run) => (
          <section aria-label={RUN_TITLES[run]} className={tab === run ? "min-w-0" : "hidden min-w-0 md:block"} key={run}>
            <header className="flex min-h-12 flex-wrap items-center gap-x-3 gap-y-1 border-b border-neutral-900 px-4 py-2 sm:px-5">
              <h3 className="flex items-center gap-2 text-sm font-semibold text-neutral-100">
                <span className="h-0.5 w-4" style={{ background: RUN_COLORS[run] }} />
                {RUN_TITLES[run]}
              </h3>
              {readings && scored > 0 ? <VerdictBadge verdict={readings[run].verdict} /> : null}
            </header>
            <RunText
              fork={fork}
              mono={type.mono && !isLive}
              onSelect={(index) => setSelection({ run, index })}
              run={run}
              selected={inspected?.run === run ? inspected.index : null}
              steps={steps?.[run] ?? []}
              writing={playing && shown <= (feed?.[run].length ?? 0)}
            />
          </section>
        ))}
      </div>

      <div className="flex min-h-14 flex-wrap items-center gap-x-4 gap-y-2 border-t border-neutral-800 px-4 py-3 sm:px-5">
        <p className="min-w-0 flex-1 basis-72 text-sm leading-6 text-neutral-300">
          {steps ? <Outcome fork={fork} playing={playing} steps={steps} /> : null}
        </p>
        {playing ? <Button icon="finish" onClick={skip}>Skip to the end</Button> : null}
        {feed && !playing ? (
          <>
            <Button icon="replay" onClick={() => { setSelection(null); again(); }}>Replay</Button>
            <Button
              icon="check"
              onClick={async () => {
                const tokenizer = await loadTokenizer();
                const text = tokenizer.decode(feed[tab].map((s) => s.chosenId));
                navigate(`/detect?${new URLSearchParams({ text, key: feed.settings.key })}`);
              }}
            >
              <span className="md:hidden">Test this text</span>
              <span className="hidden md:inline">Test the marked text</span>
            </Button>
          </>
        ) : null}
      </div>

      {readings && feed ? (
        <div className="border-t border-neutral-800 p-4 sm:p-5">
          <h3 className="mb-1 text-base font-semibold text-neutral-100">The detector's score, token by token</h3>
          <EvidenceChart
            length={Math.max(feed.marked.length, feed.plain.length)}
            series={(["marked", "plain"] as const).map((run) => ({
              name: run === "marked" ? "watermarked" : "plain",
              color: RUN_COLORS[run],
              scores: readings[run].scores,
              tokens: feed[run].map((s) => s.chosenToken)
            }))}
          />
          <EvidenceLegend />
        </div>
      ) : null}

      {steps && inspected && inspectedStep ? (
        <div className="border-t border-neutral-800">
          <h3 className="px-4 pt-4 text-base font-semibold text-neutral-100 sm:px-5">Inside one choice</h3>
          <p className="px-4 text-xs leading-5 text-neutral-400 sm:px-5">Pick any word in either text to take it apart here.</p>
          <Microscope
            animate={selection !== null}
            before={steps[inspected.run].slice(Math.max(0, inspected.index - 4), inspected.index).map((s) => s.chosenToken).join("").trim()}
            key={`${inspected.run}-${inspected.index}-${inspectedStep.chosenId}-${selection !== null}`}
            marked={inspected.run === "marked"}
            step={inspectedStep}
            word={wordAt(steps[inspected.run], inspected.index)}
          />
        </div>
      ) : null}
    </Card>
  );
}

/** Before the reader picks a word, show one: where the runs split while the
 * text plays, then the change that is easiest to follow, or else the most open
 * choice the watermark touched. */
function defaultSelection(marked: StepResult[], fork: number | null, playing: boolean): Selection | null {
  const clearest = playing ? null : clearestChange(marked);
  if (clearest !== null) return { run: "marked", index: clearest };
  if (fork !== null) return { run: "marked", index: fork };
  if (playing || marked.length === 0) return null;
  const openness = (s: StepResult) => (s.watermarked ? s.entropy : -1);
  const index = marked.reduce((best, step, i) => (openness(step) > openness(marked[best]) ? i : best), 0);
  return { run: "marked", index };
}

function EngineLine({ engine, waiting, place, onPlace, speed, error }: {
  engine: EngineState;
  waiting: boolean;
  place: Place;
  onPlace: (place: Place) => void;
  /** Tokens per second of the live take on screen, or 0. */
  speed: number;
  error: string;
}) {
  if (waiting && engine.status === "loading") {
    return (
      <div className="mt-3">
        <div aria-label="Model download" aria-valuemax={100} aria-valuemin={0} aria-valuenow={Math.round(engine.progress * 100)} className="h-1 bg-neutral-800" role="progressbar">
          <div className="h-full bg-emerald-500" style={{ width: `${engine.progress * 100}%` }} />
        </div>
        <p className="mt-1.5 text-xs leading-5 text-neutral-400">
          {engine.progress < 1
            ? `Downloading the model, ${Math.round(engine.progress * MODEL_MEGABYTES)} of ${MODEL_MEGABYTES} MB. It stays on this device for next time.`
            : "Starting the model."}
        </p>
      </div>
    );
  }
  const problem = place === "device" && engine.status === "failed" ? `The model could not start on this device (${engine.reason}). The recorded runs still work.` : error;
  const subject = speed > 0 ? `LFM2.5-230M wrote this at ${Math.round(speed)} tokens per second.` : "You are watching a recorded run of a real model, LFM2.5-230M. Write your own prompt to run it live.";
  return (
    <p className="mt-3 text-xs leading-5 text-neutral-400">
      {problem ? <span className="text-amber-300" role="alert">{problem} </span> : `${subject} `}
      {place === "server" ? "Live runs send your prompt and key to this site's server, which does not store them." : "Live runs stay on this device. Nothing you type leaves it."}
      {CAN_RUN_HERE ? (
        <>
          {" "}
          <button className="min-h-6 cursor-pointer text-neutral-200 underline underline-offset-4 hover:text-white" onClick={() => onPlace(place === "server" ? "device" : "server")} type="button">
            {place === "server" ? `Run it on this device instead${engine.status === "ready" ? "" : ` (${MODEL_MEGABYTES} MB download)`}` : "Use the server instead"}
          </button>
        </>
      ) : null}
    </p>
  );
}

/** What the colors in the texts mean. */
function ColorKey() {
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-1.5 border-b border-neutral-900 px-4 py-3 text-xs leading-5 text-neutral-400 sm:px-5">
      <div className="flex gap-2">
        <dt className="shrink-0 self-start bg-amber-500/20 px-1 text-amber-200 underline decoration-amber-400 underline-offset-4">amber</dt>
        <dd>The watermark changed this pick.</dd>
      </div>
      <div className="flex gap-2">
        <dt className="shrink-0 self-start px-1 text-emerald-300">green</dt>
        <dd>The key raised this pick's odds, but the dice would have chosen it anyway.</dd>
      </div>
      <div className="flex gap-2">
        <dt className="shrink-0 self-start px-1 text-neutral-400">gray</dt>
        <dd>The two texts are still the same.</dd>
      </div>
    </dl>
  );
}

function Outcome({ fork, steps, playing }: { fork: number | null; steps: Record<RunName, StepResult[]>; playing: boolean }) {
  const { marked } = steps;
  const changed = marked.filter(changedByWatermark).length;
  if (fork === null) {
    return playing
      ? <>The two runs are the same so far.</>
      : <>The two runs came out identical. The watermark was on, but it changed none of the picks.</>;
  }
  const word = (text: string) => <strong className="text-neutral-50">“{text}”</strong>;
  const words = forkWords(steps, fork);
  return (
    <>
      {fork === 0 ? "The runs differ from the start. The" : `The runs agree for the first ${fork === 1 ? "token" : `${fork} tokens`}. Then the`}{" "}
      {words.marked && words.plain && words.marked !== words.plain
        ? <>watermark turns {word(words.plain)} into {word(words.marked)}</>
        : "watermark picks different spacing or punctuation"}{" "}
      and they become different texts. It changed <strong className="text-amber-300">{changed} of {marked.length}</strong> picks{playing ? " so far" : ""}.
    </>
  );
}

function RunText({ steps, run, fork, selected, onSelect, writing, mono = false }: {
  steps: StepResult[];
  run: RunName;
  fork: number | null;
  selected: number | null;
  onSelect: (index: number) => void;
  writing: boolean;
  mono?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const tokenAt = (target: EventTarget | null) => (target as HTMLElement | null)?.closest<HTMLElement>("[data-token]")?.dataset.token;
  const focusable = selected ?? 0;
  return (
    <div
      className={"max-h-104 min-h-64 overflow-y-auto px-4 py-4 whitespace-pre-wrap text-neutral-200 sm:px-5 " + (mono ? "font-mono text-sm leading-6" : "text-base leading-7")}
      onClick={(e) => {
        const token = tokenAt(e.target);
        if (token) onSelect(Number(token));
      }}
      onKeyDown={(e) => {
        const move = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
        const token = tokenAt(e.target);
        if (!token) return;
        const next = Number(token) + (move ?? 0);
        if (!move && e.key !== "Enter" && e.key !== " ") return;
        e.preventDefault();
        if (next < 0 || next >= steps.length) return;
        onSelect(next);
        box.current?.querySelector<HTMLElement>(`[data-token="${next}"]`)?.focus();
      }}
      ref={box}
    >
      {steps.map((step, i) => {
        const [, lead, body, trail] = step.chosenToken.match(/^(\s*)([\s\S]*?)(\s*)$/)!;
        const chosen = step.candidates[step.chosenIndex];
        const changed = run === "marked" && changedByWatermark(step);
        const raised = run === "marked" && chosen.sampledProb - chosen.baseProb > 0.05;
        const tone = changed
          ? "bg-amber-500/20 text-amber-200 underline decoration-amber-400 underline-offset-4"
          : raised ? "text-emerald-300" : fork !== null && i < fork ? "text-neutral-400" : "";
        return (
          <span key={i}>
            {lead}
            {body ? (
              <span
                aria-pressed={selected === i}
                className={`cursor-pointer hover:bg-neutral-700 focus-visible:outline-2 focus-visible:outline-sky-400 ${tone} ${selected === i ? "outline-2 outline-neutral-200" : ""}`}
                data-token={i}
                role="button"
                tabIndex={i === focusable ? 0 : -1}
                title={run === "marked" && step.watermarked ? `${formatProbability(chosen.baseProb)} → ${formatProbability(chosen.sampledProb)}` : formatProbability(chosen.baseProb)}
              >
                {body}
              </span>
            ) : null}
            {trail}
          </span>
        );
      })}
      {writing ? <span aria-hidden="true" className="animate-pulse text-neutral-400 motion-reduce:animate-none">▊</span> : null}
    </div>
  );
}
