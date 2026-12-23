// Adapted from T3 Code apps/web/src/lib/syntaxHighlighting.ts and
// lib/incrementalHighlighting.ts (see ../../SYNC.md). Changes: @pierre/diffs and
// ../lib/readableSyntaxTheme (and our dark one, ./readableDarkTheme) are imported lazily so the
// highlighter stays out of the main bundle (renderTokenLines is kept from that import), `DIFF_THEME_NAMES`
// and `resolveDiffThemeName` are inlined from lib/diffRendering.ts, resolved
// highlighters are kept for a remount's first frame, and the highlighted-HTML
// cache and fence-language helpers come from components/ChatMarkdown.tsx.
import type {
  DiffsHighlighter,
  DiffsThemeNames,
  HighlighterTypes,
  renderTokenLines as RenderTokenLines,
  SupportedLanguages,
  ThemedToken,
  TokensResult,
} from "@pierre/diffs";

// READABLE_LIGHT_THEME_NAME from ../lib/readableSyntaxTheme and READABLE_DARK_THEME_NAME from
// ./readableDarkTheme (T3 draws dark code in pierre-dark; ours sits on a lighter surface), written
// out so this module does not load @pierre/diffs eagerly.
const DIFF_THEME_NAMES = {
  light: "t3-light",
  dark: "open-bots-dark",
} as const;

export type DiffThemeName = (typeof DIFF_THEME_NAMES)[keyof typeof DIFF_THEME_NAMES];

export function resolveDiffThemeName(theme: "light" | "dark"): DiffThemeName {
  return DIFF_THEME_NAMES[theme];
}

/**
 * Highlights' hand-written WASM lexers tokenize large files 10-40x faster than
 * Shiki and never backtrack like Shiki's JS regex engine. Only one highlighter
 * type can be active per thread, so every creation site must pass this value.
 */
export const PREFERRED_HIGHLIGHTER: HighlighterTypes = "highlights";

// Set by the lazy import before any highlighter resolves, so every caller that
// holds a highlighter can render its tokens.
let renderTokenLines: typeof RenderTokenLines = () => {
  throw new Error("@pierre/diffs is not loaded yet");
};

const highlighterPromiseCache = new Map<string, Promise<DiffsHighlighter>>();
// Resolved highlighters by requested language, so a remounted block renders
// colored on its first frame instead of flashing the plain fallback.
const loadedHighlighters = new Map<string, DiffsHighlighter>();

export function getSyntaxHighlighterPromise(language: string): Promise<DiffsHighlighter> {
  const cached = highlighterPromiseCache.get(language);
  if (cached) return cached;

  const promise = Promise.all([import("@pierre/diffs"), import("../lib/readableSyntaxTheme"), import("./readableDarkTheme")])
    .then(([diffs]) => {
      renderTokenLines = diffs.renderTokenLines;
      return diffs.getSharedHighlighter({
        // Both palettes, so switching appearance never needs a new highlighter.
        themes: Object.values(DIFF_THEME_NAMES),
        langs: [language as SupportedLanguages],
        preferredHighlighter: PREFERRED_HIGHLIGHTER,
      });
    })
    .catch((error: unknown) => {
      if (language === "text") {
        highlighterPromiseCache.delete(language);
        throw error;
      }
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

/** The highlighter's language id for a fence language ("text" when absent). */
export function shikiLanguage(language: string | null | undefined): string {
  const id = language?.trim().toLowerCase() || "text";
  // Shiki doesn't bundle a gitignore grammar; ini is a close match (#685)
  return id === "gitignore" ? "ini" : id;
}

function highlightedDocument(
  result: TokensResult,
  lines = renderTokenLines(result.tokens, {}),
): { type: "root"; children: ReturnType<typeof renderTokenLines> } {
  return {
    type: "root" as const,
    children: [
      {
        type: "element" as const,
        tagName: "pre",
        properties: {
          class: "diffs",
          style:
            result.rootStyle === false
              ? undefined
              : (result.rootStyle ??
                [
                  result.fg != null ? `color:${result.fg}` : "",
                  result.bg != null ? `background-color:${result.bg}` : "",
                ]
                  .filter(Boolean)
                  .join(";")),
          tabIndex: 0,
        },
        children: [
          {
            type: "element" as const,
            tagName: "code",
            properties: {},
            children: lines.flatMap((line, index) =>
              index === 0 ? [line] : [{ type: "text" as const, value: "\n" }, line],
            ),
          },
        ],
      },
    ],
  };
}

export function highlightCodeToHast(
  highlighter: DiffsHighlighter,
  code: string,
  language: string,
  theme: DiffsThemeNames,
) {
  return highlightedDocument(highlighter.codeToTokens(code, { lang: language, theme }));
}

export function createIncrementalHighlightedDocument(
  highlighter: DiffsHighlighter,
  language: string,
  theme: DiffsThemeNames,
) {
  const options = { lang: language, theme };
  let shell: TokensResult | undefined;
  let tokenizer: ReturnType<DiffsHighlighter["createStreamTokenizer"]> | undefined;
  let previous = "";
  const completedLines: ReturnType<typeof renderTokenLines> = [];

  function dispose() {
    tokenizer?.dispose();
    tokenizer = undefined;
    previous = "";
    completedLines.length = 0;
  }

  return Object.assign(
    (code: string) => {
      // ANSI and partial CRLF sequences need the full-source normalization path.
      if (language === "ansi" || code.includes("\r")) {
        dispose();
        return highlightCodeToHast(highlighter, code, language, theme);
      }
      if (!code.startsWith(previous)) dispose();
      // Created on first use so an unknown language throws inside the caller's fallback.
      shell ??= highlighter.codeToTokens("", options);
      tokenizer ??= highlighter.createStreamTokenizer(options);
      const update = tokenizer.enqueue(code.slice(previous.length));
      if (update instanceof Promise) {
        dispose();
        void update.catch(() => {});
        return highlightCodeToHast(highlighter, code, language, theme);
      }
      previous = code;
      let line: ThemedToken[] = [];
      for (const token of update.stable) {
        if (token.content === "\n") {
          completedLines.push(...renderTokenLines([line], {}));
          line = [];
        } else line.push(token);
      }
      // Completed line nodes retain their identity while the final line changes.
      return highlightedDocument(shell, [
        ...completedLines,
        ...renderTokenLines([update.unstable], {}),
      ]);
    },
    { dispose },
  );
}

// Finished blocks keep their highlighted HTML, so reopening a thread or
// scrolling a block back in does not tokenize it again. Streaming blocks skip
// it (their text changes every update). Least recently used entries go first.
const MAX_HIGHLIGHT_CACHE_ENTRIES = 500;
const MAX_HIGHLIGHT_CACHE_CHARS = 20 * 1024 * 1024;
const highlightedHtmlCache = new Map<string, string>();
let highlightedHtmlCacheChars = 0;

// The key holds the code itself: a hash would let two different blocks share
// highlighted HTML. The length prefix keeps a language with ":" unambiguous.
export function highlightCacheKey(code: string, language: string, theme: DiffThemeName): string {
  return `${language.length}:${language}:${theme}:${code}`;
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
    highlightedHtmlCacheChars -= key.length + previous.length;
  }
  highlightedHtmlCache.set(key, html);
  // An entry's size counts its key, which holds the code.
  highlightedHtmlCacheChars += key.length + html.length;
  for (const [oldestKey, oldest] of highlightedHtmlCache) {
    if (
      highlightedHtmlCache.size <= MAX_HIGHLIGHT_CACHE_ENTRIES &&
      highlightedHtmlCacheChars <= MAX_HIGHLIGHT_CACHE_CHARS
    ) {
      break;
    }
    highlightedHtmlCache.delete(oldestKey);
    highlightedHtmlCacheChars -= oldestKey.length + oldest.length;
  }
}
