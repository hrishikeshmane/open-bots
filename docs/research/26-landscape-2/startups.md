# 26 / startups: the startup always-on-agent field (2026-10-22)

Slug `startups`. Research date **2026-10-22**. Baseline: `docs/research/11-alternatives-landscape.md`
§2 (startups), §3.6 (Locum), §3.7 (Talorys), plus the §3.9 and §4.1 rows for OtoDock, Pizza Bot and
Fleet. Tags: **[C]** primary source, **[R]** reported, **[I]** inferred.

## 0. Triage: who is alive (site up, and shipped something in the last 60 days)

| Candidate | Site / repo | Last dated ship found | Verdict |
|---|---|---|---|
| **Lindy** | lindy.ai, 200 | changelog 2026-10-18 (about 20 entries since 08-10) **[C]** | **Alive. Deep dive** |
| **Manus / Cue** | cue.im, manus.im, 200 | Manus 2.0 + Cue 09-28; Cue on iOS 10-08; app update 10-22 **[C]** | **Alive. Deep dive** |
| **Talorys** | rociiu/talorys | 100 commits since 10-10; last 10-22 **[C]** | **Alive. Deep dive** |
| **OtoDock** | otodock.io, OtoDock/oto-dock | v1.8.1 on 10-14; six releases since 09-09 **[C]** | **Alive. Deep dive** |
| **Sauna** | sauna.ai, 200 | Sauna 2.0 on 10-13 **[C]** | **Alive. Deep dive** |
| **Pizza Bot** | pizza-bot-app/pizza-bot | v1.2.0 on 10-02; Google Workspace plugin merged 10-19 **[C]** | **Alive. Deep dive** |
| **Type.com** | type.com, 200 | Launched with $4M on 09-09; site repositioned since **[C]** | Alive, short entry (§7) |
| **Poke** | poke.com, 200 | No first-party ship found after the 07-23 Cognition deal. FAQ text is unchanged since the 08-30 Wayback copy **[C/I]** | Alive but quiet, short entry (§8) |
| **Locum** | HarjjotSinghh/locum | v0.7.0 on 09-13, nothing since **[C]** | Dormant (§9) |
| **Martin** | trymartin.com, 200 | Blog last post 2025-04-23; iOS app last updated 2026-01-01 **[C]** | Dormant (§9) |
| **Fleet** | sand0vvv/fleet | Last push 2026-07-29 **[C]** | Dead (§9) |

I picked the six by how much they have shipped recently. Poke has the biggest name but shows the least
recent product activity.

---

## 1. Lindy (lindy.ai)

**1. What it is / who it's for.** "The AI Teammate." A cloud executive assistant and team agent in Slack,
iMessage/SMS, email, a Gmail Chrome extension, a phone line and the web. It is built for small and
mid-sized business teams. **[C]**

**2. Pricing and gating.** **[C, pricing page 2026-10-22]**
- Free: $50 of credits for 7 days, no card.
- **Team: $49.99 per active user per month for 5,000 credits.** Research 11 had **$29.99 for 3,000**, so the price went up.
- Top-ups cost $10 per 1,000 credits. Seat credits pool for the team. Admins set per-seat allocations.
- **Anyone who @mentions Lindy in Slack becomes a billed seat after a 7-day trial.** People who sign up directly are billed at once.
- SOC 2 and GDPR. Enterprise adds SSO, audit logs and a HIPAA BAA.

**3. Architecture.**
- **Runs where:** cloud only. You pick the model per task ("Auto", "Smartest", "Sonnet (latest)"); model choice needs a paid plan. **[C]**
- **Memory ("Lindy Brain", 09-16):** a browser explorer over plain files. **[C, docs]**
  - Scopes are Personal (yours), Team (admins edit) and System (built in, read-only).
  - `.memory/` holds durable knowledge. `.skills/<name>/SKILL.md` holds skills, and Personal overrides Team, which overrides System.
  - **Every save is a version** and can be restored, even after a delete.
- **Approvals:** "Anything with outside impact waits for approval… Read-only lookups from approved sources do not require approval." Per-integration guardrails decide what runs on its own in shared Slack threads. **[C]**
- **Surface-scoped tools:** in shared channels Lindy only gets web search, images, public Slack search and Notion, and it "keeps answers public-safe". The full toolset (calendar, email, SMS) only works in DMs. **[C, docs/teammate/setup]**
- **Connectors:** a large native catalogue, plus any hosted MCP server and saved API keys (08-24). **[C]**
- **Scheduling:** routines in plain language. Watch and Learn turns a demonstration into a skill plus a routine. **[C]**
- **Multi-agent:** one shared Lindy per Slack channel, and a private one in each person's DMs. **[C]**

**4. Current feature list (dated, from the changelog).** **[C]**

| Date | Feature |
|---|---|
| 08-10 | Lindy in Slack as a teammate; Skills ("describe it once") |
| 08-20 | Chrome extension inside Gmail: colour labels, drafts in your voice, a morning brief card |
| 08-24 | Any hosted MCP server; saved API keys, private or shared |
| 08-25 | Team Meetings: auto-filed call library, "ask about calls you missed" |
| 09-03 | Smart Scheduling ("CC lindy@lindy.ai"); Live pages (dashboards on a private link, publish on request) |
| 09-16 | Memory / Lindy Brain; Creatives (brand kit, images, video ads, music) |
| 09-25 / 09-29 | Opus 5.5 and Sonnet 5.5 in the model menu |

**5. Last 30 days.** **[C]**
- **What changed since research 11:**
  - Price rose to $49.99 for 5,000 credits.
  - Memory is now formalised (versioned, scoped, `.skills/` with SKILL.md).
  - "Show Lindy once" shipped as a real feature (Watch and Learn).
  - **Lindy now has its own phone number.**
- 10-05: better PDFs (branded documents, fillable forms; every attached PDF goes to a model that can read it).
- **10-12: Watch and Learn.** Record your screen for up to an hour, or upload an SOP. Lindy breaks it into steps and proposes a skill plus a routine.
- 10-13 / 10-14 / 10-18: integrations (OneDrive, HubSpot deals, Meta Ads reads, WordPress, Smartlead, DataForSEO, Airtable, Intercom, GA4, ClickUp, Luma, deeper Slack reading).
- **10-14: phone calls.** It has its own US/Canadian number, calls businesses for you, and answers as your receptionist.
- 10-16: booking links (a Calendly replacement) and more creative skills.
- **10-18: "Quick questions".** "When Lindy needs a decision, it asks with a short multiple-choice or text form and waits for your answer. It can also clear its context to start fresh."

**6. What users love.**
- "Lindy has become a great AI Va for me and my team… It even has a good sense of honour." (Trustpilot, 2026-10-21, trustpilot.com/reviews/6ad8ef59d1879342ddeb058d) **[R]**
- "Lindy's sweet spot really is recurring, templated workflows" (Reddit r/automation, comment pdknnxn, 2026-10-03) **[R]**

**7. Why they churn / complaints.** Trustpilot score is **1.9/5**. **[R]**
- "I managed to kill my months credits (3000) in one day!… Extra 1000 credits $10, what's that for - another hour of productivity?" (reviews/6a872ac06f76ef3bc0987e3d, 08-20)
- "$600+ worth at their penalty cost for overages... IN 9 DAYS"; credits "blown simply correcting and retraining Lindy". The reviewer said a silent default-model switch to Sonnet caused it (reviews/6a83b8a713d39b3b6416a37a, 08-14).
- "there was no cancel button available in the billing settings… continued charges" (reviews/6a43dc2253cf1ce109315856, 06-30)
- "It auto-moved all email invitations… to a hidden folder… I missed a few important meetings" (reviews/6a13aa33a9f56c7f7368ae6c, 05-04)

**8. Security incidents / trust issues.**
- No breach found. **[I]**
- The trust problems are about billing: cancel friction, and per-seat creep through Slack @mentions. **[C/R]**
- One r/automation thread (t3_1ssqsqh) holds a dozen near-identical, typo-laden "I found lindy…" comments between 08-29 and 10-21. That pattern looks like astroturfing. **[I]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Quick questions** form (multiple choice or text, waits) | **Steal** | An approval-first card shape for "the Bot needs a decision", separate from tool approvals. Reuses the T3 AskUserQuestion-style card |
| **Tools scoped by surface** (Room = public-safe subset, DM = full) | **Steal** | Rooms should not let a Bot pull private connector data into a shared room. This adds a grant dimension, not a new system |
| **Versioned memory files** ("every save is a version") | **Steal** | Per-Bot folders are plain files already. Add a history view and restore (a git-backed Bot folder) on the Memory page |
| Skills layered Personal > Team > System | Skip | One owner per install. First-party catalog skills are enough |
| Watch and Learn (screen recording becomes skill plus routine) | Later | Video-in exists. "Describe a Bot" could accept a recording. Credit-heavy |
| Own phone number / receptionist | N/A | Same spirit as the dropped "Bot's own email address" |
| Booking links, Creatives, Live pages | Skip | Product sprawl. Calm UI |
| "Pool runs low → Lindy pauses and tells you" | Have | Pause-not-kill + Raise-and-resume already does this |

**10. Sources.** lindy.ai · lindy.ai/pricing · lindy.ai/changelog · docs.lindy.ai/teammate/memory ·
docs.lindy.ai/teammate/setup · docs.lindy.ai/teammate/watch-and-learn ·
trustpilot.com/review/lindy.ai · reddit r/automation t3_1ssqsqh, t3_1nwq3mi (via arctic-shift)

---

## 2. Manus and Cue (manus.im, cue.im; Butterfly Effect Pte. Ltd.)

**1. What it is / who it's for.**
- Manus is a general cloud agent and creation studio.
- **Cue** is its new consumer app of "personal agents with their own identity" for everyday life: errands, travel, family logistics. **[C]**

**2. Pricing and gating.**
- **Cue: early access by invite code.** The public code `MEETCUE` is first-come-first-served. "Once you have access, Plus membership is included at no charge." **[C, App Store listing; Manus 2.0 post]**
- Cue for macOS: "Downloads are coming soon." **[C]**
- Manus: credits, and you can buy a Cloud Computer. **[C]**
- Corporate: "formally resumed independent operations" on **2026-09-01**, after the Meta separation. **[C]**

**3. Architecture.** **[C unless noted]**
- **Runs where:** in the cloud on Manus's in-house **Cascade** harness (09-28): "23.2% fewer tokens… 32% less to run" in one test. Models are Manus's choice (Gemini 4 Argon added 10-13).
- **Identity:** each Cue agent can have its own **phone number** (takes your forwarded calls and leaves summaries), **email address**, **wallet** ("pay within the budget you set"), and **computer**.
- **Approvals:** "You control what it can access and which actions need approval." Payments run "after you confirm", e.g. "Pay with Link, and I'll confirm on my phone".
- **Memory:** "Memory and Dream" remember preferences, travel habits and learning progress.
- **Triggers:** Automations are scheduled, **triggered** ("an invoice landing in Gmail"), or "Advanced (Beta): several sources and conditions you describe" (10-15).
- **Multi-agent:** group chats of agents with a shared goal that hand work to each other.
- **Surfaces:**
  - an iOS app;
  - **"Scan a QR code" at a café to spin up a dedicated Cue for that business's ordering service**;
  - Manus Remote Control and Computer Use on your own computer "in its own visible workspace", watchable from your phone.

**4. Current feature list.** **[C]**

| Date | Feature |
|---|---|
| 09-01 | Manus independent again |
| 09-28 | **Manus 2.0**: Cascade, Cloud Computer, event-triggered Automations, Manus Studio (Video Editor, Alchemy mode, Game Dev), Remote Control + Computer Use; **Cue announced** |
| 10-08 | **Cue by Manus on the iOS App Store** (first released 10-08; v26.18.3 on 10-22; 4.88★ from 128 ratings) |
| 10-13 | OPPO "AI Mind Pilot" Agent Mode on Find X10 / ColorOS 17 ("local tasks stay on your phone"); Gemini 4 Argon |
| 10-15 | Automations explainer: schedule / trigger / advanced |
| 10-19 / 10-21 | Game Dev: 3D games with auto rigging and animation |

**5. Last 30 days.**
- **What changed since research 11:**
  - Research 11 had Cue as early access on the web. **It is now a shipped iOS app (10-08), still behind invites.**
  - Independence is confirmed (09-01).
  - Automations gained an "Advanced (Beta)" multi-condition mode.
  - Cue added QR-code service agents and "Memory and Dream".
- Everything from 09-28 on in the table falls inside the window. **[C]**

**6. What users love.**
- "finally, a functioning actual assistant that places [calls and] emails for me… a doctor I wanted to see wasn't taking new patients, cue wrote a email explaining my situation… and they cleared…" (App Store review "The optional phone line worth every penny", Gnosys27, 2026-10-19) **[R]**
- A Chinese-language review (10-09) compares "Grokbot, cue, muse, dots" and notes that "cue and Grok BOT both have their own email address; you can communicate with them by email". **[R]**

**7. Why they churn / complaints.**
- Too new for churn data. Ratings are positive but few (128). **[C]**
- Research 11's HN view ("worse than alternatives") is the standing critique of Manus. **[R]**
- One 10-09 review says the company was "reacquired by China". That is **unverified**: Manus's own posts say only "independent". **[R]**

**8. Security incidents / trust issues.**
- **Forced data deletion (2026-08-23/24) for some users' data created after 2025-12-29**, "to comply with regulatory requirements in specific jurisdictions". Users had to back up and restore. "It is not the result of any security incident." **[C]**
- Two corporate reversals in nine months is a standing trust cost. **[I]**
- A wallet plus a phone number plus forwarded calls widens the attack surface. Cue documents confirm-on-phone for payments but no spending-cap details. **[C/I]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **"Watch X daily → if condition → act → notify"** standing orders (DMV slot, campsite, price drop) | **Steal** (template) | Fits Routines + polling triggers today. Ship as a first-party routine template with a "stop when done" one-shot finish |
| "Advanced" automations from several sources and conditions | Later | Polling triggers exist. Combining several conditions is v-next |
| **Memory "Dream"** (offline consolidation) | Have / partial | Tidy up exists. A scheduled "dream" pass could be a built-in routine |
| Group chat of agents with a shared goal | Have | Rooms (≤6 Bots, @everyone) |
| Per-agent phone / email / wallet | N/A | Own email is dropped; financial actions are "never" |
| QR code → per-business agent | Skip | Consumer commerce. Not a self-hosted fit |
| Remote Control of your computer, watched from your phone | Have / partial | Computer use + Take over + PWA. The difference is that Manus drives the *host* desktop; ours is a sandboxed Chromium (keep it that way) |

**10. Sources.** manus.im/blog/introducing-manus-2-0 · manus.im/blog/manus-resumes-independent-operations ·
manus.im/blog/a-note-to-our-users · cue.im · apps.apple.com id6808613358 (iTunes lookup + review RSS) ·
x.com/ManusAI timeline (syndication), posts 2104592659142869352, 2110748326391898521,
2110007797983113483 · HN 49888927

---

## 3. Sauna (sauna.ai, by Wordware)

**1. What it is / who it's for.** "A proactive AI teammate with a computer of her own." It runs in the
cloud around the clock, does your messaging work "as you", and is multiplayer for teams. It targets
founders, go-to-market (GTM) teams and knowledge workers. **[C]**

**2. Pricing and gating.** **[C, pricing page]**
- New published tiers: **Lite $29/mo** (Sauna Lite model, iMessage + Slack); **Basic $99** (all LLMs); **Pro $299** (shared folders, custom models); **Team $999** ("Brain Access", browser automation).
- $50 free credit to start. SOC 2 Type II. "never used to train models."
- Research 11 only had the $50 credit.

**3. Architecture.** **[C unless noted]**
- **Runs where:** cloud ("500 concurrent agents from architecture"). Model: "Sauna Lite" or any LLM on higher tiers.
- **Memory:** "the same memory" on every surface. Teammates share a Sauna's context; "Your personal Sauna is private by default."
- **Approvals:** "You decide what it can send on its own, and what it should check with you first. Everything it sends, you can read." No per-action documentation found. **[C/I]**
- **Connectors:** "over 3,000" plus custom MCP. Research 11 flagged "3,000 vs 4,600"; the site now says 3,000 everywhere.
- **Surfaces:** web, iOS, iMessage, **WhatsApp (new)**, Slack, email, Superhuman. **It reads and replies "as you" on LinkedIn and Instagram** (2.0).
- **Proactive:** "It does the work, then tells you what it did."
- **Apps:** vibe-coded "personal SaaS" hosted on `*.sauna.new`, with a template gallery.
- **Multi-agent:** "Ask a colleague's Sauna a question… without interrupting them."

**4. Current feature list.** **[C]**

| Date | Feature |
|---|---|
| 05-30 | Voice ("Text is async. Voice isn't.") |
| 07-01 | **Apps** ("The Personal Software era") |
| 09-09 | Higgsfield video skill |
| 09-23 | **"Skills worth borrowing"**, a public gallery of copyable skills |
| 09-29 / 09-30 | "How I run Sauna on Sauna"; **multiplayer essay** (proposed vs accepted decisions) |
| **10-13** | **Sauna 2.0**: WhatsApp, Slack, iMessage, email, Superhuman; answers as you on LinkedIn, Instagram and WhatsApp; "messages you first"; "calls you back in" only for decisions |

**5. Last 30 days.**
- **What changed since research 11:**
  - Published pricing ($29–$999).
  - WhatsApp added as a surface.
  - It now replies as the user on social networks.
  - The Apps store sits in the main nav.
  - A stated multiplayer design direction (below).
- 2.0's "promise" copy: "I'll let Sauna write first. I'll let Sauna answer for me, and keep the final say." **[C]**
- **The multiplayer essay (09-30) is the most useful idea here.** **[C]**
  - Shared agent work loses "the argument behind it".
  - Sauna wants a "main branch" for decisions: a proposal stays attached to the current decision until its owner accepts it.
  - Its agent should flag "these two instructions appear to apply to the same customers… Is that intentional?"
  - "Sharing a proposal should be a deliberate act. Access to it shouldn't quietly grant access to the customer emails I used to prepare it."

**6. What users love.** No independent praise found. The site shows only a customer logo wall
(Anthropic, Figma, Zapier, Vercel and others) and "the biggest seed round in YC history". **[C]** Unverified.

**7. Why they churn / complaints.** Trustpilot score is 3.4, with few reviews. **[R]**
- "Why don't you guys be upfront and inform subscribers that you have to give the app access to your gmail inbox and calendar in order to use the app." (Trustpilot reviews/6ad80e4dc3fdde693c29392c, 2026-10-21)

**8. Security incidents / trust issues.**
- None found. **[I]**
- **Answering as you on LinkedIn and Instagram is an impersonation and consent risk.** Recipients can't tell an agent wrote the reply, and those platforms' terms on automation are a further risk. **[I]**
- The approval model is still marketing-level. **[C/I]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Proposed vs accepted status for shared outputs** | **Steal** (Rooms) | When a Room produces a plan, mark it "proposal" until the owner accepts. Matches approval-first |
| **"Sharing a proposal doesn't share its sources"** | **Steal** (principle) | A rule for handoffs between Bots: hand over the artifact, not the grants behind it |
| "Does the work, then sends a short note of what it did" | Have / partial | Outcome-only notifications. Make the note a standard one-line after-action summary |
| Public "skills worth borrowing" gallery | Have | First-party Bot catalog + "Describe a Bot" |
| Ask a colleague's agent | N/A | One owner per install. Bot-to-Bot lookups inside one install already exist via handoffs |
| Answers as you on LinkedIn / Instagram | Skip | Impersonation. Against approval-first |
| Personal SaaS apps on a hosted subdomain | Skip | Needs public hosting. Self-hosted can't publish |

**10. Sources.** sauna.ai · sauna.ai/pricing · sauna.ai/apps · sauna.ai/blog · sauna.ai/blog/sauna-2 ·
sauna.ai/blog/multiplayer · trustpilot.com/review/sauna.ai

---

## 4. Talorys (rociiu/talorys; MIT)

**1. What it is / who it's for.**
- "Your personal AI agent. Your own cloud."
- A single-user assistant (chat, memory, tasks, notes, projects, reminders, routines) deployed into the user's own Cloudflare account with `npx create-talorys@latest`.
- For people who want an owned, free assistant. **[C]**

**2. Pricing and gating.** Free and open source. It runs on Cloudflare's free tier: Workers AI gives
10,000 "neurons" a day, which HN priced at about $0.11. **[C/R]**

**3. Architecture.** **[C, README]**
- **Runs where:** Pages + a Pages Function → service binding → a **private Worker with no public URL** → one Agents-SDK Durable Object with SQLite. **Model:** Workers AI `@cf/zai-org/glm-4.7-flash`.
- **Memory:**
  - editable facts;
  - optional semantic recall (bge-m3);
  - **memory history**: "when you say you sold your car, Talorys asks you whether the old one is now a past fact". Conflicts are decided by **Clef**, Cloudflare's decision model: only a confident "supersedes" (≥0.8) auto-applies, and everything else goes to review.
- **Approvals:**
  - owner approval for destructive actions;
  - **approvals bound to what was shown**: the card shows a snapshot, the commit re-validates it, and edits/imports between proposal and click are refused;
  - `propose_task_plan` creates nothing until the owner confirms.
- **Scheduling:** Durable Object alarms for reminders, digests and AI routines. Caps per day on AI requests, scheduled AI runs and embeddings. "Simple reminders and task digests never use AI."
- **Surfaces:** a PWA plus **E2E-encrypted Web Push**, and personal access tokens for scripts and other assistants.
- **Multi-agent:** none (it refuses Agents-SDK sub-agent routes).

**4. Current feature list.** See §5. Before 10-10: chat, memory, tasks, notes, reminders. **[C]**

**5. Last 30 days.** The project was created 10-10.
- **What changed since research 11:**
  - Stars went from 964 to **1,371** (118 forks).
  - Five releases (0.1.3 → 0.1.7, 10-11 to 10-19).
  - A wave of security and approval hardening from outside contributors.
  - Research 11's "No MCP or web access" still holds for web access, but PATs now let outside tools read and write data.

| Date | Shipped **[C, commits/PRs]** |
|---|---|
| 10-11 | Owner approval for destructive actions; **imported backups treated as untrusted** (automations arrive paused); single-Worker deploy; every model call counted against the daily budget |
| 10-12 | Memory history + conflict review; daily AI usage shown in the chat header |
| 10-13 | **#27 approvals bound to what was shown**; **#22 memory conflicts decided with Clef**; Web Push; "newer version available" notice with an opt-out |
| 10-14 | Token provenance and per-model consumption estimates; login stays reachable during a distributed attack |
| 10-15 / 10-16 | Find tasks, notes and automations by meaning; edit automations; **#60 personal access tokens** (read-only or read/write, revocable) |
| 10-17 | Automation run history; overlapping/stuck runs fixed; rescheduling to a past time refused |
| 10-20 / 10-22 | i18n + Korean; **#80 AI task planning with owner-confirmed plans** (atomic, idempotent, 24 h draft expiry) |

**6. What users love.**
- "This was very easy to set up and play around with." (HN, tln, 50036900, 10-10) **[R]**
- 331 points / 155 comments; @who came in from HN and contributed semantic recall (PR #10). **[C/R]**

**7. Why they churn / complaints.** **[R]**
- "Self-hosted" is disputed: "So instead of relying on someone's hosted service, this is relying on someone's 4 hosted services?" (muvlon, 50031887).
- Small free model: "I spent 500 [neurons] in a few minutes of chatting until I realized the tasks I had in mind aren't possible." (tln)
- Recall misses: "I added a memory entry for 'I am a vegetarian'… It gave me options for chicken and salmon" (andrewdb, 50038159). Semantic recall was the fix.
- Cloudflare billing worries (hung, 50032212).

**8. Security incidents / trust issues.**
- No incident. **[C]**
- PR #27 documents gaps that were fixed: the agent could erase a note with `content: ""` without approval, and an approval could act on changed content. "none is reachable without a login". **[C]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Approvals bound to a snapshot** (card shows exactly what changes, e.g. "Rewrite note 'Trip plan' (24 → 9 characters)"; payload stored with the proposal; re-validated on commit) | **Steal (top)** | Hardens approval-first: a card must approve *what was shown*, never a target id that has since changed |
| **Plan card: edit, then confirm atomically, exactly once** | **Steal** | Routine proposals from chat and "Describe a Bot" imports could use one editable proposal card plus an idempotent confirm |
| Destructive edits split into their own tool (append vs rewrite) | Steal (pattern) | Memory writes: appending is free, rewriting is a destructive card |
| **Memory supersession** (old fact → past, confirmed by a cheap classifier or by the owner) | Steal (later) | Fits plain-file memory as a "superseded" section. The classifier step is optional |
| Untrusted import → automations paused | Have | "Describe a Bot" arrives paused with no grants |
| Daily AI usage in the header | Have / partial | Caps exist; consider the inline meter |
| Personal access tokens for outside tools | Skip for now | Scoped device tokens exist. An external API raises exposure |
| Runs on Cloudflare | N/A | Our runtime is a local T3 server |

**10. Sources.** github.com/rociiu/talorys (README, commits, PRs #10 #22 #27 #60 #80) ·
rociiu.github.io/talorys · HN 50031614 (comments 50031887, 50036900, 50038159, 50032212)

---

## 5. OtoDock (otodock.io; OtoDock/oto-dock; Fair Source)

**1. What it is / who it's for.**
- "The agentic company OS": a self-hosted, multi-tenant platform where a team's agents run on **Claude Code or Codex on the company's own subscriptions** (or local models).
- Agents are organised into departments.
- For small companies. Solo-built by Dimitris, mostly "written using OtoDock itself". **[C]**

**2. Pricing and gating.**
- **Free to self-host up to 5 users.** Then Pro €25/mo (4–15 users), Team €69/mo (16–50), Business €199/mo (51–100), Enterprise.
- Fair Source: each release converts to Apache 2.0 after two years. **Not OSI.** **[C]**

**3. Architecture.** **[C]**
- **Runs where:**
  - Docker on your server;
  - each session in a **bubblewrap kernel sandbox with network isolation always on (pasta)**: private ranges, the LAN and cloud metadata endpoints are unreachable;
  - paired laptops and workstations connect over one outbound WebSocket.
- **Model / subscription:** a per-agent engine (Claude Code, Codex, a direct LLM API, or local models). **An account pool reads each account's usage from Claude and ChatGPT and sends new work "to the account whose weekly window resets first"** (1.6.1).
- **Memory:** persona, memory notes, workspace, knowledge, skills, tools.
- **Approvals:**
  - a fail-closed gate per tool;
  - "an agent cannot change the rules that judge its tools";
  - **"a change in what an app may do waits for your approval, said in plain words."**
- **Connectors:** an MCP catalog (catalog updates wait 7 days after release); vendor-hosted MCP over OAuth; GitHub tokens fetched per command.
- **Channels:**
  - a web dashboard and voice mode;
  - **phone via Twilio or Asterisk/FreePBX**, with a private folder and memory per caller and 90-day caller retention.
- **Scheduling:** cron, webhooks and one-time tasks; **end-of-turn "checks"** (a script, schema or rubric) send work back for rework.
- **Multi-agent:** departments with configured delegation, and meetings between agents.

**4. Current feature list.** See §5. Also: four sharing modes (personal-only through shared-only),
seven roles, an office suite in chat (Collabora), and per-user cost budgets, SSO and 2FA as standard. **[C]**

**5. Last 30 days.**
- **What changed since research 11:**
  - 191 → 193★, so adoption is flat.
  - Shipping is fast: six releases since 09-09.
  - **Usage-window-aware pooling of several subscription accounts** (1.6.1), which matters for policy.
  - Checks became a first-class feature (1.7.0).
  - Two GitHub security advisories (GHSAs) fixed.

| Date | Shipped **[C, release notes]** |
|---|---|
| 09-09 v1.6.0 | GPT-6 Astra; local models on paired machines; phone routes know the caller; "use my own browser" via the Playwright extension |
| 09-15 v1.6.1 | arm64 images; **account pool reads Claude/ChatGPT usage windows**; subscription-usage caps per user / pool, per day and week; then stop or fall back to API keys |
| 09-29 v1.7.0 | **Apps platform** (server + DB, wake on schedule/webhook, keys the agent never sees, capability changes need approval, rollback); share app/chat by password link; **checks at end of turn**; contributor role |
| 10-07 v1.7.1 | Share apps with people, agents or departments; documents pane beside the chat; MCP OAuth; Enter = newline |
| 10-13 v1.8.0 | Agents end/transfer calls; caller-language detection; **PIN-gated outbound calls**; **whole-install backup/restore script**; **"what's new" dialog**; GitHub tokens out of the agent env (GHSA-9m79-q4pv-8hfj); paired-machine file-write scoping (GHSA-6vfw-92r2-jw83); `rm -rf /` refused on every engine; a permission check that can't run denies; signed provenance + SBOM |
| 10-14 v1.8.1 | The update box names each new feature in a line or two |

**6. What users love.** **[R]**
- "Need of the hour, with Claude code subscriptions being allocated by the organisation… this bring your own subscription is thoughtful." (HN, sriyapaka, 49668538)
- "I didn't like the paperclip system with my main issue being that agents would go over daily budgets all too often. Looking forward to giving this a try." (nerdsnipe, 49640056)

**7. Why they churn / complaints.** **[R]**
- "the mobile site is pretty unusable on my device (Firefox, Android)… turned off by the 3d visualizations" (dtkav, 49632136).
- "3d animated wood panels on a forest floor??" (pjm331, 49634339).
- "they seem to rely heavily on the ~*~magic~*~ of LLMs" (madamelic, 49636281). The author replied that the backbone is deterministic.

**8. Security incidents / trust issues.**
- **GHSA-9m79-q4pv-8hfj**: GitHub tokens were in the agent's environment.
- **GHSA-6vfw-92r2-jw83**: a file from a paired machine could land outside the writer's permissions.
- Both fixed in 1.8.0. **[C]**
- **Policy:** pooling several consumer subscription accounts across a multi-user team, and routing by usage window, is the pattern research 11 §5 calls high ToS risk. **[I]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Capability-change approval "in plain words"** | **Steal** | When a Bot (or an imported Bot) asks for a new grant or a wider sandbox, show the diff as a sentence on the card |
| **End-of-turn checks** (script, schema or rubric → rework) | Steal (v-next) | Research 11 already ranked it; still unique. Pairs with routine "did nothing / failed" marking |
| **"What's new" box after an update, one line per feature** | **Steal** | Cheap, calm, fits the alpha cadence. Copy-only |
| **Whole-install backup/restore script** (refuses a newer backup) | **Steal** | One owner, plain files: a `bots backup` CLI is low cost and builds trust |
| "A permission check that cannot run denies the call" | Have / verify | Make sure the approval path fails closed |
| Egress isolation blocking the LAN and metadata endpoints | Have / verify | Our egress proxy should deny RFC1918 and 169.254.169.254 by default |
| Account pool by usage window | **Skip** | Multi-account routing on consumer plans is out of policy for us |
| Departments, multi-tenant roles, phone lines, apps platform | N/A | One owner. Phone and apps are out of scope |

**10. Sources.** otodock.io · otodock.io/pricing · github.com/OtoDock/oto-dock (releases v1.6.0 to
v1.8.1, GHSA links) · HN 49630606 (comments 49632136, 49634339, 49636281, 49640056, 49668538, 49647023)

---

## 6. Pizza Bot (pizza-bot-app/pizza-bot; Apache-2.0; developed at Amazon)

**1. What it is / who it's for.**
- "An inbox for long-running AI work." A local-first Electron app, web app and CLI. Agents run in the background.
- Finished work lands in **Unread**, and decisions waiting on you land in **Action**.
- Built by AWS solutions architects and released through the AWS Open Source blog. **[C]**

**2. Pricing and gating.** Free. **API keys only**: Bedrock, Anthropic, Gemini, OpenAI, OpenRouter,
Requesty (new in v1.2), or Ollama. No signup, no telemetry. **[C]**

**3. Architecture.** **[C]**
- **Runs where:** an api-server, with "only the api-server process must remain running". The author runs it in Docker on a home network and reaches it from a phone over Tailscale (HN).
- **Engine:** DeepAgents/LangGraph with **checkpointed runs** that survive disconnects.
- **Memory:** long-term memory per thread.
- **Approvals:** human-in-the-loop, as durable approval requests in Action.
- **Files:** **explicit read-only or writable folder grants; no default home-directory access.**
- **Sandbox:** none yet (only a QuickJS code interpreter); "deferred until after launch".
- **Connectors:** MCP (paste JSON, list tools) and plugins (Google Workspace Gmail + Calendar).
- **Triggers:** cron and webhooks.
- **Multi-agent:** skills become tool-scoped sub-agents, shown in an Activity panel.

**4. Current feature list.** v1.0.0 on 09-08 (public launch); Show HN 09-15 (61 points / 37 comments). **[C]**

**5. Last 30 days.**
- **What changed since research 11:**
  - 487 → **509★**.
  - v1.1 (09-19): configurable tool-call limit; PRs reviewed by Claude on Bedrock.
  - **v1.2 (10-02):** Requesty provider; the granted filesystem bridged into the eval sandbox; a searchable model combobox; MCP tool list and paste-JSON setup; truncated turns surfaced instead of failing silently; `responseSchema` enforced on skill workers.
  - **Google Workspace plugin** (merged 10-19).
- Still API-key only. **[C]**

**6. What users love.** **[R]**
- "agents will need their own ways to communicate and an asynchronous inbox/task system is a necessity" (HN, taylorhou, 49719663).
- "I've been playing around with GrokBot… but would much, much prefer an open source project to manage various asynchronous tasks" (boplicity, 49720486). That is direct evidence of demand for OpenBots' pitch.

**7. Why they churn / complaints.** **[R]**
- "a bit of jankiness during setup… 'New Chat' showing one model then hitting llama.cpp with another" (nucleardog, 49721762).
- "Why does it have to be a desktop app vs a self hostable web app?" (scottydelta, 49720280).
- "Why bother depending on DeepAgents and LangChain" (nzjrs, 49723174).

**8. Security incidents / trust issues.** None. Running without a sandbox is the known gap. **[C]**

**9. Steal / skip / N/A.**

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Global Unread + Action queues across all Bots** (folders don't hide items from them) | **Steal, if not shipped** | Research 11 ranked it #5. Still the cleanest "done / needs you" model. Copy the email idioms (pin, folders, filters) |
| Explicit folder grants, read-only or writable | Have | Per-Bot folders + bwrap |
| Enforced response schema on sub-agent output | Skip | Handoffs are chat-level |
| API keys / LangGraph runtime | N/A | We drive unmodified CLIs on subscriptions |

**10. Sources.** github.com/pizza-bot-app/pizza-bot (README, releases v1.0.0 to v1.2.0, commits) · HN 49713894
(comments listed above) · aws.amazon.com/blogs/opensource (linked by the author, not fetched)

---

## 7. Type.com: alive, short entry

- **Launched 2026-09-09 with $4M** (Lerer Hippeau, Haystack, Matchstick). **[C, x.com/fletchrichman/status/2097690238046900292]**
- The headline is now "Turn siloed agent automations into workflows your whole company runs on". The 09-09 Show HN pitch was "IDE for non technical people". **[C]**
- **Runtime:**
  - each turn runs a real harness (Claude Code, Codex, OpenCode, Gemini CLI) in a sandboxed VM with a cloud browser;
  - "Connect your Claude / Codex… those requests won't use credits";
  - **messages are billed to the author's own subscription** (Show HN 49626148). **[C]**
- **Pricing:** $50/mo (2 members, 100 credits), $100 (4, 200), $250. 14-day trial; admin alert at 80%. **[C]**
- **Notable features:**
  - workflows that mix agent, script and skill steps;
  - permissions "by user, Space, role, and tool call";
  - "credentials that never touch your code";
  - run history with **auto-retry that "prevents a duplicate Slack post"**;
  - **"Or have your agent set it up: `Read https://type.com/install.md and help me set up type.com`"**. **[C]**
- **Steal:**
  1. **An agent-readable `install.md`.** An OpenBots install guide that a user's Claude Code or Codex can follow on its own. Fits T3-first and costs nothing. **[I]**
  2. **Idempotent routine retries.** A retried run must not re-post. **[I]**
- **Threat:** the closest commercial BYO-subscription twin for teams. It is hosted, so it carries the consumer-plan ToS questions from research 11 §5. **[I]**

## 8. Poke: alive but quiet, short entry

- The site, pricing (Free / Pro $19 / Ultra $199 with pay-as-you-go top-ups) and **Poke Human** (on Ultra) are unchanged. **[C]**
- The docs now list **Apple Messages, Telegram, WhatsApp and RCS**, and Poke is "available in all regions". Research 11 also listed SMS. **[C]**
- **Websites at `yourname.poke.site`** were already in the FAQ by the 2026-08-30 Wayback copy. **[C]**
- **No first-party product post found since the 2026-07-23 Cognition deal.** @interaction's recent timeline is all retweets. Cognition's blog has no Poke item after 07-23 (Devin, SWE-2, Series E at $48B on 09-08, $1B run-rate on 09-25). **[C/I]**
- Love is still loud **[R]**:
  - "the email monitoring from poke… is still superior to any other agent i've ever used" (x.com/adonisautomates/status/2112981620869439987, 10-21);
  - "the best system still with Poke Human" (x.com/mattyunhinged, 2111909837340873031, 10-18).
- TechCrunch's 10-10 roundup credits Poke as the first agent approved on Apple Messages for Business (June). It calls the Cognition price "low nine figures". **[R]**
- Read: brand halo, product parked while Cognition folds the team into Devin. **[I]**

## 9. Obituaries (one line each)

- **Martin** (trymartin.com, YC S23): site up, but the last blog post was 2025-04-23 and the iOS app was last updated 2026-01-01. TechCrunch still lists it at $21/mo (10-10). Dormant. **[C/R]**
- **Fleet** (github.com/sand0vvv/fleet, 4★, MIT; Telegram-topic CC/Codex wrapper): last push 2026-07-29. Dead. fleetai.com is an unrelated company that builds RL environments. **[C]**
- **Locum** (HarjjotSinghh/locum, 11★): last ship v0.7.0 on 09-13 (daily caps, `--doctor`). The four-invariants contract is still worth citing. Dormant. **[C]**

---

## 10. New startups in this space since 2026-09-22

| Product | What / when | Note for OpenBots |
|---|---|---|
| **Tab** | Errand agent over iMessage/WhatsApp; **out of stealth Oct 2026 at a $300M valuation** **[R, TechCrunch 10-10]** | Consumer texting-agent money keeps flowing |
| **Wajo "Fo"** | Consumer agent with **its own email, phone number and card**; public in Sept 2026; free + Pro **[R]** | Same identity bet as Cue |
| **Underdog** | Privacy-first assistant, **on-device model**, Mac/Windows, invite beta early Oct **[R]** | Closest consumer framing to local-first |
| **Fambot** | Family "chief of staff" over SMS; beta Sept; $3.5M pre-seed **[R]** | Vertical |
| **Alter** (YC S25) | Launch HN 10-21 (66 points): **an access-control proxy for multi-user agents**; per-request end-user identity; holds downstream credentials **[C/R, HN 50176908]** | Validates the Executor vault's "credentials never enter the agent" |
| **Omnara** | Show HN 10-21 (107 points): open-source durable-agents API; Postgres state, sandboxes, secrets, RBAC. Pivoted from a CC/Codex phone remote **[R, HN 50183892]** | Remote-control wrappers are moving to cloud-durable agents |
| **Lemma.work** | OSS "AI coworkers your whole team can share", Show HN 09-29; the first comment asks "how is this different from grokbot?" **[R]** | Small |
| **Octos** | "Scheduled personal agents with cost caps and one-click export", Show HN 10-15 **[R]** | Same caps idea |

Context changes (outside this cluster, noted for the orchestrator) **[R, TechCrunch 10-10]**:
- Instinct is now reported at a **$10B valuation after a $1B raise (Sept 2026)**. Research 11 had $2.5B.
- Meta **Muse** hit #1 on the App Store (HN 49760198, 09-18).

---

## 11. Cross-cluster read for OpenBots [I]

1. **The field is converging on OpenBots' shape:**
   - OtoDock and Type.com both run real CC/Codex CLIs on the user's subscription;
   - Pizza Bot and Talorys are self-hosted, approval-first single-owner assistants;
   - HN users ask outright for an "open source GrokBot" (Pizza Bot thread).
2. **The quality bar on approvals rose this month.**
   - Talorys binds approvals to a snapshot and re-validates on commit.
   - OtoDock words capability changes in plain language and fails closed when a check can't run.
   - Lindy splits decisions ("Quick questions") from tool approvals.
3. **Policy separates us from OtoDock:** it pools several subscription accounts by usage window for teams. **We should keep saying "one owner, one subscription, unmodified CLI".**
4. **Consumer texting agents are a money tide** (Tab, Wajo, Instinct at $10B), not a direct threat. OpenBots' phone loop is PWA + Push. The dropped Telegram bridge stays dropped.

---

## Sources (all URLs used)

- **Lindy:** https://www.lindy.ai · https://www.lindy.ai/pricing · https://www.lindy.ai/changelog ·
  https://docs.lindy.ai/teammate/memory · https://docs.lindy.ai/teammate/setup ·
  https://docs.lindy.ai/teammate/watch-and-learn · https://www.trustpilot.com/review/lindy.ai ·
  arctic-shift.photon-reddit.com (r/automation comments pdknnxn, pi0sdro and thread t3_1ssqsqh)
- **Manus / Cue:** https://cue.im · https://manus.im/blog · https://manus.im/blog/introducing-manus-2-0 ·
  https://manus.im/blog/manus-resumes-independent-operations · https://manus.im/blog/a-note-to-our-users ·
  https://itunes.apple.com/lookup?id=6808613358 ·
  https://itunes.apple.com/us/rss/customerreviews/id=6808613358/sortby=mostrecent/json ·
  https://syndication.twitter.com/srv/timeline-profile/screen-name/ManusAI · HN 49888927
- **Sauna:** https://www.sauna.ai · https://www.sauna.ai/pricing · https://www.sauna.ai/apps ·
  https://www.sauna.ai/blog · https://www.sauna.ai/blog/sauna-2 · https://www.sauna.ai/blog/multiplayer ·
  https://www.trustpilot.com/review/sauna.ai
- **Talorys:** https://github.com/rociiu/talorys (README; PRs 10, 22, 27, 60, 80; commits) ·
  https://rociiu.github.io/talorys/ · https://news.ycombinator.com/item?id=50031614
- **OtoDock:** https://otodock.io · https://otodock.io/pricing · https://github.com/OtoDock/oto-dock/releases ·
  https://github.com/OtoDock/oto-dock/security/advisories/GHSA-9m79-q4pv-8hfj ·
  https://github.com/OtoDock/oto-dock/security/advisories/GHSA-6vfw-92r2-jw83 ·
  https://news.ycombinator.com/item?id=49630606
- **Pizza Bot:** https://github.com/pizza-bot-app/pizza-bot (README, releases) ·
  https://news.ycombinator.com/item?id=49713894
- **Type.com:** https://type.com · https://type.com/pricing · https://news.ycombinator.com/item?id=49626148 ·
  https://x.com/fletchrichman/status/2097690238046900292 (via api.fxtwitter.com)
- **Poke:** https://poke.com · https://poke.com/faq · https://poke.com/docs ·
  http://web.archive.org/web/20260830085227/https://poke.com/faq · https://cognition.com/blog ·
  https://syndication.twitter.com/srv/timeline-profile/screen-name/interaction ·
  https://x.com/adonisautomates/status/2112981620869439987 · https://x.com/mattyunhinged/status/2111909837340873031
- **Obituaries:** https://www.trymartin.com · https://www.trymartin.com/blog ·
  https://itunes.apple.com/lookup?id=6453473083 · https://github.com/sand0vvv/fleet · https://www.fleetai.com ·
  https://github.com/HarjjotSinghh/locum
- **New entrants / context:** https://techcrunch.com/2026/10/10/all-the-ai-agents-that-can-live-in-your-text-messages/ ·
  HN 50176908 (Alter), 50183892 (Omnara), 49889817 (Lemma.work), 50104736 (Octos), 50059096 (Agent37),
  49760198 (Muse) · hn.algolia.com search API (queries: personal agent, AI teammate, always-on agent,
  AI employee, ai assistant imessage, personal assistant, AI coworker; Show/Launch HN since 2026-09-22)

**Not verified:**
- Sauna user praise: none independent found.
- Poke release activity after 07-23: none found, so it may be shipping quietly.
- The "reacquired by China" claim in a Cue App Store review: contradicted by Manus's own posts.
- Cue pricing after early access.
- The AWS Open Source blog post on Pizza Bot (linked, not fetched).
- TechCrunch facts (Tab, Wajo, Underdog, Fambot, Instinct $10B) are second-hand **[R]**.
