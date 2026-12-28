/**
 * A small sum the browser does while a form is being sent. A person does not notice it, and
 * somebody who sends thousands of messages pays for each. Works also without HTTPS, where browsers
 * have no cryptography of their own.
 */
const K = new Uint32Array(64);
const START = new Uint32Array(8);
{
  let found = 0;
  const part = (value: number): number => Math.floor((value - Math.floor(value)) * 2 ** 32);
  for (let number = 2; found < 64; number++) {
    let prime = true;
    for (let divisor = 2; divisor * divisor <= number; divisor++)
      if (number % divisor === 0) {
        prime = false;
        break;
      }
    if (!prime) continue;
    if (found < 8) START[found] = part(Math.sqrt(number));
    K[found++] = part(Math.cbrt(number));
  }
}
const words = new Uint32Array(64);
/** First 32 bits of SHA-256 of a text of plain characters. */
export function digest(text: string): number {
  const length = text.length;
  const blocks = ((length + 8) >> 6) + 1;
  const data = new Uint32Array(blocks * 16);
  for (let index = 0; index < length; index++) data[index >> 2] |= text.charCodeAt(index) << (24 - (index % 4) * 8);
  data[length >> 2] |= 0x80 << (24 - (length % 4) * 8);
  data[blocks * 16 - 1] = length * 8;
  const state = START.slice();
  for (let block = 0; block < blocks; block++) {
    for (let index = 0; index < 64; index++) {
      if (index < 16) {
        words[index] = data[block * 16 + index];
        continue;
      }
      const [x, y] = [words[index - 15], words[index - 2]];
      words[index] =
        (((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)) +
        (((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)) +
        words[index - 16] +
        words[index - 7];
    }
    let [a, b, c, d, e, f, g, h] = state;
    for (let index = 0; index < 64; index++) {
      const one =
        (h +
          (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))) +
          ((e & f) ^ (~e & g)) +
          K[index] +
          words[index]) |
        0;
      const two = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + one) | 0;
      d = c;
      c = b;
      b = a;
      a = (one + two) | 0;
    }
    for (const [index, value] of [a, b, c, d, e, f, g, h].entries()) state[index] += value;
  }
  return state[0];
}
export function solve(check: string, bits: number, salt: string): string {
  for (let number = 0; ; number++) if (Math.clz32(digest(`${check}:${salt}:${number}`)) >= bits) return `${salt}.${number}`;
}

if (typeof document !== 'undefined') {
  // Before any other listener, so the answer is there also when a script sends the form.
  document.addEventListener(
    'submit',
    (event) => {
      const work = (event.target as HTMLFormElement).querySelector?.<HTMLInputElement>('input[name=work]');
      const check = work?.form?.querySelector<HTMLInputElement>('input[name=check]')?.value;
      if (!work || !check) return;
      // Every sending needs an answer of its own, also a second try.
      const salt = [...crypto.getRandomValues(new Uint8Array(8))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
      work.value = solve(check, Number(work.dataset.bits) || 0, salt);
    },
    true,
  );
}
