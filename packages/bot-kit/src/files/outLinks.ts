/** The `out/` links a reply delivers files with (docs/hld/files.md). */
import { firstHiddenIndex } from "../bots/hidden.ts";

/** A file a reply links in `out/`. */
export interface OutFileRef {
  /** `out/<folders…>/<name>`. */
  readonly path: string;
  readonly name: string;
  /** The link's text ("Q3 report"), or the name. */
  readonly label: string;
}

/** `out/a/b.pdf` as its segments after `out` (one to four), or null for anything else. */
export function outPathSegments(target: string): ReadonlyArray<string> | null {
  let raw = target.trim();
  if (raw.startsWith("<") && raw.endsWith(">")) raw = raw.slice(1, -1);
  if (raw.startsWith("./")) raw = raw.slice(2);
  if (/[?#]/u.test(raw)) return null;
  const parts = raw.split("/");
  if (parts[0] !== "out" || parts.length < 2 || parts.length > 5) return null;
  const rest: string[] = [];
  // Each segment decoded on its own: an encoded "/" never makes a new one.
  for (const part of parts.slice(1)) {
    let decoded: string;
    try {
      decoded = decodeURIComponent(part);
    } catch {
      return null;
    }
    // Hidden characters (bidi, zero-width, U+2800) and wide spaces (padding) never in a name the
    // card shows; the launcher refuses them too.
    if (decoded === "" || decoded.startsWith(".") || /[/\\\u0000-\u001f\u007f\u2000-\u200a\u2800\u3000]/u.test(decoded) || firstHiddenIndex(decoded) !== -1) return null;
    rest.push(decoded);
  }
  return rest;
}

const FENCED = /(^|\n) {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:\n {0,3}\2[^\n]*(?=\n|$)|$)/gu;
const INLINE_CODE = /`[^`\n]*`/gu;
const LINK = /\[([^\]\n]{0,300})\]\(\s*(<[^>\n]{1,600}>|[^\s)]{1,600})(?:\s+"[^"\n]*")?\s*\)/gu;

/** The `out/` files a reply links (outside code), in order, each once, at most ten. */
export function outFileRefs(markdown: string): ReadonlyArray<OutFileRef> {
  const prose = markdown.replace(FENCED, "$1").replace(INLINE_CODE, "");
  const refs: OutFileRef[] = [];
  const seen = new Set<string>();
  for (const match of prose.matchAll(LINK)) {
    const segments = outPathSegments(match[2]!);
    if (segments === null) continue;
    const path = ["out", ...segments].join("/");
    if (seen.has(path)) continue;
    seen.add(path);
    const name = segments.at(-1)!;
    const label = match[1]!.replace(/[*_`~]/gu, "").trim();
    refs.push({ path, name, label: label === "" ? name : label });
    if (refs.length >= 10) break;
  }
  return refs;
}
