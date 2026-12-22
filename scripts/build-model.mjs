// Builds the model the site ships, from Liquid AI's published 4-bit
// checkpoint. The only change is the vocabulary: LFM2.5 knows 65,536 tokens in
// eight languages and this site writes English, so rows for the other tokens
// are dropped. Every kept weight is copied byte for byte.
//
// Runs before `npm run dev` and `npm run build`, and does nothing when the
// output is already in place.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const SOURCE = "https://huggingface.co/LiquidAI/LFM2.5-230M-GGUF/resolve/03502067c64ce32ac4fe87b0cec0310a1a13d3e9";
const GGUF_SHA256 = "e75f83268de11b2a1bcfab5f3b5c5c0c97569ddbbc0990aad88437e45b8ba292";
const TOKENIZER_SHA256 = "df1d8d5ec5d091b460562ffd545e4a5e91d17d4a0db7ebe733be34ed374377bd";
const OUTPUT_SHA256 = "fc3d05c18b61633655c566bb749d342635a40fa956b93fbf463cae3bbc2a79ed";

// Only the tokenizer is served with the site. A public 106 MB file could use up
// a free plan's traffic in under a thousand requests.
const modelDir = new URL("../model/", import.meta.url);
const outDir = new URL("../public/model/", import.meta.url);
const modelFile = new URL("lfm2.5-230m-english-q4.gguf", modelDir);
const tokenizerFile = new URL("tokenizer.json", outDir);
const licenseFile = new URL("LICENSE.txt", outDir);

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

if ([modelFile, tokenizerFile, licenseFile].every((file) => existsSync(file)) && sha256(readFileSync(modelFile)) === OUTPUT_SHA256) {
  console.log("model: already built");
  process.exit(0);
}

async function download(path, expected) {
  const response = await fetch(`${SOURCE}/${path}`);
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  const bytes = Buffer.from(await response.arrayBuffer());
  if (expected && sha256(bytes) !== expected) throw new Error(`${path}: expected sha256 ${expected}, got ${sha256(bytes)}`);
  return bytes;
}

console.log("model: downloading LFM2.5-230M (149 MB, only needed once)");
const [source, tokenizerBytes, license] = await Promise.all([
  download("LFM2.5-230M-QAD-Q4_0.gguf", GGUF_SHA256),
  download("qad/tokenizer.json", TOKENIZER_SHA256),
  download("LICENSE")
]);

const { gaps } = JSON.parse(readFileSync(new URL("kept-tokens.json", import.meta.url), "utf8"));
const kept = [];
for (const gap of gaps) kept.push((kept.at(-1) ?? 0) + gap);
const newId = new Map(kept.map((oldId, id) => [oldId, id]));

const tokenizer = JSON.parse(tokenizerBytes.toString("utf8"));
const vocabulary = Object.entries(tokenizer.model.vocab).filter(([, id]) => newId.has(id));
const keptText = new Set(vocabulary.map(([text]) => text));
const merges = tokenizer.model.merges.filter(([a, b]) => keptText.has(a) && keptText.has(b) && keptText.has(a + b));

const model = trimGguf(source);
if (sha256(model) !== OUTPUT_SHA256) throw new Error(`model: built ${sha256(model)}, expected ${OUTPUT_SHA256}`);

mkdirSync(modelDir, { recursive: true });
mkdirSync(outDir, { recursive: true });
writeFileSync(modelFile, model);
writeFileSync(tokenizerFile, JSON.stringify({
  ...tokenizer,
  added_tokens: tokenizer.added_tokens.filter(({ id }) => newId.has(id)).map((token) => ({ ...token, id: newId.get(token.id) })),
  post_processor: null,
  model: { ...tokenizer.model, vocab: Object.fromEntries(vocabulary.map(([text, id]) => [text, newId.get(id)])), merges }
}));
writeFileSync(licenseFile, license);
console.log(`model: ${(source.length / 1e6).toFixed(0)} MB -> ${(model.length / 1e6).toFixed(0)} MB, ${kept.length} tokens`);

/** Rewrites a GGUF file with only the kept vocabulary rows. */
function trimGguf(file) {
  const UINT32 = 4, STRING = 8, ARRAY = 9;
  const WIDTH = { 0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8 };
  const ALIGNMENT = 32;
  const align = (n) => Math.ceil(n / ALIGNMENT) * ALIGNMENT;

  let at = 8;
  const u32 = () => file.readUInt32LE((at += 4) - 4);
  const u64 = () => Number(file.readBigUInt64LE((at += 8) - 8));
  const string = () => { const length = u64(); return file.toString("utf8", at, (at += length)); };
  const skip = (type) => {
    if (type === STRING) { const length = u64(); at += length; }
    else if (type === ARRAY) { const item = u32(); for (let left = u64(); left > 0; left--) skip(item); }
    else at += WIDTH[type];
  };

  const n32 = (value) => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
  const n64 = (value) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(value)); return b; };
  const text = (value) => { const b = Buffer.from(value); return Buffer.concat([n64(b.length), b]); };
  const entry = (key, type, ...value) => Buffer.concat([text(key), n32(type), ...value]);

  const tensorCount = u64();
  const entryCount = u64();
  const entries = [];
  for (let i = 0; i < entryCount; i++) {
    const start = at;
    const key = string();
    const type = u32();
    if (key === "tokenizer.ggml.tokens") {
      u32(); u64();
      const all = Array.from({ length: 65536 }, string);
      entries.push(entry(key, ARRAY, n32(STRING), n64(kept.length), ...kept.map((id) => text(all[id]))));
    } else if (key === "tokenizer.ggml.token_type") {
      const item = u32(); u64();
      const base = at;
      at += 65536 * 4;
      entries.push(entry(key, ARRAY, n32(item), n64(kept.length), ...kept.map((id) => file.subarray(base + id * 4, base + id * 4 + 4))));
    } else if (key === "tokenizer.ggml.merges") {
      skip(type);
      entries.push(entry(key, ARRAY, n32(STRING), n64(merges.length), ...merges.map((pair) => text(pair.join(" ")))));
    } else if (/^tokenizer\.ggml\..*_token_id$/.test(key)) {
      entries.push(entry(key, UINT32, n32(newId.get(u32()))));
    } else if (key === "lfm2.vocab_size") {
      skip(type);
      entries.push(entry(key, UINT32, n32(kept.length)));
    } else if (key === "general.description") {
      skip(type);
      entries.push(entry(key, STRING, text(`LFM2.5-230M by Liquid AI, modified: vocabulary reduced to ${kept.length} English tokens. Kept weights are unchanged.`)));
    } else {
      skip(type);
      if (key !== "tokenizer.chat_template") entries.push(file.subarray(start, at));
    }
  }

  const tensors = Array.from({ length: tensorCount }, () => {
    const name = string();
    const shape = Array.from({ length: u32() }, u64);
    return { name, shape, type: u32(), offset: u64() };
  });
  const dataStart = align(at);
  const byOffset = [...tensors].sort((a, b) => a.offset - b.offset);
  byOffset.forEach((tensor, i) => {
    const end = byOffset[i + 1] ? dataStart + byOffset[i + 1].offset : file.length;
    tensor.data = file.subarray(dataStart + tensor.offset, end);
  });

  const embedding = tensors.find(({ name }) => name === "token_embd.weight");
  const rowSize = (embedding.shape[0] / 256) * 210; // Q6_K: 210 bytes per 256 weights
  embedding.data = Buffer.concat(kept.map((id) => embedding.data.subarray(id * rowSize, (id + 1) * rowSize)));
  embedding.shape[1] = kept.length;

  let offset = 0;
  const infos = tensors.map((tensor) => {
    const info = Buffer.concat([text(tensor.name), n32(tensor.shape.length), ...tensor.shape.map(n64), n32(tensor.type), n64(offset)]);
    offset += align(tensor.data.length);
    return info;
  });
  const padded = (buffer) => [buffer, Buffer.alloc(align(buffer.length) - buffer.length)];
  const head = Buffer.concat([file.subarray(0, 8), n64(tensorCount), n64(entries.length), ...entries, ...infos]);
  return Buffer.concat([...padded(head), ...tensors.flatMap(({ data }) => padded(data))]);
}
