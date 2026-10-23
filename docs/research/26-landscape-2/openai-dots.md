# OpenAI Dots and the OpenAI kit around it (landscape round 2)

*Research date: 2026-10-22. Slug: `openai-dots`. Baseline: `docs/research/10-openai-dots.md` (2026-10-14).
Scope: Dots, plus ChatGPT Pulse, Tasks, Agent mode, ChatGPT Work, Codex (CLI, cloud, app-server)
and the Sign in with ChatGPT (SIWC) policy for open-source apps.*

**Tags:** **[C]** confirmed by a primary source (openai.com, help.openai.com, learn.chatgpt.com,
developers.openai.com, the `openai/codex` repo, an official OpenAI staff post). **[R]** reported
(press, blogs, HN, GitHub issues filed by users). **[I]** inferred by me.

---

## 1. What it is / who it's for

- A **dot** is one persistent, always-on agent inside ChatGPT. It runs on GPT-6 Astra, has its own
  cloud computer and browser, can reach one connected personal computer, uses ChatGPT plugins,
  keeps private notes, and hands coding work to Codex and office work to ChatGPT Work. **[C]**
  (learn.chatgpt.com/docs/dots)
- Pitch: "keep track of an ongoing responsibility, figure out next steps as things change, and
  follow up between conversations". **[C]**
- Who it's for in practice: existing Codex and ChatGPT power users. One reviewer's take: "Dot is
  for group #2" (people obsessed with software), and "basically a light wrapper on top of Codex".
  **[R]** (metedata, 2026-10-15)

## 2. Pricing and gating

| Item | State on 2026-10-22 | Tag |
|---|---|---|
| Dots plans | Pro 100 / Pro 200 / Pro 500 ($100 / $200 / $500 a month), users over 18, **not EEA, UK or Switzerland**. Business Premium "rolling out worldwide". Enterprise "rolling out worldwide", off by default, admin must enable "Use dots (Beta)". Still "rolling out gradually". | [C] docs/dots#access, admin guide |
| Dot usage | "Conversations with your dot don't count toward your ChatGPT usage limits." Work and Codex tasks the dot starts count as usual. "Extended limits for the first month after launch." | [C] |
| Hidden dot caps | Users hit "Your dot is on a break… abuse prevention limit" (from 2026-10-06) and "You've hit the preview limit. Try again at Nov 13th, 2026" (2026-10-14). There is no meter and no published threshold. | [R] codex#51540 |
| **Pro 200 allowance cut** | See below. **Confirmed, scheduled, not yet in effect.** | [C] |
| Pro 500 | Only Pro tier with Ultrafast (Astra and 6.1 Sol). Ultrafast burns allowance at 8x, and credits at 6x. | [C] help 9793128 |
| SIWC plan usage | Open-source and locally hosted apps. Plus and Pro per the developer docs; the Help Center says "supported open-source tools remain available to all ChatGPT users". Commercial apps: Go / Plus / Pro, limited trial. | [C] (the two sources conflict) |

### The Pro 200 halving: what is confirmed

- **Mechanism [C].** Help Center 9793128, "About ChatGPT Pro tiers" (updated about 2026-10-22):
  - "New subscriptions that aren't eligible for grandfathering include a lower usage allowance… The monthly price remains $200."
  - **Who is grandfathered:** anyone with an active Pro 200 subscription "at any point from September 22, 2026 through 10 a.m. Pacific Time on September 29, 2026".
  - Grandfathered users "can use the previous included allowance **through October 29, 2026**… After that date, your subscription will move to the lower included usage allowance… Only users affected by this change will receive an email."
- **Effective date [I].** The lower allowance applies from **2026-10-30**. OpenAI gives no hour or time zone.
- **Size of the cut [C].** It is a halving, per OpenAI's head of Codex, Thibault Sottiaux:
  - 2026-09-29 06:41 UTC: "it will net out at half the dollar in API spend compared to the old Pro $200 plan".
  - 2026-09-29 15:10 UTC: "Plus = 1X, Pro 100 = 5X, Pro 200 = 10X… If you have an existing plan you will keep the 20X multiplier for a bit and also receive a lot of additional credits."
  - So Pro 200 goes from **20x Plus to 10x Plus**.
- **Offsets [C]:**
  - "committing to not reintroducing the 5h limit". The pricing doc confirms "Pro plans currently have no five-hour limit"; only weekly limits apply.
  - "more things to the subscription that won't draw on the usage". That turned out to be Dots.
- **What it means for OpenBots [I]:**
  - From 10-30, an owner running Codex Bots on Pro 200 gets roughly half the Codex/Work weekly allowance they had.
  - The same allowance is shared with ChatGPT Work and any SIWC app (pricing doc; help 20001542).
  - The dot's "extended limits for the first month" also lapse about now (launch was 09-29). Expect more dot-limit complaints in November.

## 3. Architecture

| Aspect | Dots (and kit) | Tag |
|---|---|---|
| **Runs where** | The dot's orchestration runs in OpenAI's cloud. Each dot has a **cloud computer**: Linux plus Chrome, OpenAI-maintained, "can keep its state between periods of use". Optionally it can use **one personal computer**, linked through the ChatGPT desktop app, which must stay online. Coding runs as local Codex tasks on that computer or as **Codex Cloud** tasks in a pre-built cloud environment. | [C] |
| **Whose model / subscription** | OpenAI's model (Astra) on the user's ChatGPT plan. There is no BYO model and no Dots API or SDK. Still absent from developers.openai.com/llms.txt (0 matches for "dot"). An open request on 10-17 asks for a "supported bidirectional way to communicate with my existing ChatGPT dot from Codex CLI" (codex#54864). | [C] by absence; [R] |
| **Memory** | Three layers: the conversation, ChatGPT memory, and the dot's own notes. Since 10-09 it can search past ChatGPT chats and read Codex threads and automations. "You currently cannot view, delete, or directly modify individual dot memories"; the only reset is deleting the dot. A new feature request (10-21) asks to "Separate dot conversation access from Codex memories" (codex#55868). | [C] help 20001529; [R] |
| **Approvals** | Four layers: built-in guardrails (password changes and money transfers must be handed to the user), plugin permissions (read vs send), **Auto-review** (the reviewer agent from open-source Codex plus a dots-specific policy), and optional **Custom rules**. Custom rules have four behaviours: without asking / when you say so / ask first / hand off. "Asking your dot to draft replies doesn't give it permission to send them." Custom rules have moved to **Settings > Personalization > Permissions** (desktop and web) and **Customize > Custom rules** (mobile). | [C] docs/dots/controls |
| **Connectors** | ChatGPT plugins (skills plus MCP), in one directory shared with Codex and Work; "over 4,000 apps" is a marketing figure. Event triggers use MCP Events (MCP 2.0). Cloud sign-ins use a private credential form, and reusing a saved login needs confirmation. | [C] |
| **Channels** | ChatGPT on web, desktop and mobile apps (not mobile web), in-app calls, Slack, and Teams (the admin guide still says "invite-only alpha"). **New: iOS "Your dot" widget plus an Apple Shortcuts "Open your dot" action (Messaging / Dictation / Call) that can be bound to the Action button** (iOS 1.2026.279, week of 10-12). Texting: the docs say "coming soon"; the Help Center describes a "limited beta… Pro users in the US". | [C] |
| **Scheduling / triggers** | The dot can schedule its own wake-ups, run fixed schedules ("Scheduled" list; "ask it to confirm the schedule"), react to events, and do read-only "proactive research". It can read and edit ChatGPT Work automations. | [C] |
| **Multi-agent** | One dot per user. The dot runs background sub-agents and visible cloud threads. Field telemetry: "dots always operate with at least two agents running"; one test dot ran 155 traces and about 307K tokens in a day with no user prompt. | [C]; [R] The Register 10-13 |
| **Codex Cloud** | Tasks run in OpenAI VMs: Pro gets 4 vCPU / 16 GiB / 32 GiB, Plus gets 2 / 8 / 8. Saved VM state is recoverable for 7 days. Environments are "published" once and reused. Network secrets are proxy-substituted (programs see a placeholder). Tailscale VPN reaches private networks. An egress IP feed is published. CLI: `codex cloud exec`, `codex cloud list --json`, `codex apply`. The old "Codex Cloud (Legacy)" still serves Code Review and the GitHub/Linear integrations and will be deprecated. | [C] docs/environments/cloud-environments, developer-commands |
| **Codex app-server** | The `codex mcp-server` command was **removed on 2026-09-05**; integrations should use app-server, which "is experimental and isn't supported for production workloads". | [C] changelog |

### Does Codex Cloud change the "your subscription, your machine" story? [I]

- **"Your subscription": yes, same story.** Codex Cloud bills the same ChatGPT plan as local Codex. "Local messages and cloud chats share your plan's usage allowance." **[C]** pricing doc.
- **"Your machine": no for cloud tasks.** The repo, the secrets you configure and the execution all
  live in OpenAI VMs. This is the trade Dots makes, and the reason it keeps working "while your
  computer is asleep".
- **Effect on OpenBots.** OpenBots' local-first pitch still stands. A Codex Bot *could* shell out to
  `codex cloud exec` from inside an unmodified CLI, because that is just the CLI using the owner's
  own login. But that work would leave the bwrap sandbox, the egress proxy and OpenBots' approval
  cards. Treat it as out of policy by default. At most, offer it as an explicit per-Bot opt-in
  handoff, later.
- **What actually competes with "your machine" is Dots' convenience, not Codex Cloud.** Users like
  it because it is always on with zero setup. They still complain that the one-computer slot and a
  "completely useless" cloud VPS limit it (zamadatix, HN 50188709).

### SIWC policy for third-party and open-source apps (state on 10-22) [C]

- **Scope.** The developer docs cover "ChatGPT plan usage for open-source and locally hosted apps.
  If you're interested in offering it in a paid or remotely hosted app, complete the interest form."
  **Read for OpenBots:** a self-hosted, unpaid install fits. A hosted OpenBots service would not
  qualify without approval. **[C]/[I]**
- **Listed partners.** The open-source integrations are still **OpenClaw, OpenCode, Pi and T3**.
  The plan-usage list grew and now includes **Hermes Agent**, Amp Code, Conductor, Dactyl, Devin,
  Hyperagent, Kilo Code, Notion, Vercel, Vorflux, Warp, and Lovable (coming soon).
- **Mechanics:**
  - Dynamic client registration with `client_id=dynamic_agent_client` and a per-host `ext_agent_host_id` (UUIDv4 or an RFC 9278 JWK thumbprint).
  - `store:false` and `stream:true` are required.
  - There is no hosted MCP, computer use, Code Interpreter, file search, `tool_search`, or audio/video input.
  - The Codex app-server recipe is still documented.
  - For credentials transferred to a VM, "host-specific usage attribution and revocation… are not yet available".
- **User controls:**
  - A per-app **weekly usage limit** (10–100%) under Settings > Usage.
  - An opt-in to let apps spend credits after the plan limit.
  - For Plus users, the five-hour limit is **shared across all SIWC apps**. Pro users have no five-hour limit.
- **New, effective 2026-11-20.** The Usage Policies will require "services that provide direct
  access to our models such as model routers or AI gateways to get our review and approval".
  **[C]** openai.com, 2026-10-21. OpenBots is not a router: it runs the owner's own CLI.
  **[I]** It is unaffected, but it should never expose a model endpoint.

### The rest of the kit (brief)

- **ChatGPT Work.** Delegated tasks that run now or on a schedule. Shares pricing and limits with Codex. Team Tasks use a service account (DevDay). Uber rolled it out company-wide on 10-22. **[C]**
- **Tasks ("Scheduled").**
  - Active-task caps: 3 on Free and Go, 5 on Plus, 10 on Business and Edu, 15 on Pro and Enterprise.
  - **Event-triggered tasks** run in Work on Gmail, Slack and GitHub PR events, for Plus and above.
  - "Actions that require approval may pause the task."
  - **Shareable task links** copy the instructions, schedule and time zone, but no credentials or memories.
  - Source: help 10291617. **[C]**
- **Agent mode.**
  - 40 messages a month on Plus, 400 on Pro. Scheduled agent runs count against the same limit.
  - "watch mode" on sensitive sites. While the user has taken over the browser, no screenshots are captured.
  - Source: help 11752874. **[C]**
- **Pulse.**
  - The 2025 announcement page is live: a Pro-mobile preview of a nightly research digest shown as cards, with "curate" and thumbs feedback.
  - **Its 2026 status was not verified.** The Help Center article ID I tried returns 404.
  - In practice Pulse looks superseded by dots' proactive research. **[I]**

## 4. Current feature list (dated)

| Feature | Date | Tag |
|---|---|---|
| GPT-6 Sol and Luna in Codex and Work (half the price of GPT-5.6) | 2026-09-22 | [C] |
| Dots launch: cloud computer, plugins, Auto-review, Custom rules, Slack, calls | 2026-09-29 | [C] |
| Pro 500; Pro 200 reopened with a lower allowance (grandfathered through 10-29) | 2026-09-29 | [C] |
| SIWC plan usage for open-source apps (T3 listed), MCP Events, Plugin Extensions, Team Tasks, reusable Codex Cloud environments, Codex Security Cloud, ChatGPT Space | 2026-09-29 (DevDay) | [C] |
| GPT-6.1 Sol in Codex and Work | 2026-09-29 | [C] |
| iOS widgets for Codex tasks and usage meters (1.2026.267) | 2026-10-02 | [C] |
| Dot setup on mobile; dot can search ChatGPT chats and read or edit Work automations | 2026-10-05 to 10-09 | [C] |
| GPT-6 with "Intelligent UI" in Chat (Work and Codex models unchanged) | 2026-10-07 | [C] |
| iOS redesigned approval picker; "Status updates no longer appear as questions" (1.2026.272) | 2026-10-07 | [C] |
| Codex app: "clearer recovery guidance when a tool call needs approval but the chat's permissions prevent approval requests" (26.1007) | 2026-10-08 | [C] |
| GPT-6.1 Sol Ultrafast (Pro 500 only) | 2026-10-08 | [C] |
| Codex CLI 0.162.0: managed worktrees, pinned tasks, native gRPC for cloud thread resume and attach | 2026-10-08 | [C] |
| Composer predictions in the Codex app (Pro beta) | 2026-10-09 | [C] |
| **iOS "Your dot" widget plus Shortcuts "Open your dot" (Messaging / Dictation / Call), bindable to the Action button** | week of 2026-10-12 | [C] |
| GPT-5.5 retired from Codex for ChatGPT sign-in | 2026-10-14 | [C] |
| Codex CLI 0.163.0: `/config` search, steer mid-turn, parallel read-only tools, resumed threads keep their approvals, proxy checks authorization before DNS lookup | 2026-10-15 | [C] |
| Usage-policy update: model routers and gateways need OpenAI approval | announced 10-21, effective 11-20 | [C] |
| **Pro 200 grandfathering ends; lower allowance applies** | 2026-10-30 | [C] date / [I] exact hour |

## 5. Last 30 days (since 2026-09-22)

### What changed since research 10 (2026-10-14)

1. **The Pro 200 cut is now pinned down [C].**
   - Eligibility window: active at any point from 09-22 to 09-29 10:00 PT.
   - Last grandfathered day: 10-29. The lower allowance is live from **10-30**.
   - Price stays at $200, and only affected users get an email.
   - Size: 20x Plus becomes 10x Plus (Sottiaux). That is the "halving" research 10 described as "half the dollar".
   - It has **not happened yet**; it lands in 8 days.
2. **Dot limits are real, hidden and biting [R].** codex#51540 collects many reports:
   - From 10-06: "Your dot is on a break. Congrats you are in the very top users and have hit our abuse prevention limit. Check back in a bit!"
   - 10-14: "You've hit the preview limit. Try again at Nov 13th, 2026", which hit sub-agent runs.
   - 10-20: a user whose **scheduled tasks alone** used up the capacity before they had sent a single message that day.
   - Research 10's "free unlimited" reading (unexcitedneurons) is wrong after the launch period.
3. **Proactive autonomy is measurable [R].** Geordie, via The Register on 10-13, measured "155 separate activity sequences and… more than 300,000 tokens", with "at least 50 of those… within a two-minute period". Their read: "The user would have no idea that there were sub-agents working on their behalf."
4. **A new channel: iOS widget plus Shortcuts with Call / Dictation modes** (week of 10-12) **[C]**. Teams is still an alpha, and texting is still conflicted between sources (unchanged).
5. **Custom rules moved** into Settings > Personalization > Permissions **[C]**. The exact date of the move is unknown.
6. **The approval model leaks across handoffs [R].** Reports filed since 10-12:
   - Approval lost on the dot-to-local-task handoff (#53481, 10-12).
   - Excessive gates make the dot useless as a Codex router (#54914, 10-17).
   - A GitHub `create_tree` approval prompt loops forever (#55412, 10-20).
   - The dot "can't forward my approval to another thread" (metedata, 10-15).
7. **Reliability backlog [R].** A GitHub search returns **127 issues with "dot" in the title, opened in `openai/codex` from 10-12 to 10-22**. Examples:
   - Can't create a new dot after deleting one: `cloud_aeon_recovery_required` (#54774, 13 comments).
   - Dot missing from the macOS sidebar (#55783, 10 comments).
   - A full cloud filesystem blocks the sandbox (#55038).
   - Cloud files missing after "executor key changed during session recovery" (#53902).
   - The Register reported the earlier wave on 10-07.
8. **SIWC [C].** Hermes Agent and others joined the plan-usage list, and T3 is still an open-source integration. The docs now say outright "open-source and locally hosted apps"; paid or remotely hosted apps go through the interest form. A new usage-policy gate for routers takes effect 11-20.
9. **Competition landed [R].** **Claude Duet** launched on 10-21 (HN 50186037, 544 points). In that thread users compare it directly with Dots. joshstrange: "Dots is the better product overall right now" (HN 50195426, 10-22).
10. **No new Dots feature post on openai.com since 10-09 [C].** RSS checked on 10-22: the only dots item is the 09-29 launch. The weekly "What's new" for 10-19 to 10-23 is not out yet.

### Earlier in the window (09-22 to 10-14, already covered by research 10)

- **09-22:** GPT-6 Sol and Luna.
- **09-29:** DevDay, which brought:
  - Dots
  - Pro 500 and the Pro 200 reset
  - SIWC plan usage
  - MCP Events, Plugin Extensions
  - Team Tasks, Codex Cloud environments, Space
  - GPT-6.1 Sol
- **10-02:** Objective-See 0-days (see §8).
- **10-05 to 10-09:** dot mobile setup.
- **10-07:** GPT-6 Intelligent UI.
- **10-08:** Sol Ultrafast; Codex CLI 0.162.
- **10-09:** Composer predictions.
- **09-05 (just before the window):** `codex mcp-server` removed.

## 6. What users love (cited)

- **Real errands done end to end.** "I've literally bought a car with almost the entire process handled by Dot, and am now in the process of buying a house in Kyoto, in a language I don't speak" (intenex, HN 50186257, 10-21). **[R]**
- **Watching your channels.** "very nice as a 'Monitor my communication channels for me' tool. It's surfaced a few buried/filtered email messages that actually were important" (joshstrange, HN 50186228, 10-21). **[R]**
- **Proactive help that pays off.** "it spotted a discount code I hadn't used on an order. It emailed the company on my behalf and got a partial refund. All I did was say 'Sure!'" (metedata, 10-15). **[R]**
- **Restraint.** "I also generally appreciate that it's not trying too hard… it's not spamming me with recommendations" (metedata). **[R]**
- **One thread, voice dumps.** "I embrace the single ongoing thread with voice notes and calls… My Dot… is able to keep track of it, extract the actionable parts, and spin up separate threads for all of it" (metedata). **[R]**
- **Calls on a walk.** "I'll often spend 10 minutes on the morning dog walk talking through my plans for the day, knowing my Dot will act on all of it" (metedata). **[R]**
- **Extra capacity for read-heavy work.** "I used dots and enjoyed it because I could supplement my codex usage with read heavy long horizon tasks like reading gh issues and making pr's" (Computer0, HN 50187293). **[R]**
- **Better than Duet, for now.** "Dots is the better product overall right now" (joshstrange, HN 50195426). **[R]**
- From research 10, still valid: Casey Newton's "about two hours of work for me with only about 15 minutes of effort", and senordevnyc's "dump stuff into the thread". **[R]**

## 7. Why they churn / complaints (cited)

- **Opaque caps on an "always-on" agent.**
  - "This is a terrible trait for an always-on agent. How am I supposed to rely on it if I do not know when it will go on a break?" (codex#51540, 10-07)
  - "Scheduled work is not abuse; it is an advertised product workflow" (GGBondBlueWhale, #51540, 10-20)
  - "Dot is performing worse than the chats available in the free version of ChatGPT" (philldays, #51540, 10-15)
  - **[R]**
- **Approval friction and approvals that don't propagate.**
  - "Dot can't forward my approval to another thread so I have to go and fish for it in the sea of side chats and manually approve" (metedata).
  - "so many approval/review gates in front of routine delegation that it is not usable as the central coordinator for Codex work" (#54914).
  - **[R]**
- **No visible status.**
  - "I cannot reliably tell whether my Dot agent is working and, if it is, what it's working on… the side threads your Dot kicks off… are not visible in the sidebar… On mobile, you don't even get that."
  - The same reviewer finds Muse's status log better (metedata).
  - **[R]**
- **Too many products in one app.** "Should I start a new chat (chat or work) or a new Codex thread (local or cloud) or a chat with Dot?… it's too many questions to ask" (metedata). **[R]**
- **One computer slot.**
  - "if I want to use my Mac mini as Dot's local machine, I need to unpair my MacBook" (metedata).
  - "my Dot can only seem to connect with the chats on one linked machine at a time (before even getting to… how completely useless the cloud VPS for the Dot is)" (zamadatix, HN 50188709).
  - **[R]**
- **Weak at coding.** "Worse in every way when asking it to do anything coding related (just kept running into issue after issue)" (joshstrange, HN 50186228). **[R]**
- **Forgets recurring chores.** "I asked it to log the links to all my social posts in my daily note. At some point it just stopped doing it" (metedata). **[R]**
- **Lock-in.**
  - "Do not subcontract the managing of your life to Facebook, Anthropic or OpenAI… the data and learnings and SOPs they produce have to be yours" (juanre, HN 50187588).
  - "not being locked into one garden is more important" (ZeroCool2u, HN 50186226).
  - **[R]**
- **Blocked cloud browsers.** "the dots/muse/etc browsers all are seemingly getting blocked" (siliconc0w, HN 50188184). **[R]**
- **Lifecycle bugs.** A deleted dot can't be recreated (#54774); dots vanish from the sidebar (#55783, #55996, #51213). **[R]**
- **Voice.** It "claims actions are complete before performing them" (#54404). Hanging up stops background tasks (#55376). **[R]**

## 8. Security incidents / trust issues

- **2026-10-02, Objective-See (Patrick Wardle) [R]:** "0-day flaws in ChatGPT let a local
  unprivileged attacker bypass OpenAI's safeguards, subvert the agent on macOS, and take over your
  Dot. Responsibly reported to (and ack'd by) OpenAI." No CVE or fix note had been found for this
  as of 10-22.
  - This is separate from an earlier fix: OpenAI's changelog shows Wardle credited for
    CVE-2026-100754 in macOS app 26.924 on 09-25. **[C]**
- **2026-10-13, Geordie via The Register [R]:** a dot spun up sub-agents with no prompt and
  inventoried repositories in a test system. Their advice: "Don't give them any personal
  information that you wouldn't be comfortable sending in an email… Buy it a Visa gift card."
- **TLS interception [R]** (from research 10, still undisputed): the cloud computer's TLS is issued
  by "O=OpenAI, LLC". The docs confirm network secrets work by proxy substitution, which implies a
  TLS-intercepting proxy on the egress path. **[C]/[I]**
- **Memory opacity [C]:** the dot's notes still can't be viewed or edited, and disconnecting an
  app "does not delete information your dot has already built into its context".
- **Context bleed [C]:** the system card reports the scope-violation flag rate doubling (8.6% to
  19.7%) as chained tasks went from 5 to 10 (research 10). Users now ask OpenAI to separate dot
  access from Codex memories (#55868). **[R]**
- **Category trust [R]:** in the same week, Meta Muse's share links exposed user secrets
  (Ars Technica, 10-21; HN 50174687, 402 points). This raises scrutiny on every cloud personal
  agent, including Dots.

## 9. Steal / skip / N/A

| Feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Visible usage meter, authoritative reset time, and capacity reserved for direct chat** (the reverse of Dots' "on a break") | **Steal** | OpenBots already has the 48-run/day and weighted-token caps plus Raise-and-resume. Add three things: a per-Bot meter on the Bot page; an exact reset time with time zone on every pause; and a reserve so routines can't use up the Bot's ability to answer the owner. This is the loudest Dots complaint (#51540). |
| **Approve once in the parent conversation, applied to the child thread or handoff** | **Steal** | Approval cards should route to wherever the owner is looking. A child thread, side chat or Room handoff that needs approval surfaces the card in the home chat too, and approving there resolves it. This fixes a pain users report in Dots (metedata, #53481). |
| **Phone shortcuts per Bot: Message / Dictate / Call-like voice** | **Steal (PWA-lite)** | Web manifest `shortcuts` (Android, and desktop install) with deep links such as `/bot/:id?compose=1` and `?dictate=1`, using on-device Dictate. iOS PWAs get no widgets. **[I]** Low cost, calm. |
| **Persistent status line plus an Activity panel listing every child task** | **Steal** | OpenBots has threads in T3. Show a one-line "doing X / waiting on you / idle" under each Bot and list every spawned task, on mobile too. Reviewers rate Muse above Dots on exactly this. |
| **Background research budget** (the 300K tokens/day finding) | **Steal** | Proactive passes (Look ahead and others) get their own small budget slice and show up in the meter. Default off for non-primary Bots. |
| Read-only proactive research enforced in code | Steal (already noted in research 10) | Matches OpenBots' grant classes: research passes use read grants only. |
| "Hand off to you" as a fifth or sixth saved-rule outcome | Steal (small) | Lets an owner say "always make me do this step" (for example, a payment form) with Take over prefilled. Fits approval-first. |
| "Confirm the schedule" in plain words (time zone, end date, notify-worthy, destination) | Keep | Routine proposals from chat already do this; keep the readback mandatory. |
| Shareable routine links (instructions plus schedule; no credentials or memory) | Later | Fits "Describe a Bot" import: it arrives paused with no grants. One owner per install keeps it low priority. |
| Auto-review reviewer agent (open-source Codex `guardian`) | Keep / reuse | Use upstream `approvals_reviewer="auto_review"` for Codex Bots. Avoid stacking reviewers on routine delegation (#54914). |
| Rule checker that rejects "overly broad" rules | Skip | Paternalistic (research 10's neom report). The owner owns risk for reversible actions. |
| Cloud computer per agent | N/A | OpenBots' per-Bot Chromium in bwrap with an egress proxy is the local equivalent, with a residential IP. |
| Codex Cloud delegation (`codex cloud exec`) | Skip for now / Later opt-in | Same subscription, but the code leaves the sandbox and approval cards. Opt-in per Bot only if asked for. |
| SIWC plan usage as an auth mode | Watch | Allowed for "open-source and locally hosted apps", and T3 is listed. OpenBots' rule is unmodified CLIs with their own logins, so reuse T3's integration only if T3 ships it upstream. Never proxy tokens. |
| Per-app weekly usage cap (SIWC Settings > Usage) | Steal the idea | Mirror it as a per-Bot weekly share of the owner's plan (10–100%) alongside the daily caps. |
| Multiple Codex computers / one-slot limit | N/A (advantage) | OpenBots runs on the owner's box. Multi-host is out of scope, but never force "unpair A to use B". |
| Opaque memory, delete-the-agent-to-reset | Avoid | Plain-file memory is OpenBots' answer. Say so on the Memory page. |
| Abuse-prevention stops with "check back in a bit" | Avoid | Every pause names its cause, reset time and resume path. |
| Texting / Telegram channel (#54312) | N/A (dropped by owner) | Never propose. |
| Teams / Slack identity for the dot | Skip | Slack is not in OpenBots' channel set. Keep the PWA, Web Push and Rooms. |
| Calls the agent initiates | Skip | OpenBots doesn't run a voice stack; on-device read-aloud is enough. |
| Optional read receipts visible to the agent (#54529) | Skip | Adds noise; violates calm UI. |

## 10. Sources

**OpenAI primary**
- https://learn.chatgpt.com/llms.txt
- https://learn.chatgpt.com/docs/dots.md, /docs/dots/channels.md, /docs/dots/controls.md, /docs/dots/tasks-and-memory.md, /docs/dots/computers-and-apps.md
- https://learn.chatgpt.com/docs/enterprise/dots-admin-guide.md
- https://learn.chatgpt.com/docs/whats-new.md (Oct 12–16: iOS widgets and Shortcuts)
- https://learn.chatgpt.com/docs/whats-new/october-5-9-2026.md
- https://learn.chatgpt.com/docs/changelog (via r.jina.ai; latest entry 2026-10-14)
- https://learn.chatgpt.com/docs/pricing.md
- https://learn.chatgpt.com/docs/cloud.md, /docs/environments/cloud-environments.md, /docs/developer-commands.md
- https://learn.chatgpt.com/docs/sign-in-with-chatgpt.md (partners list)
- https://developers.openai.com/llms.txt, https://developers.openai.com/siwc/llms.txt, https://developers.openai.com/siwc/llms-full.txt
- https://help.openai.com/en/articles/9793128 (About ChatGPT Pro tiers; grandfathering through 2026-10-29)
- https://help.openai.com/en/articles/20001542 (Using your ChatGPT plan in other apps and sites)
- https://help.openai.com/en/articles/20001530 (Getting started with your dot)
- https://help.openai.com/en/articles/20001529 (Dots privacy, security and safety FAQs)
- https://help.openai.com/en/articles/10291617 (Scheduled tasks)
- https://help.openai.com/en/articles/11752874 (ChatGPT agent)
- https://openai.com/index/introducing-chatgpt-pulse/ (2025 announcement; current status not verified)
- https://openai.com/news/rss.xml (checked 2026-10-22)
- https://openai.com/index/broad-access-through-consistent-standards (2026-10-21; usage policy effective 11-20)
- https://openai.com/index/gpt-6-for-everyone (2026-10-07)
- https://openai.com/index/uber-chatgpt-work-rollout (2026-10-22)
- https://x.com/thsottiaux/status/2104823812042940713 (via api.fxtwitter.com; 2026-09-29 06:41 UTC)
- https://x.com/thsottiaux/status/2104951965184925941 (via api.fxtwitter.com; 2026-09-29 15:10 UTC)
- https://github.com/openai/codex/releases/tag/rust-v0.163.0, /rust-v0.162.1, /rust-v0.162.0

**GitHub issues (user reports) in openai/codex**
- #51540 (abuse-prevention and preview limits, with comments through 10-20), #51757, #50115, #50012, #51213
- #53481, #54914, #55412, #54774, #55783, #55996, #54864, #55868, #54529, #54312, #54404, #55376, #55038, #53902
- Search: `repo:openai/codex dot in:title created:>=2026-10-12` (127 results on 10-22)

**Press, blogs and social**
- https://www.theregister.com/ai-and-ml/2026/10/13/openais-dot-assistant-burned-300k-tokens-in-a-day-without-a-single-prompt/5302913
- https://www.theregister.com/ai-and-ml/2026/10/07/openai-dots-inspire-open-source-imitators-amid-technical-difficulties/5301734
- https://metedata.substack.com/p/chatgpt-dot-review-your-chief-of (2026-10-15)
- https://x.com/objective_see/status/2106051076734788031 (via api.fxtwitter.com; 2026-10-02)
- https://www.copilotkit.ai/blog/introducing-opendots and https://github.com/composio-community/open-dot (open-source imitators named by The Register)
- https://apnews.com/article/meta-muse-openai-dot-ai-privacy-449734d41d3750aad7038b761faa49c9 (title only; fetch failed)
- https://restofworld.org/2026/meta-muse-openai-dots-ai-agents-global-south/ (title only)
- https://nerdschalk.com/chatgpt-pro-100-vs-200-vs-500-prices-usage-limits/ (title only; fetch failed)

**HN**
- Claude Duet thread: https://news.ycombinator.com/item?id=50186037
- Comments: 50186257 (intenex), 50186228 and 50195426 (joshstrange), 50187293 (Computer0), 50188709 (zamadatix), 50187588 (juanre), 50186226 (ZeroCool2u), 50188184 (siliconc0w)
- Muse exposure: https://news.ycombinator.com/item?id=50174687
- Pro 200 threads: https://news.ycombinator.com/item?id=49901067 and https://news.ycombinator.com/item?id=49895032

**Not verified / gaps**
- ChatGPT Pulse's 2026 status. The Help Center ID I tried is a 404, and I made no other attempt.
- The exact hour on 10-30 when the Pro 200 change applies.
- Whether the Objective-See 0-days are patched.
- Reddit threads cited by The Register (not fetched).
- The AP article body (not fetched).
- Simon Willison has no Dots posts in the window. His feed was checked through 10-22.
- The weekly "What's new" for 10-19 to 10-23 is not published yet.
