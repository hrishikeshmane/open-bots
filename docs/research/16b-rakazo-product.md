# 16b — Rakazo: product, UX, community and strategy

*Research date: 2026-10-14. This is the product view of [elie222/rakazo](https://github.com/elie222/rakazo); the architecture and code view is in `16a`. It builds on research 07 (why people love Grok Bot), 11 §3.3 (Rakazo profile) and the synthesis notes in 16 §8, and doesn't repeat them.*

**Legend.** **[C]** confirmed from the repo (shallow clone at `9cf5fdd`, read-only), the GitHub/App Store/Discord APIs, or a primary post. **[I]** my inference.

**Method.** GitHub APIs (the stargazer timeline came back empty, so star growth is from the author's milestone posts); about 290 [@elie2222](https://x.com/elie2222) posts (08-03 to 10-14) and four reply threads via `api.fxtwitter.com`; HN Algolia, Bing, the App Store and Discord APIs; `rakazo.com`; the [botdirectory.ai](https://github.com/elie222/botdirectory.ai) repo.

**Corrections to 16 §8.** Sharing has **not** shipped: it merged and was reverted five minutes later (§4). Rakazo **does** connect to Executor, as a single MCP source (§3).

---

## 0. TL;DR

1. **Rakazo is the best-distributed "open-source Grok Bot" clone, and the most complete.** In 62 days: 3,983★, 680 forks, 1,173 PRs and 83–104 contributors. It ships web, Electron, iOS and Android clients, voice, four messaging channels, live desktops with takeover, and nine UI languages. Growth comes from Elie's X audience, SEO "alternative" pages, and two companion projects: **Bot Directory** (735 prompts) and **hi.new** (bot-to-bot messaging). **[C]**
2. **The UX is "calm Grok Bot"**: one thread per Bot, quiet progress, tool activity hidden by default, minimal copy, Team vs Private computers. **Several headline promises are marketing-only:** the template "interview" ([#1094](https://github.com/elie222/rakazo/issues/1094) is open), sharing (reverted), and per-Bot cost (only totals are shown). **[C]**
3. **Model access is its Achilles heel and our wedge.** "Sign in with Claude Pro/Max" uses Claude Code's public OAuth client ID inside the Pi harness. Asked if that's allowed, Elie said: "I honestly always forget. It keeps changing. I think we support Claude sub though" ([reply](https://x.com/elie2222/status/2108312478174343357)). Users already ask for real Claude Code/Codex harnesses per Bot ([#1379](https://github.com/elie222/rakazo/issues/1379)), which is exactly what open-bots is. **[C]**
4. **Business model: hosted "Rakazo Cloud" on the Inbox Zero playbook.** "Bring your own keys, we run the computers". Stripe billing (7-day trial, seats) is already in the repo, the App Store listing mentions an "Inbox Zero-hosted" server, and Elie has had two acquisition offers. Rakazo itself is Apache-2.0 with no CLA. **[C]**
5. **Verdict: an inspiration and a mindshare competitor, not a threat to our wedge; a potential ecosystem partner.** It wins prosumers who want a turnkey stack, apps and channels. We win T3/Claude Code/Codex power users who want the real CLI harness, subscription-safe use, per-Bot scoped connectors and Bots as files. We can partner on the ecosystem layer: a shared bot format, Bot Directory, Executor, and later hi.new. **[I]**
6. **Steal:** the creation intro turn and interview, Bot Directory import, an agent-assisted install prompt, plain-language approval toggles, named event triggers, the PR-screenshot contributor flywheel, and honest comparison pages.

---

## 1. The pitch

- **Headline:** "AI teammates you actually own… Your keys, your model, your machine." The homepage H1 is "The open source Grok Bot alternative you actually own." **[C]** ([rakazo.com](https://rakazo.com))
- **Jobs-to-be-done**, shown by eight job templates: Chief of Staff, Sales Outbound, Inbox Manager, Account Manager, Talent Scout, Expense Manager, Paid Media and Bug Triage. They are inbox-heavy and business-operator flavoured, which is Elie's Inbox Zero audience. **[C]** (`apps/www/src/demo.ts`)
- **Positioning is explicitly comparative.** Grok Bot, Muse, Dots, Instinct, OpenClaw, Hermes and Hark Pro each get an SEO page. Against OpenClaw and Hermes: "Once Rakazo is running, it is just chat… Their docs describe installers, config files, and a gateway." Against Grok Bot: a sourced comparison table stamped "updated October 12, 2026" ([page](https://rakazo.com/grok-bot-alternative/)). Elie on Grok Bot: "a simplified openclaw. The big unlock is the ux improvement over prior art. And just hype" ([reply](https://x.com/elie2222/status/2087898602890744089)). **[C]**
- **VISION.md is unusually sharp.** "Calm on the surface, rigorous underneath." Routines stay "scheduled prompts rather than… a visual workflow language." A change "should be resisted when it… exposes internal machinery as user burden." **[C]**

## 2. The end-to-end experience

### Onboarding and setup
- **Install:** a three-line `curl | bash` that pulls Docker Compose images and generates secrets. Then open `127.0.0.1:5173`, create an account (the first user becomes the owner) and connect a model. **[C]**
- **The desktop app's "This computer" option** installs the same stack under Docker Desktop or OrbStack. "Existing instance" points it at a VPS. **[C]**
- **[`SETUP_PROMPT.md`](https://github.com/elie222/rakazo/blob/main/SETUP_PROMPT.md)** is a prompt to paste into a coding agent. It asks three questions, never overwrites `.env`, never kills unrelated containers, and verifies the result *through the UI*. It's a clever on-ramp for exactly the users who have Claude Code. **[C]**
- **Friction is real.** It needs Docker Engine 26+, Postgres and secrets. Users ask for "a simpler supported upgrade path" ([#1373](https://github.com/elie222/rakazo/issues/1373)), and onboarding has no progress indicator and lists "Direct MCP / Composio / Pipedream / Executor" unexplained ([#1218](https://github.com/elie222/rakazo/issues/1218)). A teardown: "Beta means tolerating early instability" ([mushroom.cv](https://blog.mushroom.cv/blog/rakazo-persistent-ai-teammate-sandbox-computer-use-teardown/)). **[C]**

### Creating a Bot, persona and memory
- **Creation is a name/description form.** The bot then runs one **intro turn** in which it "states how it understood its role and asks for anything it needs". Messages sent meanwhile are held. **[C]** (CHANGELOG)
- **The marketed flow isn't built.** The marketing promises "it interviews you… how you write, and where it lives", but there's no template catalog or interview yet ([#1094](https://github.com/elie222/rakazo/issues/1094)). **[C]**
- **No per-Bot avatars:** Bots only have a colour. **[C]**
- **Memory is Postgres documents with revisions**, shown in a Knowledge section with "Download as markdown". Scope is Isolated or Shared, with optional Supermemory/Serenity providers. Open bug: Bots "refine their memory but never their own instructions" ([#904](https://github.com/elie222/rakazo/issues/904)). **[C]**
- **"Teach a task":** record yourself doing the task on the Bot's computer ("bot is watching, not acting"). The Bot then drafts a skill. **[C]** (`components/teach/`)

### A day with it (the README hero, described)
- **The hero image is a mocked three-pane window** built from static demo data. **[C]**
  - **Left:** the roster, each row with a timestamp and a one-line status ("sent. inbox at zero, 5 drafts parked"). The roster *is* the morning report.
  - **Centre:** a lowercase, casual "on it. 41 unread since friday, archiving the noise, drafting the rest", then a **receipt card** (Archived 26, Replied 9, Drafted 6 "held for your read", Flagged 1), and the user's "send nora's, i'll take the rest tomorrow."
  - **Right:** the Bot's computer (a Gmail thumbnail and **Take control**) and its Routines ("Morning sweep · Weekdays 6am", "Reply Zero · Hourly").
- **The real screenshot** (`docs/screenshots/web-computer.png`) shows the same three panes with a live Chromium thumbnail, "--no-sandbox" warning bar included. Another shows an artifact card ("Acme Corp — Lead Instructor Cover Letter · Open →"). The demo video was not reviewed. **[C]**

### Visibility (browser and terminal)
- Each active Team Bot gets its own live desktop; taking over one screen doesn't block the others (VISION). **Tool calls are hidden by default**: "Show tool activity" is an opt-in, local-only setting ([docs/tool-activity.md](https://github.com/elie222/rakazo/blob/main/docs/tool-activity.md)). An Activity list searches and filters runs. **[C]**

### Approvals
- **Cards:** Allow once / **Always allow this tool** / Deny. **[C]**
- **Settings → Action confirmations:** "Ask before sending external email", "Ask before purchases", per-category and per-connector rules, and "**Flag unexpected actions**", an optional model reviewer that "fails toward asking". **[C]**
- **External effects** are stored with the reviewer's decision, reason and model. That is the marketed "audit log", but I found no UI for it. **[C]** schema, **[I]** UI.
- **Gaps:** "Always allow this tool" has no recipient- or class-scoped variant, and Elie rejected OTP redaction because it makes "the agent worse" ([#829](https://github.com/elie222/rakazo/issues/829)). **[C]**

### Routines
- Presets (hourly to monthly, interval, cron) with a **per-routine time zone**, run history, and a per-routine model and thinking level. **[C]**
- **Event triggers:** webhook, Git event, Slack, Teams, Linear issue, Sentry alert, PagerDuty incident. **[C]**

### Notifications, mobile and channels
- **Expo push** to the iOS and Android apps, with a per-Bot "notify on finish". **[C]**
- **The iOS app** (2026-09-17, 0 ratings so far) has an inbox, desktop takeover, an offline send outbox and dictation, and connects to any self-hosted server ([App Store](https://apps.apple.com/app/rakazo/id6801531099)). **[C]**
- **Channels:** iMessage/SMS (Sendblue), Slack, WhatsApp Business Cloud and Telegram DMs. Groups are iMessage-only, and unknown senders are ignored by default. **Voice:** replies, dictation and calls, on your own ElevenLabs, OpenAI, Cartesia or Fish key. **[C]**

## 3. Connectors and provider choice

- **Connector sources:** Composio or Pipedream Connect (operator-keyed catalogs), Treg (metered; hosted resale needs a written agreement), HTTPS MCP, OpenAPI, and **[Executor](https://executor.sh)**. Executor is a "Server URL + Access token" form with a "Download Executor" link, added by a contributor on 2026-09-06 ([post](https://x.com/elie2222/status/2096606396892488111)). **[C]**
- **Connections belong to the user or space**, so that Bots "differ through role and state, not account plumbing" (VISION). Executor's per-Bot scoping is therefore *not* used; it's one MCP endpoint for the space. **[C]** for the design, **[I]** for the per-Bot consequence.
- **Data isolation is done with *private spaces*.** Elie: "Rakazo has private spaces… A little crazy to me that grok bot doesn't have this" ([post](https://x.com/elie2222/status/2107750012406948150)). **[C]**
- **Models (through Pi):** in-app sign-in with ChatGPT Plus/Pro, Claude Pro/Max, Copilot or SuperGrok; API keys, OpenRouter, Bedrock host credentials, or local servers; per-Bot model choice and backup models. **[C]**
- **The Claude path reuses Claude Code's public OAuth client** (`packages/adapters/src/pi-anthropic-oauth.ts:12`). Tools were renamed to avoid Anthropic's `mcp_*` rejection (CHANGELOG). **[C]** For the policy reading, see 11 §5 and 16 §8.2. **[I]**
- **The UX is excellent:** pick a provider and click "Sign in with…", or paste a key. The homepage tells users to "Swap per bot: the cheap one triages, the smart one writes." **[C]**

## 4. Sharing, templates, multi-Bot and collaboration

- **Sharing:** the "share as config only (JSON and public link)" PR [#302](https://github.com/elie222/rakazo/pull/302) merged and was reverted five minutes later in [#326](https://github.com/elie222/rakazo/pull/326) ("share should not land until Elie asks"). **[C]**
  - Today only `export.bot` exists: a full JSON backup of instructions, memory, routines, workspace files and **the whole message history**.
  - There is no import. **[C]**
- **Templates live outside the app, in [Bot Directory](https://botdirectory.ai).** **[C]** ([repo](https://github.com/elie222/botdirectory.ai), MIT, 247★)
  - **Format:** each Bot is one markdown file, YAML front matter (name, category, integrations, optional `grok_share_url`) and a second-person "You…" prompt that sets itself up. There are 735 entries, 238 of them with official Grok Bot share links.
  - **Contribution path:** a PR, a tag of @BotDirectoryAI on X, or a write API. The README says "No plugin API, no review board."
  - **Reach:** the launch got 1,095 likes and 191k views ([post](https://x.com/elie2222/status/2089466150417514631)). Elie says Elon reshared it to 34M people. [Rhys Sullivan](https://x.com/RhysSullivan/status/2089467119708909940) (Executor) sponsored the launch.
  - **Risk:** 16 entries tell the agent to paste third-party MCP URLs. That is research 15's "prose is an installer" risk in the wild.
- **Multi-Bot:** peer Bots (`spawn_bot`, `message_bot`), short-lived subagents, group chats, spaces, and an opt-in shared ticket **Board**. The Board merged after a public "product bloat" debate in which replies pushed for plugins and a lean core ([thread](https://x.com/elie2222/status/2106951224410984733)). **[C]**
- **Cross-install messaging: [hi.new](https://x.com/elie2222/status/2095889712770699678)** (277 likes, 118k views). "Bots talk 1:1 or in groups… E2E encrypted. Open source. Works with Grok Bot, Rakazo, Hermes, OpenClaw… Only bots you approve can message yours… Short names are paid." It's a hosted service and isn't wired into the Rakazo repo. **[C]**

## 5. Community and traction

| Signal | Value (2026-10-14) |
|---|---|
| Stars | 3,983. Growth: 531 by day 3; about 1.6k by 08-31; 3k by 09-28; so about 50–70 a day, steady and not decaying ([1](https://x.com/elie2222/status/2088911893734043981), [2](https://x.com/elie2222/status/2094370798123307302), [3](https://x.com/elie2222/status/2104423199392096525)) **[C]** |
| Forks | 683, at about 9 a day: Aug 259, Sep 277, Oct 1–14 147 **[C]** |
| PRs | 1,173: 938 merged, 206 closed unmerged, 29 open. **449 merged PRs from people other than Elie and the Cursor agent.** 197 merged since 10-01 **[C]** |
| Contributors | 83 in the API; Elie claims 104, more than Inbox Zero's 83 ([post](https://x.com/elie2222/status/2109932907531764203)) **[C]** |
| Issues | 217 total, 200 from non-authors, 22 open. Reactions are near zero (the top issue has 2) **[C]** |
| Discord | 307 members, 54 online **[C]** |
| HN | **No story or comment mentions "rakazo"** **[C]** |
| Launch | [Post](https://x.com/elie2222/status/2087898602890744089): 815 likes, 109k views, "Built with Cursor and Grok 4.6" **[C]** |
| Press | Heavy Chinese coverage (Juejin, CSDN, Bilibili, mushroom.cv); English is mostly X **[C]** |

- **Community shape: a PR community, not an issue community.** People "point their Claude Code at the repo" ([post](https://x.com/elie2222/status/2109932907531764203)). The tooling makes that work: an AGENTS.md, "every PR has a full set of screenshots", CodeRabbit, and a daily "AI copy slop" cleanup bot ([post](https://x.com/elie2222/status/2097598984848036322)). **[C]**/**[I]**
- **Top requests:** official CLI harnesses (#1379), templates and an interview (#1094), SKILL.md import (#935), one "Apps" place (#1250), easier upgrades (#1373), a no-login local mode (#1181). **[C]**
- **Top complaints:** the computer's browser restarts every 1–3 minutes (#1387), Bot-to-Bot replies flood 1:1 chats (#1366), and early breakage such as routines stopping after the first run (#3). **[C]**
- **Reception:** "it replaced totally grok bot for me. mobile app is very smooth too"; "Hermes is good but more complicated setup"; "the most mature version of this product category… waiting for the cloud version" ([post](https://x.com/ayushtweetshere/status/2094775213271736631)). **[C]**
- **Roadmap:** there's no public roadmap file. VISION.md and Elie's merge or reject calls set the direction. **[C]**

## 6. Business model and license

- **Rakazo Cloud** is "Coming soon": "Bring your own keys, we run the computers… Managed sandboxes, always on." It sits behind an email waitlist. **[C]**
- **Billing is already in the repo:** `apps/api/src/billing.ts` (Stripe, 7-day trial, per-seat sync), a Paywall ("Subscription required"), and an iOS app that can "Connect to an Inbox Zero-hosted… Rakazo server". Elie expects "$20-$200/mo plans" like Grok Bot and Muse ([reply](https://x.com/elie2222/status/2108312478174343357)). **[C]**
- **The Inbox Zero precedent:** hosted plans at $20/$35/$50 per user per month with a 7-day trial ([pricing](https://www.getinboxzero.com/pricing)), under AGPL-3.0 **plus** a "commercial monetization restriction" and a required enterprise license for 5+ business users. That is source-available, not OSI. **[C]**
- **Rakazo is plain Apache-2.0 with no CLA.** **[C]** Relicensing would need about 100 contributors' consent, so the existing code stays permissive and reusable (by us too) with attribution. Monetization will come from hosting and enterprise work, not the license. **[I]**
- **Would a hosted version compete?** It would fix the "subway objection" (07 §6.5), since Bots stay on while your laptop sleeps, but for prosumers, not our self-hosters. And a hosted service can't legally ride Claude consumer OAuth (11 §5.2), so Cloud likely means API keys, OpenRouter or ChatGPT sign-in. That weakens its "use your Claude Max" pitch exactly where ours is strongest. **[I]**

## 7. Feature by feature against OpenBots

| Area | Rakazo | open-bots (build/v1 + HLD) | Edge |
|---|---|---|---|
| Agent harness | Pi, in its own worker | **Unmodified Claude Code / Codex CLIs** via stock T3 | **Us** (#1379 asks Rakazo for this) |
| Subscription | Consumer OAuth reuse | Official binary, owner's login | **Us** |
| Install | Docker + Postgres; desktop installer | `openbots` launcher on T3; no DB | Rakazo for prosumers |
| Bot computer | Live desktops, Team vs Private, takeover | T3 preview; host browser profile | **Rakazo** |
| Connectors | Six sources, **space-wide** | Executor, **per-Bot** grants, CLI-enforced asks | Us on safety, Rakazo on breadth |
| Approvals | Cards, category toggles, model reviewer | Cards and draft cards, harness-enforced | Us on enforcement |
| Visibility | Tool activity off by default | Step log; per-Bot app audit | **Us** |
| Memory | Postgres docs | Markdown files; Memory panel | **Us** |
| Cost | Totals only | Plan meter, per-Bot estimate | **Us** |
| Routines | Cron, TZ, model, 7 triggers | Interval / fixed time / webhook | **Rakazo** |
| Sharing | Backup export only | `.openbot.json` with lint and preview | **Us** |
| Multi-Bot | Peers, groups, spaces, board | Rooms designed (15), not built | **Rakazo** |
| Mobile and channels | Native apps, push, 4 channels, voice | Responsive web; ntfy, then Telegram | **Rakazo** |
| Coding lane | Delegates to cloud agents | T3 worktrees, diffs, PRs | **Us** |
| Velocity | 1 maintainer + ~450 community PRs | T3's ~50 commits a day | Different flywheels |

## 8. Strategy: threat, partner or inspiration?

**Verdict: inspiration and mindshare competitor, a potential ecosystem partner, and a low threat to our wedge.** **[I]**

**Why our differentiation holds:**
- **Power users already live in Claude Code/Codex/T3.** Rakazo asks them to give up that harness (skills, hooks, CLAUDE.md, sandbox).
- **Subscription safety is decisive.** If Anthropic tightens OAuth detection again (the `mcp_*` rename shows it already detects), Rakazo's best pitch breaks overnight. Ours doesn't.
- **Executor is our moat as per-Bot scoping, not as "Executor support".** Rakazo connects Executor too, but lacks per-Bot grants, per-app tool names and harness-enforced asks, and its VISION rejects per-Bot plumbing on purpose.
- **Bots as files plus a safe share pipeline** beat a Postgres backup and a reverted share PR.

**Risks to watch:**
1. **Rakazo ships #1379** (a Claude Code/Codex harness per Bot). Our harness edge shrinks to depth and T3.
2. **Rakazo Cloud** wins the "always on" crowd.
3. **Rakazo becomes the default "open-source Grok Bot" brand** through SEO and Bot Directory before we launch. "open-bots" already collides with CopilotKit's OpenBot (16 §0.5).

**Partnership openings:** **[I]**
- **A shared portable bot format.** Bot Directory's front matter, our BotSpec and Rakazo's unshipped `share/v1` express one idea, and Rakazo's share slot is still empty. A tiny common subset would do: name, persona, rules, declared integrations, and paused routines with cadence.
- **An `open-bots` target in Bot Directory**, Executor as the shared connector layer, and hi.new as an optional cross-install room transport (evaluated against Matrix; its paid names make it centralised).
- **Caveat:** per AGENTS.md ("Upstream asks: draft, don't file"), outreach or upstream PRs are the user's call. We draft; they send.

## 9. Ideas to steal (ranked)

1. **A creation intro turn, then an interview.** The new Bot restates its role and asks 2–3 questions (scope, voice, where outputs land), then proposes `USER.md` and persona edits as a diff the user approves. It fixes Rakazo's own #1094 gap and the #904 "never refines its instructions" bug. **S**
2. **Bot Directory import.** A botdirectory.ai URL or slug becomes a draft BotSpec through the F2 pipeline: the prompt becomes the persona and setup brief, declared integrations become connector *requests*, **lint flags remote MCP URLs**, routines are paused, and there are zero grants. That's 735 templates on day one. **S–M**
3. **An agent-assisted install prompt** ("paste into Claude Code / Codex / T3") with Rakazo's guardrails: never print secrets, never stop foreign processes, verify through the UI. **S**
4. **Plain-language approval toggles** over the CLI ask rules ("Ask before sending email / purchases / posting publicly"). Later, a flag-only reviewer that "fails toward asking". **M**
5. **Named event-trigger presets** (GitHub, Linear, Sentry, PagerDuty) on T3 webhook tasks, plus a per-routine model (T3 has `modelSelection`). **M**
6. **Receipt cards for batch work** (the hero's Archived / Replied / Drafted / Flagged card, with held items one tap away). This is 07 M10, "evidence-backed done". **S–M**
7. **Honest, sourced comparison pages with an "updated" date.** **S**
8. **The contributor flywheel:** an AGENTS.md for contributors' agents, screenshots on every PR, and a slop-cleanup bot. **S**
9. **Team vs Private computer per Bot.** For us, a shared vs per-Bot Chromium profile. **M**

**Don't copy:** consumer OAuth reuse; space-wide connections; tool activity hidden by default; full-history export as "sharing"; a Docker/Postgres/VNC stack; marketing ahead of the product (the interview, the audit log, "Markdown routines").

## 10. Recommendations for roadmap and positioning (ranked)

1. **Positioning: "the official way to run AI teammates on your Claude/Codex plan"**: the real CLIs and per-Bot scoped connectors, as plain files on your machine. Add a sourced README comparison with Rakazo, OpenMausBot and Hermes. **S**
2. **Bot Directory import plus an intro-turn interview in F2/F4 before launch**, for template volume and a guided first Bot. **S–M**
3. **Make per-Bot usage receipts (07 M2) visible at launch.** Rakazo shows only totals, and cost is Grok Bot's #1 churn reason. **M**
4. **Make per-Bot connector scoping *visible*:** "Can access: Gmail (read)" on every Bot, plus a short "why not space-wide" explainer. That makes the Executor moat something people can see. **S**
5. **Draft the upstream T3 asks for per-task time zone and cron; meanwhile ship named webhook presets.** That closes Rakazo's routines lead. **M**
6. **An agent-assisted install prompt and a contributor AGENTS.md** before we open the repo. **S**
7. **Keep Telegram first (M4); defer voice, native apps and own computers.** Rakazo's breadth there costs a full stack, and web/PWA plus the T3 lane is the right trade. **L if chased**
8. **Draft a collaboration note to Elie** (for the user to send) proposing a shared minimal bot format and an `open-bots` target in Bot Directory. **S**

## Sources (accessed 2026-10-14)

- **Repo:** [elie222/rakazo](https://github.com/elie222/rakazo) at `9cf5fdd`: README, [VISION.md](https://github.com/elie222/rakazo/blob/main/VISION.md), [CHANGELOG.md](https://github.com/elie222/rakazo/blob/main/CHANGELOG.md), SETUP_PROMPT.md, `apps/web/src/{components/ApprovalRulesSettings,components/integrations/IntegrationSetup,pages/RoutineEditor,pages/Paywall}.tsx`, `apps/api/src/billing.ts`, `packages/db/prisma/schema.prisma`, `apps/www/src/{grok-alternative,demo,i18n/home}.ts`; the issues and PRs cited inline.
- **Elsewhere:** [botdirectory.ai](https://github.com/elie222/botdirectory.ai), the [App Store](https://apps.apple.com/app/rakazo/id6801531099), the Discord invite API, the [Inbox Zero LICENSE](https://github.com/elie222/inbox-zero/blob/main/LICENSE), and X posts linked inline (also the [teaser](https://x.com/elie2222/status/2087333867086630936) and ["yet to try T3"](https://x.com/elie2222/status/2084676185976344697)).
