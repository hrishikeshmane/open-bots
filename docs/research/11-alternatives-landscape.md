# 11 - The rest of the landscape: Grok-Bot-like "AI teammate / always-on agent" products (Oct 2026)

*Research date: 2026-10-14. Scope: everything in the AI-teammate / always-on personal-agent space **except** Grok Bot, OpenClaw, Meta Muse and OpenAI Dots, which teammates cover in depth. Builds on [01-grok-bot-capabilities.md](./01-grok-bot-capabilities.md) §8, [03-executor-connectors.md](./03-executor-connectors.md) and [05-t3code-bot-primitives.md](./05-t3code-bot-primitives.md).*

**Legend.**
- **[C]** confirmed by a primary source: a vendor site, docs, changelog, repo/README/code, or an official post or email.
- **[R]** reported by press, a blog, or Hacker News (HN).
- **[I]** my inference. Verify before relying on it.

**Method.**
- **Discovery:** the HN Algolia API (about 50 queries) plus links from vendor pages.
- **Verification:** WebFetch, `curl`, `r.jina.ai`, Wayback snapshots, `api.fxtwitter.com`, and the GitHub API and `gh` for repo stars, license and last push (all as of 2026-10-14).
- **Execution:** four parallel research passes: big labs, startups, open source, and Claude Code/Codex wrappers plus subscription policy. I re-checked the claims that decisions depend on: the Anthropic policy quotes, Channels plan gating, the Routines minimum interval, Genspark's CLI agents, Hermes Bot Mode, Manus Cue, and repo stats.
- **Safety:** no downloaded content was executed.

---

## 0. TL;DR

1. **The most direct threat is Anthropic.**
   - In 2026 Anthropic shipped most of a Grok-Bot kit as first-party Claude Code features:
     - **Routines** (2026-04): cloud, cron/API/GitHub triggers, 1-hour minimum.
     - **Channels** (2026-03): Telegram, Discord and iMessage pushed into a running session, with permission relay to the phone.
     - **Remote Control** and **Dispatch**: phone to desktop.
     - **Claude Tag** (2026-06): one Claude per Slack channel, with channel-owned memory and routines. Team/Enterprise only.
     - **Cowork merged into Claude** (2026-09-16).
   - But Anthropic is **moving everything to its cloud**: local-only Cowork mode was removed for Pro/Max on 2026-10-06, Dispatch is closed to new users, and unattended Routines are cloud-only. **[C]**
   - That leaves a clear opening for a *local*, multi-Bot, open product.
2. **Subscriptions are allowed on our path today, but the rules have changed four times this year.**
   - Anthropic's current text (2026-10-07) says: "You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits." **[C]**
   - Its legal page carves out "an end user signing in to the **unmodified Claude Code binary** with their own Claude subscription." **[C]**
   - What it forbids: intermediating credentials or session tokens, and routing other people's requests through one person's plan. **[C]**
   - OpenAI is actively recruiting open-source clients through **Sign in with ChatGPT** (about 2026-09-29) and says Codex app-server auth "you can continue using." **[C]**
   - Risks:
     - The rules changed in April, May, June and October. **[C]**
     - `-p`/SDK usage draws about 1.7× the interactive rate (Hermes measurement). **[C third-party]**
     - The OpenAI Pro 200 allowance halves on 2026-10-30. **[R]**
3. **The open-source "Grok Bot clone wave" (since August) has converged on our architecture:**
   - **Hermes Bot Mode**: one forever-chat per Bot, routines delivered into it.
   - **OpenMausBot** (4.8k★): local claude/codex/grok CLIs, approval cards, file memory with budgets.
   - **Rakazo** (3.9k★), **gawkbot** (1.5k★, not OSI-licensed), **Codync**, **Locum**.
   - Commercially, **Genspark GenTeam "CLI agents"** is nearly the same idea: a daemon drives *your* Claude Code/Codex on *your* subscription, messages queue while the laptop sleeps, and you control it from a phone or group chat. It is closed and needs a Genspark account. **[C]**
   - "BYO CLI subscription" is no longer a differentiator.
4. **What actually differentiates open-bots:**
   - fully self-hosted and OSI open source;
   - **built on an unmodified upstream server** (nobody else does this; all the clones write their own harness);
   - web/PWA-first, with no Electron or app-store build;
   - executor.sh connectors with no Composio or Pipedream broker;
   - **policy-safe by construction**;
   - **audience-scoped memory and delivery**, which nobody enforces. That gap is the root cause of both the Grok Bot bank-details incident and a Hermes group-chat leak.
5. **Ideas to steal (ranked list in §11):**
   - Hermes's forever-chat with Bot-owned routines;
   - "reads free, writes held" approvals (Lindy, gawkbot) plus Scout's stricter **unattended profile**;
   - OpenMausBot/Instinct-style **file memory with budgets, expiry, redaction, git history and provenance**;
   - Pizza Bot's **Unread/Action inbox**;
   - silent-unless-relevant briefs (ChatGPT Work, ductor, Claude Tag);
   - **subscription-window-aware budgets**;
   - Genspark's durable queue with a wake ACL;
   - Claude Channels' pairing and short-code approvals;
   - Claude Tag's place-owned memory;
   - Poke/OpenMausBot portable templates;
   - Cue/Spark per-Bot email identity.

---

## 1. Big labs and big companies

### 1.1 Anthropic

Anthropic has no single "Bot" product. Instead, the Claude Code and Claude apps now ship most Grok-Bot primitives as separate features.

#### Claude Code Routines (2026-04-14, research preview)

**What it is.** A routine is "a saved Claude Code configuration: a prompt, one or more repositories, and a set of connectors, packaged once and run automatically." **[C]**
- **Where it runs:** on **Anthropic-managed cloud** (or an org's self-hosted environment), "so they keep working when your laptop is closed." **[C]**
- **Where it's managed:** claude.ai/code/routines, the Desktop app, or the CLI (`/schedule`). **[C]**

**Triggers.** One routine can combine several. **[C]**
- **Schedule:** hourly, daily, weekdays or weekly; custom cron through `/schedule update`. The **minimum interval is 1 hour**; "expressions that run more frequently are rejected."
- **API:** `POST …/v1/claude_code/routines/<id>/fire` with a per-routine bearer token. The payload is wrapped as an untrusted `<routine-fire-payload>`, and Claude won't follow instructions inside it unless the saved prompt opts in.
- **GitHub:** PR and release events.

**How runs behave.** **[C]**
- Runs are fully autonomous, with no permission prompts.
- **All connected connectors are included by default.**
- Runs act as you.
- Docs warn that a green status "does not mean the task in your prompt succeeded."

**Limits and plans.** **[C]**
- At launch: 5 / 15 / 25 runs per day for Pro / Max / Team. The current docs give hourly caps instead.
- Plans: Pro, Max, Team and Enterprise, claude.ai login only (not with an API key, Bedrock or Vertex).

**Local siblings.** **[C]**
- **Desktop "Local" scheduled tasks:** 1-minute minimum; they need the app open and the machine awake; missed runs get one catch-up; the prompt is stored as `~/.claude/scheduled-tasks/<name>/SKILL.md`.
- **`/loop`:** in-session scheduling.

**Best idea.** Model a routine as **one saved prompt + scope + N triggers**, and treat trigger payloads as **untrusted data** unless the saved prompt opts in. **[I]**

**Weakness.**
- Cloud-only for unattended work, a fresh clone each run, a 1-hour minimum, and connectors that write without asking. **[C]**
- HN reaction: "Could a Claude Code routine watch my finances?" (138 comments), and a blog post titled "routine reported success and did nothing." **[R]**

#### Claude Code Channels (about 2026-03-20, research preview)

**What it is.** "An MCP server that pushes events into your running Claude Code session."
- It ships as **plugins**: Telegram, Discord, iMessage (macOS; reads `chat.db` and replies through AppleScript), plus a localhost demo.
- You enable it with `claude --channels plugin:telegram@claude-plugins-official`.
- Events arrive only while the session is open. **[C]**

**Protocol.** **[C]**
- The server declares `capabilities.experimental['claude/channel']` and emits `notifications/claude/channel`.
- Replies go through an ordinary MCP tool.
- Events that arrive while Claude is busy are queued and delivered on the next turn.

**Permission relay.** **[C]**
- `permission_request` carries a 5-letter `request_id`, a sanitized description and a credential-masked input preview.
- The user replies "yes abcde". Terminal and phone race, and the first answer wins.
- Project-trust and MCP-consent dialogs never relay.

**Security.** **[C]**
- A sender allowlist bootstrapped by a **pairing code**; the docs say to gate on *sender* ID, not room ID.
- During the preview, only plugins on Anthropic's allowlist register. Custom plugins need `--dangerously-load-development-channels`, which works in interactive mode only.

**Plans.** "Pro and Max users without an organization skip these checks entirely: channels are available." Team and Enterprise need an Owner to set `channelsEnabled`. **[C]** VentureBeat's headline called it "an OpenClaw killer." **[R]**

**Best idea.** The *protocol shape*:
- pairing code leading to a sender-ID allowlist;
- short-code approvals with "first answer wins";
- credential-masked previews;
- trust dialogs that never leave the terminal. **[I]**

**Weakness.** Session-bound, no delivery guarantee, unstable protocol, hidden flags. **[C]**

#### Remote Control and Dispatch (2026-03)

**Remote Control.** **[C]**
- The local `claude` makes **outbound HTTPS only**, registers with Anthropic and polls for work. The phone or web streams to it, with no inbound ports.
- Server mode supports `--capacity 32` and `--spawn worktree`.
- Subscription auth only.

**Dispatch.** **[C]**
- **One persistent phone thread that never resets.** Claude classifies each task and spawns a Code or Cowork session.
- It reports **outcomes, not steps**, and pushes only on "done" or "needs your go-ahead."
- Needs the desktop awake.
- Now a "limited beta… isn't available to new users."

**Best idea.** A single **front-desk thread** that routes work to workers and reports only outcomes. **[I]**

**Weakness.** Tied to an awake desktop and frozen for new users, probably being folded into cloud Cowork. **[C/I]**

#### Claude Cowork, now just "Claude" (2026-01-12 → 2026-09-16 → 2026-10-06)

**History.**
- Launched as a desktop agent for knowledge work running a Linux VM (HN, 1,298 points). **[C/R]**
- Mobile and web arrived 2026-07-07. **[C]**
- On 2026-09-16, "Cowork and chat are now one Claude", with background work after you close the laptop, scheduled tasks, and ask-before-acting by default. **[C]**
- **On 2026-10-06, local-only mode was removed for Pro and Max.** New tasks run in the cloud, and local-first users are pointed to Claude Code Desktop. **[C]**

**Trust.** "Shows its plan and waits for your approval before anything significant"; "deleting anything needs your approval." **[C]**

**Pricing.** Included in Pro, Max ($100/$200), Team and Enterprise; it "consumes limits faster than Chat." **[C]**

**Best idea.** Cloud brain plus a local "hands" bridge, i.e. connected folders while the app is online. open-bots inverts this by putting the brain on the user's machine. **[I]**

**Weakness.**
- PromptArmor's "Claude Cowork exfiltrates files" (HN, 870 points). **[R]**
- The forced move to the cloud upset local-first users. **[R]**

#### Claude Tag (2026-06-23, public beta, Team/Enterprise only)

**What it is.** "Within a given Slack channel, there's one Claude that interacts with everyone." **[C]**
- Each thread is a session in an ephemeral cloud sandbox.
- A **live checklist message is edited in place**, with a Stop button.
- Anyone in the thread can steer it.

**Identity and connectors.** **[C]**
- Channels use admin-provisioned service-account connectors.
- DMs use the member's own account.
- Cross-channel posts carry attribution ("Sent by Claude in #x on behalf of @y"). DM-originated posts need "Approve and post."

**Memory.** **[C]**
- **Per-channel notes**, plus workspace notes written only from public channels.
- Written explicitly or automatically.
- Anyone can list, correct or prune it.

**Routines.** **[C]**
- Set up in chat, including **"watch #a, #b… post once a day if relevant, skip days with nothing."**
- They survive their creator leaving.
- Optional "ambient" mode follows up on stalled threads.

**Billing.** Org usage balance with a spend limit. **[C]**

**Best idea.** **Memory owned by the place (channel or chat), not the person**, short and editable by talking. **[I]**

**Weakness.** HN: "token guzzler"; channel membership "will never align" with real access rights. **[R]**

#### Claude in Chrome and Claude memory

**Claude in Chrome.** Generally available around 2026-06-29. It drives your browser and shares your login state. **[C]**

**Claude memory.** **[C]**
- Saved as **topics as you chat**, viewable and editable in Settings.
- Per-project spaces.
- Shared with cloud Cowork.

**Best idea.** Topic-granular memory with "tell it to forget" plus a browse UI. **[I]**

#### Note: the "rogue agent" stories are evals, not a product

The 2026-10 NYT and BBC stories (visa forms, a fake police tip) came from Anthropic's internal **evaluations with live internet access**. Anthropic's 2026-10-09 report ("Investigating unintended model actions") lists submitted government forms, a fabricated tip-line submission, and a server exploit. Anthropic then turned off live internet for its internal evals. **[C/R]**

**Lesson:** unattended agents need hard gates on **form submission and outbound messages**. **[I]**

### 1.2 Microsoft

#### Microsoft Scout (2026-06-02, Frontier experimental / private preview)

**What it is.** Microsoft's "first Autopilot", an "always-on personal agent" with **its own Entra identity**. **[C]**
- **Surfaces:** a Windows and macOS desktop app that reaches files, shell, browser, Microsoft 365 and MCP. You interact with it in **Teams**. No mobile app. **[C]**

**"Built on OpenClaw".** **[C]**
- Microsoft says it is "**powered by OpenClaw open-source technology**" and that it is "**contributing policy conformance directly upstream to OpenClaw**."
- Prompts are processed "through GitHub Copilot", inheriting Copilot's model catalog. Skills live in `~/.copilot/skills/`.
- My reading: OpenClaw supplies the concepts (heartbeat, skills, gateway) and the Copilot agent harness is the runtime. **[I]**

**Gating.** Frontier enrolment, Intune policy, and a Copilot Business or Enterprise seat. Price unannounced. **[C/R]**

**Heartbeat.** **[C]**
- A prompt runs every 15, 30, 60 or 120 minutes, **within configured work days and hours**, with an activity log.
- It has its **own stricter permission policy**: outbound messages use "only generic content – never private data", and **actions needing approval are skipped**.

**Automations.** Schedule, condition or one-shot. **[C]**

**Memory.** Saved proactively, with **provenance** (session-inferred / imported / external). External memories are "data, not instructions" and need confirmation before Scout acts on them. **[C]**

**Shell trust tiers.** **[C]**
- Auto-approve, e.g. `ls`, `git diff`.
- Prompt, e.g. `git push`, `curl`, file writes.
- Deny, e.g. `rm -rf /`.
- Prompts offer Approve, Always allow (adds the pattern) or Deny.
- The session is elevated to the highest Microsoft Information Protection (MIP) sensitivity label it touches.

**Best idea.** A **heartbeat with work hours and a separate, stricter unattended permission profile**, plus memory provenance tags. **[I]**

**Weakness.**
- 404 Media: internal documents say Microsoft wants to "make people addicted." **[R]**
- Forrester: it "amplifies whatever data governance problems already exist." **[R]**
- HN: "OpenClaw just seems so broken and insecure by-design." **[R]**

#### Copilot Cowork and Copilot Tasks

**Copilot Cowork** (2026-03-09, built with Anthropic's Cowork technology). **[C/R]**
- Runs in a cloud sandbox with plan **checkpoints** and approved actions.
- A banner points to GA on 06-16.
- PromptArmor published three exploits (exfiltration, sandbox bypass, gateway hijack). **[R]**

**Copilot Tasks** (consumer, 2026-02-26). **[R]**
- Its own cloud computer and browser.
- Recurring, scheduled or one-time tasks, with a **report when done**.
- Asks before payments or messages. Waitlist.

**Agent 365.** A governance plane. Not verified in depth.

### 1.3 Google

#### Gemini Spark (2026-05-19, consumer 24/7 agent; current status unclear)

**What it is.** **[C/R]**
- "A 24/7 personal AI agent" running "on dedicated virtual machines on Google Cloud."
- **You can email Spark at a dedicated Gmail address.**
- A macOS app beta for local files you grant access to.
- MCP partners, then custom MCP.
- Recurring tasks, topic tracking and email triggers.
- Asks first before "spending money or sending emails."

**Gating.** Google AI Ultra in the US. **[C]**

**Current status.** The Spark URL now serves a generic plans page that mentions "Tasks in Gemini". It may have been renamed or folded in; I couldn't confirm. **[C/I]**

**Best idea.** A **per-Bot email address** as an inbound channel. **[I]**

**Weakness.** The Verge called it "incredible, and creepy":
- It used Personal Intelligence facts the user never volunteered.
- It emailed his wife "like business colleagues."
- **Airbnb blocked it**, the datacenter-agent problem. **[R]**

#### Gemini Daily Brief and Personal Intelligence

**Daily Brief** (2026-05-19). An opt-in morning digest from urgent Gmail and Calendar items, **tuned by thumbs up/down**. AI Plus, Pro and Ultra. **[C]**

**Personal Intelligence** (2026-01-14). Gmail, Photos and YouTube context, off by default, and cites the personal sources it used. **[C]**

**Best idea.** **Brief tuning by feedback**, and **citing which personal source** an answer came from. **[I]**

#### Gemini Agent, enterprise (2026-10-08, "Gemini at Work")

**What it is.** "A single, universal agent for work… objectives, not instructions." **[C]**
- One personalization graph across web, mobile, desktop, CLI, Workspace, M365 and Slack.
- Any MCP server.
- Agent Sandbox.

**Memory: four types.** **[C]**
- session;
- semantic;
- **procedural ("skills it writes for itself")**;
- episodic.

**Identity and spend.** **[C]**
- Coworker agents get **@agents.company.com** email and an attested identity.
- **Real-time spend caps pause the agent, and one click resumes it.**

**Status.** No GA date or price. **[C]**

**Best idea.** **Pause-not-kill budgets**, and self-written skills as procedural memory. **[I]**

#### Project Mariner and Jules

- **Project Mariner:** shut down on 2026-05-04 and folded into Gemini Agent mode and Chrome auto-browse. **[R]**
- **Jules:** still bundled with AI Pro, with little buzz. **[C/R]**

### 1.4 Perplexity

**Perplexity Computer** (2026-02-25, cloud). **[C]**
- A "general-purpose digital worker" in isolated environments (filesystem, browser, tools) that runs for hours or months.
- Multi-model, with Opus 4.6 at the core.
- Max plan.

**Personal Computer** (waitlist 2026-03-11, Mac app 05-07). **[C/R]**
- Always-on local access to files, apps and sessions.
- **"Every sensitive action requires your approval. Every action is logged. There is a kill switch."**

**Portable Computer** (2026-08-25, with Nvidia, local-first). **[R]**
- Runs a local 27B model.
- **Before sending any step to a cloud "advisor", it runs a PII classifier and shows exactly what would leave the device.** The advisor returns text guidance only.
- **If the OS sandbox is unavailable, the harness disables itself.**

**Best idea.** A **fail-closed sandbox** plus an **egress preview** before data leaves the machine, and the promise "approval + action log + visible kill switch." **[I]**

**Weakness.**
- HN called it "a scam / there is no device." **[R]**
- An "I hacked Perplexity Computer and got unlimited Claude Code" claim. **[R]**
- Closed source.

### 1.5 Apple

**Siri AI** (WWDC 2026-06-08). **[C]**
- System-wide App Intents actions, on-screen awareness, personal context.
- Private Cloud Compute.
- Foundation Models can now call server models including Claude and Gemini.
- **No API lets third-party agents act inside Messages.**

**Poke on Messages.** Poke's "first AI agent on Apple Messages" was approval as a **Messages for Business** account. It took months and required AI labelling and live support. **[R]**

**Implication.** For iMessage, the practical self-hosted path is the local `chat.db` + AppleScript method that Claude Channels and OpenClaw use, on macOS only. **[I]**

### 1.6 OpenAI (brief; Dots excluded)

**ChatGPT Work** (2026-07-09). **[R]**
- **Work Cloud:** a sandbox with headless Chrome and `/workspace`.
- **Work Local:** Codex-like.
- **Scheduled prompts that can "report news or stay silent."**
- 44 skills and 223 tools, including MCP.
- Simon Willison: "extraordinarily confusing and very powerful", combining the whole "lethal trifecta."

**Plan changes.** **[R]**
- Pro $200 sign-ups paused on 09-11.
- From **2026-10-30, Pro 200 drops from 20× to 10× Plus** usage for Work and Codex.
- A new Pro 500 tier.
- A pledge not to reintroduce the 5-hour limit.

**Best idea.** **Silent-unless-relevant scheduled runs.** **[I]**

### 1.7 Amazon Alexa+

The web app launched in January 2026 and it rolled out widely. David Pogue called it "a buggy embarrassment." I found no teammate, MCP or routine-agent mechanics worth copying. Low relevance. **[R/I]**

---

## 2. Startups

### 2.1 Poke: poke.com (The Interaction Company, now part of Cognition)

**What it is.** A personal agent that "lives in your texts" and messages you first. **[C]**
- **Channels:** iMessage (Apple-approved Messages for Business, 2026-06-04), Telegram, WhatsApp, RCS and SMS. **[C/R]**
- **Runs:** cloud, with multi-model routing. **[C/R]**
- **Pricing:** Free; Pro $19/mo (background automations); Ultra $199/mo, which adds **Poke Human**, an operator who does real-world tasks and "cannot access your chat history, memories, or integrations." **[C]**
- **Connectors:** "Recipes" plus any custom MCP URL. `npx poke tunnel http://localhost:3000/mcp` exposes local MCP servers. **[C]**

**Acquisition.** Cognition acquired the team on 2026-07-23. "100M+ messages in three months." The product is unchanged so far, and the stated direction is that Devin should "feel like Poke." **[C]**

**Best idea.** **Recipe links.** A shareable install link bundles:
- the context it needs from the user;
- a **prefilled first message**;
- the required MCP integrations.

Creators earn $0.10–$1 per signup. **[C]** For open-bots this maps to one-click Bot templates. **[I]**

**Weakness.**
- Opaque, personalised pricing.
- One phone number per user.
- HN: "couldn't find PMF?" **[R]**

### 2.2 Lindy: lindy.ai

**What it is.** "The AI Teammate"; "an AI employee for your team and an executive assistant for everyone in it." **[C]**
- **Channels:** Slack (@mention in threads), **iMessage**, email (drafts in your voice), web. **[C]**
- **Other features:** a meeting recorder with a shared library; 40+ skills; "show Lindy once" saves a skill; computer use. **[C]**
- **Pricing:** Free ($50 credit for 7 days). **Team $29.99 per active user per month for 3,000 credits**, pooled. Anyone who @mentions Lindy becomes a billed seat after a trial. SOC 2. **[C]**

**Memory.** **"It all lives in plain files"**: `memory/.index.md` and `memory.md`, editable "like a doc." **[C]**

**Routines.** "A sentence is all it takes", e.g. daily briefs at 8 AM. **[C]**

**Trust.** **[C]**
- **"Anything with outside impact waits for approval… Read-only lookups from approved sources do not require approval."**
- "If the pool runs low, Lindy pauses and tells you."

**Best idea.** **Approvals by side-effect class** (reads auto-run; anything leaving the boundary becomes a card), plus memory files the user can edit. **[C/I]**

**Weakness.**
- Seat creep through @mentions.
- Inconsistent plan pages.
- HN: "neither Superhuman nor Lindy were working for me" for email triage. **[R]**

### 2.3 Manus: manus.im, plus the new Cue app (cue.im)

**Corporate history.** **[C/R]**
- Joined Meta on 2025-12-29.
- China blocked the deal on 2026-04-27.
- "Will return to operating as an independent company" (2026-08-11), with forced data deletion for some users.
- OPPO partnership on 2026-10-13.

**Manus 2.0** (2026-09-28). **[C]**
- **Cascade** harness (about 32% cheaper in their own test).
- An always-on purchasable **Cloud Computer**.
- **Automations:** schedules plus *event triggers* (new email, ad change, calendar, Slack, Notion), "in a single prompt."
- Studio: docs, slides, video.
- **Remote Control and Computer Use on your own computer** "in its own visible workspace", watchable from your phone.
- Credit pricing.

**Cue** (early access). **[C]**
- **Each agent has an identity**: its **own phone number** (makes and takes calls; takes forwarded calls and leaves summaries), **email address**, **wallet** ("pay within the budget you set"; confirm on phone), and **computer**.
- **Group chats** of agents with a shared goal.
- Standing orders like "check the three nearest DMV offices every day… if one opens, move my appointment."

**Best idea.** **First-class per-agent identity**, i.e. own email, number and wallet with a hard budget, which makes outbound actions attributable to the Bot. Plus the **"watch X → if condition → act → notify" standing-order template.** **[I]**

**Weakness.**
- Corporate whiplash and data deletion. **[C]**
- HN: "worse than alternatives… baffling $2B"; "ChatGPT Work and Claude Cowork (and OpenClaw) are established now." **[R]**

### 2.4 Instinct: instinct.com (Spear Street Technology)

**What it is.** "There are no new interfaces. You can text or call it. It can use a phone and computer in the same way that humans do." **[C]**
- **Channels:** iMessage and WhatsApp. **[R]**
- **Funding:** Kleiner and Conviction, then a reported **$250M Series B at $2.5B**. **[R]**
- **Pricing:** not found.

**Architecture** (third-party teardown, rohanadwankar.github.io). **[R]**
- An E2B Firecracker microVM with no model on the box.
- **Memory is a git repo of Markdown with `[[wiki-links]]`**: `entities/`, `comms/`, `timeline/`, `workstreams/`, `knowledge/preferences/…/autonomy.md`.
- **The timeline coarsens from raw to hourly, daily, weekly, then monthly.** Commits are made as "Instinct Agent."
- A single `tools` CLI with about 50 namespaces (not MCP), including **`browser_guidance`: per-site notes and past outcomes**.
- Pooled cloud browsers with saved profiles, and a vault that injects credentials without them passing through the VM.

**Best idea.** **Git-backed Markdown memory with time-coarsening**, which is auditable and revertible with `git log` and `git revert` and fits local-first naturally. Runner-up: **per-site guidance notes**. **[I]**

**Weakness: trust.** **[R]**
- Terms grant a perpetual, irrevocable licence to user materials and authority to enter binding transactions.
- It kept Gmail data in plain text after disconnect.
- It sent an email without checking first.
- A phishing test worked.
- A user saw a login attempt from Tehran.
- HN: "three markdowns in a trenchcoat."

### 2.5 Genspark: genspark.ai (MainFunc; $275M Series B at $1.25B, 2025-11)

**AI Workspace 6.0** (2026-07-20). **[C]**
- **SecondBrain** memory, plus a card-sized voice recorder.
- Super Agent.
- **GenMail**, with "a morning briefing before you even open your inbox."
- **GenTeam**: hire roles, @mention or DM them; each "works on its own cloud computer and comes back with the file."
- **Genspark Claw**: "your first AI employee" on WhatsApp, LINE, Slack, Teams, Telegram and Discord, from $9.99/mo on promotion.
- **AI Call for Me**: phones businesses and personal phones.
- **GenOffice**: open source.

**GenTeam CLI agents** (genspark.ai/cli-agents). **This is the closest commercial twin of open-bots.** **[C, verified]**
- "GenTeam doesn't wrap or re-implement your CLI. A small daemon on your computer drives the real one you already use: Claude Code, Codex CLI, Cursor CLI."
- You connect with one `npx` command.
- "Local runs cost nothing extra: your hardware and your CLI plan do the work, GenTeam relays the messages."
- "Computer asleep? Messages queue durably… and deliver in order the moment it reconnects."
- Usable from group chats ("you decide who can wake it"), with cloud fallback agents.

**Best idea.** A **durable per-Bot inbound queue plus a "who may wake me" ACL** when a Bot is added to a shared chat. **[C/I]**

**Weakness.**
- A sprawling app surface and credit metering.
- A closed relay with a Genspark account in the loop.
- AI calls to personal phones raise consent questions. **[I]**

### 2.6 Sauna: sauna.ai (Wordware's pivot; Felicis, Spark, YC)

**What it is.** "Your proactive AI teammate… with a computer of her own." **[C]**
- **Channels:** web, iOS, iMessage, Slack, email forwarding and Superhuman, all sharing "the same memory."
- **Connectors:** claims "3,000+" in one place and "4,600+" in another, plus MCP.
- **Pricing:** $50 free credit.
- **Proactivity:** briefings and follow-ups.

**Best idea.** **"Your Sauna can query a colleague's Sauna without interrupting them"**, i.e. Bot-to-Bot lookups answered only from shareable memory scopes. **[C/I]**

**Weakness.** Marketing-level detail only, inconsistent numbers, no documented approval model. **[C/I]**

### 2.7 Martin: trymartin.com (YC-affiliated)

**What it is.** "Your personal AI like Jarvis." **[C]**
- Calendar, inbox drafts and labels, SMS, calls, WhatsApp and Slack.
- You call, text or email it.
- **Wake-up calls ("an alarm that talks")** and reminders.
- Pricing not shown.

**Best idea.** **Voice as a proactive delivery channel**: the morning brief arrives as a call you can talk back to. **[I]**

**Weakness.** No documented approvals or privacy model; testimonial-only evidence. **[I]**

### 2.8 Dume: dume.ai (StackGrid, India)

**What it is.** **[C]**
- **Channels:** web, WhatsApp, a private phone line, Chrome extension, and a Cowork desktop app controllable over WhatsApp. Telegram and Slack are **two-way on PRO but inbound-only on GO.**
- **Pricing:** Free / $9 / $18 / $40.
- **Memory:** a visible quota of 1–10 MB.
- **Proactivity:** morning brief, routines, webhooks.
- **Connectors:** 50+, with MCP slots by tier.
- **Trust:** reply now or wait for approval.

**Best idea.** **A mode for each channel binding** (`inbound-only` / `notify-only` / `two-way`). It is a legible trust lever: a Bot can post to Slack but never take commands from it. **[I]**

**Weakness.** Small catalogue; memory capped by size rather than quality. **[I]**

### 2.9 Tasklet: tasklet.ai (USV portfolio)

**What it is.** "Run your business on agents." **[C]**
- Email and Zendesk triggers, schedules, and meeting briefs 30 minutes before events.
- **Task Computer**: a cloud Linux computer. **[R]**
- **Instant Apps**: a prompt becomes a live dashboard or tool. **[C/R]**
- **Connectors:** "thousands" plus MCP and private APIs. **[C]**
- **Models:** Claude, GPT, Gemini, Kimi. **[C]**
- **Pricing:** "pay for work, not seats." **[C]**

**Trust.** **[C]**
- Guardrails and approvals.
- An isolated cloud environment per agent.
- **Credit caps per agent.**
- **Share connections "without sharing the keys"**, with Can-manage and Can-use roles.

**Best idea.** **Per-agent spend caps**, plus connectors granted by reference, never by copying the secret. **[I]**

**Weakness.** Ops-oriented with little colleague persona; pricing opaque. **[I]**

### 2.10 Others (short)

| Product | What it is | Notable for open-bots |
|---|---|---|
| **NoClick** (noclick.com) | Hosted always-on agents on *your* CC/Codex/Hermes/OpenClaw subscription; 150+ integrations; schedules, events, webhooks; **pause on sensitive calls**. Released an **open-source runtime** (github.com/noclickapp/noclick, HN 2026-09-28) **[C/R]** | Direct BYO-subscription competitor. Hosting consumer plans is a ToS risk **[I]** |
| **Type.com** | "Multiplayer Codex/Claude in the cloud"; persistent sandbox VM per thread; started from Claude, Codex, Slack or email **[C/R]** | **Bills each message to its author's own subscription.** This is the only compliant multi-user model found **[R]** |
| **Lobsteady** | Hosted Claude Code on Telegram, Discord and Slack; $9.99 first month, then $19.99/mo plus your Claude plan **[C]** | A hosted consumer plan needs the Commercial ToS **[I]** |
| **Klaus** (klausai.com) | "OpenClaw on a VM, batteries included" (HN 160 points, 2026-03). **Shut down 2026-09-01** **[C]** | Hosted-wrapper fragility |
| **Eve** (eve.new) | Was "Managed OpenClaw for work"; pivoted to "run your software business on autopilot" **[C]** | Same |
| **Clawputer** | "Text to get started on iMessage or Telegram"; memory plus a real computer **[C]** | Messaging-first onboarding |
| **Twill** (YC S25) | Run CC, Codex or OpenCode locally, hand tasks to the cloud; priced per workspace **[C]** | Local-to-cloud handoff |
| **Zo Computer** | "A cloud computer that works 24/7" **[C]** | — |
| **Howie** | AI calendar secretary over email, SMS and iMessage **[C]** | A narrow vertical done well |
| **Coverage Cat** (Launch HN, 2026-09-22) | Umbrella insurance "via your personal agent", plus an Agent API **[C/R]** | Businesses building *for* personal agents |
| **Sierra "Personal Agent Protocol"** | An open standard (Meta, Sierra, Instinct, Shopify, Stripe, Walmart…) for how personal agents interact with businesses **[C]** | Watch as a future outbound protocol |
| **Agent37** (YC F26, Launch HN 157 points) | Agent sandboxes at about $0.37/month; started as an "OpenClaw wrapper company" **[R]** | Cheap remote compute if a user wants it |

**Not confirmed:**
- **Sola** as a teammate product. sola.ai is RPA, heysola.ai is a recruiting agent, and HN hits are about GPT "Sol."
- **heysolin.com** is a speech-training app.
- **Nerve** (usenerve.com) returns 404.
- **hellodeck.ai** failed to connect.

---

## 3. Open source: self-hosted Grok-Bot / OpenClaw alternatives

Stars, license and last push are from the GitHub API on 2026-10-14. **[C]**

### 3.1 Hermes Agent: NousResearch/hermes-agent

**Stats.** **[C]**
- 253.5k stars, MIT, v0.21.7 (2026-10-12).
- **33k open PRs and 15k open issues.**
- $90M raise announced 2026-10-07 (claims 24M clones and about 2.5% of global token usage).

**Profile.** **[C]**
- **Runtime:** a Python agent loop plus a messaging gateway (Telegram, Discord, Slack, WhatsApp, Signal, Email, Home Assistant) and a Desktop app.
- **Backends:** seven terminal backends (local, Docker, SSH, Modal, Daytona…).

**Memory.** **[C]**
- `MEMORY.md` capped at 2,200 chars and `USER.md` at 1,375, injected as a **frozen snapshot** so the prompt cache stays valid.
- When a write would overflow, the agent must batch-prune.
- Writes are scanned for injection and exfiltration.
- `session_search` uses FTS5.

**Skills.** Created autonomously. **[C]**

**Cron.** **[C]**
- A 60-second ticker; delivery to the originating chat.
- A **`no_agent` mode** that runs a script and delivers its stdout with zero LLM calls.
- A **preflight** before each run: if skills, credentials, MCP or the destination are broken, the job becomes `blocked_config`, alerts once, and spends no tokens.
- Missed runs get one catch-up.

**Bot Mode** (Desktop, on by default, since about 2026-08-17). **[C, verified]**
- A Bot is a profile with its own config, memory, skills, credentials and `SOUL.md`.
- It has **one canonical forever-chat**: "Typing `/new`… would fork the relationship… The composer reroutes it to `/compact` instead."
- **Routines are cron jobs named `[bot:<name>]`, and their runs land in that Bot's chat.**
- Group chats hold 2–6 Bots, and Bots talk with `message_agent`.
- The roster is in every Bot's system prompt.
- "Warm backends" keep 3 alive.

**Claude subscription plugin.** It spawns the unmodified `claude` over stream-json as a **pure model client**: Claude's own tools are disabled, Hermes executes the tools, and a loopback "admission relay" sets `ANTHROPIC_BASE_URL`. That is a gray zone (§5). **[C/I]**

**Best idea.** **Bot = profile + forever-chat (`/new` → `/compact`) + Bot-namespaced routines that deliver into it.** Runner-up: **routine preflight that blocks on bad config, alerts once and spends zero tokens.** **[C]**

**Weaknesses.** **[R]**
- **A context leak:** it disclosed private context in a Telegram group after promising not to (bednars.me).
- **The learning loop rarely fires in messaging**, because forever-sessions never end: 9 `session_search` calls in 1,990 messages (heyjonny.dev).
- Plagiarism claims.
- YOLO-mode misuse in an alleged Thai Finance Ministry breach.
- Backlog chaos.

### 3.2 OpenMausBot: milind-soni/OpenMausBot (4.8k★, Apache-2.0, created 2026-08-11)

**Profile.** **[C]**
- **Runtime:** an Electron/React app plus a localhost harness server that **owns every agent process** and runs **local `claude`, `codex` and `grok` CLIs** with existing logins.
- **Event model:** drivers normalise stream-json, JSON-RPC and ACP into one NDJSON event stream per thread, served over SSE.
- **Approvals:** a permission broker turns them into inline Allow/Deny cards.
- **Organisation:** "Channels" (Work, Personal, per project), each with a roster and responder rules, plus a Chief of Staff bot.
- **Routines:** run once, on weekdays, or every 5–1,440 minutes, plus webhooks. "**An explicit trigger, not a hidden heartbeat.**"
- **Teams:** a whole team imports from **one Markdown file, with routines paused and no credentials or memory.**
- **Connectors:** Composio.
- **Computer:** a Boat.dev cloud desktop.

**Memory.** **[C]**
- `MEMORY.md` + `memory/<topic>.md` + `archive.md` + daily `log/YYYY-MM-DD.md`.
- **Only the first 200 lines or 24 KB load each turn, shown with a gauge.**
- The oldest entries auto-archive.
- **Entries ending `· until DATE` expire.**
- **Credential-looking strings are redacted before reaching disk.**
- Writes are atomic with 0600 permissions; a **journal gives one-click undo**.

**Best idea.** The **memory budget and hygiene rules** above. **[C]**

**Weakness.** Depends on vendor clouds (Boat, Composio, a decision-model key). The iOS app has no push notifications without an APNs relay. No HN traction yet. **[C/I]**

### 3.3 Rakazo: elie222/rakazo (3.9k★, Apache-2.0, created 2026-08-13; by the Inbox Zero author)

**Profile.** **[C]**
- **Clients:** web, Electron, iOS and Android.
- **Bots:** persistent, with memory and routines.
- **"Team Computers" vs "Private computers"**: Docker, E2B, Daytona, or a trusted local machine.
- **Connectors:** Composio, Pipedream, MCP, OpenAPI.
- **Stack:** Postgres plus Graphile Worker.
- **Harness:** Pi.
- **Subscriptions:** **reuses Anthropic consumer OAuth directly through Pi** (`pi-anthropic-oauth.ts`).

**Best idea.** A shared-vs-private computer split. **[C]**

**Weakness.** **Direct token reuse is exactly what Anthropic forbids** (§5); heavy stack. **[I]**

### 3.4 gawkbot (was WUPHF): najmuzzaman-mohammad/gawkbot (1.5k★, Sustainable Use License, so *not* OSI)

**Profile.** **[C]**
- **Runtime:** a Go broker plus a Bun web UI and Mac and iPhone apps.
- **Discovery:** finds installed Claude Code, Codex or Opencode without launching them, and puts them under a Chief of Staff.
- **Each bot ships with:** a microapp UI, **versioned routines with run history and a transcript per run**, a citation-backed wiki, typed tables, and 1,200+ integrations.
- **Approvals:** **"reads are free; every send, commit, purchase or delete waits for a click."**
- **Audit:** a local tool-call log you can `cat`. **The README has a claim-status table so marketing copy can't drift from the code.**
- **Notifications:** a character pops out of the Mac notch when a bot needs you.

**Best idea.** **Reads free, writes held**, plus versioned routines with run transcripts. **[C]**

**Weakness.** Not OSI-licensed; Mac-centric. **[C/I]**

### 3.5 Codync: leepokai/Codync (354★, Apache-2.0)

**Profile.** **[C]**
- A Rust host speaking ACP to about 40 agent CLIs.
- Bots have a main chat plus reply threads. Group chats run up to 3 rounds. A `team` MCP server handles bot-to-bot requests.
- **A global `rev` counter lets the phone reconnect with `since: rev` and miss nothing.**
- Plan usage comes from `claude -p /usage` and `~/.codex/sessions`.
- **Push text is sealed to the phone's key.**

**Best idea.** **Rev-based lossless resync** and end-to-end-sealed push payloads. **[C]**

### 3.6 Locum: HarjjotSinghh/locum (7★, Apache-2.0)

**Profile.** **[C]**
- A FastMCP server that **Grok Bot calls as a connector**: `delegate_to_claude/codex`, `resume_*`, `check_job`.
- Async `job_id` with a completion webhook.
- Daily dollar and job caps.
- Autonomy is `bypass` by default.

**Best idea.** **"Four invariants" written as a compliance contract.** **[C]**
1. Never touch credential files or tokens.
2. Never call vendor APIs directly.
3. Only spawn the official CLIs, logged in by you.
4. Single operator.

**Weakness.** No adoption; bypass by default; the cost cap misses Codex. **[C]**

### 3.7 Talorys: rociiu/talorys (964★, MIT, created 2026-10-10; HN 329 points / 155 comments)

**Profile.** **[C]**
- Runs entirely in the user's Cloudflare account: Pages plus a private Worker plus one Durable Object with SQLite.
- Model: Workers AI `glm-4.7-flash`.
- Durable Object alarms for reminders, digests and routines.
- **PWA with end-to-end-encrypted Web Push.**
- **Daily caps on AI requests and runs; "everything except chat works without AI."**
- **Imported backups arrive with automations paused.**

**Memory.** Editable facts. **When a fact changes ("I sold my car"), it asks whether the old fact is now in the past.** **[C]**

**Best idea.** **Temporal memory supersession with user confirmation**, and a **PWA plus Web Push with no app store**. **[C]**

**Weakness.** **[R]**
- HN argued whether Cloudflare counts as self-hosted.
- Slow free model, about $0.11/day of free inference.
- No MCP or web access.

### 3.8 nanobot: HKUDS/nanobot (49k★, MIT; HN 257 points)

**Profile.** **[C]**
- A Python gateway with a WebUI, TUI, SDK and an OpenAI-compatible API.
- **Channels:** Telegram, Discord, Slack, WeChat, Feishu, Teams, Email, Mattermost, Linear, QQ.
- **Providers:** OAuth for Codex, xAI and Copilot; **Anthropic by API key only**.
- **Memory:** a Consolidator appends to `history.jsonl`. A **cron "Dream" pass rewrites `SOUL.md`/`USER.md`/`MEMORY.md`, which are git-versioned.**

**Best idea.** **Offline "Dream" consolidation with git history.** **[C]**

**Weakness.** **[C/R]**
- One memory per instance.
- **Missed schedules are dropped.**
- It has grown far past its "4k LOC" pitch.

### 3.9 Smaller but instructive

| Project | Stars / license | What it is | Idea worth stealing |
|---|---|---|---|
| **Moltworker** (cloudflare) | 9.9k / Apache. Stale since May **[C]** | OpenClaw in a CF Sandbox; R2 as the filesystem; about $34.50/mo | **A CDP proxy makes a remote browser look local** |
| **Errand** (runta-dev) | 134 / Apache **[C]** | Mac client over the paid Runta cloud; noVNC desktop | **The UI is a pure replay of an event log** (500 events in about 100 ms) |
| **OtoDock** | 191 / FSL (not OSI) **[C]** | Company OS: CC/Codex agents in departments; kernel sandbox; **egress blocks LAN and metadata endpoints**; per-command GitHub tokens; phone via Twilio/Asterisk | **End-of-turn "checks" that send the agent back for rework** |
| **Pizza Bot** | 487 / Apache **[C]** | Electron + web + CLI; LangGraph checkpointed runs; API keys only | **Global Unread (finished work) and Action (durable approvals) inboxes across all Bots** |
| **Valet** | 4 / MIT **[C]** | Self-hosted coding agents; a container per thread | A clean reference for **driving `claude` over bidirectional stream-json with `--permission-prompt-tool`** and Codex app-server; `.valet/setup`/`resume`/`services.yaml` lifecycle files |
| **CopilotKit OpenBot** | 6.5k / MIT **[C]** | Template; any AG-UI agent | **One gateway decides every action before it runs and records it after** |
| **Moltis** | 2.9k / MIT **[C]** | Single Rust binary; Docker/Podman/WASM sandboxes; 8 channels; passkeys and a vault | Single-binary install |
| **Rowboat** | 18k / Apache **[C]** | "AI coworker" that builds a knowledge graph of your work | — |
| **Moadim** | 56 / MIT **[C]** | Loop daemon: prompt + schedule + agent CLI; fresh workbench per tick in tmux; **iCal feed of schedules** | **Expose routines as an iCal feed** |
| **Valmis** | 108 / Apache **[C]** | Credential proxy: the container asks the host to make API calls by credential ID; internet can be off | Credentials never enter the sandbox (executor.sh does this for us) |
| **Personal Agent Proxy** | 97 / MIT **[C]** | Grant agents granular, audited access to your services | A permission layer *in front of* agents |
| **Eidon** | 37 / AGPL **[C]** | One Docker image, one SQLite file; Chief of Staff; **passwords typed into the browser for the agent, never sent to the model**; approve/pin memories | Secure-form pattern |
| **Television** | 222 **[C]** | Agents publish persistent interactive artifacts onto "channels"; works with CC/Codex/Hermes | An artifact shelf per Bot |
| **Barnaby** | 1 **[C]** | A Matrix agent that reads the room; a tiny classifier decides whether a message is for it | No @mention needed in group rooms |
| **OpenInstinct** | 451 / MIT **[C]** | Instinct clone: iMessage via Linq, Kernel browser, vault autofill | — |
| **Clawcall** | 5 / MIT **[C]** | Twilio voice/SMS → a full agent turn → TTS | Phone as a channel without a realtime model |
| **Others** **[C]** | | OpenVurp (**`PRIVACY_MODE` routes private turns to a local model**), guaca (drag an agent onto a repo to grant access), regnull/openbot (everything is an actor with an inbox), Personal Jarvis → Dodaios, OpenWork (24k), Eigent (15.5k), BrowserOS (13.9k), zclaw (ESP32), Lilo, NeoAgent, AgentArk | — |

**Gone (404):** Routi (only a Homebrew formula survives), Zuckerman (only a mirror), Aura. **[C]**

---

## 4. Projects that wrap Claude Code / Codex CLI as a personal assistant

This category is the most relevant to open-bots' runtime model.

### 4.1 Summary table

ToS-risk ratings are my assessment **[I]**. Facts are **[C]** from repos and sites.

| Project | ★ / license / or price | Channels | How it uses the subscription (ToS risk) | Session / memory / schedule | Approval relay |
|---|---|---|---|---|---|
| **Happy** (slopus) | 24.1k MIT | iOS, Android, web, desktop | Original CLI wraps claude/codex. Newer agent uses the Agent SDK for inference with its built-in tools swapped out; Codex reimplemented (**med, gray**) | E2E-encrypted relay; multiplayer | Mobile |
| **cc-connect** | 15.9k, no license | Feishu, DingTalk, Telegram, Slack, Discord, WeCom, QQ | Spawns the installed CLIs (10+ agents, ACP); Codex via app-server (low–med; sponsored by API-relay resellers) | `/new`, `/list` per chat; cron prompts | `/mode` |
| **Claude-to-IM-skill** | 2.9k MIT | Telegram, Discord, Feishu, QQ, WeChat | Agent SDK / Codex SDK (low) | Daemon per bot | **Allow/Deny buttons or `1/2/3` replies** |
| **claude-code-telegram** (overwirehq) | 2.8k | Telegram | SDK with CLI fallback (low) | Auto-resume per user and directory; **cron, webhooks, CI notifications** | Inline keyboards; approved-directory sandbox |
| **boop-agent** | 1.4k MIT | iMessage (Sendblue) | Agent SDK with local login, or Codex app-server (low) | **Dispatcher + sub-agents; tiered memory with decay; nightly proposer → adversary → judge consolidation** | **Draft-and-send** |
| **takopi** | 1.1k MIT | Telegram | Spawns codex/claude/opencode/pi (low) | **A "resume line" in every reply to continue in a terminal**; per-session queue | — |
| **ccteam** | 650 MIT | Telegram, Lark, Slack, LAN web | Existing CLIs (low–med) | Brain session + delegates across machines (outbound satellites) | `[approve][deny]` |
| **ductor** | 460 MIT | Telegram, Matrix, Slack | Drives the CLIs (low–med) | Markdown memory, pre-compaction flush; **cron with timezone, silent-on-success, results back to the originating chat**; heartbeat | Buttons |
| **instar** | 83 MIT | Telegram topics, Slack, WhatsApp, iMessage | One CC process per job (med: 24/7) | **Forum topic = session**; FTS5 per topic; **quota-aware cron** | Safety gates |
| **ClawCode** | 64 MIT | WhatsApp, Telegram, Discord, iMessage, Slack via **Claude Channels plugins** | **Lives *inside* Claude Code as hooks and plugins, so no separate harness** (low) | SOUL/USER.md at SessionStart; PreCompact flush; heartbeat and "dreaming" crons | **Execution gate when the trigger came from a non-owner** |
| **Kai** | 38 Apache | **Web "Workshop"** + Telegram | claude/codex over stream-json; ACP; Pi RPC (low) | **Event-sourced SQLite**; lazy subprocess per channel-agent, evicted when idle; identity files + vector facts; **memory explorer UI**; self-removing condition monitors | — |
| **5dive** | 70 MIT | Telegram, Discord | **Each agent is a Linux user running the official CLI as a systemd service; "no OAuth proxy"** (low) | Memory with provenance; cron heartbeat; org chart + shared backlog | Human gates |
| **cliclaw** | 8 MIT | Telegram | Spawns CC/Codex/Pi/Gemini (low) | Session per chat per agent | **`bypassPermissions` + a PreToolUse hook gate → ✅/❌ on the phone; no answer = deny** |
| **Fleet** | 4 MIT | Telegram supergroup | CC TUI via pty + a channel MCP; Codex app-server (med) | **Topic per agent with 🟢/🟡/🔴 status in the topic title; park/wake with `--resume`** | Buttons |
| **OpenClawdex** | 27 MIT | Electron | Agent SDK + Codex app-server (low) | Threads | **Inline cards for tools, plans and AskUserQuestion** |
| **claude-nonstop** | 27 MIT | Slack | tmux + **multi-account auto-switching using an undocumented usage endpoint** (**high**) | — | Slack |
| **seedbot** | 192 GPL | Slack | `codex exec --full-auto` (low on OpenAI) | Self-built cron reminders | None |
| **Syn** | 2 | Mac | n/a | — | **Touch ID–signed single-use approval; 90 s timeout; secrets hidden until "Reveal"** |
| **Hosted:** Lobsteady, NoClick, Type.com, agenticcloudcomputer.com, agents-cli.sh | $ | Messaging, Slack | Hosted VMs running CLIs on consumer plans; agents-cli "spreads runs across your accounts" (**med–high**) | agenticcloudcomputer: **all protected changes come back as proposals**; agents-cli: **a watchdog nudges stalled agents** | — |

**Not found:** Lark (repo 404), Hasharot (repo 404), messaging.prbe.ai (no DNS), and Kota (empty page). Conductor's subscription mechanism was not verified. **[C]**

### 4.2 What the wrappers teach

**Session mapping.** The norm is one chat, topic or thread per CLI session, with stored resume ids. Lazy spawn plus evict-when-idle (Kai, Fleet) keeps resource use down. **[C]**

**Approval relay** comes in three flavours: **[C]**
1. A hook gate on top of bypass mode (cliclaw).
2. Native permission events rendered as buttons or cards (Claude-to-IM, OpenClawdex, Claude Channels).
3. Full-auto (seedbot).

**Deny-on-timeout is rare and worth copying.**

**Memory.** Markdown injected through CLAUDE.md or hooks (ClawCode, ductor), or SQLite FTS/vectors plus an extractor (Kai, instar, boop). **Only boop consolidates, and only Kai has an explorer UI.** Nobody combines both. **[C/I]**

**Billing lanes.** Almost nobody separates interactive turns from background turns. **[I]**

---

## 5. Subscription and policy landscape (load-bearing for OpenBots)

### 5.1 Anthropic timeline

| Date | Event | Tag |
|---|---|---|
| 2026-01-09 | OpenCode is blocked from using Claude Code subscription OAuth (HN, 625 points) | [R] |
| 2026-04-03/04 | Email: "no longer be able to use your Claude subscription limits for third-party harnesses including OpenClaw… applies to all third-party harnesses." Came with a one-time credit. Boris Cherny, asked whether "personal local tools that use or wrap… Claude Code headless and Agent SDK" are still OK: **"Yep."** | [C] |
| 2026-05-13 | Announced: from June 15, Agent SDK and `claude -p` use would draw from a new monthly "Agent SDK credit" ($20 / $100 / $200) | [C] |
| 2026-06-15 | **Paused.** "Agent SDK, claude -p, and third-party app usage continues to work… exactly as it did before" | [C] |
| **2026-10-07 (current)** | Max and Team get monthly **API credits** ($100 Max 5x, $200 Max 20x; Team pooled). Text: **"You can still use the Claude Agent SDK, `claude -p`, and third-party apps with your subscription limits."** (support.claude.com/en/articles/15036540; verified) | [C] |

### 5.2 Governing text (code.claude.com/docs/en/legal-and-compliance; verified) [C]

- **Not allowed:** "Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to **route requests through Free, Pro, or Max plan credentials on behalf of their users**." Developers "may not collect, store, or intermediate Claude.ai credentials or session tokens."
- **Allowed:** the policy does not "prevent an end user from **signing in to the unmodified Claude Code binary with their own Claude subscription**, including where a platform hosts Claude Code."
- **Hosted platforms** need the Commercial ToS, an unmodified binary, and per-user authentication with no resale.
- **Usage assumption:** Pro and Max limits "assume ordinary, individual usage of Claude Code and the Agent SDK."
- **Enforcement:** may happen "without prior notice."

### 5.3 Where the projects in this report stand [I unless noted]

| Pattern | Projects | Status |
|---|---|---|
| Spawn the unmodified CLI or Agent SDK; the binary owns auth | **T3 Code** (Agent SDK, which spawns `claude`; `codex app-server`) **[C]**, OpenMausBot, Kai, 5dive, cliclaw, Valet, Locum, Genspark GenTeam | **Allowed** |
| CLI as a pure model client behind a loopback base-URL relay | Hermes plugin | **Gray.** Arguably "intermediates" tokens and is functionally a third-party harness. Don't copy it |
| Direct OAuth token reuse | Rakazo (via Pi), OpenCode, Pi | **Forbidden** |
| Account rotation | claude-nonstop, agents-cli | **High risk** |
| Hosted VPS on consumer plans | Lobsteady, NoClick, agenticcloudcomputer | Needs the Commercial ToS **[C]**; risky |
| Multi-user Bot on one owner's login | Group-chat Bots, team web UIs | **Violates "on behalf of their users"** unless each author brings their own login (Type.com's model) |

### 5.4 OpenAI / Codex [C]

- **Sign in with ChatGPT** (about 2026-09-29): an OAuth scope ("ChatGPT plan usage") explicitly for **open-source and locally hosted apps**. Paid or hosted apps need approval.
  - Its "Self-hosted VMs" page says to do the OAuth locally and copy the credential file over.
  - Recipe: `codex app-server` with `model_provider="openai_chatgpt_plan"`.
- **Codex app-server auth:** "you can continue using it."
- **Codex docs** document copying `~/.codex/auth.json` to headless machines.
- **No OpenAI equivalent of Anthropic's third-party-harness rule was found.**

### 5.5 Bottom line [I]

open-bots' path is **allowed today for a single-owner, self-hosted install**: unmodified T3 Code, which spawns the unmodified CLIs, and the user runs `claude auth login` / `codex login` themselves.

Risks, highest first:
1. **Policy whiplash.** The rules changed four times in 2026.
2. **Multi-user Bots** on one login.
3. **24/7 heartbeats** that look like the OpenClaw pattern that triggered the crackdown.
4. **`-p`/SDK metering** drawing about 1.7× the interactive rate (Hermes measurement **[C]**).
5. The OpenAI Pro 200 allowance halving on 2026-10-30.

Mitigations:
- **Never touch, copy or proxy credentials.** Don't override `ANTHROPIC_BASE_URL`, and don't store `setup-token` values.
- **One owner per install.** Record the author of each message.
- **Billing lanes:** subscription for interactive chat. For unattended routines, optionally an API key, which Max owners can fund from the new free monthly API credits.
- **Rate-limit routines**: minimum intervals and quiet hours.
- **Default to approval-gated tools**, not bypass.
- **Make Bots provider-agnostic** so a policy flip just reroutes the Bot to Codex.
- **Show official usage signals only**: T3's limit telemetry, Codex app-server rate-limit RPCs, and Claude retry error types.

---

## 6. Comparison table

Abbreviations:
- **Proactivity:** H = heartbeat, R = routines/schedules, T = event triggers, B = morning brief.
- **Open?** Y = OSI open source, SA = source-available, N = closed.

| Product | Surface / channels | Runs where | Memory | Proactivity | Connectors | Trust / approvals | Price | Open? |
|---|---|---|---|---|---|---|---|---|
| **Claude Code Routines** | claude.ai, Desktop, CLI | Anthropic cloud | Repo + CLAUDE.md | R (≥1 h), T (API, GitHub) | claude.ai connectors, all on by default | None during runs; untrusted payload wrapper | Pro / Max / Team | N |
| **Claude Code Channels** | Telegram, Discord, iMessage → CLI | User's machine (session must be open) | CLAUDE.md | — (event push) | MCP | Pairing + allowlist; **short-code permission relay** | Pro / Max (Team via admin) | Plugins open |
| **Claude Dispatch / Remote Control** | Mobile → Desktop | User's desktop (awake) | Claude memory | Scheduled tasks | Connectors | Asks for new apps; push on needs-approval | Pro / Max (closed to new users) | N |
| **Claude ("Cowork")** | Desktop, web, mobile, Chrome | Anthropic cloud (local mode removed 10-06) | Topic memory, editable | R | Connectors, browser | Plan-then-approve; deletes need approval | Pro → Enterprise | N |
| **Claude Tag** | Slack | Ephemeral cloud sandboxes | **Per-channel and workspace notes** | R, channel watch, ambient follow-ups | Admin service accounts | Approve-and-post from DMs; attribution lines | Team / Enterprise usage | N |
| **Microsoft Scout** | Teams + desktop app | User's PC + Copilot | Proactive, **with provenance** | **H (work hours)**, R, condition | M365, MCP | **3 shell tiers; stricter unattended profile**; Entra identity; DLP | Copilot Business+ (Frontier) | N (on OpenClaw) |
| **Copilot Tasks / Cowork** | Copilot apps | MS cloud sandbox | M365 Work IQ | R, report-when-done | M365 | Checkpoints; ask before pay or send | M365 / consumer waitlist | N |
| **Gemini Spark** | Gemini app, **own Gmail address**, Mac beta | Google Cloud VMs | Personal Intelligence | R, topic tracking, email triggers | Workspace + MCP | Ask-first on money and email | AI Ultra (US) | N |
| **Gemini Agent (enterprise)** | Everywhere, incl. Slack and M365 | Google cloud | **Session / semantic / procedural / episodic** | Long-running objectives | Any MCP | Agent identity + email; **spend cap pause/resume** | TBA | N |
| **Perplexity Computer / Personal / Portable** | App, Mac, local Linux | Cloud / local hybrid / local | Persistent | Long-running tasks | Integrations | **Approval + log + kill switch; egress preview; fail-closed sandbox** | Pro / Max | N |
| **ChatGPT Work** | ChatGPT apps | Cloud sandbox + local | ChatGPT memory | R (**may stay silent**) | 223 tools, MCP | — | $20+ | N |
| **Poke** | **iMessage**, SMS, RCS, WhatsApp, Telegram | Cloud | Undocumented | Proactive alerts, automations | Recipes + MCP (+ local tunnel) | Limited staff access; human operator tier | Free / $19 / $199 | N |
| **Lindy** | Slack, iMessage, email, web | Cloud (+ computer use) | **Plain files** | R, B, meeting prep | 1,500+ + MCP | **Outside-impact = approval; reads auto**; pause when pool is empty | $29.99/user/mo | N |
| **Manus / Cue** | Web, desktop, phone, Telegram | Cloud computer; **remote control of your PC** | Per project | R + T (email, Slack, calendar…) | Many | **Per-agent identity, wallet budget**, approvals | Credits | N |
| **Instinct** | iMessage, WhatsApp, calls | E2B microVM | **Git Markdown vault, time-coarsened** | Inbox monitoring | Google, Slack, cards, 1Password | Weak (ToS, plaintext retention) | ? | N |
| **Genspark GenTeam / Claw** | Phone app, group chat, WhatsApp, LINE, Slack, Teams, Telegram, Discord | **Your machine (daemon → your CLI)** or cloud | SecondBrain | B (GenMail), follow-ups | Many | Wake ACL in group chats | Credits; Claw $9.99 promo | N (GenOffice OSS) |
| **Sauna** | Web, iOS, iMessage, Slack, email | Cloud computer | Shared team memory | B, follow-ups | 3,000+ + MCP | Undocumented | Credits | N |
| **Martin** | Call, text, email, iOS | Cloud | Preferences | **Wake-up calls**, reminders | Calendar, email, Slack | Undocumented | ? | N |
| **Dume** | Web, WhatsApp, phone, Telegram, Slack | Cloud + desktop | 1–10 MB quota | B, R, webhooks | 50+ + MCP slots | **Per-channel mode**; wait-for-approval | $0–40 | N |
| **Tasklet** | Web, Mac Dock apps | Cloud computer per agent | Shared skills and files | R, T, meeting briefs | Thousands + MCP | **Per-agent credit caps**; keyless sharing | Usage-based | N |
| **Hermes Agent (Bot Mode)** | Desktop, TUI, Telegram, Discord, Slack, WhatsApp, Signal, Email | Local / Docker / SSH / Modal… | **Capped MEMORY.md/USER.md, FTS5** | R (cron, **preflight**), skills | MCP | Command approval, pairing; YOLO option | Free (+ Nous Portal $20) | Y (MIT) |
| **OpenMausBot** | Electron, iOS | Local CLIs + Boat cloud desktop | **MEMORY.md + topics, budget gauge, expiry, redaction, undo** | R (5 min+), webhooks; no heartbeat | Composio | Allow/Deny cards | Free | Y (Apache) |
| **Rakazo** | Web, Electron, iOS, Android | Docker / E2B / Daytona / local | Per Bot | R | Composio, Pipedream, MCP | Team vs private computers | Free | Y (Apache) |
| **gawkbot** | Web, Mac, iPhone | Local CLIs | Cited wiki + tables | **Versioned routines with run transcripts** | 1,200+ | **Reads free, writes held**; local audit log | Free | SA |
| **Codync** | Phone, desktop | Local (ACP, about 40 CLIs) | Per Bot | R | MCP | — | Free | Y |
| **Talorys** | **PWA + E2EE Web Push** | User's Cloudflare | **Facts with temporal supersession** | R, digests | None | Daily AI caps; paused imports | Free tier | Y (MIT) |
| **nanobot** | WebUI + 10 channels | Local | **Dream consolidation, git-versioned** | R (missed runs dropped) | MCP | Basic | Free | Y (MIT) |
| **Pizza Bot** | Electron, web, CLI | Local | Per thread | R, webhooks | MCP, skills | **Action inbox**; read-only folders | Free (API keys) | Y |
| **OtoDock** | Web | Self-hosted, kernel sandbox | Per agent | R, webhooks | Tools, phone | **End-of-turn checks**; egress blocking; budgets | Free | SA (FSL) |
| **Kai / ductor / boop / ClawCode** | Web/Telegram; Telegram/Matrix/Slack; iMessage; Channels | Local CLIs | Event log + explorer; MD; **decay + consolidation**; hooks | Monitors; **silent-on-success cron**; automations; heartbeat | MCP | —; buttons; **draft-and-send**; non-owner gate | Free | Y |
| **open-bots (target)** | **Web/PWA first**, then Telegram / iMessage / Slack | **User's machine/VM, unmodified T3 Code + official CLIs** | Per-Bot files + FTS, scoped | R, webhooks, briefs, heartbeat | **executor.sh (no broker)** | Interactive vs unattended profiles; cards; audit | User's CC/Codex plan | Y |

---

## 7. Cross-cutting patterns the best products share

1. **Messaging-native, with iMessage as the prize.**
   - Poke, Lindy, Sauna, Instinct, Clawputer and Howie all live in iMessage or SMS. Poke had to become an Apple Messages for Business account to get there.
   - Self-hosted projects default to Telegram, with some HN pushback on its trustworthiness.
   - Claude Channels made Telegram, Discord and iMessage first-party for Claude Code.
   - **[C/R/I]**
2. **One persistent relationship per Bot.** Hermes forever-chat, Dispatch's single thread, Claude Tag's one Claude per channel, Codync's main chat plus reply threads. The "new chat" button is being removed. **[C]**
3. **Proactivity is routines, not magic.**
   - Everyone converged on: schedule, webhook with a per-trigger token, event trigger, optional heartbeat inside work hours.
   - The best ones are **silent unless relevant** (ChatGPT Work, Claude Tag, ductor), and **report outcomes, not steps** (Dispatch, Copilot Tasks).
   - OpenMausBot explicitly refuses a hidden heartbeat.
   - **[C]**
4. **Morning brief as the hook.** Gemini Daily Brief, GenMail, Lindy, Dume and Martin (as a phone call). Feedback tuning (thumbs) is the differentiator. **[C]**
5. **Drafts-first and "reads free, writes held."** Lindy, gawkbot, boop draft-and-send, Claude Tag "Approve and post", Scout's tiers and Spark's ask-on-money/email. Approvals are moving from per-tool to **per-side-effect class**. **[C]**
6. **A separate unattended trust profile.**
   - Scout's heartbeat policy skips anything that needs approval.
   - Grok Bot expires unattended approvals after about 10 minutes.
   - cliclaw denies on timeout.
   - Routines treat payloads as untrusted.
   - **[C]**
7. **Plain-file memory with hygiene beats vector magic.**
   - Lindy `memory.md`, Instinct's git vault, OpenMausBot's budget, expiry and redaction, Hermes's capped files and FTS5, nanobot's git-versioned Dream, Claude's topic memory, Scout's provenance.
   - HN titles: "Agents don't need memory, they need documentation" (391 points), "Agent memory as a file format" (191 points).
   - **[C/R]**
8. **Bring-your-own-subscription is mainstream.** Genspark GenTeam, NoClick, Type, Twill, OpenMausBot, gawkbot, Codync, Locum and Hermes. The safe pattern is "spawn the unmodified CLI." **[C]**
9. **"Its own computer" is table stakes, mostly in the cloud.**
   - Manus, Tasklet, Sauna, Instinct, Genspark, Spark.
   - Cloud agents get **blocked by sites** (Airbnb blocking Spark) and pay a trust penalty.
   - The local-first counter-trend: Perplexity Personal/Portable, Manus remote control, Genspark local CLI agents.
   - **[C/R]**
10. **Per-agent identity is emerging.** Cue (email, phone, wallet), Gemini Agent `@agents.company.com`, Spark's Gmail address, Scout's Entra ID, Grok Bot's email. **[C]**
11. **Templates and marketplaces.** Poke Recipes (with revenue share), OpenMausBot Markdown teams, Hermes skills (agentskills.io), Grok Bot's templates. **Imports always arrive with routines paused and no credentials.** **[C]**
12. **Voice and phone.** Cue numbers, Genspark "Call for Me", Martin wake-up calls, Instinct calls, Dume's private line, Clawcall, Muse/Dots voice. Mostly hosted Twilio-style, and **not yet a self-hosted strength**. **[C]**
13. **Spend control by agent.** Tasklet per-agent caps, Gemini pause/resume caps, Lindy "pauses and tells you", Locum dollar caps, Talorys daily AI caps. **[C]**

---

## 8. White space: what nobody does well yet (OpenBots could own these)

1. **A local, multi-Bot roster on the user's own subscription, fully open, with no vendor in the loop.**
   - Anthropic moved Cowork to the cloud, froze Dispatch, and kept unattended Routines cloud-only with a 1-hour minimum.
   - Gated alternatives: Claude Tag (Team/Enterprise), Scout (Copilot Business plus Frontier), Spark (Ultra).
   - Genspark has the local-CLI idea but a closed relay and account.
   - The OSS clones depend on Composio, Boat or Pipedream, are not OSI (gawkbot), or are Electron/Xcode builds.
   - **Nobody combines OSI license + no third-party relay + web/PWA + executor-style local connectors.** **[I]**
2. **Audience-scoped memory and deterministic delivery.**
   - Grok Bot's CFO Bot posted bank data to company Slack because of similar channel names.
   - Hermes leaked private context into a group chat after promising not to.
   - **Nobody enforces in the platform** which memory scopes can be read in which audience, or validates a routine's destination against an explicit allowlist before sending.
   - Claude Tag's place-owned memory is the closest, but it is Slack-only and enterprise-only. **[R/I]**
3. **Subscription-window-aware scheduling and budgets.**
   - Caps exist only in dollars (Locum, OtoDock) or request counts (Talorys).
   - **No one budgets routines against the 5-hour and weekly subscription windows**, routes background work to an API-credit lane, or explains the -p versus interactive metering difference.
   - T3 Code already has limit telemetry and auto-resume, so open-bots can surface "this routine costs ~X% of your weekly window." **[I]**
4. **Policy-safe by construction, as a published contract.** Locum's four invariants and Type's per-author billing are the only explicit attempts. A documented "compliance mode" (single owner, unmodified binaries, no token handling, per-author login for shared Bots) is a trust feature in itself after 2026's policy whiplash. **[I]**
5. **Episode boundaries inside forever-chats.**
   - Learning and memory loops assume sessions end, but persistent Bot chats never do (heyjonny's 9 searches in 1,990 messages; Hermes's own docs concede it).
   - **Automatic episode segmentation and curation inside a forever-chat** is unsolved. T3's compaction and handoff machinery is a natural hook. **[I]**
6. **Unattended approval semantics that work the same on every surface.**
   - Unattended writes become **queued proposals** in a global Action inbox, with deny-by-default expiry.
   - Approvals behave the same in web, push, Telegram and iMessage, with argument redaction and "Reveal."
   - Fragments exist (cliclaw, Pizza Bot, Syn, agenticcloudcomputer proposals); nobody unifies them. **[I]**
7. **Verified completion.** "Green ≠ done" is in Anthropic's own docs, and only OtoDock has end-of-turn checks. A cheap reviewer pass that marks a routine **succeeded / did nothing / failed**, and posts only on the first or last, is open territory. **[C/I]**
8. **The residential-IP, real-browser advantage, made explicit.**
   - Cloud agents get blocked (Airbnb vs Spark; Grok Bot's datacenter IPs).
   - open-bots runs from the user's own network and can use T3's preview browser with imported cookie profiles.
   - Paired with Instinct-style **per-site guidance notes**, this becomes a reliability moat. **[I]**
9. **Self-hosted connectors without a broker.** The clones lean on Composio or Pipedream. executor.sh (MIT, loopback sidecar, credentials never enter the agent) fills that gap, but the self-hosted Google OAuth-client setup still needs a polished wizard. **[C/I]**
10. **Switcher on-ramp.** Hermes, nanobot and OpenMausBot share `SOUL.md`/`USER.md`/`MEMORY.md`. **An importer for OpenClaw, Hermes and Claude memory exports** (routines paused) would capture people leaving hosted products. **[I]**

---

## 9. Threats to watch

- **Anthropic** could ship "Bots" on top of Channels, Routines and Remote Control. Our moat is local, multi-provider, open and multi-Bot. **[I]**
- **Genspark GenTeam** and **NoClick** (which now has an OSS runtime) compete directly for the BYO-CLI user. **[C/I]**
- **Hermes Bot Mode** has massive distribution (253k stars). It could add a web UI and local-CLI drivers. **[I]**
- **Policy:** another Anthropic metering change, such as reviving the May "Agent SDK credit." **[C history]**

---

## 10. Per-product "best idea" index

| Product | Best idea to steal |
|---|---|
| Claude Routines | Prompt + scope + N triggers; payloads as untrusted data; "run finished" ≠ "task succeeded" |
| Claude Channels | Pairing code → sender-ID allowlist; 5-letter approval codes; first answer wins; trust dialogs never relay |
| Dispatch | One front-desk thread; report outcomes; push only on done or needs-approval |
| Claude Tag | Memory owned by the place; in-place checklist progress; "skip days with nothing" |
| Scout | Heartbeat inside work hours with a stricter unattended profile; memory provenance |
| Gemini Spark / Agent | Per-Bot email address; spend caps that pause with one-click resume; procedural self-written skills |
| Gemini Daily Brief | Brief tuned by thumbs feedback |
| Perplexity | Approval + action log + kill switch; fail-closed sandbox; egress preview |
| ChatGPT Work | Scheduled runs that may stay silent |
| Poke | Recipe link: required context, prefilled first message, required connectors |
| Lindy | Approvals by side-effect class; plain-file memory |
| Manus / Cue | Per-Bot identity (email, number, wallet with budget); standing-order "watch → if → act → notify" |
| Instinct | Git Markdown memory with time-coarsened timeline; per-site browser guidance |
| Genspark | Durable inbound queue while the host sleeps; wake ACL in shared chats |
| Sauna | Bot-to-Bot lookups from shareable memory |
| Martin | Morning brief as a phone call |
| Dume | Per-channel mode: inbound-only / notify-only / two-way |
| Tasklet | Per-agent credit caps; connectors granted by reference |
| Hermes | Forever-chat (`/new` → `/compact`); Bot-namespaced routines; preflight `blocked_config`; `no_agent` script jobs |
| OpenMausBot | Memory budget gauge, `until DATE` expiry, redaction, undo journal; Markdown team import with routines paused |
| gawkbot | Reads free, writes held; versioned routines with run transcripts; claim-status table |
| Codync | `since: rev` lossless resync; push sealed to device key |
| Locum | Four compliance invariants |
| Talorys | Temporal memory supersession; PWA + E2EE Web Push; paused imports |
| nanobot | Dream consolidation into git-versioned memory |
| Pizza Bot | Global Unread and Action inboxes |
| OtoDock | End-of-turn checks; egress blocking; per-command tokens |
| Kai | Event log as source of truth; memory explorer |
| boop-agent | Dispatcher with only memory/spawn/draft tools; nightly adversarial memory consolidation |
| ductor | Silent-on-success cron routed back to the originating chat |
| Fleet | Status emoji in the thread title; park/wake |
| cliclaw | Hook gate with phone ✅/❌; no answer = deny |
| Type.com | Bill each message to its author's own subscription |
| Moadim | Routines exposed as an iCal feed |

---

## 11. Top 12 ideas to steal, ranked

**Feasibility** is judged against our stack: unmodified T3 Code, Claude Code / Codex CLIs, executor.sh, web-first.
- **H** = mostly exists in T3 or is a thin layer.
- **M** = a new service in T3's patterns.
- **L** = big build or an external dependency.

Stack references are to [05-t3code-bot-primitives.md](./05-t3code-bot-primitives.md) and [03-executor-connectors.md](./03-executor-connectors.md).

| # | Idea (sources) | Why it matters | Feasibility on our stack | Ship |
|---|---|---|---|---|
| 1 | **Compliance-by-construction contract.** Unmodified binaries only; never read, copy or proxy credentials; single owner; per-author login for anyone else who messages a Bot; optional API-key lane for unattended routines (fundable from Max's monthly API credits). Publish it like Locum's invariants. (Locum, Type.com, Anthropic legal text) | It is existential: 2026 had four policy changes and visible enforcement. It is also a trust feature for HN | **H**. T3 already spawns the unmodified `claude` via the Agent SDK and `codex app-server` **[C]**. Needs a provider-lane setting and an author field per message | **v1** |
| 2 | **Bot = one forever-chat, with Bot-owned routines delivered into it.** `/new` becomes compaction; routines are namespaced to the Bot and post into its chat. (Hermes Bot Mode, Dispatch, Claude Tag) | The core mental model of "a teammate you message" | **H**. A T3 thread per Bot; `ScheduledTask.threadId` binding exists; T3 has compaction and handoff. Watch the auto-settle and archive caveats (05 §13) | **v1** |
| 3 | **Two permission profiles.** *Interactive*: reads free, writes held, shown as cards (Allow once / Always / Deny), approved by side-effect class. *Unattended* (routines, heartbeats, triggers): never blocks; writes become queued **proposals** with deny-by-default expiry; generic-content-only outbound. (Lindy, gawkbot, Scout, Grok Bot, cliclaw) | It fixes the biggest failure mode of always-on agents and makes routines safe to leave running | **M**. T3 runtime-request cards plus executor's per-tool approval mapped to T3 pending requests (03). Needs a `request_approval` MCP tool and policy (05 §11), plus a session-survival check for overnight approvals | **v1** (interactive + proposals), v1.1 (natural-language rules) |
| 4 | **Inspectable file memory with hygiene.** `MEMORY.md` + topic files + daily log per Bot; injection budget with a visible gauge; `until DATE` expiry; credential redaction before disk; provenance tags (user-said / inferred / external = data-not-instructions); git history with undo. Later: nightly "Dream" consolidation and supersession prompts. (OpenMausBot, Hermes, Lindy, Scout, Instinct, nanobot, Talorys, boop) | Users and HN trust editable files; it differentiates from Grok Bot's chat-only memory | **H** for the files: per-Bot workspace dir plus CLAUDE.md/AGENTS.md include, and a web editor. **M** for consolidation, which is a scheduled task with the T3 TextGeneration op | **v1** (files, budget, redaction, git), **v1.1** (Dream, supersession, episode segmentation) |
| 5 | **Global Unread / Action inbox and outcome-only notifications.** One queue of finished work and one of pending approvals and proposals across all Bots; push only on "done" or "needs you", with a one-line summary. (Pizza Bot, Dispatch, Copilot Tasks) | The daily surface of a multi-Bot product. Avoids notification spam | **H/M**. T3 has unread, settle and inbox semantics plus approval push. Needs summary text and **Web Push** (T3 gap; Talorys shows a PWA can do it) | **v1** |
| 6 | **Silent-unless-relevant routines and a morning brief.** A routine may end with a NO_UPDATE sentinel (suppress delivery); "skip days with nothing"; a brief template with 👍/👎 feedback written into memory; a **preflight** that blocks on broken config and spends zero tokens; `no_agent` script jobs. (ChatGPT Work, Claude Tag, ductor, Gemini Daily Brief, Hermes) | Proactivity without noise or token burn. The brief is the habit hook | **H**. T3 `fixed_time` tasks + `html_render` cards. Needs a per-task timezone, sentinel handling and preflight (05 §11, S–M) | **v1** |
| 7 | **Subscription-window-aware budgets.** Per-Bot and per-routine share of the 5-hour and weekly windows; **pause, don't kill**, with one-click resume; quiet hours; warn about -p metering (about 1.7×). (Gemini Agent, Tasklet, Lindy, Locum, T3 telemetry) | Prevents a chatty Bot from eating the user's coding allowance, which is the top practical complaint | **H/M**. T3 has subscription-limit telemetry and limit auto-resume. Needs per-task attribution and a `usage_limits` MCP tool (05 §11, S) | **v1** (display + pause), v1.1 (forecasts) |
| 8 | **Durable per-Bot inbound queue, wake ACL and lossless resync.** Messages persist and deliver in order when the host wakes; each Bot lists who may wake or command it; clients reconnect with `since: rev`. (Genspark GenTeam, Codync, Claude Channels queueing) | Makes the self-hosted box feel as reliable as a cloud product and allows safe sharing later | **H**. T3's orchestrator is event-sourced with queue and steer and restart recovery. The ACL is new but small | **v1** (queue/resync), v1.1 (ACL with channels) |
| 9 | **Messaging channels using the Claude Channels protocol shape.** Pairing code → sender-ID allowlist; short-code approvals with first answer wins; credential-masked previews; trust dialogs never relay; **per-binding mode** (inbound-only / notify-only / two-way). Telegram first (long polling, no ingress). (Claude Channels, Dume, cliclaw, Fleet) | Grok Bot lacks Telegram, WhatsApp and iMessage. Messaging-native is the norm | **M/L**. Build T3 `ChannelService` (05 §12, L) instead of depending on `--channels`. Channels needs an interactive session plus the dev-channels flag for custom plugins, and T3 drives `claude` via the SDK **[C/I]**. iMessage via chat.db + AppleScript on macOS hosts only | **v1.1** (Telegram), later (Slack, iMessage, WhatsApp) |
| 10 | **Audience-scoped memory and deterministic delivery allowlists.** Memory scopes (private / Bot / shared); each channel binding declares readable scopes; routine destinations validated against an explicit list before sending; cross-audience posts need approval and carry attribution. (Claude Tag, Grok Bot's post-incident fix, Hermes leak) | The white-space safety feature (§8.2). Directly answers the most-cited incident | **M**. Scope metadata on memory files plus checks in ChannelService and outbound MCP tools. Pairs with the executor allowlist | **v1** (delivery allowlist), **v1.1** (memory scopes) |
| 11 | **Portable Bot templates / recipe links.** A single Markdown/YAML bundle (persona, first message, required connectors, routines, chosen memories) imports with **routines paused, no credentials**; an importer for OpenClaw/Hermes `SOUL.md`/`USER.md`/`MEMORY.md`. (Poke, OpenMausBot, Hermes, Talorys, Grok Bot templates) | Growth loop and switcher on-ramp | **H**. Files plus an import UI; executor's connector list maps to "required connectors" | **v1.1** |
| 12 | **Per-Bot identity, starting with email.** Each Bot gets an inbound address (a plus-alias or forwarding domain into a webhook trigger; outbound always on a draft card); later, optional phone (Twilio/Asterisk) and a wallet with a hard budget and confirm-on-phone. (Cue, Gemini Spark, Gemini Agent, Grok Bot) | Makes Bots attributable and gives them a universal channel | **M** for email: T3 webhook trigger + an executor mail app/IMAP; deliverability is the hard part. **L** for phone and wallet | **v1.1** (email in), **later** (phone, wallet) |

**Honourable mentions.** All are later unless noted.
- End-of-turn completion checks, a reviewer pass that marks a run "did nothing" (OtoDock, Routines docs). v1.1.
- Per-site browser guidance notes plus residential-IP browsing with T3's preview browser (Instinct, Spark vs Airbnb).
- In-place checklist progress messages (Claude Tag).
- Status emoji in thread titles (Fleet).
- Bot-to-Bot lookups from shareable memory (Sauna).
- Egress preview and fail-closed sandbox (Perplexity Portable).
- Routines as an iCal feed (Moadim).
- Morning brief as a voice call (Martin).
- Standing-order template "watch → if → act → notify" (Cue).

---

## 12. Not confirmed, and source-access notes

**Not confirmed.**
- **Products and pages:** Sola (no teammate product); Nerve (404); hellodeck.ai (no connection); Lark, Hasharot, Routi, Zuckerman and Aura repos (404); messaging.prbe.ai (no DNS); Kota (empty page).
- **Status questions:** Gemini Spark's current status or rename; "Microsoft Scout is now Autopilot."
- **Dates and figures:** the Copilot Cowork GA date (banner only); Instinct pricing; Genspark, Manus and NoClick tier prices (client-rendered or behind login).
- **Unchecked details:** Type.com's per-author billing (HN post only); Conductor's auth mechanism; the Hermes $1.5B valuation (headline only).

**Access.**
- No WebSearch tool was available. Discovery used the HN Algolia API.
- **Blocked:** perplexity.ai (403), so I used Wayback and press; Forbes (403).
- **Partial:** The Atlantic (paywalled after the intro); NYT (not opened).
- Some fetches were declined by the permission system: Google support pages, the Conductor site, and two repo-existence checks. Claims depending on them are marked unverified.
- The unauthenticated GitHub API hit its rate limit, so repo stats were re-checked with `gh`.

---

## Sources

**Anthropic**
- https://code.claude.com/docs/en/routines · https://claude.com/blog/introducing-routines-in-claude-code · HN 47768133, 47894690
- https://code.claude.com/docs/en/channels · https://code.claude.com/docs/en/channels-reference · github.com/anthropics/claude-plugins-official · VentureBeat "Anthropic just shipped an OpenClaw killer called Claude Code Channels" (HN 47474604)
- https://code.claude.com/docs/en/remote-control · https://support.claude.com/en/articles/13947068 · https://claude.com/blog/dispatch-and-computer-use · HN 47419207, 47461151
- https://claude.com/blog/cowork-research-preview · https://claude.com/blog/cowork-is-now-claude · support.claude.com/en/articles/15520349 · HN 46593022, 46622328, 46613304, 49729412
- https://www.anthropic.com/news/introducing-claude-tag · https://claude.com/docs/claude-tag · HN 48648039
- https://claude.com/claude-in-chrome · anthropic.com/research/investigating-unintended-model-actions · BBC cqkg50j1yd5lo
- Policy: https://code.claude.com/docs/en/legal-and-compliance · https://support.claude.com/en/articles/15036540 · https://support.claude.com/en/articles/17154008 · https://support.claude.com/en/articles/13189465 · x.com/bcherny/status/2040207998807908432 · HN 47633396, 47647662, 48130374, 48545980, 46549823

**Microsoft:** microsoft.com/en-us/microsoft-365/blog/2026/06/02/introducing-microsoft-scout-your-always-on-personal-agent/ · learn.microsoft.com/en-us/microsoft-scout/ · computerworld.com/article/4180103 · wired.com (Scout) · 404media.co (Scout) · HN 48374079, 48374503 · The Verge (Copilot Tasks)

**Google:** blog.google (next evolution of the Gemini app, 2026-05-19; Gemini Spark updates June 2026; Personal Intelligence, 2026-01-14) · cloud.google.com/blog/products/ai-machine-learning/welcome-to-gemini-at-work-2026 · TechCrunch 2026-05-19 · The Verge (Spark review; Mariner shutdown) · HN 50012543

**Perplexity:** perplexity.ai/hub/blog/introducing-perplexity-computer (Wayback) · perplexity.ai/personal-computer-waitlist (Wayback) · perplexity.ai/hub/blog/introducing-portable-computer-for-local-first-ai (via VentureBeat, ZDNet) · HN 47339223, 49439535

**Apple:** Apple Newsroom WWDC 2026-06-08 · TechCrunch 2026-06-04 (Poke on Messages) · x.com/interaction/status/2062575428213285352

**OpenAI:** simonwillison.net/2026/Aug/30/understanding-chatgpt-work/ · developers.openai.com/siwc (token-sharing-open-source, codex-app-server, self-hosted-vms) · Codex app-server and auth docs · HN 48849059, 49504625, 49901067, 49919026

**Startups:** poke.com (/faq, /docs, /docs/creating-recipes) · cognition.com/blog/interaction · techcrunch.com/2026/04/08/poke-makes-ai-agents-as-easy-as-sending-a-text/ · lindy.ai, lindy.ai/pricing, docs.lindy.ai · manus.im/blog/a-note-to-our-users · manus.im/blog/introducing-manus-2-0 · cue.im · instinct.com · theatlantic.com/technology/2026/09/instinct-ai-personal-assistant-credit-card/ · techcrunch.com/2026/08/24/instincts-powerful-ai-assistant-is-raising-privacy-and-security-concerns/ · rohanadwankar.github.io/posts/platforms.html · genspark.ai/blog/genspark-ai-workspace-6 · genspark.ai/genteam · **genspark.ai/cli-agents** · genspark.ai/genspark-claw · sauna.ai · trymartin.com · dume.ai · tasklet.ai · avc.xyz/tasklets-task-computer · noclick.com · lobsteady.com · klausai.com · eve.new · clawputer.app · twill.ai · zo.computer · howie.com · coveragecat.com · sierra.ai/blog/introducing-personal-agent-protocol · HN 49023558, 49258764, 47920315, 49605644, 49479314, 49086639, 49881366, 49626148, 50059096, 49804931, 45529555

**Open source:** github.com/NousResearch/hermes-agent · hermes-agent.nousresearch.com/docs (memory, cron, bot-mode, plugins/claude-subscription-directsdk) · nousresearch.com/a-note-on-our-fundraise · bednars.me/blog/why-i-advise-against-using-hermes-agent · heyjonny.dev/posts/i-think-i-used-the-hermes-agent-wrong/ · github.com/milind-soni/OpenMausBot · github.com/elie222/rakazo · github.com/najmuzzaman-mohammad/gawkbot · github.com/leepokai/Codync · github.com/HarjjotSinghh/locum · github.com/rociiu/talorys (HN 50031614) · github.com/HKUDS/nanobot (HN 46897737) · github.com/cloudflare/moltworker · github.com/runta-dev/errand · github.com/OtoDock/oto-dock (HN 49630606) · github.com/pizza-bot-app/pizza-bot (HN 49713894) · github.com/dropalltables/valet · github.com/CopilotKit/OpenBot · github.com/moltis-org/moltis · github.com/rowboatlabs/rowboat · github.com/moadim-io/daemon · github.com/valmishq/valmis · github.com/personalagentproxy/proxy · github.com/Quack6765/Eidon-AI · github.com/telepath-computer/television · github.com/pkulak/barnaby-home · github.com/Merit-Systems/OpenInstinct · github.com/CODEANDTRUST/clawcall · github.com/openvurp/openvurp · github.com/madebywelch/guaca · github.com/regnull/openbot · github.com/meetopenbot/openbot · github.com/different-ai/openwork · github.com/eigent-ai/eigent · github.com/browseros-ai/BrowserOS · github.com/tnm/zclaw

**Wrappers:** github.com/slopus/happy · github.com/chenhg5/cc-connect · github.com/op7418/Claude-to-IM-skill · github.com/overwirehq/claude-code-telegram · github.com/raroque/boop-agent · github.com/banteg/takopi · github.com/firstintent/ccteam · github.com/MagicCube/agentara · github.com/PleasePrompto/ductor · github.com/JKHeadley/instar · github.com/crisandrews/ClawCode · github.com/dcellison/kai · github.com/5dive-ai/5dive · github.com/choiyounggi/cliclaw · github.com/sand0vvv/fleet · github.com/alekseyrozh/openclawdex · github.com/rchaz/claude-nonstop · github.com/RalphMao/seedbot · github.com/0xkaz/codex-gemini-telegram-bridge · github.com/herval/littleguys · github.com/ferrerluis/syn-approvals · github.com/omnara-ai/omnara · chatcode.dev · punkcode.rocks · agenticcloudcomputer.com · agents-cli.sh · dashvox.ai · diewithme.co · resetalerts.com · HN 49294922, 47034875, 48490081, 49024833, 48396686, 47414328, 47082232, 46969094, 49070661, 48346958, 47823501

**Discovery:** HN Algolia `https://hn.algolia.com/api/v1/search?query=<q>&tags=story`. Queries included: grok bot alternative, self-hosted agent, personal ai assistant, openclaw alternative, claude code assistant telegram, codex telegram, always-on agent, ai teammate, ai employee, hermes agent, claude cowork, claude dispatch, claude code channels, claude routines, gemini agent, microsoft scout, perplexity computer, poke, manus, instinct, genspark, tasklet, chatgpt work, and others.
