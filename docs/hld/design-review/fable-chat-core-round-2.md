# Fable design review: chat core (0.5), round 2 (2026-10-14)

Screenshots: `~/opne-bots-dev/qa/chatcore-afedd/round2/` at 16308ae.

**Verdict: FIX** — one remaining must-fix; everything else on the round-1 list is verified done.

**Must-fix: the live "Ran command" case is a blank approval card with session-allow.** `item4-placeholder-live.png` (from the real `/approve deploy the docs` turn, not the synthetic case) shows "Run a command?" with no command, no prompt, nothing — and "Allow this session" enabled. The synthetic `case-ran-command` passes only because `chatCases.ts:129` hands it a real `prompt: "Deploy the docs to staging"`. In the real ACP path that prompt does not exist: T3 sets both the item input (`vendor/…/provider-acp/src/server/adapter.ts:3458`, `toolCall.command ?? … ?? toolCall.title`) and the approval detail (`runtimeModel.ts:1247-1251`) to the summarized title "Ran command"; the verbatim title survives only in `data.title`, which never reaches the turn item. So `feed.ts:394-399` correctly nulls `command`, finds no `field`, nulls `prompt`, and `detail` ends up `null`; `Cards.tsx:184` then renders no body, while `feed.ts:401` still grants `sessionAllowed` because `policy.ts:146-152` only checks kind/link/connector. A blind session grant on an unnamed command is exactly the round-1 item 3 violation, moved one layer down.

Fix in `feed.ts` ~401: `sessionAllowed = … && detail !== null`. And when `tool?.kind === "command" && detail === null`, set `detail` to a plain-text line ("The provider didn't say which command") so the card is never empty. Add a feed test on the live `/approve` recording (the one `feed.test.ts:64` already acknowledges has only the placeholder) asserting actions are `[accept, decline]` and `detail` is non-null.

**Verified OK:** attach hidden (`Composer.tsx:324/365`, `ChatView.tsx:302`), outcome shows channel only (`feed.ts:572`, `settled-*`), declined steps neutral (`declined-steps.png`), Answer 40% / mic dimmed (`card-question-disabled.png`), "Allow this session" wording, short thread at top, dark screenshots are genuinely dark (sampled `#090909`).

**Token ruling: accept as proposed.** I recomputed: light `#73737d` is 4.57 on `--canvas #fcfcfc`, 4.69 on surface; dark `#7d7d7d` 4.81. Faint/muted separation is 1.29:1 light, 1.37:1 dark — subtle but legible as two tiers in the shots. One caveat: faint lands at ~4.5 on `--sidebar #fafafa` and ~4.3 on `--control #f4f4f5`; don't put faint text on control chips or mono blocks (muted there).

**Also noted**
- A declined tool renders two lines ("Declined `rm`" then "Denied", `declined-steps.png`); one is enough.
- `steps.ts:60` drops a command that equals `tool.title` verbatim; safe today only because T3 always summarizes titles.
