// Adapted from T3 Code apps/web/src/components/chat/MarkdownCodeBlock.tsx @ 295a0a7332 (see ../../SYNC.md).
import type { DiffsHighlighter } from "@pierre/diffs";
import { toHtml } from "hast-util-to-html";
import { CheckIcon, CopyIcon, WrapTextIcon } from "lucide-react";
import React, { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { Button } from "../components/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/tooltip";
import { namedClipboardTarget, useCopyToClipboard } from "../hooks/useCopyToClipboard";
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
  writeHighlightedHtml,
} from "./highlight";
import { reportMarkdownActionFailure } from "./markdownActionFailure";
import { SwapIcon } from "../components/SwapIcon";

const THREAD_FIND_IGNORE_PROPS = {
  "data-thread-find-ignore": "",
} as React.HTMLAttributes<HTMLDivElement>;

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

/** The `.dark` class on <html>, as T3's useRenderedAppearance resolves it. */
export function useDocumentTheme(): "light" | "dark" {
  return useSyncExternalStore(subscribeDocumentTheme, readDocumentDark, () => false)
    ? "dark"
    : "light";
}

export function MarkdownCodeBlockFrame({
  as: Wrapper = "div",
  language,
  fenceTitle,
  wrapped = true,
  title,
  actions,
  headerProps,
  children,
}: {
  as?: React.ElementType;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  wrapped?: boolean;
  title?: React.ReactNode;
  actions?: React.ReactNode;
  headerProps?: React.HTMLAttributes<HTMLDivElement>;
  children: React.ReactNode;
}) {
  return (
    <Wrapper
      dir="ltr"
      className="chat-markdown-codeblock my-[0.65rem] min-w-0 overflow-hidden rounded-lg border border-border/70 bg-secondary text-start leading-snug first:mt-0 last:mb-0 dark:border-transparent dark:bg-input/32"
      data-language={language}
      data-testid="code-block"
      data-wrap={wrapped ? "true" : "false"}
    >
      <div
        {...headerProps}
        className={cn(
          // Under a finger 8px above and beside the 28px buttons, so the frame's overflow-hidden never cuts
          // their 44px hit areas (ui/button's pointer-coarse ::after).
          "chat-markdown-codeblock-header flex items-center justify-between gap-2 pt-1.5 pr-1.5 pb-0 pl-3 text-muted-foreground select-none pointer-coarse:pt-2 pointer-coarse:pr-2 finger:pt-2.5 finger:pr-2.5",
          headerProps?.className,
        )}
      >
        {/* Wrapped, never cut: an answer's fence language is part of what the owner reads (security r3). */}
        {title ?? <span className="min-w-0 font-mono text-2xs break-all">{fenceTitle ?? language}</span>}
        {actions}
      </div>
      {children}
    </Wrapper>
  );
}

export function MarkdownCodeBlock({
  code,
  language,
  fenceTitle,
  theme,
  viewToggle,
  canWrap = true,
  diagram = false,
  children,
}: {
  code: string;
  language: string;
  fenceTitle: string | null;
  theme: "light" | "dark";
  isStreaming: boolean;
  viewToggle?: ReactNode;
  canWrap?: boolean;
  diagram?: boolean;
  children: ReactNode;
}) {
  const { copyToClipboard, isCopied: copied } = useCopyToClipboard({
    timeout: 1200,
    target: namedClipboardTarget("code"),
    onError: (cause) =>
      reportMarkdownActionFailure(
        {
          operation: "copy-code-block",
          language,
          ...(fenceTitle ? { fenceTitle } : {}),
        },
        cause,
      ),
  });
  // T3's wordWrap setting defaults to on; a phone reads a wrapped line without scrolling.
  const [wrapped, setWrapped] = useState(true);
  const wrapLabel = wrapped ? "Disable line wrap" : "Wrap lines";
  const copyLabel = copied ? "Copied" : "Copy code";

  const handleCopy = () => copyToClipboard(code.endsWith("\n") ? code.slice(0, -1) : code);

  const copyButton = (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            variant="ghost-muted"
            size="icon-xs"
            onClick={handleCopy}
            aria-label={copyLabel}
          />
        }
      >
        <SwapIcon first={<CopyIcon className="size-3" />} second={<CheckIcon className="size-3" />} shown={copied ? "second" : "first"} />
      </TooltipTrigger>
      <TooltipPopup side="top">{copyLabel}</TooltipPopup>
    </Tooltip>
  );

  if (diagram) {
    return (
      <div className="my-[0.65rem] border border-transparent first:mt-0 last:mb-0" data-language={language} data-testid="code-block">
        <div className="flex items-center justify-end gap-0.5 pt-1.5 pr-1.5 select-none pointer-coarse:gap-4 finger:gap-5">
          {viewToggle}
          {copyButton}
        </div>
        {children}
      </div>
    );
  }

  return (
    <MarkdownCodeBlockFrame
      language={language}
      fenceTitle={fenceTitle}
      theme={theme}
      wrapped={canWrap && wrapped}
      headerProps={THREAD_FIND_IGNORE_PROPS}
      actions={
        // Under a finger the 28px buttons' 44px hit areas (ui/button) must not overlap: 28 + 16 apart.
        <span className="flex items-center gap-0.5 pointer-coarse:gap-4 finger:gap-5" role="toolbar" aria-label="Code block actions">
          {canWrap ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant={wrapped ? "secondary" : "ghost-muted"}
                    size="icon-xs"
                    aria-pressed={wrapped}
                    onClick={() => setWrapped((value) => !value)}
                    aria-label={wrapLabel}
                  />
                }
              >
                <WrapTextIcon className="size-3" />
              </TooltipTrigger>
              <TooltipPopup side="top">{wrapLabel}</TooltipPopup>
            </Tooltip>
          ) : null}
          {viewToggle}
          {copyButton}
        </span>
      }
    >
      {children}
    </MarkdownCodeBlockFrame>
  );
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

// Shared geometry for the plain fallback and the highlighted <pre>, so swapping one for the other
// moves nothing (T3 suspends behind an invisible <pre> instead). Lines wrap while the frame's
// data-wrap is on, as T3's `.chat-markdown-codeblock[data-wrap="true"] pre`.
const BODY_CLASS_NAME =
  "chat-markdown-shiki overflow-x-auto font-mono text-12.5 leading-[1.6] [&_pre]:m-0 [&_pre]:w-max [&_pre]:min-w-full [&_pre]:whitespace-pre [&_pre]:bg-transparent! [&_pre]:px-3 [&_pre]:pt-1 [&_pre]:pb-3 [&_pre]:font-mono [&_pre]:outline-none [&_code]:font-mono [[data-wrap=true]_&_pre]:w-auto [[data-wrap=true]_&_pre]:whitespace-pre-wrap [[data-wrap=true]_&_pre]:[overflow-wrap:anywhere]";

/**
 * A fence's code, highlighted once the highlighter loads (plain until then). While streaming it
 * highlights line by line and skips the cache.
 */
export function HighlightedCode({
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
