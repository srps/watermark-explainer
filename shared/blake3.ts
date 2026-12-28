// The part of BLAKE3 that textGrain needs: keyed output for a message of at
// most 64 bytes, readable from any position. The reference uses it both to
// sort words into groups and to draw each group's score.
// Checked against the official package in .test/methods.mjs.

const IV = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
const PERMUTATION = [2, 6, 3, 10, 7, 0, 4, 13, 1, 11, 12, 5, 9, 14, 15, 8];
/** CHUNK_START | CHUNK_END | ROOT | KEYED_HASH: the whole message is one block. */
const FLAGS = 1 | 2 | 8 | 16;

/** Message word order for each of the seven rounds. */
const SCHEDULE = [Array.from({ length: 16 }, (_, i) => i)];
for (let round = 1; round < 7; round++) SCHEDULE.push(PERMUTATION.map((i) => SCHEDULE[round - 1][i]));

/** Little-endian 32-bit words of `bytes`, padded with zeros to `count` words. */
function words(bytes: Uint8Array, count: number): Uint32Array<ArrayBuffer> {
  const out = new Uint32Array(count);
  bytes.forEach((byte, i) => { out[i >> 2] |= byte << (8 * (i & 3)); });
  return out;
}

export class KeyedStream {
  private readonly key: Uint32Array;
  private readonly message: Uint32Array;
  private readonly length: number;
  private block = new Uint32Array(16);
  private blockIndex = -1;

  constructor(key: Uint8Array, message: Uint8Array) {
    if (key.length !== 32) throw new Error("the key must be 32 bytes");
    if (message.length > 64) throw new Error("the message must fit in one 64-byte block");
    this.key = words(key, 8);
    this.message = words(message, 16);
    this.length = message.length;
  }

  /** The 32-bit word at position `index` of the output. */
  word(index: number): number {
    const block = Math.floor(index / 16);
    if (block !== this.blockIndex) {
      this.block = this.compress(block);
      this.blockIndex = block;
    }
    return this.block[index % 16];
  }

  private compress(counter: number): Uint32Array<ArrayBuffer> {
    const s = new Uint32Array(16);
    s.set(this.key);
    s.set(IV.slice(0, 4), 8);
    s.set([counter, Math.floor(counter / 2 ** 32), this.length, FLAGS], 12);
    const mix = (a: number, b: number, c: number, d: number, x: number, y: number) => {
      s[a] += s[b] + x;
      s[d] = rotr(s[d] ^ s[a], 16);
      s[c] += s[d];
      s[b] = rotr(s[b] ^ s[c], 12);
      s[a] += s[b] + y;
      s[d] = rotr(s[d] ^ s[a], 8);
      s[c] += s[d];
      s[b] = rotr(s[b] ^ s[c], 7);
    };
    for (const order of SCHEDULE) {
      const m = (i: number) => this.message[order[i]];
      mix(0, 4, 8, 12, m(0), m(1));
      mix(1, 5, 9, 13, m(2), m(3));
      mix(2, 6, 10, 14, m(4), m(5));
      mix(3, 7, 11, 15, m(6), m(7));
      mix(0, 5, 10, 15, m(8), m(9));
      mix(1, 6, 11, 12, m(10), m(11));
      mix(2, 7, 8, 13, m(12), m(13));
      mix(3, 4, 9, 14, m(14), m(15));
    }
    for (let i = 0; i < 8; i++) {
      s[i] ^= s[i + 8];
      s[i + 8] ^= this.key[i];
    }
    return s;
  }
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n));
}
