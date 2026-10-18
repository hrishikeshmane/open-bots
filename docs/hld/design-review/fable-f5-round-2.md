# Fable design review: F5, round 2 (2026-10-14)

**Verdict: FIX** — two copy/honesty items, both small. The round-1 must-fixes and should-fixes are all present in code (`BotAppsPage.tsx` CheckIcon for read, `weighty` tint + chips, suggestion `ClassChips`, dirty-footer copy, "· signed-in", no switch for `denied`; `AppsDetails.tsx` row drops the account; bot-kit `connectors/index.ts:297` "Approved · ran" with a test at `:167`). The sandbox notice and the opt-in dialog are honest and calm: warning first, remedy second, red reserved for the dialog's confirm. The paused state is the problem.

**Must-fix**

1. **Paused copy says reads keep working; the launcher stops everything.** `connectors.mjs:197-200` `continue`s on a suspended Bot before adding its `allow` rules or its pin, and in pin mode an unpinned `connectors` server never starts — so a paused Bot has no apps at all, reads included. Three surfaces say otherwise:
   - `parts.tsx` SandboxNotice, paused branch: "*X can read, but not send… Its saved grant can act, so its apps are paused*" — self-contradictory. Make the paused sentence replace, not follow, the "can read" one: "Its saved grant can send, change or delete, so **all** its apps are paused, reads included, until you make it read-only or allow it anyway."
   - `BotAppsPage.tsx` GrantCard Read row: static check + "always on" + "Reads your mail in Gmail without asking." while paused. Pass `paused` into GrantCard and, when set, render the consequence as "Paused with the rest of this grant." (keep the check; it is what *will* run).
   - `AppsDetails.tsx` `apps-details-paused`: "Paused: its grant can act, and Bash runs without the sandbox." → add "Nothing runs, reads included."

2. **Wrong remedy when the sandbox is installed but set to `optional`.** `sandbox.mjs:25` gives `missing: []` when bwrap/socat are on PATH; `botSettings.mjs:201` then has `sandboxed: false` only because `options.sandbox !== "required"`. `grants.mjs:391` does not expose `required`/`available`, so `parts.tsx` SandboxNotice falls back to "bubblewrap and socat" and tells the user to install binaries they already have; the dialog's last sentence ("Installing bubblewrap and socat… avoids this") repeats it. Add `required` and `available` to the policy object at `grants.mjs:391` (and the bot-kit `control` type) and branch: available-but-optional → "until the sandbox is set back to required (Settings › Bots)".

**Also noted**
- No screenshot of the paused state or the opt-in dialog in `f5-screens/`; `connectors-editor-e2e.ts:160,179` does drive both, so behaviour is covered — a shot would still help the next design review.
- Details order 60 after Memory matches the mockup order comment in `register.tsx`; fine.
