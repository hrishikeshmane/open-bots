# Markdown rendering, code highlighting, scroll and long-chat performance

About 35 PRs since the pin (88d104a35f → 29f33af7d7) touch this area. There are four main themes.
(1) **Code highlighting moved from Shiki to `@pierre/highlights`** (#23178). This changes the
`@pierre/diffs` API that our `highlight.ts`/`CodeBlock.tsx` use, so it has to land together with
any T3 bump. (2) **New markdown capabilities**: LaTeX (#18735), Mermaid via `pele` (#21472), an
image on its own line drops below its label (#22787), and RTL direction for each block (#22777).
(3) **Tables were reworked**: they wrap to fit the lane (#26449). (4) **Perf and scroll work on
T3's LegendList timeline** (#26727, #23117, #24622, #26375, #17065). That work mostly fixes
problems our non-virtualized Feed doesn't have, or that our incremental deriver already handles.

Verified against: `packages/bot-ui/sync-manifest.json`, `packages/bot-ui/src/markdown/*`,
`apps/bot-web/src/features/chat/Feed.tsx`, and the upstream `git log/diff/show` output and PR
bodies cited below.

## Changes, newest first

Verdict key: COPY = we already copy the file and `sync-ui update` brings it. ADD = a new file to
copy whole. PORT = a pattern to adapt. NEEDS-BUMP = needs newer T3 packages. SKIP.

| Date | PR | What the user sees now | Why (PR) | Upstream files | Verdict for OpenBots |
|---|---|---|---|---|---|
| 10-28 | #26727 | Long threads stop freezing (100–140 ms) on each tool update. Rebuild 45→9 ms, tool update 12→0.3 ms | Each fold scanned every entry, and any change to an item rebuilt every entry | `MessagesTimeline.logic.ts`, `session-logic.ts` | **PORT (check)**: we already use an incremental `createBotFeedDeriver` (`useChat.ts:176`). Check that a tool going running→done reuses the other rows' identity, not just appends/streams. Lands in bot-kit's feed deriver |
| 10-28 | #26449 | Chat tables open at the right size. Cells wrap at word boundaries, the table fits the lane at every width, and only content wider than the lane scrolls. The "collapsed" mode is gone | Collapsed tables cut cells at 24rem and still scrolled sideways (rendered 1,130 real tables to check) | `MarkdownTable.tsx`, `MarkdownExternalLink.tsx`, `index.css` (`.chat-markdown table` / `th,td`) | **PORT, high value at 390px**. Ours is `w-max min-w-full` (`BotMarkdown.tsx:235`), which is the scroll-sideways layout T3 removed. Change to `w-full`, `overflow-wrap:normal; word-break:normal` on the table, `max-width:24rem; overflow-wrap:break-word; text-wrap:pretty` on cells |
| 10-28 | #26449 (part) | Short link labels (≤16 chars, e.g. `#9514`) no longer break after every character in narrow columns | Same PR | `MarkdownExternalLink.tsx` | PORT (S) into `BotMarkdown.tsx`'s `a` renderer. Ours sets `[overflow-wrap:anywhere]` on the root |
| 10-28 | #26375 | The "Scroll to end" button stops bobbing up and down | A LegendList ref callback re-ran every render, and the composer layout flipped | `MessagesTimeline.tsx` | SKIP: T3-specific loop. Our Feed uses a plain `useRef`. The general lesson (stable ref callbacks) arrives with the `useStableCallback` COPY below |
| 10-28 | #26639 | Double-clicking inline code selects the whole pill (`migration-gate`), not one word | Native word selection stops at `-` and `.` | `ChatMarkdown.tsx` (`selectInlineCode`, 3 lines) | **PORT (S)**: add `onDoubleClick={e => getSelection()?.selectAllChildren(e.currentTarget)}` to `code` in `BotMarkdown.tsx:141` |
| 10-27 | #26323 | Guests on a shared thread see the agent's host screenshots | Guest page had no environment to load the image from | `ChatMarkdown.tsx`, `hostImageUrl.ts`, shared `markdownPipeline.ts`, server route | SKIP (T3 guest sharing). The shared-pipeline edits ride in with the bump |
| 10-27 | #26152 | Streaming tables no longer cause ResizeObserver loops or layout thrash | The wrap button's clip detection measured cells on every token | `MarkdownTable.tsx` | SKIP: we never measured. Lesson: don't add clip detection |
| 10-27 | #25804 | Markdown file previews skip YAML frontmatter instead of showing a giant heading | `SKILL.md`-style files | `FileMarkdownPreview.tsx`, `AttachmentFilePreview.tsx`, shared `markdownFrontmatter.ts` | NEEDS-BUMP (`@t3tools/shared/markdownFrontmatter`). Only useful if a Bot chat renders `.md` attachments. Low |
| 10-26 | #25456 | (Internal) HTML previews use one message listener per frame | Four listeners per frame, re-attached as callbacks changed | `files/BrowserDocumentFrame.tsx` | COPY (adapted): our `chat/HtmlRenderDocument.tsx` is a hand port, so re-port it when syncing. Not visible to users |
| 10-26 | #25489 | Callbacks read inside layout effects are never stale | `useStableCallback` refreshed after layout effects | `hooks/useStableCallback.ts` | **COPY** (in manifest) |
| 10-25 | #25251 / #25778 | Light-mode code colors are darkened until they reach 4.5:1 contrast on every light code surface | pierre-light tokens were too faint | new `lib/readableSyntaxTheme.ts` (76 lines, only `@pierre/diffs`), `lib/diffRendering.ts`, `syntaxHighlighting.ts` | **ADD (S)** `lib/readableSyntaxTheme.ts`, and point `highlight.ts`'s light theme at `t3-light`. Our light theme benefits directly. Needs the `registerCustomTheme` API, so check it exists in diffs 1.5.2 or take it with the bump |
| 10-25 | #25246 | Escape closes nested popups first. Copying code/tables works without `navigator.clipboard` (plain-http LAN) | Effects wired copy through raw `navigator.clipboard` | `MarkdownCodeBlock.tsx`, `MarkdownTable.tsx`, `HtmlRenderFrame.tsx`, … | Already covered for copy: our `CodeBlock.tsx` uses the copied `useCopyToClipboard`, which has the `execCommand` fallback. The `HtmlRenderFrame` ref-callback change is COPY (adapted) and low |
| 10-25 | #23178 | Code blocks get colors 4–25× faster. Colors differ slightly from Shiki. prisma, ini, dotenv, cobol and ansi now render plain | Shiki dominated render time (a 450 KiB file stayed plain for 1.7–2 s) | `lib/syntaxHighlighting.ts` (`PREFERRED_HIGHLIGHTER="highlights"`), `lib/incrementalHighlighting.ts` (rewritten on `codeToTokens`/`renderTokenLines`/`createStreamTokenizer`), `HighlightedCodeLines.tsx`, `MarkdownCodeBlock.tsx` | **NEEDS-BUMP + COPY, coupled.** Needs `@pierre/diffs` 1.5.2→1.6.1 plus the new transitive `@pierre/highlights` 0.2.0 and `@pierre/theming` 1.0.2 (not in our pinned lockfile). 1.6.1 **removes `codeToHast` and `grammarState`**, which `highlight.ts:84-147`, `CodeBlock.tsx:134` and `HighlightedCodeLines.tsx:9` call. A T3 bump without re-porting these breaks code blocks. Also, our `shikiLanguage()` maps gitignore→ini, which now renders plain |
| 10-25 | #24899 | Images above the viewport load lazily. Opening a thread loads 85% less data | Provider snapshots were sent on every open, and nearby rows mounted full-size images | `ChatMarkdownMedia.tsx` (`loading="lazy"`), client-runtime, contracts | The lazy-image part is already in our `RemoteImage` (`BotMarkdown.tsx:32`). The data part is NEEDS-BUMP (client-runtime + contracts) and goes to the server area |
| 10-25 | #24835 | Table cells align to the top, and outer columns sit flush with the prose | Wrapped rows looked centered and the first column was indented | `index.css`, `MarkdownTable.tsx` | Already done (`align-top`, `first:ps-0 last:pe-0` in `BotMarkdown.tsx`) |
| 10-24 | #24622 | Switching threads and "Scroll to end" land on the true end (were stopping 760–1,104 px short) | LegendList jumped to an *estimated* end. Fix: keep correcting against the DOM until stable for 2 frames, capped at 60 frames | `useTimelineFollow.ts`, `useTimelinePositionRestore.ts` | PORT only if we see the bug. Our Feed scrolls to the real `scrollHeight` and re-pins on ResizeObserver (`Feed.tsx:628-775`). The "stable for 2 frames, cap 60" loop is the pattern to borrow if highlighted code or images land late on open |
| 10-22 | #22777 | Arabic/Hebrew replies read right-to-left. Each block takes the direction of most of its words, and inline code no longer reorders them | `dir` came from the first strong character, so mixed lines read backwards | `chat/markdownTextDirection.ts` (rehype plugin, 67 lines), `textDirection.ts`, `index.css`, `MarkdownCodeBlock.tsx` (`dir="ltr"`) | **ADD (M)** `markdownTextDirection.ts` + `textDirection.ts` (pure, no deps) into `packages/bot-ui/src/markdown/`, and add the plugin to `REHYPE_PLUGINS`. We currently set `dir="auto"` (first strong char), which is exactly the old behavior. General-audience value. Check our `CodeBlock` is `dir="ltr"` |
| 10-22 | #23117 / #23124 | Streaming a reply no longer re-renders the whole chat view on each delta | ChatView subscribed to the live projection | client-runtime `quietThreadAtom`, `quietVisibleTurnItemsAtom`; `ChatView.tsx` | **NEEDS-BUMP** (`@t3tools/client-runtime`), then PORT into `useChat.ts`/`ChatView.tsx`: the page reads the quiet atom and only the streaming row reads live text. Measure first: our `FeedRowView` is memoized |
| 10-23 | #23739 | (Perf) fewer allocations in streaming timeline scans | T3 internals | `session-logic.ts` | SKIP |
| 10-21 | #22787 | An image alone on its line sits under its `**Label**` line, not beside it | CommonMark joined the label and image into one paragraph | shared `markdownPipeline.ts` (`remarkBreakAroundImageLines`) | **NEEDS-BUMP, free**: arrives through `@open-bots/t3-adapter/shared/markdownPipeline`, no code on our side |
| 10-21 | #22690–#22694 | (Refactor) ChatMarkdown split into `MarkdownCodeBlock`, `MarkdownTable`, `MarkdownDetails`, `ChatMarkdownMedia`, `MarkdownExternalLink`, `MarkdownMermaidCodeBlock` | Maintainability | `components/chat/Markdown*.tsx` | Makes ADD/PORT per piece practical. `MarkdownTable.tsx` (71 lines: ScrollArea + "Copy as Markdown / CSV" menu) is a good PORT (needs `markdown-clipboard.ts` + MorphIcon) |
| 10-20 | #21472 + #18308 | Mermaid diagrams render with pele (zero-dep, one chunk per diagram type, theme recolor without re-render). A closed fence renders while the reply is still streaming | mermaid.js is 1.6 MB and renders serially | `MermaidDiagram.tsx` (320 lines), `MarkdownMermaidCodeBlock.tsx`, `index.css` `--pele-*` | ADD later (M). **New npm dep `pele` ^1.8.0** (not at pin). `dompurify` is at pin. Consumer value: moderate (Bots explaining plans or flows) |
| 10-20 | #22131 | Inline HTML renders show their full height instead of cropping and scrolling inside the chat | Server measured height with different fonts. The measured client height now wins, up to 20,000 px, and `vh` units are rejected | shared `htmlRender.ts` (`htmlRenderFrameHeight`), server html tools | **NEEDS-BUMP, free**: our `chat/HtmlRenderFrame.tsx:68` already calls `htmlRenderFrameHeight` from the adapter. The server half needs the newer server |
| 10-20 | #17065 | Scrolling over an inline HTML render no longer snaps back to the bottom | Scrolling inside an iframe moved the timeline with no wheel event, so follow wasn't released | `timelineScrollTarget.ts`, `ChatView.tsx` | Likely already fine: our `onScroll` decides "at bottom" from geometry (`Feed.tsx:651-661`), not wheel or touch. Worth a phone check with an HTML render |
| 10-20 | #20325 → #22482 → #20878 | Table cells went centered, then back to left/start. Wide tables fit when cells wrap | Product back-and-forth | `index.css` | Superseded by #26449. Keep `text-start` |
| 10-20 | #22200 | Code-block scrollbars use the shared `--app-scrollbar-width` | Hard-coded 7px | `index.css` | PORT (S, trivial) in `CodeBlock.tsx` |
| 10-20 | #16014 | Programmatic scrolls jump instead of glide under Reduce Motion | a11y | `pageScrollController.ts` | Already done (`Feed.tsx:69, 632`) |
| 10-20 / 10-28 | #19923, #26308 | Large image attachments decode off the main thread. Thumbnails no longer warp during repaints (`transform-gpu`) | Decode stalls, Chromium raster shifts | `MessagesTimeline.tsx`, `TimelineUserMessageRow.tsx` | PORT (S): add `decoding="async"` and `transform-gpu` to user-attachment `<img>` in `features/chat/Attachments.tsx` and to `RemoteImage` |
| 10-20 | #19439 | Long composer code blocks don't re-highlight on each keystroke | Composer | composer files | SKIP (no rich composer code blocks) |
| 10-19 | #18735 | LaTeX renders (inline `$…$`, display `$$…$$`, in tables). Copying a formula copies its TeX. Opt-in setting, off by default upstream | Formulas were plain text | `MarkdownMath.tsx` (59), `MathTypeset.tsx` (40, lazy KaTeX + LRU cache), `lib/lruCache.ts` (at pin), shared `markdownMath.ts`, sanitize schema allows `math-inline`/`math-display` | **ADD (M) + NEEDS-BUMP.** New deps `katex` ^0.16.47 and `remark-math` 6.0.0 (shared also adds `mdast-util-to-hast`). T3 ships **pnpm patches** (`micromark-extension-llm-math@3.1.0`, `mdast-util-math@3.0.0`, `micromark-extension-gfm-table@2.1.1`). The shared sanitize schema change only exists at HEAD, so math classes are stripped on the pinned shared |
| 10-19 | #15025, #20086 | Composer rests correctly on open, and expanding notices doesn't scroll | LegendList/composer reservation | `timelineScrollAnchoring.ts`, `composerFooterLayout.ts` | SKIP (T3 composer/footer model) |
| 10-25 | #21514 | (Comments only) | Comment cap | `markdown-incremental.ts`, `HighlightedCodeLines.tsx`, `observeResize.ts` | COPY (no behavior change for `incremental.ts`) |

Copied files with no upstream changes: `components/ui/table.tsx`. `scroll-area.tsx` only lost
`"use client"`.

## Top picks for OpenBots

1. **Tables fit the lane (#26449)**. Effort S. Today any table wider than 390px scrolls sideways
   on a phone. Change the `table`/`th`/`td` classes in `packages/bot-ui/src/markdown/BotMarkdown.tsx`
   (w-full, word-boundary wrap, a 24rem cap on cells, `text-wrap:pretty`), and add the
   short-link-label rule in the `a` renderer. No deps.
2. **Plan the highlighter swap with the next T3 bump (#23178)**. Effort M, and it blocks the bump.
   Re-port `packages/bot-ui/src/markdown/highlight.ts` and `HighlightedCodeLines.tsx` from HEAD's
   `syntaxHighlighting.ts` + `incrementalHighlighting.ts`, and replace the `codeToHast` fallback in
   `CodeBlock.tsx` with `highlightCodeToHast`. The result is 4–25× faster colors and less jank
   while code streams. New deps: `@pierre/diffs` 1.6.1, `@pierre/highlights` 0.2.0,
   `@pierre/theming` 1.0.2.
3. **Readable light-mode code colors (#25251)**. Effort S. ADD `lib/readableSyntaxTheme.ts` and
   use it as the light theme in `highlight.ts`. Easiest to do in the same change as pick 2.
4. **Free wins from a bump of `@t3tools/shared`**: an image on its own line drops under its label
   (#22787) and HTML renders show full height (#22131). Effort S on our side. They land through
   `t3-adapter/shared/*` and the existing `HtmlRenderFrame.tsx`.
5. **RTL block direction (#22777)**. Effort M. ADD `markdownTextDirection.ts` + `textDirection.ts`
   to `packages/bot-ui/src/markdown/`, add the plugin to `REHYPE_PLUGINS`, and drop the per-element
   `dir="auto"`. This is a general-audience product, so Arabic/Hebrew users matter.
6. **Inline-code double-click + image decode polish (#26639, #19923, #26308)**. Effort S. Changes go
   in `BotMarkdown.tsx` (`code` `onDoubleClick`, `RemoteImage` `decoding="async"`) and
   `apps/bot-web/src/features/chat/Attachments.tsx`.
7. **LaTeX (#18735)**. Effort M, and only after a bump. ADD `MarkdownMath.tsx` + `MathTypeset.tsx`
   (+ `lib/lruCache.ts`) into `packages/bot-ui/src/markdown/` and enable `remark-math` in
   `BotMarkdown`. Needs `katex` and `remark-math` plus T3's pnpm patches. For a consumer Bot app,
   consider default **on** (homework, finance) rather than T3's opt-in.
8. **Table copy menu (`MarkdownTable.tsx`, "Copy as Markdown / CSV")**. Effort S–M. PORT into
   `BotMarkdown.tsx`. Needs `markdown-clipboard.ts` serializers.

## Notes

- **Bump hazard (most important):** our deps resolve through T3's workspace catalog. Moving the
  pin past 2026-10-25 brings `@pierre/diffs` 1.6.1, and our code-block highlighting stops compiling
  (`codeToHast`/`grammarState` are gone, per the #23178 body). `highlight.ts` and `CodeBlock.tsx`
  are "adapted", so `sync-ui update` won't fix them. They need a hand port in the same commit as
  the bump.
- After the swap, highlighting renders prisma/ini/dotenv/cobol/ansi as plain text
  (pierrecomputer/pierre#1228). Our `shikiLanguage()` gitignore→ini mapping becomes moot.
- Math and Mermaid add new npm deps (`katex`, `remark-math`, `pele`). Math also relies on T3's
  pnpm patches under `patches/`. Confirm those patches apply to our install (they do if
  node_modules come from the vendor workspace install) before shipping math.
- Long chats: T3 virtualizes with `@legendapp/list`, and most of its scroll fixes (#24622, #26375,
  #15025, #17065) fix LegendList estimates. Our Feed is a plain scroller with paged history, so
  those bugs mostly don't apply. Its cost is DOM size after a lot of paging. *Our idea, not T3's:*
  if long Bot chats get heavy, try `content-visibility:auto` on settled rows before taking on
  virtualization.
- #23117 (quiet thread atom) is the main streaming-smoothness win upstream. It needs
  client-runtime from HEAD. Worker 01 or the adapter owner should know it exists.
- The design overhaul (#24865/#25778, Inter font, color changes) touched markdown CSS in
  `index.css`. That belongs to the design/theme area, not this one.
