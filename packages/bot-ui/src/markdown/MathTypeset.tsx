// Copied from T3 Code apps/web/src/components/chat/MathTypeset.tsx @ 295a0a7332 by scripts/sync-ui.mjs.
// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.
import katex from "katex";
import "katex/dist/katex.min.css";
import type { ReactNode } from "react";

import { LRUCache } from "../lib/lruCache";
import { escapeLiteralPercents } from "../chat/MathTypeset.logic";

// Virtualized threads remount messages while scrolling; cached markup keeps
// that from typesetting the same formulas again. "" records a parse error.
const typesetCache = new LRUCache<string>(1000, 4 * 1024 * 1024);

function typeset(tex: string, display: boolean): string {
  const key = `${display ? "display" : "inline"}:${tex}`;
  const cached = typesetCache.get(key);
  if (cached !== null) return cached;
  const options = {
    displayMode: display,
    output: "htmlAndMathml" as const,
    throwOnError: true,
    // No \href, \url, \htmlClass, or other commands that emit active HTML.
    trust: false,
    strict: "ignore" as const,
    maxSize: 20,
    maxExpand: 1000,
  };
  let html = "";
  try {
    html = katex.renderToString(tex, options);
  } catch {
    const repaired = escapeLiteralPercents(tex);
    if (repaired !== tex) {
      try {
        html = katex.renderToString(repaired, options);
      } catch {
        // Unfinished or unsupported TeX stays readable as its source.
      }
    }
  }
  typesetCache.set(key, html, (key.length + html.length) * 2);
  return html;
}

/** KaTeX lives in this lazily loaded chunk, so it is only fetched once a formula renders. */
export default function MathTypeset(props: { tex: string; display: boolean; fallback: ReactNode }) {
  const html = typeset(props.tex, props.display);
  if (!html) return props.fallback;
  // KaTeX escapes the TeX it renders, and `trust: false` keeps it from emitting links or attributes.
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}