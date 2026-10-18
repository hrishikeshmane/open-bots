# Fable design review: Handoffs phase 1 as built, round 2 (2026-10-16)

Reviewed: `feat/handoffs-1` at `59f3042`, read-only, against my as-built r1. I checked the code, not just the claims.

**Verdict: APPROVE.**

**F1 — met.** `recover()` now runs `startCheck` with `Number.isInteger(delivery.baseline) ? delivery.baseline : -1` (a missing baseline marks every prior run "before" → stale → withdrawn), and `deliveryOk` refuses a delivery with `reservedAt` or `startedAt` set and no integer baseline. Fail closed, exactly as asked.

**F2 — met.** `pause()` flips the worker's flag before the settings write; the delivery loop checks it before release and withdraws an in-flight reservation; the tick reserves and delivers nothing while paused; roster Stop pauses *before* interrupting, so a chat the Stop quiets can't take a queued handoff first — the right ordering. `POST /v1/handoffs/pause` at `limits` scope is fine: a phone may pause because pausing only narrows.

**F3 — met.** The needs-you push honours the toggle, presence and quiet hours, one per record and side, nothing once tapped, exercised in the e2e through a fake ntfy.

**The size-only repair does not weaken change 6.** `repairLedger` re-reads with full per-record validation (every `problemOf`, duplicate ids and keys); any problem other than size leaves it broken. The repair applies the writer's own pruning (open records kept, oldest finished first), runs only in the ledger's sole writer, with a bounded 64 MiB read. Between the oversize read and the repair, readers still fail closed. Net, it *strengthens* the posture: a Bot spamming blocks (now also capped at 100 records/Bot/day) can no longer grow the ledger into a broken read that switches off every Bot's rules and grants — availability as a denial lever is gone, integrity failures still fail closed.

The `priorNatives` check is a welcome tightening: it restores the agent-conversation-level freshness verification my original change 1 wanted, grounded in the measured attempt field, and it caught a real race in the e2e. No further changes.
