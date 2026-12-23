/**
 * Gmail's `raw` field read for where a message goes: a base64url RFC 5322 message, of which only
 * the headers are decoded (RFC 2047 encoded words included), at most `MAX_RAW_MESSAGE` of it.
 * Pure; destinationInput.ts reads the recipients from it.
 */


// ---- Gmail's `raw`: a base64url RFC 5322 message; only its headers are read.

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Bytes(input: string): Uint8Array | null {
  const clean = input.replace(/\s+/g, "").replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  if (!/^[A-Za-z0-9+/]*$/.test(clean) || clean.length % 4 === 1) return null;
  const out: Array<number> = [];
  let buffer = 0;
  let bits = 0;
  for (const char of clean) {
    buffer = (buffer << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

/** UTF-8 bytes as text (invalid or cut sequences become U+FFFD). */
function utf8Text(bytes: Uint8Array): string {
  let out = "";
  let index = 0;
  while (index < bytes.length) {
    const byte = bytes[index]!;
    const need = byte < 0x80 ? 0 : byte >= 0xc0 && byte < 0xe0 ? 1 : byte >= 0xe0 && byte < 0xf0 ? 2 : byte >= 0xf0 && byte < 0xf8 ? 3 : -1;
    if (need === 0) {
      out += String.fromCharCode(byte);
      index += 1;
      continue;
    }
    let code = need < 0 || index + need >= bytes.length ? -1 : byte & (0x3f >> need);
    for (let k = 1; code >= 0 && k <= need; k += 1) {
      const next = bytes[index + k]!;
      code = (next & 0xc0) === 0x80 ? (code << 6) | (next & 0x3f) : -1;
    }
    if (code < 0 || code > 0x10ffff) {
      out += "\uFFFD";
      index += 1;
    } else {
      out += String.fromCodePoint(code);
      index += need + 1;
    }
  }
  return out;
}

/** RFC 2047 encoded words (`=?UTF-8?B?…?=`, `=?UTF-8?Q?…?=`) in a header, UTF-8 only. */
function decodeWords(value: string): string {
  return value.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (whole, mode: string, data: string) => {
    if (mode.toLowerCase() === "b") {
      const bytes = base64Bytes(data);
      return bytes ? utf8Text(bytes) : whole;
    }
    const bytes: Array<number> = [];
    for (let index = 0; index < data.length; index += 1) {
      const char = data[index]!;
      if (char === "_") bytes.push(0x20);
      else if (char === "=" && /^[0-9a-f]{2}$/i.test(data.slice(index + 1, index + 3))) {
        bytes.push(parseInt(data.slice(index + 1, index + 3), 16));
        index += 2;
      } else bytes.push(char.charCodeAt(0) & 0xff);
    }
    return utf8Text(Uint8Array.from(bytes));
  });
}

/** A raw message larger than this (base64 characters) isn't read here: the full request must be. */
export const MAX_RAW_MESSAGE = 4 * 1024 * 1024;

export interface RawMessage {
  /** Every header in order, repeats kept, unfolded, names lowercased, values decoded. */
  readonly headers: ReadonlyArray<readonly [name: string, value: string]>;
  /** Lines in the header block that aren't headers (so something there wasn't read). */
  readonly unreadLines: number;
  /** Its text, when the message is one plain text as it stands; null when it is anything else (parts, HTML, an encoding). */
  readonly text: string | null;
}

/**
 * The header block of a base64url message (Gmail's `raw`), or null when it isn't one or is too
 * large to read here. Repeated headers are all kept (two `To:` lines both send), and whitespace
 * before the colon is accepted (RFC 5322 obsolete syntax: mail servers still take `Bcc :`).
 */
export function parseRawMessage(raw: string): RawMessage | null {
  if (raw.length > MAX_RAW_MESSAGE) return null;
  const bytes = base64Bytes(raw);
  if (bytes === null) return null;
  const message = utf8Text(bytes);
  const end = message.search(/\r?\n\r?\n/);
  const head = (end === -1 ? message : message.slice(0, end)).replace(/\r?\n[ \t]+/g, " ");
  const headers: Array<readonly [string, string]> = [];
  let unreadLines = 0;
  for (const line of head.split(/\r?\n/)) {
    if (line.trim() === "") continue;
    const match = /^([\x21-\x39\x3b-\x7e]+)[ \t]*:[ \t]*(.*)$/.exec(line);
    if (match) headers.push([match[1]!.toLowerCase(), decodeWords(match[2]!.trim())]);
    else unreadLines += 1;
  }
  const all = (name: string) => headers.filter(([header]) => header === name).map(([, value]) => value.toLowerCase());
  const plain = all("content-type").every((type) => /^text\/plain\s*(?:;\s*charset="?(?:utf-8|us-ascii)"?\s*)?$/.test(type)) && all("content-transfer-encoding").every((encoding) => /^(?:7bit|8bit|binary)$/.test(encoding));
  const text = plain ? (end === -1 ? "" : message.slice(end).replace(/^\r?\n\r?\n/, "").replace(/\r\n/g, "\n")) : null;
  return headers.length > 0 ? { headers, unreadLines, text } : null;
}

/** The first value of each header of a raw message (for its Subject), or null. */
export function rawMessageHeaders(raw: string): Readonly<Record<string, string>> | null {
  const parsed = parseRawMessage(raw);
  if (parsed === null) return null;
  const first: Record<string, string> = {};
  for (const [name, value] of parsed.headers) if (!(name in first)) first[name] = value;
  return first;
}
