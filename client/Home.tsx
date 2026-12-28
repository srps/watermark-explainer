// Home — a visual walkthrough of how the watermark works, end to end.

import type { ComponentChildren } from "preact";
import { Link } from "./router";
import { Card, SectionTitle } from "./ui";
import { OneWord } from "./OneWord";
import { WritingDemo } from "./WritingDemo";
import { CONTENT_TYPES } from "../shared/contentTypes";
import measured from "../shared/measured.json";

const FACTS = [
  { icon: "invisible", title: "No measured quality loss", body: "DeepMind's controlled evaluations and nearly 20-million-response live experiment found no statistically significant quality difference; Anthropic reports the same in its internal evaluation. The mark is in which tokens the model picks. No hidden characters are added." },
  { icon: "no-extra-tokens", title: "No extra tokens", body: "The watermark rearranges the sampling odds among candidates. It adds no tokens; the SynthID paper reports negligible computational overhead, though production cost depends on the implementation." },
  { icon: "key", title: "Verification needs a matching detector", body: "This site's detector works from the text and the key. A deployed system can instead keep its detector private, expose it through an API, or publish it." },
  { icon: "random", title: "Sampling stays probabilistic", body: "The 30 layers change the probabilities, then sampling proceeds as usual. A token whose odds fell can still win the draw." },
  { icon: "no-identity", title: "No identity in the signal", body: "The watermark signal itself does not encode a user, organization, or chat. Separate service logs or file metadata can still carry identifying information." }
];

const REASONS = [
  { title: "EU law requires it", body: "Since August 2026, the EU's AI Act has required AI-made text to carry a mark that machines can detect. Anthropic gives this as its reason for marking Claude's text, and it does so outside the EU as well." },
  { title: "Checking where a text came from", body: "Teachers, editors, and courts sometimes need to know whether a model wrote a text. A detected mark is useful evidence. A text without one may still be AI-made, because a rewrite can remove the mark and some models don't add one." },
  { title: "Keeping AI text out of training data", body: "Models trained repeatedly on AI-made text can get worse. A mark could help a company recognize its own output before training on it. We know of no company that says it uses its text watermark this way." },
  { title: "The alternative is storing every output", body: "A company could keep a copy of everything its model writes and search it. In one study this found 80% to 97% of paraphrased texts, with one false alarm in a hundred. The company would have to store everyone's text, which a watermark does not require." }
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

const DEMO_TYPES = CONTENT_TYPES.filter((t) => ["story", "letter", "explanation"].includes(t.id));

export function Home() {
  return (
    <div>
      <section className="mb-8">
        <h1 className="reading-rail text-3xl font-bold leading-tight tracking-tight sm:text-5xl">How Claude's text watermark works</h1>
        <p className="reading-rail mt-4 text-lg leading-8 text-neutral-300">
          A language model writes by picking one word after another, and often several words fit. A watermark uses a secret key to change the odds of
          each pick. Readers can't see it in the text, but a program that has the key can detect it.
        </p>
      </section>

      <section className="mb-14">
        <SectionTitle title="How a key changes one word" sub="When several words fit, the model picks one at random, weighted by its odds. Choose a key to see how it changes those odds." />
        <OneWord />
        <p className="reading-rail mt-4 leading-7 text-neutral-300">
          A single word can't show that a key was used, because the model could have picked it without one. A long text has hundreds of these picks. If
          far more of them match the key than chance would explain, the text was probably written with that key.
        </p>
        <p className="reading-rail mt-2 text-xs leading-5 text-neutral-400">
          The sentence and its starting odds are made up. The change in the odds is calculated with SynthID-Text.
        </p>
      </section>

      <section className="mb-14 scroll-mt-28" id="live-demo">
        <SectionTitle
          title="The watermark in a whole text"
          sub="A small language model answers the same prompt twice with the same dice rolls, once with the watermark and once without."
        />
        <WritingDemo types={DEMO_TYPES} />
        <p className="reading-rail mt-5 leading-7 text-neutral-300">
          A key can change the odds of a single word a lot. Averaged over many keys, every word has the odds the model gave it.{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/limits#quality">See the calculation</Link>.
        </p>
        <p className="reading-rail mt-4 text-xs leading-5 text-neutral-400">
          The watermark is the published SynthID-Text method that Claude's watermark is a version of, checked against Google DeepMind's reference
          code. Claude's own keys, settings, and thresholds are not public, so the ones here are this site's. The model is tiny and gets facts wrong
          with or without a watermark.
        </p>
      </section>

      <section className="mb-12">
        <SectionTitle
          title="How a text is checked"
          sub="The detector needs the text and the key. It does not use the model or the prompt. Longer texts give clearer results, and some kinds of text carry almost no mark."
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
          These results come from this site's model. It can word a story in many ways, but it has to copy a quotation exactly. See{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/scenarios">the results for every kind of text</Link>, or{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/detect">edit a marked text and check it again</Link>.
        </p>
      </section>

      <section className="mb-12" id="why">
        <SectionTitle title="Reasons to watermark text" />
        <dl className="grid gap-x-10 gap-y-6 sm:grid-cols-2">
          {REASONS.map((reason) => (
            <div key={reason.title}>
              <dt className="text-base font-semibold text-neutral-100">{reason.title}</dt>
              <dd className="mt-1 text-sm leading-6 text-neutral-400">{reason.body}</dd>
            </div>
          ))}
        </dl>
        <p className="reading-rail mt-5 text-sm leading-6 text-neutral-400">
          The sources for this section are listed on{" "}
          <Link className="text-emerald-300 underline decoration-emerald-300/40 underline-offset-4 hover:text-emerald-200" to="/limits">Limits & sources</Link>.
        </p>
      </section>

      {/* Properties */}
      <section>
        <SectionTitle title="Properties and limits" sub="Based on published research and company documentation." />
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
