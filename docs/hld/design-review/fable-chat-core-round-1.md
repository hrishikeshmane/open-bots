# Fable design review: chat core (0.5), round 1 (2026-10-14)

Reviewed the built chat column against the approved mockup (screenshots in `~/opne-bots-dev/qa/chatcore-afedd/`).

**Verdict: FIX**, then SHIP. Visually this is the mockup: every token I sampled matches to the hex (canvas/card/border/bubble/composer ring in both themes), and the metrics are the mockup's (body 14.5/1.65, card 13.5/1.6, 28+12 grid, 20px rhythm, 46rem column). The problems are evidence and a few semantic details, not taste.

**Must-fix**

1. **The screenshots are not HEAD.** `slow-pending.png` shows "Worked for 1ms" while `feed.ts:279` can only emit "<1s" (fixed in 7f03b6c, 10:17; the chat timestamps are 10:14–10:16). `paging-top.png` shows the "New messages" pill on paging, which 724da43 (10:42) claims to remove; that chat is from 10:26. Re-shoot the whole set at HEAD before anyone judges it.
2. **Attaching an image fails the turn** (`attach-sent.png`: "The provider could not start this turn"). The only test provider rejects what the composer offers. Either teach the fake agent image blocks, or hide `Attach images` (Composer.tsx:371, 409) when the provider lacks the capability. Don't ship a plus button that produces a red card.
3. **An approval card that shows no command.** `card-approval-command.png` renders T3's placeholder "Ran command" in the mono block (feed.ts:343–347 passes `tool.command` straight to the `<pre>` at Cards.tsx:154). Asking the user to allow a shell block that is not the command is the one thing a Supervised product must not do. Guard: if `tool.command` is empty or equals T3's fallback label, show `approval.prompt` as plain text.
4. **Outcome line truncates the post body** (`settled-*.png`: "Posted to #team-ops · Northwind Q4 … —…"). feed.ts:475 falls back to the first body line. For `message` drafts use the channel/null, or clamp to ~40 chars.

**Should-fix**

- Red failure dot on the `/script approval` run after the user steered away (steps.ts:167 maps Denied→fail; check cancelled isn't painted red too). Expand the fold to see which step.
- Disabled "Answer" (card-question.png) is a solid mid-gray pill; use `disabled:opacity-40` like the send button.
- Mic placeholder (Composer.tsx:409) looks live; `opacity-60` or remove until it works.

**Deviations**

1. Excluding wait time: **accept**. "Worked for" is effort; keep the "<1s" floor.
2. Per-step pending timer: **reject**. The live number should become the fold's number ("47s" → "Worked for 48s"); per-step durations belong on the expanded log lines.
3. Hiding the pending row behind a card: **accept**. "Needs you" plus the card is honest; a bobbing avatar promises work that isn't happening.
4. "Always allow": **not honest**. T3 itself says "Always allow this session" (ComposerPendingApprovalActions.tsx:28). Use "Allow this session" (approvals.ts:22) and "Allowed for the session" (approvals.ts:82–84).
5. Locked "Ask first": **accept**; the explaining menu is the right pattern.

**Also noted**
- Short threads bottom-anchor with "Today" floating in a void (final-desktop-light); the mockup never shows this state, so decide deliberately.
