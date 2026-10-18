# Fable design review: F4 first-run, account, settings (round 1, 2026-10-14)

Screenshots: `/tmp/f4-a72d-shots/`. Worktree: `agent-a72d72672a314c2d1`.

**Verdict: FIX.** The structure is right (verdict line → bar → grouped rows, T3-style cards, honest copy); the problems are a layout break, a hierarchy miss, dark contrast, and stale error-state evidence.

**Must-fix**

1. **Settings › Bots runtime header collapses on phone** (settings-runtime-phone-*): `SettingsPage.tsx:41-47` puts a non-shrinking `actions` Button beside `min-w-0 flex-1`; the title column ends up ~60px wide, one word per line. Add `max-sm:flex-col max-sm:items-start` (or `flex-wrap` + `max-sm:w-full` on the button) and shorten the label on phone to "Readiness · 3 need you".

2. **Checklist not scannable in 3 s on desktop** (welcome-desktop-*): `needsYou` (`ReadinessPage.tsx:28`) auto-opens warnings too (`:120`), so the MCP "history" warning expands ~450px of amber cards, chips, opt-in button and audit footer; the only real blocker (Bash sandbox) sits at the fold at 1440×900 and "Your Bots" is two screens down. Auto-open only `error`/`todo`; warnings stay collapsed (their summary already says it).

3. **Verdict line is the weakest text on the page**: `ReadinessPage.tsx:245` is 13.5px regular `text-foreground`, same weight as row summaries. Make it `text-[15px] font-medium text-strong` (phone 17px).

4. **Error-state evidence is stale**: `sim-*.png` are 11:19, before e292c42 (11:21) and 697a795 (11:29). `sim-control-unauthorized` shows "Bots can run on this server." + Done while Launcher control API is red and sandbox unverified; code now handles it (`readiness/index.ts:574-579`, `ReadinessPage.tsx:207-209`) but nothing shows it. Re-shoot sim-* and skew-* before shipping.

5. **Server-down on /welcome prints the raw HttpClientError three times** (banner `ReadinessPage.tsx:255`, row `index.ts:171-177`, details pane), two with the same `status` command. Drop `<ConnectionNotice />` from /welcome or strip `connection.detail` from the row summary.

6. **Dark contrast**: `--faint` #555 on #111 (`theme.css:141`) ≈ 2.4:1 for group headings (`ReadinessPage.tsx:183`), Allowed/Denied labels (`BotsRuntime.tsx:286,297`), key hints. Headings → `text-muted-foreground` (4.6:1); keep faint for notes. Warning detail `text-muted-foreground` on dark `--warning-surface` (`BotsRuntime.tsx:73`) ≈ 3.5:1 → `text-foreground/80`.

**Should-fix**

- Phone tap targets: AppearanceControl `max-md:h-9` (`AccountPanel.tsx:47`) → `h-11`; CommandLine copy `max-md:size-9` (`ui.tsx:31`) → `size-11`; settings nav anchors (`SettingsPage.tsx:245`) ~36px. Buttons are fine (`pointer-coarse:after:min-h-11`).
- Sandbox row is red three times (glyph, bar, two `variant="error"` badges `BotsRuntime.tsx:116-118`); badges → `secondary`. The opt-out dialog itself is right: honest body, ghost "Keep it required", destructive "Run unsandboxed". Keep.
- Copy: cut "in about 30 seconds" (`index.ts:436`); "never the T3 you work in" (`ConnectPage.tsx:118`) is this devbox's story, gate on dev; "Bots can run…; a few things are worth a look" fine.
- Phone header subtitle truncates to "5 of 8 ready · 3 need …" — on phone show only "3 need you".
- "denied for Bot s" (welcome-end-phone): `[overflow-wrap:anywhere]` at `BotsRuntime.tsx:70` → `break-words`.
- Warning items truncate the useful tail of session paths (`:78`); show last segment.
- Keyboard shortcuts section on phone: `max-md:hidden`.
- Account sheet vs mockup `acct-sheet` (mockup.html:646-662): matches (identity, plan card, row list). Inline theme segments beat the mockup's chevron; "Done" pill border differs (mockup borderless), trivial.

**Also noted:** no bot-web test for `readinessVerdict`/`readinessSummary`; bot-kit report tests cover the states.
