# 009 — Details pane, routines and memory: the jump lands, a new routine says "here", the merge banner arrives, Copy confirms

- **Status**: DONE (steps 1–3; the mobile parts of step 3 landed with plan 011). Deviations and additions: (a) the jump's ring is no longer a `box-shadow` keyframe but an opacity-only `::after` with a static ring (`[data-attention]` in theme.css, `--duration-attention` 1600 ms, motion review 1 should-fix), set as a data attribute so a re-render can't wipe it; it starts on `scrollend` (at once when nothing moved, 600 ms without `scrollend`, 2 s at most), and under reduced motion the chat jumps and rings at once; (b) reconciled with honest routines (`216ffe2`): a row's marker fades in when its kind changes (keyed by kind, so the minute-ticking label never replays it), and the digest, the "Paused automatic work" limit card and a missed slot's line drop in (`enter-drop`), the note fades; all of it gated on `data-routines-ready` (set after the loaded list's first render), so opening the pane animates nothing; (c) "Copy mine" crossfades only after the first copy (no fade while the banner itself drops in). Measured: the jump glides ~710 ms and the ring starts at ~745 ms (reduced: at once); a new routine glows once; marker new → running fades; the merge banner drops in; "Copied" for 1.5 s.
- **Commit**: `d928f3d`
- **Severity**: MEDIUM (reduced motion), LOW (the rest)
- **Category**: Accessibility; Timing; Missed opportunities (state indication, feedback); Mobile (input zoom)
- **Estimated scope**: 3 files: `apps/bot-web/src/features/details/intents.ts` (~10 lines), `apps/bot-web/src/features/details/RoutinesSection.tsx` (~12 lines), `apps/bot-web/src/features/details/MemoryPage.tsx` (~15 lines)
- **Depends on**: 001 (`enter-drop`, `enter-fade`, `fresh-highlight`)

## Problem

1. **Jumping to a waiting card** (the Routines digest "Open", the palette) smooth-scrolls even under reduced motion, and flashes the card while it is still travelling:

   ```ts
   // apps/bot-web/src/features/details/intents.ts:44-56 — current
   if (row) {
     row.scrollIntoView({ block: "center", behavior: "smooth" });
     const card = row.querySelector<HTMLElement>("[data-testid$='-card']") ?? row;
     card.animate(
       [
         { boxShadow: "0 0 0 2px color-mix(in srgb, var(--warning) 75%, transparent)" },
         { boxShadow: "0 0 0 2px color-mix(in srgb, var(--warning) 75%, transparent)", offset: 0.6 },
         { boxShadow: "0 0 0 2px transparent" },
       ],
       { duration: 1_600, easing: "ease-out" },
     );
     resolve(true);
   ```

2. **A routine you just created appears in the list with no cue** (`RoutinesSection.tsx:132-151`): the eye has to find it.
3. **Memory**: the merge/conflict banner (`MemoryPage.tsx:337-414`, `role="alert"`) and the "Saved" status (`:304-308`) pop in; "Copy mine" (`:410-414`) copies silently, with no confirmation.
4. **Mobile**: the memory editor's textarea is 15 px on phones (`MemoryPage.tsx:431`, `max-md:text-[15px]`), so iOS zooms the page on focus and stays zoomed; its `min-h-[50vh]` ignores the keyboard.

## Target

- Jump: `behavior` is `"auto"` under reduced motion, else `"smooth"`; the flash starts when the scroll ends (`scrollend`, fallback 450 ms), same amber ring, same 1.6 s (it is a one-off highlight; `box-shadow` on one element is acceptable).
- New routine row (appeared while the list was mounted): plan 001's `fresh-highlight` (a `--bot` tint fading `1 → 0` over 1.2 s after a 300 ms hold; opacity only, also under reduced motion).
- Merge/conflict banner: `enter-drop` (opacity + 4 px from above, 150 ms). "Saved" text: `enter-fade`.
- "Copy mine" → "Copied" for 1.5 s (bot-ui's `useCopyToClipboard`, a T3 copy), label crossfade by remount + `enter-fade`.
- Editor: 16 px on phones, `min-h-[40dvh]`, `max-h-[70dvh]`.

## Repo conventions to follow

- `prefersReducedMotion()` as written in `apps/bot-web/src/features/chat/Feed.tsx:21` (copy the one-liner; don't import across features).
- `useCopyToClipboard` is in `packages/bot-ui/src/hooks/useCopyToClipboard.ts` (T3 copy; read its signature there).
- Utilities from plan 001 are plain class names.

## Steps

1. **`intents.ts`.** Replace lines 44-56 with:

   ```ts
   if (row) {
     const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
     const card = row.querySelector<HTMLElement>("[data-testid$='-card']") ?? row;
     const flash = () =>
       card.animate(
         [
           { boxShadow: "0 0 0 2px color-mix(in srgb, var(--warning) 75%, transparent)" },
           { boxShadow: "0 0 0 2px color-mix(in srgb, var(--warning) 75%, transparent)", offset: 0.6 },
           { boxShadow: "0 0 0 2px transparent" },
         ],
         { duration: 1_600, easing: "ease-out" },
       );
     const scroller = row.closest<HTMLElement>("[data-testid=chat-feed]");
     if (reduced || !scroller) {
       row.scrollIntoView({ block: "center", behavior: "auto" });
       flash();
     } else {
       // Flash where the eye lands: after the smooth scroll settles (a long glide can take a second).
       let done = false;
       let scrolled = false;
       const once = () => {
         if (done) return;
         done = true;
         flash();
       };
       const settledAfterScroll = () => window.setTimeout(once, 120);
       scroller.addEventListener("scroll", () => (scrolled = true), { once: true });
       if ("onscrollend" in window) scroller.addEventListener("scrollend", once, { once: true });
       row.scrollIntoView({ block: "center", behavior: "smooth" });
       // Already centred (no scroll started): flash now. No scrollend support: wait out a typical glide.
       window.setTimeout(() => {
         if (!scrolled) once();
         else if (!("onscrollend" in window)) settledAfterScroll();
       }, "onscrollend" in window ? 120 : 600);
     }
     resolve(true);
   ```

2. **`RoutinesSection.tsx`: mark rows that appear while mounted.** In `Routines`, add:

   ```ts
   // Ids present when the list first rendered; a later one is new (created here or from the palette).
   const seenIds = useRef<ReadonlySet<string> | null>(null);
   const [fresh, setFresh] = useState<ReadonlySet<string>>(() => new Set());
   const listLoading = list.status === "loading";
   useEffect(() => {
     if (listLoading) return; // seed only from a loaded list
     const ids = routines.map((routine) => routine.id);
     if (seenIds.current === null) {
       seenIds.current = new Set(ids);
       return;
     }
     const added = ids.filter((id) => !seenIds.current!.has(id));
     seenIds.current = new Set(ids);
     if (added.length > 0 && added.length <= 3) setFresh(new Set(added));
   }, [routines, listLoading]);
   ```

   (`list` is the existing `useAtomValue(t3.routines.listAtom(...))` at line 61, with `status` `"loading" | "error" | …`.) Give the row `className={fresh.has(routine.id) ? "fresh-highlight" : undefined}` on the `RowButton` (line 139-150; if `RowButton` from `./ui` takes no `className`, wrap it in a `<div className="fresh-highlight rounded-lg">` for fresh rows only).

   `Routines` is not keyed per Bot today (`RoutinesSection.tsx:180`), so switching Bots would keep the old `seenIds` and make the new Bot's routines glow. Key it: `return <Routines bot={state.bot} key={state.bot.slug} />;`.

3. **`MemoryPage.tsx`.**
   - The conflict banner `<div className="grid gap-2 rounded-xl bg-warning-surface px-3.5 py-3 text-[13px]" data-testid="memory-conflict" …>` (line 338): append `enter-drop`.
   - The status message span (line 305, `data-testid="memory-message"`): append `enter-fade`, and give it `key={message.text}` so a new message re-enters.
   - "Copy mine" (line 410-414): use `useCopyToClipboard` (read its return shape in the hook file) so the button reads "Copied" for 1.5 s after a successful copy; render the label in a `<span key={copied ? "copied" : "copy"} className="enter-fade">`.
   - **Done in plan 011** (skip these three): the editor (line 431): change `max-md:text-[15px]` to `max-md:text-base`, `[&_textarea]:max-h-[70vh]` to `[&_textarea]:max-h-[70dvh]` and `[&_textarea]:min-h-[50vh]` to `[&_textarea]:min-h-[40dvh]` (landed as `min-h-[50dvh] max-md:min-h-[40dvh]`, so desktop is unchanged; the size classes were dropped instead, see 011's status).
   - Done in plan 011: the memory search input (line 509): add `enterKeyHint="search"`.
   - Done in plan 011: the phone page header (line 40, `<header className="flex h-16 shrink-0 items-center gap-2.5 px-4">`): add the top safe area like the chat header does: `h-[calc(4rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)]` in place of `h-16` (MOBILE.md #8).

## Boundaries

- Do NOT animate the memory editor's content swap ("Load the merge" replaces the text instantly on purpose) or the routine dialog.
- Do NOT change the conflict/merge logic, copy, or test ids.
- Do NOT touch the Overview/Identity sections (plan 011 handles the pencil on touch).
- No new dependencies.

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… test @open-bots/bot-web`, `nice -n 10 npm run check`.
- **Feel check**:
  - Make a routine that needs you (fake provider `/script approval` from a routine run, or the F3 QA flow), scroll the chat far up, then use the digest's "Open": the chat glides to the card and the amber ring flashes once it has arrived. With reduced motion: it jumps there and flashes.
  - Create a routine from the details pane: the new row glows in the Bot's tint and fades out over ~1.2 s; reopening the pane does not replay it.
  - Edit MEMORY.md while the fake Bot writes to it (F3 merge QA) and Save: the banner drops in; "Copy mine": the label becomes "Copied" and returns.
  - iPhone (real device): focus the memory editor: the page does not zoom.
- **Done when**: the jump respects reduced motion and lands before flashing, new routines and the merge banner announce themselves without layout motion, Copy confirms, and the editor no longer zooms on iOS.
