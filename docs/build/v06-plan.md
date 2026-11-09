# v0.6 plan: Out the door

*Fable, 2026-10-19. Inputs: PLAN.md, v04-plan.md, v05-plan.md, simplify-v04.md, research 15,
19, 20, 21, the v0.5 QA report (`runs/qa-v05`) and the v0.5 rooms security/design reviews
(`runs/{r-v05-rooms,d-v05-rooms,f-handoff-sidechats,r-handoff-fix}`). Status: awaiting the
owner's go.*

> **2026-11-09:** v0.6 shipped as the 0.6.0 alphas (alpha.1 on 2026-10-21 to alpha.13 on 10-29;
> `apps/openbots/package.json`). V5 shipped, V6 goes on with each bump (`t3-pin.json`), V3 became
> Channels (Slack in alpha.7, Telegram in alpha.8), and V4 moved to v07-plan.md §1. V1 and V2 are
> not built: `openbots update` still refuses the registry (`REGISTRY_REFUSAL` in `update.mjs`), and
> remote access refuses Funnel. From §4, a Bot's own computer, voice, event routines (polled
> GitHub, Linear and Sentry, no webhooks) and the Electron app (`apps/desktop`) shipped since.
> v07-plan.md is the current plan and wins where they conflict.

**Verdict: v0.6 is the release where OpenBots leaves this machine. Everything the strategy
needs next — people installing it, a URL that works from any network, the first non-web
surface — is blocked on owner decisions, not on engineering. So v0.6 is small code plus four
yeses: publish (npm + repo), the Funnel public link, a Telegram bridge, and the Mac. The code
we add is thin because every piece rides something already shipped and reviewed: the router,
the gate, the pack/update machinery, bot-kit's surface-agnostic core, and the notifier.**

v0.5.0 shipped Rooms, the calendar, the sharing finish; v0.5.1 closed the QA P3s. Nothing
from qa-v05 blocks: the open findings were copy and docs, fixed at 28dcf98c. The two carried
v0.5 items (I2 public link, I5 macOS) stay gated on D1 and D2 and move here unchanged.

## 1. The six items

### V1 — Go public: npm name, public repo, registry updates (gated on D3, D4)

- **Why now.** Sharing shipped in v0.5 but nobody can receive a Bot until the repo and
  package exist; `openbots update` still refuses the registry because the name is unclaimed;
  and research 19's lesson is that posture lands best stated publicly and dated. The repo
  already exists (hrishikeshmane/open-bots, private, one squashed commit, scrubbed).
- **T3 reuse.** None needed: `npm run pack --publishable`, the one-tree generalisation and
  the identifier scan all exist. New code is only `openbots update` accepting the registry
  once a verified publisher is configured (keep the sha256 path as the fallback).
- **Outcome.** Anyone runs `npx openbots` from the public registry and updates in place.
- **Measure.** Fresh `npx openbots` from the registry on a clean Ubuntu box to first reply
  <10 min; `openbots update` registry → health-check pass; identifier and secrets scan 0.
- **Risks and gates.** Supply-chain: publish only from the owner's npm account with 2FA and
  provenance; the launcher keeps refusing an update whose tarball fails the pin. A last
  pre-publish security pass (secrets, identifiers, history) and a license check (LICENSE
  holder + the OpenBots trademark check the owner deferred) are release gates. One review
  round on the update-path change.
- **Effort.** S code (1–2 days); the rest is owner actions.

### V2 — The public link: Funnel behind our front door (gated on D1; carried from v0.5)

- **Why now.** Unchanged from v05-plan I2: the router shipped in v0.4, the gate and scopes
  are reviewed, and "open a URL on any phone, no app" is the last install gap. Scope exactly
  as written there: opt-in `remote enable --public`, entry cookie set at claim, wrong-try
  counting, watchdog flips, authority stays with bearer tokens.
- **T3 reuse.** All shipped: router, gate and its canonicalization tests, device tokens and
  scopes, serverGuard, pairing QR, the Serve/Funnel watchdog. T3 untouched.
- **Outcome.** The owner opens their install from any phone on any network, no VPN app.
- **Measure.** Pair from a phone on cellular ≤2 actions after the QR; the completeness test:
  cookieless requests reach only the pair page and claim route; revoke kills the cookie.
- **Risks and gates.** Public exposure and CT logs — docs name both. Gates: a design doc
  (`docs/hld/public-link.md`), one Fable round, **two** security rounds, fake-Funnel e2e, a
  real-phone check. Note: Funnel is blocked on the AL2 dev desktop, so the live check needs
  the Mac (D2) or another personal machine; the fake-Funnel e2e carries the rest.
- **Effort.** M: 5–7 days plus reviews.

### V3 — Telegram bridge, smallest safe phase (gated on new D5)

> **Dropped (owner, 2026-10-22 morning), then REVERSED the same evening:** Telegram returns as part of "Channels" (Slack first, then Telegram and WhatsApp; docs/hld/channels.md). This V3 sketch is superseded by that design.

- **Why now.** The strategy names Telegram as the first non-web surface, and bot-kit was
  built surface-agnostic for exactly this. It also covers the network the public link can't:
  long polling is plain outbound HTTPS to api.telegram.org, so it works where Serve and
  Funnel are blocked (like this dev desktop) and needs no ingress at all.
- **T3 reuse.** T3 unmodified. Ours, shipped: the adapter's `watchShell` (the push notifier's
  long-lived watcher), the launcher's T3 session and serverGuard for sends, bot-kit's chat
  and roster derivations, the envelope hygiene and safe-subset renderer from handoffs, the
  SSRF-guarded sender shape from notify. New: one `src/telegram/` worker in the launcher
  (long poll, one owner chat id, pinned to the Bot by command) and a Settings › Phone row.
- **Smallest safe phase.** Read and talk only: needs-you notifications with a deep link, and
  the owner messaging a Bot's home chat from Telegram ("/bot chief: what's today?"). **No
  approvals from Telegram** — a card still takes a tap in the app; the notification says so.
  Off by default, one Telegram account (the owner's, verified by chat id at pairing), per-Bot
  mute reuses `mutedBots`, privacy mode like ntfy's (summary / title-only).
- **Outcome.** The owner chats with their Bots from Telegram and gets needs-you pings there,
  while every approval still happens in the app.
- **Measure.** Round trip (Telegram message → Bot reply in Telegram) <15 s on the fake
  provider; zero approval-answering paths from the bridge (a route-completeness test like
  phase C's); a stranger's chat id gets silence, not an error.
- **Risks and gates.** Chat content transits Telegram's servers — a loud opt-in and honest
  docs (this is the one item that bends "no third parties read content", hence D5). A
  hijacked Telegram account can talk to Bots but can approve nothing. Gates: a short design
  doc, one Fable round, two security rounds (new egress + new inbound text path: Telegram
  text is untrusted input to the home chat, same hygiene as handoff envelopes), e2e on a stub
  Telegram API.
- **Effort.** M–L: 7–10 days including reviews.

### V4 — macOS bring-up (gated on D2; carried from v0.5)

- Unchanged from v05-plan I5: arm64 install + service (launchd plist as a copied pattern) +
  pairing on a real Mac; the sandbox marked honestly unavailable behind the existing opt-out;
  Seatbelt is a follow-up.
- **T3 reuse.** T3 runs on macOS; the CLIs' macOS builds; the existing red-sandbox opt-out UI.
- **Outcome.** A Mac mini is a real always-on home, and the "Mac mini" copy becomes true.
- **Measure.** Fresh install on the Mac; survives reboot; phone pairs; sandbox state truthful.
- **Risks and gates.** The macOS fd-race and case-insensitive-deny backlog items get measured
  (not necessarily fixed) during bring-up; QA on the hardware; one review round.
- **Effort.** M: 3–5 days once a Mac exists. Also unblocks V2's live check.

### V5 — Codex honesty: usage shown, instant failures carded

- **Why now.** Two shipped honesty gaps, both cheap: the details pane says "tokens not
  reported" for Codex Bots, and a Codex turn that fails at once on a bad model id may show
  the owner nothing (the gpt-6-luna observation in PLAN.md, still unverified).
- **T3 reuse.** T3's thread record and usage summary through the adapter's existing
  `usage.ts`; the shipped `modelUnavailable` card and `botModelProblem` path.
- **Outcome.** A Codex Bot's panel shows real token counts, and a run that dies on its model
  shows a plain card with a one-click switch instead of silence.
- **Measure.** One real Codex turn's tokens visible in the pane; the instant-fail repro (one
  real turn on a bad model id, when real turns are allowed) shows a card, never silence.
- **Risks and gates.** Low; one review round; at most 2 tiny real Codex turns.
- **Effort.** S: 2–3 days. Unblocked — can start now.

### V6 — Ride T3: bump the pin, streaming recheck

- **Why now.** T3 lands ~50 commits a day and the pin ages; riding its velocity is the
  strategy's first line. Upstream #17270 (Claude streaming) may have moved; v0.4's M6
  readiness fixture is in place.
- **T3 reuse.** The whole point: `npm run t3:bump`, the adapter absorbs the diff, then every
  offline verify (`verify:bots-offline`, `verify:codex-bots-offline`, `verify:mcp-pins`,
  `t3Tools` classification for new tools).
- **Outcome.** OpenBots runs the newest pinned server, and if #17270 landed, Claude replies
  stream with no OpenBots code changes.
- **Measure.** All verifies green on the new pin; the #17270 fixture test against the new
  shape; the RC-04 recheck if streaming landed.
- **Risks and gates.** A bump can add tools or change settings semantics — the test suite
  fails closed on unclassified tools; one review round on the adapter diff.
- **Effort.** S–M per bump: 1–3 days. Unblocked — can start now.

## 2. Order and parallelism

| Week | Spine | Parallel |
|---|---|---|
| 1 | V2 design doc + Fable round | V5; V6 bump; V1 code + pre-publish scan; V3 design doc |
| 2 | V2 build + security r1 | V3 build; V4 (if a Mac); V1 owner actions (npm, trademark) |
| 3 | V2 security r2; V3 security rounds | QA pass, docs + shots refresh, tag v0.6.0, publish |

V5 and V6 are unblocked today and gate nothing. V2 and V3 are independent builds but share
the security-review lane, so stagger their rounds. Publish (V1's flip to public) is the last
act of the release, after QA. Total ~20–28 engineer-days, 2–3 calendar weeks at current pace.

## 3. Owner decisions

Blocking map: D1 → V2; D2 → V4 (and V2's live check); D3 + D4 → V1; D5 → V3. V5 and V6 need
no decision.

1. **D1 — reverse "Funnel refused"?** *Recommend yes.* The recorded objection was public
   reach with no identity; the entry cookie answers it, TLS still ends on our machine, it is
   opt-in and off by default, and it ships only after a design round and two security rounds.
2. **D2 — get a Mac (mini) now?** *Recommend yes.* It gates V4, V2's live check, and the
   product's own poster always-on machine; without it macOS slips a fourth release.
3. **D3 — claim npm `openbots` now?** *Recommend yes, immediately.* It was measured
   unclaimed; whoever claims it first can ship code to every future updating install. This is
   the cheapest, highest-leverage decision on the list.
4. **D4 — repo public at the v0.6.0 tag?** *Recommend yes.* Sharing (shipped) is dead weight
   while the repo is private; the posture page ("approval-first by default, sandboxed, no
   telemetry", dated) lands best with the publish. Precondition: the LICENSE holder and the
   OpenBots trademark check the owner deferred — do them in week 1, not at the tag.
5. **D5 (new) — allow the Telegram bridge?** *Answered no in the morning of 2026-10-22, then yes the same evening as part of Channels (Slack first).* *Recommend yes, with the stated limits.* It is
   the strategy's named next surface and the only path that works on networks where tunnels
   are blocked. It is also the first feature where chat content transits a third party, so:
   off by default, loud opt-in naming exactly that, per-Bot mute, title-only mode, and no
   approval ever answerable from Telegram in this phase. If the owner says no, V3 drops out
   and nothing else moves.

## 4. Not now

- Rooms phase 2 (more members, room grants beyond `none`, room routines, other humans):
  let v0.5 Rooms get real use first.
- Webhook routines and the GitHub/Linear/Sentry presets: real public ingress exists only
  after V2 ships; needs its own design and security rounds. First candidate for v0.7.
- Discord/Slack presence, the Electron app, the mobile app: after Telegram proves the
  bridge shape.
- The per-Bot browser (blocked on the upstream isolated-tabs ask), voice, Codex connectors
  (blocked on a key broker or verified deny-read), paced word-by-word reveal.
- Chats into the sidebar (simplify change 10) and memory hygiene: still waiting on usage.

## 5. Keeping the posture

Nothing in v0.6 adds authority to a Bot. V1 publishes code, not capability; V2 adds an entry
check in front of unchanged gates; V3 adds a read-and-talk surface where approvals are
structurally unreachable; V4 ports; V5 and V6 are honesty and maintenance. Release criteria:
every v0.4/v0.5 safety invariant green, the public-link completeness test, the Telegram
no-approval-path test, all offline verifies on the bumped pin, and the quiet-UI counts
unchanged at rest.
