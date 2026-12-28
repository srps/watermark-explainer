// Home — a visual walkthrough of how the watermark works, end to end.

import type { ComponentChildren } from "preact";
import { Link } from "./router";
import { formatProbability } from "./readings";
import { Card, SectionTitle } from "./ui";
import { OneWord } from "./OneWord";
import { WritingDemo } from "./WritingDemo";
import { CONTENT_TYPES } from "../shared/contentTypes";
import measured from "../shared/measured.json";
import { gValues, makeConfig, updateProbs } from "../shared/synthid";

const FACTS = [
  { icon: "invisible", title: "No measured quality loss", body: "DeepMind's controlled evaluations and nearly 20-million-response live experiment found no statistically significant quality difference; Anthropic reports the same in its internal evaluation. The mark is in which tokens the model picks. No hidden characters are added." },
  { icon: "no-extra-tokens", title: "No extra tokens", body: "The watermark rearranges the sampling odds among candidates. It adds no tokens; the SynthID paper reports negligible computational overhead, though production cost depends on the implementation." },
  { icon: "key", title: "Verification needs a matching detector", body: "This demo recomputes every ngram's g-values with the key. A deployed system can instead keep its detector private, expose it through an API, or publish it." },
  { icon: "random", title: "Sampling stays probabilistic", body: "The 30 layers change the probabilities, then sampling proceeds as usual. A token whose odds fell can still win the draw." },
  { icon: "no-identity", title: "No identity in the signal", body: "The watermark signal itself does not encode a user, organization, or chat. Separate service logs or file metadata can still carry identifying information." }
];

const REASONS = [
  { title: "The law asks for it", body: "Since August 2026, the EU's AI Act has required AI-made text to carry a mark that machines can detect. Anthropic gives this as its reason, and it marks Claude's text everywhere, not only in the EU." },
  { title: "Readers want to know", body: "Teachers, editors, and courts all have reasons to ask where a text came from. If the detector finds a mark, that is useful evidence. If it doesn't, the text may still be AI-made, because a rewrite can remove the mark and some models don't add one." },
  { title: "AI companies want to know too", body: "Models trained over and over on AI-made text can get worse. A mark could help a company spot its own output before training on it. We know of no company that says it uses its text watermark this way." },
  { title: "Is there another way?", body: "A company could keep a copy of everything its model writes and search it. In one study that caught 80% to 97% of paraphrased texts, with one false alarm in a hundred. It would have to store everyone's text, though, and a watermark doesn't need that." }
];

/** Fact icons: one drawn stroke family in the site's signal color, no emoji. */
function FactIcon({ name }: { name: string }) {
  const svg = (children: ComponentChildren, key: string) => (
    <svg aria-hidden="true" className="h-5 w-5 text-emerald-300" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.5" viewBox="0 0 20 20" key={key}>
      {children}
    </svg>
  );
  switch (name) {
    case "invisible":
      return svg(<>
        <path d="M2.5 10c1.8-3.2 4.4-4.8 7.5-4.8s5.7 1.6 7.5 4.8c-1.8 3.2-4.4 4.8-7.5 4.8S4.3 13.2 2.5 10Z" />
        <circle cx="10" cy="10" r="2" />
        <path d="M4 16 16 4" />
      </>, name);
    case "no-extra-tokens":
      return svg(<>
        <rect height="7" rx="1.5" width="13" x="3.5" y="6.5" />
        <path d="M4.5 15.5 15.5 4.5" />
      </>, name);
    case "key":
      return svg(<>
        <circle cx="6" cy="10" r="2.5" />
        <path d="M8.5 10H16.5M13 10v2.5M16.5 10v2" />
      </>, name);
    case "random":
      return svg(<>
        <rect height="13" rx="2" width="13" x="3.5" y="3.5" />
        <circle cx="7" cy="7" fill="currentColor" r=".9" stroke="none" />
        <circle cx="10" cy="10" fill="currentColor" r=".9" stroke="none" />
        <circle cx="13" cy="13" fill="currentColor" r=".9" stroke="none" />
      </>, name);
    case "no-identity":
      return svg(<>
        <circle cx="10" cy="6.5" r="2.5" />
        <path d="M5 16.5c.8-3 2.6-4.5 5-4.5s4.2 1.5 5 4.5" />
        <path d="M3.5 16.5 16.5 3.5" />
      </>, name);
    default:
      return null;
  }
}

const PEAKED_REFERENCE_MEAN = [
  0.9003949165344238,
  0.04967997223138809,
  0.049936987459659576
];

/**
 * Makes the paper's meaning of “non-distortionary” concrete. One keyed seed
 * can radically change a distribution; averaging over fresh keyed seeds
 * recovers the model distribution. The reference means below come from the
 * checked-in 200k-trial DeepMind-reference probe in .test/xval_behaviour.py.
 */
function QualityClaim() {
  const base = [0.9, 0.05, 0.05];
  const labels = ["likely", "rare A", "rare B"];
  const config = makeConfig("demo-key-001");
  // A context picked because its coin flips favor a rare word.
  const context = [230064008, 918804157, 913262246, 95694695];
  const ids = [501453076, 680709498, 647437707];
  const fixedContext = updateProbs(base, ids.map((id) => gValues(config, context, id)));

  return (
    <div className="grid gap-3 lg:grid-cols-[1.35fr_1fr]">
      <Card className="overflow-hidden p-0">
        <div className="border-b border-neutral-800 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">fixed context</p>
          <p className="mt-1 text-sm font-semibold">A 5% candidate can become almost certain</p>
        </div>
        <div className="overflow-x-auto px-4 py-3">
          <table className="w-full min-w-117.5 text-left text-xs">
            <thead className="text-[11px] uppercase tracking-wide text-neutral-400">
              <tr>
                <th className="pb-2 font-medium">candidate</th>
                <th className="pb-2 text-right font-medium">model</th>
                <th className="pb-2 text-right font-medium">this key + context</th>
                <th className="pb-2 text-right font-medium">mean over 200k g draws</th>
              </tr>
            </thead>
            <tbody className="font-mono text-neutral-300">
              {labels.map((label, i) => (
                <tr className="border-t border-neutral-900" key={label}>
                  <td className="py-2 font-sans text-neutral-400">{label}</td>
                  <td className="py-2 text-right">{formatProbability(base[i])}</td>
                  <td className={"py-2 text-right " + (fixedContext[i] > 0.999 ? "text-amber-300" : "text-neutral-400")}>{formatProbability(fixedContext[i])}</td>
                  <td className="py-2 text-right text-emerald-300">{formatProbability(PEAKED_REFERENCE_MEAN[i])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="border-t border-neutral-900 px-4 py-3 text-[11px] leading-5 text-neutral-400">
          <p>
            The last column runs 200,000 independent g-value assignments through Google DeepMind's reference recurrence and averages the results.
          </p>
          <details className="mt-2 border-t border-neutral-900 pt-2">
            <summary className="cursor-pointer text-neutral-400 hover:text-neutral-200">Mathematical statement</summary>
            <div className="mt-2 border-l border-neutral-800 pl-3">
              <code className="text-emerald-300">Eᵣ[p_WM(x | c, r)] = p_LM(x | c)</code>
              <p className="mt-1">
                Here, <code>r</code> is the keyed pseudorandom seed and <code>c</code> is the token context. This does not imply <code>p_WM(x | c, r) = p_LM(x | c)</code> for a fixed <code>r</code>.
              </p>
            </div>
          </details>
        </div>
      </Card>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-1">
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-sky-300">It runs on every step</p>
          <p className="text-xs leading-5 text-neutral-400">
            The algorithm runs at every eligible, non-repeated context. It never measures entropy or asks whether candidates are near-ties, so a low-probability candidate already inside the top-k/top-p support can get a strong boost at a particular context.
          </p>
        </Card>
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-emerald-300">Ruled-out words are never brought back</p>
          <p className="text-xs leading-5 text-neutral-400">
            Every update multiplies. A token removed by top-k, top-p, or a hard constraint stays removed. Factual answers and constrained code can have a narrower post-decoding distribution, leaving less room for the watermark to move probability.
          </p>
        </Card>
        <Card className="p-4">
          <p className="mb-1 text-sm font-semibold text-amber-300">A single answer can get better or worse</p>
          <p className="text-xs leading-5 text-neutral-400">
            The shifted odds can steer the model away from a poor word or towards one. The g-values carry no information about meaning or quality, so either effect is accidental. Non-distortion only covers the average odds. Whether readers notice a difference in quality has to be tested.
          </p>
        </Card>
      </div>
    </div>
  );
}

const DEMO_TYPES = CONTENT_TYPES.filter((t) => ["story", "letter", "explanation"].includes(t.id));

export function Home() {
  return (
    <div>
      <section className="mb-8">
        <h1 className="reading-rail text-3xl font-bold leading-tight tracking-tight sm:text-5xl">How Claude's text watermark works</h1>
        <p className="reading-rail mt-4 text-lg leading-8 text-neutral-300">
          A language model often has several good words to choose from. A watermark uses a secret key to tilt those choices, a little at a time.
          Readers can't see the mark, but anyone with the key can measure it.
        </p>
      </section>

      <section className="mb-14">
        <SectionTitle title="Start with one word" sub="A model writes one word at a time, and it often has no single best one. See what happens when a key joins the dice." />
        <OneWord />
        <p className="reading-rail mt-4 leading-7 text-neutral-300">
          One word isn't enough to tell, because plain dice could have picked it too. A long text holds hundreds of these choices. If they lean the
          key's way far more often than luck would, the text was probably written with that key.
        </p>
        <p className="reading-rail mt-2 text-xs leading-5 text-neutral-400">
          The sentence and its starting odds are made up. The tilt is the real SynthID-Text calculation.
        </p>
      </section>

      <section className="mb-14 scroll-mt-28" id="live-demo">
        <SectionTitle
          title="Now a whole text"
          sub="A real model writes the same prompt twice with the same dice, once with the watermark and once without. Words in amber are the ones the watermark changed."
        />
        <WritingDemo types={DEMO_TYPES} />
        <p className="reading-rail mt-4 text-xs leading-5 text-neutral-400">
          The watermark is the published SynthID-Text method that Claude's watermark is a version of, checked against Google DeepMind's reference
          code. Claude's own keys, settings, and thresholds are not public, so the ones here are this site's. The model is tiny and gets facts wrong
          with or without a watermark.
        </p>
      </section>

      {/* What non-distortion does and does not mean */}
      <section className="mb-12">
        <SectionTitle
          title="What the non-distortion guarantee covers"
          sub="At a single word the odds can move a lot. Averaged over many keys, every word comes back to the odds the model gave it."
        />
        <QualityClaim />
        <p className="reading-rail mt-3 text-xs leading-5 text-neutral-400">
          Whether readers notice is a separate question. DeepMind tested nearly 20 million Gemini responses plus human comparisons and benchmarks, and
          Anthropic ran its own internal evaluation.
        </p>
      </section>

      <section className="mb-12">
        <SectionTitle
          title="Checking the text afterwards"
          sub="The detector needs the text and the key. It never sees the model or the prompt. More words give more evidence, and some kinds of text give very little."
        />
        <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-3">
          {[
            { id: "story" as const, what: "marked stories found" },
            { id: "code" as const, what: "marked code samples found" },
            { id: "quotation" as const, what: "marked quotations found" }
          ].map(({ id, what }) => (
            <div key={id}>
              <dt className="text-sm text-neutral-400">{what}</dt>
              <dd className="mt-1 text-3xl font-bold tracking-tight text-neutral-50">{measured.types[id].detected} of {measured.runs}</dd>
            </div>
          ))}
        </dl>
        <p className="reading-rail mt-5 leading-7 text-neutral-400">
          Those are measured on this site's model. The model has many ways to word a story and only one way to repeat a quotation. See{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/scenarios">every kind of text</Link>, or{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/detect">try to break the watermark yourself</Link>.
        </p>
      </section>

      <section className="mb-12" id="why">
        <SectionTitle title="Why watermark at all?" sub="Who wants text to be marked, and how much a watermark helps them." />
        <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {REASONS.map((reason) => (
            <div key={reason.title}>
              <dt className="text-base font-semibold text-neutral-100">{reason.title}</dt>
              <dd className="mt-1 text-sm leading-6 text-neutral-400">{reason.body}</dd>
            </div>
          ))}
        </dl>
        <p className="reading-rail mt-5 text-sm leading-6 text-neutral-400">
          The law, the studies, and Anthropic's own account are on{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/limits">Limits & sources</Link>.
        </p>
      </section>

      {/* Properties */}
      <section>
        <SectionTitle title="Properties and limits" sub="What the published work and vendor documentation support." />
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {FACTS.map((f) => (
            <Card className="p-4" key={f.title}>
              <div className="mb-1.5"><FactIcon name={f.icon} /></div>
              <p className="mb-1 text-sm font-semibold">{f.title}</p>
              <p className="text-xs leading-5 text-neutral-400">{f.body}</p>
            </Card>
          ))}
        </div>
      </section>
    </div>
  );
}
