# UX wave 3 (Nov 2026): Grok-level polish

The owner's brief: "WORLD class UX to beat and compete with the likes of Grok Bot"; animation and
transitions, and the UI/UX inconsistencies, measured against the owner's Grok Bot screenshots.

Three read-only audits ran against the running app before the fixes, and drove two rounds of fixers:
- `grok-parity.md`: pixel parity against the Grok shots. Read §0 first: the shots are at a **23 px
  traffic-light scale** (macOS 26), not 20, so `../grok-visual-gap.md`'s numbers are off by up to 25%
  on some shots. Grok's own stylesheet constants (sidebar row 54 px + 4 px gap, palette row 56 px,
  one-line bubble 36 px) anchor the scale.
- `motion-review.md`: every motion reviewed against Emil Kowalski's bar, with logger and trace evidence;
  the P1–P12 plans in `../motion/WAVE-2-PLANS.md` marked done/partial.
- `flow-walk.md`: an hour as the owner; 3 blocks, 23 annoys, 18 polish items with file:line fixes.
- `round-2-plan.md`: how the findings were split across the round-2 fixers.

Screenshots and raw logs referenced by the audits live outside the repo (`/tmp/openbots-ux/`).

## Round 3 re-audits (after rounds 1 and 2 merged)
- `grok-parity-2.md`: 51 of 62 rows within 2 px or one type step; 10 of 15 headline deltas fixed.
- `motion-review-2.md`: 18 of 20 fixed, 2 partial, one regression (a docking card jumped the transcript)
  fixed in round 4.
- `flow-walk-2.md`: 32 fixed, 10 partial, 2 not fixed, 0 regressed; 20 remaining items, mostly the
  joins between surfaces (two bubble looks, pill behaviour per device, header styles, pages vs modals).
Two pstack interrogate adversaries (Opus, Fable) proved 21 breakages against the round-2 tree; their
step files live outside the repo (`/tmp/openbots-ux/adv-*/`). Round 4 fixes all of them.

## Round 4 (fixes for the round-3 findings)
- `chatfix2`: a docking card glides again (an approval: 86 px one-frame jump → 46 px glide over ~180 ms;
  a question: 224 px jump → 230 px glide), answering no longer moves down then up, the dock's fold is one
  commit, keyboard steps are instant, a short chat stays visible above a docked card, optional steps send
  empty, one plain toast on a failed answer, rooms keep keyboard access, chat titles never come from a
  `/command`, search snippets are plain text, a Bot's PDF reaches its `inbox/` again (not T3's store).
- `shellfix2`: a failing launcher stream falls back to polling (and 404 too), a dead token shows one
  sentence with "Connect this browser again", one Esc closes a modal from its ✕ and closes the panel from
  the composer, printable keys typed on the page go to the composer and never start "g h", deleting the
  last Bot lands on "No Bots yet", hidden-only Home has an empty state, devices merge only identical
  machines, pasted pairing links are re-read, the Settings footer lands with its window, the phone's
  first tap keeps Home painted, surfaces are flat (no grain), settings corners r14.
- `e2efix`: 13 headless suites updated to the shipped UI and run green on a private stack.
- Coordinator: Settings › Permissions folds the handoff caps, a cold `/` waits for the sidebar order,
  `blob:` in the CSP connect-src (dictation), account initials keep "Hrishikesh’s" as one word.
Final tree: bot-kit 1916, bot-ui 359, bot-web 959, t3-adapter 301, fake-agent 133, launcher 1761 pass;
connectors-mcp's two failures and `npm run check`'s t3-pcm-capture lines predate the wave (same on main).
