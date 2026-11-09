# 27 — The strong differentiator: "Wide read, narrow write — on your machine" (2026-10-22)

*Built from research 26 (the 14-dossier landscape) by an arena of four independent candidates
(2× Opus, 2× Sonnet), an Opus cross-judge, and an adversarial interrogation of the winner by two
independent reviewers (Fable + Opus), whose findings reshaped this final pick (§4). Artifacts:
`~/opne-bots-dev/runs/dive-landscape/arena-diff/`. Legend: [C] primary, [R] reported, [I] inference.*

> **2026-11-09:** The owner's v0.7 direction (2026-11-08) supersedes this pick. Grok Bot's seamlessness is the bar, "approval-first, local custody" is no longer the pitch, and safety rules that cost seamlessness are loosened; see `docs/build/v07-plan.md`.

## 0. The pick

**OpenBots is the always-on AI team whose keys stay on your machine: Bots read and watch your
apps all day from your own computer on your own Claude or Codex plan, your credentials live in a
local vault the AI never sees, nothing leaves without your tap or a rule you made, and every exit
gets a receipt — with the whole claim published as a tested contract, in open code on an
unmodified upstream.**

README tagline paragraph:

> **AI teammates on your machine, with keys they can never touch.** OpenBots runs a team of Bots
> on your own computer and your own Claude or Codex plan. They connect to your apps, watch for
> what matters, and draft the reply or the ticket. Your passwords stay in a local vault the AI
> never sees. Nothing leaves without your tap or a rule you made — deletes and payments always
> ask — and every exit gets a receipt you can read. Open source, on an unmodified upstream.

Every clause is falsifiable and maps to a test in the trust contract (§2). Scope notes the README
carries honestly: app grants are Claude Bots today (Codex Bots run without connectors); the vault
guarantee holds on sandboxed installs (Linux x64 prebuilt tools; an explicit opt-out exists and is
labelled).

**Why now.** Two movements crossed in October [C, research 26 §1]:
- The developer/OSS tier drifted to auto-approval (Claude Code's default, OpenMausBot's removed
  cards, Codync, Paperclip, GenTeam's `--dangerously-skip-permissions`), while the consumer
  leaders kept gates but took **custody**: Duet gates send/pay/sign/delete *in Anthropic's cloud*;
  Grok's tokens live on its backend; Hermes routes connectors through the Nous gateway; Rakazo
  Cloud holds users' tokens.
- So the scarce thing is not "asks first" (Duet says that too) and not "your own plan" (fully
  commoditized). It is the **stack on your own machine**: local vault + side-effect classes +
  gates you can inspect + receipts, in open code. Nobody ships that bundle; the pieces that exist
  elsewhere (Conch's taint re-ask, Talorys' payload binding, 1Password custody) each lack the rest.

The custody half of the tagline is true today (vault, classes, cards, sandbox, proxy — on
sandboxed installs); the watch and receipt clauses become true in the 90 days, and the README
paragraph goes live only when they do.

## 1. The arena

Four independent candidates, one brief; Opus cross-judge scores /30: **C1 "Wide read, narrow
write" 29 (base)**, C2 "custody + consent" 26, C3 "leave it alone" 21, C4 "hand it your real
accounts" 20. Grafts folded in: C3's **unattended runs are read-only** (acting files a proposal
card with expiry = deny; simple form only — a proposal ends the run); C4+C2's **trust contract as
tests** (a plain-language page, a public conformance suite of injection scenarios, and a
`verify:trust` CI gate: vault never mounted, no `auth.json`/`.credentials.json` reads, no
base-URL env vars, no rule kind covers delete/sign/financial); C2's **Access strip** (per app:
which Bots hold which classes, last 30 days of calls, one-tap Revoke); and — restored on the
reviewers' insistence — C4's **week-one Google OAuth client wizard**, without which the "wide
read" half has never run against a real account.

The candidates converged on the shape. The brief primed them with the owner's approval-first
principle, so convergence is weak evidence on its own (interrogation finding); what it does show
is that no candidate found a stronger positioning *within the owner's principles*.

## 2. The three features that make it real

**F1. Second-look gates (taint-after-read + payload binding) — M, ~3–4 weeks with a design round.**
After a run reads untrusted content, saved **destination and web-host** rules stop auto-answering
for the rest of that run; the card says why ("Asked again because this chat read a web page") and
"Your saved rule is unchanged". Taint's source of truth is Claude's own transcript (T3's record is
a bounded window), scanned back to the last compaction, failing closed; event-routine runs are
tainted from the start; unknown = tainted; taint lasts until Fresh start. Delete, destructive and
financial already never take a rule — "sign" needs a new class before any copy uses the word.
Every Allow binds to the exact payload shown (Talorys); a changed target is refused and re-carded.
Ships measure-first: a shadow week records taint in the rule-use audit without enforcing.
*Scope honesty:* the week-1 spec inventories every egress channel (connector writes, browser
GET/POST, WebFetch, pushes, handoff envelopes) and marks each gated / logged / known-open; the
conformance suite includes a **GET-parameter exfiltration** scenario, not just a send scenario,
and the per-destination WebFetch gate (Rakazo #1694 style) is in scope — fetches are the exfil leg.

**F2. Receipts: "What left your machine" — M, ~3 weeks.**
One calm page per Bot: every action that left the box, with who approved it (you, or rule X) and
what the Bot had read just before (taint provenance); a Refused tab (proxy denies, never-class
attempts) with one-tap promote-to-rule (never-classes excluded); the Access strip. *Honest cost:*
the existing audit chains store hashes, not bodies — receipts need a new launcher store of
verbatim payloads (0600, Bot-unreadable, exportable), written at card time; taint events are
written to the chain in week 2 so provenance exists by week 4. This is the answer to the
lethal-trifecta objection: injection can't be made impossible; every exit can be visible and gated.

**F3. Standing watches on read-only connectors — M, ~2 weeks.**
A watch polls one pinned, exact read-tool of an app the Bot holds a read grant for, with **no
model call**; model-free tests (new-items / changed in v1; "contains" and "flag if not by Y"
in v1.1); the model wakes
only on change, and output is a draft card, never an action. Watches carry active hours and sleep
near the plan window (official T3 limit signals, exact reset times). *Honest cost:* the events
pipeline is typed per app today, so this is new design, not just generalization; reuse
connectors-mcp's existing unattended mode (non-read calls become proposals) rather than building
a second proposal path. Evidence: eight products converged on watches; "notifies me whenever bands
announce shows nearby" (r/museagent, 87↑); it answers the loudest rival complaint (hidden "on a
break" caps, openai/codex#51540) and policy risk #1 (headless metering ~1.5–3×).

Together: F3 = wide read, F1 = narrow write, F2 = the proof — all launcher-side, T3 unmodified.

## 3. Why this is defensible (honestly)

**Not a time moat.** This repo is eight days old; Conch ships 16 alphas in 11 days. With
agent-swarm velocity on both sides, any single feature is copyable in weeks. The defence is:

1. **Structural direction.** Every funded rival's architecture or revenue points at custody they
   hold: Grok (tokens on its backend, one shared VM per user, a Partner Network just signed onto
   that contract), Duet (cloud VM; it gates send/pay/sign/delete, but your keys, memory and mail
   sit with the vendor — the "diary reported to police" story is structural), Hermes (the Nous
   gateway its Portal revenue needs, plus two Claude paths that both intermediate — the relay
   plugin rewrites bodies, and core now ships a direct OAuth provider storing session tokens),
   Rakazo (default-allow, OAuth reuse, a hosted Cloud that must hold tokens). For them, "keys
   never leave your machine" is not a feature; it is a different business.
2. **1Password doesn't close the gap.** The 10-22 1Password-for-Agents wave gives rivals a
   custody *story*, but 1Password custodies secrets — it doesn't class actions, gate them by
   side-effect, bind approvals to payloads, or produce receipts. The residual advantage is the
   bundle bound to the vault, and the README should say exactly that.
3. **Conch, credited accurately.** Conch already ships taint-after-read *and* no-Always-allow for
   serious steps — two of F1's three mechanisms. What it lacks is custody (it drives the owner's
   own `~/.claude`, beside their real credentials) and the rest of the stack (vault, classes,
   catalog with in-app OAuth, sandboxed browser feeding one ledger). Executor is MIT, so Conch
   could adopt it; our lead is kept by **publishing the tested contract first**, so any copy is
   measured against our suite, and by compounding on T3's velocity.
4. **Policy tailwind.** The architecture is the clearly-allowed lane (research 26 §5), and the
   contract makes that legible — valuable after a year of vendor whiplash, but a proof point, not
   the headline.

## 4. The interrogation (what it changed)

Two independent adversarial reviewers (Fable, Opus) attacked the draft; both returned **HOLDS
WITH CHANGES**, agreeing on the fatal findings. What changed in this final version:

- **The premise was re-based (both reviewers, blocking).** "Approval-first became scarce" conflated
  the dev-tool auto-drift with consumer gating — Duet, Gemini, Muse and Autopilot all gate serious
  classes, and the draft tagline's verbs were near-parity with Duet's launch copy. The headline
  moved to what Duet structurally can't say: *your machine, your keys, open code, receipts*.
  Consent quality is now the proof, not the claim.
- **The six-month moat was deleted (both, blocking).** The repo's own first commit (10-14)
  falsifies elapsed-time arguments. §3 now argues direction, bundle and publish-first, and keeps
  the Conch risk explicit.
- **The tagline was made falsifiable (Opus, blocking).** The old "nothing is sent … until you tap
  Allow" was false twice over: destination rules can send up to 20/day without a tap, and Codex
  Bots have no connectors at all. The new copy says "without your tap **or a rule you made**",
  drops "signed" (no mechanism exists yet), scopes app grants to Claude Bots, and scopes the vault
  guarantee to sandboxed installs.
- **"Already true today" was corrected (both).** Watches and receipts don't exist yet; the vault
  claim is conditional on the sandbox; the plan and §0 now say so, and the README paragraph waits
  for week 9.
- **The dropped OAuth-wizard graft was restored (both).** Zero real connected-app usage underpins
  the positioning today (the owner's install shows Gmail "not signed in"); week 1 now starts
  there, including the 7-day Google "Testing" token expiry.
- **Effort estimates were raised** (taint ~1 week → 3–4 weeks incl. the egress-channel inventory;
  receipts need a new verbatim store; watches are new design) and the exit-channel inventory plus
  a GET-exfil conformance scenario were added.
- **Owner-direction conflicts were removed from the stop list** (§6): computer use is the owner's
  recorded "biggest feature"; Channels (Slack first, Telegram back in) became the owner's "next
  big feature" on 10-22 evening; Bot sharing is recorded strategy. The stop list no longer
  reverses any of these; what still needs the owner's call is sequencing (§7).
- **Sequencing fixed against the private-alpha rule:** the conformance suite's *publication* moves
  next to the launch security round (the before-public items — device tokens, history re-squash —
  land first); the suite is built earlier but runs privately until then.
- **Honesty fixes:** convergence is no longer claimed as independent evidence; Conch is credited
  for two of three F1 mechanisms; "trust is the blocker" became "limits are the loudest complaint
  (copyable); trust incidents are the loudest scare (defensible)"; the Duet auto-mode/chat-gates
  conflation was fixed; `verify:trust` must also catch the live `executor-al2 keys.json readable`
  class of warning; the trademark check for the OpenBots mark and the Leka74/"OpenBot" collision
  get lead time, not a week-12 surprise.

## 5. The 90-day plan (one person, ~60% time; Channels runs as the owner's parallel track)

| Wk | Work | Done when |
|---|---|---|
| 1 | Google OAuth client wizard + connector health row; the approval contract as a failing test spec **with the egress-channel inventory** (gated / logged / known-open per channel) | Gmail connected on the owner's install; test list committed |
| 2 | F1 shadow mode: taint recorded (transcript scan, fail-closed) into the rule-use audit, not enforced; taint events written to the chain | A week of real-use taint data starts |
| 3–4 | F1 enforce: destination + web-host rules suspended on taint; payload binding for rule answers and batch cards; per-destination WebFetch gate; "sign" classifier work or the word leaves the copy | e2e: injected email + saved rule → card; GET-exfil scenario blocked or logged |
| 5–6 | F2: the receipts store (verbatim payloads, 0600) + the page (Sent/Refused) + Access strip; dogfood on real accounts | Every outbound in the e2e suite appears once, with approver and provenance |
| 7–8 | F3: `watch` trigger kind (pinned exact tool, read grant required, model-free tests), active hours, plan-window sleep with exact reset times | A Gmail watch runs days with 0 model turns until a change |
| 9 | Unattended proposals with expiry (C3 graft); the brief's "what left" line; README paragraph goes live | Three catalog Bots gain a watch recipe |
| 10 | Launch copy on the tagline; claim-status table; 60-second demo (watch → draft → taint card → receipt); trademark/name check for D3 (incl. Leka74/OpenBot) | 3 strangers restate the pitch |
| 11 | The before-public security round (device tokens, history re-squash, T14) + external read of the approval contract; **then** publish the trust contract + conformance results | No P0/P1 open; contract public |
| 12 | npm name decided, publish, launch post titled with the tagline | Published |

Slack: weeks 6 and 12 absorb slips; cut deadline-watches first, never F1. If swarm velocity holds
(this quarter's evidence says it will), weeks compress — ship the contract, receipts and taint as
the first batch rather than stretching to fill the calendar.

## 6. The five things we stop doing

1. **Matching Grok Bot surface features one for one** (seasonal avatars, call-style voice, app
   languages, slide decks). Pages comes after day 90, on Receipts' read-only viewer.
2. **Widening multi-Bot autonomy**: no handoff chains, no `all` scope, no Bots spawning Bots, and
   no guests on the owner's login — *sharing stays on the roadmap* (owner strategy) but waits for
   a per-author-login design, since every guest-on-one-login pattern is the ToS line (Happy).
3. **The browser arms race that doesn't serve read-or-ledger**: no vault form-fill, no 1Password
   bridge, no Podman desktop this quarter. Computer use itself continues (owner's priority), and
   headful/human-paced work that keeps the *read* half viable is in scope.
4. **Growing the first-party catalog as a growth channel.** Breadth comes from the Executor
   catalog; a new catalog Bot ships only with a watch and a receipt.
5. **Weekly landscape swarms.** One monthly watch-list check (the policy pages, Conch, Rakazo,
   Hermes releases); build only when something touches the approval contract.

## 7. Owner calls this document needs

1. Sequencing of **Channels vs. this plan** — both are full tracks; which leads?
2. Sign-off that computer-use *expansion* (phase 3, form-fill) waits a quarter while the browser
   keeps feeding the ledger.
3. The **API-credit lane** for routines on Max (sanctioned, answers metering risk; needs a
   provider setting).
4. Publishing the conformance suite at week 11 (after the security round) vs. keeping it private
   until the public launch.
5. The name: the npm claim, the Leka74/"OpenBot" collision, and the deferred trademark check.

## 8. What would change our mind

- Duet or Hermes ships a local vault with consequence classes → the headline moves to the stack's
  openness (MIT + unmodified T3 + either CLI).
- Real usage shows owners blanket-allowing everything → the unattended read-only contract becomes
  the headline; chat gates become hygiene.
- Anthropic turns against SDK subscription use → the plan is unchanged; the README leads with
  Codex and the one-click provider move (which then needs Codex connector parity — today's gap).

## 9. Rejected positionings (arena, unanimous)

- **"Never burns your plan"** — highest love, copyable in a week; hygiene inside F3.
- **"You own your memory"** — the category norm (plain Markdown everywhere).
- **"Policy-safe by construction"** — true, abstract, hostage to vendor rewrites; a proof point.
- **"A computer for every Bot"** — the IP moat is gone (behavior-based blocking); BrowserOS neo
  and Hermes ship the same pitch.
