// Content types: how much watermark each kind of text can carry, measured on
// the shipped model by .test/record.mjs.
import { useState } from "preact/hooks";
import { CONTENT_TYPES } from "../shared/contentTypes";
import measured from "../shared/measured.json";
import { Card, SectionTitle } from "./ui";
import { readParam, writeParam } from "./urlState";
import { WritingDemo } from "./WritingDemo";

type TypeId = keyof typeof measured.types;
const statsOf = (id: string) => measured.types[id as TypeId];
const falseAlarms = Object.values(measured.types).reduce((sum, t) => sum + t.falseAlarms, 0);

export function Scenarios() {
  const [active, setActive] = useState(() => CONTENT_TYPES.find((t) => t.id === readParam("scenario")) ?? CONTENT_TYPES[0]);
  const stats = statsOf(active.id);

  return (
    <div>
      <SectionTitle
        level={1}
        sub="The watermark only works where the model can choose between words. That happens often in a story and almost never in a quotation. Choose a kind of text to see it written with and without the watermark."
        title="Detection by kind of text"
      />

      <Card className="mb-6 p-4 sm:p-5">
        <h2 className="text-base font-semibold text-neutral-100">How often the detector finds the watermark</h2>
        <p className="mt-1 mb-4 text-xs leading-5 text-neutral-400">
          {measured.runs} watermarked runs per kind of text, up to {measured.maxTokens} tokens each, written by the model on this site.
        </p>
        <div className="space-y-1">
          {CONTENT_TYPES.map((type) => {
            const { detected, tooShort } = statsOf(type.id);
            return (
              <button
                aria-pressed={type === active}
                className="grid min-h-11 w-full grid-cols-[6.5rem_minmax(0,1fr)_7.5rem] items-center gap-3 border border-transparent px-2 text-left hover:bg-neutral-900 focus-visible:outline-2 focus-visible:outline-emerald-400 aria-pressed:border-neutral-500 aria-pressed:bg-neutral-900 sm:min-h-9 sm:grid-cols-[8rem_minmax(0,1fr)_9rem]"
                key={type.id}
                onClick={() => {
                  setActive(type);
                  writeParam("scenario", type.id);
                }}
                type="button"
              >
                <span className="text-sm font-medium text-neutral-100">{type.title}</span>
                <span className="h-2 bg-neutral-800">
                  <span className="block h-full rounded-r-sm bg-emerald-500" style={{ width: `${(detected / measured.runs) * 100}%` }} />
                </span>
                <span className="text-xs text-neutral-300 tabular-nums">{tooShort > measured.runs / 2 ? "too short to judge" : `${detected} of ${measured.runs}`}</span>
              </button>
            );
          })}
        </div>
        <p className="mt-4 text-xs leading-5 text-neutral-400">
          The same detector also read {measured.runs * CONTENT_TYPES.length} runs without a watermark and flagged {falseAlarms}. “Likely” means one false
          alarm in a hundred by chance, so a few are expected.
        </p>
      </Card>

      <section className="reading-rail mb-6">
        <h2 className="text-xl font-bold tracking-tight">{active.title}</h2>
        <p className="mt-2 leading-7 text-neutral-300">{active.why}</p>
        <p className="mt-2 text-sm leading-6 text-neutral-400">
          The typical marked run scores z {stats.medianZ.toFixed(1)} over {stats.medianTokens} tokens. The model's average choice holds {stats.bits.toFixed(2)} bits
          of uncertainty. Zero bits means only one word was possible.
        </p>
      </section>

      <WritingDemo key={active.id} types={[active]} />
    </div>
  );
}
