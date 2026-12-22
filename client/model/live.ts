// Writes a take live, on the site's server or on the reader's own device.
import { replayer, type LiveLine, type Refusal, type RunName, type TakeSettings } from "../../shared/take.ts";
import type { StepResult } from "../../shared/watermark.ts";
import { writeHere } from "./engine.ts";

export type Place = "server" | "device";

export class ServerRefused extends Error {
  readonly reason: Refusal;
  constructor(reason: Refusal) {
    super(reason);
    this.reason = reason;
  }
}

export const REFUSALS: Record<Refusal, string> = {
  invalid: "The server could not use this request. Try a shorter prompt.",
  visitor: "You have reached the limit of live runs for this hour.",
  budget: "The server has used up its computing time for today. It starts again at midnight UTC.",
  busy: "The server is busy with other visitors. Try again in a few seconds.",
  down: "The server did not answer.",
  off: "Live runs are switched off right now."
};

export function writeTake(
  place: Place,
  settings: TakeSettings,
  onStep: (run: RunName, step: StepResult) => void,
  signal: AbortSignal,
  runs: RunName[] = ["marked", "plain"]
): Promise<void> {
  return (place === "device" ? writeHere : writeOnServer)(settings, onStep, signal, runs);
}

async function writeOnServer(settings: TakeSettings, onStep: (run: RunName, step: StepResult) => void, signal: AbortSignal, runs: RunName[]) {
  const response = await fetch("/api/write", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...settings, runs }),
    signal
  }).catch(() => null);
  if (signal.aborted) return;
  if (!response?.ok || !response.body) {
    const refusal = (await response?.json().catch(() => null)) as { reason?: Refusal } | null | undefined;
    throw new ServerRefused(refusal?.reason && refusal.reason in REFUSALS ? refusal.reason : "down");
  }

  // The server sends the odds and this page samples them again, so what the
  // reader inspects is computed here, by the same code as a recorded run.
  const texts: Record<number, string> = {};
  const sample = { marked: replayer(settings, "marked", texts), plain: replayer(settings, "plain", texts) };
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let rest = "";
  for (;;) {
    const { done, value } = await reader.read().catch(() => ({ done: true, value: undefined }));
    if (signal.aborted) return;
    if (done) throw new ServerRefused("down");
    const lines = (rest + value).split("\n");
    rest = lines.pop()!;
    for (const text of lines) {
      const line = JSON.parse(text) as LiveLine;
      if ("done" in line) return;
      Object.assign(texts, line.texts);
      onStep(line.run, sample[line.run](line.odds));
    }
  }
}
