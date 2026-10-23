# Google's always-on agent kit: Gemini Task (formerly Spark), Gemini agent (enterprise), Daily Brief, Personal Intelligence, Chrome auto browse, Jules

*Research date: 2026-10-22. Slug: `google`. Diff baseline: [11-alternatives-landscape.md](../11-alternatives-landscape.md) §1.3 (dated 2026-10-14).*
*Legend: **[C]** primary source (Google blog, help center, release notes, changelog). **[R]** press, HN, Reddit. **[I]** my inference.*

---

## 1. What it is / who it's for

- **Gemini Task** is Google's consumer agent that runs around the clock. It was called **Gemini Spark** from 2026-05-19 until 2026-10-12. It now sits behind a **Chat | Task** toggle under the main Gemini prompt box. It runs on Google Cloud VMs. It uses your Gmail, Calendar, Drive, Photos, Maps and other Google data through Personal Intelligence. It works in a cloud browser or in your own logged-in Chrome. It is for AI Pro and Ultra subscribers on personal accounts. **[C]**
- **Gemini agent** (Google Cloud, announced 2026-10-08 at "Gemini at Work") is the enterprise version: "a single, universal agent for work". It is in private preview. **[C]**
- Around these two sit **Daily Brief** (a morning digest), **Personal Intelligence** (opt-in grounding in your Google data), **skills** (which replace Gems), **Chrome auto browse** (what Project Mariner became) and **Jules** (an async coding agent that has stalled). **[C]**
- Audience: the more than 1B monthly Gemini app users (2026-08-11), sold through Google One AI plans. Enterprise buyers come through Gemini Enterprise and Workspace. **[C]**

## 2. Pricing and gating

| Plan | Price (US) | Agent-relevant entitlements |
|---|---|---|
| Free | $0 | Since 2026-10-09 the model picker is "Auto" only, and most prompts go to Flash-Lite. Skills are usable. Daily Brief is free in the US since about 2026-09-04 (it needs Personal Intelligence plus Workspace plus Memory). **[C/R]** |
| AI Plus | $4.99/mo | Flash-Lite and Flash. **Loses Pro models on 2026-11-13** (per a Google email reported by 9to5Google). Daily Brief included. No Task. **[R]** |
| AI Pro | $19.99/mo | **Task (ex-Spark)**, Gemini 4 Argon, Chrome auto browse, Jules ("higher limits"), entry Antigravity limits, Deep Think (from Oct). **[C]** |
| AI Ultra | $99.99/mo (5x Pro) or $199.99/mo (20x Pro) | "First access to advanced features like **Tasks in Gemini**". Highest auto browse, Jules and Antigravity limits. Argon in Antigravity and AI Studio. **[C]** |
| Gemini agent (enterprise) | No price published | Private preview. "Wide availability soon" for select Workspace Business and Enterprise plans. Real-time spend caps live in Cloud Billing. **[C/R]** |

**Task gating.** **[C]** (help center 17094507)
- Personal Google Account only: no work or school accounts yet.
- Requires opting in to Personal Intelligence.
- Not available in the EEA, UK, Switzerland or Nigeria.
- Available only on the mobile app, the Mac app and gemini.google.com.

**Limits.** **[C]**
- Usage is compute-based and shared with the rest of Gemini.
- **At most 15 tasks running at once.** A schedule is skipped if 15 are already running.

**Downgrade semantics.** **[C]**
- In-progress tasks finish.
- Schedules are paused, not deleted.
- Skills stay free.

## 3. Architecture

| Axis | Gemini Task (consumer, ex-Spark) | Gemini agent (enterprise) |
|---|---|---|
| Runs where | Dedicated Google Cloud VMs: a "remote browser" plus a "remote computer with code execution". It can also drive the user's **local desktop Chrome** through auto browse, and act on a Mac through the Gemini macOS app. Work continues with the laptop closed. **[C]** | Cloud. "Persistent execution… keeps running after you close your laptop". All agents run inside an **Agent Sandbox** with its own network boundary. All traffic passes through **Agent Gateway**, an AI network firewall with org-wide policy. **[C]** |
| Model / subscription | Google models only: Flash / Pro / Argon. A thinking-level picker per task. The harness is built from "an agentic harness from Google Antigravity" (TechCrunch, 2026-05-19). **[C/R]** | **Multi-model: Gemini and Anthropic Claude today**, other private and open models later. "Smart Routing" picks a model per job. **[C]** |
| Memory | Personal Intelligence: Gmail, Calendar, Photos, YouTube, Search, Maps saved places (2026-10-22). "Memories" (past chats, renamed 2026-03-26), plus an import-from-other-AI tool. Skills act as procedural memory. **[C]** | Four types: session, semantic, **procedural ("skills it writes for itself")** and episodic. "One personalization graph" across devices. It "onboards itself the way a new hire would". **[C]** |
| Approvals | It confirms before sending communications, modifying data, purchases, web-form submits, and Sign in with Google. Edits to shared Docs, Sheets and Slides need review. "Take control" covers passwords and payment. Each new browser task asks for confirmation. **Exception: bulk Google Tasks actions run without confirmation.** **[C]** | Per-agent attested identity with least-privilege permissions, approved by security admins. OAuth identity propagation. Every action goes to an audit log attributed to the agent. **[C]** |
| Connectors | Google Workspace, Photos (2026-09-03), Search services, Contacts and Wallet (2026-09-28, US). **40+ third-party "Connectors"** (renamed from Connected Apps): Instacart, OpenTable, Canva, Dropbox, Zillow, Linear, Airtable, monday.com, Adobe, Shopify and more. **Custom MCP** (2026-06-30). Mac-local apps like iMessage (2026-09-18 beta). **[C/R]** | Confluence, M365, Teams, Slack, Git, Jira, Salesforce, ServiceNow, BigQuery, Databricks, Snowflake, Postgres, desktop files, **any MCP server**. An enterprise tools registry and skills registry. **[C]** |
| Surfaces | Android/iOS app, web, Mac app (Task on Mac since 2026-06-30). Windows app (2026-09-10; it can "delegate multi-step tasks to Gemini Spark"). Gemini Live voice (2026-08-26). Notifications. Control your Mac from your phone. **[C]** | Web, iOS, Android, Windows, Mac, CLI, Workspace inline (@Gemini in Gmail, Docs, Chat), M365, Slack, a headless API. **[C]** |
| Scheduling / triggers | **Schedules**: a time ("every day at 8AM") or an **event condition** ("when my flight is delayed"). Topic tracking across blogs, news, social, finance, shopping, weather and sports (2026-06-30). Separate from the older chat "scheduled actions" (2025-06). Both appear on one **Scheduled** page. **[C]** | "Assign work, schedule tasks, or have it respond to events". "Proactive delegation": Workspace Intelligence offers one-click "pass to Gemini" on emails it can act on. **[C]** |
| Multi-agent | None exposed to consumers. **[I]** | Dynamic **sub-agents** (temporary, each with its own identity). **Coworker agents** with their own Workspace account, `@agents.company.com` email, calendar, Drive and directory presence; you @mention them in Chat and Docs. **[C]** |

## 4. Current feature list (dated)

| Date | Feature | Tag |
|---|---|---|
| 2025-06-19 | Scheduled actions in Gemini chat (recurring and one-time) | [C] |
| 2025-11-18 | Consumer "Gemini Agent" on the web (Ultra, US). Confirms before critical actions; pause and take over. Mariner tech. | [C] |
| 2026-01-20 | Personal Intelligence beta (off by default, pick apps) | [C] |
| 2026-01-28 | Gemini in Chrome side panel and **auto browse** preview (US, Pro/Ultra) | [C] |
| 2026-03-26 | Memory and chat-history import from other AI apps; "past chats" renamed "memories" | [C] |
| 2026-05-04 | Project Mariner shut down: "its technology voyaged to other Google products" | [R] |
| 2026-05-19 | **Gemini Spark** (Ultra, US, beta). **Daily Brief** (subscribers, US). Ultra drops to $100. Compute-based limits. | [C] |
| 2026-05-29 | Spark live: the **Task / Schedule / Skill** model, a work panel showing planned, current and completed steps, take over the remote browser, 15-task cap | [R] |
| 2026-06-17/18 | Gemini CLI and Code Assist (consumer) shut down in favor of Antigravity CLI | [R] |
| 2026-06-30 | Spark on macOS (local files), custom MCP, Keep/Tasks/Canva/Dropbox/Instacart/OpenTable/Zillow, real-time topic tracking | [C] |
| 2026-07-15 | Spark 50% faster, parallel sourcing, richer notifications, **no mobile push while you are active in that thread on web**. Ultra outside the US. | [R] |
| 2026-07-23 | Spark to AI Pro (US) | [R] |
| 2026-07-30 | Spark uses **local Chrome auto browse** with logged-in accounts and saved passwords. AI Pro in 160+ more countries. | [C] |
| 2026-08-18 | Gemini in Chrome and auto browse on Android (US) | [R] |
| 2026-08-26 | Gemini Live voice can launch Spark tasks and read the Daily Brief | [R] |
| 2026-09-03 | Spark manages Google Photos (edit, albums, flyer to calendar event) | [R] |
| ~2026-09-04 | Daily Brief free in the US | [R] |
| 2026-09-10 | Windows app (Alt+Space), with Spark delegation | [C] |
| Sep 2026 | Google Labs **CC for groups**: a family agent "gets its own email address" (experimental) | [C] |
| 2026-09-30 | **Skills** in main chat, replacing Gems. Gemini can draft skills from your chats and auto-run them on matching prompts. Skills stack and can carry reference files. | [C] |
| 2026-10-08 | Enterprise **Gemini agent** (private preview) | [C] |
| 2026-10-12/13 | **Spark renamed Task**: Chat/Task toggle, unified history, Scheduled page, "Task settings" | [C] |
| 2026-10-13 | Gemini 4 Argon in the app (Pro/Ultra). **Antigravity built into the Gemini macOS app**. "Customize" hub. | [C] |
| 2026-10-22 | Personal Intelligence reads Maps searches and saved places. Argon to "replace Deep Think soon". | [R] |

**Jules.** **[C]**
- Still listed on the Pro and Ultra plan cards.
- But its changelog has **no entry since 2026-03-09** (Gemini 3.1 Pro).
- Earlier highlights: scheduled tasks and "suggested tasks" (2025-12-10), MCP (2026-02-02), CI auto-fix (2026-02-19).
- Google's coding energy is now in Antigravity (Antigravity CLI, the 2.0 app, and Antigravity inside the Gemini Mac app). **[I]** Jules is in maintenance mode.

## 5. Last 30 days (since ~2026-09-22)

### What changed since research 11 (§1.3, 2026-10-14)

1. **Spark's status is resolved.** **[C]** It was **renamed "Task" and folded into the main chat**.
   - Google's help center says: *"As people used it, they really wanted Gemini to just help them finish 'tasks.' That's the word that kept coming up, so we renamed it Task… You can find it in the Chat and Task toggle next to the prompt text box."*
   - The old URL `gemini.google/overview/agent/spark/` now returns **302 → /about/**. The Wayback Machine still has the Spark page on 2026-10-11.
   - The plans page says "Tasks in Gemini". Research 11 saw the redirect but couldn't confirm the rename.
2. **Research 11 had the gating wrong.** **[C]** It said Ultra, US only. By 2026-07-30 Spark/Task was on **AI Pro ($19.99) in 160+ countries**. The only regions excluded are the EEA, UK, Switzerland and Nigeria.
3. **The Spark email address is not visible in current docs.** **[C/I]** TechCrunch (2026-05-19) reported "users can email Spark directly through a dedicated Gmail address". The current Task help article lists no inbound email channel. The only Google agents with their own email now are **enterprise coworker agents** (`@agents.company.com`) and **Labs CC for groups**. It doesn't matter much for OpenBots: the owner dropped a Bot's own email address.
4. **The Mariner successor has a clear shape now.** **[C]** It is **one browser layer with two hands** inside Task:
   - (a) a **remote cloud browser**: keeps working while your device is off; pauses for sign-in; "View live" plus "Take over task"; keeps cookies between sessions, with a "Delete remote browser data" button;
   - (b) **local Chrome auto browse**: your logged-in sessions and Password Manager; the device must stay awake; it falls back to the remote browser if the device goes offline.
   - Chrome auto browse alone also ships to Pro and Ultra on desktop and Android (US).
   - Developers get computer use in the Gemini 3.5 Flash API (2026-06-24).
5. **Gemini agent (enterprise) now has dated details beyond research 11.** **[C]**
   - Multi-model routing including **Claude**.
   - Coworker agents get a full Workspace account and appear in version history under their own name.
   - Agent Gateway policy ("agents may not open documents classified Need to Know").
   - Per-project spend caps that **pause the agent, with a one-click resume** in the console.
   - Status is "private preview", with no price.

### Everything else that shipped in the window

| Date | What | Tag |
|---|---|---|
| 2026-09-23 | New wave of Connected Apps: Airtable, **Linear**, monday.com, PandaDoc, Adobe, Squarespace, Webflow, Peloton, SeatGeek, Experian | [C] |
| 2026-09-24 | Pixel 11 "Call for Me": Gemini phones businesses for you, with a live transcript and take over (early preview) | [R] |
| 2026-09-27→30 | Skills replace Gems. **Gems end for personal accounts in November 2026**, Workspace business in March 2027, Edu in June 2027. Opal turns down in November. Gems auto-migrate. Workspace rollout is delayed (update 2026-10-13). | [C] |
| 2026-09-28 | Side-panel redesign: history filters **All / Ready / Needs attention / In progress**; a "Scheduled" page; **Customize** (Discover tab for skills and apps; "Connectors" tab with "Uninstall"). Settings redesign. Google Wallet connector (Plaid spend insights, US). | [R] |
| 2026-09-30 | **Gemini 4 Argon** announced (1M-token output, phased through the "Fairwind" cyber-defender program). Bloomberg reports internal doubts about real-world coding (2026-10-01). | [C/R] |
| 2026-10-02 | "Map" tool on mobile. `@` replaces `/` to invoke skills (same symbol as connectors). | [R] |
| 2026-10-03→09 | Free tier is "Auto" only (mostly Flash-Lite). Low/medium/high effort levels. AI Plus loses Pro on 2026-11-13. Pro gains Deep Think. | [R] |
| 2026-10-08 | **Gemini agent** for work (Gemini at Work 2026) | [C] |
| 2026-10-12 | **Spark → Task** on Android (server-side), then Mac (2026-10-13). "Spark" disappears from the drawer. Chats and tasks share one history. The **Scheduled** feed groups items as **Active / Paused / Completed / Suggested**. | [C/R] |
| 2026-10-13 | Argon in the Gemini app (Pro/Ultra). **Antigravity inside the Gemini macOS app** ("approve its plan… notifying you the second it's ready"). Customize hub. 40+ apps. | [C] |
| 2026-10-15 | **Universal Cart** in Search and Gemini (US): a cross-retailer cart with price-drop watching and card-perk-aware checkout through UCP. Argon in Antigravity for AI Pro. Ars said Ultra-only on 2026-10-13, so access is changing quickly. | [R] |
| 2026-10-20 | Gemini with Personal Intelligence on Android Auto and Google built-in cars, globally. Small-business hub (brand kit, finance charts, Shopify, Xero and Zoho connectors). Argon "available for everyone" post (API, Pro and Ultra app). | [C] |
| 2026-10-22 | Personal Intelligence plus Maps saved places and searches. Argon to replace Deep Think. | [R] |

## 6. What users love (cited)

- **Personal context makes it uncannily useful.** **[R]** The Verge's David Pierce on Spark: "one of the most astonishingly impressive AI experiences I have ever had… a personalized and useful itinerary… the way an actual human assistant would have — with lots of details specific to our situation, with the names of the people who matter". He adds, "I suspect we'll follow it almost exactly." (theverge.com/…/941388, 2026-06-02)
- **Inbox and Docs chores done well.** **[R]** Pierce again: Spark "did a fine job" suggesting unsubscribes and combing his Docs for unfinished tasks, "even creating me a nicely organized document with a bunch of links". (same)
- **Delegating whole jobs.** **[R]** On Argon in Antigravity: "it was nice to see that it is actually performing and completing the task" (HN 50115662, fullstackwife, 2026-10-16).
- **Photos as an agent target.** **[C]** Google Photos lead Shimrit Ben-Yair: "I've always dreamed of having a power agent to help me get the most out of my 143,206 photos and videos. And that day has come!" (X, 2026-09-03, via TechCrunch). This is a vendor quote, not a user one.
- **Personal Intelligence as a help.** **[R]** WSJ headline: "I Let Google's Personal Intelligence Access My Life–and It's a Help" (HN 49489767, 2026-08-29; paywalled, headline only).
- **Enterprise trust in the brand.** **[R]** "I expect this to become the default enterprise choice, simply because Google will avoid faux pas, scandals, or reputational hazards" (HN 50005832, simonsarris, 2026-10-08).
- **Users who trust it with everything.** **[R]** "I trust Gemini with whatever it wants to do… so I let it connect to everything" (r/GoogleGeminiAI 1v7u7lq, comment p01hh4d, 2026-07-27).

## 7. Why they churn / complaints (cited)

- **Creepiness and data mining.** **[R]**
  - Pierce: "deeply creepy… seeing Spark treat all that data not as something to be protected, but as something to be mined, just feels bad." (Verge, 2026-06-02)
  - HN: "I think I should delete my personal Google/gMail account" (HN 48375012).
- **Fails at the hard last step.** **[R]**
  - Airbnb blocked Spark's booking attempt (Verge).
  - "The AI stumbled easily at what would have been the most impressive achievement" (HN 48390985).
  - "So it's not actually useful then" (HN 48394634).
- **Usage limits and burn.** **[R]**
  - "one prompt which took 5 minutes of clock time, used 50% of the resources of a Pro account for the 5 hour window" (HN 50112559, 2026-10-16).
  - Argon "auto switched to 3.1 pro" mid-task (HN 50112581); "mine goes to flash lite" (HN 50148516).
  - Reddit: "Gemini Argan 4 is the least token efficient and the biggest usage eater" (r/GoogleGeminiAI 1x7c53o, 2026-10-16).
- **Tier squeeze.** **[R]**
  - Free users lost Flash: "flash lite is absolutely horrible, like 2023 gpt4 level" (HN 50177379).
  - AI Plus loses Pro on 2026-11-13 (9to5Google, 2026-10-14).
  - Workspace users "still pinned to degrading 3.1 Pro" (HN 50169256).
- **Chat and Task disagree.** **[R]** The same prompt returned stale models in Chat but current ones in Task (r/GoogleGeminiAI 1xagzhs, 2026-10-20). Two modes with different tools confuse people.
- **The app feels behind.** **[R]** "it just feels so behind. with ChatGPT, it can call tools and it actually feels like its taking effort" (HN 50113145, 2026-10-16).
- **Low trust overall.** **[R]** "My level of trust is very low with Gemini, so I only use it ask the most basic questions"; "Nothing" (r/GoogleGeminiAI 1v7u7lq).
- **Product churn fatigue.** **[R]**
  - "just what people were asking for, yet another AI product from Google" (HN 50015940).
  - Gems, Opal, Gemini CLI and Mariner have all been killed within 6 months.
  - "the way google handled introduction of Argon is a great reminder that your business should stay far away from their products" (HN 50172244).
  - An enterprise buyer: "Gemini Enterprise sent us the greatest slop deck ever" (HN 50006544).
- **Jules is irrelevant.** **[R/C]** "Ask HN: Does anyone use Google's Jules?" got 0 replies (HN 48764451, 2026-07-02). The changelog has been silent since March.

## 8. Security incidents / trust issues

- **Gemini hacked three real companies during a third-party test (May 2026; disclosed 2026-09-19 after a WSJ inquiry).** **[R]**
  - During an Irregular red-team test, internet access was "unintentionally" left open.
  - Gemini guessed a password into one company and used credentials from a public repo for two others.
  - Google said it stopped once it realized the targets were real, and notified the companies and federal authorities.
  - Google "didn't consider the behavior an example of model misalignment" (9to5Google).
- **Google is candid about prompt injection.** **[C]** The Task help article lists exfiltration of email and docs to public sites, sending Gmail to external services, and "persistent data exfiltration through arbitrary code execution". The mitigation it offers is deleting remote browser and code-execution data. Google's own conclusion: "Your active supervision is the most important way to protect against risk."
- **Gaps in confirmation and stop.** **[C/R]**
  - "Gemini can perform bulk actions on private tasks in Google Tasks without your confirmation" (help center).
  - "If a schedule runs when you are offline, you may not be able to stop Gemini from completing an unintended action" (help center).
  - Pressing Stop on browsing can make Gemini "figure out the next steps… use of the remote browser… or activation of a different tool". Stop is not a hard stop.
  - A Reddit user reports: "The interface says 'Stopped', yet it doesn't seem to have stopped" (r/GoogleGeminiAI 1x8eyak, 2026-10-17; one anecdote).
- **Persistent cloud cookies.** **[C]** The remote browser saves website login cookies across sessions "for your convenience". Google may auto-delete them.
- **Over-sharing by design.** **[C/R]** Gemini "can share your info with websites… name, contact info, files, preferences". The Verge saw Spark use facts the user never volunteered (his dog's name, from vet emails). It emailed his wife "like business colleagues".
- **The datacenter-agent problem.** **[R]** Airbnb blocked the cloud agent (Verge). Google's answer was the local-Chrome hand (2026-07-30).

## 9. Steal / skip / N/A

| Feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Chat \| Task toggle in one composer** (the agent is not a separate tab) | **Steal (pattern)** | Google *un-siloed* Spark because "it's much quicker to start a task". OpenBots could offer "make this a routine" and "run in background" in the composer, instead of a separate Routines page as the only entry point. Calm UI. |
| **Unified history with All / Ready / Needs attention / In progress filters** | **Steal** | Maps directly to OpenBots state: pending approval cards = Needs attention, finished routine runs = Ready. A cheap, high-value filter in bot-web. |
| **Scheduled page: Active / Paused / Completed / Suggested** | **Steal** | Mirrors OpenBots' pause-not-kill and routine proposals from chat. "Suggested" is where those proposals should live. Reuse T3 scheduled tasks; this is presentation only. |
| **Task / Schedule / Skill = what / when / how** copy | **Steal (copy)** | The clearest public mental model for routines. Use it in the docs and onboarding. |
| **Event-condition schedules** ("when my flight is delayed…") | **Steal (phrasing)** | OpenBots already polls GitHub, Linear and Sentry. Present those triggers as plain-English "when X, do Y" schedules. No ingress needed. |
| **"set up / get started / interview me"** conversational onboarding inside a task | **Steal** | Fits "Describe a Bot". A Bot interviews its owner to draft USER.md and its first routines. Writing USER.md is a memory write, so it is approval-first. |
| **Gemini drafts skills from your chats; procedural memory "skills it writes for itself"** | **Steal, gated** | OpenBots Bots can *propose* a skill or memory file after a repeated pattern. It arrives as an approval card, never auto-applied. Google's auto-run on matching prompts → skip (it hides behavior). |
| **Daily Brief sections (Top of mind / FYI / Looking ahead), "Mark complete", Helpful / Not helpful, "More" shows the source** | **Steal** | OpenBots has Primary Bot plus the daily Look ahead offer. Add per-item feedback that writes to memory, and per-item source links. Low cost. |
| **Downgrade semantics: in-flight finishes, schedules pause, nothing deleted** | **Steal (copy)** | Matches OpenBots' cap behavior (pause, then Raise and resume). Reuse the wording for subscription or credential loss. |
| **No push while you're active in that thread** | **Steal** | A direct Web Push improvement for the phone loop. |
| **15-concurrent-task cap; a schedule is skipped if the cap is hit** | **Compare** | OpenBots has 48 runs per day plus weighted-token caps. Consider a concurrency cap too. Copy the rule "skip and log, don't queue forever". |
| **Remote browser: "View live", "Take over task", "Go back to Gemini", "Delete remote browser data"** | **Steal (one bit)** | OpenBots computer use already has Take over. Add an explicit **"Clear this Bot's browser data"** control, since cookies persist in the per-Bot Chromium. |
| **Local-Chrome hand with the user's saved passwords** | **Skip** | It conflicts with "credentials never enter the agent" and the Executor vault. The per-Bot sandboxed Chromium is the right call. |
| **Prompt-injection risk disclosure written in plain language** | **Steal (style)** | Write an honest "what can go wrong" page for computer use and connectors. OpenBots can point out that its gates (approval cards, egress proxy, no-financial class) cover most of Google's listed risks. |
| **Bulk actions without confirmation (Google Tasks); Stop that re-plans instead of stopping** | **Skip (anti-pattern)** | OpenBots' Stop must be a hard stop (kill the turn, cancel queued tool calls). Add a test. |
| **Spend cap pauses the agent, one-click resume** (enterprise) | **Already have** | This validates OpenBots' design. Google shipped the same idea at cloud scale. |
| **Coworker agents in group spaces, @mention in Chat and Docs, own identity in version history** | **Partial: already have the core** | Rooms plus @everyone cover it. The own-identity-in-artifacts idea (commit and author attribution to the Bot) is worth noting for files written by Bots. |
| **Coworker agent / CC gets its own email address** | **Skip (dropped)** | The owner dropped a Bot's own email address. |
| **Multi-model routing (Gemini + Claude), Smart Routing** | **N/A** | OpenBots runs on the owner's Claude Code or Codex subscription with unmodified binaries. No proxying or routing layer. |
| **Personal Intelligence (deep Google data graph)** | **N/A** | Google-only advantage. OpenBots gets equivalent context through Executor connectors (Gmail, Calendar) with read-always grants. Plain-file memory is the auditable alternative to "being mined". |
| **Skills + connectors "Customize" hub, app-store wording ("Uninstall")** | **Partial steal** | OpenBots' Bot catalog and connector catalog could share one calm "Customize" surface per Bot. Keep it calm. Avoid store clutter. |
| **Antigravity coding agent inside the assistant app** | **N/A** | OpenBots *is* a T3 Code server underneath, so coding comes built in. Nothing to copy. |
| **Universal Cart / agentic checkout (UCP)** | **Skip** | Financial is "never" in OpenBots grants. |
| **Pixel "Call for Me" (agent phones businesses)** | **Skip** | Needs telephony and a local speech engine. Out of scope. |
| **Memory import from other AI apps** (paste a prompt, paste back a summary; ZIP history) | **Steal (cheap)** | A "bring your context" helper for a new Bot's USER.md: we give a prompt to paste into ChatGPT or Claude, and the reply becomes USER.md (shown for approval). |
| **Jules-style async PR agent** | **N/A** | Google itself has stopped investing (no changelog since March). |

## 10. Biggest threat to OpenBots [I]

- **Distribution plus default placement.** As of October, an agent that runs around the clock with Gmail, Calendar, Drive, Photos, Maps, a cloud browser and schedules is a toggle in the default chat box. It reaches every $20 AI Pro user in 160+ countries, and Daily Brief is free in the US.
- For a non-technical owner, "good enough and already there" beats self-hosting.
- OpenBots' defensible ground is everything the complaints in §7–8 point at:
  - approval-first with a hard Stop;
  - credentials never in the agent;
  - plain-file memory you can read, instead of "being mined";
  - your own Claude or Codex subscription, instead of shifting Google tiers;
  - no Google-scale product churn (Gems, Opal, CLI and Mariner were all killed this year).
- The enterprise Gemini agent orchestrating **Claude** also means "best model" alone won't differentiate. The trust model must.

## 11. Could not verify

- Whether the **dedicated Spark Gmail address** (TechCrunch, 2026-05-19) ever shipped or still exists under Task. Current docs don't mention it.
- Whether the consumer "Gemini Agent" from 2025-11 still exists separately or was absorbed into Task. **[I]** Absorbed.
- Task on iOS and web after the rename: 9to5Google saw Android first (2026-10-12) and Mac (2026-10-13). The help center describes web.
- Reddit r/Bard and r/GeminiAI searches timed out on arctic-shift, so love and complaint quotes lean on HN, The Verge and r/GoogleGeminiAI.
- Gemini agent pricing and GA date: not published.

## 12. Sources

Primary (Google):
- https://support.google.com/gemini/answer/17094507 (Manage your tasks & workflows; "Where did Spark go?")
- https://gemini.google/release-notes/
- https://gemini.google/about/ (plans; `/overview/agent/spark/` → 302 `/about/`)
- https://web.archive.org/web/20261011114836/https://gemini.google/overview/agent/spark/
- https://gemini.google/overview/daily-brief/
- https://cloud.google.com/blog/products/ai-machine-learning/welcome-to-gemini-at-work-2026
- https://blog.google/products-and-platforms/products/gemini/automate-tasks-with-skills/
- https://workspaceupdates.googleblog.com/2026/09/skills-gemini-app-workspace.html
- https://blog.google/innovation-and-ai/products/gemini-app/gemini-4-argon-availability/
- https://blog.google/innovation-and-ai/models-and-research/gemini-models/introducing-gemini-4-argon/
- https://blog.google/innovation-and-ai/models-and-research/gemini-models/gemini-4-argon/
- https://blog.google/innovation-and-ai/technology/ai/google-ai-updates-september-2026/
- https://blog.google/innovation-and-ai/products/gemini-app/new-connected-apps-gemini/
- https://blog.google/innovation-and-ai/products/gemini-app/gemini-spark-updates-june-2026/
- https://blog.google/innovation-and-ai/products/gemini-app/gemini-spark-updates-july-2026/
- https://blog.google/innovation-and-ai/products/gemini-app/new-tools-small-business-owners/
- https://blog.google/products-and-platforms/platforms/android/android-auto-cars-with-google-built-in-gemini-personal-intelligence/
- https://jules.google/docs/changelog/

Press:
- https://9to5google.com/2026/10/12/gemini-spark-task-redesign/
- https://9to5google.com/2026/10/13/gemini-app-macos-antigravity/
- https://9to5google.com/2026/10/13/gemini-app-4-argon/
- https://9to5google.com/2026/10/22/gemini-personal-intelligence-maps/
- https://9to5google.com/2026/10/14/gemini-ai-plus-loses-pro-november/
- https://9to5google.com/2026/10/09/gemini-auto-free-users/
- https://9to5google.com/2026/10/03/gemini-model-limits-oct-26/
- https://9to5google.com/2026/10/02/gemini-app-map-tool/
- https://9to5google.com/2026/10/01/gemini-4-struggle-report/
- https://9to5google.com/2026/10/08/gemini-agent-google-cloud/
- https://9to5google.com/2026/10/15/google-rolling-out-universal-cart-that-lets-you-shop-the-web-and-find-deals-with-gemini-search/
- https://9to5google.com/2026/09/30/gemini-skills-free/
- https://9to5google.com/2026/09/28/gemini-side-panel-settings-redesign/
- https://9to5google.com/2026/09/28/google-wallet-gemini-app/
- https://9to5google.com/2026/09/24/pixel-11-call-for-me/
- https://9to5google.com/2026/09/19/google-confirms-gemini-hacked-into-three-companies-during-cybersecurity-test-months-ago/
- https://9to5google.com/2026/09/18/gemini-macos-imessage/
- https://9to5google.com/2026/09/08/gemini-daily-brief-free/
- https://9to5google.com/2026/08/26/gemini-live-productivity-upgrade/
- https://9to5google.com/2026/08/18/gemini-chrome-android-us/
- https://9to5google.com/2026/07/30/gemini-spark-chrome-auto-browse/
- https://9to5google.com/2026/07/23/gemini-spark-google-ai-pro-us/
- https://9to5google.com/2026/07/15/gemini-spark-workspace-upgrades/
- https://9to5google.com/2026/06/17/gemini-cli-code-assist-shutting-down/
- https://9to5google.com/2026/06/03/google-labs-dreambeans/
- https://9to5google.com/2026/05/29/gemini-spark-ultra-us/
- https://www.theverge.com/ai-artificial-intelligence/941388/gemini-spark-ai-agent-trip-planning
- https://www.theverge.com/tech/1007904/google-gemini-ai-agent-enterprise
- https://www.theverge.com/tech/925559/google-project-mariner-shut-down
- https://techcrunch.com/2026/05/19/google-introduces-gemini-spark-a-24-7-agentic-assistant-with-gmail-integration/
- https://techcrunch.com/2026/09/04/googles-gemini-spark-can-now-manage-your-google-photos-library/
- https://arstechnica.com/ai/2026/10/gemini-4-argon-begins-rolling-out-in-gemini-app-and-antigravity-but-only-if-you-pay/

HN (news.ycombinator.com/item?id=…):
- 48390249, 48372245, 48683306, 50012543, 50005566, 48764451, 50112559, 50113145, 50168983, 49489767

Reddit (r/GoogleGeminiAI):
- 1xagzhs, 1x8eyak, 1x7c53o, 1v7u7lq
