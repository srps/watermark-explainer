// One choice, taken apart: the model's odds, what 30 keyed rounds did to
// them, and which word the dice landed on.
import { useEffect, useMemo, useState } from "preact/hooks";
import { updateProbs } from "../shared/synthid";
import { changedByWatermark } from "../shared/take";
import type { StepResult } from "../shared/watermark";
import { formatProbability, tokenLabel } from "./readings";
import { Button } from "./ui";
import { useWidth } from "./useWidth";

const ROUND_MS = 60;
const HEIGHT = 220;
const PAD = { top: 10, right: 12, bottom: 22, left: 38 };
const CHOSEN = "#10b981";
const REPLACED = "#d97706";
const OTHER = "#737373";

interface Props {
  step: StepResult;
  /** The text just before this choice. */
  before: string;
  marked: boolean;
  /** The whole word this choice ended up in. */
  word: string;
  /** Play the rounds on arrival, for choices the reader picked. */
  animate: boolean;
}

export function Microscope({ step, before, marked, word, animate }: Props) {
  const rounds = step.watermarked ? step.candidates[0].gValues.length : 0;
  const [round, setRound] = useState(animate ? 0 : rounds);
  const [running, setRunning] = useState(animate && rounds > 0 && !window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [highlighted, setHighlighted] = useState<number | null>(null);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setRound((r) => Math.min(rounds, r + 1)), ROUND_MS);
    return () => clearInterval(timer);
  }, [running, rounds]);
  useEffect(() => {
    if (round === rounds) setRunning(false);
  }, [round, rounds]);

  const history = useMemo(() => {
    const base = step.candidates.map((c) => c.baseProb);
    return Array.from({ length: rounds + 1 }, (_, done) => updateProbs(base, step.candidates.map((c) => c.gValues.slice(0, done))));
  }, [step, rounds]);

  const rows = useMemo(() => {
    const must = new Set([step.chosenIndex, step.plainIndex]);
    const peak = (j: number) => (must.has(j) ? 2 : Math.max(step.candidates[j].baseProb, step.candidates[j].sampledProb));
    return step.candidates
      .map((_, j) => j)
      .sort((a, b) => peak(b) - peak(a))
      .slice(0, 5)
      .sort((a, b) => step.candidates[b].baseProb - step.candidates[a].baseProb);
  }, [step]);

  const color = (j: number) => (j === step.chosenIndex ? CHOSEN : j === step.plainIndex ? REPLACED : OTHER);
  const now = history[round];

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="p-4 sm:p-5">
        <p className="reading-rail text-sm leading-6 text-neutral-300"><Explanation before={before} marked={marked} step={step} /></p>
        {/^\p{L}+$/u.test(step.chosenToken.trim()) && word !== step.chosenToken.trim() ? (
          <p className="reading-rail mt-1 text-xs leading-5 text-neutral-400">
            “{step.chosenToken.trim()}” is part of “{word}”. The model writes in tokens, and a token can be a piece of a word.
          </p>
        ) : null}
        {rounds > 0 ? (
          <>
            <Trajectories color={color} highlighted={highlighted} history={history} round={round} rows={rows} />
            <div className="mt-2 flex items-center gap-3">
              <Button icon={round === rounds ? "replay" : "play"} onClick={() => { if (round === rounds) setRound(0); setRunning(!running); }}>
                {running ? "Pause" : round === rounds ? "Play the rounds" : "Play"}
              </Button>
              <input
                aria-label="Rounds applied"
                aria-valuetext={round === 0 ? "the model's own odds" : `round ${round} of ${rounds}`}
                className="h-6 min-w-0 flex-1 cursor-pointer accent-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-400"
                max={rounds}
                min="0"
                onInput={(e) => { setRunning(false); setRound(Number(e.currentTarget.value)); }}
                type="range"
                value={round}
              />
              <span className="w-24 text-right font-mono text-xs tabular-nums text-neutral-300">{round === 0 ? "model odds" : `round ${round}/${rounds}`}</span>
            </div>
          </>
        ) : null}
      </div>

      <div className="border-t border-neutral-800 p-4 sm:p-5 lg:border-t-0 lg:border-l">
        <div className="space-y-3">
          {rows.map((j) => {
            const candidate = step.candidates[j];
            return (
              <div key={candidate.id} onPointerEnter={() => setHighlighted(j)} onPointerLeave={() => setHighlighted(null)}>
                <div className="flex items-baseline gap-2 text-sm">
                  <span className="min-w-0 truncate font-semibold text-neutral-100">{tokenLabel(candidate.text)}</span>
                  <span className="min-w-0 flex-1 truncate text-xs text-neutral-400">
                    {j === step.chosenIndex ? "written" : j === step.plainIndex ? "without the watermark" : ""}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-neutral-300">
                    {rounds > 0 ? `${formatProbability(candidate.baseProb)} → ${formatProbability(now[j])}` : formatProbability(candidate.baseProb)}
                  </span>
                </div>
                <div className="relative mt-1 h-2 bg-neutral-900">
                  <div className="h-full rounded-r-sm" style={{ background: color(j), width: `${now[j] * 100}%` }} />
                  {rounds > 0 ? <span aria-hidden="true" className="absolute inset-y-[-2px] w-px bg-neutral-200" style={{ left: `${candidate.baseProb * 100}%` }} /> : null}
                </div>
                {rounds > 0 ? (
                  <div aria-hidden="true" className="mt-1 grid gap-px" style={{ gridTemplateColumns: `repeat(${rounds}, minmax(0, 1fr))` }}>
                    {candidate.gValues.map((bit, k) => (
                      <span className={"h-2 " + (bit ? "bg-emerald-600" : "bg-neutral-800") + (k < round ? "" : " opacity-30")} key={k} />
                    ))}
                  </div>
                ) : null}
              </div>
            );
          })}
        </div>
        {rounds > 0 ? (
          <p className="mt-4 text-xs leading-5 text-neutral-400">
            The white tick marks the model's own odds. The small squares are this word's 30 keyed coin flips. In each round, words that flipped
            green take probability from words that did not. Early rounds matter most, so a word can win with fewer green squares.
          </p>
        ) : null}
      </div>
    </div>
  );
}

function Explanation({ step, before, marked }: Pick<Props, "step" | "before" | "marked">) {
  const chosen = step.candidates[step.chosenIndex];
  const word = (text: string) => <strong className="text-neutral-50">“{tokenLabel(text)}”</strong>;
  const lead = <>After <span className="text-neutral-100">“{before.length > 0 ? `…${before}` : "the prompt"}”</span>, </>;
  if (!marked) return <>{lead}the model gave {word(chosen.text)} a {formatProbability(chosen.baseProb)} chance and the dice landed on it. No watermark touched this run.</>;
  if (step.repeatedContext) return <>{lead}the run wrote {word(chosen.text)} from the model's own odds. These four tokens appeared earlier, and marking them twice would bias the text.</>;
  if (!step.watermarked) return <>{lead}the run wrote {word(chosen.text)} from the model's own odds. The mark is keyed to the four tokens before a word, and here there are not four yet.</>;
  const moved = <>the watermark took {word(chosen.text)} from {formatProbability(chosen.baseProb)} to {formatProbability(chosen.sampledProb)}</>;
  return changedByWatermark(step)
    ? <>{lead}{moved}, and the dice landed on it. Without the watermark the same dice would have written {word(step.candidates[step.plainIndex].text)}.</>
    : <>{lead}{moved}. The same dice would have written it without the watermark too.</>;
}

function Trajectories({ rows, history, round, color, highlighted }: {
  rows: number[];
  history: number[][];
  round: number;
  color: (candidate: number) => string;
  highlighted: number | null;
}) {
  const { ref, width } = useWidth(560);
  const rounds = history.length - 1;
  const x = (r: number) => PAD.left + (r / rounds) * (width - PAD.left - PAD.right);
  const y = (p: number) => PAD.top + (1 - p) * (HEIGHT - PAD.top - PAD.bottom);
  const strong = (j: number) => color(j) !== OTHER || highlighted === j;
  return (
    <div className="mt-4" ref={ref}>
      <svg aria-label="Each word's probability over the 30 rounds" className="block" height={HEIGHT} role="img" width={width}>
        {[0, 0.5, 1].map((p) => (
          <g key={p}>
            <line stroke="#262626" x1={PAD.left} x2={width - PAD.right} y1={y(p)} y2={y(p)} />
            <text fill="#a3a3a3" font-size="11" text-anchor="end" x={PAD.left - 6} y={y(p) + 4}>{p * 100}%</text>
          </g>
        ))}
        <text fill="#a3a3a3" font-size="11" x={PAD.left} y={HEIGHT - 5}>model</text>
        <text fill="#a3a3a3" font-size="11" text-anchor="end" x={width - PAD.right} y={HEIGHT - 5}>round {rounds}</text>
        {rows.map((j) => (
          <g key={j}>
            <polyline
              fill="none"
              points={history.map((probs, r) => `${x(r).toFixed(1)},${y(probs[j]).toFixed(1)}`).join(" ")}
              stroke={highlighted === j ? "#e5e5e5" : color(j)}
              stroke-opacity=".28"
              stroke-width="1.5"
            />
            <polyline
              fill="none"
              points={history.slice(0, round + 1).map((probs, r) => `${x(r).toFixed(1)},${y(probs[j]).toFixed(1)}`).join(" ")}
              stroke={highlighted === j ? "#e5e5e5" : color(j)}
              stroke-linejoin="round"
              stroke-width={strong(j) ? 2.5 : 1.5}
            />
            <circle cx={x(round)} cy={y(history[round][j])} fill={highlighted === j ? "#e5e5e5" : color(j)} r={strong(j) ? 5 : 4} stroke="#0a0a0a" stroke-width="2" />
          </g>
        ))}
      </svg>
    </div>
  );
}
