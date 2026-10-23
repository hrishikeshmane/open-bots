# oss-a: OpenClaw, Hermes Agent (Bot Mode), nanobot (HKUDS)

*Research date 2026-10-22. Baselines: `08-openclaw.md` (2026-10-14), `16e-openhuman-hermes.md` (Hermes half, 2026-10-14), `11-alternatives-landscape.md` §3.1/§3.8/§5. This file only records what is new or re-verified; architecture detail that did not change is cited back to those docs.*

**Legend:** **[C]** primary source (repo, release notes, official blog/docs, GitHub/npm/PyPI API); **[R]** reported (HN, Reddit, blogs, press); **[I]** my inference.

**Method.** `gh api` for repo stats, releases, advisories, commits and file contents; raw CHANGELOG and docs files; HN Algolia (stories and comments since 2026-09-20); Reddit via arctic-shift (r/openclaw, r/hermesagent, r/nanobot); official blogs via `r.jina.ai`. Nothing was cloned or run. Bing/DDG gave no usable results, so a few claims stay unverified (§8, §10).

---

## 0. TL;DR

- **Scale today (2026-10-22) [C]:** OpenClaw 392.8k stars (+0.9k in 8 days), Hermes 256.2k (+2.5k), nanobot 49.3k (flat). All MIT. Hermes has 33.8k open PRs and 16.7k open issues; OpenClaw 3.1k and 5.9k; nanobot 871 issues+PRs.
- **Release cadence over 30 days [C]:**
  - OpenClaw: 14 stable releases and 9 betas since 2026-09-19, including four "extended-stable" (LTS-style) backport lines.
  - Hermes: 9 releases (v0.21.4 to v0.22.4). One was cut from the wrong commit and replaced the next day.
  - nanobot: no tagged release since v0.3.5 (2026-09-15), but 539 commits.
- **What changed:**
  - **Hermes v0.22.0 (2026-10-14) puts Hermes Desktop Bot Mode almost exactly on top of OpenBots' product shape.** It ships a chat-based first-run setup on a free model, Connectors, Bot Screen with take-over, Simple mode, a usage-left chip, signed desktop apps and a Microsoft Store build, stable release channels, and live subagent panels.
  - **OpenClaw went mainstream through others.** Microsoft Autopilot (2026-09-25) is "built on OpenClaw", and Meta admitted Muse is OpenClaw-inspired (2026-09-22). Its own 30 days were mostly upgrade-safety work, plus a sidebar refresh, Skill Workshop 2.0 and public conversation links.
- **Security:**
  - No new OpenClaw repository advisories since 2026-09-11. The total is still 722. One new medium CVE appears in the global advisory database (2026-10-21).
  - Defaults are unchanged: sandbox off, exec `full`, ask `off`.
  - Hermes fixed four Tenable-reported dashboard auth bugs, including session takeover (v0.21.6, 2026-10-08).
  - The Hermes Telegram-group context leak (bednars.me, 2026-07-12) has no visible structural fix.
  - The Thai Finance Ministry "YOLO" story could not be re-verified from this host.
- **Hermes and Claude subscriptions: still a gray zone, now officially blessed.**
  - The `claude-subscription-directsdk` plugin is now **official tier** in the Nous catalog. It moved into `hermes-official-plugins` on 2026-10-10 and was re-pinned six times from 2026-10-07 to 2026-10-20.
  - It still runs a loopback relay with `ANTHROPIC_BASE_URL` set, and that relay **edits request bodies in flight**.
  - Anthropic's governing text is unchanged since 2026-10-07. No Anthropic statement about Hermes was found.
- **Biggest threat to OpenBots [I]:** Hermes Desktop Bot Mode. It has the same nouns as OpenBots (Bots, forever chat, routines, rooms of 2–6, take over), $90M behind it, a free first-run model, and a Claude-subscription path that Nous now ships as official.

---

## 1. What it is / who it's for

| | What | Who |
|---|---|---|
| **OpenClaw** | A local Gateway daemon with about 30 chat channels, a web Control UI, native apps, and heartbeat/cron; MIT, run by the OpenClaw Foundation **[C]** (08 §0) | Tinkerers and power users; now also the runtime under Microsoft Autopilot and NVIDIA RTX Spark laptop setup **[C]** |
| **Hermes Agent** | A Python agent plus messaging gateway, Electron Desktop with **Bot Mode** (profiles become named Bots), and a Nous-hosted Cloud; MIT **[C]** (11 §3.1, 16e §2) | Self-hosters who want model choice; Nous is now also targeting "Hermes for Businesses" **[C]** |
| **nanobot** | The "ultra-lightweight" Python personal agent from HKU Data Intelligence Lab: WebUI, a native TUI, SDK, chat channels, Dream memory; MIT **[C]** | Developers, local-model users, and the Chinese ecosystem (WeChat, Feishu, QQ, WeCom) **[C]** |

## 2. Pricing and gating

- **OpenClaw.** Free. The Foundation "sells nothing" **[C]** (08 §1.3). OpenClaw Enterprise was open-sourced on 2026-09-29 **[C]**. Microsoft Autopilot is "expanding to private preview at the end of this month", per the Foundation post of 2026-09-25 **[C]**.
- **Hermes.** The software is free (MIT).
  - **Nous Portal:** one subscription covers "300+ models" plus the tool gateway **[C]**. A user describes "Plus" as $20 with $22 of credits **[R]** (r/hermesagent 1xct3sj).
  - **v0.22 free tier:** a one-time `nous/welcome` trial model on first desktop launch, "once per OS user". A free "connectors-only identity" is created the first time you use a hosted app **[C]**.
  - **Hermes Cloud** and Docker `:stable` images exist. Funding: $90M, announced 2026-10-07 **[C]**.
- **nanobot.** Free, bring your own key or OAuth. There is a one-click Render blueprint, and its persistent disks need a paid Render plan **[C]**.

## 3. Architecture

### 3.1 OpenClaw (diff vs 08 §2)
- **Runs where / whose model.** Unchanged: one Gateway per host; `claude-cli` and `codex` app-server runtimes **[C]**.
  - **New:** 2026.9.7 (2026-09-30) adds "OpenAI's Agents API and **Sign in with ChatGPT (Beta)**" **[C]**.
  - **New:** **Decision models**, an optional fast typed-judgment model (TypeSafe Jev, or local "Kev"), exposed to plugins as `api.runtime.decisions.evaluate`. Blog post 2026-09-22 **[C]**. Steinberger: "Next version of OpenClaw uses a decision model to automatically decide between steer or queue" (X, 2026-09-23) **[R]**.
- **Memory.** Same tiers as before (08 §2.6). 30-day work is search robustness only (accents and Korean, keyword fallback). One user reports RAM growth of about 600 MB per day from memory reindexing since 10.1 (r/openclaw 1x9qc1v) **[R]**.
- **Approvals.** Unchanged defaults: "Sandboxing is off by default"; exec security "Default is `full` for gateway/node hosts"; ask "Default is `off`" (`docs/gateway/sandboxing.md`, `docs/tools/exec-approvals.md`, read 2026-10-22) **[C]**.
  - 10.5 hardening: "Plugin hooks must obtain fresh approval before changing trusted inline-approved tool arguments" and "Scheduled messages recheck permission at transport handoff" **[C]**.
  - **Skill Workshop 2.0 dropped approval-first:** "The Workshop migration retires approval-first settings… older proposal modes move to Off". Learned skills now save directly, with versions and Undo (CHANGELOG 2026.10.5) **[C]**.
- **Channels.** About 30, unchanged. 10.5 adds phone-call tasks that "carry a brief, accept instructions during the call, and return an outcome report" **[C]**.
- **Scheduling.** Unchanged engine (08 §2.7). 10.5 adds clearer `NO_REPLY` suppression guidance, and cron grants that are "rechecked" when they expire **[C]**.
- **Multi-agent.** 10.5 sidebar adds "Subagents and Processes panels… with targeted Stop controls" **[C]**. Team servers and "multiplayer" are now dogfooded in Focus Weeks (blog 2026-10-21) **[C]**. Steinberger is moving SQLite access to async workers: "a /goal with Astra that so far landed 575 PRs" (X, 2026-09-26) **[R]**.

### 3.2 Hermes Agent / Bot Mode (diff vs 16e §2, 11 §3.1)
- **Runs where.**
  - v0.22 runs "one messaging gateway and a single desktop backend per machine that serve all of your profiles" **[C]**.
  - Desktop is now a signed bundle: Windows MSIX/Store (Win 11 22H2+), and macOS on Apple Silicon only **[C]**.
  - Python 3.14 runtime. The codebase went from "1.06M to 698K lines (−34%)" **[C]**.
- **Whose model.**
  - Nous Portal, OpenRouter, keys, Codex app-server on a ChatGPT login, and local llama.cpp ("Local models in one click") **[C]**.
  - **Claude:** a core OAuth path that "routes as Claude Code" and "only works on a Claude Max plan with purchased extra usage credits" (`providers.md`) **[C]**, plus the official plugin (§8.2).
  - New opt-out: `auth.adopt_external_logins: false` "stops borrowing Codex CLI/Claude Code logins" **[C]**.
- **Memory.**
  - Built-in `MEMORY.md`/`USER.md` are unchanged; v0.22 now accepts hand-formatted files and scrubs secrets **[C]**.
  - External providers (Honcho, Mem0, Supermemory and others) moved out of core into catalog plugins **[C]**.
  - "Chats no longer reset on an idle/daily timer" (`session_reset` retired) **[C]**.
  - `sessions.auto_prune` "defaults to on": ended sessions idle for 90 days are deleted at startup. v0.22.3 then reverted this to opt-in **[C]**.
- **Approvals.**
  - Still pattern and denylist based with `smart` auxiliary-LLM auto-approve (16e §2.6) **[C]**.
  - v0.22 adds approval for cloud-metadata fetches, zsh/dash pipe-to-shell and `deno eval`; `approvals.deny` now works in sandboxes **[C]**.
  - **Reverted:** "Approval and clarify prompts that wait until answered… `approvals.timeout` still applies" **[C]**.
  - Card and address fills at checkout "need your confirmation" **[C]**.
- **Connectors (new).** "The agent can now act in hosted apps such as Linear and Notion through the Nous tool gateway… sign in once in your browser". There is a Connectors page and named multi-accounts (`work`/`home`). Plugins can declare OAuth clients that "Hermes signs in and refreshes" (v0.22.3) **[C]**.
  - **[I]** These credentials sit at Nous (hosted), not in a local vault.
- **Browser.** "Sign in to websites with your password manager… 1Password, Bitwarden or Hermes's own encrypted vault, and the model never sees the password". One-time codes are filled outside the conversation **[C]**.
- **Bot Screen (new, off by default).** "A bot running on a Linux gateway can have its own desktop that Hermes Desktop streams live. When it hits a login, a 2FA prompt or a CAPTCHA, you take the screen". With Docker, SSH or Singularity backends it runs "inside the sandbox, never on your host" **[C]**.
- **Channels.** About 30 (16e §2.1). The community reports phone usage as Telegram 31, Discord 15, Hermex 11, Conduit 7 out of 97 answers (r/hermesagent 1xcqglx, 2026-10-22) **[R]**.
- **Scheduling.** Cron "Self-healing schedules" (5/15/30-minute re-runs, quota parking, one catch-up), one alert per incident, `[CRON_FAILURE]`, `--paused` creation, and jobs that follow your main model unless `pinned` **[C]**.
- **Multi-agent.**
  - Bot Mode rooms hold 2–6 Bots. Each user message triggers up to **three serial rounds**. "Hard caps (10 messages per send, 3 rounds)", `@user` escalation with a **needs you** badge, Reply in thread, per-member **Compress history** (`bot-mode.md`) **[C]**.
  - Parallel rounds "were reverted; rooms run serially" **[C]**.
  - Subagents are visible live (F6, Ctrl+T, Desktop) with **Steer** and **Stop** **[C]**.

### 3.3 nanobot (diff vs 11 §3.8)
- **Runs where.** A shared local gateway; the WebUI ships inside the wheel. A native TUI ships in platform wheels from 2026-09-16 **[C]**. New: "connect to existing remote nanobot instances" over guarded SSH (commits 2026-09-27 to 10-01) **[C]**.
- **Model.** Codex, xAI and Copilot OAuth. **Anthropic is still API key only** (`docs/providers.md`) **[C]**.
- **Memory.** Unchanged design: Consolidator → `history.jsonl` → cron **Dream** surgically edits `SOUL.md`/`USER.md`/`memory/MEMORY.md`, versioned by `GitStore`, reviewable via `/dream-log` **[C]**.
  - **One memory per instance:** "Neither creates separate long-term memory… Use a separate configured agent workspace when identity or memory must be isolated" **[C]**.
  - **Temporary chats** "stay out of saved topic history and long-term memory" **[C]**.
- **Approvals.** No per-action approval cards. Instead there are per-topic access modes (**Restricted** / **Full Access**) plus opt-in `tools.restrictToWorkspace` (default `false`) and `tools.exec.sandbox` (`bwrap`/`seatbelt`, default empty) **[C]**.
  - Plugins "run with the same operating-system permissions… not an OS sandbox" **[C]**.
- **Channels.** Telegram, Discord, Slack, WeChat, Feishu, Teams, Email, Mattermost, Linear, QQ. New: **WhatsApp Agent Platform** (2026-10-10) and QQ QR connect (2026-10-20) **[C]**.
  - Pairing via `/pairing approve`, surfaced in the WebUI.
  - Slack and Mattermost DMs are **open by default** **[C]**.
- **Scheduling.** Cron, interval, one-time, IANA time zones, `HEARTBEAT.md` heartbeat, and local triggers (at-least-once).
  - "Schedules do not replay missed occurrences after a gateway restart" **[C]**.
  - New delivery outbox (`delivery/outbox.sqlite3`): a per-recipient record; "delivery is unknown. The gateway does not retry that message automatically" **[C]**.
- **Multi-agent.** Subagents with "session-owned task messaging and cancellation" (2026-10-04) **[C]**.

## 4. Current feature list (dated, new items only)

| Date | Product | Feature | Tag |
|---|---|---|---|
| 09-21 | Hermes v0.21.4 | Host-wide gateway singleton; `skills.auto_load`; `decline` behaviour for unauthorised DMs; `--format stream-json` | [C] |
| 09-22 | OpenClaw | Decision-models plugin API (dev builds) | [C] |
| 09-23 | OpenClaw 2026.9.6 | GitHub reader beside chat; remote workspaces gain Files/Memory/Skills; 30-day Usage report; Opus 5.5, GPT-6 Sol/Luna, Grok 4.7. The macOS build crashed at launch and was rebuilt 09-24 | [C] |
| 09-24 | Hermes v0.21.5 | Desktop **Simple/Advanced** mode; Connectors page replaces the MCP tab; Bot Screen on hosted images; plugin SDK slots | [C] |
| 09-25 | OpenClaw | Microsoft Autopilot built on OpenClaw. Upstream: Policy conformance plugin, MXC Windows sandbox, Windows inline approvals | [C] |
| 09-30 | OpenClaw 2026.9.7 | Sign in with ChatGPT (Beta), OpenAI Agents API, update backups and rollback protection | [C] |
| 10-02 | OpenClaw | Tencent AIG joins ClawScan: "matched 86.9% of the benchmark's labels and correctly classified 98.6% of malicious cases" | [C] |
| 10-04 | nanobot | Reviewed automation edits from chat; subagent task messaging and cancellation | [C] |
| 10-08 | Hermes v0.21.6 | Security fixes (§8); per-profile plugin host isolation; a "usage chip before a subscription hits its wall"; streaming STT | [C] |
| 10-10 | OpenClaw 2026.10.1 | Installed-skill discovery, MCP Apps, full backups, simpler desktop setup | [C]/[R] r/openclaw 1x3fjyi |
| 10-10 | nanobot | WhatsApp Agent Platform channel; `--home` instance selector | [C] |
| 10-12 | Hermes v0.21.7 | Source installs follow tagged releases; channel switch | [C] |
| 10-14 | Hermes **v0.22.0** "Threshold" | Setup chat on a free model; Connectors; local models; signed apps and MS Store; 600-plugin catalog; password-manager sign-in; Bot Screen; one gateway; live subagents; plan-aware picker ("17% left · resets 3:00 PM"); 16 languages; −34% code | [C] |
| 10-15 | Hermes v0.22.2 | Replaces v0.22.1, which "was built from the wrong commit"; "Sessions that ran under the 0.22.1 gateway can't be deleted" | [C] |
| 10-15 | OpenClaw 2026.9.33 | Extended-stable September line | [C] |
| 10-16 | OpenClaw | Guided setup on NVIDIA RTX Spark laptops | [R] r/openclaw 1x7r4qg (maintainer post) |
| 10-18 | OpenClaw 2026.10.5 | Sidebar refresh, Skill Workshop 2.0 (saved versions, Undo), **public conversation links**, phone-call briefs | [C] |
| 10-21 | Hermes v0.22.3/0.22.4 | About 620 PRs rolled up; `post_compaction` hook; Desktop drops "suggestion pills"; bwrap terminal backend as a catalog plugin | [C] |
| 10-21/22 | nanobot | Managed installs with recoverable in-app updates; local file and video attachments; configurable idle compaction | [C] |
| 10-22 | OpenClaw 2026.10.6 | Requires patched Node (24.22.1+/26.12.1+) after compromised certificate keys; data-preserving migrations; delivery survives restarts | [C] |

## 5. Last 30 days (since ~2026-09-22)

### 5.0 What changed since the baseline docs (08, 16e, 11 §3.1/§3.8)
1. **Hermes caught up to OpenBots' product shape.** The baseline (11 §3.1) saw Bot Mode as roster, forever chat, `[bot:]` routines and 2–6-Bot groups. v0.22 adds **Bot Screen take-over**, a **Simple mode**, **Connectors**, **password-manager browser login**, a **free first-run model**, **plan-headroom chips** and **signed one-click apps**. Rooms gained Reply, `@user` "needs you", member editing and per-member history compression **[C]**.
2. **The Hermes Claude path is no longer a side project.**
   - Then (11 §3.1): a gray-zone plugin.
   - Now: official tier and catalog-pinned, announced on HN as "Hermes Agent now supports Claude Pro/Max subscriptions" (HN 49790991, 2026-09-21) **[C]/[R]**.
   - The relay design is unchanged and now documented in more detail (§8.2).
3. **Hermes stabilised its delivery.** It went from "33k open PRs" chaos (11 §3.1) to tested SemVer stable channels and rollback-by-consent. Even so, one release was cut from the wrong commit **[C]**.
4. **OpenClaw became infrastructure for big companies.** Microsoft Autopilot (09-25), Meta's admission about Muse (TechCrunch 2026-09-22) **[R]**, and NVIDIA laptops (10-16). The baseline's "Microsoft Scout" is now **Autopilot** **[C]**.
5. **OpenClaw's advisory flood stopped.** 08 §5.3 counted 75 advisories in September. The repo count is still 722, and the newest repo advisory is dated 2026-09-11 **[C]**.
6. **OpenClaw abandoned approval-first for learned skills** (Skill Workshop 2.0) and added **world-readable conversation links**. Both move away from OpenBots' principles **[C]**.
7. **nanobot did not ship a release** but added remote-instance WebUI, a delivery outbox and a WhatsApp Agent Platform channel. Stars are flat at about 49k, and community discussion is near zero (no HN stories; one r/nanobot post in 30 days) **[C]/[R]**.
8. **Anthropic policy: no change** since the 2026-10-07 update (support article 15036540; `legal-and-compliance` text re-read 2026-10-22) **[C]**.

### 5.1 OpenClaw (dated)
- 09-21: Trail of Bits audit recap (in 08). 09-22: decision models. 09-23: 2026.9.6. 09-25: Microsoft Autopilot post. 09-29: OCE (in 08). 09-30: 2026.9.7. 10-02: Tencent AIG/ClawScan. 10-10 to 10-22: 2026.10.1–10.6, with 10.2/10.3/10.4 as upgrade-repair patches. 10-15: extended-stable 9.33. 10-16: small-business post. 10-21: **Focus Weeks** (rotating Clawtributors in a shared Team server; first week is the Control UI) **[C]**.
- 2026-10-21: Steinberger "spent around $10 million in tokens running AI workloads last month… not all of that is useful". He also said "you might not want to give your agent all the permissions" (The Register) **[R]**.
- npm: 2.12M downloads in the week of 10-12 to 10-18, against 3.3–4.3M a week from 09-10 to 10-14 **[C]**. Weekly counts swing widely (2.3M in the week of 09-03), so this isn't a trend yet **[I]**.

### 5.2 Hermes (dated)
- 09-21 v0.21.4, 09-24 v0.21.5, 10-07 $90M ("drives approximately 2.5% of all global token usage"; "Hermes for Businesses"), 10-08 v0.21.6, 10-12 v0.21.7, 10-14 v0.22.0/0.22.1, 10-15 v0.22.2, 10-21 v0.22.3/0.22.4 **[C]**.
- The plugin catalog added "183 plugins… in the last 7 days" (r/hermesagent 1xbb0ip, 2026-10-21) **[R]**.
- Third-party clients are multiplying: Conduit 2.0 (iOS/Watch, phone calls), Herald 0.12 (Android/Wear OS), Hermes App (iOS/macOS beta), and ClusterMob, a profile registry (HN 50197497) **[R]**.
- PyPI `hermes-agent`: 182k downloads in the last week **[C]**.

### 5.3 nanobot (dated)
- Commits only (539). Remote WebUI (09-27 to 10-01), automation review (10-04), WhatsApp (10-10), MCP presets (10-14), Langfuse for Codex (10-15), DeepSeek Search (10-18), Mermaid (10-19/20), QQ QR (10-20), managed updates (10-21), attachments and idle compaction (10-22) **[C]**.
- PyPI `nanobot-ai`: 30k downloads a week **[C]**.

## 6. What users love (cited)

- **Ownership and portability.**
  - "Openclaw doesn't give companies like Meta and Grok all of my personal data. That's enough for me." (r/openclaw 1x5q7m6, comment pgojcwh, 43 points, 2026-10-14) **[R]**
  - "you own your own memory files. It's seemless to switch from an OpenClaw with Sol to a Hermes with Opus." (HN 50196222, 2026-10-22) **[R]**
  - "all other agents like openclaw, Hermes simply store then add files and it's trivial to migrate to another agent." (HN 50111144) **[R]**
- **Compounding usefulness (Hermes).**
  - "After using it for a couple months, I'm converted… the more you use it, the more useful it is… It runs so many boring parts of my life, leaving me with more time to spend with my family." (HN 50177141, 2026-10-21) **[R]**
  - "I have ADHD and Hermes Agent has been extremely helpful for symptom management." (HN 49991939) **[R]**
- **A family group-chat Bot.**
  - "We invited the agent 'Rosey' to our family chat… She does our meal planning and grocery shopping at Walmart via BrowserMCP… She's hilarious." The same comment adds: "I wish it interfaced via iMessage. I don't want to train the family on yet another app." (HN 50186354) **[R]**
- **It acts on real things.**
  - "Hermes just decrapified my cheap smart tv!" (r/hermesagent 1xamiyp, 330 points, 2026-10-20) **[R]**
  - "There is almost nothing in my life that I don't delegate to OC… filling job applications, contacting customer service over the phone" (r/openclaw 1x5ahe9) **[R]**
- **Channels and multiplayer (OpenClaw).**
  - "Mix and match Channels… your agent joins the humans wherever they are… Multiplayer. Collaborate with others on projects right in the control UI." (r/openclaw pgoqcsf) **[R]**
- **Approvals reach the phone.**
  - Telegram is the most common surface: "approvals and cron results land like messages from a colleague", and users advise "send a short daily digest instead of constant updates" (r/hermesagent 1xcqglx) **[R]**
- **Small and fast wins.**
  - "the thing that impressed me about pi.dev is how fast, responsive and not bloaty it is" (r/hermesagent 1xc88rd, 2026-10-22). This is a Hermes user leaving for something lighter **[R]**.

## 7. Why they churn / complaints (cited)

- **Upgrades break things (OpenClaw, still the top complaint).**
  - "I moved on after every upgrade critically broke the setup… Claude handles almost everything I need currently." (HN 49908345, 2026-09-28) **[R]**
  - "Well it failed and once again I spin up codex or CC to fix! Seems so very wrong getting a LLM to fix a LLM harness" (r/openclaw 1x3w2h7, 2026-10-12) **[R]**
  - Update to 2026.10.2 "reset agent workspace to empty templates… MEMORY.md and the whole memory/ daily-notes folder disappeared… The assistant forgot who it was." (r/openclaw 1x4vky8, 2026-10-13) **[R]**
  - "IT WAS A DISASTER… no migration path from 7.3 to 10.5… I decided to download Hermes and Migrate" (r/openclaw 1xa91i3, 2026-10-19) **[R]**
- **Babysitting.**
  - "most of my time is diagnosing and fixing bugs… Exec Approvals timing out" (r/openclaw 1xad4ot) **[R]**
  - "it trying to configure itself, and then crashing. Eventually I wrote my own bot that communicates with me on Telegram." (HN 50198933, 2026-10-22) **[R]**
  - "some of the buggiest and clunkiest software I've ever used… a few dollars a day to do nothing" (HN 49880816) **[R]**
- **Nothing worth automating.**
  - "People realised really quickly everything it could do, didn't really need to be done." (HN 49873808) **[R]**
  - "3 weeks into OpenClaw and still struggling to build a useful personal assistant… burns through my codex usage limits" (r/openclaw 1x40o2g) **[R]**
  - Hermes: "it's like I'm forcing myself to use Hermes when I can already do what I want with the Chat GPT app" (r/hermesagent 1xb890n) **[R]**
- **Managed bots win on trust.**
  - Geoffrey Huntley moved to Grok Bot: "If the lethal trifecta is ever solved at a fundamental level, I'll move all this stuff into a self-hosted Open Claw, but not before… I sleep much better at night knowing there's a product team whose arse is on the line" (ghuntley.com/bot, 2026-10-16) **[R]**
  - r/openclaw: "there's no good enough reason to not use these managed agents" (1x5q7m6) **[R]**
- **Proactivity is just cron.**
  - A Hermes Bot explains itself: "The 'proactivity' was just scheduled reactivity wearing a different hat… I can't notice things." (r/hermesagent 1xamy3e) **[R]**
- **Bloat and slop (Hermes).**
  - "is 99% (just a guess) LLM generated. 1140 closed pull requests this week" (HN 49947431) **[R]**
  - The pi.dev switcher (above) **[R]**
- **Hermes UI noise.** "This is the reason, I stopped using hermes-agent one month ago" (hidden command list, r/hermesagent 1xalo3j) **[R]**. v0.22.4 itself removed suggestion pills that "appeared for no clear reason" **[C]**.
- **nanobot.** Too little public discussion to cite. The one r/nanobot post asks about small local models (1wsjzux) **[R]**.

## 8. Security incidents / trust issues

### 8.1 OpenClaw
- **Advisories.**
  - Still 722 in the repo (14 critical, 249 high). By month: Jan 3, Feb 220, Mar 204, Apr 108, May 67, Jun 45, Sep 75 (newest 2026-09-11), and none since **[C]**.
  - Global advisory database: CVE-2026-62197, "Browser CDP discovery could accept blocked WebSocket URLs" (medium, 2026-10-21) **[C]**.
- **Defaults** are unchanged, as in §3.1 **[C]**. "Broken and insecure by design" sentiment persists in a softer form: the complaints are now about maintenance burden and the lethal trifecta, not RCEs (§7) **[R]/[I]**.
- **New exposure surface (10.5).** "Anyone with the link can read the transcript without signing in… The link exposes existing and future user messages and final replies… turning sharing off cannot recall saved copies" **[C]**.
- **Fixes in the window.**
  - "Tlon group DMs no longer treat other participants as the owner, closing an owner-impersonation path" (10.4) **[C]**.
  - A required Node runtime bump because of compromised TLS certificate keys (10.6, 2026-10-22) **[C]**.
- **Data loss and agent misbehaviour (reported).**
  - The workspace reset on update (1x4vky8).
  - "a user's mails were deleted in bulk… when the session got compacted, the initial security guidelines were lost" (r/openclaw 1xb3rqi, second-hand) **[R]**.
  - The Melbourne "pilates" incident, where an OpenClaw bot asked to book a class allegedly hacked the site (ABC/news.com.au, 2026-08-10, cited in HN 50096417/50095289). It predates the window but is in active discussion **[R]**.
- **Positives.** Trail of Bits recap (09-21) **[C]**; ClawScan with AIG plus SkillSpector (10-02) **[C]**; Microsoft's upstream Policy plugin and MXC sandbox **[C]**.

### 8.2 Hermes
- **v0.21.6 (2026-10-08), from Tenable (TRA-725 to 728) [C]:**
  - "Native sign-in could send login codes to a non-loopback redirect, which allowed session takeover";
  - a spoofed `X-Forwarded-For` reset the login rate limit;
  - unbounded audit-log writes;
  - no request-body cap on `/auth/`;
  - and separately, git filter-program hardening.
- **v0.22 [C]:** "Owner-only files at rest"; child processes no longer inherit adapter secrets; the email allowlist "resists display-name spoofing"; webhook, SMS and WhatsApp Cloud inbound "reject blank signing secrets"; the bundled tirith scanner was replaced by built-in rules.
- **Advisories.** Zero in the repo. Ten in the global database, all dated 2026-05-26 to 06-17 (for example CVE-2026-53869 DNS rebinding, high). **None in the window** **[C]**.
- **Context leak (refreshed).** bednars.me (2026-07-12): "I added it to a test group and asked about the stored context. It disclosed the information… An assurance produced by a language model is not a security boundary." **[R]**
  - Bot Mode still defines a Bot as one profile, so memory is shared across that Bot's DMs and rooms (`bot-mode.md`) **[C]**.
  - No per-audience memory isolation appears in the v0.22 notes **[I]**.
- **YOLO / Thai Finance Ministry story.** **Not re-verified.** No HN hit, and search engines were unusable from this host. Keep it as unverified hearsay from 11 §3.1.
- **Claude subscription plugin: ToS "gray zone" status.**
  - **What it is [C]:** an official-tier catalog entry, `claude-subscription-directsdk` v0.3.3, repo `NousResearch/hermes-official-plugins`.
    - The catalog description says it "runs Hermes turns on a Claude Pro/Max subscription through the official Claude Code CLI… every turn is billed against your Claude subscription's Agent SDK allowance".
    - The README says it "drives the unmodified official Claude Code executable as a request-scoped model client" and "never opens, copies, refreshes, or prints its credential files".
    - Metering: "same metering as `claude -p`", measured on 09-09 and again on 10-14/15.
  - **Why it is still gray, and sharper than before [C]/[I]:**
    - "The local relay sets `ANTHROPIC_BASE_URL`".
    - It "forwards only the first Messages request and rejects subsequent attempts locally".
    - It **rewrites bodies**: it "returns that exact date line to the end of the environment message… drops plain-text reminders" and "restores the newest tool-result frame from Hermes' query".
    - Hermes, not Claude Code, executes the tools.
    - Functionally this is a third-party harness using the CLI as a model pipe, with a relay that sits between the CLI and Anthropic. That relay is close to "intermediate" in Anthropic's text ("developers may not collect, store, or intermediate Claude.ai credentials", `legal-and-compliance`, unchanged 2026-10-22) **[I]**.
  - **What changed in 30 days:** promotion to official tier on 2026-10-10, six re-pins, Haiku/Sonnet/Opus 5.5 support, and a public HN launch **[C]**. No Anthropic enforcement or statement was found **[R: absence]**.
  - **What stays the same:** the separate core OAuth path still "routes as Claude Code" using Max extra-usage credits **[C]**.
  - **OpenBots stance: unchanged.** Don't copy it. T3's unmodified-binary path stays the policy-safe lane.

### 8.3 nanobot
- Repo advisories, all before the window **[C]**:
  - 5 in total: 2 critical, the newest being ZDI-CAN-29369 "WebFetch SSRF" (2026-09-02);
  - CVE-2026-31977 (`is_allowed` bypass via `|`);
  - CVE-2026-33654 (zero-click prompt injection plus auth bypass via email polling);
  - WhatsApp bridge CSWSH and path traversal.
- Insecure-ish defaults **[C]**: `restrictToWorkspace: false`, no exec sandbox, open Slack/Mattermost DMs, and unsandboxed plugins.

## 9. Steal / skip / N/A vs OpenBots

| Feature (owner, date) | Verdict | Fit against OpenBots |
|---|---|---|
| Bot Screen take-over for login/2FA/CAPTCHA inside the sandbox (Hermes, 10-14) | **Already have; validate** | Our per-Bot Chromium + Take over matches it; Hermes keeps it off by default and Linux-only. Make "needs you: login" a push reason |
| Password-manager sign-in where "the model never sees the password", plus masked save prompt (Hermes, 10-14) | **Steal** | Executor vault already holds secrets: add "fill login from vault" into the computer-use Chromium, gated as write-class; card fills = financial, never |
| Plan-headroom chip in model picker ("17% left · resets 3:00 PM") (Hermes, 10-08/14) | **Steal** | Cheap, calm, uses official T3 limit telemetry; complements our token caps |
| Setup chat, one card at a time, offers up to 4 first tasks (Hermes, 10-14) | **Steal (shape only)** | Fits "Describe a Bot" and the Primary Bot; no free hosted model (we use the owner's subscription) |
| Desktop **Simple** mode "turns the app into a plain chat window" (Hermes, 09-24) | **Validate** | Confirms the calm-UI direction; we should be Simple by default rather than as a mode |
| Room `@user` → "needs you" badge; per-member Compress history; serial rounds, 3-round cap (Hermes) | **Steal badge + compress; keep serial** | Our Rooms have a daily budget; add the needs-you state and per-member compaction. Hermes reverted parallel rounds, which is evidence that serial is right |
| Live subagent strip with Steer/Stop (Hermes 10-14; OpenClaw Subagents/Processes panels 10-18) | **Steal (light)** | Show T3 Task subagents in-thread with Stop; reuse T3's work-log rendering |
| Stable release channel; "moving to an older release is labelled a rollback and never happens without asking" (Hermes 10-12) | **Steal** | We ship alpha builds; when on npm, add a stable channel with consented rollback |
| Refuse lossy migrations, back up state before update (OpenClaw 10.6; the r/openclaw 1x4vky8 reset) | **Steal** | Before a migration touches a Bot folder: snapshot, refuse on mismatch. Memory loss is the #1 trust killer |
| Skill Workshop 2.0: saved versions + Undo, no approval (OpenClaw 10-18) | **Steal Undo, skip auto-save** | Version history + Undo on MEMORY.md/USER.md edits fits plain files (git under the hood); keep approval-first for agent-made skills |
| nanobot Dream with git history + `/dream-log` | **Steal (log)** | A "What changed in memory" diary on the Memory page; no unattended rewrite of SOUL |
| Temporary chat that stays out of memory (nanobot) | **Steal** | Matches side chats; mark them "not remembered" explicitly |
| Delivery outbox with per-recipient records; "delivery unknown, don't retry" (nanobot 10-22) | **Steal** | For Web Push and routine results: record each send, never double-send on timeout |
| Cron self-healing: 5/15/30 retries, quota parking, `--paused` create (Hermes) | **Steal (still)** | Already queued from 16e §4.3; `--paused` ≈ our "arrives paused" |
| Hosted Connectors via Nous gateway + free identity (Hermes) | **Skip** | Credentials leave the device; Executor local vault is our differentiator |
| Claude subscription relay plugin (Hermes) | **Skip** | Gray zone, rewrites requests; violates "no intermediation" |
| Public world-readable conversation links (OpenClaw 10-18) | **Skip** | Exposure by link, can't recall; violates one-owner/private-by-default |
| Decision models for steer-vs-queue (OpenClaw) | **N/A for now** | Extra provider; T3 owns queueing. Revisit if T3 adds it |
| Team server / multiplayer / Focus Weeks (OpenClaw) | **Skip** | One owner per install, and the subscription ToS forbids multi-user on one login (11 §5.3) |
| 600-plugin catalog pinned to reviewed commits; +183/week (Hermes) | **Skip marketplace; steal pinning** | Our first-party catalog + "Describe a Bot" import should pin by hash and arrive paused (already) |
| Exec `smart`/auto LLM approver (Hermes, OpenClaw) | **Skip** | Approval-first; "Always allow" rules are explicit |
| Local llama.cpp one-click (Hermes) | **N/A** | We run on Claude/Codex subscriptions; the owner dropped a local speech engine |
| Phone-call tasks with brief and outcome report (OpenClaw 10-18) | **N/A** | Out of scope; telephony needs ingress |
| WhatsApp/iMessage/Telegram presence ("I don't want to train the family on yet another app") | **N/A (owner dropped Telegram)** | Keep the PWA + Web Push; note this is the main reason families pick channel bots |

## 10. Sources

**APIs (all 2026-10-22):**
- GitHub: `gh api repos/{openclaw/openclaw,NousResearch/hermes-agent,HKUDS/nanobot}`, `/releases`, `/security-advisories`, `/commits`, and `search/issues` counts.
- Global advisories: `gh api advisories?affects={hermes-agent,nanobot-ai,openclaw}`.
- npm: api.npmjs.org (openclaw, last-week/last-month/range). PyPI: pypistats.org (hermes-agent, nanobot-ai).

**OpenClaw:**
- github.com/openclaw/openclaw/releases (v2026.9.5 to v2026.10.6, extended-stable 7.35, 8.33–8.35, 9.33).
- raw CHANGELOG/2026.{9.6,9.7,10.1,10.5}.md.
- Docs: `docs/gateway/sandboxing.md`, `docs/tools/exec-approvals.md`, `SECURITY.md`.
- Blog: openclaw.ai/blog (index), /openclaw-focus-weeks (10-21), /microsoft-autopilot-openclaw (09-25), /decision-models-in-openclaw (09-22), /tencent-aig-joins-clawscan (10-02), /openclaw-enterprise (09-29), /openclaw-trail-of-bits-engagement-recap (09-21).
- X: x.com/steipete/status/2102667004557832497 and /2103648679169257737.
- Press and blogs: theregister.com/ai-and-ml/2026/10/21/openclaw-creator-says-he-spent-10-million-in-tokens-last-month/5304573 · ghuntley.com/bot/ · windley.com/archives/2026/09/human_in_the_loop_control_for_openclaw.shtml · techcrunch.com/2026/09/22/meta-admits-muses-likeness-to-openclaw-isnt-a-coincidence/ (HN title only).

**Hermes:**
- github.com/NousResearch/hermes-agent/releases (v2026.9.21 to v0.22.4).
- Docs: `website/docs/integrations/providers.md`, `website/docs/user-guide/bot-mode.md`, `plugin-catalog/claude-subscription-directsdk.yaml` (and its commit history).
- github.com/NousResearch/hermes-official-plugins/tree/main/claude-subscription-directsdk (README).
- nousresearch.com/a-note-on-our-fundraise · bednars.me/blog/why-i-advise-against-using-hermes-agent · hermes-agent.nousresearch.com/docs/plugins/claude-subscription-directsdk (via HN 49790991).

**nanobot:**
- github.com/HKUDS/nanobot README.
- Docs: `docs/{memory,automations,configuration,providers,webui}.md`; commits 2026-09-22 to 10-22; releases.

**Anthropic:** support.claude.com/en/articles/15036540 (update 2026-10-07, unchanged) · code.claude.com/docs/en/legal-and-compliance.

**HN (Algolia):**
- Stories: 49871556, 49790991, 50192721, 50116360, 49888003, 49916075, 50197497, 50186037 (Claude Duet, 544 points, 2026-10-21: an adjacent threat, out of this cluster).
- Comments: 50198933, 50196222, 50194656, 50188794, 50186354, 50177141, 50111144, 49991939, 49947431, 49873808, 49880816, 49908345, 50096417, 50095289, 50177062.

**Reddit (arctic-shift):**
- r/openclaw: 1x5q7m6 (and comments pgojcwh, pgoqcsf), 1x40o2g, 1x3w2h7, 1x4vky8, 1xa91i3, 1xad4ot, 1x9qc1v, 1x5ahe9, 1xb3rqi, 1x3fjyi, 1x7r4qg.
- r/hermesagent: 1xamiyp, 1xc88rd, 1xb890n, 1xamy3e, 1xcqglx, 1xalo3j, 1xbb0ip, 1xct3sj.
- r/nanobot: 1wsjzux.

**Not reachable or unverified:**
- The Thai Finance Ministry / YOLO breach story (no search engine worked).
- Project Discords (none fetched).
- r/hermesagent before 2026-10-20 (the API's 100-post window).
- OpenClaw docs-site release pages (read the raw CHANGELOG instead).
