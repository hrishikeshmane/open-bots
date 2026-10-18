# 005 — Roster: rows glide (T3's own FLIP), dots arrive, pins answer the finger

- **Status**: DONE (see the README's table; later refinements are in REVIEW-1 and REVIEW-2)
- **Commit**: `d928f3d`
- **Severity**: MEDIUM
- **Category**: Missed opportunities (spatial consistency); Physicality (press, long-press cue); Cohesion (T3 parity)
- **Estimated scope**: 4 files: `packages/bot-ui/sync-manifest.json` (+ generated `SYNC.md` and the new verbatim copy `packages/bot-ui/src/lib/Sidebar.motion.ts`), `apps/bot-web/src/features/roster/RosterSection.tsx` (~50 lines), `apps/bot-web/src/features/roster/parts.tsx` (~5 lines)
- **Depends on**: 001 (`press`, `press-hold`)

## Problem

1. **Rows teleport when the order changes.** Inside a section, working Bots sort first, then by latest activity (`packages/bot-kit/src/roster/view.ts:110`: `live(b) - live(a) || (b.activityAt ?? 0) - (a.activityAt ?? 0)`), and pinned Bots go to the top. So a row jumps up when its Bot starts working and back down when it stops, possibly under the cursor:

   ```tsx
   // apps/bot-web/src/features/roster/RosterSection.tsx:79-86 — current
   <div className="mt-[18px] first:mt-0" data-section={section.title} data-testid="roster-section" key={section.id}>
     <SectionHeading first={index === 0} last={index === view.sectionNames.length - 1} section={section} />
     <div className="grid gap-px">
       {section.rows.map((row) => (
         <DesktopRow active={row.slug === current} environmentId={roster.environmentId} key={row.slug} row={row} sections={view.sectionNames} />
       ))}
     </div>
   </div>
   ```

   The phone recency list (`RosterSection.tsx:214-218`) does the same. T3 glides its sidebar rows with a 150 ms WAAPI FLIP (`vendor/t3code/apps/web/src/components/Sidebar.motion.ts`, driven at `vendor/t3code/apps/web/src/components/Sidebar.tsx:3519-3525, 3909-3927`).

2. **Dots and badges teleport** (`apps/bot-web/src/features/roster/parts.tsx:20-24, 59-69`) and change colour in one frame.

3. **Phone pin tiles give no press response and no long-press cue** (`RosterSection.tsx:229-241`, long press = 480 ms in `parts.tsx:78-118`): a 100 px target that doesn't react to the finger, then a sheet that appears "out of nowhere".

## Target

- Every section list and the phone recency list use T3's `createSidebarListMotion` verbatim: displaced rows `translateY(offset) → 0`, new rows fade in and travel ≤ 40 px, removed rows fade out as inert clones, all `150ms ease-out` (T3's constants), skipped under `prefers-reduced-motion` and when more than 40 rows fade at once. It runs only when the order key changes (T3's rule), never on mount.
- While the pointer is inside the desktop roster, the order it showed when the pointer arrived is held; the pending reorder glides in when the pointer leaves (a row never jumps out from under a click). Status, lines and dots keep updating live.
- Dots and badges: colour changes over 200 ms `ease`; a dot that appears after the roster mounted fades and scales in from 0.8 over 200 ms `--ease-out`. Never a pulse or a loop (T3 `Sidebar.tsx:1305-1306`).
- Pin tiles: `press-hold` (scale to 0.95 over 480 ms while held, the long-press cue; release in 160 ms). The desktop row Pin button: `press`.

## Repo conventions to follow

- T3 files are copied verbatim into bot-ui and recorded in `packages/bot-ui/sync-manifest.json` (AGENTS.md "Never import T3's apps/web"). `components/Sidebar.motion.ts` has no imports, so it can be a `copy`. It is not under a default directory of `scripts/sync-ui.mjs` (`DEFAULT_LOCAL_DIRS`, line 33-38), so the manifest entry is added by hand, then `sync-ui update` writes the file and `SYNC.md`.
- Drive it exactly like T3: create on mount with `update(false)`, call `update(true)` in a layout effect keyed on the order, `dispose()` on unmount.
- bot-web uses the React Compiler: refs only in callbacks and effects.

## Steps

1. **Copy T3's FLIP.** Add this object to the `files` array of `packages/bot-ui/sync-manifest.json` (keep the array sorted by `local`, as the script writes it):

   ```json
   {
     "upstream": "components/Sidebar.motion.ts",
     "local": "src/lib/Sidebar.motion.ts",
     "mode": "copy",
     "commit": "7b6d90757415f7897bac1a39e42cfb1331c97ee5"
   }
   ```

   Then run `nice -n 10 npm run sync-ui -- update components/Sidebar.motion.ts`. It writes `packages/bot-ui/src/lib/Sidebar.motion.ts` (with the "Copied from T3 Code…" header) and regenerates `SYNC.md`. Do not edit the copy.

2. **A small hook in `RosterSection.tsx`.** Add near the top of the file:

   ```tsx
   import { createSidebarListMotion } from "@open-bots/bot-ui/lib/Sidebar.motion";

   /** T3's row FLIP on a list whose direct children are rows; runs when `orderKey` changes. */
   function useRowMotion(orderKey: string) {
     const motion = useRef<ReturnType<typeof createSidebarListMotion> | null>(null);
     const attach = useCallback((node: HTMLDivElement | null) => {
       motion.current?.dispose();
       // T3 types the parent as a <ul>; it only reads children and their offsets.
       motion.current = node === null ? null : createSidebarListMotion(node as unknown as HTMLUListElement);
       motion.current?.update(false);
     }, []);
     useLayoutEffect(() => {
       void orderKey;
       motion.current?.update(true);
     }, [orderKey]);
     return attach;
   }
   ```

   (Add `useCallback`, `useLayoutEffect`, `useRef` to the React import.)

3. **Use it per section (desktop/tablet).** Extract the rows list of `DesktopRoster` (line 81-85) into a component, so each section has its own hook:

   ```tsx
   function SectionRows(props: { readonly rows: ReadonlyArray<RosterRow>; readonly current: string | null; readonly sections: ReadonlyArray<string>; readonly environmentId: EnvironmentId | null }) {
     const attach = useRowMotion(props.rows.map((row) => row.slug).join("\0"));
     return (
       <div className="relative grid gap-px" ref={attach}>
         {props.rows.map((row) => (
           <DesktopRow active={row.slug === props.current} environmentId={props.environmentId} key={row.slug} row={row} sections={props.sections} />
         ))}
       </div>
     );
   }
   ```

   and render `<SectionRows current={current} environmentId={roster.environmentId} rows={section.rows} sections={view.sectionNames} />` in place of the old `<div className="grid gap-px">…</div>`. `relative` is required (T3: "the list must be positioned so every direct child's offsetTop has the same origin").

4. **Use it on the phone recency list.** In `PhoneHome` (line 214-218), give `<div className="flex flex-col" data-testid="roster-list">` the class `relative` and `ref={recentMotion}`, with `const recentMotion = useRowMotion(view.recent.map((row) => row.slug).join("\0"));` declared before the early `return` at line 204 (hooks must not be conditional; move the `if (view.order.length === 0) return …` below the hook calls).

5. **Hold the order under the pointer (desktop/tablet).** In `DesktopRoster`:

   Hold only the reorders the user didn't ask for (activity). The user's own actions (pin, unpin, move to section, hide) must show at once even while the pointer is inside, so pinned-ness and section stay live and only the activity order of unpinned rows is held:

   ```tsx
   // While the pointer is in the roster, unpinned rows keep the activity order they had when it
   // arrived (a row must not jump out from under a click); pins, sections and hides stay live.
   const [held, setHeld] = useState<ReadonlyMap<string, number> | null>(null);
   const hold = () => setHeld(new Map(view.order.map((row, index) => [row.slug, index] as const)));
   const rowsOf = (section: RosterSectionView) => {
     if (held === null) return section.rows;
     const live = new Map(section.rows.map((row, index) => [row.slug, index] as const));
     const rank = (row: RosterRow) => (row.pinned ? live.get(row.slug)! : (held.get(row.slug) ?? Number.MAX_SAFE_INTEGER));
     return section.rows.toSorted((a, b) => (a.pinned === b.pinned ? rank(a) - rank(b) : a.pinned ? -1 : 1));
   };
   ```

   Put `onPointerEnter={hold}` and `onPointerLeave={() => setHeld(null)}` on the `<div data-testid="roster">` (line 76), and pass `rows={rowsOf(section)}` to `SectionRows`. New Bots (not in `held`) go to the end of the unpinned group until the pointer leaves. Keyboard navigation (⌥↑/⌥↓ via `currentRoster()`) is unchanged. `roster-e2e.mjs` clicks with `element.click()` (no pointer events), so it never holds; check by hand that pinning from the hover button moves the row immediately. *This step changes behaviour; if the orchestrator rejects it, skip it and keep the others.*

6. **Dots and badges.**
   - In `parts.tsx`, `StatusDot` (line 23): add `transition-[background-color,opacity,scale] duration-200 ease-out in-data-[roster-ready]:starting:scale-80 in-data-[roster-ready]:starting:opacity-0` to the span's classes.
   - In `RosterAvatar` (line 60-68), add the same classes to the badge span.
   - A pin tile that appears after load (you pinned a Bot): in `PinTile` (line 239) pass `className="transition-[opacity,scale] duration-200 ease-out in-data-[roster-ready]:starting:opacity-0 in-data-[roster-ready]:starting:scale-95"` to `RosterAvatar` (its root span takes `className`). The entrance sits on the avatar, not on the Link, because the Link carries `press-hold` (step 7) and two primitives can't share an element.
   - Make "ready" mean "rendered once with data" (not just mounted: on reload the roster first renders `status: "loading"`, and every dot would then animate when the Bots arrive). In `RosterSection` add:

     ```tsx
     const [ready, setReady] = useState(false);
     const loaded = roster.status === "ready" && roster.view.order.length > 0;
     useEffect(() => {
       if (loaded) setReady(true);
     }, [loaded]);
     ```

     and put `data-roster-ready={ready || undefined}` on the outer `data-testid="roster"` element of both `DesktopRoster` and `PhoneHome` (pass `ready` down as a prop). Dots present on that first loaded render don't animate; dots that appear later do. (`roster.status` comes from `useRoster`, typed as `BotDirectory["status"]`: `"no-server" | "no-control" | "loading" | "ready" | "error"`.)
   - With the repo's Tailwind (4.3.3) these compile to `@starting-style { :where([data-roster-ready]) .… { opacity: 0% } }` (checked while writing this plan). If the dots still don't animate, inspect the compiled rule before changing anything else.

7. **Press.**
   - `PinTile` (line 231): append `press-hold` to the Link's className.
   - Desktop Pin button (line 162): append `press`.
8. **Status lines that fill late fade in once** (BREAK-UI row 14: with many Bots, previews arrive one by one). On the desktop status span (line 145, `data-testid="roster-status-line"`) and the phone one (line 273), add `key={row.statusLine ? "line" : "empty"}` and append `in-data-[roster-ready]:enter-fade`. The line remounts once, when it goes from empty to filled, and fades over 200 ms; later text changes swap in place (no fade, no key change). Keep `min-h-[1.5em]` (the reserved height, Fable F1 round 1).

## Boundaries

- Do NOT edit the copied `Sidebar.motion.ts` (or any other `SYNC.md` copy).
- Do NOT add pulses, pings, shimmers or loops to working rows.
- Do NOT animate rows on mount, on a section's first render, or on hover; do NOT add hover transitions to rows.
- Do NOT touch `RowSheet.tsx` (plan 007), `RosterOverlay.tsx` (plan 008), `commands.tsx`, or bot-kit's ordering.
- No new dependencies (`@formkit/auto-animate` is in T3's lockfile but T3 itself moved off it; use T3's FLIP).

## Verification

- **Mechanical**: `nice -n 10 node scripts/ws.mjs typecheck @open-bots/bot-web`, `… typecheck @open-bots/bot-ui`, `… test @open-bots/bot-web`, `nice -n 10 npm run check` (must list the new copy as tracked and unedited), and `node scripts/qa/roster-e2e.mjs --manifest <manifest>` from a `roster-bots.ts` run still passes (the FLIP clones drop `data-testid`, so selectors are unaffected).
- **Feel check** (QA Bots: `node scripts/qa/roster-bots.ts --out <scratch>/m.json --prefix mot5`; clean up with `--cleanup`):
  - With the mouse outside the sidebar, `node scripts/qa/roster-bots.ts --again <m.json> --work talent-scout`: the row glides to the top of its section (150 ms); its neighbours slide down, nothing fades. At 10 % in the Animations panel: transform only.
  - Hover the sidebar and start another Bot working: the order stays put; move the pointer out: the rows glide into the new order.
  - Pin a Bot from the hover button: the button dips, the row glides to the top.
  - A Bot finishes (unread): its dot fades/scales in; reload the page: no dot animates on load.
  - Phone (390×844): press and hold a pin tile: it shrinks slowly; at 480 ms the sheet opens; a quick tap dips and springs back in ~160 ms.
  - Reduced motion: rows jump (no glide), dots appear without scale, tiles don't shrink.
- **Done when**: reorders and pins glide like T3's sidebar, the order holds under the pointer, dots arrive gently only after mount, pins respond on press, and the roster e2e is green.
