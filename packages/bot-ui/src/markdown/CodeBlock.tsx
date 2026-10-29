import type { DiffsHighlighter } from "@pierre/diffs";
import { toHtml } from "hast-util-to-html";
import { CheckIcon, CopyIcon } from "lucide-react";
import { memo, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { Button } from "../components/button";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { cn } from "../lib/utils";
import { HighlightedCodeLines } from "./HighlightedCodeLines";
import {
  createIncrementalHighlightedDocument,
  type DiffThemeName,
  getLoadedSyntaxHighlighter,
  getSyntaxHighlighterPromise,
  highlightCacheKey,
  highlightCodeToHast,
  readHighlightedHtml,
  resolveDiffThemeName,
  shikiLanguage,
  writeHighlightedHtml,
} from "./highlight";

export interface CodeBlockProps {
  readonly code: string;
  /** The fence language as written (```ts → "ts"); shown in the header and used to highlight. */
  readonly language?: string | null | undefined;
  /** True while the text is still arriving: highlights incrementally and skips the cache. */
  readonly streaming?: boolean | undefined;
  /** Highlight theme; defaults to the `.dark` class on <html>. */
  readonly theme?: "light" | "dark" | undefined;
  readonly className?: string | undefined;
}

// One MutationObserver on <html> for every mounted block.
const themeListeners = new Set<() => void>();
let themeObserver: MutationObserver | null = null;

function subscribeDocumentTheme(listener: () => void) {
  themeListeners.add(listener);
  if (themeObserver === null && typeof MutationObserver !== "undefined") {
    themeObserver = new MutationObserver(() => {
      for (const notify of themeListeners) notify();
    });
    themeObserver.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  }
  return () => {
    themeListeners.delete(listener);
    if (themeListeners.size === 0) {
      themeObserver?.disconnect();
      themeObserver = null;
    }
  };
}

const readDocumentDark = () =>
  typeof document !== "undefined" && document.documentElement.classList.contains("dark");

function useDocumentTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribeDocumentTheme, readDocumentDark, () => false)
    ? "dark"
    : "light";
}

/**
 * The shared highlighter once it can color `language`; null until then, if
 * the highlighter fails, or when `language` is null (nothing to load).
 */
function useHighlighter(language: string | null): DiffsHighlighter | null {
  const [loaded, setLoaded] = useState<{ language: string; highlighter: DiffsHighlighter } | null>(
    null,
  );
  const highlighter =
    language === null
      ? null
      : ((loaded?.language === language ? loaded.highlighter : null) ??
        getLoadedSyntaxHighlighter(language));
  useEffect(() => {
    if (language === null || highlighter !== null) return;
    let cancelled = false;
    getSyntaxHighlighterPromise(language).then(
      (next) => {
        if (!cancelled) setLoaded({ language, highlighter: next });
      },
      // The highlighter could not start at all: the plain block stays.
      () => {},
    );
    return () => {
      cancelled = true;
    };
  }, [highlighter, language]);
  return highlighter;
}

// Shared geometry for the plain fallback and the highlighted <pre>, so swapping one for
// the other moves nothing. The highlighter paints its theme background inline; the block
// surface shows through instead.
const BODY_CLASS_NAME =
  "overflow-x-auto font-mono text-[12.5px] leading-[1.6] [&_pre]:m-0 [&_pre]:w-max [&_pre]:min-w-full [&_pre]:whitespace-pre [&_pre]:bg-transparent! [&_pre]:px-3 [&_pre]:pt-0.5 [&_pre]:pb-3 [&_pre]:font-mono [&_pre]:outline-none [&_code]:font-mono";

function HighlightedCode({
  code,
  language,
  themeName,
  streaming,
}: {
  code: string;
  language: string;
  themeName: DiffThemeName;
  streaming: boolean;
}) {
  // Once lines are mounted individually, keep that renderer when streaming
  // finishes so switching to cached HTML cannot clear an existing selection.
  const [hasStreamed, setHasStreamed] = useState(streaming);
  if (streaming && !hasStreamed) setHasStreamed(true);
  const preserveLines = streaming || hasStreamed;
  const cacheKey = preserveLines ? null : highlightCacheKey(code, language, themeName);
  const cachedHtml = cacheKey === null ? undefined : readHighlightedHtml(cacheKey);
  const highlighter = useHighlighter(cachedHtml === undefined ? language : null);

  const incremental = useMemo(
    () =>
      highlighter && preserveLines
        ? createIncrementalHighlightedDocument(highlighter, language, themeName)
        : null,
    [highlighter, preserveLines, language, themeName],
  );
  // Frees the stream tokenizer when it is replaced or the block unmounts.
  useEffect(() => () => incremental?.dispose(), [incremental]);
  const highlighted = useMemo(() => {
    if (highlighter === null || cachedHtml !== undefined) return null;
    try {
      if (incremental) return incremental(code);
      return highlighter.codeToHtml(code, { lang: language, theme: themeName });
    } catch {
      // An unknown or broken grammar renders as plain text.
      return preserveLines
        ? highlightCodeToHast(highlighter, code, "text", themeName)
        : highlighter.codeToHtml(code, { lang: "text", theme: themeName });
    }
  }, [cachedHtml, code, highlighter, incremental, language, preserveLines, themeName]);

  useEffect(() => {
    if (streaming || highlighted === null) return;
    const html = typeof highlighted === "string" ? highlighted : toHtml(highlighted);
    writeHighlightedHtml(highlightCacheKey(code, language, themeName), html);
  }, [code, highlighted, language, streaming, themeName]);

  const html = cachedHtml ?? (typeof highlighted === "string" ? highlighted : null);
  if (html !== null) {
    return <div className={BODY_CLASS_NAME} dangerouslySetInnerHTML={{ __html: html }} />;
  }
  if (highlighted !== null && typeof highlighted !== "string") {
    return (
      <div className={BODY_CLASS_NAME}>
        <HighlightedCodeLines root={highlighted} />
      </div>
    );
  }
  return (
    <div className={BODY_CLASS_NAME}>
      <pre className="text-foreground">
        <code>{code}</code>
      </pre>
    </div>
  );
}

/**
 * A fenced code block: a language label and a copy button over the code,
 * highlighted (the highlighter loads on first use) and plain until it is ready.
 * Long lines scroll sideways instead of wrapping.
 */
export const CodeBlock = memo(function CodeBlock({
  code,
  language,
  streaming = false,
  theme,
  className,
}: CodeBlockProps) {
  const documentTheme = useDocumentTheme();
  const themeName = resolveDiffThemeName(theme ?? documentTheme);
  const { copyToClipboard, isCopied } = useCopyToClipboard({ timeout: 1500, target: "code" });
  const label = language?.trim() || "text";
  return (
    <div
      className={cn(
        "my-3 min-w-0 overflow-hidden rounded-[10px] border border-border-soft bg-control first:mt-0 last:mb-0",
        className,
      )}
      data-testid="code-block"
      data-language={label}
    >
      <div className="flex min-h-8 items-center justify-between gap-2 py-1 ps-3 pe-1">
        {/* Wrapped, never cut: an answer's fence language is part of what the owner reads (security r3). */}
        <span className="min-w-0 font-mono text-[11.5px] break-all text-faint">{label}</span>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          aria-label="Copy code"
          onClick={() => copyToClipboard(code)}
        >
          {isCopied ? (
            <CheckIcon className="size-3.5 text-success" />
          ) : (
            <CopyIcon className="size-3.5" />
          )}
        </Button>
      </div>
      <HighlightedCode
        code={code}
        language={shikiLanguage(language)}
        themeName={themeName}
        streaming={streaming}
      />
    </div>
  );
});
