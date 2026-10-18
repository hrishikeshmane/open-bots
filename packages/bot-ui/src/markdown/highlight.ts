// Adapted from T3 Code apps/web/src/lib/syntaxHighlighting.ts and
// lib/incrementalHighlighting.ts (see ../../SYNC.md). Changes: @pierre/diffs is
// imported lazily so Shiki stays out of the main bundle, `resolveDiffThemeName`
// is inlined from lib/diffRendering.ts, and the highlighted-HTML cache and
// fence-language helpers come from components/ChatMarkdown.tsx.
import type {
  DiffsHighlighter,
  HighlighterTypes,
  SupportedLanguages,
} from "@pierre/diffs";

const DIFF_THEME_NAMES = {
  light: "pierre-light",
  dark: "pierre-dark",
} as const;

export type DiffThemeName = (typeof DIFF_THEME_NAMES)[keyof typeof DIFF_THEME_NAMES];

export function resolveDiffThemeName(theme: "light" | "dark"): DiffThemeName {
  return theme === "dark" ? DIFF_THEME_NAMES.dark : DIFF_THEME_NAMES.light;
}

/**
 * Always highlight with the Oniguruma WASM engine — the JS regex engine can
 * backtrack catastrophically and hang the tokenizing thread. The shared
 * highlighter is a first-caller-wins singleton, so every creation site must
 * pass this value.
 */
export const PREFERRED_HIGHLIGHTER: HighlighterTypes = "shiki-wasm";

const highlighterPromiseCache = new Map<string, Promise<DiffsHighlighter>>();
// Resolved highlighters by requested language, so a remounted block renders
// colored on its first frame instead of flashing the plain fallback.
const loadedHighlighters = new Map<string, DiffsHighlighter>();

export function getSyntaxHighlighterPromise(language: string): Promise<DiffsHighlighter> {
  const cached = highlighterPromiseCache.get(language);
  if (cached) return cached;

  const promise = import("@pierre/diffs")
    .then(({ getSharedHighlighter }) =>
      getSharedHighlighter({
        themes: [resolveDiffThemeName("dark"), resolveDiffThemeName("light")],
        langs: [language as SupportedLanguages],
        preferredHighlighter: PREFERRED_HIGHLIGHTER,
      }),
    )
    .catch((error: unknown) => {
      if (language === "text") {
        highlighterPromiseCache.delete(language);
        // "text" itself failed — Shiki cannot initialize at all, surface the error
        throw error;
      }
      // Language not supported by Shiki — fall back to "text"
      return getSyntaxHighlighterPromise("text");
    })
    .then((highlighter) => {
      loadedHighlighters.set(language, highlighter);
      return highlighter;
    });
  highlighterPromiseCache.set(language, promise);
  return promise;
}

/** The highlighter for `language` if it already finished loading, else null. */
export function getLoadedSyntaxHighlighter(language: string): DiffsHighlighter | null {
  return loadedHighlighters.get(language) ?? null;
}

const CODE_FENCE_LANGUAGE_REGEX = /(?:^|\s)language-([^\s]+)/;

/** A fenced block's language as written (its `language-*` class), or null. */
export function extractFenceLanguage(className: string | undefined): string | null {
  return className?.match(CODE_FENCE_LANGUAGE_REGEX)?.[1] ?? null;
}

/** The Shiki language id for a fence language ("text" when absent). */
export function shikiLanguage(language: string | null | undefined): string {
  const id = language?.trim().toLowerCase() || "text";
  // Shiki doesn't bundle a gitignore grammar; ini is a close match (#685)
  return id === "gitignore" ? "ini" : id;
}

type HighlightedRoot = ReturnType<DiffsHighlighter["codeToHast"]>;

function codeChildren(root: HighlightedRoot) {
  const pre = root.children.find((node) => node.type === "element" && node.tagName === "pre");
  if (pre?.type !== "element") throw new Error("Missing highlighted pre element");
  const code = pre.children.find((node) => node.type === "element" && node.tagName === "code");
  if (code?.type !== "element") throw new Error("Missing highlighted code element");
  return code.children;
}

/** Resume tokenization after the last completed line. Keep its grammar state so
 * multiline strings, comments, and embedded languages continue to highlight as
 * they do in a full pass. The current line is always highlighted again.
 */
export function createIncrementalHighlightedDocument(
  highlighter: DiffsHighlighter,
  language: string,
  theme: DiffThemeName,
): (code: string) => HighlightedRoot {
  const options = { lang: language, theme };
  const newline = { type: "text" as const, value: "\n" };
  let cached:
    | {
        prefix: string;
        state: ReturnType<DiffsHighlighter["getLastGrammarState"]>;
        children: ReturnType<typeof codeChildren>;
      }
    | undefined;

  return (code: string) => {
    // Plain text and ANSI do not have a TextMate grammar state. A CR at the end
    // of a chunk can still become a CRLF, so keep that input on the full path.
    if (
      !language ||
      ["text", "plaintext", "plain", "txt", "ansi"].includes(language) ||
      code.includes("\r")
    ) {
      return highlighter.codeToHast(code, options);
    }
    if (cached && !code.startsWith(cached.prefix)) cached = undefined;
    const end = code.lastIndexOf("\n") + 1;
    if (end > (cached?.prefix.length ?? 0)) {
      // Omit the final newline: Shiki would tokenize an extra empty line and
      // advance the grammar state twice before we process the following line.
      const root = highlighter.codeToHast(code.slice(cached?.prefix.length ?? 0, end - 1), {
        ...options,
        ...(cached ? { grammarState: cached.state } : {}),
      });
      const state = highlighter.getLastGrammarState(root);
      if (!state) {
        cached = undefined;
        return highlighter.codeToHast(code, options);
      }
      cached = {
        prefix: code.slice(0, end),
        state,
        children: [...(cached ? [...cached.children, newline] : []), ...codeChildren(root)],
      };
    }
    const prefix = cached;
    if (!prefix) return highlighter.codeToHast(code, options);
    return highlighter.codeToHast(code.slice(prefix.prefix.length), {
      ...options,
      grammarState: prefix.state,
      transformers: [
        {
          code: (node) => ({ ...node, children: [...prefix.children, newline, ...node.children] }),
        },
      ],
    });
  };
}

// Finished blocks keep their highlighted HTML, so reopening a thread or
// scrolling a block back in does not tokenize it again. Streaming blocks skip
// it (their text changes every update). Least recently used entries go first.
const MAX_HIGHLIGHT_CACHE_ENTRIES = 500;
const MAX_HIGHLIGHT_CACHE_CHARS = 20 * 1024 * 1024;
const highlightedHtmlCache = new Map<string, string>();
let highlightedHtmlCacheChars = 0;

function fnv1a32(value: string): number {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index++) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return hash >>> 0;
}

export function highlightCacheKey(code: string, language: string, theme: DiffThemeName): string {
  return `${fnv1a32(code).toString(36)}:${code.length}:${language}:${theme}`;
}

export function readHighlightedHtml(key: string): string | undefined {
  const html = highlightedHtmlCache.get(key);
  if (html === undefined) return undefined;
  highlightedHtmlCache.delete(key);
  highlightedHtmlCache.set(key, html);
  return html;
}

export function writeHighlightedHtml(key: string, html: string): void {
  const previous = highlightedHtmlCache.get(key);
  if (previous !== undefined) {
    highlightedHtmlCache.delete(key);
    highlightedHtmlCacheChars -= previous.length;
  }
  highlightedHtmlCache.set(key, html);
  highlightedHtmlCacheChars += html.length;
  for (const [oldestKey, oldest] of highlightedHtmlCache) {
    if (
      highlightedHtmlCache.size <= MAX_HIGHLIGHT_CACHE_ENTRIES &&
      highlightedHtmlCacheChars <= MAX_HIGHLIGHT_CACHE_CHARS
    ) {
      break;
    }
    highlightedHtmlCache.delete(oldestKey);
    highlightedHtmlCacheChars -= oldest.length;
  }
}
