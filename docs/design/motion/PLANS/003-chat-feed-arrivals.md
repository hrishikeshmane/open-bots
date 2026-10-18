# 003 — Chat feed: live rows arrive, resolved cards land, the fold reveals, the jump pill behaves

- **Status**: DONE, steps 1–6; step 7 (optional code-highlight fade) not done. Deviations: (a) the tail rule ignores "live slots" (the pending row and waiting cards) when finding the last row you already had, because bot-kit puts the pending row last: with the steps' rule nothing that lands above it (a chip, an outcome, a non-streaming reply) and no outcome that replaces one of two cards would animate; (b) the step list drops in by WAAPI from the same effect (on its `step-list` element, not the row, so a turn header it carries stays put), not by `enter-drop` in `StepList`, because `@starting-style` also played on first render (an interrupted last run auto-opens right after load) and on history paging (a page re-keys an open run's list); (c) a commit that prepends history skips all motion, and the baseline resets whenever the chat isn't live, so a reconnect never replays rows; (d) transforms are written as `transform` strings (`translateY() scale()`), the pop animates scale only (the row's fade carries opacity), and distances come from `--motion-rise`/`--motion-rise-lg`/`--motion-pop-from`. Pure rules in `rowMotion.ts` are unit-tested; `Feed.render.test.tsx` also proves an arrival re-renders only the new row and nothing animates on first render or a streamed frame. Measured (390×844, 4× CPU, `/slow` and `/script slow`): `rowMotion.ts` self time ≈ 1 ms per 15 s, no long frame attributed to it, 0 composite failures, 0 dropped frames.
- **Commit**: `d928f3d`
- **Severity**: MEDIUM
- **Category**: Missed opportunities (preventing a jarring change, state indication); Performance (bob pause); Interruptibility
- **Estimated scope**: 4 files: new `apps/bot-web/src/features/chat/rowMotion.ts` (~75 lines), `apps/bot-web/src/features/chat/Feed.tsx` (~45 lines), `apps/bot-web/src/features/chat/Feed.render.test.tsx` (fixture, 1 line), `packages/bot-ui/src/chat/FeedRows.tsx` (~10 lines)
- **Depends on**: 001 (tokens and utilities)

## Problem

Every row that arrives while you watch teleports, and the moment that matters most (a card resolving) is the worst:

```tsx
// apps/bot-web/src/features/chat/Feed.tsx:273-282 — current
{rows.map((row, index) => (
  <div
    className={cn("flex flex-col", rowSpacing(row, index === 0 ? null : rows[index - 1]!))}
    data-row={row.kind}
    data-row-key={row.key}
    key={row.key}
  >
    <FeedRowView … row={row} />
  </div>
))}
```

- When you click **Send / Discard / Save** (drafts, secrets, MCP approval forms), bot-kit replaces the card row (`key: request:<id>`, `packages/bot-kit/src/chat/feed.ts:427, 448`) with an outcome row (`key: outcome:<id>`, `feed.ts:598-656`); a resolved plain approval becomes a step in the log instead: a ~180 px card becomes a 20 px line in one frame, and "it worked" never registers.
- The step log under "Worked for Xs ›" (`packages/bot-ui/src/chat/FeedRows.tsx:221-295`) pops in.
- The pending avatar's endless bob (`FeedRows.tsx:356`) never pauses off screen.
- The jump pill (`Feed.tsx:285-299`) blinks in on every small scroll-up and smooth-scrolls the whole way down even from 40 screens away; it is centred with `start-1/2 -translate-x-1/2`, which is wrong in RTL.

## Target

| Row | Motion (reduced motion: opacity only, no travel or scale) |
| --- | --- |
| user bubble (yours) | opacity 0 → 1, `translate 0 8px → 0`, 200 ms `--ease-out`, origin bottom-end (it comes from the composer) |
| card (draft, approval, question, secret, error, plan) | opacity 0 → 1, `translate 0 8px → 0`, `scale 0.98 → 1`, 200 ms `--ease-out`, origin top-start |
| chip, outcome, caption, artifact, a non-streaming assistant message | opacity 0 → 1, `translate 0 4px → 0`, 200 ms `--ease-out` |
| pending row | opacity only, 200 ms (it sits where the reply will land) |
| worked fold | nothing: bot-kit inserts it above the reply when a run settles (mid-list, not at the tail), so the tail rule never animates it; that is fine |
| streaming assistant message | nothing here: `BotMarkdown` already fades its blocks (T3) |
| outcome icon for sent / allowed / secret-saved | additionally `scale 0.8 → 1` over 440 ms with `--ease-spring`; denied / discarded / ended get no pop |
| step list (fold opened) | `enter-drop`: opacity + 4 px from above, 150 ms; closing is instant; no height animation |
| jump pill | appears after 150 ms away from the bottom, `enter-rise-lg` (200 ms); hides instantly; ≤ 1.5 viewports away → smooth scroll, farther → instant jump |

Rules that make this safe for a power user:
- Only rows that arrive **after** the chat is live and **after** the last row you already had. Never on first render, cache restore, a sync burst (> 4 new rows in one commit) or history paging (prepends).
- Only while you are at the bottom (otherwise the pill already says "New messages").
- WAAPI (`element.animate`), transform and opacity only: nothing re-lays-out, and the auto-scroll anchoring (`Feed.tsx:196-216`) keeps working because transforms don't change `scrollHeight`.

## Repo conventions to follow

- Motion values come from plan 001's tokens. Read them in JS from computed style, with the same literal as a fallback, e.g. `--ease-out` → `cubic-bezier(0.23, 1, 0.32, 1)`, `--duration-enter` → `200`, `--ease-spring` → the `linear(…)` string in `theme.css`, `--duration-spring` → `440`.
- T3's own enter animation is WAAPI in the same way (`vendor/t3code/apps/web/src/components/Sidebar.motion.ts:212-218`); copy its shape: `node.animate([{ opacity: 0, transform: … }, { opacity: 1, transform: … }], timing)`.
- bot-web uses the React Compiler: don't read or write refs during render. Do all of this in `useLayoutEffect`.
- The visibility helper for looping animations already exists: `observeVisibleAnimation` in `packages/bot-ui/src/lib/visibleAnimation.ts` (used as a ref by `components/spinner.tsx:34`).

## Steps

1. **Create `apps/bot-web/src/features/chat/rowMotion.ts`:**

   ```ts
   /**
    * Entrances for chat rows that arrive while you watch (docs/design/motion/PLANS/003).
    * WAAPI rather than CSS: whether a row is live is only known after React commits.
    */
   import type { BotFeedRow } from "@open-bots/bot-kit/chat";

   /** More new rows than this in one commit is a sync burst, not a live arrival. */
   export const MAX_ENTERING_ROWS = 4;

   const CARDS: ReadonlySet<BotFeedRow["kind"]> = new Set(["draft", "approval", "question", "secret", "error", "plan"]);
   const FADE_ONLY: ReadonlySet<BotFeedRow["kind"]> = new Set(["pending", "worked"]);
   /** Rows that animate themselves: the step list has `enter-drop` (step 4). */
   const SELF_ANIMATED: ReadonlySet<BotFeedRow["kind"]> = new Set(["steps"]);
   const POSITIVE = new Set(["sent", "allowed", "secret-saved"]);

   function token(name: string, fallback: string): string {
     return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
   }
   function milliseconds(name: string, fallback: number): number {
     const value = Number.parseFloat(token(name, ""));
     return Number.isFinite(value) ? value : fallback;
   }

   export function animateRowEntrance(node: HTMLElement, row: BotFeedRow, reduced: boolean): void {
     if (typeof node.animate !== "function") return; // jsdom (tests) has no WAAPI
     if (SELF_ANIMATED.has(row.kind)) return;
     if (row.kind === "assistant" && row.streaming) return; // BotMarkdown fades its blocks
     const timing = { duration: milliseconds("--duration-enter", 200), easing: token("--ease-out", "cubic-bezier(0.23, 1, 0.32, 1)") };
     if (reduced || FADE_ONLY.has(row.kind)) {
       node.animate([{ opacity: 0 }, { opacity: 1 }], timing);
       return;
     }
     const card = CARDS.has(row.kind);
     const rise = row.kind === "user" || card ? 8 : 4;
     const rtl = getComputedStyle(node).direction === "rtl";
     node.style.transformOrigin = row.kind === "user" ? (rtl ? "bottom left" : "bottom right") : rtl ? "top right" : "top left";
     node.animate(
       [
         { opacity: 0, translate: `0 ${rise}px`, scale: card ? "0.98" : "1" },
         { opacity: 1, translate: "0 0", scale: "1" },
       ],
       timing,
     );
     if (row.kind === "outcome" && POSITIVE.has(row.icon)) {
       const icon = node.querySelector<SVGElement>("[data-outcome-icon]");
       const spring = CSS.supports("transition-timing-function", "linear(0, 1)") ? token("--ease-spring", "") : "";
       icon?.animate([{ scale: "0.8", opacity: 0 }, { scale: "1", opacity: 1 }], {
         duration: milliseconds("--duration-spring", 440),
         easing: spring || timing.easing,
       });
     }
   }
   ```

2. **Wire it in `Feed.tsx`.** Add `import { animateRowEntrance, MAX_ENTERING_ROWS } from "./rowMotion";`. Inside `Feed`, after the existing `const loadingEarlier = useRef(false);` (line 167), add:

   ```ts
   // Rows already on screen when the chat went live, plus everything since: only later
   // arrivals at the tail animate (never first render, cache, a sync burst or history).
   const knownKeys = useRef<ReadonlySet<string> | null>(null);
   const live = chat?.sync.status === "live";
   useLayoutEffect(() => {
     const root = content.current;
     const previous = knownKeys.current;
     if (!live) return;
     knownKeys.current = new Set(rows.map((row) => row.key));
     if (previous === null || root === null || !atBottom.current) return;
     let lastKnown = -1;
     rows.forEach((row, index) => {
       if (previous.has(row.key)) lastKnown = index;
     });
     const fresh = rows.slice(lastKnown + 1).filter((row) => !previous.has(row.key));
     if (fresh.length === 0 || fresh.length > MAX_ENTERING_ROWS) return;
     const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
     for (const row of fresh) {
       const node = root.querySelector<HTMLElement>(`[data-row-key="${CSS.escape(row.key)}"]`);
       if (node) animateRowEntrance(node, row, reduced);
     }
   }, [rows, live]);
   ```

   Place it **above** the existing "A new last row: follow it…" effect (line 193-200) so it reads `atBottom` before anything scrolls. The row wrapper markup does not change.

   **Keep the render test green.** `apps/bot-web/src/features/chat/Feed.render.test.tsx` builds `chat` without a `sync` field (fixture around lines 52-64), so `chat?.sync.status` would throw. Add `sync: { status: "live", error: null }` to that fixture (it is the real type's shape, `packages/t3-adapter/src/types.ts:655`). The `typeof node.animate` guard in `rowMotion.ts` covers jsdom's missing WAAPI.

3. **Mark the outcome icon.** In `packages/bot-ui/src/chat/FeedRows.tsx`, `OutcomeLine` (line 387-388), add `data-outcome-icon=""` to the `<Icon … />` element. Nothing else changes in that component.

4. **The step list reveals.** In `FeedRows.tsx`, `StepList` root `<div>` (line 231-236), append `enter-drop` to its `className` string (plan 001's utility: 150 ms opacity + 4 px from above, `@starting-style`, so it plays when the list mounts, i.e. when the fold opens). No height animation.

5. **The pending avatar pauses when invisible.** In `FeedRows.tsx`, `PendingRow` (line 356), wrap the avatar so the visibility observer can set the play state on an element it owns:

   ```tsx
   <span className="ms-1 max-md:ms-0" ref={observeVisibleAnimation}>
     <BotAvatar className="animate-bot-bob" color={props.bot.color} shape={props.bot.shape} size={20} />
   </span>
   ```

   (remove `ms-1 max-md:ms-0` from the avatar itself; import `observeVisibleAnimation` from `../lib/visibleAnimation`). The CSS variable it sets inherits into the avatar, where plan 001's `animate-bot-bob` reads it. Do not change the keyframes.

6. **The jump pill.** In `Feed.tsx`:
   - Debounce showing it (T3 waits 150 ms): in `onScroll` (line 175-182), keep `atBottom.current = bottom` and `if (bottom) setUnseen(false)`, but replace `setShowJump(!bottom)` with: hide immediately when `bottom`, otherwise start a 150 ms timer (one `useRef<number | null>`) that sets `setShowJump(true)` if `atBottom.current` is still false; clear the timer when you reach the bottom and on unmount.
   - Distance-aware scroll: change `scrollToBottom` (line 169-173) so a smooth scroll only happens when the remaining distance is at most 1.5 viewports:

     ```ts
     const scrollToBottom = useCallback((smooth: boolean) => {
       const element = scroller.current;
       if (!element) return;
       const distance = element.scrollHeight - element.scrollTop - element.clientHeight;
       const glide = smooth && !prefersReducedMotion() && distance <= element.clientHeight * 1.5;
       element.scrollTo({ top: element.scrollHeight, behavior: glide ? "smooth" : "auto" });
     }, []);
     ```
   - The pill (line 285-299): plan 001's utilities can't share one element (each owns `transition-property`), so split it: a positioning wrapper that carries the entrance, and the button that carries the press:

     ```tsx
     {showJump ? (
       <div className="absolute inset-x-0 z-10 mx-auto w-fit enter-rise-lg" style={{ bottom: props.bottomInset + 12 }}>
         <button
           className="press inline-flex h-8 items-center gap-1.5 rounded-full bg-surface ps-2.5 pe-3 text-[12.5px] font-medium text-foreground shadow-float max-md:h-11 max-md:text-sm"
           data-testid="jump-to-latest"
           onClick={() => {
             scrollToBottom(true);
             setUnseen(false);
           }}
           type="button"
         >
           …unchanged icon and label…
         </button>
       </div>
     ) : null}
     ```

     (`inset-x-0 mx-auto w-fit` centres it without `start-1/2 -translate-x-1/2`, which was also wrong in RTL.)

7. **Optional (only if steps 1–6 are done and verified):** T3 also fades the highlighted code that swaps in while streaming (`vendor/t3code/apps/web/src/index.css:2022`). In `packages/bot-ui/src/markdown/CodeBlock.tsx:145-155`, give the two highlighted branches `key="highlighted"` and `data-highlighted=""` (so the swap mounts a fresh element), and in `BotMarkdown.tsx:263` add the same four `motion-safe:` classes for `[&[data-streaming]_[data-highlighted]]`. Skip this step if it changes how a finished reply renders.

## Boundaries

- Do NOT add height, margin or padding animation anywhere in the feed.
- Do NOT animate rows on first render, on cache restore, on history paging, or when more than 4 rows arrive at once.
- Do NOT touch `Composer.tsx` or `ChatView.tsx` (plan 004), `Cards.tsx` (card internals stay as they are), or bot-kit's feed derivation.
- Do NOT change the bob's keyframes, duration or rhythm (Fable-approved).
- No new dependencies. No CSS keyframes for the rows (they must stay interruptible: WAAPI animations finish or get superseded; nothing loops).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… typecheck @open-bots/bot-ui`, `… test @open-bots/bot-web` (`Feed.render.test.tsx` must still pass), `nice -n 10 npm run check`.
- **Feel check** (Vite on a free port, paired; QA Bot via `node scripts/qa/chat-bot.ts`, fake provider):
  - Open a Bot with history: nothing animates on open. Scroll to the top until older messages load: nothing animates.
  - Send "hello": your bubble rises out of the composer area (8 px, 200 ms); the pending row fades in where the reply will be; the reply's paragraphs fade in as before.
  - Send `/script approval`: the card rises with a slight scale (a resolved plain approval becomes a step in the log, not an outcome line, so nothing pops there).
  - Send `/script inbox-draft`: the draft card rises. Click **Send**: the card is replaced by "Sent …" whose check pops (slow the Animations panel to 10 %: scale goes 0.8 → ~1.05 → 1, no wobble after). Repeat and choose ⋯ → Discard: "Discarded …" fades in, no pop. (`/script secret` → save also pops.)
  - Click "Worked for Xs ›": the steps fade down into place in 150 ms; click again: they vanish instantly.
  - Scroll up a little and back within 150 ms: no pill flash. Scroll up two screens: the pill rises in. Click it: smooth glide. Scroll up 20+ screens, click: instant jump.
  - With the pending row on screen, scroll far up (or switch tabs): DevTools → Animations shows the bob paused; back on screen it resumes.
  - Rendering → prefers-reduced-motion: reduce: arrivals fade without moving, the check doesn't pop, the pill doesn't rise, the bob is still.
  - DevTools Performance, 4× CPU throttle, while `/slow …` streams: no long tasks from `animateRowEntrance`; the feed stays pinned to the bottom.
- **Done when**: the table under Target holds in the app, nothing animates on load or paging, and the checks above pass.
