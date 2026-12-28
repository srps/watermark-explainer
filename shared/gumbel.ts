// The keyed draw, also called Gumbel-max watermarking (Aaronson, 2022), as
// vLLM ships it. Ported to TypeScript from vllm/v1/watermarking/ in
// https://github.com/vllm-project/vllm (Copyright contributors to the vLLM
// project, Apache License 2.0, see licenses/vllm.txt). Changed: only the
// single-key algorithm with vLLM's default settings is here.
// .test/methods.mjs compares both word by word.

/** vLLM's default number of preceding tokens. */
export const GUMBEL_CONTEXT = 4;

type Words = [number, number, number, number];

const CONTEXT_DOMAIN = 0x574d4358;
const TOKEN_DOMAIN = 0x574d544b;

/** High and low 32 bits of a 32-bit product. */
function multiply(a: number, b: number): [number, number] {
  const aLow = a & 0xffff;
  const aHigh = a >>> 16;
  const bLow = b & 0xffff;
  const bHigh = b >>> 16;
  const cross = aHigh * bLow + aLow * bHigh;
  const low = aLow * bLow + (cross % 65536) * 65536;
  return [(aHigh * bHigh + Math.floor(cross / 65536) + Math.floor(low / 2 ** 32)) >>> 0, Math.imul(a, b) >>> 0];
}

/** Philox4x32-10, a random number generator that can start from any counter. */
function philox([c0, c1, c2, c3]: Words, key0: number, key1: number): Words {
  for (let round = 0; round < 10; round++) {
    const [high0, low0] = multiply(0xd2511f53, c0);
    const [high1, low1] = multiply(0xcd9e8d57, c2);
    [c0, c1, c2, c3] = [(high1 ^ c1 ^ key0) >>> 0, low1, (high0 ^ c3 ^ key1) >>> 0, low0];
    key0 = (key0 + 0x9e3779b9) >>> 0;
    key1 = (key1 + 0xbb67ae85) >>> 0;
  }
  return [c0, c1, c2, c3];
}

/** The number between 0 and 1 that a key gives each token after a context.
 * `key` holds the low and the high half of a 64-bit key. */
export function gumbelDraws([keyLow, keyHigh]: [number, number], contextIds: number[]): (id: number) => number {
  let state: Words = [CONTEXT_DOMAIN, contextIds.length, 0, 0];
  for (let offset = 0; offset < contextIds.length; offset += 4) {
    const word = (i: number) => (state[i] ^ (contextIds[offset + i] ?? 0xffffffff - i)) >>> 0;
    state = philox([word(0), word(1), word(2), word(3)], (keyLow ^ offset) >>> 0, keyHigh);
  }
  return (id) => {
    const output = philox([id >>> 2, state[0], state[1], state[2]], (keyLow ^ state[3]) >>> 0, (keyHigh ^ TOKEN_DOMAIN) >>> 0);
    return Math.fround(((output[id & 3] >>> 8) + 1) / (2 ** 24 + 1));
  };
}
