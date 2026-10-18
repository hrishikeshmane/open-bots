/**
 * Files in and out of a Bot folder (docs/hld/files.md): the line a message names an upload with,
 * the `out/` links a reply delivers files with, what can be previewed and how, and a small CSV
 * reader for the preview table. The launcher's routes are apps/openbots/src/control/files.mjs.
 */
import { firstHiddenIndex } from "../bots/hidden.ts";

/** The largest upload the launcher takes (one file). */
export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
/** Files a message carries at most. */
export const MAX_FILES_PER_MESSAGE = 10;
/** Files one lookup (`listFiles(…, { paths })`) names at most (the launcher's MAX_LOOKUPS). */
export const MAX_FILE_LOOKUPS = 50;

export type FileArea = "inbox" | "out";

/** A file as the launcher lists it (`GET /v1/bots/:bot/files/inbox|out`). */
export interface FileEntry {
  readonly name: string;
  /** `inbox/<name>` or `out/<folders…>/<name>`, relative to the Bot folder. */
  readonly path: string;
  readonly size: number;
  readonly modifiedAt: string;
  /** Sniffed from the bytes by the launcher, never from the name. */
  readonly mime: string;
}

/** How a file can be shown: an image (raster only), a PDF, text, Markdown or a CSV table; null: download only. */
export type PreviewKind = "image" | "pdf" | "markdown" | "csv" | "text";

const RASTER = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);

export function previewKind(mime: string): PreviewKind | null {
  if (RASTER.has(mime)) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime === "text/markdown") return "markdown";
  if (mime === "text/csv" || mime === "text/tab-separated-values") return "csv";
  if (mime === "text/plain") return "text";
  return null;
}

/** Text previews read at most this much (the rest: download). */
export const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;

const extension = (name: string) => {
  const dot = name.lastIndexOf(".");
  return dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : "";
};

/** "PDF", "PNG image", "Markdown", "CSV", "Text", "ZIP", "DOCX", or "File". */
export function fileKindLabel(mime: string, name: string): string {
  switch (mime) {
    case "application/pdf":
      return "PDF";
    case "image/png":
      return "PNG image";
    case "image/jpeg":
      return "JPEG image";
    case "image/gif":
      return "GIF image";
    case "image/webp":
      return "WebP image";
    case "text/markdown":
      return "Markdown";
    case "text/csv":
      return "CSV";
    case "text/tab-separated-values":
      return "TSV";
    case "text/plain":
      return extension(name) && !["TXT", "TEXT", "LOG"].includes(extension(name)) ? extension(name) : "Text";
    default:
      return extension(name) || "File";
  }
}

/** "812 B", "240 KB", "3.4 MB". */
export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(/\.0$/, "")} MB`;
}

/** What a message's file line names. */
export interface InboxFileRef {
  /** `inbox/<name>`. */
  readonly path: string;
  readonly name: string;
  /** "PDF", "CSV"… as written. */
  readonly kind: string;
  /** "240 KB" as written. */
  readonly size: string;
}

const MARK = "[file]";
const SEP = " · ";
// A name the launcher made never holds "·", a slash or a line break, nor starts with a dot.
const TRAILER = /^\[file\] inbox\/([^/\\\n·.][^/\\\n·]{0,254}) · ([^·\n]{1,40}) · ([^·\n]{1,20})$/u;

/** `[file] inbox/report.pdf · PDF · 240 KB`: what the Bot reads, and the chat turns into a card. */
export function fileTrailer(entry: Pick<FileEntry, "name" | "mime" | "size">): string {
  return `${MARK} inbox/${entry.name}${SEP}${fileKindLabel(entry.mime, entry.name)}${SEP}${formatFileSize(entry.size)}`;
}

/** The message as sent: the text, a blank line, then one line per file. */
export function withFileTrailers(text: string, entries: ReadonlyArray<Pick<FileEntry, "name" | "mime" | "size">>): string {
  if (entries.length === 0) return text;
  const lines = entries.map(fileTrailer).join("\n");
  return text.trim() === "" ? lines : `${text.replace(/\s+$/u, "")}\n\n${lines}`;
}

/** The file lines at the end of a message, and the text before them. */
export function splitFileTrailers(text: string): { readonly text: string; readonly files: ReadonlyArray<InboxFileRef> } {
  const lines = text.split("\n");
  const files: InboxFileRef[] = [];
  let end = lines.length;
  while (end > 0 && lines[end - 1]!.trim() === "") end -= 1;
  let start = end;
  while (start > 0) {
    const match = TRAILER.exec(lines[start - 1]!.replace(/\r$/u, ""));
    if (match === null) break;
    files.unshift({ path: `inbox/${match[1]!}`, name: match[1]!, kind: match[2]!, size: match[3]! });
    start -= 1;
  }
  if (files.length === 0) return { text, files };
  return { text: lines.slice(0, start).join("\n").replace(/\s+$/u, ""), files };
}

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

/** A file path relative to the Bot folder as an area and its segments, or null. */
export function fileLocation(path: string): { readonly area: FileArea; readonly segments: ReadonlyArray<string> } | null {
  if (path.startsWith("inbox/")) {
    const name = path.slice("inbox/".length);
    return name !== "" && !name.includes("/") && !name.startsWith(".") ? { area: "inbox", segments: [name] } : null;
  }
  const segments = outPathSegments(path);
  return segments === null ? null : { area: "out", segments };
}

/** A CSV (or TSV) as rows of cells, RFC 4180 quoting; at most `maxRows` × `maxColumns`. */
export function parseCsv(
  text: string,
  options: { readonly delimiter?: string; readonly maxRows?: number; readonly maxColumns?: number } = {},
): { readonly rows: ReadonlyArray<ReadonlyArray<string>>; readonly truncated: boolean } {
  const delimiter = options.delimiter ?? ",";
  const maxRows = options.maxRows ?? 200;
  const maxColumns = options.maxColumns ?? 40;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  let truncated = false;
  const source = text.startsWith("\ufeff") ? text.slice(1) : text;
  const endRow = () => {
    row.push(cell);
    cell = "";
    if (row.length > maxColumns) {
      truncated = true;
      row = row.slice(0, maxColumns);
    }
    rows.push(row);
    row = [];
  };
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index]!;
    if (quoted) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        cell += char;
      }
      continue;
    }
    if (char === '"' && cell === "") quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      endRow();
      if (rows.length >= maxRows) {
        truncated = index + 1 < source.length;
        return { rows, truncated };
      }
    } else cell += char;
  }
  if (cell !== "" || row.length > 0) endRow();
  return { rows, truncated };
}
