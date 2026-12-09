// Opens a round sealed by games/odd_one/seal.py (mulberry32 XOR stream, same constants).
// Obfuscation only: it keeps the answer out of the Network tab, not out of a debugger.

function* keystream(seed) {
  let a = seed >>> 0;
  for (;;) {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), a | 1);
    t = ((t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t) >>> 0;
    yield (t ^ (t >>> 14)) >>> 0;
  }
}

const roundSeed = (key, index) => (key ^ Math.imul(index + 1, 0x9E3779B1)) >>> 0;

function xor(bytes, seed) {
  const out = new Uint8Array(bytes.length);
  const stream = keystream(seed);
  for (let i = 0; i < bytes.length; i += 4) {
    const k = stream.next().value;
    for (let j = 0; j < 4 && i + j < bytes.length; j++) out[i + j] = bytes[i + j] ^ ((k >>> (8 * j)) & 0xff);
  }
  return out;
}

const fromBase64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// { oddIndex, base, odd } for round `index` of a sealed puzzle.
export function openRound(puzzle, index) {
  const raw = xor(fromBase64(puzzle.rounds[index].blob), roundSeed(puzzle.k, index));
  const { i, b, o } = JSON.parse(new TextDecoder().decode(raw));
  return { oddIndex: i, base: b, odd: o };
}
