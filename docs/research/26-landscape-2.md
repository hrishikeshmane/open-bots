# 26 — Always-on agents landscape, round 2 (2026-10-22)

*Research date 2026-10-22. Method: a 14-worker swarm, one dated dossier per product or cluster in
[`26-landscape-2/`](./26-landscape-2/) (every claim tagged **[C]** primary / **[R]** reported /
**[I]** inferred, with sources per dossier), two synthesis passes
([matrix](./26-landscape-2/_synthesis-matrix.md), [features](./26-landscape-2/_synthesis-features.md)),
arenas for the build sketches and the differentiator (artifacts in
`~/opne-bots-dev/runs/dive-landscape/`), and a Fable+Opus interrogation of the winner. Baselines:
research 11 (2026-10-14), 25 (2026-10-21). The differentiator is research
[27](./27-differentiator.md). OpenBots at 0.6.0-alpha.6.*

> **2026-11-09:** The owner's v0.7 direction (`docs/build/v07-plan.md`) replaces the approval-first fit used here and in the dossiers. Claude Bots now use the owner's own Claude Code login, not a dedicated sign-in (`docs/dev/provider-instances.md`). Claude Bots show Pages with T3's `html_render` through the T3 guard, so §4 item 4's "denied `html_render`" no longer holds (`docs/design/t3-tools-for-bots.md` §6).

## 0. TL;DR

1. **Anthropic closed the "no first-party Bot" gap: Claude Duet launched 2026-10-21** — cloud VM,
   iOS/Android/web, Opus 5.5 only, US Pro/Max waitlist, morning-brief-then-quiet, gates on
   send/pay/sign/delete with a hard never-list. It is cloud-only; the local lane stays ours. [C]
2. **The developer/OSS tier drifted to auto-approval (since mid-August; on all plans since late
   September).** Claude Code
   defaults to auto mode; cloud scheduled tasks run auto with all connectors; OpenMausBot removed
   its cards; Codync, Paperclip and gawkbot default to auto; GenTeam's local daemon runs the CLIs
   with every check off. The consumer leaders still gate serious classes (Duet asks before
   send/pay/sign/delete; Gemini confirms sends/buys; Muse has Sentinel cards). What became scarce
   is the full stack *on your own machine*: local credential custody + classes + gates + receipts. [C]
3. **The middle layer commoditized.** Bots + forever-chat + routines + file memory + cards is now
   the shared shape of Hermes v0.22 Bot Mode ($90M, 256k★), Rakazo (+157★/day, Cloud launched),
   Conch (the polished one-author twin), Happy, and 15+ new wrappers since 09-22. "BYO CLI
   subscription" is fully commoditized; account *pooling* (OtoDock, 5dive, instar) crossed the
   ToS line we publicly don't. [C]
4. **Policy: our architecture is still clearly allowed.** Anthropic's carve-out ("end user signing
   in to the unmodified Claude Code binary with their own subscription") is word-for-word
   unchanged; no enforcement against any unmodified-CLI spawner was found. The real risks are
   economic: headless/SDK turns meter at ~1.5–3× interactive (community measurements), and the
   OpenAI Pro-200 allowance halves 2026-10-30 (old allowance runs "through October 29" [C]; the
   20×→10× figure is from OpenAI's head of Codex on X, not a policy page [R]). [C/R]
5. **A residential IP is no longer a moat.** Cloudflare classifies browser-use agents by
   behavior, not IP [C]; users suspect the 09-15 defaults, and the fingerprint point comes from
   the Fortress builders [R]. Amazon, Yelp, Delta, eBay, JPMorgan and Schwab block or ban agents.
   Users still build home-IP tunnels for Muse, so it helps — but headful, human-paced browsing is
   what matters now. Research 11 §8.8 is revised accordingly. [C/R]
6. **Credential custody is the new battleground.** 1Password for Agents launched across the field
   on 10-22 (Grok, Muse rolling out; Duet, ChatGPT Work, dots "coming soon"). Nobody found in
   this sweep has an Executor-style local vault with per-Bot side-effect classes; that layer has
   not commoditized. [I]
7. **Grok Bot keeps the pace without the changelog:** Pages (living reports, 8.5k likes),
   the Partner Network, 1Password — all in the week its changelog went quiet. It is now bundled in
   the $30 X Subscription with an always-on 16 GB VM users already self-host CLIs on. Trust
   stumbles continue: secrets printed by `env`, pushes to revoked devices, Bots wiped by account
   unification. [C/R]
8. **What users reward everywhere:** visible cost/limits with exact reset times, source-cited
   answers, morning-brief-then-quiet, watch-don't-poll standing orders, memory you can see and
   restore, and "push me when it needs a human" on logins/CAPTCHAs. The top-12 build list (§3–4)
   is made of these. [C/R]
9. **The differentiator (research 27): "Wide read, narrow write" — re-weighted onto custody after
   interrogation.** Watch everything from your own machine; your keys stay in a local vault;
   nothing leaves without your tap or a rule you made; every exit gets a receipt, with the claim
   published as a tested contract. Four arena candidates converged on the shape (weak evidence
   alone — the brief primed them with the approval-first principle); two adversarial reviewers
   (Fable + Opus) then forced the custody re-weighting — see 27 §4. [I]
10. **Hardening:** much of what the dossiers suggested is already shipped (defaultMode pinned,
    Codex daemon off, revoked-device push cleanup). A short queue remains: per-destination fetch
    gate, proxy SNI/UDP checks, payload-bound approvals, untrusted-wrapped event bodies — and the
    **Leka74/"OpenBot" name collision** must be settled before the npm name (D3). [C]

## 1. What changed since research 11 (2026-10-14)

Full dated list: [_synthesis-matrix.md §A](./26-landscape-2/_synthesis-matrix.md) (36 bullets).
The ones that change decisions:

- **Anthropic** — Duet launched (10-21); Routines renamed "cloud scheduled tasks", runs start in
  auto mode, 100 runs/hour cap (corrects research 11's "no prompts"/"5–25 a day"); Claude app
  defaults to Auto on Pro/Max/Team (corrects "ask-first"); Max/Team got monthly API credits
  (10-07) usable "in third-party harnesses" — a sanctioned lane for routine traffic; interactive
  Claude Code defaults to auto mode (2.1.284). Mods can require a human decider (2.1.304).
  (claude-duet.md)
- **Grok Bot** — Pages (10-21), 1Password (10-22), Partner Network with plugin tiers (10-22), iOS
  1.17.0; marketplace templates unchanged (90 pages, installCount 0, no export/API). Sold inside
  X Subscription since 10-12. Memory truncation confirmed by staff ("the newest few thousand
  characters"). (grok-bot.md)
- **Meta Muse** — 10M+ setups/6 weeks, ~25% daily; shopping is the top use; pricing concrete
  ($20/500M, $100/3B tokens/week); GhostShares leak (6,800 share links via passive DNS, fixed);
  Muse Spark Open 816B open-weight model with Apple (10-15); "Muse network" announced as strategy.
  Manus/Cue is independent again and now a competitor. (meta-muse.md)
- **Google** — Spark → **Task** (10-12/13), a Chat|Task toggle; on AI Pro in 160+ countries since
  07-30 (corrects Ultra/US-only); remote cloud browser + local Chrome auto-browse with fallback;
  Jules parked; enterprise Gemini agent routes Claude too. (google.md)
- **Microsoft** — Scout → **Autopilot** (09-25), cloud, private preview, Copilot Credits;
  Microsoft is a de-facto OpenClaw co-maintainer (~376 merged PRs by the Agent 365 engineering
  VP, the Autopilot CVP and a third engineer); Cowork GA + consumer
  preview + a third PromptArmor exploit; Defender now detects 60 local agent types incl. Claude
  Code and Codex. (microsoft.md)
- **OpenAI** — Dots shipped its mobile wave; hidden "on a break" caps anger users; 127 dot bugs
  filed in 10 days; Objective-See local 0-days acknowledged; SIWC now explicitly for open-source
  and locally hosted apps (hosted/paid must apply); `codex mcp-server` removed, app-server
  "experimental". (openai-dots.md)
- **OSS/wrappers** — Hermes v0.22 Bot Mode (same nouns as OpenBots) and its Claude paths: the
  official relay plugin rewrites bodies via `ANTHROPIC_BASE_URL`, **and** core ships a direct
  Anthropic OAuth provider storing session tokens — both are the intermediation Anthropic forbids;
  don't copy either. OpenClaw's update memory-wipes drive churn. Rakazo Cloud launched; its
  default-allow and OAuth reuse stand. OpenMausBot went Cloud-first and removed approval cards.
  Conch is the polished BYO-plan twin (taint-after-read, a plan-limit chip). (oss-a.md, oss-b.md,
  wrappers.md, policy.md)
- **Browser agents** — the blocking wave (behavior-based), 1Password-for-Agents, Anthropic's
  browser toolset API (Claude is trained on its tool names — worth an A/B against our `preview_*`
  names), Perplexity's red-team lessons for egress proxies (DNS pinning, SNI match, no UDP/raw
  IPs). (browser-agents.md, perplexity-genspark.md)
- **Startups** — Lindy price up to $49.99 (Trustpilot 1.9); Cue iOS shipped; Talorys set the
  approval-quality bar (payload-bound cards); Martin, Fleet, Locum effectively dead; Poke quiet
  post-acquisition; new: Tab, Wajo Fo, Underdog, Alter, Omnara. (startups.md)
- **Apple** — Siri AI shipped as beta (09-14, iOS 27); Full Disk Access tightening announced
  10-02 *because of* AI agents — the `chat.db` iMessage-bridge path is at risk; Safari 27 changed
  nothing for PWAs (our bet holds). (apple.md)

## 2. The comparison matrix

(Condensed; the full 22-row version with per-cell dossier traceability is
[_synthesis-matrix.md §B](./26-landscape-2/_synthesis-matrix.md).)

| Product | Runs where | Whose plan/model | Approvals | Connectors | Scheduling | Multi-agent | OSS | Price | Verdict |
|---|---|---|---|---|---|---|---|---|---|
| Grok Bot | Vendor cloud VM | X Sub; Grok/Opus | Auto Review + rules | Plugins; 1Password | ≥5 min, 8 event srcs | Groups 2–6 | N | $30–200 | The bar; bundling threat |
| Meta Muse | Meta VM/user | Meta models | Sentinel cards | CLI+SKILL, Plaid | Heartbeat, goals | Hidden workers | N | 0/$20/$100 | Consumer scale, not our buyer |
| Claude Duet | Anthropic VM | Pro/Max; Opus 5.5 | Gate send/pay/sign/delete | 6,000+ marketplace | Brief; every few h | Single | N | In Pro/Max (US) | Top first-party threat; cloud-only |
| Claude Code kit | Owner's machine | Owner's plan | **Auto default** | MCP, plugins, Mods | /loop, local+cloud tasks | Projects, subagents | partly | Pro/Max | Our substrate |
| OpenAI Dots | OpenAI cloud | Pro; GPT-6 Astra | Guardrails+Auto-review | Plugins, MCP Events | Self-wakes, events | One dot+hidden | N | $100–500 | Opaque caps; steal fixes |
| Gemini Task | Google VM + local Chrome | Google models | Confirms sends/buys | Workspace, MCP | Time/event conditions | None | N | AI Pro $19.99 | Default-placement threat |
| MS Autopilot | Tenant cloud | Copilot credits | 3 tiers; stricter unattended | M365, MCP | Work-hours heartbeat | 5 types | N | preview | Steal unattended profile |
| Perplexity Computer | Cloud→local Mac | Credits | "The one step that leaves" | Gmail/Slack/MCP | Automations, "flag if" | Subagents | partly | credits | Steal Automations + egress lessons |
| GenTeam CLI agents | **Local daemon → your CLI** | **Your CC/Codex plan** | **All checks OFF** | Account apps | Schedules, active hrs | @mention, claim | daemon MIT | free–$250 | Foil: bypasses permissions |
| Hermes Bot Mode | Local + Nous gateway | Portal/keys/relay | Patterns + LLM auto | Nous-hosted | Self-healing cron | Rooms 2–6 | Y MIT | free | Same nouns; top OSS threat |
| Rakazo | Local/Docker; Cloud | Pi; **Claude OAuth reuse** | **Default allow**; fetch gate | MCP, host OAuth | Routines, watches | Fleet tools | Y Apache | free/credits | Fastest OSS; weak on ToS |
| OpenMausBot | Local + Cloud | Your CLI plans | **Full access default** | App events, Composio | Cron calendar | Rooms, CoS | Y | free/$15+ | Our buyer; left approvals |
| Conch | Owner's box | Own CC/Codex | 4 modes; **taint re-ask** | Off/Read/Write gallery | Routines, check-ins | loop guard | Y MIT | free | Polished twin; steal taint |
| BrowserOS neo | Local Chromium fork | Your CLI plan | **None** | open localhost MCP | ? | Tab groups | Y AGPL | free | Browser rival, no gates |
| Talorys | User's Cloudflare | Workers AI | **Payload-bound cards** | none | Reminders, routines | None | Y MIT | free | Steal snapshot binding |
| OtoDock | Docker self-host | **Pooled accounts** | Fail-closed | MCP catalog | Cron, end-of-turn checks | Departments | FSL | free–€199 | Steal checks; name the line we don't cross |
| **OpenBots today** | **Owner's box, pinned unmodified T3** | **Owner's CC/Codex, dedicated homes** | **Approval-first; 5 rule kinds; batch** | **Executor vault, 1,839 apps, class grants** | T3 routines, 48/day cap, polling events | Handoffs + Rooms ≤6 | MIT (private) | free (own plan) | — |

## 3. The strong features, ranked

Full 29-candidate pool with quotes, the scored table and the Have/Partial/Missing justifications
(checked against PLAN and code paths):
[_synthesis-features.md](./26-landscape-2/_synthesis-features.md). The four owner-dropped features
are excluded. (Note: Telegram was dropped on 10-22 morning but returned the same evening as part
of **Channels** — Slack first — which the owner declared the next big feature; Channels is the
owner's own track and deliberately not ranked here.) The ranked top of the table:

| # | Feature | Who has it / love | Fit | Effort (reuse) | OpenBots today |
|---|---|---|---|---|---|
| 1 | Plan-aware pacing (sleep near the window, reserve for chat, exact reset times, active hours) | 9 products; loudest complaint everywhere (codex#51540) | ++ | S–M (limits pause path) | Partial |
| 2 | Watch routines & standing orders (model-free check; wake on change; "flag if not by Y") | 8 products; r/museagent 87↑ | ++ | M (wave-4 events worker) | Partial |
| 3 | Memory history & Undo | 6 products; "the assistant forgot who it was" | ++ | S–M (launcher snapshots) | Missing |
| 4 | Pages that stay up to date | Grok Pages "killer", 8.5k likes | + | M (out/, Library viewer) | Partial |
| 5 | Memory hygiene (unattended runs append-only; rewrites = cards; size meter) | 7 products; Muse drift, Grok truncation pain | ++ | M (botsSettings rules) | Partial |
| 6 | Source chips on answers | Duet, Siri, Gemini; most-praised Siri detail | ++ | S–M (persona rule + replyBlocks) | Missing |
| 7 | "Needs you on this site" push (login/CAPTCHA → Take over) + Clear browser data | 5 products; HN 50142452 | ++ | S (gates → notifier; Sign out already wipes the profile) | Partial |
| 8 | Morning brief, then quiet (thumbs → memory, sources) | 6 products; "killer feature" | + | S–M (Look ahead) | Partial |
| 9 | Routine run history & recovery (trigger line, Diagnose, safe retry, one alert/streak) | 6 products; fan ask | ++ | S–M (task records, dialog) | Partial |
| 10 | Taint-after-read (rules stop auto-answering outbound after untrusted reads) | Conch, Apple, Autopilot; HN contract-signing incident | ++ | M (rules answerer; measure first) | Missing |
| 11 | Bring your memory (paste-a-prompt → USER.md diff) | 4 products; lock-in fear | ++ | S (Describe + import preview) | Partial |
| 12 | Backup/restore + pre-migration snapshots | 4 products; OpenClaw wipe churn | ++ | S–M (CLI tar + T3 DB copy) | Partial |

**Honourable mentions:** phone deep links/Shortcuts (iOS PWA limits; needs a send-only scope
review), headful browsing + per-site notes (measure block rates first), receipts & replay (pairs
with #10; the differentiator builds it), Rooms polish, an API-credit lane for routines (owner
call). **Launch copy, not build list** (research 25 §4): five of fans' top asks we already do
better — per-Bot usage, editable instructions, per-Bot isolation, model choice, and a web app
that runs on Linux.

**Downgraded from research 25:** Projects (no love, Codex-cloud leaves the sandbox), Apple apps
(FDA tightening targets the bridges), link cards (source chips are the better form), voice calls
(cloud speech; the local engine was dropped), slides/shared pages (GhostShares showed why).

**Hardening queue (small, not features):** per-destination fetch gate (Rakazo #1694 style); proxy
SNI-match + refuse UDP/raw IPs (Perplexity red team); approvals bound to the shown payload
(Talorys) extended to the rules answerer and batch cards; a test that delete, destructive and
financial never take a rule (they already don't — "sign" needs a new class first); stricter-only
floors on imports; wrap polled event bodies untrusted; a revoked-device
zero-push e2e; a hard-Stop e2e; verify the pinned Codex ignores first-session proxy settings.
Already shipped (verified in code): `permissions.defaultMode` pinned, bypass/auto disabled; Codex
`daemon_auto_start` off; device revoke removes push subscriptions; the proxy resolves DNS itself.

## 4. How we get the top 12 on our platform

Each sketch is the merge of two competing proposals (T3-reuse-first vs. best-experience) by an
arena judge who verified the load-bearing claims in code. Full sketches:
`~/opne-bots-dev/runs/dive-landscape/arena-build/MERGED-1-6.md` and `MERGED-7-12.md`.

In both halves the judge picked the reuse-first proposal as base for every feature (the
best-experience proposals repeatedly leaned on machinery that doesn't exist); combined estimate
**~62 builder-days** (pre-interrogation; research 27's review then raised taint to ~3–4 weeks,
found receipts need a new verbatim store, and called watches new design rather than a
generalization). Key factual corrections the arena surfaced: Clear-browser-data mostly exists
(Sign out wipes the profile, home, tmp and downloads, but only shows when signed in to a site);
`openbots update` never snapshots T3's
database (the real backup gap); taint detection must read Claude's own transcript, since T3's chat
record is a bounded per-run window; the events read gate must keep its exact tool-name allowlist
(a verb-derived "read" is the Rakazo bug); and saved `command` rules (cp/mv/rm) are a memory-write
hole that feature 5 must close.

1. **Plan-aware pacing (M, ~5d).** The launcher reads T3's usage windows (`server.getConfig`,
   `orchestration:read`) into a separate `planPause` slot in the limits worker; a plan pause lifts
   only after a fresh post-reset reading shows usage below the reserve. Every pause shows the exact
   reset time and zone; one push per pause; per-Bot active hours use the same pause path; the
   cadence floor is a hint in v1, not enforced. Owner messages are never paced; Bedrock/API-key
   logins exempt.
2. **Watch routines (M, ~8d).** A new `watch` trigger kind in the events worker polls one pinned,
   exact read-tool name of an app the Bot already has a read grant for; model-free tests
   (new / changed / contains / "by time Y"); fires the signed webhook routine, or push-only (no
   model run, no cap hit). v1 tests are new-items / changed; "contains" and the "by time Y"
   deadline are v1.1. "Test it now" and a "checked N · woke M" line. Creation is computer-only;
   web-page watches cut from v1. Open: tool names/types on a real connected account.
3. **Memory history & Undo (S–M, ~4d).** Content-addressed versions in `bots-state/<bot>/
   memory-history/` (Bot-unreadable): a snapshot before every owner save plus a 30-s stat poll;
   diff view; guarded restore (a restore is itself a version, waits for a quiet turn, records
   which thread wrote each change). Phones may restore (`memory` scope).
4. **Pages (M, ~6d).** A page is Markdown in `out/pages/` bound to an ordinary routine, rendered
   by the Library's Markdown viewer (HTML not rendered; T3's `HtmlRenderDocument` can't host Bot
   pages — it allows scripts and needs T3's denied `html_render`). The launcher records the
   last-good refresh so the Bot can't fake "Updated"; a quiet "Couldn't refresh" strip; Pin to
   Home via a top-level `pinnedPages` key; an optional saved edit rule scoped to that one file.
   Cut: HTML pages, dashboards, public links (GhostShares is the cautionary tale).
5. **Memory hygiene (M, ~6d).** In routine runs, a saved edit rule on a memory file answers only
   edits that purely append (checked against Claude's own edit record); anything else waits as a
   card — that pending card *is* the Proposed lane (no new store). A size meter shows what loads
   each chat; a detector alerts (never auto-reverts) when memory changed in a routine run without
   a card; and in routine runs a `command` rule whose path is a memory file never answers, with
   the edit-check grant refusing memory paths.
6. **Source chips (S, ~3d).** A persona rule ends answers with a `Sources:` block; a parser built
   on the `out/`-link parser renders chips — solid when the turn's own Read steps show the file
   was read, dashed when only claimed ("The Bot says it used this"); max 3 + "+N more".
7. **Human-check push (S, ~3d).** The browser host emits `needs_human` where it already refuses
   password/OTP fields, plus known CAPTCHA frames; one push per site per 30 min through the
   notifier, opening the Bot's Computer page; a "Waiting for you on <site>" roster state and chat
   line. Clear browser data mostly exists (Sign out wipes the profile); v1 shows it whenever the
   Computer is on. Cut: resume-on-hand-back (Take over is the resume).
8. **Morning brief, then quiet (S–M, ~5–6d).** Look ahead prompt v2 ends with an `openbots-brief`
   block (≤3 items, sources via #6). Thumbs with reason chips (Not this / Not this kind / Not
   now) append to `memory/brief.md` through the memory API — written by the owner's tap, never by
   the Bot; after three disliked briefs a one-time "go quiet" offer; existing routines get a
   one-time update offer, never a silent rewrite.
9. **Run history & recovery (M, ~5–6d).** History = the thread's runs filtered by
   `scheduledTaskId` (T3 keeps only last-run fields), plus fresh-chat routine threads; a
   "Triggered by" line; quiet runs fold into one line; a failed run gets Diagnose (a seeded,
   unsent side chat) or "Try again" only when it hadn't acted ("it already sent 1 email" links the
   run otherwise); one alert per failure streak via a streak key in the push log.
10. **Taint-after-read (the arena sketch: M, ~8d; the 27 interrogation raised it to ~3–4 weeks
    with an egress-channel inventory).** Measure first: a shadow week records `tainted` in the
    rule-use audit without enforcing. Source of truth is Claude's transcript, scanned in v1 from
    the session start (the compaction marker's format is unverified), failing closed at the scan
    cap; event-routine runs are tainted from the start. The arena sketch suspends `destination`
    rules only; research 27 deliberately widens it to `web-host` (fetches are the exfil leg). The
    card says
    "Asked again because this chat read …" with "Your saved rule is unchanged"; unknown = tainted;
    taint lasts until Fresh start. Known gap: memory laundering — #5 is the pair.
11. **Bring your memory (S, ~3d).** Copy a prompt into ChatGPT/Claude, paste the reply back,
    review per-line checkboxes ("Left out: looks private"; duplicates marked), saved as an append
    to USER.md through the memory API (@-import escape, hidden-text lint). No model turn;
    computer-only.
12. **Backup & restore (M, ~6d).** `openbots backup`/`restore`: tar over a fixed directory list
    plus a live copy of T3's database (T3's pattern — `NodeSqlite.backup` on a read-only handle —
    re-implemented, not imported); credentials excluded (apps sign in
    again); backups Bot-unreadable; restore refuses newer-version backups and symlinked archives
    and snapshots first. Automatic snapshots before update, reset, migrations and restore — taken
    at the *new* server version's first start, not at switch time (a declined restart would leave
    a stale snapshot). Update prints "Backed up your Bots first (42 MB)".

## 5. Threats and policy risks

Ranked threats (reasoning per dossier; full digest in _synthesis-matrix.md §C):

1. **Claude Duet / Anthropic** — first-party, same subscription; erodes the reason to subsidise
   third-party SDK traffic. Cloud-only and US-only keeps the local lane open.
2. **Hermes Bot Mode** — same nouns, $90M, huge distribution, free first-run model; its connector
   gateway and Claude intermediation are its structural weakness.
3. **Grok Bot bundling + velocity** — $30 with an always-on VM; four features a week.
4. **Rakazo** — fastest OSS, Cloud revenue, closing the safety gap; default-allow and OAuth reuse
   are its exposure.
5. **Gemini Task** — "good enough and already there" for every AI Pro user in 160+ countries.
6. **Conch and the wrapper wave** — the commoditized middle layer, polished; plus the
   Leka74/OpenBot name collision.
7. **OpenMausBot / Codync** — aimed at our exact buyer, drifting to auto and Cloud.
8. **BrowserOS neo + the blocking wave** — our browser pitch without gates; behavior-based
   blocking can hit our headless shell too.
9. **Dots / Codex economics** — convenience plus the 10-30 allowance cut shrinking Codex Bots'
   headroom.

**Policy bottom line:** still clearly allowed (one owner, unmodified binaries, dedicated homes, no
token handling). Top risks → mitigations: headless metering (~1.5–3×) → optional API-credit lane
(Max's monthly credits are sanctioned for harnesses) + window-share meter from official signals;
an Anthropic reversal → provider-agnostic Bots with one-click move to Codex; "ordinary individual
usage" enforcement → watcher default cadence 2–3 h (Duet's own norm), keep the 48/day cap; Codex
economics → per-Bot weekly share display; scope creep into "on behalf of users" → one owner per
install, no pooling, no guests, with a CI test that no code reads `auth.json`/`.credentials.json`
or sets base-URL variables. **Watch monthly:** Anthropic legal-and-compliance + 15036540, OpenAI
help 9793128 + SIWC limits, the Anthropic Usage Policy effective 2026-11-12.

## 6. Sources

Primary sources are cited inline in each dossier (§10 of each):
[grok-bot](./26-landscape-2/grok-bot.md) · [meta-muse](./26-landscape-2/meta-muse.md) ·
[claude-duet](./26-landscape-2/claude-duet.md) · [openai-dots](./26-landscape-2/openai-dots.md) ·
[google](./26-landscape-2/google.md) · [microsoft](./26-landscape-2/microsoft.md) ·
[apple](./26-landscape-2/apple.md) · [perplexity-genspark](./26-landscape-2/perplexity-genspark.md) ·
[startups](./26-landscape-2/startups.md) · [oss-a](./26-landscape-2/oss-a.md) ·
[oss-b](./26-landscape-2/oss-b.md) · [wrappers](./26-landscape-2/wrappers.md) ·
[browser-agents](./26-landscape-2/browser-agents.md) · [policy](./26-landscape-2/policy.md).

Known contradictions between dossiers, reconciled above: the Hermes Claude paths (both the relay
plugin and a direct OAuth provider exist; both intermediate), the Pro-200 multiplier ([C] for the
date, [R] for 20×→10×), the residential-IP wedge (helps, no longer sufficient), and 1Password
launch partners (Grok/Muse rolling out; Duet/Work/dots announced). Access notes: Perplexity and
r.jina.ai are blocked from this host (Wayback used); Reddit via arctic-shift was flaky; paywalled
press is cited secondhand and tagged [R].
