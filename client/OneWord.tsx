// The gentle way in: one word, chosen by dice and then by a key.
import { useState } from "preact/hooks";
import { sampleIndex } from "../shared/synthid";
import { averageOdds, KEYS, MODEL_ODDS, oddsWithKey, SENTENCE, WORDS } from "../shared/oneWord";
import { formatProbability } from "./readings";
import { Button, Card } from "./ui";

const MANY_KEYS = 1000;

export function OneWord() {
  /** null is an ordinary model, with no key at all. */
  const [key, setKey] = useState<string | null>(null);
  const [picked, setPicked] = useState(0);
  const [average, setAverage] = useState<number[] | null>(null);
  const odds = key === null ? MODEL_ODDS : oddsWithKey(key);
  const favorite = WORDS[odds.indexOf(Math.max(...odds))];

  const use = (next: string | null) => {
    setKey(next);
    setPicked(sampleIndex(next === null ? MODEL_ODDS : oddsWithKey(next), Math.random));
  };

  return (
    <Card className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-2">
      <div className="p-4 sm:p-6">
        <p aria-live="polite" className="text-2xl leading-10 font-semibold text-neutral-100 sm:text-3xl">
          {SENTENCE}{" "}
          <span className={"border-b-2 " + (key === null ? "border-sky-500 text-sky-300" : "border-emerald-500 text-emerald-300")}>{WORDS[picked]}</span>.
        </p>

        <div aria-label="How the word is picked" className="mt-5 flex flex-wrap gap-2" role="group">
          <Button aria-pressed={key === null} className="aria-pressed:border-sky-500/70 aria-pressed:text-sky-200" onClick={() => use(null)} tone="choice">Ordinary dice</Button>
          {KEYS.map((k) => (
            <Button aria-pressed={key === k} className="aria-pressed:border-emerald-500/70 aria-pressed:text-emerald-200" key={k} onClick={() => use(k)} tone="choice">Key “{k}”</Button>
          ))}
        </div>

        <p className="mt-4 min-h-18 text-sm leading-6 text-neutral-300">
          {key === null
            ? "All three words fit, so an ordinary model rolls dice weighted by its odds. Roll a few times and the word changes."
            : `This key and the words before the gap tilt the odds towards “${favorite}”. The tilt is the same every time, so anyone holding the key can work out which word it favored.`}
        </p>
        <Button className="mt-3" icon="replay" onClick={() => use(key)}>Roll again</Button>
      </div>

      <div className="border-t border-neutral-800 p-4 sm:p-6 lg:border-t-0 lg:border-l">
        <h3 className="text-sm font-semibold text-neutral-100">{key === null ? "The model's odds" : `The odds with key “${key}”`}</h3>
        <div className="mt-3 space-y-3">
          {WORDS.map((word, j) => (
            <div key={word}>
              <div className="flex items-baseline justify-between text-sm">
                <span className="font-semibold text-neutral-100">{word}</span>
                <span className="font-mono text-xs text-neutral-300 tabular-nums">{formatProbability(odds[j])}</span>
              </div>
              <div className="relative mt-1 h-2 bg-neutral-900">
                <div
                  className={"h-full rounded-r-sm transition-[width] duration-300 motion-reduce:transition-none " + (key === null ? "bg-sky-500" : "bg-emerald-500")}
                  style={{ width: `${odds[j] * 100}%` }}
                />
                <span aria-hidden="true" className="absolute inset-y-[-2px] w-px bg-neutral-200" style={{ left: `${MODEL_ODDS[j] * 100}%` }} />
              </div>
            </div>
          ))}
        </div>
        <p className="mt-3 text-xs leading-5 text-neutral-400">The white tick is where the model started.</p>

        <div className="mt-5 border-t border-neutral-800 pt-4">
          <h3 className="text-sm font-semibold text-neutral-100">Doesn't that make the writing worse?</h3>
          <p aria-live="polite" className="mt-1 text-sm leading-6 text-neutral-400">
            {average === null
              ? "The key knows nothing about words or quality. One key tilts towards “cute” and another towards “lazy”. Averaged over many keys, each word gets back to its original odds."
              : `Averaged over ${MANY_KEYS.toLocaleString("en")} keys, the odds are ${WORDS.map((word, j) => `${word} ${Math.round(average[j] * 100)}%`).join(", ")}. That is close to where the model started, and more keys bring it closer.`}
          </p>
          {average === null ? <Button className="mt-3" onClick={() => setAverage(averageOdds(MANY_KEYS))}>Average {MANY_KEYS.toLocaleString("en")} keys</Button> : null}
        </div>
      </div>
    </Card>
  );
}
