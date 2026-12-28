# The Watermark, Explained

An interactive web app that shows how SynthID-Text watermarking works, using a
real language model that visitors can run live. It is based on Anthropic's
[watermark explainer](https://www.anthropic.com/news/claude-text-watermark) and
Dathathri et al., *Scalable watermarking for identifying large language model
outputs* (Nature, 2024).

## What it shows

- **How it works** (`/`): one word picked by dice, then by a key the reader can
  flip. Then the model writes one prompt twice from the same dice,
  with and without the watermark. The page rings every word the watermark
  changed, plots the detector's score after each token, and takes any choice
  apart round by round.
- **Content types** (`/scenarios`): how often the watermark is found in
  stories, letters, explanations, short answers, code, quotations, and
  proofreading, measured on the shipped model.
- **Detect it** (`/detect`): a detector that needs only a text and a key. Swap
  words, crop, try a wrong key, or have the unmarked model retell the text.
- **Compare methods** (`/compare`): the same model watermarked with
  SynthID-Text, OpenAI's textGrain, and the keyed draw from vLLM. It shows how a
  key changes the odds of one word, how much repeated answers vary, and how
  often each watermark is detected.
- **Limits & sources** (`/limits`): guarantees, removal attacks, other
  watermark designs, and an annotated source list, current to December 2026.

## The model

The site ships [LFM2.5-230M](https://huggingface.co/LiquidAI/LFM2.5-230M-GGUF)
from Liquid AI, in the 4-bit form Liquid trained for that size.
`scripts/build-model.mjs` downloads it at a pinned revision, checks its hash,
and cuts the vocabulary from 65,536 tokens to 16,385 English ones. That takes
the file from 149 MB to 106 MB. Every kept weight is unchanged. The cut costs
some quality: perplexity on held-out English goes from 7.30 to 7.92.

Pages open with a recorded run. Recordings store the model's odds, not the
text. The sampler replays them, so they cannot drift from the code.

## Live writing

A reader's own prompt runs on the server by default, so nobody has to download
the model to try it. `api/write.ts` is a Vercel function that runs llama.cpp's
official server on the model file and streams back the 40 most likely next tokens
for each step. The page samples them again with the same code, so what a reader
inspects is always computed in the browser. Prompts are not logged or stored.

Vercel's free plan includes 4 processor hours a month, and it can pause every
site on the account when they run out. The server therefore keeps its own budget
in Redis. Each run reserves its worst case, then gives back what it did not use.
When the day's budget is gone, visitors still have the recorded runs. Without
Redis, a deployment refuses all live runs.

| Setting | Default | Meaning |
| --- | --- | --- |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | none | Upstash Redis. Vercel sets both when you connect a database. |
| `LIVE_SECONDS_PER_DAY` | 400 | Processor seconds shared by all visitors in one UTC day. `0` turns live runs off. |
| `LIVE_RUNS_PER_VISITOR` | 10 | Live runs per visitor per hour. |
| `LIVE_THREADS` | 1 | Processor cores per server. Use 2 on a plan with 2 cores. |
| `VITE_MODEL_URL` | none | Address of the model file, set at build time. Offers readers the 106 MB download, so that their prompts stay on their device. |

To serve more visitors, move to a paid plan and raise `LIVE_SECONDS_PER_DAY`.
Vercel adds copies of the function as traffic grows, and they all share the one
budget.

`VITE_MODEL_URL` can point to any host that allows cross-origin requests. Keep
the file off the free plan, because about 940 downloads use up its 100 GB of
monthly traffic. In the browser, [wllama](https://github.com/ngxson/wllama)
(llama.cpp compiled to WebAssembly) runs the model.

LFM2.5-230M is used and modified under the
[LFM Open License v1.0](https://huggingface.co/LiquidAI/LFM2.5-230M-GGUF/blob/main/LICENSE).
A copy ships at `/model/LICENSE.txt`. Read it before commercial use.

## Mechanism

The model supplies a probability for each candidate token, after temperature
and top-k.

For each token:

1. Stable token IDs and the preceding four-token context are hashed with 30
   independent integer layer keys to produce binary g-values.
2. Each ordered tournament layer applies the reference probability recurrence
   `p_j <- p_j * (1 + g_j - sum(g * p))`.
3. Exact repeated contexts are sampled from the base distribution instead and
   masked from detection. The first four tokens are also left unmarked, because
   the detector never sees the prompt that came before them.
4. One token is sampled from the final distribution with Gumbel-max, a valid
   categorical sampler. The UI displays both the model and sampled
   probabilities and marks the selected row.

Detection uses only token IDs, the key, g-values, and masks. It never uses
the model or generation logits. It computes a weighted mean (layer weights proportional to
the reference detector's 10-to-1 schedule) and a one-sided keyed-coin z statistic under the
independent keyed-coin null. The normal-approximation p-value and the displayed
verdict are derived from that same statistic: `p <= .01` is "likely" and
`p <= .001` is "strong", with a minimum of 12 complete ngrams.

## Validation and scope

`npm test` runs these checks at once:

- `.test/xval_check.mjs` compares the hash IV, LCG accumulation, ngram keys,
  g-values, repetition masks, and probability recurrence with vectors produced
  by Google DeepMind's `synthid-text` package.
- `.test/harness.mjs` covers non-distortion over keys, null behavior, signal
  power, length, Unicode keys, and determinism on a small scripted model.
- `.test/recorded.mjs` checks the real model's recorded runs. The detector must
  rebuild every mark from token IDs and key, and pasted text must get the same
  verdict.
- `.test/server.mjs` checks what the live server refuses and charges, and that
  the browser rebuilds exactly what the server wrote. Set `TEST_REDIS_URL` and
  `TEST_REDIS_TOKEN` to an empty test database to check the shared budget too.
- `.test/methods.mjs` compares textGrain and the keyed draw with vectors
  from [OpenAI's](https://github.com/openai/textgrain) and
  [vLLM's](https://github.com/vllm-project/vllm) own code. For each method on the
  Compare page, it also checks that the average odds equal the model's, that the
  detector finds watermarked text, and that false alarms are rare.

`npm run compare` measures the three methods and records their rewrites.
`npm run record` writes the recordings again and measures detection rates over
24 runs per content type. Both need `llama-server` from llama.cpp.

The SynthID core is reference-checked. The string-to-integer key expansion is
this site's own, and the detector uses a disclosed normal approximation rather
than a trained Bayesian model. This project is unofficial and is not affiliated
with Anthropic, Google DeepMind, or Liquid AI.

“Non-distortionary” is a marginal statement, not a per-context entropy gate.
For one fixed key and context, the tournament can strongly boost a
low-probability token that remains inside the post-top-k/top-p support. Averaged
over pseudorandom keyed seeds, however, every token recovers its original model
probability. Exact zero probability remains zero. The UI demonstrates
these facts and distinguishes this mechanical guarantee from the paper's human
and production quality evaluations. The paper also notes that its
single-sequence non-distortion configuration can reduce diversity across
repeated responses even though its quality evaluations found no loss.

The Nature paper also supplies watermark-aware speculative-sampling
constructions. Exact speculative decoding must target the *watermarked*
distribution: one construction prioritizes watermark detectability at some
cost to draft-token acceptance, while another preserves speculative efficiency
but can weaken the signal.

## Removal and robustness

The app distinguishes token-choice watermarks from hidden Unicode and file
metadata. A byte-preserving copy or paste does not by itself remove a
SynthID-style signal because the ordinary token sequence remains. Formatting,
normalization, or platform transforms can matter when they change whitespace,
tokenization, or the scored sequence. Transformations that resample or replace
words have a larger effect:

- lexical edits disrupt the edited token's g-value and subsequent context
  windows;
- cropping and mixing reduce or dilute the available evidence;
- paraphrasing and round-trip translation regenerate token choices and can
  substantially degrade detection;
- score-guided or watermark-stealing attacks can use detector or model access
  for scrubbing and, in some schemes, spoofing.

Whether the mark is “trivial to remove” therefore depends on the threat model.
An unwatermarked LLM can make a rewrite cheap, but the attacker may lose exact
wording, style, citations, code correctness, or factual fidelity. Strong
paraphrases can also retain enough ngrams for detection when the passage is
long. The UI presents these competing findings and never treats a negative
result as proof of human authorship.

The `/limits` page also surveys the wider design space on the same
trade-offs. Green-list watermarking ships detection as an open z-test anyone
can run locally; distortion-free and cryptographically undetectable schemes
strengthen sequence-distribution and indistinguishability guarantees; semantic
watermarks report improved robustness to some paraphrases; publicly detectable
constructions verify with no secret key at all. Detector access is
a deployment choice: a provider can keep one private, expose an API, or publish
it. The cited publicly detectable construction is a research implementation;
the sources here do not establish broad production adoption.

Key references include the [SynthID-Text Nature
paper](https://www.nature.com/articles/s41586-024-08025-4), the [DeepMind
reference implementation](https://github.com/google-deepmind/synthid-text), a
[SynthID-specific robustness assessment](https://arxiv.org/abs/2508.20228),
the [WaterPark robustness benchmark](https://arxiv.org/abs/2411.13425), [work
on paraphrase robustness](https://arxiv.org/abs/2306.04634), [watermark
stealing and spoofing](https://arxiv.org/abs/2402.19361), and the 2026 [survey
of deployment needs](https://arxiv.org/abs/2607.10103), plus the
alternative designs the site surveys: the [original green-list
watermark](https://arxiv.org/abs/2301.10226), [distortion-free
watermarks](https://arxiv.org/abs/2307.15593), [undetectable
watermarks](https://eprint.iacr.org/2023/763), [semantic
watermarking](https://arxiv.org/abs/2310.06356), and [publicly detectable
watermarking](https://eprint.iacr.org/2023/1661). The source page
also labels vendor documentation and commentary separately, including Sean
Goedecke's adversarial argument and the ExplainX overview.

## Stack

Preact, Vite, Tailwind CSS v4, llama.cpp, and wllama. A static client-side app
with one server function, deployed on Vercel. Any host must send the two cross-origin headers in
`vercel.json`, or the model falls back
to one thread in the browser.

## Run locally

```sh
npm install
npm run dev
```

The first run downloads 149 MB to build the model. Live writing needs
`llama-server` from [llama.cpp](https://github.com/ggml-org/llama.cpp) on your
PATH, for example from `brew install llama.cpp`.

## Build or deploy

```sh
npm run build
npx vercel deploy --prod
```

## License

This project is released under the [MIT License](LICENSE).
`shared/textgrain.ts` and `shared/gumbel.ts` are ported from OpenAI's textgrain
and from vLLM. Both stay under the Apache License 2.0
([textgrain](licenses/textgrain.txt), [vLLM](licenses/vllm.txt)).
