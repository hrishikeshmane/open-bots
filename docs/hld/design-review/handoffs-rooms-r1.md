# Fable design review: Handoffs, then Rooms, round 1 (2026-10-16)

Reviewed: `docs/hld/handoffs-rooms.md` at `a36ef72` (branch `design/handoffs-rooms`, from build/v1
`3824b8d`), against FOUNDATION §11 (especially §11c and §11k), `docs/hld/saved-rules.md` §16 and my
round-1 review of it, research 15 §4, research 18 §5 item 8, and the committed
`packages/bot-kit/src/domain/room.ts`. I independently re-checked four load-bearing claims:

- **The ws.ts provenance claim is right, and slightly stronger than stated.** The client dispatch
  handler forces `createdBy: "user"` and passes `creationSource` through
  (`vendor/t3code/apps/server/src/ws.ts:1840-1850`,
  `withCreationProvenance(command, { createdBy: "user", creationSource: "creationSource" in command ? command.creationSource : "web" })`),
  and `"server"` is a legal `OrchestrationV2CreationSource` literal (`orchestrationV2.ts:79-85`).
  So the worker's dispatch works as designed — and so would the same fields from **any** paired
  client, which is exactly why §2.12's "the ledger, never the text or `senderThreadId`, decides
  provenance" must stay absolute. The design has this right.
- **The fresh-session guarantee fails in the design's own queue path.** `restartIdleSession`
  detaches sessions only while the thread is quiet (`packages/t3-adapter/src/bots.ts:249-273`,
  `sessionRestartPlan` returns `busy` otherwise), and §2.4 step 2 falls back to `dispatchMode:
  "queue"` "if a run started in the meantime". A queued turn runs in the **intervening run's
  provider session** — the one the owner may just have granted "Allow this session" in — not the
  restarted one. Session allows raise no card, so no answerer-side skip can catch this. Required
  change 1.
- **The rules answerer has no run-origin skip today.** `rulesAnswerer.mjs` checks liveness, the
  provider session and native links; `routineOfRun` feeds caps and pushes, not skipping. The
  handoff skip is new code, and it must fail closed (required change 6), the same posture as the
  broken-store rule.
- **Connector reads are cardless by exact-name allows** (`packages/bot-kit/src/connectors/access.ts`:
  "reads run without asking"), and `MEMORY.md`/`USER.md` enter a home-thread session at session
  start through the persona imports — **not as tool calls**. So "did this run read private data"
  is not detectable from turn items even in principle, and "did it call a connector" rests on turn
  items plus audit-log correlation whose false negative is an exfiltration. Required change 3
  removes the need to detect either.

No model call; nothing outside this worktree was touched.

**Verdict: APPROVE WITH CHANGES.** The architecture is right, and it is the right architecture for
a reason the doc proves: T3 erases client-side provenance (`ws.ts:1846`), so provenance must live
in a launcher ledger the Bots can't reach, with a nonce envelope as the model-facing layer and the
ledger as the only UI-facing one. Blocks parsed from finished runs mean a handoff can never steer
or block a run; "handoff run" as a first-class run class (no saved rules, no session grant, no
edit grant, fresh session) is the correct generalization of the saved-rules machinery; refusals
always carry reasons; and Rooms deferring Bot-to-Bot to budgeted handoffs with member folders that
never load private memory closes the Hermes/Grok leak shape at the harness, not the prompt. The
changes below exist because the two hard guarantees the threat model leans on hardest — "its
provider session starts fresh" (I3) and "connector data never goes back without a tap" (I4) — are
currently assumed in exactly the paths where they fail: the queue race, and a detection problem
that cannot be solved (memory loads are invisible). None of this is a redesign; most of it is
subtraction.

## Required changes

1. **Fresh session is verified at delivery, never assumed (closes the queue race).** Deliver only
   as `start` into the session the worker just created: restart, dispatch, then confirm the run T3
   starts for the worker's message id reports the post-restart `providerSessionId`. If a run
   intervened between restart and dispatch, do not fall back to `queue` — wait for idle and
   restart again (the record stays `queued`, the card says "Inbox Concierge is busy"). If the
   confirmation ever fails, interrupt that run, mark the record `refused` with "couldn't start it
   fresh", and never deliver the answer. The same restart-verify-start applies to **answer**
   deliveries into the sender's thread (I3 says so; §2.6 should say it explicitly). Test: stage
   the race (owner message lands between restart and dispatch, grants a session allow in that
   run), and assert the handoff run's session is not that one.

2. **The session-allow drop is a gating measurement, not a §6 afterthought.** §6 lists "whether
   `restartIdleSession` drops every session allow on both CLIs" as a review prompt; it is the
   premise of T2's "none known" and must be proven before step 2 of the build, like the shell-rc
   pin was for command rules. Measure on real Claude: a session `addRules` Bash allow
   (`acceptForSession`, §11c) and an acceptEdits-mode turn, then detach, then the same call must
   card again — including whatever resume path T3 uses to carry the chat over. Control: without
   the detach the allow fires. Repeat for Codex's session-scoped approvals on `codex-bots`. If any
   allow survives, phase 1 does not ship until the worker has a counter (for example a settings
   variant or an upstream ask) — the whole of §2.8 rests on this.

3. **Every answer waits for the owner's tap in v1 (tightens I4; decides open question 1's second
   half).** Not only answers from runs that called a connector: `answer-awaiting-owner` becomes
   the only path to `answer-delivered`. Reasons: (a) private memory is in every home-thread
   session's context with no tool call to detect, so the connector condition misses T4's exact
   path; (b) turn-items-plus-audit-log correlation is fragile and its false negative is silent
   exfiltration; (c) with the tap, I4 becomes a trivial invariant ("no answer leaves without a
   tap") instead of a detection problem. Keep the connector detection as **card copy only**
   ("Inbox Concierge read Gmail while working on this"), where a false negative costs nothing.
   This also bounds T13: even a ruled, injected round trip never completes without the owner
   seeing the answer card. Pair rules never auto-return answers in v1; an `autoReturn` option can
   come back later with the detection proven. Give the held answer its own expiry and copy (24 h
   push, kept 7 days, like the send tap).

4. **Depth 1 in v1 (decides open question 3).** A handoff block in a handoff run or a result run
   is refused with "one Bot at a time for now" — only owner-rooted and routine-rooted runs may
   open a handoff. This kills the cheapest injection trick the design doesn't name: a task that
   asks B to *quote* a fenced block verbatim mints a new hop under B's name, with B's pair
   consents (the parser can't tell compliance from intent). It also deletes the hardest policy
   surface — path tracking, revisit rules, answer routing up a multi-leg chain — while keeping all
   of the user value (A asks B, B answers). Keep the `chain` record and the hop fields as the
   documented later shape; when chains return, quoted-block minting and rule-riding down an
   owner-rooted chain (T13) get their own threat rows and tests.

5. **The rule kind ships, but smaller (decides (d) and open question 7-adjacent).** Keep
   `handoff` rules in v1 — with change 3, a ruled handoff still puts the owner in the loop once
   per round trip, the cap and chips hold, and without rules the feature is paperwork. But:
   - **cut `scope: "all"` entirely** — routine-rooted chains always ask in v1, with no Settings
     override; a standing "my routines may wake other Bots unattended" is precisely the T13 shape
     and should wait for the effect ledger;
   - **bind the rule to Bot identity, not slug or name**: a deleted Bot's rules are revoked with
     it, and a later import that takes the same slug or display name never inherits consent
     (today's text leaves this open; `to`-resolution by display name makes it live);
   - the rule's row names both Bots with their avatars and the direction arrow, exact and
     monospace like every other rule row.

6. **Fail closed around the ledger, and the ledger joins every deny list.** The ledger is the only
   thing standing between "this run is ordinary" and "this run gets no rules, no session grant, no
   auto-answers". So: (a) `<state>/control/handoffs/` is named in the Read/Edit/Write denies and
   the sandbox `denyRead`/`denyWrite` (both `$HOME` spellings) and codex-bots' denies, like
   `<state>/rules/` — "it sits in launcher state" is a location, not a rule; verify it; (b) when
   the ledger does not parse, is not 0600, or the worker can't read it, the worker delivers
   nothing and readiness says why; (c) the rules answerer and the edit grant answer a card **only
   when a readable ledger affirmatively says its run is not a delivery** — unknown origin, no
   runId, no triggering message id, or a broken ledger all mean "answer nothing" for that Bot. The
   same for the limits worker's classification (an unclassifiable run counts as automatic work,
   not as the owner's).

7. **Envelope and card hygiene.**
   - **The owner approves exactly the bytes the receiver gets.** Stripping happens before the card
     renders: the card shows the post-strip task and context, and every stripped tag-shaped
     sequence renders as a visible placeholder ("⟦removed: tag-like text⟧"), never silently —
     otherwise the approved task and the delivered task can differ. Hidden characters are already
     refused at parse; render the task with `visibleRuleBytes`-style spelling anyway, as the rules
     pages do.
   - **Attribute values are closed.** `from`, `bot` and the other envelope attributes carry
     owner-controlled display names: escape or refuse `"`, `<`, `>` and newlines in them (the
     builder, with a test), so a crafted Bot name can't shape the tag.
   - **Rooms rotate the nonce per delivery, not per member thread.** A member sees its own
     envelope, so a per-thread `sessionNonce` is known to the model it is supposed to constrain;
     per-delivery nonces (as handoffs already do) cost nothing. And the stripper's name list must
     grow with the room tags (`room|roster|digest|from`) before any room delivery exists.

8. **Name the home-thread contamination as T14, and commit the side-thread direction (decides
   open question 2).** A delivered envelope's text persists in the receiver's home thread forever.
   Later owner-rooted runs — where saved rules **do** answer, session allows **are** offered and
   the edit grant lives — run with that attacker-reachable text in context. Two consequences the
   threat model must say out loud: (a) T2's residual is not "none known" — an instruction planted
   by a handoff can act in the *next owner-rooted run* under that run's rules and allows; (b)
   handoffs extend the untrusted-context class to Bots that have no web or connector reads of
   their own, which today have owner-only context. v1 accepts T14 with the §4.4 copy (it is the
   same class as any email the Bot reads), the first-handoff sheet says "what it sends stays in
   Inbox Concierge's chat", and the design commits to per-handoff side threads (item 7's
   infrastructure) as the v1.1 shape rather than "could make it cheap later". The E2E injection
   run should demonstrate T14 once, as documentation of the accepted residual.

**Should-fix (non-blocking):**
- **Worker backfill bound:** at startup the worker must not resurrect old blocks — only records
  already in the ledger resume; a block in a reply older than the feature's enablement (or a short
  window) is marked expired, never `awaiting-owner`.
- **Files:** regular files only (no directories, no device files), through the same `files.mjs`
  guards as inbox uploads — the design says "the files route's guards"; make "no directories" and
  the receiver-quota refusal reason explicit on the card.
- **Push privacy:** handoff pushes follow the existing privacy modes — the task text never appears
  in title-only mode.
- **T3's own web UI residual, named in §4:** there the envelope renders as a plain user message,
  and that UI can answer handoff-run cards past our withholding — the same documented owner-only
  residual as saved rules. Document, don't fix.
- **Rooms:** the owner typing directly into a member thread via T3's own UI bypasses the router
  and the log (the stitched view won't show it; the router's digest won't carry it). Name it; a
  router that notices foreign messages in member threads and logs them "(outside the room)" is
  enough.

## The envelope plus the ledger (b)

Sound, as a two-layer design, provided the layers are never confused:

- **The model layer (envelope) is soft and the design treats it as soft.** The receiving model
  sees `createdBy: "user"` whatever we do — the envelope with a per-delivery nonce and the
  stripped tag space is the best available framing, and the property tests (content can't close a
  tag, nonces don't repeat) are the right proofs. A persuasive `task` can still convince an honest
  model it speaks for the owner; the design correctly makes nothing load-bearing depend on the
  model believing the envelope: acting is cards, rules don't answer, the session is fresh.
- **Forging "from the user":** blocked at the only layer that matters — approvals and grants never
  come from text, and I3 strips the ambient ones. With changes 1-2 proven, I see no path.
- **Forging "from Bot X":** structural. Blocks are read only from assistant messages of finished
  runs in X's own home thread, so sender identity is where the text physically lives, not a field;
  a Bot can't dispatch into another thread (`T3_DENIED_TOOLS`, `SELF_DRIVING_TOOLS`, re-asserted
  by every ensure, verified in §11); and the delivered message's id is minted and ledgered by the
  worker before the send, so nothing else can claim delivery status.
- **The UI layer (ledger) is hard and must stay the only source** — §2.12's "peer bubbles only for
  ledger-named message ids" is exactly right, including against a *typed* envelope-looking
  message. The residual is T3's own UI (should-fix above). One addition: since any paired client
  can send `creationSource: "server"` (verified above), bot-web must never style or trust that
  field either — assert it in the render tests.

## The injection chain (c)

Bounded enough for v1 **with changes 1-4**, and I would not adopt either blunt gate:

- **"Only from Bots without web access": no.** Web is not the injection source class — email,
  calendar invites, documents and other people's Slack messages inject identically through
  connector reads, and the flagship pair (Research Analyst → Inbox Concierge) has web on the
  sending side. It would be false comfort that costs the main use case.
- **"Only to Bots with no acting grants": no.** It guts the point of handing off (B drafts the
  email), and B's acting is already the most-gated surface in the product: a draft card with
  destination checks that fail closed, no rules, no session allows, no edit grant, a fresh
  session, and the card labelled "Asked during a handoff from Research Analyst".
- **Should connector reads in handoff runs ask: no (decides open question 4).** T3 gives no
  per-run permission change, and a restart into a restricted settings variant is a second Bot in
  disguise — real complexity for a bound change 3 already provides: data a handoff run reads can
  leave only as the answer (now always tapped), as files in `out/` (local), or through carded
  egress (WebFetch cards in handoff runs because rules and session allows don't answer there).
  Revisit only if T3 grows per-run permissions.

What remains after the changes is the honest residual: the owner taps Allow on a malicious card
that shows the attacker's task verbatim, and taps again on the answer. That is the product's
stated trust model ("read handoff cards like an email from a stranger"), and the cards give the
owner everything needed to refuse.

## Answers to the open questions (f)

1. **`reply: true` stays the default, and the answer always waits for the owner's tap** (required
   change 3). One-way notes would gut the loop; the tap keeps T3/T4 closed without detection
   heroics. The extra tap is one per round trip, on a card the owner wants to read anyway.
2. **Home thread for v1, side threads committed for v1.1** (required change 8). The side thread is
   the architecturally clean answer (no private history in context, fresh session by
   construction, no T14), and item 7's side-chat infrastructure makes it cheap soon; v1 takes the
   home thread for continuity, with T14 named and the fresh-session guarantee verified.
3. **Depth 1 in v1** (required change 4). The 4-hop design is the right later shape; it should
   return together with its own threat rows (quoted-block minting, rule-riding) and the policy
   table tests the doc already sketches.
4. **No, handoff connector reads don't ask** — see (c). The always-tapped answer is the bound.
5. **Rooms ship with `none` and `read` only.** `grants` puts a Bot's acting grants into a context
   where sibling text is attacker-reachable by design; member runs being handoff-class blunts it,
   but the smaller surface costs nothing in Rooms v1 and matches "room grants default to none".
   Reintroduce `grants` behind its own review with evidence it's missed.

## What's missing (g)

Beyond the required changes: T14 (change 8) and the rule consent transfer on slug reuse (change
5) are the two the threat model must gain. Smaller gaps, all named above: the ledger's deny-list
membership and fail-closed attribution (change 6), worker backfill resurrection, push privacy for
handoff pushes, the T3-own-UI surface, the Rooms direct-member-thread bypass, and the Rooms
per-thread nonce (change 7). Checked and fine: the block grammar and its refusal table (unknown
keys named, lookalikes refused, one block per reply, ledger-keyed idempotency); busy targets queue
and never steer; crash-safe idempotent delivery with pre-chosen message ids; Stop's cascade and
the deleted-Bot path; the caps table with reasons on every refusal (silent drops would have been a
FIX on their own); handoff runs counting as the receiver's automatic work; `always` refused from
phone scopes, matching saved rules; files copied, never shared by path; the §4.4 owner copy, which
is the best three sentences in the doc; and the Rooms mapping (router as single log writer,
`RoomMessage.author` only from the member thread read, mentions routing only for the owner,
materialized persona copies, I8's verify-on-real-Claude).

## The smallest safe phase 1 (e), build order and tests

Phase 1 ships: the strict block (files included — the guards exist and are proven); the ledger
and day file with deny-list membership and fail-closed readers; the worker with
restart-verify-start delivery and depth 1; one tap per handoff direction, plus `handoff` rules at
`owner-chains` only; every answer behind a tap; the caps, loop guards, pause and Stop; peer
bubbles and cards from the ledger only; Allow once/Deny-only cards in handoff runs with the
"during a handoff" line; the persona rule on both CLIs; the control routes with their phone
scopes. Deferred: chains past depth 1, `scope: "all"`, auto-returned answers, and all of Rooms.

Build order, each step with its tests:

1. **The gating measurements, before any worker exists:** the session-allow drop on both CLIs
   with controls (change 2), and the queue-race staging that proves the delivery discipline
   (change 1). If either fails, the design changes before the code does.
2. **bot-kit `handoffs/`:** parser, envelope builder/stripper (with the attribute escaping and
   visible placeholders), the depth-1 policy. The doc's §6 unit list stands, minus the multi-hop
   rows, plus: a block in a handoff/result run refused; the post-strip card bytes equal the
   delivered bytes.
3. **Launcher:** ledger store (deny lists, fail-closed, 0600, 30-day prune), worker
   (restart-verify-start, backfill bound, answer hold), the rule kind (identity-bound,
   owner-chains), routes, the answerer's affirmative-attribution skip, limits classification.
   Tests: the doc's §6 launcher list, plus ledger-tamper fail-closed, the identity/slug-reuse
   case, the unclassifiable-run-counts-as-automatic case.
4. **bot-web:** cards, peer bubbles, chips, Settings. The doc's render tests, plus: a message with
   `creationSource: "server"` but no ledger entry renders as the owner's.
5. **Persona rule, E2E, security review, merge.** The §6 E2E list stands with two edits: check 8
   adds the staged queue race, and every answer (not just the connector one) waits for the tap;
   add the T14 demonstration as documentation.

Rooms (phase 2) returns for its own review with: per-delivery nonces, the extended stripper, the
member-thread-bypass note, `none`/`read` grants only, and the member-folder isolation verify on
real Claude that §3.3 and I8 already promise.
