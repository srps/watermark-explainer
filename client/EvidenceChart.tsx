// The detector's score after every token. Both runs share one axis.
import { useState } from "preact/hooks";
import { VERDICT_THRESHOLDS } from "../shared/synthid";
import { tokenLabel } from "./readings";
import { useWidth } from "./useWidth";

export interface EvidenceSeries {
  name: string;
  color: string;
  scores: number[];
  tokens: string[];
}

const HEIGHT = 190;
const PAD = { top: 12, right: 92, bottom: 24, left: 30 };
/** One-sided z for the two verdict thresholds, p = .01 and p = .001. */
const LIKELY = 2.326;
const STRONG = 3.09;
/** Four tokens of context, then the minimum number of scored tokens. */
const JUDGED_FROM = 4 + VERDICT_THRESHOLDS.minNgrams;

export function EvidenceChart({ series, length }: { series: EvidenceSeries[]; length: number }) {
  const { ref, width } = useWidth(720);
  const [hovered, setHovered] = useState<number | null>(null);
  const all = series.flatMap((s) => s.scores);
  const low = Math.min(-2.5, ...all) - 0.3;
  const high = Math.max(5, ...all) + 0.5;
  const last = Math.max(length, JUDGED_FROM + 1);
  const x = (i: number) => PAD.left + (i / (last - 1)) * (width - PAD.left - PAD.right);
  const y = (z: number) => PAD.top + ((high - z) / (high - low)) * (HEIGHT - PAD.top - PAD.bottom);
  const ticks = Array.from({ length: Math.floor(high / 5) + 1 }, (_, i) => i * 5).filter((t) => t <= high);
  const ends = series.filter((s) => s.scores.length > 0).map((s) => ({ ...s, end: s.scores.at(-1)! })).sort((a, b) => b.end - a.end);

  const hover = (clientX: number, box: DOMRect) => {
    const i = Math.round(((clientX - box.left - PAD.left) / (width - PAD.left - PAD.right)) * (last - 1));
    setHovered(i >= 0 && series.some((s) => i < s.scores.length) ? i : null);
  };

  return (
    <div className="relative" ref={ref}>
      <svg
        aria-label={`Detector score by token. ${ends.map((s) => `${s.name} ends at z ${s.end.toFixed(1)}`).join(". ")}.`}
        className="block touch-pan-y"
        height={HEIGHT}
        onPointerLeave={() => setHovered(null)}
        onPointerMove={(e) => hover(e.clientX, e.currentTarget.getBoundingClientRect())}
        role="img"
        width={width}
      >
        <rect fill="#171717" height={HEIGHT - PAD.top - PAD.bottom} width={x(JUDGED_FROM) - PAD.left} x={PAD.left} y={PAD.top} />
        {ticks.map((t) => (
          <g key={t}>
            <line stroke="#262626" x1={PAD.left} x2={width - PAD.right} y1={y(t)} y2={y(t)} />
            <text fill="#a3a3a3" font-size="11" text-anchor="end" x={PAD.left - 6} y={y(t) + 4}>{t}</text>
          </g>
        ))}
        {[LIKELY, STRONG].map((z) => (
          <line key={z} stroke="#737373" stroke-dasharray="3 4" x1={PAD.left} x2={width - PAD.right} y1={y(z)} y2={y(z)} />
        ))}
        {series.map((s) => (
          <polyline
            fill="none"
            key={s.name}
            points={s.scores.map((z, i) => `${x(i).toFixed(1)},${y(z).toFixed(1)}`).join(" ")}
            stroke={s.color}
            stroke-linejoin="round"
            stroke-width="2"
          />
        ))}
        {ends.map((s, rank) => {
          const above = rank > 0 ? y(ends[rank - 1].end) : -Infinity;
          const labelY = Math.max(y(s.end), above + 28);
          return (
            <g key={s.name}>
              <circle cx={x(s.scores.length - 1)} cy={y(s.end)} fill={s.color} r="4" stroke="#0a0a0a" stroke-width="2" />
              <text fill="#e5e5e5" font-size="12" font-weight="600" x={width - PAD.right + 8} y={labelY}>z {s.end.toFixed(1)}</text>
              <text fill="#a3a3a3" font-size="11" x={width - PAD.right + 8} y={labelY + 13}>{s.name}</text>
            </g>
          );
        })}
        <text fill="#a3a3a3" font-size="11" x={PAD.left} y={HEIGHT - 7}>first token</text>
        <text fill="#a3a3a3" font-size="11" text-anchor="end" x={width - PAD.right} y={HEIGHT - 7}>token {last}</text>
        {hovered === null ? null : <line stroke="#d4d4d4" stroke-opacity=".6" x1={x(hovered)} x2={x(hovered)} y1={PAD.top} y2={HEIGHT - PAD.bottom} />}
      </svg>
      {hovered === null ? null : (
        <div
          className="pointer-events-none absolute top-2 z-10 border border-neutral-700 bg-neutral-950 px-2.5 py-1.5 text-xs whitespace-nowrap"
          style={x(hovered) > width / 2 ? { right: width - x(hovered) + 8 } : { left: x(hovered) + 8 }}
        >
          <p className="text-neutral-400">after token {hovered + 1}</p>
          {series.filter((s) => hovered < s.scores.length).map((s) => (
            <p className="flex items-center gap-2" key={s.name}>
              <span className="h-0.5 w-3" style={{ background: s.color }} />
              <strong className="font-mono tabular-nums text-neutral-100">{s.scores[hovered].toFixed(1)}</strong>
              <span className="text-neutral-400">{s.name}, “{tokenLabel(s.tokens[hovered])}”</span>
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

export function EvidenceLegend() {
  return (
    <p className="text-xs leading-5 text-neutral-400">
      Zero is chance. Above the lower dashed line the detector says “likely” (p ≤ .01), above the upper one “strong” (p ≤ .001). In the
      shaded stretch there is too little text to judge.
    </p>
  );
}
