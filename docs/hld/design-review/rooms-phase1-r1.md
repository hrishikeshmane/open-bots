# Fable design review: Rooms phase 1, round 1 (2026-10-18)

Reviewed: `feat/v05-rooms` at `d85b3f0`, section "Rooms phase 1 (v0.5)" (R0–R17) of
`docs/hld/handoffs-rooms.md`, against v05-plan I1, my handoffs r1 (its five Rooms asks) and the
as-built r2. Read-only, no model call; I also read `handoffWorker.mjs` on the branch.

**Verdict: APPROVE WITH CHANGES.**

The delta is v05-plan I1, exactly — nothing added, the right things left out — and every Rooms ask
from r1 is met: per-delivery nonces (R4; R12 kills `sessionNonce`), the stripper grown by
`room|roster|digest|from` before any delivery exists, the member-thread bypass named and bounded
(R10, T22), grants narrowed past my `none`/`read` to `none` only, and the isolation verify on real
Claude (R3). The architecture holds for the same reason handoffs did: everything load-bearing is
harness, not prompt.

**Decisions, checked:** room state under `<state>/control/rooms` is right — an existing deny
guards the log, and `verify:rooms-offline` still checks it by name, which is what change 6's
"a location is not a rule" demands. Seats under `<state>/rooms/<room>/<bot>` with persona copies,
`ROOM.md`, `NOTES.md` and **no `.mcp.json`** make the `none` grant structural, not configured.
Per-seat literal deny lists in both layers, with the 8-room cap honoring the bwrap-argument rule.
Claude-only membership is the honest consequence of codex-bots' single instance-wide profile.
Handoff-class **by seat**, unknown/unreadable failing closed, is the correct generalization of
change 6. In-room Bot-to-Bot as round-1 handoffs (members only, ≤2, no files) is the depth-1
analogue — and the target's reply never returns to the sender at all, tighter than I4's tap. The
full reserve→restart→verify→release→verify discipline on every wake carries T15's bound into rooms
unchanged. Budget before every wake, rounds=2, ≤6 turns, and outside messages logged, all sound.

**R17 answers:**
1. **Restart on every wake.** "Only after outside contact" is a detection problem — the exact
   class change 3 removed — and both T22's bound and T15's rest on the unconditional restart. The
   cache loss is real but small (seat contexts are small, one run at a time). Keep it.
2. **No new deny on room notes from home chats** — and say why it is already not silent: the rooms
   root is outside a home Bot's working directories, so a home-chat read falls under
   `blockReadsOutsideWorkingDirectories` and asks. Put that sentence in R3.
3. **One run at a time.** Exact budgets, deterministic digests and simple recovery are worth more
   than latency with ≤4 members; worst case is bounded by the 10-minute timeout. Revisit with
   evidence, not now.
4. **No third wrap-up turn.** A wrap-up turn is a Bot-started turn whose entire input is sibling
   text — maximum injection surface, zero new owner input — and it breaks "rounds=2" as a stated
   bound. The owner writing again is the human floor.

## Required changes

1. **One consumer per thread, affirmatively.** The handoff worker keys Bots by `homeThreadId`, so
   seat threads are skipped today only by accident. Seat replies contain exactly the block grammar
   it scans for: state and test that the worker never parses blocks from (or counts runs in) a
   thread under the rooms root — the room host owns seats, the worker owns home threads, and a
   thread neither can claim is unattributed automatic work. Otherwise a seat block could get a
   parallel handoffs lifecycle (tap card, pair rule) beside the room's.
2. **Room and Bot deletes sweep seat transcripts.** Seats mint Claude project dirs and T3 logs
   full of room content. `DELETE /v1/rooms/:slug` and the Bot delete must sweep them the way a Bot
   folder delete does (the `transcripts.mjs` machinery, resweeps included), and until swept they
   stay in every deny plan as leftovers. R2/R11 are silent on this today.
3. **Budget fails closed.** Spent is summed from T3 usage records: an unreadable record or store
   must pause the room, never read as zero; and since run-finished events already carry tokens,
   accumulate them in `state.json` so record lag can't under-count a wake check. Test both. Add as
   the budget's clause to I12.
4. **The /proc gap in T17/T16.** Same-UID `/proc/<pid>/{environ,cwd,fd/*}` traverses another
   process's namespace and can bypass mount-based denies if the sandbox shares the PID namespace.
   Not new to rooms, but T17 claims "None known": add a `verify:rooms-offline` check that a seat's
   sandboxed shell cannot read another live session's `/proc` entry (or sees no such PID), or
   record the residual honestly in T17.

## Optional

5. Seats join the tempIsolation-style cap accounting; readiness names it when seat denies would
   exceed the cap.
6. Log lead reassignment as a room `event` ("<Bot> is now the lead"), not silently.
7. Mark the digest's 16k cut inside the envelope ("earlier replies shortened") so a member knows
   context was trimmed.
8. Cap `NOTES.md` (512 KiB, as the memory PUT does) so a seat can't grow it without bound.

## Checked and fine

The lead's reply cannot carry private memory (its seat loads none; the residual is what the owner
typed, named in T16). The log as an injection channel is bounded: PeerMarkdown's subset in the
feed, `peerText` into digests, owner lines only from POSTed owner messages. I9–I14 are the right
invariants and each is testable. Mentions (owner-only routing, lookalikes, plain-text render),
R11's scopes (budget raises are `admin`, so phones can't; stop at `limits` only narrows), reasons
on every refusal, and the e2e list — the injection run and the planted-rule check included — all
stand.
