// What a file's bytes are, never what its name or a sender claims (control/files.mjs's sniffer, a leaf
// module so the channels host can use it too without reaching anything else of control/).
import * as path from "node:path";

const SNIFF_BYTES = 64 * 1024;

/** `bytes` without a multi-byte UTF-8 character the cut at the end of a head split (at most 3 bytes). */
function withoutCutCharacter(bytes) {
  for (let back = 1; back <= Math.min(3, bytes.length); back += 1) {
    const byte = bytes[bytes.length - back];
    if ((byte & 0xc0) === 0x80) continue;
    const length = byte >= 0xf0 ? 4 : byte >= 0xe0 ? 3 : byte >= 0xc0 ? 2 : 1;
    return length > back ? bytes.subarray(0, bytes.length - back) : bytes;
  }
  return bytes;
}

/** ISO media brands of a video a browser plays as video/mp4 (not HEIC/AVIF stills, not M4A audio). */
const MP4_BRANDS = new Set(["isom", "iso2", "iso3", "iso4", "iso5", "iso6", "mp41", "mp42", "avc1", "M4V ", "M4VH", "M4VP", "dash", "mmp4", "MSNV"]);

/** mp4, mov and webm, from the head (ftyp's major brand; EBML's DocType), else null. */
function sniffVideo(head) {
  const ascii = head.subarray(0, 12).toString("latin1");
  if (ascii.slice(4, 8) === "ftyp") {
    const brand = ascii.slice(8, 12);
    if (brand === "qt  ") return "video/quicktime";
    if (MP4_BRANDS.has(brand)) return "video/mp4";
    return null;
  }
  // EBML magic, then DocType (0x42 0x82) "webm" within the header.
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) {
    const header = head.subarray(0, 64).toString("latin1");
    const at = header.indexOf("\x42\x82");
    if (at !== -1 && header.slice(at + 3, at + 3 + 4) === "webm") return "video/webm";
  }
  return null;
}

/**
 * The type the bytes are (never what a name claims): PDF, raster images, mp4/mov/webm video, text
 * by extension, else binary. `complete: false`: `bytes` is a head of the file, which may end inside
 * a character.
 */
export function sniffMime(bytes, name = "", { complete = true } = {}) {
  const head = bytes.subarray(0, 16);
  const starts = (...values) => values.every((value, index) => head[index] === value);
  if (head.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a)) return "image/png";
  if (starts(0xff, 0xd8, 0xff)) return "image/jpeg";
  const ascii = head.toString("latin1");
  if (ascii.startsWith("GIF87a") || ascii.startsWith("GIF89a")) return "image/gif";
  if (ascii.startsWith("RIFF") && ascii.slice(8, 12) === "WEBP") return "image/webp";
  if (starts(0x50, 0x4b, 0x03, 0x04)) return "application/zip";
  const video = sniffVideo(bytes);
  if (video !== null) return video;
  const sample = bytes.subarray(0, SNIFF_BYTES);
  if (sample.includes(0)) return "application/octet-stream";
  try {
    // A head may end inside a character: up to 3 bytes of one are fine.
    new TextDecoder("utf-8", { fatal: true }).decode(complete && bytes.length <= SNIFF_BYTES ? sample : withoutCutCharacter(sample));
  } catch {
    return "application/octet-stream";
  }
  const ext = path.extname(name).toLowerCase();
  if (ext === ".md" || ext === ".markdown") return "text/markdown";
  if (ext === ".csv") return "text/csv";
  if (ext === ".tsv") return "text/tab-separated-values";
  return "text/plain";
}
