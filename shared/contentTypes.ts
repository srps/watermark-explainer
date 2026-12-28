// The kinds of text the site demonstrates. Each prompt is written by the real
// model; nothing here tells the sampler to behave differently.

export interface ContentType {
  id: string;
  title: string;
  prompt: string;
  /** Why this kind of text carries as much signal as it does. */
  why: string;
  mono?: boolean;
}

const PASSAGE =
  "It was the best of times, it was the worst of times, it was the age of wisdom, it was the age of foolishness, it was the epoch of belief, it was the epoch of incredulity, it was the season of Light, it was the season of Darkness, it was the spring of hope, it was the winter of despair.";

const DRAFT =
  "Yesterday we walkd to the old harbor because the weather was finaly warm. My sister brought sandwiches, and we sat on the stone wal and watched the fishing boats come in. A man was mending his nets and he told us that the sea had been rough all week.";

export const CONTENT_TYPES: ContentType[] = [
  {
    id: "story",
    title: "Story",
    prompt: "Write a very short story about a lighthouse keeper.",
    why: "At most steps many different words could come next, so the watermark has many odds to change. A paragraph is usually enough for a clear result."
  },
  {
    id: "letter",
    title: "Letter",
    prompt: "Write a short letter to my old friend Sam about moving to Lisbon.",
    why: "Letters open with set phrases, so the first line carries little signal. The body has more ways to say things, and most of the signal is there."
  },
  {
    id: "explanation",
    title: "Explanation",
    prompt: "Explain in one paragraph why the sky is blue.",
    why: "The same facts can be worded in many ways, so the watermark has choices to change. Check the science elsewhere, because a model this small gets facts wrong with or without a watermark."
  },
  {
    id: "answer",
    title: "Short answer",
    prompt: "What is the capital of France? Answer in one short sentence.",
    why: "One sentence is too little evidence, whatever the model wrote, so the detector gives no verdict."
  },
  {
    id: "code",
    title: "Code",
    prompt: "Write a Python function that checks if a number is prime.",
    why: "Syntax and convention usually leave one likely next token. The watermark runs at every eligible step but rarely changes the pick.",
    mono: true
  },
  {
    id: "quotation",
    title: "Quotation",
    prompt: `Repeat this passage word for word: ${PASSAGE}`,
    why: "The model has to copy each word exactly, so the watermark has no odds to change. A marked version would no longer be an exact quotation."
  },
  {
    id: "proofreading",
    title: "Proofreading",
    prompt: `Fix the spelling and return only the corrected text: ${DRAFT}`,
    why: "The model mostly copies your words, so the watermark changes very little. Text that you wrote and a model only corrected does not come out marked."
  }
];
