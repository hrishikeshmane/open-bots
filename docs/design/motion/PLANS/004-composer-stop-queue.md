# 004 — Composer and chat chrome: Send/Stop press and swap, the queue tray rises, loading doesn't flash

- **Status**: DONE, steps 1–9. Deviations: (a) the Stop glyph's scale and blur starting styles are scoped with `motion-safe:` instead of being undone by `motion-reduce:` overrides (no dependence on variant order); (b) `--composer-inset` is the composer's footprint, `height + 20px` (phones `+ 10px`, above the safe area), not `height + 68/40`: plan 008's toast viewport adds its own 16px, so the plan's value floated toasts 64px (phones 46px) above the composer, over the last line and the jump pill; now they sit 16px above it. Also fixed on the coordinator's request: the phone hint no longer ends in a double ellipsis ("Steer Chief of St……").
- **Commit**: `d928f3d`
- **Severity**: LOW–MEDIUM (felt on every chat, cheap)
- **Category**: Physicality (press feedback); Missed opportunities (spatial consistency); Perceived performance
- **Estimated scope**: 2 files: `apps/bot-web/src/features/chat/Composer.tsx` (~10 lines), `apps/bot-web/src/features/chat/ChatView.tsx` (~20 lines)
- **Depends on**: 001 (`press`, `enter-rise`, `enter-rise-lg`, `enter-fade`)

## Problem

- **Send and Stop are raw buttons with no press state** (T3's `Button` has `active:scale-[0.97]`, these don't):

  ```tsx
  // apps/bot-web/src/features/chat/Composer.tsx:270-275 — Stop, current
  <button
    aria-label="Stop"
    className={cn(
      "grid shrink-0 place-items-center rounded-full transition-colors",
      size === "lg" ? "size-11" : "size-8",
      text.trim() ? "bg-control text-strong hover:bg-row-hover" : "bg-primary text-primary-foreground",
    )}
  ```

  ```tsx
  // apps/bot-web/src/features/chat/Composer.tsx:292-297 — Send, current
  <button
    aria-label={dispatchLabel(dispatch)}
    className={cn(
      "grid shrink-0 place-items-center rounded-full transition-[opacity,background-color] disabled:opacity-40",
      size === "lg" ? "size-11 bg-send-soft text-send-soft-fg [&_svg]:size-4.5" : "size-8 bg-primary text-primary-foreground [&_svg]:size-4",
    )}
  ```

- **Send → Stop is an identity swap in one frame**: on desktop both are the same 32 px dark circle (`size-8 bg-primary`), only the glyph changes (arrow → square), so the eye misses that the control now does the opposite.
- **The queue tray, its rows and the editing chip teleport** above the composer (`ChatView.tsx:192-231`).
- **"Loading the conversation" flashes** on fast loads (`ChatView.tsx:283-287`), with no delay, although the file already has a `useDelayed` hook (line 26-37) used for the reconnect banner (line 128).
- **Notices sit on the composer** (QA-010): nothing tells an overlay how tall the floating composer is.

## Target

- Send and Stop: `scale: var(--motion-press)` (0.97) on `:active`, 140 ms `--ease-out` (plan 001's `press` utility, which also carries their colour/opacity transitions). Pointer only: Enter and ⌘. never trigger `:active`.
- When a run starts, the **Stop glyph** morphs in: `opacity 0 → 1`, `scale 0.9 → 1`, `blur(2px) → blur(0)` over 150 ms `--ease-out` (the blur bridges the arrow → square swap). When the run ends, Send comes back instantly (the system's answer snaps).
- Queue tray: `enter-rise-lg` (rises 8 px out of the composer, 200 ms); each queued row and the "Paused after Stop" row and the editing chip: `enter-rise` (4 px). Removal is instant.
- Loading spinner block: shown only after 300 ms, then `enter-fade`.
- Reconnect/Syncing pill: `enter-fade` when it appears (it already waits 400 ms).
- The phone Bot pill in the header: `press`.
- `--composer-inset` published on `<html>` so overlays (plan 008's toasts) can sit above the composer.

## Repo conventions to follow

- Utilities from plan 001 (`press`, `enter-rise`, `enter-rise-lg`, `enter-fade`) are plain class names. `press` replaces `transition-colors` / `transition-[…]` on the same element (it sets `transition-property` itself).
- Tailwind 4's `starting:` variant writes `@starting-style` (T3 uses it, e.g. `vendor/t3code/apps/web/src/components/chat/ComposerStashBadge.tsx:28`: `transition-[opacity,translate] duration-180 ease-out starting:translate-y-0.5 starting:opacity-0 motion-reduce:transition-none`).
- Reduced motion: plan 001 zeroes the travel/scale tokens; for literal Tailwind values (the Stop glyph) add `motion-reduce:starting:scale-100 motion-reduce:starting:blur-none` so only the fade remains.

## Steps

1. **Send press.** In `Composer.tsx:295`, replace `transition-[opacity,background-color]` with `press`. Keep `disabled:opacity-40`.
2. **Stop press.** In `Composer.tsx:273`, replace `transition-colors` with `press`.
3. **Nothing plays on first render.** Opening a chat whose Bot is already running (Stop shown) or has a queue must not animate those (budget rule: no motion on first render). In `ChatView`, mark the view "ready" once the chat has rendered loaded, and gate every entrance below on it with Tailwind's `in-data-[chat-ready]:` variant (checked: with Tailwind 4.3.3, `in-data-[chat-ready]:enter-rise-lg` compiles to `:where([data-chat-ready]) .… { transition…; @starting-style {…} }`):

   ```tsx
   const loaded = chat !== null;
   const [ready, setReady] = useState(false);
   useEffect(() => {
     if (loaded) setReady(true);
   }, [loaded]);
   ```

   and add `data-chat-ready={ready || undefined}` to the root `<div … data-testid="chat-view">` (line ~269). Elements mounted before `ready` appear instantly; later ones animate.
4. **Stop glyph morph.** In `Composer.tsx:283`, change the icon to:

   ```tsx
   <SquareIcon
     className="size-3 transition-[opacity,scale,filter] duration-150 ease-out in-data-[chat-ready]:starting:scale-90 in-data-[chat-ready]:starting:opacity-0 in-data-[chat-ready]:starting:blur-[2px] motion-reduce:starting:scale-100 motion-reduce:starting:blur-none"
     fill="currentColor"
   />
   ```

   (`ease-out` is plan 001's strong curve.) Do not add an entrance to the Send arrow.
5. **Queue tray and chips.** In `ChatView.tsx`:
   - line 196 (`data-testid="queue-tray"`): append `in-data-[chat-ready]:enter-rise-lg` to the className;
   - the "Paused after Stop" row (`<div className="flex items-center gap-2 text-muted-foreground">`, line ~198): append `in-data-[chat-ready]:enter-rise`;
   - each queued message row (`<div className="flex min-w-0 items-center gap-2" key={message.runId}>`, line ~206): append `in-data-[chat-ready]:enter-rise`;
   - the editing chip (line 222, `data-testid="editing-chip"`): append `in-data-[chat-ready]:enter-rise`.
6. **Loading without a flash.** In `ChatView`, add `const showLoading = useDelayed(chat === null, 300);` next to the existing `syncing` line (line 128). In the `chat === null` branch (line 282-288), keep the outer `<div className="grid flex-1 place-items-center …" data-testid="chat-loading">` but render its inner `<span>` (spinner + "Loading the conversation") only when `showLoading` is true, and append `enter-fade` to that span.
7. **Reconnect pill.** In the reconnect banner (line 272-279), append `enter-fade` to the inner `<span className="inline-flex items-center gap-1.5 rounded-full …">`.
8. **Phone Bot pill.** In the phone header button (`data-testid="bot-pill"`, line 238-246), append `press` to its className.
9. **Publish the composer's height.** In the existing `ResizeObserver` effect (line ~103-111), after `setComposerHeight(...)`, also set the variable, and clear it on cleanup:

   ```ts
   useEffect(() => {
     const element = composerBox.current;
     if (!element) return;
     const root = document.documentElement;
     const observer = new ResizeObserver(([entry]) => {
       if (!entry) return;
       const height = Math.round(entry.contentRect.height);
       setComposerHeight(height);
       // Overlays (toasts) sit above the floating composer (QA-010). Changes only when it grows a line.
       root.style.setProperty("--composer-inset", `${height + (phone ? 40 : 68)}px`);
     });
     observer.observe(element);
     return () => {
       observer.disconnect();
       root.style.removeProperty("--composer-inset");
     };
   }, [phone]);
   ```

   (The `+ 40 / + 68` is the same breathing room as `bottomInset`, line 266.)

## Boundaries

- Do NOT animate the composer's height, the phone pill → box shape change, the mic/send swap while typing, or anything on Enter/⌘. (keyboard actions).
- Do NOT touch `Feed.tsx` (plan 003) or the model/mode chips (menu triggers stay as they are).
- Do NOT add dependencies; no `morphicons` for this (the CSS crossfade is enough).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`.
- **Feel check** (Vite on a free port, paired, fake provider):
  - Click Send with the mouse and hold: the circle dips to 97 % at once; release: it comes back in ~140 ms. Press Enter in the composer: no dip.
  - Send `/slow tell me a story`: the arrow becomes a square that sharpens in from a slight blur in 150 ms (10 % in the Animations panel: no frame shows both glyphs crisply). When it finishes, the arrow is simply back.
  - While it runs, type a message and choose Queue (⌘↵ or the dispatch): the tray rises out of the composer; cancel the queued row: it vanishes instantly.
  - Reload a chat on a fast connection: no spinner flash. Throttle the network to Slow 3G: the spinner fades in after ~300 ms and spins (plan 001).
  - Phone (390×844): tap the Bot pill in the header: it dips before the sheet opens.
  - `getComputedStyle(document.documentElement).getPropertyValue("--composer-inset")` is set on a chat and empty after leaving it.
  - Reduced motion: the Stop glyph only fades; tray and chips fade without travel.
- **Done when**: Send/Stop/Bot pill press, the Stop glyph morphs in, the tray and chips rise, loading never flashes, and `--composer-inset` is published.
