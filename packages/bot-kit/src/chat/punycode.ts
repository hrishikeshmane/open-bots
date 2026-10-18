/**
 * Punycode (RFC 3492) for domain names, pure (bot-kit runs without DOM or Node URL APIs): what a
 * draft card shows beside an internationalized email domain, "bücher.example
 * (xn--bcher-kva.example)", and the other way round. Labels are lowercased and NFC-normalized
 * first (the common part of UTS #46); nothing here decides whether a domain is safe.
 */
const BASE = 36;
const T_MIN = 1;
const T_MAX = 26;
const SKEW = 38;
const DAMP = 700;
const INITIAL_BIAS = 72;
const INITIAL_N = 128;
const PREFIX = "xn--";

function adapt(delta: number, points: number, first: boolean): number {
  let scaled = first ? Math.floor(delta / DAMP) : delta >> 1;
  scaled += Math.floor(scaled / points);
  let k = 0;
  while (scaled > ((BASE - T_MIN) * T_MAX) >> 1) {
    scaled = Math.floor(scaled / (BASE - T_MIN));
    k += BASE;
  }
  return k + Math.floor(((BASE - T_MIN + 1) * scaled) / (scaled + SKEW));
}

const threshold = (k: number, bias: number) => (k <= bias ? T_MIN : k >= bias + T_MAX ? T_MAX : k - bias);
/** 0–25 → a–z, 26–35 → 0–9. */
const digitChar = (digit: number) => String.fromCharCode(digit + 22 + (digit < 26 ? 75 : 0));
const digitOf = (code: number) => (code >= 48 && code <= 57 ? code - 22 : code >= 65 && code <= 90 ? code - 65 : code >= 97 && code <= 122 ? code - 97 : BASE);

/** One label's Punycode (without the `xn--` prefix). */
export function encodeLabel(label: string): string {
  const codes = [...label].map((char) => char.codePointAt(0)!);
  let output = codes.filter((code) => code < 0x80).map((code) => String.fromCharCode(code)).join("");
  const basic = output.length;
  let handled = basic;
  if (basic > 0) output += "-";
  let n = INITIAL_N;
  let delta = 0;
  let bias = INITIAL_BIAS;
  while (handled < codes.length) {
    const next = Math.min(...codes.filter((code) => code >= n));
    delta += (next - n) * (handled + 1);
    n = next;
    for (const code of codes) {
      if (code < n) delta += 1;
      if (code !== n) continue;
      let q = delta;
      for (let k = BASE; ; k += BASE) {
        const t = threshold(k, bias);
        if (q < t) break;
        output += digitChar(t + ((q - t) % (BASE - t)));
        q = Math.floor((q - t) / (BASE - t));
      }
      output += digitChar(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled += 1;
    }
    delta += 1;
    n += 1;
  }
  return output;
}

/** One label decoded from Punycode (without the prefix), or null when it isn't valid Punycode. */
export function decodeLabel(input: string): string | null {
  const delimiter = input.lastIndexOf("-");
  const output: Array<number> = [];
  for (let index = 0; index < Math.max(delimiter, 0); index += 1) {
    const code = input.charCodeAt(index);
    if (code >= 0x80) return null;
    output.push(code);
  }
  let n = INITIAL_N;
  let i = 0;
  let bias = INITIAL_BIAS;
  for (let index = delimiter >= 0 ? delimiter + 1 : 0; index < input.length; ) {
    const before = i;
    let weight = 1;
    for (let k = BASE; ; k += BASE) {
      if (index >= input.length) return null;
      const digit = digitOf(input.charCodeAt(index++));
      if (digit >= BASE) return null;
      i += digit * weight;
      const t = threshold(k, bias);
      if (digit < t) break;
      weight *= BASE - t;
      if (weight > 0x10ffff * BASE) return null;
    }
    const length = output.length + 1;
    bias = adapt(i - before, length, before === 0);
    n += Math.floor(i / length);
    i %= length;
    if (n > 0x10ffff) return null;
    output.splice(i, 0, n);
    i += 1;
  }
  return String.fromCodePoint(...output);
}

/** A domain in ASCII: each non-ASCII label as `xn--…` ("bücher.example" → "xn--bcher-kva.example"). */
export function domainToAscii(domain: string): string {
  return domain
    .split(".")
    .map((label) => {
      const normal = label.normalize("NFC").toLowerCase();
      return /[^\x00-\x7f]/.test(normal) ? `${PREFIX}${encodeLabel(normal)}` : normal;
    })
    .join(".");
}

/** A domain as people read it: each `xn--` label decoded (an invalid one stays as written). */
export function domainToUnicode(domain: string): string {
  return domain
    .split(".")
    .map((label) => {
      const lower = label.toLowerCase();
      return lower.startsWith(PREFIX) ? (decodeLabel(lower.slice(PREFIX.length)) ?? lower) : lower;
    })
    .join(".");
}

/**
 * The other spelling of an email address's domain, for showing beside it, or null when there is
 * none (plain ASCII): "lilet@bücher.example" → "xn--bcher-kva.example", and back.
 */
export function idnBeside(address: string): string | null {
  const at = address.lastIndexOf("@");
  if (at < 0) return null;
  const domain = address.slice(at + 1);
  if (/[^\x00-\x7f]/.test(domain)) return domainToAscii(domain);
  if (/(^|\.)xn--/i.test(domain)) {
    const unicode = domainToUnicode(domain);
    return unicode !== domain.toLowerCase() ? unicode : null;
  }
  return null;
}
