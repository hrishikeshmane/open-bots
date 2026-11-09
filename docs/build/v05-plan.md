# v0.5 plan: Together

*Fable, 2026-10-18. Inputs: PLAN.md, v04-plan.md, handoffs-rooms.md (phase 1 shipped; Rooms
deferred), the as-built r2 (APPROVE), research 15, 18, 19, 20.*

> **2026-11-09:** v0.5.0 shipped on 2026-10-19 (`1052f61`) with I1 (Rooms), I3 (the routine week
> and catch-up runs) and I4 (knowledge files, SSH signatures and the Mausbot importer). I2 (the
> public link) and I5 (macOS) moved to v06-plan.md, and neither shipped there: remote access still
> refuses Funnel (`remoteCli.mjs`), and v07-plan.md §1 tracks the Mac as a host. Voice and a Bot's
> own computer, deferred in §2, shipped in the 0.6.0 alphas. v07-plan.md is the current plan; its
> direction replaces D4's approval-first posture.

**Verdict: v0.5 is "Together" — Rooms on the shipped handoffs is the spine, the public link turns
one URL into a truly-anywhere URL, and the routine calendar, catch-up runs and the sharing finish
are small wins on rails we already built; voice, the per-Bot browser and Codex apps wait on
upstream, a key broker, or hardware we don't have.**

## 1. The five items

### I1 — Rooms, smallest safe phase (the spine)

- **Why now.** Handoffs phase 1 shipped, measured and approved as built; Rooms is the owner's
  long-term vision and the biggest parity gap left (research 18 #6; Mausbot's Groups). The design
  exists: handoffs-rooms.md §3.
- **Reuse.** T3 unmodified: a project per (room, Bot) for enforced folder isolation,
  `message.dispatch`, `run.interrupt{holdQueue}`. Ours, shipped: the handoff envelope, ledger,
  clean-start delivery, rules-answerer skip, limits worker, the Bot-folder generator (member
  folders are the same code plus extra read-denies), the committed `RoomSpec`/`RoomState`.
- **Smallest safe phase.** One owner, ≤4 members, one room view. The lead answers unmentioned
  messages; `@mentions` wake members; rounds = 2; `NO_REPLY` passes; Bot-to-Bot inside a room is a
  handoff (membership is the pair consent). Room grant **`none` only** (decides HLD Q5). No room
  routines, no other humans, no bridges.
- **Safety.** Member folders load persona + room memory only; private memory, other Bots and other
  rooms are read-denied in generated config and the sandbox; the router is the log's single writer;
  every member run is handoff-class (Allow once / Deny only, drafts for sends); a daily token
  budget pauses the room; Stop room interrupts everything; Bot-written `@mentions` never route.
- **Accept.** Real-Claude isolation verify (a member's read of `bots/` refused); e2e: lead,
  two-mention, `NO_REPLY`, budget pause, Stop room, the injection run (a quoted page's mention
  doesn't route; no planted rule answers a member card); shots at 1440 and 390; a room is one feed,
  no new chrome.
- **Effort.** L: 10–14 days, including a one-round design delta (r1 approved phase 1 only) and a
  security round.

### I2 — The public link: Tailscale Funnel behind our front door

- **Why now.** v0.4 shipped the prerequisite, the single-origin router; this is the small half of
  research 20 option 2. "Open a URL on any phone, no app" is the last install gap against Mausbot's
  managed tunnel — and ours keeps TLS ending on our machine.
- **Reuse.** All shipped: router, gate and its canonicalization tests, device tokens and scopes,
  serverGuard, pairing QR, the Funnel/Serve watchdog. T3 untouched.
- **Smallest safe phase.** Opt-in `openbots remote enable --public`, off by default. One Funnel
  port to the front door. An entry cookie (`__Host-`, Secure, HttpOnly, SameSite=Strict) set at
  phone claim, revoked with the device; without it the origin serves only the pair page and the
  claim route. Wrong-try counting per code, so a stranger can't void pairing. The watchdog flips:
  Funnel allowed on the front-door port only.
- **Safety.** The cookie only admits; authority stays with bearer tokens; gate, scopes, owner check
  and drift watchdog unchanged. Docs name the CT-log exposure and say: on a managed work machine,
  ask first.
- **Accept.** `docs/hld/public-link.md`, a Fable round, **two** security rounds; fake-Funnel e2e;
  cookieless requests reach nothing else (completeness test over every route); revoke kills the
  cookie; a real-iPhone Home Screen check; the Serve path unchanged.
- **Effort.** M: 5–7 days plus reviews. **Gated on D1.**

### I3 — Routine calendar and catch-up runs

- **Why now.** The single most-praised Mausbot feature ("crons on a calendar", research 19 move 3),
  and catch-up blunts "the computer was off" without a hosted cloud. Cheap: routines, proposals,
  caps and time zones all shipped.
- **Reuse.** T3 scheduled tasks and run receipts; bot-kit's routine model and next-run math; the
  limits worker for cap accounting.
- **Smallest safe phase.** A read-only week view inside the existing routines surface — no new
  navigation; tap a block → the routine. Catch-up: a per-routine "Catch up on start" toggle, **off
  by default**; on, a routine missed by >12 h runs once at launcher start; off, a quiet "missed
  while off" chip.
- **Safety.** No new powers: a standing per-routine opt-in, counted against the daily cap as
  automatic work, at most once per routine per start.
- **Accept.** Legible at 1440 and 390 with 20 routines; next three runs match T3's schedule; e2e
  for both toggle states.
- **Effort.** S–M: 3–4 days.

### I4 — Bot sharing: finish the loop

- **Why now.** Export/import shipped in F2; what's missing blocks real sharing. Sharing is the
  owner's vision, and Mausbot's 5k-star base is a safe on-ramp audience (research 19 move 5).
- **Reuse.** The F2 pipeline (validate, lint, install plan + planDigest, consent), bot-kit
  `lintSpec` and Integrity, the template machinery.
- **Smallest safe phase.** (a) Install bundled knowledge files (listed today, not installed);
  (b) verify SSH signatures, showing the GitHub identity in the preview; (c) outcome-framed
  template cards — what it does, when it runs, which apps, "nothing sends until you approve it";
  (d) a Mausbot/BotMRR team importer emitting a normal install plan → preview → consent. Bundled
  **skills stay out** (the Skill tool is denied; the plugin-only route is its own project).
- **Safety.** Unchanged by construction: every import lands paused, no grants, persona deny-write,
  lints shown; importers never bypass the one pipeline.
- **Accept.** A real Mausbot team imports to paused, grant-less Bots with an honest preview;
  signature shown or "unsigned" named; knowledge files installed with digests.
- **Effort.** S–M: 4–5 days.

### I5 — macOS bring-up (hardware-gated)

- **Why now.** The Mac mini is our own poster always-on machine (research 20 §5.7) and the copy is
  still gated on it.
- **Reuse.** T3 runs on macOS; launchd plist as a copied pattern (as M3 copied the systemd shape);
  the CLIs' macOS builds; the existing red-sandbox opt-out UI.
- **Smallest safe phase.** arm64 install + service + pairing on a real Mac. bubblewrap is
  Linux-only, so macOS v1 marks the sandbox honestly unavailable behind the existing explicit
  opt-out; a Seatbelt profile is a follow-up; the macOS fd-race backlog item stays documented.
- **Accept.** Fresh install on a real Mac mini; survives reboot; phone pairs; sandbox state shown
  truthfully; "Mac mini" enters the copy only when this passes.
- **Effort.** M: 3–5 days. **Gated on D2.**

## 2. Order and parallelism

| Week | Spine | Parallel |
|---|---|---|
| 1 | I1: member folders, router, isolation verify | I2 design doc + Fable round; I3 |
| 2 | I1: room view, budgets, Stop room | I2 build + security r1; I4 |
| 3 | I1: e2e, security round, merge | I2 security r2; I5 (if a Mac); QA, tag v0.5.0 |

Critical path is I1; I2–I4 are independent of it and of each other. 25–35 engineer-days; 2–3
calendar weeks at current parallel pace.

**Deferred:** voice (low for super users; OS dictation works; Chrome's speech API ships audio to
Google); per-Bot browser (needs the upstream isolated-tabs ask — draft ready, filing is the
owner's); Codex apps (blocked until a key broker or verified deny-read); chats-into-sidebar and
paced reveal (v0.4 reasons stand).

## 3. Owner decisions needed

1. **D1 — reverse "Funnel refused"?** *Recommend yes*: the entry cookie answers the recorded
   objection (public reach with no identity), TLS still ends on our machine, and it's opt-in, off
   by default, shipped only after the reviews above.
2. **D2 — get a Mac (mini) now?** *Recommend yes*: without hardware, macOS slips a third release.
3. **D3 — claim the npm name before v0.5.0?** *Recommend yes, now*: `openbots update` refuses
   registry updates until it's claimed.
4. **D4 — repo public at the v0.5.0 tag, with a dated "approval-first by default, sandboxed, no
   telemetry" page?** *Recommend yes*: the best-known open alternative just dropped that posture
   (research 19 move 4), and sharing lands far better public. Your identity, your call.

**Made now (Fable):** room grants `none` in v1; catch-up opt-in per routine, off by default; the
calendar is a view, not navigation; bundled skills out of sharing v1; voice and the browser stay
deferred.

## 4. Keeping the posture

Nothing in v0.5 adds authority: Rooms narrow what a member run may do; the public link adds an
extra check in front of unchanged gates; catch-up and sharing reuse existing consent paths.
Release criteria: every v0.4 safety invariant green, the Rooms isolation verify on real Claude,
the public-link completeness test, and the quiet-UI counts unchanged at rest.
