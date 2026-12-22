// How the site words and formats the detector's numbers.
import type { Verdict } from "../shared/synthid";
import { Badge } from "./ui";

/** Validated for color-blind separation on the site's black background. */
export const RUN_COLORS = { marked: "#10b981", plain: "#0ea5e9" };

const VERDICTS: Record<Verdict, { label: string; tone: "green" | "amber" | "neutral" }> = {
  strong: { label: "strong watermark signal", tone: "green" },
  likely: { label: "watermark likely", tone: "green" },
  inconclusive: { label: "too little text to tell", tone: "amber" },
  none: { label: "no watermark signal", tone: "neutral" }
};

export function VerdictBadge({ verdict }: { verdict: Verdict }) {
  return <Badge tone={VERDICTS[verdict].tone}>{VERDICTS[verdict].label}</Badge>;
}

export function formatProbability(p: number): string {
  const pct = p * 100;
  if (p === 0) return "0%";
  if (pct < 0.1) return "<0.1%";
  if (pct > 99.9) return ">99.9%";
  return `${pct < 10 ? pct.toFixed(1) : pct.toFixed(0)}%`;
}

export function formatPValue(p: number): string {
  if (p < 1e-9) return "< 1e-9";
  return p < 0.001 ? `≈ ${p.toExponential(0)}` : `≈ ${p.toFixed(3)}`;
}

/** A token as a word a reader can see, for labels outside the text itself. */
export function tokenLabel(text: string): string {
  if (text.trim()) return text.trim();
  return text.includes("\n") ? "↵" : "␣";
}
