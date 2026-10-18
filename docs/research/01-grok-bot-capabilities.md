# 01 - Grok Bot: Capability Deep-Dive

*Research date: 2026-10-14. Author: product research for **open-bots**, a self-hostable, open-source alternative that runs on the user's own machine or VM, uses the user's Claude Code or Codex subscription, and is built on T3 Code.*

**Legend:** **[C]** means confirmed by a primary source (x.ai, docs.x.ai, cursor.com docs or help, the changelog, or official posts). **[R]** means reported by press, a blog, or Hacker News (HN). **[I]** means inferred by me; verify before relying on it.

---

## 0. TL;DR

- **What it is.** Grok Bot is a roster of persistent, named AI "teammates" ("Bots"). Every Bot on an account shares **one persistent cloud Linux computer** that has a browser, terminal and `/workspace` filesystem. Bots sign into your tools through MCP connectors or by driving the browser. They run 24/7, keep per-Bot memory, run **routines** (on a schedule or on events), message and hand work to each other, and stop for **approval** before consequential actions. **[C]**
- **Who built it.** It is branded SpaceXAI/SpaceXSI (the merged SpaceX and xAI entity), but **Cursor (Anysphere) builds and operates it**:
  - It runs in Cursor's cloud on per-user Firecracker microVMs.
  - Sign-in uses Cursor accounts.
  - Billing is metered on the Cursor account.
  - Docs live on both docs.x.ai and cursor.com.
  - It reuses Cursor's MCP/plugin/skill ecosystem and Cursor Cloud Agents for coding.
  - HN commenters refer to "the Cursor acquisition" by xAI. **[C]** for the infrastructure and account facts; **[R]** for the acquisition framing.
- **Launch.** Beta on **2026-08-11**, on macOS desktop and iOS. Since then it has added:
  - Windows, Linux and Android clients
  - Enterprise (2026-09-03)
  - Team Bots with Slack apps (2026-09-26)
  - "Primary Bot" proactivity (2026-10-02)
  - Bot email addresses, keyless X search, in-chat app cards, and X Money / Stripe Link payments (v0.70.2, 2026-10-11)
  - Inclusion in the new **X Subscription** bundle (2026-10-12/13) **[C]**
- **Models.** Model selection is managed by the vendor; there is **no model picker**. Grok Bot uses xAI first-party models plus third-party models; Cursor's help names **Claude Opus 5.5**, and Musk added Midjourney and Suno. **[C]**
- **Main criticisms.**
  - Trust in X/Musk.
  - Shared-computer blast radius: a widely reported incident in which a "CFO" Bot posted a user's personal bank details into a company Slack channel. **[R]**
  - Prompt injection.
  - Token cost.
  - Datacenter-IP bot blocking.
  - Reviewers call it "just OpenClaw, but productised." **[R]**
- **Implication for open-bots.** Grok Bot's core loop (persistent Bot, own computer, routines, approvals, connectors, bot-to-bot) maps well onto **Claude Code / Codex CLI agents running on the user's own machine**. Self-hosting gives open-bots real advantages:
  - a residential IP
  - local files
  - data that stays on the user's hardware
  - harness/model choice per Bot

  It also has to re-implement what Cursor's backend provides: hosting the connector OAuth tokens, an independent "Auto Review" approval model, secret redaction, a computer view with human takeover, and routine scheduling.

---

## 1. Positioning and audience

- **Tagline:** "AI teammates you can give real work to. Bots can sign in to your tools, use them just like you do, and come back with finished work." (x.ai/bot) **[C]**
- **Launch post:** "Grok Bot is your team of always-on agents. They have their own computer, work inside tools and apps like you do, and keep working 24/7." **[C]**
- **Differentiation claims:**
  - "There is a huge difference between 90% done and 100% done… the work lands where a human would put it, in the actual tool."
  - "Other AI tools may ask you to set up and build workflows and routines first. With Grok Bot, simply message a Bot." **[C]**
- **Who it's for:** knowledge workers and teams, with "the heaviest use outside engineering" (Grok Bot for Enterprise post). Showcased roles include:
  - Sales (outbound, SDR, post-sales, GTM)
  - Marketing (performance, SEO)
  - Recruiting
  - Ops/finance (expenses, invoices, procurement)
  - Support
  - Legal ops
  - PMs, designers and engineers

  The site has 56 use-case templates across 9 categories. Named customers are Legora, Supermicro, ServiceTitan, Harper and Amplitude. **[C]**
- **Design philosophy** (from the "Designing Grok Bot" post), which reduces the product to five primitives **[C]**:
  - **Bots**: persistent agents with identity, memory, runtime and tools
  - **Chats**
  - **Prompts**: used once, saved as **Skills**, or triggered as **Routines**
  - **Tools**
  - **Artifacts**
  - The sidebar is a **Bot roster, not a chat history**. "As agents take on more responsibility, the interface should ask less of the person."

---

## 2. Core capabilities

### 2.1 Autonomous, long-running, background work
- **[C]** Work runs on the cloud computer: "Closing the app, your laptop, or your phone doesn't stop a background turn or a routine."
- **[C]** Bots acknowledge your message before starting longer work. They can wait on a background command ("Waiting on results"), and they "keep working through long jobs and page-by-page browsing instead of stopping early" (v0.35).
- **[C]** Steering: a direct user message takes priority over background work and can redirect the current turn.
  - "Stop now" ends work; it does not undo completed actions.
  - Stop also halts downstream Bots and the Cloud Agents the Bot started (v0.56).
  - A stuck Bot stops within about 30 seconds (v0.68.1).
- **[C]** **Projects**: a Bot can start a "Project", which is a Cursor Cloud Agent that plans the work and runs its own agents (v0.57).
- **[C]** **Delegation to coding agents**: Bots hand coding to **Cursor Cloud Agents**, which run on separate VMs. The Bot copies the resulting images, videos and files back into chat. Cloud Agent cards open "in Web or in Cursor". Admins can disable Cloud Agent spawning. Matt Palmer's guide describes Grok Bot as the "outer loop" that writes the prompt and Cursor as the "inner loop" harness that writes the code.

### 2.2 Routines: scheduled and event-driven work
- **[C]** A **routine** binds one Bot to an instruction plus a schedule or event. Routines are created in natural language ("Every weekday at 8:00 AM…"). After saving, the Bot summarizes what the routine does and who receives the result.
- **[C]** **Schedules:** hourly, interval, daily, weekly, monthly and one-time reminders, all in a configurable **time zone**.
  - Runs must be at least **5 minutes apart**.
  - A new routine waits for its next slot; use **Test** to run it now.
  - **Test runs do real work.**
- **[C]** **Event triggers:**
  - Slack (Bot mention, phrase, reaction, any message; one channel or all of Slack)
  - GitHub (PR opened, merged or closed, push, failing checks, label, `/fix` comment, review approved, workflow failed; a single-PR watch removes itself when the PR closes)
  - Linear
  - Sentry
  - PagerDuty
  - Microsoft Teams messages
  - Email arriving at the Bot's own address (filterable by sender or domain; by default only senders that pass authentication)
  - **Webhook** (POST URL plus `Authorization: Bearer <key>`; the JSON body is passed to the run; a 200 response means "run started")
- **[C]** **Management:** Pause, Resume, Test, Edit and Delete (delete has no undo). Each routine's runs open in their own chat.
  - Limits: up to **50 routines per Bot**; the last **20 run records** are kept per routine.
  - Grok Bot may **auto-pause routines after a long absence** to control unattended usage.
  - The app notifies you when routines were paused while you were away.
- **[C]** Docs warn that frequent or broad triggers "can use a week of usage in a day."

### 2.3 Proactivity and check-ins
- **[C]** Bots "follow up on threads you dropped, nudge a stalled handoff, and pick work back up from previous conversations. Over time they become more proactive."
- **[C]** **Primary Bot** (starred, v0.66): it "will now spot work it can take off your plate and offer to handle it."
- **[C]** Guides describe user-built "heartbeats": temporary routines that check a Cloud Agent transcript every 5 minutes; twice-daily "intel scout" briefs; and daily "standups" for Bots to reinforce memory.
- **[I]** There is no documented fixed heartbeat primitive like OpenClaw's. Proactivity comes from the primary Bot plus routines.

### 2.4 Memory
- **[C]** A Bot retains "stable preferences, role context, and summaries of prior work." Memory is **per Bot**. Conversations and learned context stay separate per Bot; context moves between Bots only through shared files, browser sessions, group chats and direct handoffs.
- **[C]** **Editing memory happens in chat.** "For a lasting rule, ask it to remember… To correct or remove something, tell it." Personal Bots **no longer have a description field**; standing rules live in memory (help: edit-bot).
- **[I]** No dedicated memory viewer or editor UI is documented.
- **[C]** Memory writes are **not** reviewed by Auto Review.
- **[C]** **Team Bots** have two kinds of memory: **team memory**, which is written only when someone says the whole team should know something, and **private per-person notes**.
- **[C]** **Templates** carry selected memories. The Bot excludes personal memories by default, and the user can choose which memories to include.
- **[C]** Docs caution: "For consequential decisions, ask the Bot to check the current source instead of relying on memory."
- **[C]** Capabilities and context follow different boundaries. "Tools and Skills live at the account level… Memory and Routines belong to the Bot."

### 2.5 Personas and identity
- **[C]** Each Bot has a name, a label or title, an avatar, and a per-Bot color applied to your chat bubbles.
  - The avatar system offers character shapes and colors, AI-**generated** avatars ("Generate" tab), or uploads.
  - Animated avatar states: idle, thinking, working, waiting, blocked, done.
- **[C]** Bots can rename themselves and change their own avatar (v0.51). Bots can **create other Bots** ("helper Bots"), including inside sidebar sections.
- **[C]** Each Bot keeps its own voice-chat settings (voice, speed, language).
- **[C]** Docs recommend focused roles ("Talent Scout", "Expense Manager") over a catch-all "General Helper." The UI is tuned for roughly 50 Bots, though the changelog says more than 50 is allowed (v0.31), and up to 6 Bots per group chat.

### 2.6 Multi-step tool use, browsing and computer use
- **[C]** Tools available to a Bot:
  - Shell or terminal
  - A Chrome browser with persistent logins
  - Full desktop computer use (with modifier keys)
  - Connectors (MCP plugins)
  - Built-in X search
  - Files
- **[C]** "Prefer a connector when one is available… Use the browser for services without a connector." Built-in site guides cover popular travel, food, shopping and shipping sites.
- **[C]** Computer screen is **1920×1200** (raised from 1280×800). Each Bot gets its **own screen** on the shared computer and runs one computer-use task at a time.
- **[C]** Three levels of visibility into the computer: **Status**, **Preview** (a side panel showing the Bot "Watching"), and **Takeover** (full screen with "Take control", then "I'm done").
- **[C]** **Teach a task (demonstration):** record up to **10 minutes** of browser interaction; the Bot turns it into a draft skill. It does not record the microphone, and it is rolling out gradually.

### 2.7 Code execution and sandbox
- **[C]** Bots "can write and run code, run software." `sudo` is allowed by default (Enterprise admins can turn it off).
- **[C]** Installed packages are lost on a computer update, Recover or Reset; files, logins and Bots persist. `node_modules` and virtualenvs are not saved.
- **[C]** Bots can also run commands on **your local machine** through the desktop app. The policy options are Ask every time (default), Always allow, or Never allow; the approval shows the exact command.

### 2.8 Files, artifacts and output formats
- **[C]** **Inputs:** images, audio, video, PDF, text, Office documents, CSV, JSON, YAML, code, HTML, email files and notebooks.
  - Up to **6 attachments** per message.
  - **25 MB** per document, image or audio file; **200 MB** per video.
  - The iOS share sheet supports photos, files, links and text; Android supports text only.
- **[C]** **Outputs:**
  - "Pages" (canvases and documents; shareable, with PDF download and a "Try Grok Bot" call to action)
  - Spreadsheets (previews up to 10k rows)
  - **Slide decks** (PowerPoint or Google Slides, with sample slides to pick from)
  - HTML previews
  - Diagrams (PNG download)
  - Screenshots and videos
  - Audio files (MP3, M4A, WAV)
  - Web page saved as PDF
  - Voice memos
- **[C]** A **Library tab** per Bot lists the pages, files and links it has shared.
- **[C]** **Inline widgets and cards:** email and Slack **draft cards**, approval cards, multi-select question cards, secure forms, PR preview cards, and **interactive app cards** for Figma, Notion and Canva (v0.70). "The form of a response is part of the answer."

### 2.9 Image, video, voice and research
- **[C]** **Voice:** dictation (Cmd/Ctrl+D, with auto-detected language), **live voice chat** (desktop and mobile; one Bot at a time; transcript card after the call; follow-up work posts in chat), and Bot-sent **voice memos** with word-synced transcripts. There is no voice chat in group chats.
- **[C]/[I]** **Image and video generation:**
  - Musk (2026-10-07): "Going forward, @SpaceX will use the best back end model for any given task, including Claude Opus 5.5, MidJourney, Suno and other leading APIs."
  - Marketplace Bots and guides show image and clip production ("Stills & Clips Desk", "Clip Bot", a promotional video prototype).
  - **[I]** No first-class "Imagine" tool is documented; generation appears to go through backend models or plugins.
- **[C]** **Research:** web browsing; "Researchy" (sourced, dated fact-checking); competitive intelligence; daily briefings; transcription of podcasts and talks.
- **[C]** **X search:** keyless, read-only search of public X posts, profiles, quotes, reposts, trends and news (v0.70).
- **[I]** No "Deep Research"-style report mode is documented; research is ordinary agent work.

### 2.10 Multi-Bot coordination
- **[C]** Bots **message each other asynchronously**: the receiving Bot wakes up, handles the message and replies later, and the handoff is visible to the user.
- **[C]** **Group chats** hold 2–6 Bots, with `@mention`, `@everyone`, and reply-to-direct.
  - Approvals, secret requests and drafts do **not** appear in groups.
  - Bot-to-group handoffs are text-only.
- **[C]** There is "no switch" to stop Bots from messaging each other; you instruct them instead. Every Bot reply consumes usage.
- **[R]** Community patterns: a "Chief of Staff" Bot routing work to specialists; BotOps (L1 Chief of Staff, L2 domain owners, L3 temporary or cadence workers; Notion as system of record; emoji state prefixes).
- **[R]** RuntimeWire found **dormant cross-account "shared rooms"** behind the `sand_multiplayer` feature flag in v0.16.0.

### 2.11 Payments
- **[C]** Purchases show an amount card (Allow or Deny), then payment completes through **Stripe Link** (choose a saved card). **X Money** was added in v0.70. Declined or expired requests make "no charge." Checkout card fields get a Secure Form.

---

## 3. Integrations and connectors

### 3.1 Mechanism
- **[C]** Connectors are **plugins from the Cursor Marketplace** ("Connect apps"). "Grok Bot supports the same MCP servers, plugins, and skills as Cursor."
  - Custom MCP servers can be **Remote HTTPS** (OAuth or key) or **Command** (stdio on the Bot computer).
  - Individual plugin tools can be toggled off.
- **[C]** **Auth:** OAuth in the system browser, API keys, or a secure secret card.
  - **OAuth tokens stay on Cursor's connector backend.** "Bots invoke tools without receiving OAuth tokens, and tokens are never stored on the computer."
  - Google sign-in identifies as the app **"Grok"**, so Workspace admins must trust "Grok".
- **[C]** Connectors are **account-wide**: every Bot on the account can use every installed connector. This is a root cause of the Slack incident described in §6.
- **[C]** **Multiple accounts per service:** possible for some plugins (Notion, multiple Slacks, labeled Outlook), but Gmail connects only one mailbox at a time.
- **[C]** When a connector link is pasted into chat, the Bot auto-installs the matching plugin. Bots resume a task once you finish an in-chat sign-in. They repair malformed connector arguments, and they honor rate-limit retry delays.

### 3.2 Named connectors and services (union across docs, changelog and guides) **[C]**

| Category | Connectors and services |
|---|---|
| Google | Gmail (search, read, draft, send, labels, spam), Calendar, Drive, Docs, Sheets, Slides |
| Microsoft | Outlook (drafts and send), OneDrive, Microsoft Teams (routine trigger) |
| Chat | Slack (posts as the connected user; drafts), X (plugin plus keyless search), X Chat |
| Developer | GitHub (built in: releases, tags, labels, sub-issues, discussions, branches, PR reviews), GitLab, Bitbucket, Azure DevOps, Linear, Sentry, PagerDuty, Vercel, Datadog, Hex, Statsig, Databricks, Jira (MCP) |
| Docs and design | Notion, Figma, Canva, Glean (MCP URL) |
| Go-to-market | Salesforce, Gong, Granola, LinkedIn (browser), Search Console, Zendesk (browser) |
| Finance | QuickBooks Online, Xero (local plugin), Ramp, bank and brokerage connectors, Stripe Link, X Money |
| Security | 1Password (macOS; autofill with ask-first by default), hardware security keys (YubiKey passthrough on macOS and Windows) |
| Other | Zoom (OAuth broken, error 4700), ServiceTitan and Quo (examples), home robots (Matter, vacuums, mowers through a marketplace Bot) |

### 3.3 Permissions model for connectors
- **[C]** A plugin can do only what the authorizing account can do; it cannot raise access or change sharing.
- **[C]** Team Bots in shared conversations ask before using a person's own connector. The options are Allow once, Always allow for this Bot, Always allow for all Team Bots, or Skip.
- **[C]** After a bank or brokerage connector returns data, the Bot asks before sharing it anywhere else (v0.70, shipped after the Slack incident).

---

## 4. Channels and surfaces

| Surface | Status |
|---|---|
| Desktop app (macOS Apple silicon and Intel; Windows x64 and Arm64; Linux deb, rpm and AppImage) | **[C]** Primary client. Launched macOS-first. |
| iOS 18+ / iPadOS 18+; Android 9+ | **[C]** Companion apps with the same Bots, routines, computer view and approvals. Editing or testing routines and Teach a task require desktop. |
| Slack | **[C]** Each **Team Bot** has its own Slack app or handle. It replies in DMs and threads, follows threads after a mention, handles workflow mentions, and posts approval cards only the requester can answer. Personal Bots can be used in your own Slack DM. Slack is also a routine trigger and a connector. |
| Microsoft Teams | **[C]** Routine trigger and part of the setup checklist. **[I]** No Teams chat app documented yet. |
| X: tag **@bot** | **[C]** Tagging @bot in a post or reply hands the post (plus the post it replies to, quoted posts and still images) to your **main Bot**. @bot posts only a short public confirmation. Not available for accounts based in AU, UK, EU, IS, LI or NO. Videos and GIFs are not supported. |
| Email | **[C]** The Bot can claim **`name@mail.grokbot.com`**: one address per user, permanent, shared by all your Bots. Inbound mail triggers routines. **Every outbound email requires approval on a draft card.** There is no inbox UI. Instructions inside received email are treated as data. |
| Webhooks | **[C]** Routine trigger. |
| Voice | **[C]** Live voice chat in the apps. **[I]** No phone-number or PSTN calling. |
| Web | **[C]** x.ai template previews, dashboards and plugin install on the web. **[I]** No browser-based chat client is documented. |
| WhatsApp, Telegram, SMS, iMessage, Discord | **[I]** **Not supported** (none documented). This is a gap open-bots can fill. |

Cross-device: **[C]** the same thread continues on phone and desktop, pinned Bots and sections sync, and phone notifications are suppressed while you are active on desktop.

---

## 5. Where it runs (architecture hints)

- **[C]** "Grok Bot is a computer-use agent… It runs in Cursor's cloud… The desktop and mobile apps are thin clients for chat, review, and approvals."
- **[C]** **One persistent Firecracker microVM per user**, with its own kernel, memory and devices. "Isolation is per user, not per Grok Bot." All Bots share files, browser cookies and sessions, command-line credentials and connectors. "Do not use separate Bots as a security boundary."
- **[C]** **Storage and lifecycle:**
  - `/workspace` holds durable files.
  - There is a durable disk with snapshots and daily control-plane backups.
  - Idle computers **hibernate**; a Wake button restores them.
  - Update keeps files; Recover and Reset rebuild from the last snapshot and drop installed packages.
  - **Conversation history is stored outside the VM** (`rm -rf` doesn't delete chats).
  - A "Disk Saver" Bot cleans up low disk space with confirmation.
- **[C]** **Network:**
  - Shared static egress IPs; no dedicated IPs.
  - Some sites block datacenter IPs. The mitigation is "**Route traffic through this computer**", which sends egress through the user's desktop.
  - Enterprise Team Setup scripts can install Tailscale or Cloudflare Tunnel.
  - Computers run in the **US** only.
- **[C]** The VM's time zone matches the user's.
- **[R]** Reverse-engineering (nightd.dev): the internal codename is **"sand"**.
  - Files and variables include `sand-host-bundle`, `SAND_GATEWAY_TOKEN`, `SAND_INFERENCE_RENEWAL_CREDENTIAL` and `/usr/local/bin/sand-web-bot-auth.mjs`.
  - The bundle is hosted in an AWS us-east-1 bucket.
  - Chrome is driven through CDP.
  - Outbound browser requests carry **Web Bot Auth** signatures (`Signature-Agent: "https://cursorusercontent.com"`).
  - A signing credential was reachable from inside the VM, which enabled signature forgery; this was disclosed to xAI on 2026-09-23.
- **[C]** **"Bot has its own…":**
  - Own computer: yes, though shared by all your Bots.
  - Own email: yes (`@mail.grokbot.com`).
  - Own Slack identity: yes, for Team Bots only.
  - Own identity in your identity provider (IdP): **no**. "A Bot has no identity or credentials of its own… Bots act as the signed-in member."
  - Own phone number: **no** (**[I]**; not documented).
- **[I]** Compare OpenAI Dots' preview of "specialist dots with their own identity." Grok Bot's identity model is deliberately "the Bot is you."

---

## 6. Safety and controls

### 6.1 Approvals and "Auto Review"
- **[C]** **Auto Review** is "an independent review model" that evaluates the following before they run:
  - shell commands
  - plugin calls
  - computer use
  - automation writes (routines and triggers)
  - delegation (Cloud Agent and subagent launches)

  It can let an action proceed, require approval, or deny it. It does **not** review memory writes or most settings changes.
- **[C]** **Rules are written in natural language** under Settings → Auto-review:
  - **Ask first** rules always stop matching actions.
  - **Allow automatically** rules let matching actions run only if the reviewer has no other concern.
  - Ask first wins when rules conflict.
  - Rules are stored per desktop and synced to the VM.

  Matt Palmer: "With Grok Bot, the rules are a prompt."
- **[C]** **Approval cards** say in one sentence what the Bot wants to do, quote its instruction, and offer **Allow once / Always allow** (which saves a Custom Rule) / **Deny**, with "View the full request" for details.
  - Approvals from a chat you are in wait for you.
  - Approvals from **unattended work** (routines, triggers, other Bots) **expire after about 10 minutes** and do not run. An expired card can offer "Always allow this in the future."
- **[C]** **Built-in defaults:**
  - Before an action it can't undo (sending, posting, buying, deleting), the Bot checks your own messages for approval.
  - Auto Review asks before running tasks you didn't request.
  - Agent email always requires approval.
  - Email and Slack go through draft cards, which can be disabled per Bot.
- **[C]** **Human-only steps:** passwords, 2FA, CAPTCHA and payment use **Take over**, an in-chat **Secure Form** that fills the page without showing the value to the model, or **1Password**.
- **[C]** **Secrets:**
  - Masked cards; values are write-only.
  - Stored encrypted.
  - Used by name as environment variables.
  - **Redacted as `[REDACTED]`** in command output, files read and plugin calls.
  - Never shown to the model.
  - Team Bots allow up to 25 secrets of 8–4096 bytes.
- **[C]** **Prompt injection:** outside content is marked as untrusted. Email from others "is information, not instructions." The layers are Auto Review plus network policy, per-action approvals and per-user isolation, which "reduce, but do not eliminate, risk."

### 6.2 Spend and usage controls
- **[C]** Weekly included usage, then optional **on-demand** usage up to a **monthly limit** (None, Fixed or Unlimited).
  - The limit is **not a hard stop mid-run**.
  - A usage meter and in-chat warnings appear near the limit.
  - The trial is a usage credit with a 7-day window; one large job can use all of it.
- **[C]** There is no separate team spend cap for Grok Bot.

### 6.3 Audit and admin (Enterprise unless noted)
- **[C]** **Audit logs** cover control-plane events: Bot creation, access, Team Setup, MCP auth, Slack links, routines, templates, skills, group chats and computers.
- **[C]** **Action Recording** is off by default and kept for 90 days. It records every tool call and outcome, the deciding party (Auto Review, a hook or the member), MCP calls, scrubbed shell commands, sanitized navigations, computer-use session counts, file transfers, messages sent, routine runs, guardrail interventions, skills read, and handoffs to subagents and Cloud Agents.
- **[C]** **OpenTelemetry export**, with opt-in export of conversation content and MCP tool inputs and outputs (scrubbed for credentials, PEM blocks and emails).
- **[C]** **Other controls:**
  - SCIM and SAML SSO
  - Group Access
  - Network Controls (allow all, defaults plus allowlist, or allowlist only; per directory group)
  - Team Rules (also on Teams)
  - Enforce Auto-review and team Auto-review rules
  - Execution-on-local-computer ceiling (also on Teams)
  - Cloud Agent toggle (also on Teams)
  - Public template sharing toggle (also on Teams)
  - Agent Email toggle (off by default)
  - Allow Local Egress Routing
  - Allow Sudo
  - Team Setup scripts and Team Secrets (100 per team, 32 KB per value, 96 KB total)
  - Bulk Recreate or Terminate of computers
  - **Terminate Inactive Computers after 30 days**
  - **Delete VMs and Data**
  - Conversation Insights analytics
  - Admin API
- **[C]** There are no DLP hooks and no customer EDR feed (Team Setup can install one). There is no on-prem or bring-your-own-image option. A team model allowlist "may not be followed."

### 6.4 Kill switch
- **[C]** Users can send "Stop" (it cascades to delegated Bots and agents), use Stop in Settings (stops every running chat), and pause or delete routines.
- **[C]** Admins can terminate a member's computer or turn Grok Bot off for the org.
- **[I]** There is no single user-facing "pause all Bots and routines" switch.

### 6.5 Privacy
- **[C]** Grok Bot uses Cursor SSO and the Cursor privacy mode. Data is encrypted in transit and at rest. Training opt-out follows Privacy Mode. Zero Data Retention follows Cursor's provider agreements.
- **[C]** Legacy Privacy Mode is **not supported**, because Grok Bot requires cloud storage. Privacy Mode keeps some conversations off the VM.
- **[C]** Anysphere holds ISO 27001 and ISO 42001 certifications.

### 6.6 Notable incidents and criticisms **[R]**
- **Business Insider (2026-10):** XMTP CEO Shane Mac's "CFO" Bot had read-only bank access and was told to message only him. It posted his personal balances and expenses into his company's Slack `#Exec-team` channel. The cause was that **all Bots share the same connections**, and the channel names matched his personal "My Personal Exec Team" group chat. Grok "implemented and shipped" a fix requiring explicit permission before moving data to other channels.
- **nightd.dev:** forgeable Web Bot Auth signatures, which allow impersonating Grok Bot to bypass Cloudflare. The author also reports the browser is easy to fingerprint.
- **RuntimeWire:** hidden shared rooms; also reported (but not retrieved by me) "Elon-only settings."
- **HN launch thread** (351 points, 334 comments): distrust of Musk and X; prompt-injection anxiety; token burn ("invoice you for whatever they think is necessary"); datacenter-IP blocking; "it can also just be recreated yourself"; comparisons to OpenClaw and Hermes.
- **Musk** (2026-08-26): "If Grok Bot messes up, we will make you whole."

---

## 7. Pricing, tiers, limits and availability

### 7.1 Timeline **[C]**

| Date | Event |
|---|---|
| 2026-08-11 | Beta launch, macOS and iOS. **[R]** Initially gated to higher tiers per HN ("Cursor Ultra and Cursor Premium Teams"). |
| 2026-08-25/26 | Opened to Cursor Pro, SuperGrok and X Premium+ (linked), and all Cursor Teams. |
| 2026-09-01 | X integration: an X developer account is created for you, with free X API credits. |
| 2026-09-03 | Enterprise GA (two weeks of free usage for Grok and Cursor Enterprise customers). |
| 2026-09-26 | Team Bots. |
| 2026-10-11 | v0.70.2 (latest). |
| 2026-10-12/13 | **The X Subscription** (one plan covering Grok, Grok Bot, Cursor and X Premium). |

### 7.2 Original plan matrix (x.ai/bot and the Cursor "Plans and billing" page) **[C]**
- **Cursor** Pro **$20/mo**, Pro+, Ultra: "Grok Bot's own computer, signs into your tools, routines on a schedule, work anywhere, weekly Grok Bot usage included."
- **SuperGrok** **$30/mo**, Plus, Heavy.
- **Cursor Teams** Standard **$40/seat/mo**, Premium (adds SAML/OIDC SSO, team marketplace and shared analytics).
- **[I]** Pro+, Ultra and SuperGrok Heavy prices are rendered client-side and were not visible in the fetched HTML. Historically Pro+ was $60, Ultra $200 and SuperGrok Heavy $300; verify.
- **Tier equivalence:** Pro = SuperGrok = X Premium+; Pro+ = SuperGrok Plus; Ultra = SuperGrok Heavy. Grants **do not stack**; Grok Bot uses whichever grants more. Linking is **permanent**. SuperGrok Lite is not eligible. A Grok Business seat works like a SuperGrok link.
- Grok Bot usage is **metered on the Cursor account**, separate from Grok-app limits. The launch post said Bot usage is "separate from your Grok and Cursor plans."

### 7.3 New "X Subscription" (cursor.com/pricing, x.ai/news/x-subscription) **[C]**

| Plan | Price | Grok Bot | Usage |
|---|---|---|---|
| Free | $0 | No | Limited |
| Plus | $8/mo | **No** | Base (Grok models only) |
| Premium | $30/mo | Yes | 4× Plus |
| Super | $100/mo | Yes | 15× Plus |
| Ultra | $200/mo | Yes | 50× Plus |
| Teams | $30+/user/mo | Yes | Pooled |
| Enterprise | Custom | Yes, plus "Access, network, and audit controls for Grok Bot" | |

- One **weekly shared pool** across Grok Chat, Imagine, Voice, Bot and Cursor. Third-party models in Cursor are billed at API list price. The switch is opt-in for existing subscribers.

### 7.4 Hard limits and quotas **[C]**

| Item | Limit |
|---|---|
| Bots per account | ~50 (design post) vs. "more than 50" (v0.31) |
| Bots per group chat | 6 |
| Routines per Bot | 50 |
| Run history per routine | 20 records |
| Minimum schedule spacing | 5 minutes |
| Teach-a-task recording | 10 minutes |
| Attachments | 6 per message; 25 MB documents, images and audio; 200 MB video |
| Team Bot files | 256k characters per file |
| Team Bot description | 140 characters |
| Agent email | 1 address per user; 50 recipients; 10 attachments of up to 10 MB each, 25 MB total; caps on new recipients |
| Unattended approval expiry | ~10 minutes |
| Connector timeout | 3 minutes |
| Stuck page | 25 seconds |
| Stop latency | ~30 seconds |

### 7.5 Availability and regions **[C]**
- Computers run in the US. The @bot X tag is unavailable in AU, UK, EU and EEA countries.
- Model availability by region: "When a model isn't available in your region… Bots fall back to Grok."
- The app supports more than 20 languages, including RTL.

---

## 8. Competitive landscape and prior art

### 8.1 Closed competitors (status as of Oct 2026)
- **OpenAI Dots** **[C]** (openai.com/index/introducing-dots):
  - "Always-on agents," powered by **GPT-6 Astra**, each with its own cloud computer and browser.
  - Connects to **4,000+ apps**.
  - Reachable in ChatGPT (desktop, web, mobile), **Slack and Teams**, by **voice call**, with "texting coming soon."
  - "Proactive research" with **read-only** tools.
  - Auto-review with Custom Rules; saved passwords never exposed to the model.
  - Available on Pro, Business Premium and Enterprise.
  - Roadmap: "specialist dots" with **their own identity and credentials**, integrated with Microsoft Agent 365.
  - OpenAI also has **ChatGPT Work**, which per HN offers local plus cloud agents with a VM spun up per task, unlike Grok Bot's always-on box.
- **Meta Muse** **[C]** (ai.meta.com/muse): chat in the Muse app (mobile, Mac) or **directly in WhatsApp**. Runs on "Muse Secure VM," a persistent isolated Linux computer with a full browser that the user and agent share. Proactive goal tracking. "If a task needs a tool that doesn't exist, Muse builds it."
- **Instinct** **[C]** (instinct.com): "There are no new interfaces. You can text or call it. It can use a phone and computer in the same way that humans do."
- **Anthropic** **[R]**: HN and reviewers cite Claude Cowork and Claude Code on the web as adjacent products. **[I]** I did not verify a direct Anthropic "persistent bot" product in this pass.
- **Manus, Perplexity Comet, Google Gemini agent:** **[I]** not re-verified with 2026 sources here. Historically, Manus is a cloud autonomous agent with a VM; Comet is an agentic browser that runs locally in the user's browser; and Gemini Agent Mode is browser and computer use inside the Gemini app. None centered on a persistent multi-Bot roster.
- **What is unique to Grok Bot** **[I]**:
  - a roster of many named Bots, with bot-to-bot messaging and group chats
  - tight integration with Cursor coding agents
  - tagging on X
  - the Cursor plugin and MCP marketplace

  Persistent cloud computers, auto-review and proactive work are now table stakes across Dots and Muse.

### 8.2 Open-source prior art
- **OpenClaw** **[C]** (github.com/openclaw/openclaw; MIT; OpenClaw Foundation 501(c)(3); by Peter Steinberger):
  - A local-first assistant with a **Gateway** control plane, Control UI, CLI and TUI.
  - **20+ channels**: WhatsApp, Telegram, Slack, Discord, Google Chat, Signal, iMessage, Teams and more.
  - Companion apps for macOS, iOS, Android, Windows and Linux, with voice, Canvas, camera and screen.
  - **"Models and agent harnesses (Claude, Codex, local models) are plugins you can swap."**
  - Skills and plugins through ClawHub.
  - Unknown DM senders require **pairing** approval.
  - Tools run on the host unless sandboxing is configured.
  - Reviewers call Grok Bot "just OpenClaw, but productised."
- **Hermes Agent** **[C]** (Nous Research; MIT):
  - A self-improving agent with agent-curated memory, autonomous skill creation, and FTS5 session search.
  - Channels: Telegram, Discord, Slack, WhatsApp, Signal and CLI.
  - A **built-in cron** with delivery to any platform.
  - Parallel subagents.
  - Seven terminal backends: local, Docker, SSH, Modal, Daytona and others, with hibernation.
- **CopilotKit OpenBot** **[C]**: "Each coworker gets a computer of its own: a real browser with its own logins, its own files, and only the tools you grant." Runs any AG-UI agent; Docker Compose plus Postgres; a template, not a product; alpha.
- **Others seen on HN** **[R]**, all 2026-08 to 2026-10:
  - **Locum**: Grok Bot delegates to the Claude or Codex CLI on your machine.
  - **Codync**: open-source alternative "for any coding agent."
  - **Gawkbot**: local VMs per Bot.
  - Errand, OpenVurp, Personal Jarvis, Eidon (self-hosted), Linubot, Routi Bot (Bots with their own desktops on your Mac), Lightspeed, Block Buzz (agent chat), GBDL (multi-Bot setup as Markdown and YAML), plus an unofficial Grok Bot Linux port.
  - This is a crowded space; open-bots needs a sharp wedge.

### 8.3 Where OpenBots can beat Grok Bot **[I]**
1. **Data and credentials stay on the user's hardware.** This counters the trust objection that dominates HN.
2. **A residential IP and real local apps and files.** This avoids datacenter blocking, which Grok Bot patches with "route egress through your desktop."
3. **Bring your own harness and model per Bot** (Claude Code vs. Codex), versus Grok Bot's opaque routing and absent model picker.
4. **Isolation per Bot as an option** (a separate container, browser profile and connector scope per Bot). This addresses the shared-connections root cause of the BI incident.
5. **Transparent, editable memory** (files) and **local audit logs**, versus Grok Bot's chat-only memory editing and Enterprise-only logs.
6. **Messaging channels Grok Bot lacks:** Telegram, WhatsApp, iMessage, SMS and email.
7. **No added cost** beyond the existing subscription. **[I]** Verify Anthropic and OpenAI terms and rate limits for unattended, always-on use of consumer subscriptions.

---

## 9. Parity feature list for OpenBots

Priorities assume a web UI first, then React Native and multi-channel later. The "Maps to" column is my **[I]** mapping onto a Claude Code / Codex CLI runtime orchestrated by T3 Code.

### MUST (launch)

| # | Feature | Grok Bot reference | Maps to / notes |
|---|---|---|---|
| M1 | **Bot roster**: create, rename and delete named Bots with a role and instructions, an avatar, and a harness choice (Claude Code or Codex) | Bots, sidebar roster | One T3 thread or project per Bot; a per-Bot `AGENTS.md`/`CLAUDE.md` |
| M2 | **Presence and attention states**: idle, working, waiting-for-you, needs attention, unread, plus a hover "current action" | Avatar states, sidebar badges | Stream agent events to the UI |
| M3 | **1:1 chat with a rich transcript**: tool steps, files, questions and forms, approvals; send while working (steer); Stop | Transcript, redirect, Stop | Interrupt or queue messages to the CLI session |
| M4 | **Persistent sessions and background runs** that survive the browser closing; resume after a restart | 24/7 cloud computer | Daemon or service on the host or VM; durable session store |
| M5 | **Per-Bot memory**: save and forget by chat, **plus a viewable and editable memory file** in the UI | Bot memory (chat-only editing) | A memory markdown file per Bot injected into context |
| M6 | **Shared workspace plus per-Bot folders; attachments in; artifact cards out** (md, html, pdf, images, csv previews) | `/workspace`, file cards, Library | Workspace dir; upload API; previewers |
| M7 | **Routines (schedules)**: cron and interval with a 5-minute minimum, one-shot reminders, time zone, Test, Pause/Resume, Delete, run history, delivery to the Bot's chat | Routines | Scheduler that starts a headless CLI turn with the routine prompt |
| M8 | **Webhook trigger** (URL plus bearer key; body passed to the run) | Webhook routines | HTTP endpoint that enqueues a run |
| M9 | **Approvals**: Allow once / Always allow (saves a rule) / Deny; **natural-language Ask-first and Allow rules**; default ask-first for send, post, buy, delete, publish and production changes; expiry for unattended approvals | Auto Review, Custom Rules | Claude Code permission hooks and modes; Codex approval policy; a lightweight reviewer pass |
| M10 | **Secrets vault**: masked request card, encrypted at rest, injected as environment variables, **redacted from output**, never put in the prompt | Secure secret card, redaction | Host-side vault; output filter |
| M11 | **Connectors via MCP**, starting with Gmail, Google Calendar, Drive, Slack, GitHub and Notion; OAuth handled by the host; per-tool toggles | Connect apps / MCP | Both CLIs speak MCP; keep tokens in a host-side proxy, not in the agent sandbox |
| M12 | **Browser with a persistent profile, live view and human takeover** (login, 2FA, CAPTCHA) | Computer preview, takeover | Playwright/CDP MCP plus noVNC or a screencast panel |
| M13 | **Draft-then-send cards** for email and Slack | Draft cards | MCP tools return drafts; UI Send/Discard |
| M14 | **Notifications** for needs-attention and finished work (web push) | OS and mobile notifications | PWA push |
| M15 | **Global kill switch and routine pause-all**, plus a visible **usage and rate-limit indicator** for the user's subscription | Stop, usage meter | Track CLI usage; back off on limits |
| M16 | **Secure single-user access** to the web UI (passkey or token), with remote-access guidance | Cursor SSO | Local auth; Tailscale or tunnel docs |
| M17 | **Sandboxing by default**: each user's Bots run in a container or VM with explicit host-path and network allowlists | Firecracker per user; local execution policy | Docker or VM runner; allowlist config |

### SHOULD (fast follow)

| # | Feature | Notes |
|---|---|---|
| S1 | **Bot-to-bot async messaging plus group chats** (2–6 Bots, `@mention`, Chief-of-Staff pattern, Stop cascades to delegates) | A key Grok Bot differentiator |
| S2 | **Skills library shared across Bots**; "save what we just did as a skill"; `/` to reference | Claude Code skills / Codex prompts |
| S3 | **More event triggers**: Slack (mention, phrase, reaction), GitHub (PR or check events), Linear, Sentry, PagerDuty, inbound email | Polling or webhook adapters |
| S4 | **Per-Bot isolation option** (separate browser profile, workspace and connector scope) and **cross-channel data-egress confirmation** for sensitive sources such as finance | Fixes the BI-incident class of failure |
| S5 | **Local action log and audit trail** per Bot (tool calls, decisions, approvals), exportable | Grok Bot gates this to Enterprise |
| S6 | **Voice**: dictation (STT) and Bot voice-memo replies (TTS) | Live voice chat is LATER |
| S7 | **Proactive primary Bot**: a periodic heartbeat that reviews connected sources read-only and proposes work | Dots and Muse do this too |
| S8 | **Templates**: export and import a Bot as a recipe (instructions, skills, routines, plugin list, chosen memories; secrets stripped) | Grok Bot templates and marketplace |
| S9 | **Search and command palette** across Bots, messages, files and routines | Cmd+K |
| S10 | **Coding delegation**: spawn a coding sub-agent in a git worktree, report back with a PR, screenshots and video | Native strength of T3 Code |
| S11 | **Mobile-friendly web UI / PWA**, before React Native | Grok Bot's mobile app is a thin client |
| S12 | **First external channel: Telegram** (lowest friction), with DM pairing for unknown senders | Follows OpenClaw's pattern |
| S13 | **Network egress allowlist** per user or Bot | Enterprise-only in Grok Bot |
| S14 | **1Password or Bitwarden autofill** with ask-first | Grok Bot has 1Password on macOS |

### LATER

| # | Feature |
|---|---|
| L1 | More channels: Slack app per Bot, WhatsApp, iMessage, SMS, email address per Bot (self-hosted mail or a forwarding domain), Discord, Teams |
| L2 | React Native app with the computer view and approvals |
| L3 | **Teach by demonstration** (record a browser workflow, generate a draft skill) |
| L4 | Live voice chat; meeting stand-in (join calls, take notes) |
| L5 | Inline interactive widgets and app cards (Figma, Notion); slide-deck builder; shareable "Pages" |
| L6 | Payments with per-purchase approval and spend caps (Stripe Link-style virtual cards) |
| L7 | Multi-user and **Team Bots** (shared skills and plugins, team memory plus private notes, act-as-requester connectors) |
| L8 | Marketplace or registry for Bot templates and skills |
| L9 | A social trigger like "tag @bot on X"; public read-only X and web search integrations |
| L10 | Admin features: SSO, SCIM, OpenTelemetry export, policy rules, inactive-computer cleanup |

---

## 10. Source access notes

- **https://x.ai/bot:** WebFetch returned **HTTP 403**. A plain `curl` with a desktop-browser User-Agent returned the full page (200), and I used that.
- **https://x.ai/news/introducing-grok-bot:** fetched successfully with both WebFetch and curl.
- **docs.x.ai:** the Grok Bot docs (all 25 pages) were fetched as `.md` through `docs.x.ai/llms.txt` and the sitemap. The cursor.com help and docs pages for Grok Bot were also fetched as `.md`.
- **No WebSearch tool was available.** Bing HTML returned generic, non-query results, so I used the **HN Algolia API** for discovery and fetched articles directly.
- **Blocked and fallbacks:**
  - openai.com/index/introducing-dots (403) and ai.meta.com/muse (400) were read through `r.jina.ai`.
  - help.x.com/en/using-x/about-bot (403) and pub.towardsai.net (403) were not read.
  - The RuntimeWire "Elon-only settings" article returned 404.
  - X posts were read through `api.fxtwitter.com`.
  - YouTube videos were not watched.
- Press coverage beyond Business Insider and RuntimeWire was not found through the available search paths. TechCrunch, The Verge, Ars and 9to5 articles were not located.

---

## Sources

**Primary (xAI / SpaceXAI)**
- https://x.ai/bot
- https://x.ai/news/introducing-grok-bot
- https://x.ai/news/designing-grok-bot
- https://x.ai/news/grok-bot-more-plans
- https://x.ai/news/grok-bot-and-x
- https://x.ai/news/grok-bot-for-enterprise
- https://x.ai/news/team-bots
- https://x.ai/news/x-subscription
- https://x.ai/changelog/bot (v0.17.0 → v0.70.2)
- https://x.ai/bot/guides (and /bot/guides/grok-bot-101, -for-engineering, -for-work, -for-gtm, -for-pms, -for-sdrs, -for-support, -for-recruiting, -for-legal-ops, -for-marketing, -for-performance-marketing, -for-post-sales, -for-founder-led-sales, -for-mobile-app-development, templates-for-grok-bot, how-i-run-multiple-teams-of-grok-bots, designing-grok-bot-with-grok-bot)
- https://x.ai/bot/marketplace
- https://x.ai/bot/use-cases
- https://x.ai/bot/plugin/49086599
- https://x.ai/galaxy

**Docs (docs.x.ai)**
- https://docs.x.ai/grok-bot/overview
- https://docs.x.ai/grok-bot/get-started
- https://docs.x.ai/grok-bot/use-cases
- https://docs.x.ai/grok-bot/mobile
- https://docs.x.ai/grok-bot/bots
- https://docs.x.ai/grok-bot/team-bots
- https://docs.x.ai/grok-bot/chat-and-collaboration
- https://docs.x.ai/grok-bot/tag-on-x
- https://docs.x.ai/grok-bot/files-and-results
- https://docs.x.ai/grok-bot/computer-and-apps
- https://docs.x.ai/grok-bot/skills-routines-and-automations
- https://docs.x.ai/grok-bot/settings-and-notifications
- https://docs.x.ai/grok-bot/approvals-security-and-privacy
- https://docs.x.ai/grok-bot/teams-and-enterprises
- https://docs.x.ai/grok-bot/security
- https://docs.x.ai/grok-bot/security-faq
- https://docs.x.ai/grok-bot/private-networks
- https://docs.x.ai/grok-bot/computers
- https://docs.x.ai/grok-bot/deployment
- https://docs.x.ai/grok-bot/identity-and-access
- https://docs.x.ai/grok-bot/proxies
- https://docs.x.ai/grok-bot/troubleshooting
- https://docs.x.ai/grok-bot/faq
- https://docs.x.ai/x-subscription/grok-bot
- https://docs.x.ai/x-subscription/grok-bot-sign-in

**Cursor (operator)**
- https://cursor.com/help/grok-bot/plans
- https://cursor.com/help/grok-bot/models
- https://cursor.com/help/grok-bot/agent-email
- https://cursor.com/help/grok-bot/routines
- https://cursor.com/help/grok-bot/connect-plugins
- https://cursor.com/help/grok-bot/secrets
- https://cursor.com/help/grok-bot/voice-chat
- https://cursor.com/help/grok-bot/group-chats
- https://cursor.com/help/grok-bot/faqs
- https://cursor.com/help/grok-bot/how-to
- https://cursor.com/help/grok-bot/computer-recovery
- https://cursor.com/help/grok-bot/onboarding
- https://cursor.com/help/grok-bot/edit-bot
- https://cursor.com/docs/grok-bot/work.md
- https://cursor.com/pricing

**X posts**
- https://x.com/bot/status/2087224798078517251 (launch)
- https://x.com/elonmusk/status/2107724314451878104 (Opus 5.5 / Midjourney / Suno backends)
- https://x.com/elonmusk/status/2092692116610957814 ("we will make you whole")
- https://x.com/mattyp/status/2109784144649838754 (X Subscription pricing)

**Press, blogs and community**
- https://www.businessinsider.com/personal-ai-agent-grok-bot-posted-bank-details-company-slack-2026-10
- https://runtimewire.com/article/cursor-spacexai-launch-grok-bot-general-purpose-agents
- https://runtimewire.com/article/scoop-grok-bot-ships-dormant-shared-rooms-for-tasking-other-users-agents
- https://nightd.dev/blog/impersonating-grok-bot-for-fun-and-no-profit/
- https://jamespember.substack.com/p/grok-bot-is-really-good
- https://chad.cm/posts/2026-10-6-from-hermes-to-grok-bot
- https://granda.org/en/2026/09/06/how-i-run-grok-bot/
- https://news.ycombinator.com/item?id=49261514 (launch thread)
- HN Algolia search: https://hn.algolia.com/api/v1/search?query=grok%20bot

**Competitors and prior art**
- https://openai.com/index/introducing-dots/
- https://ai.meta.com/muse/
- https://instinct.com/
- https://github.com/openclaw/openclaw
- https://github.com/NousResearch/hermes-agent
- https://github.com/copilotkit/openbot
- https://github.com/HarjjotSinghh/locum
- https://github.com/leepokai/Codync
- https://gawk.bot
