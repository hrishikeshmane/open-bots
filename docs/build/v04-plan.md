# v0.4 plan: Simplify

*Fable, 2026-10-17. Inputs: AGENTS.md, PLAN.md, research 18–21, simplify-v04.md, install-v04.md.
Plan of record for v0.4, pending the owner decisions in §4.*

> **2026-11-09:** v0.4.0 shipped on 2026-10-18 (`9ee2c14`); this file is the plan as written. M8
> (macOS) moved to v05-plan.md I5 and is now in v07-plan.md §1. v07-plan.md is the current plan and
> wins over the approval-first posture in §1 and §5. OpenBots never installs Claude Code or Codex,
> and Claude Bots use the owner's own Claude Code login, so M2's install commands,
> `claude auth login` and in-setup Bot sign-in are gone (docs/dev/provider-instances.md). Voice
> and a Bot's own computer, cut in §2, shipped in the 0.6.0 alphas.

**Owner direction (2026-10-17):** OpenBots is a general open-source tool for anyone, like T3 Code. No company-specific remote-access providers; the plan below carries none.

**Verdict: the direction is right, and the six studies agree more than they disagree. v0.4 should
ship a quieter product, a one-command install, and a one-URL phone path — nearly all of it from T3
pieces. The only genuinely new infrastructure is the release package and the single-origin router;
everything else is removal, folding, or a copy of something T3 already does.**

## 1. Thesis

v0.4 turns OpenBots from a cloned checkout with a crowded screen into a product: `npx openbots` on
an always-on machine (Mac mini, personal Linux box, or a remote server)
ends in one URL and a terminal QR; the phone opens one origin behind the gate, device scopes and
serverGuard we already reviewed; and the app at rest shows three surfaces — roster, chat, Bot
panel — with every pending decision docked where it cannot scroll away. We add almost no
capability: the release removes steps (first run 17 → 6) and chrome (desktop chat ~70 → ~33
elements), reuses T3's installer shape, probes, QR renderer and composer components, and sharpens
the contrast Mausbot just surrendered (doc 19): approval-first, sandboxed, no telemetry.

## 2. Scope

**In**
- UI simplification, simplify-v04 changes 1–9: quiet-at-rest, decision dock, turn folding, 3-step
  wizard, one-tap templates, six-section Settings. *The owner's core complaint; batch A is cheap.*
- `npx openbots`: release package, setup, always-on service, update/uninstall. *Our biggest gap
  against Mausbot's 4-question wizard (doc 19 §6.3 #1).*
- The anywhere URL: single-origin router, Tailscale Serve folded into setup, terminal QR, the
  T3-coexistence fix (doc 20 §7.5). *The router is the prerequisite for every provider — Funnel
  included — so build it once, now.*
- Hosts where no tunnel is allowed: SSH stays documented.
- Streaming: readiness for upstream #17270 — doc 21 option A only.
- Prebuilt sandbox tools with CI provenance. macOS bring-up when a Mac exists; it gates the "Mac
  mini" copy, not the code. The Mausbot items worth taking now (one-tap outcome-framed templates,
  in-setup Bot sign-in) ride the items above.

**Deferred**
- Funnel public link (doc 20 option 2): reverses a recorded refusal; owner decision plus design
  and security rounds. The router makes deferral free.
- Simplify change 10 (chats into the sidebar): reworks a just-shipped v0.3 surface; wait for usage.
- Paced word-by-word reveal (doc 21 B): pointless for Claude until #17270 lands — it would type
  out complete blocks late.
- Mausbot calendar, catch-up runs, scripted demo, team importer: additive; v0.4 is subtraction.

**Cut**
- T3 Connect and ngrok (doc 20: full scopes, third parties read content, can't serve us).
- T3's `--tailscale-serve` and `pair --tailscale`: they map the raw server around the gate with
  standard scopes (doc 20 §7.3). We take only the QR renderer.
- Streaming options C (a tee in the hardened path, throwaway) and D (redoes the hardening).
- Mic, Computer surfaces, "Idle", UI plumbing (simplify change 2).

**Reconciliations.** (a) Doc 20's "front door" and install-v04's "router" are one component; build
once, in M4. (b) Doc 19's five moves: #1 and #5 in, #2–#4 to launch. (c) Simplify §8's question on folding "Allowed once": fold (decided, §4);
rule-based allows never fold.

## 3. Milestones, in build order

Engineer-days, one builder, one review round included.

| # | Milestone | Effort | Parallel with |
|---|---|---|---|
| M0 | Spikes: prebuilt bwrap on 4 distros, AL2 unit + reboot, claude idle RSS | 2–3 | M1 |
| M1 | UI batch A: quiet at rest (simplify 1–4) | 4–5 | M0, M2 |
| M2 | Release package + `openbots setup` | 8–11 | M1, M3 |
| M3 | Always-on service | 4–5 | M2 tail |
| M4 | One origin + URL + terminal QR | 5–7 + 2 security rounds | M5 |
| M5 | UI batches B+C: dock, folding, wizard, one-tap Bot, Settings (simplify 5–9) | 10–14 (two builders halve it) | M4 |
| M6 | Streaming readiness | 0.5–1 | anything |
| M7 | Sandbox tools (CI build, provenance, setup download) | 3–4 | M4/M5 |
| M8 | macOS bring-up (gated on hardware) | 3–5 | M9 |
| M9 | update/uninstall, docs, fresh-install QA on 4 hosts, recount simplify §0 | 3–4 | — |

Critical path M2 → M4 → M9, ~16–22 days; ~3 calendar weeks at current pace.

- **M1 — quiet at rest.** Reuse: `RightPanelSheet`/`DiffPanelShell`, `ComposerControl` (copies),
  `empty.tsx` (have); patterns P1/P3/P11. No custom pieces. Accept: Bot panel closed by default,
  Bot routes only; nothing not-built on screen; "Asks first · No apps" in every chat header; home
  31 → ~12 elements; simplify §6 verified; shots retaken.
- **M2 — package and setup.** Reuse: pinned server, `t3 auth pairing`, provider probes, vendor
  install commands, `claude auth login`, install.sh shape and update/uninstall UX (copied: T3's
  service and update manage T3's own files and would collide with the user's T3). Custom:
  `scripts/pack.mjs` (the launcher imports TypeScript from the checkout at runtime; no artifact
  exists) and `openbots setup` (T3's wizard is browser-bound and Clerk-entangled). Accept:
  packaged launcher passes start/status/stop and the launcher suite on a scratch home; setup
  idempotent; npm name claimed; Set up needs no browser.
- **M3 — always-on.** Reuse: T3's unit/plist renderers and linger probes as copied patterns (T3's
  unit would overwrite the user's T3 service; AL2 has no user manager). Custom: `openbots run`,
  supervisor exit on repeated errors, log rotation. Accept: survives reboot on Ubuntu and AL2; a
  service-manager stop sticks; cron fallback restarts in ≤5 min.
- **M4 — one origin and the URL.** Reuse: T3's `renderTerminalQrCode` (~20-line copy) over the
  adapter's encoder; `t3 auth pairing create --scope` for the phone's narrow session; T3's
  one-origin, applied-for-you shape. Custom: the router on 127.0.0.1:4778 (`/v1/*` → launcher, T3
  paths → gate, rest → web) — T3's server proxies nothing and will never serve our launcher
  (doc 20 §3). Includes the coexistence fix: a mapping to 3773/3774 is a conflict, not drift.
  Accept: router dispatch matches the gate's canonicalization (adversarial path tests); gate,
  scopes, owner check, serverGuard and drift-watchdog tests unchanged and green; fresh tailnet →
  paired phone ≤10 min on real hardware; `openbots url` prints URL, QR and code.
- **M5 — decisions dock, everything folds.** Reuse: `ComposerBanner(Stack)` (copy),
  `ComposerPendingApproval*` and `PendingUserInputPanel` (adapted), `WorkLog.tsx` (copied in v0.1,
  never wired — use it), `summarizeToolGroup` via the adapter, `wizard.tsx` + `AnimatedHeight`
  (copy). Custom: our card labels; the composer stays usable during a decision (T3 locks it).
  Accept: at 390 and 1440 every pending approval shows target, Deny and Allow once without
  scrolling; Deny never in "⋯"; Enter never means Always-allow; first run is 6 steps; a template
  tile creates in one tap.
- **M6 — streaming.** Fixture test for the #17270 shape (stable item id, interrupted keeps text);
  duplicate guard in `chatView.ts` only if upstream ids mismatch. After the fix: `t3:bump` and the
  RC-04 recheck, no OpenBots code.

## 4. Decisions

**Made now (Fable):**
1. One origin for every remote provider; the three-origin path removed one release after v0.4.
2. UI batch A goes first — the felt complaint, and it needs no install work.
3. Fold "Allowed once" rows into the turn fold; rule allows, denies, failures and injection
   warnings never fold.
4. Defer change 10, Funnel, paced reveal, calendar/importer/demo (§2 reasons).
5. Prebuilt sandbox tools: yes — CI-built from pinned sources with provenance, still sha256-pinned
   and trialled by the launcher.
6. The first phone is never an owner device; setup creates the first Bot instead. "Always on" copy
   says what is true per host.

**Owner's call, with a recommendation each:**
1. **Reverse "Funnel refused"?** Recommend **yes in principle, build in v0.5**: the entry cookie
   answers the original objection (public reach with no identity), TLS still ends on our machine,
   and the router ships anyway. Design doc, Fable and security rounds first.
2. **#17270 (public repo).** Recommend one comment on the existing, maintainer-triaged issue with
   the FOUNDATION ask-3 draft — no new issue, no reopening the closed PR. It publishes under your
   identity; your call alone.
3. **Claim npm `openbots`** (unclaimed, measured) before M2 ships; and **a real Mac** for M8, or
   "Mac mini" comes out of the v0.4 copy.

## 5. Risks, and keeping the safety posture

Simplification moves cues; it may not weaken them. Binding invariants (simplify §6): a decision
stays visible until answered — docked, never folded, never auto-dismissed; Deny never in "⋯";
Always-allow names its exact scope in its label; "Asks first" in every chat header; a red sandbox
never only in Advanced; rule-driven actions and provenance never fold. Approvals, the sandbox, the
server-login guard, device scopes, the master token's local-only rule and the drift watchdog pass
through v0.4 unchanged — M4's review must show the router adds dispatch, not authority.

| Risk | Mitigation |
|---|---|
| Router dispatch diverges from the gate's canonicalization | adversarial path tests; two security rounds; the gate re-checks everything behind it |
| Packaged bundle drifts from sources | the bundle is a build artifact of the same sources; the launcher suite runs against both in CI |
| Verify suites assume a checkout | run `verify:bots-offline` and `verify:mcp-pins` against the packaged install in M9 |
| The UI diet hides a safety cue | the invariants above as explicit QA checks, plus no-scroll tests at 390/1440 |
| Mausbot's trap: clean demo, crowded app | M9 recounts simplify §0 on the real app at rest; the counts are release criteria |

## 6. What to measure

- **Time to first reply:** `npx openbots` → first reply <10 min, ≤6 prompts (clean Ubuntu);
  phone-off-Wi-Fi reply <12 min total. Timed per step in M9 against install §2.1.
- **Steps:** first run 17 → 6; nothing-to-phone 23 → ≤8; pairing ≤2 actions after the QR.
- **Elements per screen:** simplify §0 recount after M5 on retaken shots — chat+approval ~70 → ~33,
  home 31 → 12, Get ready ~55 → ~8, Settings ≤10 rows per section.
- **Always-on:** survives reboot with zero commands; idle RSS ≤650 MB; routines missed across one
  patch reboot.
- **Safety:** the §5 invariant checklist green; approval behaviour unchanged — no "easier yes".
