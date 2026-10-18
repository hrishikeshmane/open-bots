# Fable design review: F3 details pane, round 1 (2026-10-14)

Screenshots: `~/opne-bots-dev/qa/f3-a8660/shots/`.

**Verdict: FIX** (small list; the structure, the clock inference, the digest and the merge logic are sound and tested).

**Must-fix (by impact)**

1. Notifications row contradicts itself on every breakpoint/theme: switch is ON while the subtitle reads "Off for all Bots in Settings" (`OverviewSection.tsx:149`). Render the Switch `disabled` (dimmed) when `state.on && !state.delivered`, and change the copy to "On here · off for all Bots — turn on in Settings" (link kept). Phone shot shows the same.
2. Computer page keeps an enabled "Take control" after T3 refused the scope (`ComputerPage.tsx:169` sets the caption, but the button at `:280-293` only checks `youHaveControl`). Hide it when `refused`, or relabel to "Pair again" linking `/pair`. Also the "Paused" chip (`:85`) co-exists with the refusal caption — show one truth.
3. Dialog footnote prints "Times are UTC (UTC), the same clock as the server's." (`schedule.ts:143`). Drop the parenthetical when `label === options.timeZone`. Fix the "assumed" sentence too (`:133`): "Runs on the server's clock. Until a routine is saved, this assumes the server shares your time zone (UTC)."
4. "Start it now" switch (`RoutineDialog.tsx:351`) reads as "Run now" (which is a separate footer button). It toggles `enabled`. Label it "Active from the start" with hint "Off creates it paused".
5. Merge banner: "Review the merge" (`MemoryPage.tsx:267-278`) silently replaces the user's draft with the merged text and clears the banner; nothing shows which lines the Bot added, and the user's text is gone unless they clicked "Copy mine" first. Relabel "Load the merge", keep the banner one step longer with "The Bot added: n lines" (you already have the LCS in `conflict.ts`; expose `addedLines(loaded, theirs)`), and stash the pre-merge draft for an Undo.

**Should-fix**

- No live schedule sentence in the dialog; `scheduleText().sentence` exists (`schedule.ts:23`) — print "Weekdays at 9:00 AM" under the day chips (new routine has nothing until saved).
- Routines heading shows "UTC" even when `basis === "assumed"` (`RoutinesSection.tsx:93`): a guess rendered as fact. Show it only for `local`/`server`, or append "?" with the title.
- Dark: "Paused" marker is `text-faint` on top of muted (`RoutinesSection.tsx:33`); nearly invisible in final-desktop-dark. Use `text-muted-foreground` only.
- Phone sheet: content scrolls under the floating Done with no backdrop (final-phone-dark-scrolled, "Off for all Bots…" clipped at y≈127). Shell concern, but F3's rows are what collide.
- Phone computer shows an empty black band where the mockup has the step log; `computerSteps` renders only with tool items (`ComputerPage.tsx:240`). Add an empty-state line ("No steps yet") so the region isn't dead space.

**Deviation ruling: accept.** Browser notifications fire on desktop more than on phones; a per-Bot mute belongs where it's used. Density cost is one 26px row. Mockup `m-only` (`mockup.html:621`) was a space choice, not a product rule. Fix item 1 first or it's a net negative.

**Also noted**
- The core "Server" card appears inside the Bot pane (all shots); not F3's, but it breaks the mockup's ending on Memory.
- v4 digest shots show "A routine is waiting…" + "No routines yet"; HEAD's `waits.ts:131` already says "A deleted routine's run" — shots are stale, not a bug.
