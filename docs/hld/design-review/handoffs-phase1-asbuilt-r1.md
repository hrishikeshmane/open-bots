# Fable design review: Handoffs phase 1 as built, round 1 (2026-10-16)

Reviewed: `feat/handoffs-1` at `66812ea` against my r1 (`handoffs-rooms-r1.md`, APPROVE WITH
CHANGES). I read the diff from `build/v1`, the HLD's "Phase 1 measurements" and "Phase 1 as
built", and the load-bearing code: adapter `delivery.ts` and `editGrant.ts`, launcher
`handoffWorker.mjs`, `handoffs.mjs`, `rules.mjs`, `rulesAnswerer.mjs`, `handoffsApi.mjs`,
`scopes.mjs`, the deny lists in `botsSettings.mjs`/`codexBotsConfig.mjs`, bot-kit `handoffs/*`
(block, envelope, policy, record, origin), `feed.ts`, `persona.ts`, and the threat model §4.2.

**Verdict: APPROVE WITH CHANGES.**

## Required changes

1. **Crash recovery must fail closed on a missing baseline.** `handoffWorker.mjs` `recover()`
   runs `startCheck` with `baseline: delivery.baseline ?? Number.MAX_SAFE_INTEGER`. With no
   baseline, no run can have a higher ordinal, so `before` is empty and a possibly-stale run is
   blessed `fresh` → `working` → its reply becomes the held answer. Unreachable today (the worker
   always persists `baseline` with `reservedAt`), but `record.ts` `deliveryOk` doesn't require it,
   so one worker bug or hand-edited ledger turns the one invariant the deviation leans on (run
   order) into a no-op — the opposite of change 6's posture. Fix: fall back to withdrawal (e.g.
   `?? -1`, which marks every prior run "before" → stale), and have `deliveryOk` refuse a delivery
   with `reservedAt` or `startedAt` set and no integer `baseline`. Minutes of work; add the test.
2. **Gate the default-on.** The supervisor starts the worker unconditionally and settings default
   `paused: false`, but Stop all does not pause the worker: a queued handoff can reserve and start
   a new run seconds after the owner's panic button. Before this merges into a build real users
   run, either Stop all (and the roster's stop path) pauses the worker, or handoffs ship
   default-paused until that lands.

## (1) Changes 1-8, as built

None weakened. **1** deviated as approved (below). **2** measured on real Claude and Codex with
controls, including Claude's acceptEdits and Codex's shared app-server; the found edit-grant
bug (session id survives a restart) was fixed and regression-tested. **3** every answer is
`answer-awaiting-owner`; connector use is card copy only; the card's first-time line says "Every
answer waits for you". **4** depth 1, and an unattributable root is refused (fail closed).
**5** `handoff` rules carry `{to, toIdentity, scope: "owner-chains"}` and nothing else, in the
sender's identity-bound store; no `all`; 10/day per rule. **6** `handoffsDir` is in the Read/
Edit/Write denies, sandbox denies (both `$HOME` spellings) and codex read denies; the ledger
reader refuses non-0600, wrong owner, links, oversize, bad shape; broken ⇒ `runOrigin` is
`unknown` everywhere, the answerer and edit grant answer nothing, "Allow this session" refused
unless `attended`, unclassifiable runs count as automatic. **7** per-delivery nonces, idempotent
stripping with the visible placeholder before the card (card bytes = delivered bytes), closed
attribute values, property-tested. **8** T14 is a named row with the e2e demonstration; side
threads committed as v1.1. One stale line: §4.4's "An answer that used your apps waits" undersells
change 3 (the shipped card copy is right); fix the doc.

## (2) The deviation

Sound — in one way stronger than my original: `defer_start` *holds* the thread, so the
restart→dispatch window my version policed by re-checking is closed by the server itself. The
failure modes: a run starting first makes T3 queue the reservation (a server-side fact, not a
projection race) → cancelled, record stays queued. Server restart mid-reservation: T3's own
recovery cancels `preparing` runs (measured), and the sweep interrupts strands — scoped to
ledger-named or server-made messages only, never the owner's. Launcher dying between release and
verify: freshness was already established at release (no live session, no intervening run, thread
held), and `recover()` re-runs `startCheck` with the persisted baseline — correct except required
change 1. Owner starvation: none — a reservation holds ≤30 s and the owner's message runs right
after; the inverse (handoff starvation) ends in a 6 h expiry with a reason. Run order is
trustworthy *given the measurements*: ordinals are per-thread monotonic, cancelled queued runs
vanish entirely (so can't hide), interrupted ones persist (so they'd read stale), and the only
projection-lag window is closed by the queued-reservation detection. The five approval conditions
aren't restated anywhere in the repo; record them in the HLD so "all met" is checkable
(should-fix).

## (3) The nonce

Defence in depth, and 8 hex is enough. The stripper removes every known tag shape from envelope
content regardless of nonce, so a guessed nonce buys nothing inside a delivery; it matters only
against *later* unstripped context (a web page forging an envelope), where 32 bits with no
guessing oracle and nothing load-bearing on the envelope (acting is cards, provenance is the
ledger) is ample.

## (4) Phone reads

Right call. The ledger exposes nothing the chat doesn't already show, and without it a phone
would render envelopes as the owner's words — a provenance spoof by omission. The feed fails
closed without it, and every tap (Always allow included) stays `admin`, matching saved rules.

## (5) Before real users

Must: Stop all pausing the worker (required change 2) and a push when a handoff or answer waits —
without it the loop stalls silently into the 7-day expiry; the needs-you push class exists.
Should, not gating: roster status lines. Later as planned: side-thread delivery (v1.1), Rooms.

## (6) Blockers

Only the two required changes; both are small. Everything else I checked — admission caps, the
loop guard, backfill bound, file copies through the guards, ledger-only peer bubbles, the
`creationSource: "server"` render test, Allow once/Deny-only cards — matches r1.
