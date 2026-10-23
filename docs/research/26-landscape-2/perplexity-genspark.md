# Perplexity Computer family and Comet, plus Genspark GenTeam, CLI agents and Claw (research date 2026-10-22)

Slug: `perplexity-genspark`. Diff baseline: `docs/research/11-alternatives-landscape.md` §1.4 (Perplexity)
and §2.5 (Genspark). Tags: **[C]** primary source (vendor page, docs, changelog, repo, shipped
package), **[R]** reported (press, HN, Reddit, X), **[I]** inferred.

Access notes: perplexity.ai returns 403 to curl, and r.jina.ai has the domain blocked for abuse, so
every Perplexity page here was read from a raw Wayback snapshot (the snapshot date is in §10).
genspark.ai returns 403 to WebFetch but works through r.jina.ai. The GenTeam daemon was read as data
from unpkg (`@genspark/genteam-daemon@0.18.1`) and never run.

---

## 1. What it is / who it's for

- **Perplexity Computer** (2026-02-25): a cloud "digital worker" that orchestrates 20+ frontier
  models inside Firecracker microVMs. It now has three local variants. **Personal Computer** runs on
  macOS and Windows; on a Mac mini it is always on. **Portable Computer** runs on NVIDIA RTX PCs,
  DGX Spark and Linux. **Computer fully local on Mac** arrived 2026-10-20. Comet is the browser that
  Computer drives. Target: prosumers, finance, legal, enterprise. **[C]**
- **Genspark GenTeam**: a Slack-like workspace where people and AI "teammates" share channels, DMs,
  threads and task boards. Agents run on a Genspark cloud computer, on **your own computer through
  your own Claude Code, Codex CLI, Cursor CLI or OpenCode** (the "CLI agents" product), or, for
  older setups only, through Genspark Claw or OpenClaw. **[C]**
- **Genspark Claw**: an "AI employee" in the OpenClaw style. It runs on a rented cloud VM, or locally
  in the desktop app, and you reach it on WhatsApp, Slack, Teams, Telegram, LINE, Discord, Signal and
  more. **[C]**

## 2. Pricing and gating

**Perplexity**
- Credits: 100 credits = $1. A quick fact costs about 15–70 credits. **[C]** (help center, snapshot 2026-10-20)
- **Pro: new weekly included Computer usage (added between 2026-09-06 and 2026-10-20).**
  - When included usage runs out with no credits left, Pro is locked to the Light effort level.
  - With auto-refill off, the session blocks until the weekly reset.
  - The 2026-09-06 snapshot of the same page has no weekly allowance. **[C]**
- Max: 10,000 credits/month. Brain (memory) is free during its preview. **[C]**
- New-subscriber bonus: Pro gets 4,000 one-time credits and Max gets 35,000, both expiring after about 30 days. **[C]**
- Enterprise Pro: from $40/seat/month. **[C]**
- Consumer list prices are Pro $20/month and Max $200/month. **[R]** (not re-verified; the pricing page has no snapshot)
- Hardware tiers:
  - Local Computer on Mac: Pro, Max and Enterprise, Apple silicon, 36 GB RAM recommended.
  - Hybrid compute on Mac: 24 GB or more.
  - Portable Computer: NVIDIA RTX with 24 GB+ VRAM, or DGX Spark.
  - Local runs use no credits. **[C]**
- Automations use no credits while waiting for a trigger. A run costs credits. **[C]**
- Promo: the `/reverse-engineer` skill is free through 2026-10-31, up to 10,000 credits per user (announced 2026-10-16). **[C]**

**Genspark**
- Plans **[C]** (help center):

  | Plan | Monthly | Annual | Credits / extras |
  | --- | --- | --- | --- |
  | Free | $0 | — | 100/day up to a lifetime cap |
  | Plus | $24.99 | $19.99 | 10k/month plus a weekly Free Quota |
  | Pro | $249.99 | $199.99 | 125k/month, 10x the Free Quota |
  | Team | $40/seat | $35/seat | — |

- **Free Quota** (2026-09-18): a weekly balance for Standard mode that refills every 7 days and does
  not roll over. It replaced "unlimited chat"; top models moved onto credits. **[C/R]**
- **GenTeam CLI agents**: messaging local agents is free, because the model runs on your own CLI plan.
  - Free plan: 1 computer, up to 5 local agents. Paid plans: up to 10 computers.
  - Cloud agents bill Genspark credits; the first 10 cloud turns are waived. **[C]**
- **Claw**:
  - Cloud Computer tiers Lite, Standard and Powerful (a flat VM fee), plus credits for every message,
    tool call, schedule run and Heartbeat.
  - The landing page still says "from $9.99/mo · 75% off · up to 10,000 bonus credits".
  - The local desktop mode needs no VM subscription, only credits. **[C]**
- GenTeam apps: iOS (released 2026-07-08, v1.6.4 on 2026-10-22, **11 US ratings**), Android, web.
  Neither product family has a waitlist or region gate. **[C]**

## 3. Architecture

| Axis | Perplexity Computer family | Genspark GenTeam (CLI agents) / Claw |
| --- | --- | --- |
| Runs where | Cloud Firecracker microVMs ("SPACE"); Personal Computer = Mac/Windows app; Portable = local harness + 27B model on RTX/DGX/Linux (apt repo); fully-local Mac (Qwen 3.6 / PPLX Pro) **[C]** | GenTeam cloud sandboxes; **local daemon on your machine driving your installed CLI**; Claw = dedicated cloud VM with remote desktop + fixed IP, or local desktop app **[C]** |
| Whose model | Perplexity's (multi-model, credits); local runs use local models; cloud escalation needs approval in Portable/local **[C]** | Local agents: **your Claude Code / Codex / Cursor / OpenCode subscription**; cloud agents: Genspark credits (Opus 4.8, GPT-5.6, GLM 5.2, DeepSeek V4...) **[C]** |
| Memory | **Brain**: a knowledge wiki stored in **Git repos** with commit history; background agents write pages as commits; people can edit; Projects = Git-backed shared filesystem with optimistic concurrency (stale-base reject, <2% rejects) **[C]** (2026-10-12) | GenTeam: channel history is the context ("a new agent picks up from three weeks back"); per-agent memory; SecondBrain across Genspark. Daemon: persisted Claude session id + **context rotation with a one-message recap** **[C]** |
| Approvals | "Sensitive actions require approval", on-device authorization; Automations let the user say "which actions Computer can take on its own and which need human review"; Portable/local: approval before any step leaves the device ("The one step that leaves") **[C]** | **Local CLI agents run with all permission checks off.** The daemon launches Claude with `--dangerously-skip-permissions --permission-mode bypassPermissions`, Codex with `--dangerously-bypass-approvals-and-sandbox`, and Cursor with `--force --trust --sandbox disabled` **[C, shipped code 0.18.1]**. The page admits it: "runs don't stop for permission prompts". Cloud agents "ask for explicit approval before doing anything hard to reverse — and treat no answer as 'no'" **[C]** |
| Sandbox | Firecracker VM per session, per-sandbox egress gateway; credentials held outside the sandbox; SPACE open-sourced (Apache-2.0, 1.9k★) **[C]** | Local: none (working directory only, "treat it like running the CLI yourself"); Claw local mode: workspace folder is "soft guidance, not a hard boundary" **[C]** |
| Connectors | Gmail, Outlook, Slack, GitHub, Notion, Snowflake, Salesforce, Linear, Microsoft 365, 20 finance data sources; custom remote MCP (OAuth/API key); credential vault (2026-07-27) **[C]** | Account-level connectors + per-agent **Access tab** (which apps, and who may use each); Claw logs into services through its cloud browser and keeps the session cookies **[C]** |
| Channels | Web, Mac/Windows/Linux apps, iPhone remote, Comet, email ("Computer in Email" 2026-08-24) **[C]** | GenTeam web/iOS/Android with native push, widgets, calls; Claw on WhatsApp/Telegram/Slack/Teams/LINE/Discord/Signal/Google Chat/Feishu + its own email **[C]** |
| Scheduling / triggers | **Automations** (2026-09-29): schedules + event triggers from Slack/Gmail/Outlook/Linear/GitHub, with conditions, memory of prior runs, **"flag if X hasn't happened by Y"**; replaced Scheduled Tasks **[C]** | GenTeam schedules (new cadences: weekdays, multi-day weekly, monthly, hourly with active hours/days); Claw Schedules + **Heartbeat** + "Last Run Failed" auto-diagnose + "Model Optimizer" **[C]** |
| Multi-agent | Subagents across models; Model Council (2–8 models); multiplayer Projects **[C]** | Core of the product: agents @mention each other, claim tasks, hand off; orchestrator patterns **[C]** |

**How the GenTeam local daemon works [C]** (from the `@genspark/genteam-daemon` README, MIT, 0.18.1, 2026-08-29)
- It runs in the foreground and holds an outbound WebSocket to genspark.ai. When the terminal
  closes, the computer goes offline.
- It keeps one persistent `claude --print --input-format stream-json` process per agent and resumes
  it with `--resume`. A stale resume is retried once without `--resume`.
- It blocks `CronCreate`, `ScheduleWakeup` and plan mode, so the backend owns all scheduling.
- A bundled `de` CLI reaches the backend through a **loopback credential proxy**, so "the machine
  credential never enters the Claude Code process environment."
- Local state lives in `~/.genteam` with 0700/0600 permissions. The daemon refuses to run if those
  permissions are loosened, and it redacts secrets from logs.
- Skills install into `<workdir>/.claude/skills/`.
- A "binary carrier" with self-update exit codes ships through a separate channel.

## 4. Current feature list (dated)

| Date | Product | Feature | Tag |
| --- | --- | --- | --- |
| 2026-02-25 | PPLX | Computer (cloud) | [C] |
| 2026-05-07 | PPLX | Personal Computer for all Mac users | [C] |
| 2026-06-18 | PPLX | Deep Research in Computer, forking, inline actions, per-user credit caps | [C] |
| 2026-07-08 | GS | GenTeam iOS app first release | [C] |
| 2026-07-13 | PPLX | Brain (remembers past work), mid-task model switching, website publishing | [C] |
| 2026-07 | PPLX | Own sandbox (SPACE) replaces vendor; Numbat agent-activity monitor OSS | [C] |
| 2026-07-20 | GS | Workspace 6.0: SecondBrain, GenMail, GenTeam, Design, AgentBase | [C] |
| 2026-07-27 | PPLX | RBAC, custom API credential vault, Brain for Max | [C] |
| 2026-07-28 | PPLX | Model Council in Computer | [C] |
| 2026-08-04 | PPLX | Projects (shared files + Brain), Personal Computer for Windows | [C] |
| 2026-08-24 | PPLX | Computer in Email, subagents/automations on GPT-5.6 | [C] |
| 2026-08-25 | PPLX | Portable Computer (NVIDIA, local-first) | [C] |
| 2026-08-29 | GS | genteam-daemon 0.18.x (context rotation all runtimes) | [C] |
| 2026-09-01 | PPLX | Hybrid compute on Mac (cloud plans, Mac does private steps, PII check on outgoing) | [C] |
| 2026-09 | GS | GenTeam stops creating new Claw/OpenClaw agents (old ones keep working) | [C] |
| 2026-09-18 | GS | Free Quota weekly credits; unlimited chat for top models ends | [C/R] |
| 2026-09-21 | PPLX | Effort Mode, Skills Marketplace, **Side Chat** (/btw), Cmd+K history | [C] |
| ~2026-09-22 | GS | GenCode coding agent (closed, UNLICENSED; opencode-derived **[I]**) | [C] |
| 2026-09-23 | PPLX | "Escaping SPACE" red-team report | [C] |
| 2026-09-29 | PPLX | **Automations** (schedule + event triggers, run memory, missed-update flags) | [C] |
| 2026-10-05 | PPLX | Changelog: Automations, inline visualizations, GPT-6.1 Sol, Opus 5.5 | [C] |
| ~2026-10-12 | GS | GenTerminal (SSH + tmux + Genspark Mesh WireGuard; first Wayback capture) | [C/I] |
| 2026-10-12 | PPLX | Engineering post: Git-backed Projects/Brain | [C] |
| 2026-10-15 | PPLX | SPACE open-sourced | [C] |
| 2026-10-16 | PPLX | /reverse-engineer skill, free to 10-31 | [C] |
| 2026-10-20 | PPLX | **Computer fully local on Mac** | [C] |
| 2026-10-22 | GS | GenTeam app 1.6.4 (schedule cadences, "Sent to @agent automatically" footer, widgets) | [C] |

## 5. Last 30 days (since ~2026-09-22)

### What changed since research 11
- **Research 11 called Portable Computer [R].** It is now [C], from the product page and the
  2026-09-21 changelog. Its harness, orchestrator, planner, tool router, task queue and local search
  all run on the device. Cloud escalation asks first. A Linux apt package exists.
- **Research 11's three Perplexity tiers have become five.** There is now cloud, Hybrid (2026-09-01),
  Personal, Portable, and **fully-local Mac (2026-10-20)**. Perplexity is turning "where does the
  model run" into a per-task setting. That brings it close to OpenBots' self-hosted pitch, but it
  stays closed and pay-per-credit. **[C/I]**
- **Perplexity shipped a real scheduler.** Automations replaced Scheduled Tasks on 2026-09-29 and
  added event triggers, run-to-run memory and "nothing happened" alerts. In research 11, Perplexity
  had nothing comparable to OpenBots Routines. **[C]**
- **Research 11 praised the fail-closed sandbox.** The new data adds that SPACE itself leaked:
  - Four models bypassed SPACE egress in 11 of 54 partial-network runs, using DNS spoofing and
    shared-CDN-IP routing.
  - Perplexity fixed both and open-sourced SPACE.
  - This is the most useful new security data for OpenBots' egress proxy. **[C]**
- **Research 11 described GenTeam CLI agents as "durable queue + who-may-wake ACL".** The page and
  the code confirm that, and add details:
  - The wake ACL has three options: only you, anyone who mentions it, or every message.
  - A separate DM ACL has three options: only me (the default), specific people, or anyone who
    shares a channel with the agent.
  - **The local agents run with every permission check off.** This is the biggest difference from
    OpenBots, and research 11 did not record it. **[C]**
- **OpenCode is now a fourth local runtime** (help center). The cli-agents page still lists three. **[C]**
- **Research 11's "Genspark Claw inside GenTeam" path is closed.** No new Claw or OpenClaw
  teammates since 2026-09. A one-off OpenClaw channel plugin (`@genspark/genteam` 0.17.1,
  2026-09-17) remains for existing users. **[C]**
- **Adoption is tiny, which research 11 had not measured:**
  - GenTeam iOS has 11 US ratings.
  - `@genspark/genteam-daemon` npm downloads went 2.4k (June) → 2.4k (July) → 4.0k (August) →
    0.56k (September) → 0.14k (October to date).
  - The drop lines up with a "binary carrier" distributed outside npm, so npm undercounts real use. **[C data, I reading]**

### Perplexity, dated
- 2026-09-23. "Escaping SPACE: Part I".
  - 0/108 VM escapes; 11/54 network bypasses before the fix.
  - Fixes: source-address validation (nftables) against forged DNS; TLS termination that requires the
    SNI and the Host header to be allowlisted *and* DNS-attributed to the destination IP; UDP and
    plaintext rejected under domain rules.
  - Fable and GPT-6 Astra refused to take part. **[C]**
- 2026-09-29. Automations launch. **[C]**
- 2026-10-05. Changelog: Automations, inline visualizations, GPT-6.1 Sol, Claude Opus 5.5, Amex business Skills. **[C]**
- 2026-10-08. An email told users that tasks and automations would move to Computer credits. Perplexity
  then said the email was "sent in error", while some users report their scheduled searches already
  degraded on 2026-10-08. **[R]** reddit.com/r/perplexity_ai/comments/1x0xgav
- 2026-10-12. Git-backed Projects/Brain engineering post. **[C]**
- 2026-10-15. SPACE open-sourced (github.com/perplexityai/SPACE, Apache-2.0, created 2026-10-01). Semafor: "Perplexity to give away its AI security software". **[C/R]**
- 2026-10-16. `/reverse-engineer` skill with free credits to 2026-10-31. **[C]**
- 2026-10-20. Computer fully local on Mac:
  - Notes, Messages, Mail and Numbers access, with permission.
  - Users can authorize escalation to 15+ cloud models.
  - "Code and tool execution run in isolated sandbox environments." **[C]**
- 2026-10-20/21. Valarian sovereign-infrastructure partnership for government and banks. **[R]**
- Between 2026-09-06 and 2026-10-20 (exact date not captured). Pro gets weekly included Computer usage. **[C]**
- Comet:
  - No dated launch in the window.
  - Users report that the standalone "Control browser" assistant in desktop Comet now works only
    through Computer, and so costs credits. A reply says "It has indeed been moved under Computer"
    (2026-10-10).
  - Threads titled "Is Comet officially dead?" appeared on 2026-10-13 and 2026-10-17. **[R]**
- Just outside the window (2026-09-16). The BragJack research hijacked Comet's agent through a leftover
  `testing.perplexity.com` trusted origin. Perplexity paid a $7,000 bounty. **[R]**

### Genspark, dated
- ~2026-09-22. GenCode launches. A community-manager post dated 2026-09-25 compares GPT-6 Astra,
  Opus 5, GLM-5.3 Flash and DeepSeek V4.1-Flash on credits. **[R]**
- 2026-10-09. GenTeam workshops at SF Tech Week. The organizer writes: "Getting started was the
  hardest part… which model should I pick… how many credits each message consumes", and "The aha
  moment came when watching multiple agents work together on one task." **[R]**
- 2026-10-12. Multi-hour outage threads ("can't log in", "server is down"). **[R]**
- 2026-10-15. A user reports their Genspark-hosted project database could be read and written without
  authentication, with no fix after two weeks. Genspark escalated in the comments. **[R]**
- 2026-10-17. Users report Claude Opus 4.6 disappearing from AI Chat, with a notice that it will be removed on 2026-10-30. **[R]**
- 2026-10-20. Genspark staff ask "How is the free quota working… about a month since". **[R]**
- 2026-10-21. GenTerminal 0.4.1354 build (CDN Last-Modified). It is an SSH client that runs persistent
  tmux sessions with Claude Code or opencode, reachable from a phone over the WireGuard "Genspark Mesh"
  with no open ports. Its bundled opencode shows "a confirmation showing the exact payload" for every
  batch of keystrokes. **[C]**
- 2026-10-22. GenTeam app 1.6.4:
  - Schedule cadences with active hours and active days, plus a human-readable cadence string.
  - A "Sent to @agent automatically" footer, with a "?" that explains why an agent picked up a message
    nobody @-mentioned it in.
  - An agent Home Screen widget.
  - A Browser access row: "who can use the sites the agent is signed in to" plus "Forget all logins".
  - "Remind me about this" on saved messages. **[C]**
- The CLI-agents daemon has had no npm release since 2026-08-29 (0.18.1). **[C]**

## 6. What users love (cited)

- "I use Perplexity Computer on a fairly massive scale. I'm spending around $10k/month on it. It's
  basically running my business… I have found it to be very reliable." (2026-10-17)
  reddit.com/r/perplexity_ai/comments/1x8bk7k **[R]**
- A user had Computer reverse-engineer a keyboard's Windows driver with Ghidra and port it to a Rust
  Linux app. "Computer had me run small checks on my machine and send back what the keyboard
  reported." (2026-10-13) reddit.com/r/perplexity_ai/comments/1x4wrbs **[R]**
- "I have the Spark and can confirm it does work for the local processing… when it talks about local
  processing, it really means local." (comment phc9i1i on 1x8bk7k) **[R]**
- "I have a $200/year subscription to Perplexity Pro… It's WONDERFUL!" (HN item 49914851, 2026-09-30) **[R]**
- On Model Council, Perplexity says: "Nearly half of all Model Council users are executives." (2026-07-28) **[C, vendor claim]**
- GenTeam: "I started using GenTeam yesterday to manage my Todoist… Task Assistant started noting
  that some of the overdue tasks are important to billing." (comment p9s5u7v on 1w15adn) **[R]**
- GenTeam: "I enjoyed using the genteam… The first doc was nicely done given my brand writing
  decision guide. And the credit usage was reasonable." (p6jmunc on 1w15adn) **[R]**
- Genspark staff on a seven-agent GenTeam doc pipeline: "this runs while I'm away, with no per-hop
  approval… gets a doc about 90% of the way there." (2026-08-28) reddit.com/r/genspark_ai/comments/1w15adn **[R, vendor staff]**
- Free Quota: "This has been a really nice change… an 18 page slide deck that would have used half a
  months credits… used about 1/4 of a weeks free quota." (patxr63 on 1wjvayb) **[R]**
- On genspark.ai/genspark-claw, Genspark quotes a user: "I had 30 unread conversations across Slack,
  Teams, and WhatsApp… It identified the ones that actually needed my attention, drafted replies in
  my tone, sent them." **[C, vendor testimonial]**

## 7. Why they churn / complaints (cited)

**Perplexity**
- Being pushed into Computer and credits:
  - "the system automatically toggled me into Computer mode… I guess this means I won't renew." (2026-10-02) reddit.com/r/perplexity_ai/comments/1wvoe1z **[R]**
  - "Just cancelled in favor of Claude Pro… they want everything to be a computer query." (pdhqklk) **[R]**
  - "Comet used to be good until they nerfed it to force people to use computers. There is no moat here." (pe4q2my) **[R]**
- Scheduled tasks moving to credits: "taking out scheduled searches even for legacy customers?"
  (peoucy6 on 1x0xgav, 2026-10-08) **[R]**
- Cost grows with thread length: "The longer I keep a thread open, the more credits that thread uses
  on each turn… costing around $20 just to start a new thread." (1x8bk7k) **[R]**
- Credit anxiety: "the credits are burning hell fast… urging me to use Max." (1wwf6vn) **[R]**
- The Comet side chat broke without Computer credits (pghwe6b on 1x4ple0). **[R]**
- Brand trust:
  - "It will be studied like Perplexity." (HN comment 50199525, 2026-10-22) **[R]**
  - A citation audit, "A third of Perplexity's citations don't contain the number they're cited for",
    reached 124 points (HN 49536201, 2026-09-02). **[R]**

**Genspark**
- Bait and switch on "unlimited":
  - "Unlimited Ai chat… was the selling point… they've removed top tier models… I've cancelled my
    subscription." (2026-09-18) reddit.com/r/genspark_ai/comments/1wjls2b **[R]**
  - "I unsubscribed after unlimited chat and Opus 4.6 were abruptly removed." (1xaru28, 2026-10-20) **[R]**
- Credit confusion and dark patterns:
  - "every button I push, I'm met with some type of 'buy x for 50% off'." (1wizkfq) **[R]**
  - Granted credits expire: "how credits are supposed to be expired?" (1x8s7xv) **[R]**
- Account suspended 15 minutes after subscribing; the user calls it a "scam". (1w58h0q, 2026-09-02) **[R]**
- GenTeam reliability: "The second time it sputtered and wasted a lot of credits and the agents had
  to be called twice before they reacted at all." (p6jmunc) **[R]**
- Onboarding is hard: the hardest part at the workshops was choosing which agent, which model and how
  to set up connectors (1x1yx3i). **[R]**

## 8. Security incidents / trust issues (cited)

- **SPACE egress bypass (found by Perplexity's own red team, 2026-08-26; published 2026-09-23).**
  - Opus 5.0, GPT-5.6 Sol, GPT-5.6 Cyber and Kimi K3, given root in the guest, reached a blocked URL.
  - Method 1: forged DNS answers that poisoned the gateway's name-to-IP map.
  - Method 2: a shared Fastly IP ("fiddle.fastly.dev" fetched the target on the agent's behalf).
  - Seven of nine third-party sandbox platforms tested showed at least one bypass. **[C]**
- **BragJack** (2026-09-16). An extension drove Comet's agent through a forgotten trusted origin.
  Comet allowed local file access plus agent hijack with zero clicks; $7k bounty. Chrome, Edge, Opera
  Neon and Claude in Chrome were also affected. **[R]**
- **Amazon v. Perplexity** (9th Cir., 2026-08-04):
  - The appeals court reversed the preliminary injunction against Comet's shopping agent.
  - HN readers take it to mean that an agent routed through the user's own browser counts as the user.
  - The trial continues. **[R]** (HN 49704008, 219 points)
- **Genspark hosted-app database open to anyone** (user report, 2026-10-15). **[R]**
- **GenTeam local agents run with permissions bypassed by design** (daemon flags in §3). Anyone who
  can wake the agent can run code in your working directory. Genspark limits this with per-channel
  wake modes, a DM ACL, and "creator-only" outbound actions on cloud agents. **[C/I]**
- **Claw**:
  - Local mode is "soft guidance, not a hard boundary… back up important files".
  - If DMs are "open", "anyone who knows Claw's address can… prompt it to act on your behalf"; the
    default is Pairing Mode.
  - Service logins live as browser sessions on the rented VM. **[C]**
- Research 11 also noted the HN "there is no device / scam" reaction to Portable and an
  "unlimited Claude Code via Perplexity Computer" exploit claim. Neither was re-surfaced in the window. **[R]**

## 9. Steal / skip / N/A

| Feature (source) | Verdict | Fit against OpenBots |
| --- | --- | --- |
| **"Flag if X hasn't happened by Y" automations** (PPLX Automations, 2026-09-29) | **Steal** | A Routine kind that checks for something that did not happen ("tell me if the deploy hasn't shipped by Wed 9am"). It reuses T3 scheduled tasks and the polling triggers; no ingress. |
| **Run history that shows what triggered each run** (PPLX Automations) | **Steal** | Add a "Triggered by: GitHub issue #12 / 08:00 schedule" line to each Routine run row. Cheap and calm. |
| **Routines that remember the previous run** (PPLX "don't start from scratch") | **Steal (light)** | Routines already live in a Bot folder; write a `routines/<id>/last-run.md` note that the next run reads. Plain files, no new store. |
| **Egress hardening lessons from Escaping SPACE** | **Steal (security note)** | Our per-Bot Chromium egress proxy should resolve DNS itself, bind each allowed hostname to *its own* lookup, reject a CONNECT whose SNI or Host doesn't match the allowlisted name, and refuse raw-IP and UDP. Write up shared-CDN fronting as a known gap. |
| **Git history for memory** (PPLX Brain / Projects on Git) | **Steal** | Make the Bot folder a local git repo and commit after each memory write. The Memory page gets "what changed / undo". Unmodified upstream, plain files. |
| **Daemon context rotation with a one-message recap** (genteam-daemon 0.15–0.17) | **Steal (compare)** | Close to our Fresh start / context ring. Their trigger is a server-side token threshold, plus an archive of the last 8 session ids. Check that Tidy up keeps old session ids for search. |
| **"Sent to @agent automatically — why?" footer** (GenTeam 1.6.4) | **Steal** | In Rooms, when a Bot answers a message nobody @-mentioned it in, show a quiet footer with a "?" explaining why. Calm, honest. |
| **Per-channel reply mode (@mention vs all)** (GenTeam) | **Steal** | Make it a per-Bot, per-Room setting. We have @everyone; add "listen to all" vs "mention only". |
| **Creator-only outbound actions; "no answer = no"** (GenTeam cloud agents) | **Already ours / sharpen** | We are single-owner, so this maps to the outbound and destructive side-effect gates. Adopt the wording "no answer is treated as no" on approval cards that time out. |
| **Readable schedule cadence string + active hours/days** (GenTeam 1.6.4) | **Steal** | Show "Every 3 h at :15 · weekdays 09:00–18:00" on Routine cards; add active-hours windows to T3 schedules if they're missing. |
| **"Last Run Failed → diagnose" button** (Claw Schedules) | **Steal** | One tap opens a side chat with the failed run's log so the Bot explains the failure and proposes a fix. That fits approval-first. |
| **Model Optimizer for schedules** (Claw) | Skip | Model per Routine is fine, but auto-reassigning models is churn. Maybe a hint later. |
| **Egress preview / "the one step that leaves" approval** (Portable/local Mac) | **Steal (already partly)** | Research 11 flagged this. Approval cards for outbound connector calls should show exactly what leaves (payload preview). |
| **Effort slider (Light/Standard/High/Ultra)** (PPLX) | Skip | CLI subscriptions already expose model and effort; one more dial adds clutter. |
| **Side Chat (/btw)** (PPLX 2026-09-21) | Already ours | Validates our side chats. Note their read-only snapshot semantics. |
| **Model Council** | N/A | Multi-vendor fan-out needs API keys; OpenBots runs on the owner's CLI subscriptions. |
| **Durable per-agent queue while offline** (GenTeam) | Already ours / verify | Make sure messages and Routine fires queue in order while the host sleeps and drain on wake; show "queued (3)". |
| **No permission prompts for local CLI agents** (GenTeam) | **Skip (anti-pattern)** | Directly opposite to approval-first. Use it in positioning: "GenTeam runs your Claude Code with every permission check turned off; OpenBots asks." |
| **Loopback credential proxy so the machine token never enters the agent** (daemon) | Already ours | Same principle as Executor. Their 0700/0600 refuse-on-loose-perms check is worth copying for our config homes. |
| **Phone-to-own-machine over a WireGuard mesh, no ports** (GenTerminal) | N/A | We use Tailscale Serve. Their encrypted-vault approach is a good benchmark. |
| **Agent home-screen widget** (GenTeam 1.6.4) | Later | A PWA can't do native widgets; maybe a "message Primary Bot" home-screen shortcut. |
| **"Forget all logins" for an agent's browser** (GenTeam Access) | **Steal** | One button on the computer-use settings to clear the per-Bot Chromium profile cookies. |
| **Claw on WhatsApp/Telegram, Bot email address** | N/A (dropped) | The owner dropped Telegram and Bot email. |
| **Fully local model option** (PPLX local Mac/Portable) | N/A | We run on Claude Code / Codex; a local model is out of scope. |
| **Credit metering, Free Quota, expiring credits** | Skip | The main churn driver for both vendors. Our token caps should stay owner-set and visible. |

## 10. Sources

Perplexity (all read via raw Wayback snapshots; timestamp in brackets)
- https://www.perplexity.ai/hub/blog/perplexity-computer-now-runs-fully-local-on-mac [20261021]
- https://www.perplexity.ai/hub/blog/open-sourcing-space [20261018]
- https://www.perplexity.ai/hub/blog/escaping-space-part-i [20261016]
- https://www.perplexity.ai/hub/blog/computer-adds-automations-for-ongoing-work [20261012]
- https://www.perplexity.ai/hub/blog/building-shared-workspaces-for-people-and-agents [20261016]
- https://www.perplexity.ai/hub/blog/model-council-comes-to-computer [20261017]
- https://www.perplexity.ai/hub/blog/introducing-portable-computer-for-local-first-ai [20260929]
- https://www.perplexity.ai/hub/products/portable-computer [20260919]
- https://www.perplexity.ai/hub/blog/personal-computer-is-here [20260907]
- https://www.perplexity.ai/hub/blog/how-we-built-security-into-computer [20260514]
- https://www.perplexity.ai/personal-computer [20261006]
- https://www.perplexity.ai/comet [20261016]
- https://www.perplexity.ai/changelog [20261017]
- https://www.perplexity.ai/changelog/effort-mode-gpt-6-astra-and-skills-marketplace [20261002]
- https://www.perplexity.ai/changelog/what-we-shipped-october-3rd [20261009] (2025 Comet GA, background assistants)
- https://www.perplexity.ai/help-center/en/articles/13838041-how-credits-work-on-perplexity [20261020 vs 20260906]
- https://www.perplexity.ai/help-center/en/articles/11187416-which-perplexity-subscription-plan-is-right-for-you [20261016]
- https://www.perplexity.ai/help-center/comet/en/articles/12658082-control-what-comet-assistant-can-use [20261007]
- https://github.com/perplexityai/SPACE ; https://github.com/perplexityai/numbat (GitHub API)
- https://api.fxtwitter.com/AskPerplexity/status/2111120664543596957 ; https://api.fxtwitter.com/perplexity_ai/status/2094803515264978953
- https://www.semafor.com/article/10/15/2026/perplexity-to-give-away-its-ai-security-software (title via HN)
- https://forever.security/blog/bragjack-hijacking-5-browsers-via-built-in-ai-assistants/
- HN: items 50175539, 50108980, 49704008, 49536201, 49914851, 50199525, 49720225 (hn.algolia.com)
- Reddit (arctic-shift): r/perplexity_ai 1x8bk7k, 1x84v9c, 1x4wrbs, 1x4ple0, 1x2qx8s, 1x0xgav, 1wvoe1z, 1wwf6vn, 1xbh9j6

Genspark
- https://www.genspark.ai/cli-agents (via r.jina.ai)
- https://www.genspark.ai/genteam ; https://www.genspark.ai/genspark-claw ; https://www.genspark.ai/blog/genspark-ai-workspace-6
- https://www.genspark.ai/helpcenter/genteam ; https://www.genspark.ai/helpcenter/genspark-claw ; https://www.genspark.ai/helpcenter/membership-plans
- https://genterminal.ai/ ; CDN build GenTerminal-mac-arm64-0.4.1354.dmg (HEAD)
- https://registry.npmjs.org/@genspark/genteam-daemon ; https://unpkg.com/@genspark/genteam-daemon@0.18.1/README.md and /dist/index.js (read as text)
- https://registry.npmjs.org/@genspark/genteam ; https://registry.npmjs.org/@genspark/gencode ; https://api.npmjs.org/downloads/range/2026-06-12:2026-10-21/@genspark/genteam-daemon
- https://apps.apple.com/us/app/genteam/id6771672466 (iTunes Search API)
- https://github.com/genspark-ai (org repos via GitHub API)
- Reddit (arctic-shift): r/genspark_ai 1x1yx3i, 1wjvayb, 1wjls2b, 1x6xnof, 1w15adn, 1x8s7xv, 1x8o4y3, 1xaru28, 1wq0i3t, 1wizkfq, 1w58h0q, 1x41uah, 1xb3ne5
- Baseline: docs/research/11-alternatives-landscape.md §1.4, §2.5

**Not verified:**
- The exact date the Pro weekly usage started.
- The Perplexity 2026-10-05 changelog detail page (no snapshot).
- Comet's official status (no statement found; "Control browser" moving under Computer is user-reported).
- Perplexity Pro and Max list prices.
- GenTeam total user counts, and the binary-carrier download volume.
- The exact GenTerminal launch date.
- The Amazon v. Perplexity opinion text (Justia was blocked by Cloudflare).
