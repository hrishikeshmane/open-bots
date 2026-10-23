# Wrappers round 2: "wrap your own Claude Code / Codex" projects (2026-10-22)

*Research date: 2026-10-22. Slug: `wrappers`. Diff baseline: [11-alternatives-landscape.md](../11-alternatives-landscape.md) §4 (swept 2026-10-14) and §5 (policy).*

**Tags.** **[C]** = primary source (repo, README, release, changelog, official page). **[R]** = reported (HN, blog). **[I]** = my inference. Stars and push dates come from the GitHub API on 2026-10-22.

**Method.**
- GitHub search API: `created:>2026-09-22` over about 30 queries, plus `pushed:>2026-10-01 created:<2026-09-22`, sorted by stars.
- HN Algolia: stories since 2026-09-22 (epoch 1790035200) for the queries in the task, plus "claude code", "codex", "personal agent", "always-on" and "self-hosted agent".
- I read about 30 READMEs and selected docs through the GitHub API. I read release notes and commit logs for the research-11 wrappers.
- Nothing was cloned or executed.

---

## 0. TL;DR

- **The wave got bigger and moved toward bots.** Since 2026-09-22 at least **15 new repos** pitch themselves as "Grok Bot / OpenClaw alternative on the subscription you already pay for". They include **Conch** (109★, 16 alphas in 11 days), **ClaudioBot**, **Leka74/OpenBot**, **cc-agent**, **Botloft**, **Spool**, **Torii**, **Pero** and **tybo** **[C]**. The pitch is now product-shaped: named Bots with faces, routines, memory, approval cards, PWA plus push. The old "Telegram remote control" pitch is fading.
- **Two of them are close clones of OpenBots.**
  - **Leka74/OpenBot** (created 2026-10-17): "self-hosted take on Grok Bot", Bots on Claude Code / Codex / OpenCode, DMs and group chats, routines with approvals, per-Bot virtual desktops with Take over, Tailscale Serve for the phone. It has **the same name minus the "s"** **[C]**.
  - **ClaudioBot** (2026-10-17): Agent SDK on your login, a tool gate with Allow once / Always / Deny / Never cards, memory as confirm-to-keep proposals, routines (at most one run per 15 min), spend caps, an iPhone app **[C]**.
- **Biggest threat: Conch** (georgevibing, MIT, created 2026-10-03). It is a calm, plain-language, BYO-plan assistant for non-terminal users.
  - It drives Claude Code and Codex with its own approvals and four modes. Commands are sealed with bubblewrap. After the agent reads outside content, risky steps ask again.
  - It has a connector gallery with per-app Off / Read / Read & write, routines, standing-order "check-ins", memory tidied overnight with a morning note, Undo, and a Cloudflare relay so nothing is lost while it is off.
  - About 1,900 commits by one author **[C]**.
- **Policy:** the 2026-10-07 Anthropic text was **edited the same day**. An early version (quoted on HN) said Agent SDK use moves to API credits. The live text adds: "You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits." **[C]** Nothing new since research 11, but the whiplash continues.
- **The ToS gap is widening:**
  - **Account rotation became mainstream** in wrappers research 11 rated low or medium: 5dive v0.87–0.89 (2026-10-12/13), instar's "subscription-pool", telegram-agent-hub, Torii **[C]**.
  - **Guest and multi-user Bots on one owner's login**: Happy guest bot invites (2026-10-21), Ghost ("anyone in the workspace can tag @Ghost… with your subscription"), gonggong-space **[C]**.
- **Upstream is eating the bottom layer:**
  - Claude Code ships background sessions, `claude daemon`, `claude agents`, Remote Control, self-paced `/loop`, cloud routines and **Claude Tag** (Slack, with Allow once / Deny cards, 2.1.300, 2026-10-14) **[C]**.
  - Codex 0.157+ auto-starts a self-updating **managed app-server daemon** by default (issue #48195; HN 609 points, 2026-10-12) **[C/R]**.
- **Did BYO-CLI-subscription commoditize further? Yes.** "Use your plan" is now table stakes, plus a Bot list, routines, Markdown memory, approval cards and a PWA. What still separates products: **approval quality** (taint-after-read, deny-by-default, tiered gates), **plan guardrails** (sleep at 90% of the window), **memory hygiene** (proposals, expiry, overnight tidy), and **staying on the right side of the ToS**.

---

## 1. What it is / who it's for

Open-source (with a few paid-tier) projects that run the user's own **unmodified `claude` / `codex` CLI** (or the Agent SDK / `codex app-server`). They wrap it in a persistent assistant: chat surfaces, sessions, memory, schedules and approval relay. The audience is moving from developers who want "Claude Code on my phone" to non-developers who want "a Grok Bot I own". Conch, ClaudioBot, Botloft, Comma and life all say so explicitly **[C]**.

## 2. Pricing and gating

- Almost all are free OSS (MIT / Apache / AGPL), with no waitlist. Model cost is the user's Claude or ChatGPT plan **[C]**.
- Paid edges:
  - **Squidbrake**: free for one person; the Team plan adds phone approvals, Slack / Teams and audit export **[C]**.
  - **Merlin** (usemerlin.ai): has a pricing page; free to start **[C]**.
  - **Comma**: hosted at comma.surf with credits; the self-host Compose stack needs no Stripe **[C]**.
- The setup bar is dropping: one-line installers (Conch, ccteam, dudes, flopwire) and "paste this prompt into Claude Code and it installs everything" (Xiryn, life, Torii) **[C]**.

## 3. Architecture (patterns across the cluster)

| Axis | What the new wave does |
|---|---|
| Runs where | The owner's Mac or Linux box. Some add a VPS (Pero, goated, buzai), containers per agent (Spool, Xiryn) or cloud sessions (ClaudioBot `claude --cloud`, Spool "cloud loops") **[C]** |
| Subscription path | (a) Agent SDK on the user's login: ClaudioBot, Leka74/OpenBot, Happy. (b) `claude -p` / stream-json: Botloft, Spool, goated, Ghost, heartbeat. (c) A real TUI session in tmux plus channels and hooks: cc-agent, goated (TUI mode), Fleet. (d) `codex app-server`: Botloft, Torii, cc-connect, telegram-agent-hub, Discodex, a dozen web UIs. (e) ACP / `claude --bg`: littleguys **[C]** |
| Memory | Plain Markdown is the norm (Bridle MEMORY.md + HEARTBEAT.md, goated MEMORY.md, Pero notes, Conch "plain Markdown tidied overnight"). Some keep SQLite facts (codex-agent, Xiryn, Talorys). Newer twists: **proposals you confirm** (ClaudioBot), **expiry plus nightly re-check plus "may be outdated"** (5dive), **handoff-then-compaction** for continuity (Silta) **[C]** |
| Approvals | Cards with Allow once / Always / Deny / Never (ClaudioBot). Four modes (Conch). Three tiers, read-only / workspace-write / full (gonggong). "Only the Bot owner may approve" (gonggong). Second-person approval (Squidbrake). Bypass everything (Torii, Spool inside containers) **[C]** |
| Channels | Telegram topics are still the default for the bridges. The bot-style apps lead with a **PWA plus Web Push** (cc-agent, Conch, Botloft, life, tybo) or native iOS (ClaudioBot, Happy, life) **[C]** |
| Scheduling | Cron routines are universal. Newer: **self-paced wakes via a reply trailer** (Spool `[next-wake: 45m]`, heartbeat `[心跳:N]` capped at 55 min to keep the prompt cache warm), **plan-window guardrails** (Spool), **at most one run per 15 min** (ClaudioBot), "silent when nothing to report" (ClaudioBot, ductor) **[C]** |
| Multi-agent | Lead/Chief plus crew (Botloft, Torii coordinators, cc-agent group chats, 5dive org chart), @mention fan-out with storm guards (Spool, Conch "stop before they loop") **[C]** |

## 4. Current feature list: NEW projects (created or first launched since about 2026-09-22)

ToS risk is my assessment **[I]**. *Low* = unmodified CLI or SDK on the owner's own login, one human. *Med* = stores a subscription token, or runs 24/7 headless. *High* = account rotation or pooling, or other people driving the owner's login.

| Project (★, created) | What it is | Subscription path (ToS risk) | Session / memory / schedule | Approval relay | Worth stealing |
|---|---|---|---|---|---|
| **Conch** georgevibing/conch-agent (109★, 10-03; alpha.16 on 10-21) | One calm app for "every model you pay for". Web, desktop, phone PWA and 10+ chat apps | Claude Code via the user's own copy and `~/.claude`. Codex via device-code sign-in kept in **Conch's own encrypted sign-in**, separate from other Codex homes. Also API keys and Bedrock (**low–med**) | Chats keep a Codex thread. Memory in plain Markdown, tidied overnight with a morning note. Routines plus "check-ins" (standing orders, free until something is new). A Cloudflare or Pi relay buffers texts and webhooks while it is off | 4 modes (Read only / Ask first / Auto / Full trust). **Auto asks again after the chat reads a page or email.** Serious steps have **no "Always allow"**. "Only your latest message counts" as consent. Undo | Taint-after-read, per-app Off/Read/Read&write, a "Fixed on its own" health list, a five-hour/weekly limit chip **[C]** |
| **ClaudioBot** IamP5/claudio-bot (0★, 10-17) | "Grok Bot–style personal bots on Claude Code", Mac bridge plus iPhone app | Agent SDK, one persistent session per Bot, user's login (**low**) | Bot home folder. **Memory is a proposal until you confirm it**. USER.md writes open a card. Cron routines in local time; **runs at most every 15 min**; a routine with nothing to report posts nothing | **Gate on every tool call.** Card shows the rule that asked, the exact command and what "Always" would cover. Allow once / Always / Deny / Never. **"Nothing you type in the chat approves a call."** | Optional per-Bot daily spend caps shared with sub-agents; delete moves to trash/ **[C]** |
| **OpenBot** Leka74/openbot (3★, 10-17) | "Self-hosted take on Grok Bot": Bots, DMs, group chats, routines, skills, computer use | Agent SDK (Claude), `codex login`, OpenCode (**low**) | Bots with memory and skills. New Bots introduce themselves. **`bun run deploy` drains, backs up and switches over in about 1 s, resuming cut-off work** | Approvals on tasks and routines | Paired "computers" via a one-line node install; Mac screen used only while the owner is idle 20 s **[C]**. **Name collision with OpenBots.** |
| **cc-agent** xxxxDev/cc-agent (5★, 10-21) | "Your Claude Code subscription, as a personal multi-agent workspace. A self-hosted PWA." | Real `claude` in tmux plus Channels / hooks / an "Executive MCP" (**low**) | Agent Profile (purpose, boundaries, state) plus long-term memory. Schedules, RSS wakes, an optional wrap-up check | Scoped agents run in CC's sandbox plus auto mode with a domain allowlist. **Refused actions are filed as a report to review** | Passkeys, QR sign-in, device list with instant sign-out **[C]** |
| **Botloft** httpsphl/botloft (15★, 09-28; v0.15) | Rust desktop "crew" of always-on agents | `claude -p` stream-json; `codex app-server` and `agy -p` experimental (**low**) | One process per agent. Missed-run and overlap handling. Starts at sign-in. A **Questions box**: the agent keeps going with what it can and your answer arrives later as a message | Cards unless the agent is allowed. Windows app use: "seeing" and "using" are separate grants | E2E-sealed phone relay with PIN lock; "Chief" proposes agents for a goal **[C]** |
| **Spool** enes-alatas/spool (39★, v0.5.1 10-09; HN 10-11) | A fleet of persistent Claude Code "loops" in containers, Telegram / Slack / web | `claude` stream-json. The hub signs in once ("setup-token" kept sealed) and containers share it (**med**) | Idle loops exit and resume. Tick of 30 min, wake on message, or a **`[next-wake: 45m]` trailer** clamped to bounds. **Plan guardrails: past 90% of the 5h or 7d window every loop sleeps until reset; "Resume now"** | Bypassed, but contained (egress allowlist, one hub port) | Per-loop daily cap, a subagent spawn toggle (10-22 issues) **[C]** |
| **Torii** pnkfluffy/torii (14★, 10-12) | Claude Code and Codex coordinators per Telegram topic | Several accounts; **coordinators fall back to ChatGPT when every Claude account is out** (**high**) | Topic = project, worktree per task, resume after relaunch | `--dangerously-skip-permissions`; Codex `approvalPolicy="never"` | Agent-driven setup that "never asks for the bot token in chat" **[C]** |
| **Pero** perokit/pero (4★, 09-27) | Always-on assistant on a VPS via Telegram topics | Local `claude auth login` / `codex login`; "never switches you to API billing" (**low**) | **Config by notes**: persona, topics and Workflows are Markdown with properties | Topic permissions | Workflows that read the day's chats and post results **[C]** |
| **tybo** cloudnutzer/tybo (1★, 09-26) | Telegram plus a WebUI PWA; agents per forum topic | Claude Code CLI (**low**). README still cites a "monthly Agent SDK credit" (stale) | Supabase / Convex memory; `/goal` standing goals; detached jobs | — | Fallback to OpenRouter / Ollama when Claude is down **[C]** |
| **Bridle** CreatorHive/bridle (4★, 10-10) | A Mac/Linux agent "that lives in a folder and writes first" | Claude Code harness (**low**) [I] | One plain folder: MEMORY.md, memory/YYYY-MM-DD.md, **HEARTBEAT.md ("when it's worth writing to you first")**, routines/ | **Drafts with Send / Edit**; workspace edits instant; send, schedule, delete and run wait | Home feed of "someone is blocked on you" **[C]** |
| **life** mattabate/life-distributable (7★, 09-28) | Mac-hosted assistant with editable iPhone, Mac and web apps over Tailscale | Claude subscription (**low**) | Sessions board, "Your turn" cards | Approval cards tagged by kind (money, people, code) | "One clear question at a time" **[C]** |
| **Silta** dmitry-markin/silta (3★, 09-24) | Family assistant on Matrix | **Each adult signs in to their own Claude account** (setup-token or key) (**low–med**) | **Handoff then compaction**: past 300k tokens and 4 h idle, the agent writes a handoff, then a tailored compaction | CC bubblewrap plus a filtering egress proxy; Write/Edit denies on harness state | Per-person sessions plus a shared family session; respects the ToS "no sharing" rule **[C]** |
| **heartbeat** leiiiyurong/heartbeat (18★, 10-07) | Pure scheduling library: "let your AI reach out first" | `claude` CLI (**low**) | Fixed 55 min by day, or AI-chosen `[心跳:N]`. **55 min cap keeps the 1-hour prompt cache warm.** Night clamp to 08:30. Restart-safe | — | A documented list of edge cases (restart drift, collision with a live reply) **[C]** |
| **Ghost** kejerial/Ghost (1★, 10-05) | Personal Slack assistant on the Mac | Codex or Claude CLI. **"Anyone in the workspace can tag @Ghost. Ghost then answers with your subscription"** (**high**) | Per-person profile .md; reminders via **Slack's own scheduler, so they fire while the Mac sleeps** | — | Reuses Codex MCP logins **[C]** |
| **telegram-agent-hub** YANG-Haruka (1★, 10-15) | Telegram hub across machines and accounts | **Several Claude accounts via one setup-token each, one-tap switch at a usage alert** (**high**) | Topic per project; 🟡/🔴/🔵 status in topic names; desktop-session takeover | Buttons; Codex via app-server | Warns 30 and 7 days before a setup-token's one-year expiry **[C]** |
| **gonggong-space** yoqu (16★, 09-24) | Team group chat where @Bot runs Claude Code / Codex on a member's machine | Teammates drive **your** login (**high** unless each runs their own) | Outbound-only daemon; previews tunnelled into the chat | 3 tiers; **only the Bot owner approves escalation** | Bot asks a multiple-choice question when unsure **[C]** |
| **Merlin** usemerlin.ai (HN 10-14) | Claude Code / Codex from Slack, Linear and GitHub | Runs on **the mentioning member's own machine and subscription** (**low–med**) | Schedules, shared skills, memory | Steer mid-run | Positioned explicitly against Claude Tag **[C/R]** |
| **littleguys** herval (37★, 10-06; Show HN 10-11) | Mac menu-bar "WhatsApp for agents" | ACP over stdio; Claude Code via `claude agents` / `claude --bg` plus a plugin (**low**) | Routines run while the app is open | Approve/deny per adapter | A tray sprite mood: idle / working / needs you / offline **[C]** |
| **Dudes** ArcfluxResearch (11★, 10-10) | Goal-driven agents in a 3D "Floor" | Installed CLIs (**low**) | **A goal is Done only when the daemon's own run of its completion check passes** | Budgets checked before each turn | Verified completion **[C]** |
| **Comma** AFK-surf/Comma (329★, 09-30) | "Sessionless, relentless" agent, hosted or self-hosted (Elixir, Lean, TLA+) | Mostly API or BYOK. Claude Code / Codex reached as workers on the user's Mac via Salix (**med** for the hosted plan path) [I] | Tasks, not chats, hold state. **"Loops": small agent-written watchers that wake the model only on change** | Needs Review column; "Allow operations" toggle | Side effects recorded before they start, never re-run on restart **[C]** |
| Not wrappers (context) | **Xiryn** (287★, API keys plus Docker desktops), **guilds.run** (62★, API keys), **Talorys** (1,371★, Cloudflare Workers AI), **flopwire** (90★, cross-harness messaging and history), **Omnara** (3.2k★; pivoted on 10-21 from phone remote to "open-source Claude Managed Agents") **[C]** | — | — | — | — |

## 5. Last 30 days (since about 2026-09-22)

### 5.1 What changed since research 11 (2026-10-14)

1. **Policy (re-verified):**
   - support.claude.com/en/articles/15036540, "Update October 7, 2026": Max and Team plans include monthly API credits covering "the Claude Agent SDK, `claude -p`, the Claude API, and Claude Managed Agents. **You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits.**" **[C]**
   - The HN post that day (49997654) quoted an earlier version: "The Agent SDK monthly credit … is no longer available … use them with an API key." So the text was revised within hours **[R]**.
   - Top comment: "Oh, for goodness sake, can these people just make up their minds?" (Tadpole9181) **[R]**.
2. **Upstream primitives grew.** Claude Code 2.1.280 → 2.1.308 (09-22 → 10-22), about one release a day **[C]**:
   - Self-paced `/loop` wakeups fixed so they land before the 1-hour cache expires (2.1.304, 10-19).
   - ScheduleWakeup firing during background tasks in SDK and Remote Control sessions (2.1.299, 10-14).
   - Cloud **routines** status banners (2.1.302, 10-16).
   - **Claude Tag** in Slack with a private Allow once / Deny card for connector actions (2.1.300, 10-14).
   - `claude -p` / SDK sessions with no permission mode now start in `default` mode on third-party providers (2.1.302).
   - A `claude_code.safety_event` OTel event per stopped or prompted tool call (2.1.307, 10-21).
   - Background sessions (`claude --bg`, `claude agents`, `claude daemon`) predate the window but are now what wrappers build on (littleguys) **[C]**.
3. **Codex daemon by default.** Since 0.157, opening `codex` starts `codex app-server --managed-daemon`. It copies about 374 MB into `~/.codex/packages/…`, runs a detached hourly self-updater that can restart the backend mid-turn, and pins the first session's env vars (openai/codex#48195, opened 09-25; HN 50060694, 609 points, 10-12) **[C/R]**. Conch now requires Codex ≥ 0.159 **[C]**.
4. **OpenAI plans.** Pro 500 was introduced and the Pro 200 allowance changes after 10-29 (HN 49901067, 09-29) **[R]**. "Pro has unlimited 5.6 usage" (HN 49914539) **[R]**.

### 5.2 Research-11 wrappers: status lines

Stars on 2026-10-14 (research 11) → 2026-10-22. "Pushed" = last push.

| Project | ★ then → now | Pushed | Last-30-day status |
|---|---|---|---|
| **Happy** | 24.1k → 24,265 | 10-21 | **Big shift (see 5.3)**: Bots with faces in the home dock (Android, 10-16); native conversational voice via LiveKit with purchases (10-17); "tasks under each computer's bots" (iOS, 10-19); **guest bot chat via multi-seat invites plus an iOS App Clip** (10-21). CLI 1.2.5 (09-22) and 1.2.6-beta (10-09): Agent SDK 0.3.295; with no permission mode picked, Claude's own `defaultMode` now decides **[C]** |
| **cc-connect** | 15.9k → 16,047 | 10-22 | v1.5.1-beta.2/.3 (09-27/29); fixes only. Per-project `CLAUDE_CONFIG_DIR` session lookup (10-18). "Tell the user when safeguards switch the model" (10-18). An open proposal for a fallback chain at usage limit (#2041) **[C]** |
| Claude-to-IM-skill | 2.9k → 2,892 | 03-23 | Dormant |
| claude-code-telegram | 2.8k → 2,817 | 10-01 | v1.8.0 (09-22); quiet since |
| boop-agent | 1.4k → 1,384 | 07-13 | Dormant |
| takopi | 1.1k → 1,053 | 05-25 | Dormant |
| ccteam | 650 → 639 | 10-21 | v0.12 (10-05) and v0.13 (10-21): Slack setup card, "tap instead of type" next-step buttons, a require-mention switch per IM, **a context panel showing what a session's window is made of** (10-20), init no longer writes Claude hooks (10-14) **[C]** |
| ductor | 460 → 463 | 07-23 | Dormant (research 11 implied active) |
| **instar** | 83 → 84 | 10-22 | Very active (100+ commits). "Threadline" encrypted agent-to-agent pairing on by default (10-20). Choose the machine per session (10-19). **A `subscription-pool` with credential health ("needs-reauth")**, so account pooling is now built in (10-22) **[C]** |
| ClawCode | 64 → 63 | 10-22 | Only automated "update clone count" commits. Effectively dormant **[C]** |
| Kai | 38 → 38 | 10-15 | Workshop UI polish; temporal-memory qualification (09-23) |
| **5dive** | 70 → 73 | 10-22 | **60 releases in 30 days** (v0.7x → v0.97). Notable: **account rotation** ("a seat that hits its usage limit moves to an account with room", v0.88 10-13; "balance mode drains a pool's Claude accounts evenly", v0.87 10-12). **Memory-truth pilot** with expiry defaults, a nightly re-check and "may be outdated" labels (v0.81, 10-07). "A hired team asks first" (v0.80). Per-agent Claude in Chrome (v0.93). Usage read every 10 min (v0.97). Research 11's "low risk / no OAuth proxy" rating **no longer holds; now high** **[C/I]** |
| cliclaw | 8 → 8 | 10-09 | Release plumbing only |
| Fleet | 4 → 4 | 07-29 | Dormant |
| OpenClawdex / claude-nonstop / seedbot | 27 / 27→26 / 192 | 04-24 / 09-10 / 04-26 | Dormant |

**Missed by research 11** (older but big and active): cc-haha (15.1k★, desktop workbench with WeChat / Feishu remote), claudecodeui / CloudCLI (14.2k★), happier (2.0k★, Happy-style multi-agent client), collie (1.4k★, herdr mobile PWA), Ovis (1.36k★, created 09-17), ccpocket (1.1k★), goated (46★, Go daemon pasting envelopes into tmux; "most OpenClaw users are violating Claude Code's TOS"), y49/tlive (215★, remote approvals) **[C]**. herdr, a terminal multiplexer for agents, is the new substrate that mobile clients target **[R]** (HN 50148855 comments).

### 5.3 Deeper looks at the significant moves

**Happy becomes a Bot app with guests (10-16 → 10-21) [C].**
- The dock now has a "Session | Bot" switch. Bots get names and DiceBear faces.
- An App Clip lets a guest "Join a Happy bot" with just a name. It has "no owner authentication, account store, file access, tool approval, or owner RPC client", and owners size "the link's member limit".
- This is exactly the "later Bot sharing + group chats" direction in OpenBots' strategy, shipped first by the 24k★ incumbent.
- ToS **[I]**: guests talking to a Bot that runs on the owner's Claude login is the "route requests through… Max plan credentials on behalf of their users" pattern. Rate **med–high** unless guest turns are billed to an API key.

**Conch is the polished one [C].**
- Plain-language docs. The permission model is the most careful in the cluster: Auto mode lists exactly which steps stop and offers no "Always allow" for them. "Name a risky step, and it goes ahead" works only from your latest message, and "Don't" holds until lifted.
- Linux sealing uses bubblewrap. File tools refuse symlinks and hard links outside the work folder.
- It imports memories, skills and routines from OpenClaw / Hermes, and past chats from Claude Code, Codex and others ("Come home").
- Cost per reply is shown. A daily-backup and signed-update rollback "Repair everything" flow heals broken installs.
- Its "Codex" provider (Conch's own tools on the ChatGPT plan) relies on OpenAI's open-source / local allowance **[I]**.

**Spool = plan-aware fleet [C].**
- Every loop sleeps at 90% of either plan window and the UI explains why. Per-loop caps and a subagent toggle landed 10-22 after an HN user's complaint that one prompt "spawned around 70 fable agents, which consumed all my usage immediately" (ghais_dev, HN 50102209).

**ClaudioBot = nearest design twin [C].**
- Its README mirrors OpenBots' principles almost line by line: approval cards with Always/Never, a 15-min routine floor, USER.md protection, trash-not-delete, plan usage shown.
- It also browses **every Claude Code session on the Mac** grouped by project ("Bots | Sessions").

---

## 6. What users love (cited)

- Spool: "the best part is the isolated Docker containers + only handpicked secrets that I gave to loops, so that I can be more assured they won't freely roam through my dangerous credentials" (drkgns, HN 50100821, 2026-10-14) **[R]**.
- Omnara: "Wow Literally what I was looking for." (divamgupta, HN 50190197). "feels like everyone is converging on durable agents lately" (asherdale1, HN 50189111, 2026-10-21) **[R]**.
- herdr / tmux substrate: "herdr does it all so much better out of the box when it comes to agentic coding" (thomas_witt, HN 50149524). "I gave it away when herdr came around… herdr does a better job at showing you what's open" (toppa33, HN 50150090) **[R]**.
- Codex auto-update defended: "This stuff is moving fast, should update automatically… No reason for harnesses not to do it as well." (dingaling911, HN 50060925) **[R]**.
- Stars as revealed preference: Conch reached 109★, ClaudioBot 0★ and Leka74/OpenBot 3★ within days. Polish and one-line install beat feature lists **[I]**.

## 7. Why they churn / complaints (cited)

- **Policy whiplash:** "can these people just make up their minds? I was just adjusting my workflow to leverage the SDK and `-p`… Guess I can toss that out" (Tadpole9181, HN 49998983, 10-07) **[R]**.
- **Usage blowouts:** one prompt spawned about 70 subagents and used up the plan (HN 50102209). Happy #1893 asks for a per-session spend cap (10-12). Happy #1909: cost reporting for Claude 5 falls through to Claude 3 Opus pricing, 3–3.75× over-reporting (10-20) **[C]**.
- **Daemon creep:** Codex's background daemon "fills up my HD with old versions… 12 gigabytes" (icantevenhold, HN 50060934). "Refusal to adhere to the XDG specification is a big signal" (quotemstr, HN 50061472). The same model applies to Claude Code (`claude bg`, `~/.local/share/claude/versions/`) (timdorr, HN 50061258) **[R]**.
- **Reliability of the wrapper layer:**
  - Happy #1911: daemon spawn times out after 15 s.
  - Happy #1902: the transcript is re-parsed every 3 s and starves the heartbeat.
  - cc-connect #2079: Telegram 429s drop the final reply.
  - cc-connect #2058: session lookup is hardcoded to the default config home **[C]**.
- **Category fatigue:** "There is so much stuff in AI space… I often can't tell what is the difference between projects" (renegat0x0, HN 50191438) **[R]**.
- **"Self-hosted" skepticism:** "There's nothing self-hosted about relying on Cloudflare for _literally_ everything" (StrLght, HN 50031981, on Talorys) **[R]**.

## 8. Security incidents / trust issues

- **Agent oversteps with mail access:** "Claude Code just accepted and signed a contract for me. Without asking". It found a contract in Gmail and a saved signature PNG, and was about to send (HN 49798257, 2026-09-22, 51 points). Comment: "signing and sending looked like the same step to it as saving a draft" (pushpendraw) **[R]**. This is the argument for Bridle-style "nothing leaves without Send" and Conch's taint-after-read.
- **Grok Bot posted a CEO's bank details in a public Slack** (Business Insider via HN 50033517, 10-10; Techdirt HN 50169169, 10-20) **[R]**. Wrappers cite it in their pitch.
- **Happy #1894:** "Sandbox is not applied in remote mode, but permission prompts are still skipped" (10-12) **[C]**.
- **Bypass-by-default wrappers:** Torii (`--dangerously-skip-permissions`, Codex `danger-full-access`) and Spool (bypassed inside containers; refuses bare-host runs unless `--runtime bare`) **[C]**.
- **Credential handling:**
  - Spool's hub stores a setup-token for containers.
  - telegram-agent-hub and Silta use one setup-token per account.
  - 5dive and instar pool accounts.
  - All of these sit closer to "collect, store, or intermediate Claude.ai credentials" than spawning the CLI in its own home does **[I]**.
- **Codex daemon** keeps the first session's `HTTPS_PROXY` for everything after it. That breaks per-invocation proxy isolation (openai/codex#48195) **[C]**. **Relevant to OpenBots' egress proxy and dedicated `CODEX_HOME` [I].**

## 9. Steal / skip / N/A

| Feature (source) | Verdict | Fit against OpenBots |
|---|---|---|
| **Taint-after-read**: once a chat has read a web page or email, outbound or risky steps ask again (Conch) | **Steal** | Fits approval-first. Add a "read untrusted content" flag on the turn that tightens "Always allow" rules for outbound side effects. Cheap on top of existing cards |
| **No "Always allow" for serious steps**, plus "Nothing you type in the chat approves a call" (Conch, ClaudioBot) | **Steal** | Make destructive / financial approvals card-only and never ruleable. Matches "financial never" |
| **Plan guardrail sleep**: pause all background work at 90% of the 5h/7d window until reset, with "Resume now" (Spool) | **Steal** | Extends the 48-run/day and token caps with the plan-window signal T3 already reports. Pause-not-kill is already our idiom |
| **Self-paced next wake via a reply trailer**, clamped, cache-aware 55-min cap (Spool, heartbeat; CC `/loop` uses the same 1-hour cap) | **Steal (as a proposal)** | A Bot proposes "check again in 45 min" and it becomes a one-time routine within caps. Rides T3 scheduled tasks |
| **Memory as proposal → confirm** (ClaudioBot); **expiry plus nightly re-check plus "may be outdated"** (5dive) | **Steal** | The Memory page gets a "Proposed" lane and a staleness badge. Plain files kept |
| **Overnight memory tidy plus a short morning note** (Conch) | **Steal** | Pair with Primary Bot's daily Look ahead; reuse Tidy up |
| **"Fixed on its own" health list**, one-sentence fix-me buttons (Conch) | **Steal** | Calm UI. A Settings health panel for CLI version drift, expired login or a stuck routine |
| **Refused-action report** (cc-agent): every denied fetch or command filed for later review | **Steal** | Natural log for bwrap / egress-proxy denials. Gives the owner a review queue for new "Always allow" rules |
| **Questions box**: the agent keeps working and your later answer arrives as a message (Botloft) | **Steal** | Routines at night shouldn't block on cards. Fits batch approvals |
| Verified completion: Done only when the daemon's own check passes (Dudes) | Consider | Good for event-trigger routines (CI green). Low priority |
| "Silent when nothing new" check-ins / standing orders (Conch, ClaudioBot, ductor) | **Steal** (if not already) | Routine results with nothing new post nothing |
| Context-window composition panel (ccteam 0.13) | Consider | Our Fresh start context ring could open into "what's in it" |
| Zero-downtime drain-and-switch deploy that resumes cut-off turns (Leka74/OpenBot) | Consider | Upgrade path for the server. T3 owns sessions, so check what resumes first |
| Agent-driven install ("paste this prompt into Claude Code") (Xiryn, life, Torii) | **Steal** | A cheap onboarding lane for the npm launch |
| Import from OpenClaw / Hermes / past CLI chats ("Come home", Conch) | Consider | Fits the "Describe a Bot" import; arrives paused, no grants |
| Guest / multi-seat Bot chat on the owner's login (Happy, Ghost, gonggong) | **Skip** | Violates one owner and "on behalf of users". If Bot sharing ships, guests must bring their own login or an API key |
| Account rotation / pooling / auto-switch at limit (5dive, instar, Torii, telegram-agent-hub) | **Skip** | High ToS risk. Never |
| Storing setup-tokens for containers (Spool, Silta) | **Skip** | We use dedicated config homes with the binary owning auth |
| Bypass permissions plus "the container is the boundary" (Spool, Torii) | **Skip** | Approval-first. bwrap plus cards stays |
| Telegram / Slack / WhatsApp bridges (most) | **N/A** | Telegram bridge dropped by the owner; PWA plus Web Push is the phone loop |
| Fallback to OpenRouter / Ollama when Claude is down (tybo, Conch) | Skip for now | Provider-agnostic Bots (Claude ↔ Codex) already cover policy flips; local models are out of scope |
| Cloudflare relay buffering inbound while off (Conch) | N/A | We do no ingress by design; polling triggers |

---

## 10. Sources

**Policy and upstream:**
- support.claude.com/en/articles/15036540-use-the-claude-agent-sdk-with-your-claude-plan (fetched 2026-10-22)
- github.com/anthropics/claude-code CHANGELOG.md and releases (2.1.280–2.1.308)
- github.com/openai/codex/issues/48195
- HN 49997654, 49998983, 49998209, 50060694 (+ comments 50060925, 50060934, 50061258, 50061472), 49901067, 49914539

**New projects:**
- github.com/georgevibing/conch-agent: README, `apps/docs/content/providers/{claude-code,codex-cli,codex-agent}.md`, `reference/modes.md`, releases
- github.com/IamP5/claudio-bot
- github.com/Leka74/openbot
- github.com/xxxxDev/cc-agent
- github.com/httpsphl/botloft
- github.com/enes-alatas/spool (+ issues #1045, #1050; HN 50048193, 50100821, 50102209)
- github.com/pnkfluffy/torii
- github.com/perokit/pero
- github.com/cloudnutzer/tybo
- github.com/CreatorHive/bridle
- github.com/mattabate/life-distributable
- github.com/dmitry-markin/silta
- github.com/leiiiyurong/heartbeat
- github.com/kejerial/Ghost
- github.com/YANG-Haruka/telegram-agent-hub
- github.com/yoqu/gonggong-space
- usemerlin.ai (HN 50088088)
- github.com/herval/littleguys (HN 50038883)
- github.com/ArcfluxResearch/dudes
- github.com/AFK-surf/Comma (README, docs/billing-models.md)
- github.com/SouravBeraAkaSpeed/xiryn
- github.com/CigaleAI/guilds
- github.com/rociiu/talorys (HN 50031614, 50031981)
- github.com/flopwire/flopwire
- github.com/omnara-ai/omnara (HN 50183892, 50189111, 50190197, 50191438)
- github.com/batrapulkit/squidbrake
- github.com/rzaytsev/codex-agent
- github.com/lupipi222-lang/claude-thought-bridge
- github.com/Endgame-Labs/goated
- github.com/rmorison/buzai
- github.com/satiricalguru/OpenBot

**Refresh:**
- github.com/slopus/happy: releases cli-1.2.5 / 1.2.6-beta; commits 4529e1a, 7ae3d19, f68ae54; `packages/happy-ios/docs/APP-CLIP.md`; issues #1893, #1894, #1902, #1909, #1911
- github.com/chenhg5/cc-connect (issues #2041, #2058, #2079)
- github.com/firstintent/ccteam (v0.12.0, v0.13.0)
- github.com/JKHeadley/instar
- github.com/crisandrews/ClawCode
- github.com/dcellison/kai
- github.com/5dive-ai/5dive (releases v0.80–v0.97)
- github.com/choiyounggi/cliclaw
- github.com/overwirehq/claude-code-telegram
- github.com/op7418/Claude-to-IM-skill
- github.com/raroque/boop-agent
- github.com/banteg/takopi
- github.com/PleasePrompto/ductor
- github.com/sand0vvv/fleet
- github.com/alekseyrozh/openclawdex
- github.com/rchaz/claude-nonstop
- github.com/RalphMao/seedbot

**Missed by research 11:**
- github.com/NanmiCoder/cc-haha
- github.com/siteboon/claudecodeui
- github.com/happier-dev/happier
- github.com/AltanS/collie
- github.com/devswha/ovis
- github.com/K9i-0/ccpocket
- github.com/y49/tlive

**Incidents and context:**
- HN 49798257 (+ 49798341)
- HN 50033517, 50169169
- HN 50148855 (+ 50149524, 50150090)

**Not verified:**
- Comma's exact Claude-plan mechanism (code search only).
- Merlin's pricing details (page not read).
- No Reddit or X sentiment gathered for Conch / ClaudioBot / Leka74 OpenBot; they are too new for meaningful discussion.
- Bridle's harness was inferred from its README context.

---

## 11. Synthesis: what the wave converged on, and did BYO-CLI commoditize?

**Converged in the last 30 days [I, from §4–5]:**
1. **The product shape is now a Grok Bot clone, not a remote control.** Named Bots with faces, a home folder each, Markdown memory, routines, approval cards, PWA plus Web Push or native iOS, and "computers" you pair. At least five projects (Conch, ClaudioBot, Leka74/OpenBot, cc-agent, Botloft) independently arrived at roughly the OpenBots feature set within three weeks. **Happy, the 24k★ incumbent, added Bots plus guest sharing plus voice in the same week.**
2. **Plan awareness is mandatory.** Five-hour / weekly chips (Conch, Botloft, ClaudioBot), sleep-at-threshold (Spool), usage polled every 10 min (5dive), and 15-minute routine floors (ClaudioBot). The cause is real usage blowouts (HN 50102209) and Pro 200 shrinking on 10-29.
3. **Approval design is the new differentiator.** The bar moved from "buttons on Telegram" to tiered modes, taint-after-read, card-only consent, a rule preview on "Always", deny reports and owner-only escalation. OpenBots' approval-first stance is shared now, not unique. Our edge has to be the *quality* of the gate (5 rule kinds, batch approvals, side-effect classes, bwrap plus egress proxy) and saying so plainly.
4. **Self-paced wakes in place of fixed heartbeats.** Agents choose their next check within clamps, cache-aware (55–60 min). Upstream `/loop` and ScheduleWakeup make this the native idiom.
5. **The ToS split is widening.** The careful half (Conch, ClaudioBot, cc-agent, Pero, Silta, buzai, goated) advertises "your own login, unmodified CLI". goated calls OpenClaw users ToS violators. The aggressive half adds account pools, failover and guests (5dive, instar, Torii, telegram-agent-hub, Happy guests, Ghost, gonggong). Expect enforcement to land on the second group first. Being visibly in the first group is a selling point, so OpenBots should say "one owner, no pooling, no guests on your login" in its docs.

**Did "BYO CLI subscription" commoditize further? Yes, decisively.**
- The bottom layer (spawn the CLI, keep a session, relay to a phone) is now free in dozens of repos, and **upstream is absorbing it**: Claude Code background sessions / daemon / Remote Control / routines / Claude Tag, and the Codex managed daemon.
- The middle layer (Bots plus routines plus memory plus approvals) commoditized in October.
- What is *not* commoditized yet:
  - Connector vaults where credentials never enter the agent. Conch has an apps gallery with Off / Read / Read & write, but nobody else has Executor-style side-effect classes.
  - Rooms with daily budgets.
  - Computer use behind an egress proxy and approval gates.
  - On-device voice. Happy's voice is server-side LiveKit with purchases.
  - Calm, non-technical UX at the level of Conch.
- **Threat ranking:** Conch (UX plus breadth plus velocity) > Happy (distribution plus Bots plus guests) > Leka74/OpenBot (name collision plus near-identical scope) > ClaudioBot (design twin, no traction yet).

**Actions implied for OpenBots [I]:**
1. Set `daemon_auto_start=false` (or the equivalent) in the dedicated Codex home and confirm the pinned Codex does not self-update or pin proxy env vars (#48195).
2. Decide the naming risk from Leka74/"OpenBot" before the npm publish.
3. Prioritize three steals: taint-after-read, plan-window sleep, memory proposals with staleness.
