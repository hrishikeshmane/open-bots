# 26 / oss-b: the second OSS tier (OpenMausBot, Rakazo, gawkbot, Codync, Paperclip, OpenHuman)

- **Date:** 2026-10-22, GitHub snapshot about 21:15Z.
- **Baselines:** this diffs against [16](../16-oss-alternatives-and-rakazo.md), [16a](../16a-rakazo-architecture.md), [16b](../16b-rakazo-product.md), [16c](../16c-openmausbot.md), [16e](../16e-openhuman-hermes.md) §1, [16f](../16f-paperclip-openclaw.md) §1 and [11](../11-alternatives-landscape.md) §3.2–3.5. All of those were snapshotted on **2026-10-14**, so "since baseline" here means 8 days.
- **Method:** `gh api` (repos, releases, merged PRs, issues, advisories, commit search by committer date); vendor sites via `r.jina.ai`/`curl`; HN Algolia; arctic-shift (Reddit). Nothing was cloned or run; source files were read through the contents API.
- **Tags:** **[C]** confirmed (repo, docs, API, vendor site); **[R]** reported (users, press, testimonials the vendor curates); **[I]** inferred.
- **Limits:** **30-day star deltas couldn't be measured** (the stargazer REST and GraphQL endpoints return 404 or empty from this host; Wayback timed out), so star deltas are the **8 days since the 10-14 baseline**. Commit, issue and release counts cover the full 30 days.

---

## 0. Scoreboard (2026-10-22)

| Project | ★ now (10-14 → now) | License | Last push | Commits 30d / 7d | Issues+PRs opened 30d | Releases 30d (latest) |
|---|---|---|---|---|---|---|
| **Rakazo** `elie222/rakazo` | **5,236** (3,983, **+1,253**) | Apache-2.0 | 10-22 | 791 / 425 | 941 (600 PRs merged) | 4 (v0.3.3, 10-22) |
| **OpenMausBot** `milind-soni/OpenMausBot` | **5,433** (4,861, +572) | Apache-2.0 + source-available `enterprise/` | 10-22 | 3,933 / 1,245 | 1,704 | 37 (v0.1.123, 10-22) |
| **Codync** `leepokai/Codync` | **738** (354, **+384, about 2×**) | Apache-2.0 since v2.11.1 (10-08; MIT before) | 10-22 | 1,041 / 281 | 196 | **69** (v2.23.0, 10-22) |
| **gawkbot** `najmuzzaman-mohammad/gawkbot` | 1,514 (about 1.5k, flat) | Sustainable Use License, **not OSI** | **10-15** | 117 / 22 | 15 | 3 (v0.240.1, 10-10) |
| **Paperclip** `paperclipai/paperclip` | **106,126** (102,045, +4,081) | MIT | 10-22 | 1,002 / 341 | 3,414 | 3 (v2026.1012.0, 10-12) |
| **OpenHuman** `tinyhumansai/openhuman` | 42,237 (41,979, +258) | GPL-3.0 | 10-22 | **27,833** / 9,116 | 1,804 | 7 (v0.64.15, 10-09) |

All **[C]** (gh api, 2026-10-22).

**Contributors.** Rakazo has about 133 (83 on 10-14). OpenMausBot has about 149. Codync is effectively solo (leepokai has 1,237 commits; the next has 28). gawkbot is one developer (904 of about 1,350 commits). OpenHuman attributes 26,564 of its 30-day commits to one login, `senamakel`. **[C]**

**Read [I]:** Rakazo is now the fastest-growing project in this tier; Codync is the breakout small project; gawkbot has stalled; OpenHuman's star growth has nearly stopped despite its commit firehose.

---

## 1. What it is / who it's for

- **Rakazo.** "The open source Grok Bot alternative you actually own." It is a full-stack multi-tenant product with web, Electron, iOS and Android clients, Postgres and Docker, and its own Pi agent loop. The audience is prosumers and small operators; the job templates are inbox-heavy. It now also sells **Rakazo Cloud** (app.rakazo.com). **[C]**
- **OpenMausBot.** Our exact pitch: an Electron app plus a localhost harness that drives your own `claude`, `codex` and `grok` CLIs (and about 19 other engines). It has rooms, a Chief of Staff and phone apps, and it is **now Cloud-first** (MausBot Cloud). **[C]**
- **Codync.** A Rust host daemon that speaks ACP to about 40 agent CLIs, with free iPhone, Mac, Windows, Linux and TUI clients and a free relay run by the developer. Pitch: "message Claude Code, Codex, Cursor, Gemini and 40+ AI agents as bots on your own computer". **[C]**
- **gawkbot** (formerly WUPHF). It repositioned to "never leave your agents hanging": a Mac notch inbox that discovers every installed agent CLI and adopts each one as a bot under a Chief of Staff. **[C]**
- **Paperclip.** The "company" control plane for agents: org chart, issues, heartbeats, budgets, governance. It isn't a chat product. **[C]**
- **OpenHuman.** A Rust agent harness ("500 agents on a $10 VPS"). Its direction is now **embeddable and SaaS-hosted multi-tenant** (OpenCompany, Medulla), not the single desktop user. **[C]/[I]**

---

## 2. Pricing and gating

| Project | Plans (2026-10-22) | Change since baseline |
|---|---|---|
| Rakazo | Self-host free. **Rakazo Cloud is live** at app.rakazo.com; the homepage and desktop setup now **default to Cloud** (#1580, #1581, 10-20). PR #1878 (10-22) adds **monthly model credits from $10 to $500** plus top-ups, with an append-only billing journal; #1908 defaults new selections to $20. Funding choice is "Your API key" or "Rakazo credits". **[C]** | 16b had Cloud as "coming". It now has a running service, paid credits and Stripe seats (v0.2.0). |
| OpenMausBot | Free on your own machine. Cloud plans: **Starter $15** (new), Pro $49 ($10 of Claude credit a month), Max $99 ($20 of credit). 3-day trial. "Your bots run on your Claude, ChatGPT or Grok plan… never marked up." Team and Business plans from 16c. **[C]** (openmausbot.com/pricing) | A cheaper entry tier and in-app purchase (v0.1.113, 10-16). v0.1.122 (10-22) **auto-migrates Cloud owners' bots, chats, memory, logins and keys into the Cloud**. **[C]** |
| Codync | "100% free… no paid tier". The iOS app is free (App Store id6760984418, 5.0 from 4 ratings). Accounts are optional (Clerk). Codync Cloud relay terms are personal-use only, and hosted or multi-tenant users must run their own relay. **[C]** | Relicensed to Apache-2.0 with the trademark and relay excluded (v2.11.1, 10-08). **[C]** |
| gawkbot | Free, no account; a signed Mac DMG. The iPhone app is build-from-source, with no App Store listing found. **[C]/[I]** | — |
| Paperclip | Self-host free. **Cloud is still a waitlist**: /pricing and /cloud return 404, though PRs reference "Cloud stack admins" and staging (#16907). A Hostinger one-click VPS image exists (#14093). **[C]/[R]** | Unchanged gating; the hosted channel is via a third party. |
| OpenHuman | TinyHumans credits: Basic $20 a month ($21 of credit, 1 OpenCompany company, 1 GB memory), Pro $200 a month; top-ups from $5; "all sales final". **[C]** (tinyhumans.ai/pricing) | The product brand spreads across OpenCompany, Medulla and Chottu. **[C]** |

---

## 3. Architecture (what matters for OpenBots)

### 3.1 Subscriptions and ToS posture (the D3 column from doc 16)

The governing text is unchanged as of **2026-10-22** (re-fetched): Anthropic does not permit developers "to offer Claude.ai login into their own applications, or to route requests through Free, Pro, or Max plan credentials on behalf of their users… developers may not collect, store, or intermediate Claude.ai credentials or session tokens". It does allow "signing in to the unmodified Claude Code binary with their own Claude subscription". **[C]** (code.claude.com/docs/en/legal-and-compliance)

| Project | Posture 10-22 | D3 (doc 16 codes) | Change |
|---|---|---|---|
| **Rakazo** | See the box below. | **OAUTH** | Worse: a hosted product on top of the same posture. |
| OpenMausBot | It spawns the unmodified binaries. `server/plan-usage.ts:109-110, 611, 680, 704` still reads OAuth access tokens from `.credentials.json` and `auth.json` and calls undocumented usage endpoints, and the keep-warm code is still present. The **hosted Cloud runs on consumer plans**, which needs the Commercial ToS (11 §5.2). New: at a usage-limit hit, a run moves to just after the reset (v0.1.115). **[C]**; ToS reading **[I]** | **CLI+** | Unchanged in code. More exposed through the Cloud push. |
| Codync | ACP adapters: `@agentclientprotocol/claude-agent-acp` runs **the Agent SDK's bundled Claude Code** on the user's `~/.claude` login (not the user's installed `claude`). Codex goes through `codex-acp`. FAQ: "It never calls a provider's API with your login." **All Bots on a host share one Claude account** (#167 asks for a per-Bot `CLAUDE_CONFIG_DIR`). `codync-host install` **rewrites the user's Claude Code status line** to collect usage. **[C]** I didn't confirm whether it reads OAuth token files (the code search was rate-limited). **[I]** | **CLI** (gray edges) | New fact. |
| gawkbot | It runs each agent's own CLI on the user's sign-in, and gawkbot's keys stay out of the agent env. The README shows no token reading; the code wasn't verified. **[C]/[I]** | **CLI** | — |
| Paperclip | Issue **#14182** (09-26, 8 reactions, 17 comments): Paperclip **reads `claudeAiOauth.accessToken` from `~/.claude/.credentials.json`, stores it as a connection and injects it as `CLAUDE_CODE_OAUTH_TOKEN`**. Connections die after about 8 hours because the refresh token isn't kept (#13805, #15958 open). Seat sharing ("a paid seat can be connected personally and shared") and AI connection pools (default off, #14967) are unchanged. **[C]** | **CLI+**, leaning OAUTH | Worse: token storage now user-visible. |
| OpenHuman | The `claude-code` provider is unchanged. It routes "any chat workload" through a long-lived `claude` child, using an API key or the existing `claude login` credentials, with OpenHuman tools over loopback MCP. Hosted TinyHumans inference stays the default. **[C]** | KEY/CLI, gray (CLI as a model backend) | — |

**Rakazo's direct OAuth-token reuse, status check (asked for in the brief).**

- **The code hasn't changed.** `packages/adapters/src/pi-anthropic-oauth.ts` still uses "Public OAuth client identifier used by Claude Code" (`9d1c250a-…`) with the scopes `user:inference user:sessions:claude_code …`. Rakazo itself completes the PKCE flow against `claude.ai/oauth/authorize` and stores and refreshes the tokens. Its last change was 2026-09-04 (#637). **[C]**
- **The `mcp_*` workaround still ships.** The CHANGELOG (Unreleased) says: "Anthropic rejects Claude Code OAuth requests that carry a tool named `mcp_*`. The lazy catalog wrappers are now `connectors_*`." **[C]**
- **It is advertised harder.** The homepage FAQ (10-22) asks "Can I use my Claude Pro/Max… subscription? Yes — sign in with that subscription." A curated homepage testimonial reads: "ive been using rakazo for 1 month in claude oauth no problems yet" (@hey_cabron). **[C]**
- **The sanctioned path was offered and not taken.** PR **#1400**, a community draft (10-15) referencing issue #1379, added **direct Claude Agent SDK and Codex app-server harnesses per Bot**. It said: "Claude native subscription is disabled pending authorization… This is not subscription OAuth." **Elie closed it unmerged on 10-22** ("at around 30k lines it's too big… we'd love smaller, focused PRs"). Issue #1379 is still open. **[C]**
- **Now there is a hosted surface.** Rakazo Cloud is live and the homepage defaults to it. I found no code that gates Anthropic OAuth sign-in off for hosted deployments: `SUBSCRIPTION_SIGN_IN_PROVIDERS` in `pi-oauth.ts` lists Claude Pro/Max unconditionally. **[C]** If app.rakazo.com offers Claude sign-in, it is a hosted app routing Pro/Max credentials it stores, the clearest form of the forbidden pattern. I couldn't verify this without signing in. **[I]**
- **No enforcement event against Rakazo was found:** no issues mention bans, and HN has no items. **[C]** (issue search, HN Algolia)

### 3.2 Approvals and defaults

| Project | Default 10-22 | Change since 10-14 |
|---|---|---|
| Rakazo | **Still default-allow.** `resolveActionApprovalDetail` returns `allow` with no matching rule. Shell, `write_file`, browser, computer, `spawn_bot`, schedules and the new `list_fleet`/`organize_bot` are exempt. **[C]** (`packages/core/src/action-approval.ts`) | **Notable hardening:** **#1694** (10-21) gates `web_fetch` **per destination**. A site is free only if the owner named it this run, approved it earlier in the run, put it on Always allow, or it is the exact URL a `web_search` returned. Name-based read exemptions for connector `get_/list_` tools are gone. Auto Review judges new sites **without seeing injected content** (#1739). Fleet tools always show a card that "Always allow" can't skip (#1502). **#1567** "cards never block a chat". **[C]** |
| OpenMausBot | **Full access by default** (`shared/approval-mode.ts:71`, "as in t3code"). **[C]** | **Fewer prompts again.** v0.1.115 (10-17) removed its own cards (profile, model, team-setup and team-memory changes "now just happen", with Undo), lets chat create automations "with nothing to confirm", and runs Full routines on Cloud with no prompts. **#2930** removes loopback owner trust from **browser** requests (pair-by-link, a per-launch token) and adds a SOCKS5 egress gate for bots' Chrome (blocking its own ports and metadata). "Programs are unaffected: the CLI, scripts, `curl`…", so a Bot's own shell can still probably answer its cards. **[C]/[I]** |
| Codync | **New Bots start in Auto approval since v2.5.1 (10-03)**; Ask is per Bot. "Manage the team" (v2.20.1, 10-20, off by default) lets a Bot create and edit Bots, itself included. Under Auto that just happens, and created Bots inherit the setting. **[C]** | Research 11 missed the Auto default. |
| gawkbot | **Effectively bypass.** The maintainer's own issue **#1256** (10-09, open): Claude turns run with `--permission-mode bypassPermissions --dangerously-skip-permissions`; Codex runs with `--dangerously-bypass-approvals-and-sandbox` or `-a never`. Only connector writes are gated, and "Approve & always allow" is a standing grant of up to 30 days. **[C]** | Research 11's "reads free; every send… waits for a click" is true **only for connector writes**. |
| Paperclip | `dangerouslySkipPermissions` still **default true**; bwrap `filesystemScope` is off by default. **v2026.1001.0 (10-01) made full auto the default for native runs** too, "provider tools and connected tools included" (#13686, #13693). Stored tool grants are now enforced as written, and malformed grants deny (#14915). **[C]** | Worse. |
| OpenHuman | The approval gate is **still off by default** (`approval-gate.md:13,142`). The docs admit four of seven default auto-approve names match no tool. **[C]** | — |

### 3.3 Memory hygiene

- **Rakazo** keeps Markdown docs in Postgres. New since baseline:
  - **at-rest encryption** of chat, memory and files with rotatable per-space keys (#1705, 10-21; `CONTENT_ENCRYPTION=off` gives a readable export, #1822);
  - Honcho as a memory provider (#1361) and Honcho forget (#1766);
  - delete a memory document (#1403);
  - **Bots propose edits to their own instructions behind an Apply card, with version history and Undo** (#1316, 10-17).

  This answers 16a's issue #904 ("refine memory but never instructions"). **[C]**
- **OpenMausBot** still has the field's best hygiene (200 lines / 24 KB gauge, expiry, redaction, undo journal). New since baseline:
  - recall plus retiring stale topic facts (#2833/#2850);
  - secrets masked in team memory (#2810);
  - one capture call per Bot that skips empty exchanges (#3017);
  - the **team-cloud audience rule** (#3259, 10-21): team, group-chat and per-person note layers, where a turn reads and writes only its own layer.

  **[C]**
- **Codync** rebuilt memory three times in two weeks. It landed on 10-21 (v2.21.0) as Markdown (`MEMORY.md` one fact per line, plus topic notes). **Only a turn the owner started in the Bot's own chat can change or remove a line; routines, rooms and other Bots can only append.** Also: "Dreams" tidying between chats using only words the user typed, shown as a green/red diff. The agent's native memory is off by default (v2.19.0). **[C]**
- **gawkbot:** local files under `~/.wuphf/` plus a citation-backed wiki. **[C]**
- **OpenHuman:** still hosted CortexDB, or now "Disabled" (#7162). "The hosted service can read what it stores." **[C]**
- **Paperclip:** none (it's an orchestrator). **[C]**

### 3.4 Connectors, surfaces, scheduling, multi-agent (deltas only)

**Rakazo [C]:**
- **Watch routines** (#1462, 10-18) take a cheap fingerprint every N minutes (minimum 5) of files, a command or a **read-only** tool result. A model runs only when the fingerprint moves, and writes are refused.
- Routines retry once after a transient failure (#1397), stay silent when nothing changed with silence evals (#1551), and an LLM judges routine reply meaning (#1586).
- Stdio MCP with host-managed OAuth and encrypted env vars (#1723, #1719).
- Bots can post a "connect app" card (#1834).
- Slack, WhatsApp and Telegram DMs per Bot.
- Passkeys and email codes (#1679, #1673); an append-only security event log (#1695); per-service env allowlists, and Team-computer folders no longer readable across members (#1691).
- Content-free PostHog analytics, **off by default** (#1638).

**OpenMausBot [C]:**
- **Event automations** (v0.1.116, 10-18): Gmail every 15 minutes; Slack, HubSpot, Stripe, GitHub and calendar near real time, with daily limits.
- **A cron calendar view.**
- Routines retry or wait, **alert once per failure streak** (#3052), and post a weekly OK count.
- Per-Bot persistent browser profiles, and Bots read one-time codes from your email (v0.1.119).
- **Per-run Usage page with step costs** (v0.1.123).
- A **daily Chief of Staff brief** (v0.1.123).
- Closed-app iOS push: the relay merged (#2853), but the harness side isn't (#2870 open). **[I]** not shipped.

**Codync [C]:**
- **Fallback agents**: up to 3 per Bot, used on usage or rate limits, sign-out or a failed start. One shared "rest" across Bots; it switches back at reset (v2.21.0).
- Cron with an IANA zone plus presets (v2.20.0).
- Routine retry at 1/5/15 min **only if it hadn't acted yet**, otherwise a retry button.
- Group chats with ≤3 rounds; `message_bot` with ≤8 hand-offs.
- **Rev-based lossless resync** and **push text sealed to the phone's key** (still there).
- Composio for personal accounts (v2.22.2).
- PostHog **on by default since v2.14.1 (10-12)**, and auto-update on by default.

**gawkbot [C]:**
- **Messages open terminal Claude Code and Codex sessions by typing into the terminal window**, on by default.
- Composio connections "shared across the office".
- Share over Tailscale, or a Cloudflare tunnel with a 6-digit passcode.
- PostHog plus session recordings, toggled on but sent only if a key is built in.

**Paperclip [C]:**
- "@-mentioning an agent no longer starts a run" is now **enforced** (#14577, v2026.1005.0).
- Assistants join over MCP as the signed-in user (experimental, off).
- Model-backed prompt-injection checks on connections (#16976).
- Personal Muse and Grok Bot as agents (#16448, #16219).
- Async budget enforcement (#17046).
- **Budgets on subscriptions still record $0** (`run-state.ts:489`).

**OpenHuman [C]:**
- Spend and token budgets enforced before model calls (#7083).
- A mandatory per-user container sandbox for SaaS operator tools (#7154).
- Hosted cron with operator limits (#7465).
- tinycomputer desktop control (#7725).
- A "tiny-modules" crate split across about 7 new org repos.

---

## 4. Current feature list (compact; ● strong, ◐ partial, ○ absent)

| Capability | Rakazo | OpenMausBot | Codync | gawkbot | Paperclip | OpenHuman |
|---|---|---|---|---|---|---|
| Official CLIs as the agent | ○ (Pi; #1400 closed) | ● | ● (ACP adapters) | ● | ● | ◐ |
| Approval-first default | ○ | ○ | ○ (Auto since 10-03) | ○ | ○ | ○ |
| Per-destination egress gate | ● (#1694, 10-21) | ◐ (browser only, #2930) | ○ | ○ | ◐ (injection model) | ○ |
| Inspectable file memory with hygiene | ◐ (DB, encrypted) | ● | ● (owner-only edits) | ◐ | — | ○ (hosted) |
| Native phone apps + push | ● | ◐ (no closed-app push) | ● (sealed push, Live Activity) | ◐ | ○ | ○ |
| Event or watch triggers | ● (watch) | ● (app events) | ◐ (webhook) | ◐ | ● | ● |
| Model fallback | ● (ordered backups) | ◐ (reschedule at reset) | ● (fallback agents) | ○ | ◐ (pools, off) | ◐ |
| Hosted cloud | ● (live) | ● | relay only | ○ | waitlist | ● (credits) |
| Telemetry default | off | **on** | **on** | on (keyed builds) | n/c | n/c |

**[C]** from §3; cells are **[I]** summaries.

---

## 5. Last 30 days (since about 2026-09-22)

### 5.1 What changed since the 10-14 baselines, per project

- **Rakazo:**
  1. **Cloud is live and the default on-ramp**, with paid model credits (#1878, 10-22).
  2. **Claude OAuth reuse is unchanged and still advertised.** The official-harness PR #1400 was closed unmerged on 10-22.
  3. **A security sprint closed much of the gap 16a flagged**: per-destination fetch gate (#1694), restricted computer egress by default when firewall rules are installed, at-rest encryption (#1705), least-privilege DB login with row-level security (#1707), and per-service env allowlists (#1691). An external review found three high-severity bugs, fixed on 09-28 (#1089).
  4. Approvals are still default-allow for shell, files and browser.
  5. Proposed instruction edits (#1316) and watch routines (#1462).
  6. +1,253★ in 8 days, which is **accelerating** (about 157 a day vs 50–70 in 16b). **[C]**
- **OpenMausBot:**
  1. **Further from approval-first**: its own cards are removed and automations need no confirm (v0.1.115).
  2. Loopback trust is fixed for browsers only (#2930).
  3. **Cloud-first** (Starter at $15, automatic migration on 10-22).
  4. The routine honesty pack landed: retry or wait, alert once, reschedule at reset.
  5. Event automations, a cron calendar, a per-run cost page, and audience-scoped team memory.
  6. Token-reading plan usage and keep-warm are unchanged; telemetry is still opt-out. **[C]**
- **Codync:**
  1. Stars **doubled** (354 → 738).
  2. Relicensed MIT → Apache-2.0.
  3. Electron replaced the native apps; Windows support.
  4. Fallback agents.
  5. Markdown memory with owner-only edits.
  6. **Auto approval and analytics now on by default.**
  7. Bots can manage the team.
  8. 69 releases in 30 days. **[C]**
- **gawkbot:**
  1. A pivot to a notch inbox for every agent, plus control of terminal sessions.
  2. A self-audit (#1254–#1259, 10-09) concedes the site overclaims: the bypass flags, the license wording ("free and open source" vs SUL), and no lock-screen or Dynamic Island.
  3. **No push since 10-15 and no tag since 10-10.** **[C]**
- **Paperclip:**
  1. **Full auto became the default for native runs** (v2026.1001.0).
  2. #14182 shows it **stores the Claude OAuth token**.
  3. "Mentions aren't wakes" is now enforced.
  4. Grok Bot and Muse can join as agents.
  5. No release since 10-12, though about 400 PRs merged since.
  6. **No new advisories** (still 12). Cloud is still a waitlist.
  7. GHSA-gqqj (Codex inherited Gmail) is mitigated on the runner path (`codex-security-config.ts:187-190` sets `"features.apps": false`); the advisory still lists no patched version. **[C]**
- **OpenHuman:**
  1. No release since v0.64.15 (10-09) while about 885 commits a day land under one login; mid-way through a crate split.
  2. Pivot toward SaaS and embedding (hosted profiles, operator sandboxes).
  3. Memory v2 plus a "Disabled" option.
  4. Approval gate still off.
  5. All 12 advisories date from 10-09; none new.
  6. Stars nearly flat (+258). **[C]/[I]**

### 5.2 Dated ship log (highlights; full lists in the cited release pages)

| Date | Project | Shipped |
|---|---|---|
| 09-23 | gawkbot | v0.239.0: Bot-built data spaces, iMessage-style iOS app |
| 09-25 → 10-09 | OpenHuman | v0.64.0–v0.64.15; memory v2 (#6949, 10-04); budgets enforced before calls (#7083) |
| 09-28 | Rakazo | Three high-severity findings closed: org delete, loopback MCP SSRF, connector approval by verb (#1089) |
| 10-01 | Paperclip | v2026.1001.0: **full auto by default**; Composio broker retired |
| 10-03 | Codync | v2.5.1: **new Bots in Auto approval** |
| 10-06 | Paperclip | v2026.1005.0: Grok Build over ACP; mentions no longer start runs |
| 10-06 → 10-08 | Codync | Windows host; voice; Electron app (v2.7.0); Apache relicense (v2.11.1) |
| 10-10 | Rakazo | v0.2.0: OIDC, Stripe seats, backup models, routine model, voice calls on mobile, Android APK |
| 10-10 | gawkbot | v0.240.0: agent detection, notch Chief of Staff, terminal-session messaging |
| 10-12 | Paperclip | v2026.1012.0: assistants over MCP, connection pools (off), strict grants |
| 10-12 | Codync | v2.14.1: **analytics on by default** |
| 10-15 → 10-16 | OpenMausBot | v0.1.112–113: browser notifications; buy Cloud in the app; skill and MCP import from other CLIs (arrive off); loopback and egress hardening |
| 10-17 | OpenMausBot | v0.1.115: own cards removed; no-confirm automations; routines retry or wait, alert once |
| 10-17 | Rakazo | Bots propose instruction edits (#1316); image and video generation (#1441) |
| 10-18 | Rakazo | **Watch routines** (#1462); user time zone given to Bots (#1446) |
| 10-18 | OpenMausBot | v0.1.116: event automations from apps |
| 10-18 → 10-21 | Codync | v2.18–2.21: memory rebuilt as Markdown, fallback agents, schedule presets, "Manage the team" |
| 10-19 | Rakazo | Fleet tools behind cards (#1502); v0.3.1 |
| 10-20 | Rakazo | Cards never block a chat (#1567); Cloud as the default homepage path (#1580/#1581) |
| 10-21 | Rakazo | Per-destination fetch gate (#1694); at-rest encryption (#1705); passkeys (#1679); security event log (#1695) |
| 10-21 | OpenMausBot | v0.1.121: workspace starts with only the Chief of Staff; audience-scoped team memory (#3259) |
| 10-22 | Rakazo | v0.3.3; **model credits billing** (#1878); #1400 closed |
| 10-22 | OpenMausBot | v0.1.122–123: My Cloud as the one home; daily Chief of Staff brief; per-run Usage page |
| 10-22 | Codync | v2.22–2.23: Composio for personal accounts; themes |

All **[C]** (release pages and PR merge dates).

---

## 6. What users love (cited)

**Rakazo.** Testimonials the vendor curates on rakazo.com, from Discord (#1305): **[R]**
- "it replaced totally grok bot for me. mobile app is very smooth too" (@dilog1114)
- "Hermes is good but more complicated setup. Rakazo has better multi agent workflow and simpler to setup" (@notabot_92732)
- "I use it to find cheap servers and computer parts on ebay and all other marketplaces and send me everything he decided is a good deal." (@michaelortnerit)
- "we have it running against private on qwen 3.8 with strong hw/gpus - all private." (@bc101101)
- "ive been using rakazo for 1 month in claude oauth no problems yet" (@hey_cabron). Praise that doubles as ToS exposure.

**OpenMausBot.** Testimonials from X on its pricing page, not individually verified: **[R]**
- "by far the best… most cross agent capable" (@gabefletcher)
- "I'm hooked to this grokbot style harness with existing coding agents" (@rajkoshik)
- "**having the crons on a calendar is great!** Haven't seen them visualised like that before" (@ddaalee)
- "running on existing subscriptions removes a big barrier for adopters" (@simplydt)

**Codync:**
- A 5.0 App Store rating (4 ratings). **[C]**
- **Issue #167** (10-19): "We moved 34 bots from Grok Bot to Codync on a Linux server and have two Claude Max accounts." This is the strongest switcher signal in the tier, and it comes with a per-Bot `CLAUDE_CONFIG_DIR` request, which is our design. **[C]** https://github.com/leepokai/Codync/issues/167

**Paperclip.** Testimonials the vendor curates: **[R]**
- "built with great taste i.e. design and UX quality like Linear" (@nummanali)
- "This replaces my mission control" (@JoelGG)

**gawkbot and OpenHuman:** no organic praise found in the window (HN, Reddit and issues). **[C]**

---

## 7. Why they churn / complaints (cited)

- **Rakazo [C]:**
  - #1404 (10-15): "I tried this out after being a GrokBot user. It's just not there yet… goes around in circles asking me for creds… Just do the ask and don't bother me unless 100% required."
  - #1697 (10-21): the app.rakazo.com Team Computer "stalls at boot… Internal server error; **support email bounces**" (a hosted Cloud reliability gap).
  - #1387 (10-14): the sandbox browser restarts every 1–3 minutes and drops session state.
  - #1720 (10-21): chat not visible on iOS 27.
- **OpenMausBot [C]:**
  - #1883: "Chief of Staff bot delegation requires repeated approval".
  - #3207 (10-21): queued messages to a busy Claude thread; "Stop is the only way out".
  - #3108 (10-19): a handoff's NEEDS INPUT never reaches the requesting Bot.
  - #2765 (10-13): "server pegs CPU and stops answering".
  - #2770: fails to start on Windows.
  - #2693: an invisible modal makes the UI unclickable.
  - "**The lack of iOS mobile support once forced me to uninstall it**" (@ZhouYimingsjtu, on its own pricing page). **[R]**
- **Codync [C]:**
  - #136 (10-16): "OAuth session expired and could not be refreshed" while showing Signed in (the bundled Claude Code in the ACP adapter).
  - **#116 (10-14): Codex 429s returned as successful replies.** The limit-as-success class again (cf. OpenClaw PR #172065).
  - #143: scheduled Codex Bots leak about 8 MCP processes per turn.
  - #176: Claude Bots think the user is inside Claude Code.
  - #174: `run_routine` bypasses a disabled routine.
  - Update breakage: #110 (ShipIt loop) and #115 (Windows duplicate supervisor).
- **gawkbot [C]:**
  - #1241: a retired channel makes every approve or edit 404 forever.
  - #1240: Windows "filename too long" (the system prompt is passed as an argument).
  - The founder hasn't fixed the overclaiming copy (#1257).
- **Paperclip [C]:**
  - #14093 (9 reactions): "All Claude Code agents fail with 'ACP agent reported a terminal access failure'".
  - #14104 (11 reactions): no way to skip onboarding.
  - #14182: OAuth connections die after about 8 hours.
  - #13889: the bundled Claude Code can't run newer models.
- **OpenHuman [C]:**
  - #6655: "Agent answers the previous message: thread history missing".
  - #6455: a renderer update loop.

**Pattern [I].** Two complaint themes recur: (1) users want **less asking** (#1404, #1883); (2) fast-ship projects break on **updates and limits** (Codync #116/#136/#110, OpenMausBot #2765/#2770). OpenBots' answer to the first is "Always allow" rules plus batch approvals. The second validates our pinned T3 and plan-limit handling.

---

## 8. Security incidents / trust issues

- **Rakazo:**
  - No published advisories. The external review's three high-severity findings were fixed on 09-28 (#1089): org-delete bypass, loopback SSRF via MCP OAuth, and connector approval keyed on verbs ("an operation named like a read… ran unattended"). **[C]**
  - The remaining trust issues are the Claude OAuth posture, now on a hosted Cloud (§3.1), and default-allow for shell, files and browser. **[C]/[I]**
- **OpenMausBot:**
  - The advisories API is empty, and a threat model and OSS scanner were added (#3156, 10-20).
  - The trust issues are Full by default, local programs keeping owner trust, PostHog on by default (events tied to your email if you shared it, `docs/analytics.md`), and token-reading usage calls. **[C]**
- **Codync:** no advisories. One developer-run relay carries every user's remote access (E2E-encrypted per the docs), on top of the defaults above: Auto approval, analytics on, auto-update on, remote screen on. **[C]/[I]**
- **gawkbot:** bypass flags behind approval-gate marketing (#1256), and a "free and open source" claim on a non-OSI license (#1257). **[C]**
- **Paperclip:**
  - 12 advisories with none new; the latest is still GHSA-x8hx (critical DNS-rebinding RCE, 07-22).
  - GHSA-gqqj is mitigated in the runner, but the advisory shows no patched version, and I couldn't verify the legacy `codex_local` path.
  - OAuth token storage (#14182). **[C]/[I]**
- **OpenHuman:** 12 advisories (2 critical), all from 10-09: inbound channel messages creating unapproved shell cron jobs (GHSA-f46p); a channel bypassing approval to run `node_exec` (GHSA-gg3m); indirect injection through email sync running Composio actions (GHSA-p9gw). **[C]**

---

## 9. Steal / skip / N/A vs OpenBots

Principles: approval-first, self-hosted, one owner, unmodified upstream, T3 reuse first, calm UI.

| Feature (who) | Verdict | Fit against OpenBots |
|---|---|---|
| **Per-destination fetch gate**: free only for sites the owner named this run, approved this run, always-allowed, or exact search-result URLs; the judge never sees injected text (Rakazo #1694/#1739) | **Steal** | Fits our egress proxy (computer use) and connector gates. It turns "approve each fetch" into "approve each new destination", which is approval-first without the nagging #1404 complains about. |
| **Watch routines**: a model-free fingerprint on files, a command or a read-only tool; run only on change (Rakazo #1462; OpenMausBot event automations) | **Steal** | Slots into our polling event triggers. Saves runs against the 48-run/day cap. Love evidence: the eBay deal-watcher quote. Must stay read-only. |
| **Cron calendar view** (OpenMausBot) | **Steal** | Love evidence: "having the crons on a calendar is great". A calm, read-only view over T3 scheduled tasks; no new primitive. |
| **Owner-only memory edits; routines, rooms and other Bots append only** (Codync v2.21.0) | **Steal** | Matches Rooms plus routines. Stops a room or an injected routine rewriting MEMORY.md, and fits plain-file memory. |
| **Proposed instruction edits behind an Apply card, with version history and Undo** (Rakazo #1316) | **Steal** | Approval-first self-improvement for persona files. Our harness files are write-denied, so this is the sanctioned path. |
| **Cards never block the chat** (Rakazo #1567) | **Steal (check)** | If a pending T3 approval holds the composer, follow Rakazo: typed text starts new work unless the question card is the latest message. Verify against T3 behaviour first. |
| **Reschedule a run to just after the limit reset; alert once per failure streak; weekly OK count** (OpenMausBot v0.1.115, #3052) | **Steal** | Complements pause-not-kill and Raise-and-resume; alert-once suits calm UI. |
| **Retry only if the run hadn't acted yet, else show a retry button** (Codync v2.21.0) | **Steal** | A cheap idempotency rule for routines; avoids double sends. |
| **Fallback agents with a shared "rest", switching back at reset** (Codync) | **Later** | Fits Claude → Codex through T3, both on the owner's own logins. But failover must respect approval rules and Executor grants per lane. |
| **Per-run Usage page with step costs** (OpenMausBot v0.1.123) | **Steal (light)** | We have weighted-token caps; a per-run breakdown from T3 turn data makes them legible. |
| **Public claim-status table** (gawkbot README) | **Steal** | Our README should mark each claim shipped, partial or planned; gawkbot's self-audit shows why. Cheap, honest and on-brand. |
| **Import skills and MCP servers from other CLIs, arriving off** (OpenMausBot v0.1.113) | **Later, careful** | Useful onboarding, but we never read `~/.claude`. Only as an owner-initiated, per-item, paused import into the dedicated config home. |
| Daily Chief of Staff brief (OpenMausBot) | **N/A** | We already have the Primary Bot daily Look ahead. |
| Rev-based resync; push sealed to the device key (Codync) | **N/A** | T3 handles resync. Web Push payloads are already encrypted to the browser subscription (RFC 8291). |
| Bots that create and manage Bots (Rakazo fleet, Codync "Manage the team", OpenMausBot Chief of Staff adds specialists) | **Skip** | "Describe a Bot" import already arrives paused with no grants. At most, a Bot *proposes* a Bot. |
| At-rest encryption of chat and memory (Rakazo #1705) | **Skip** | Plain-file memory is a principle, and disk encryption is the OS's job. |
| Hosted cloud on consumer plans (OpenMausBot, Rakazo Cloud) | **Skip** | It conflicts with self-hosted, one owner and the ToS (11 §5.2). |
| Full access, Auto or bypass defaults (OpenMausBot, Codync, gawkbot, Paperclip) | **Skip** | This is the differentiator; every one of them has moved further toward no prompts this month. |
| Telemetry on by default (OpenMausBot, Codync) | **Skip** | Never (doc 16 §6.2). |
| Reading OAuth tokens or rewriting the user's Claude status line for usage (OpenMausBot, Paperclip, Codync) | **Skip** | Unmodified binaries; official limit signals only. |
| Typing into the user's live terminal sessions (gawkbot) | **Skip** | Touches the user's own `~/.claude` sessions; outside the Bot sandbox. |
| Composio or office-wide connections (gawkbot, Codync, OpenMausBot Cloud) | **Skip** | Executor per-Bot grants are the moat. |
| "Mentions are context, not wakes" (Paperclip, now enforced) | **Already decided** | Our Rooms keep @everyone and Reply under a daily budget; Paperclip's enforcement confirms that handoffs, not mentions, should wake Bots across Rooms. |

### 9.1 Threat ranking (10-22) [I]

1. **Rakazo: the biggest threat.**
   - Its momentum is accelerating (+1,253★ in 8 days, 600 merged PRs in 30 days, 133 contributors).
   - Its Cloud is live, and native mobile, channels and voice are all shipped.
   - It is **closing the safety gap we lead on**: a per-destination egress gate, restricted egress by default, proposals behind cards, and security logging.
   - Its weak flank is the same: Claude consumer OAuth, now on a hosted product, and default-allow for shell and browser. It just turned down the sanctioned harness PR.
   - Our posture message gets *more* valuable if Anthropic ever enforces against it.
2. **OpenMausBot: the threat for our exact buyer.** But it is moving away from us: Full access, no-confirm automations and Cloud-first. Our "asks before it acts, on your machine" now contrasts with it more sharply than on 10-14.
3. **Codync: the dark horse.** Free, every platform, the official CLIs through ACP, doubling stars. A real switcher (#167) asked for our per-Bot config-home design. Its weak points are Auto by default, analytics on and one developer.
4. **Paperclip, OpenHuman, gawkbot:** references only. Paperclip is the company layer with posture getting worse, OpenHuman is pivoting to SaaS, and gawkbot has stalled and isn't OSI.

---

## 10. Sources (accessed 2026-10-22)

- **GitHub API** (repos, releases, search/commits, search/issues, contents, security-advisories) for all six repos.
- **Rakazo:** https://github.com/elie222/rakazo — `packages/adapters/src/pi-anthropic-oauth.ts`, `pi-oauth.ts`, `packages/core/src/action-approval.ts`, `CHANGELOG.md`, releases v0.2.0/v0.3.1/v0.3.3; PRs https://github.com/elie222/rakazo/pull/N for N = 1400, 1694, 1739, 1462, 1316, 1502, 1567, 1691, 1705, 1638, 1849, 1878, 1089, 1580; issues https://github.com/elie222/rakazo/issues/N for N = 1379, 1404, 1697, 1387, 1720; https://rakazo.com (homepage, FAQ, testimonials).
- **OpenMausBot:** https://github.com/milind-soni/OpenMausBot/releases (v0.1.86–v0.1.123); PRs /pull/N for N = 2930, 2853, 2870, 3014, 3024, 3052, 3259, 3156; issues /issues/N for N = 1883, 3207, 3108, 2765, 2770, 2693; `docs/analytics.md`, `shared/approval-mode.ts`, `server/plan-usage.ts`; https://www.openmausbot.com/pricing.
- **Codync:** https://github.com/leepokai/Codync/releases (v2.1.0–v2.23.0, incl. v2.11.1); issues /issues/N for N = 167, 116, 136, 143, 174, 176, 110, 115; `docs/features/analytics.md`; https://www.codync.dev; App Store id6760984418 (iTunes lookup); https://news.ycombinator.com/item?id=49993772.
- **gawkbot:** https://github.com/najmuzzaman-mohammad/gawkbot (README, LICENSE, releases); issues /issues/N for N = 1256, 1257, 1240, 1241; https://gawk.bot; HN items 47899844 and 49531991.
- **Paperclip:** https://github.com/paperclipai/paperclip/releases (v2026.1001.0, v2026.1005.0, v2026.1012.0); issues /issues/N for N = 14182, 14093, 14104, 13889, 13805, 15958; PRs #13686, #14577, #14915, #14967, #16486, #16976, #17046; https://github.com/paperclipai/paperclip/security/advisories; https://paperclip.ing; https://api.npmjs.org/downloads/point/last-week/paperclipai.
- **OpenHuman:** https://github.com/tinyhumansai/openhuman/releases and /security/advisories; docs `docs/gitbooks/en/features/approval-gate.md`, `privacy-and-security.md`, `developing/providers/claude-code.md`; PRs #6949, #7083, #7154, #7162, #7465, #7725; https://tinyhumans.ai/pricing; https://news.ycombinator.com/item?id=50079329.
- **Policy:** https://code.claude.com/docs/en/legal-and-compliance (re-fetched 2026-10-22).
- **Search:** HN Algolia `search_by_date` since 2026-09-22 for every project name (only Codync had a hit); arctic-shift Reddit (no hits).
