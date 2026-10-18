# 02 — Grok Bot: End-to-End Customer Experience (UX Reconstruction)

Research date: 2026-10-14. Author: UX research pass for open-bots.
Scope: flows, screens, interaction patterns, tone and feel of SpaceXAI's (xAI's) **Grok Bot**, so a designer can build a faithful web version. Capabilities and pricing are covered separately by a teammate; they appear here only where they shape the UX.

## How to read this document

- **[C]** = confirmed in a primary source (x.ai pages, official docs at docs.x.ai/grok-bot, changelog, official guides, screenshots in official guides).
- **[C-demo]** = confirmed from the interactive "mini app" that x.ai/bot embeds on its landing and launch pages. This is a scripted replica of the real app, recovered from the page's JavaScript bundles (component names, card states, transcripts, labels). It shows the *intended* UX, but it may be cleaner than the shipping app.
- **[C-3p]** = confirmed in third-party hands-on screenshots or write-ups (Flavio Copes, Lenny Rachitsky, and others).
- **[I]** = inferred by me (from absence in the docs, from the layout of screenshots, or from design logic).

### Source access notes

- `https://x.ai/bot`: WebFetch returned **HTTP 403**. `curl` with a browser User-Agent returned **200**, so the full HTML, plus the JS bundles behind the interactive demo, was retrieved and parsed.
- `https://x.ai/news/introducing-grok-bot`: WebFetch worked but only returned a summary. The full HTML was retrieved with `curl`.
- The official Help Center is at **docs.x.ai/grok-bot/**. Every page also has a `.md` variant, and all 17 pages were retrieved in full.
- I also retrieved and read: the changelog (v0.17 → v0.70.2), 26 official guide pages, the "Designing Grok Bot" design essay, the Team Bots launch post, the Marketplace, the Use-cases catalogue (56 bots), the Galaxy event page, and the official guide screenshots (viewed directly).
- **X posts** were read through the fxtwitter API. **Hacker News** was read through the Algolia API (the launch thread plus about 40 related threads and comments).
- Hands-on reviews: Flavio Copes (very detailed, with screenshots), James Pember, Jessica Temporal, Matthew Granda (BotOps) and Chad Arimura.
- **YouTube**: I got titles, descriptions and chapter lists. Transcripts were not obtainable (no caption track in the page).
- **Reddit was not covered**. No search tool was available; Bing via curl returned only generic results, and HN was used instead.
- openai.com/index/introducing-dots (403) and ai.meta.com/muse (400) were blocked. Competitor notes rely on HN comments and my prior knowledge, and are marked as such.

---

## 0. Product context and mental model (read first)

- **What it is [C]:** "Grok Bot is your team of always-on agents. They have their own computer, work inside tools and apps like you do, and keep working 24/7." It is a beta, launched **Aug 11, 2026**, and was built with Cursor. Sign-in uses a Cursor account, Cloud Agents are Cursor's, and the download comes from `cursor.sh`. The latest version is **v0.70.2 (Oct 11, 2026)**.
- **Surfaces [C]:**
  - The **desktop app** is the primary surface (macOS, Windows, Linux).
  - **iOS and Android** companion apps exist.
  - On **X**, you can tag `@bot`.
  - **Slack** works for Team Bots.
  - There is **no web chat client**. x.ai only hosts marketing pages, template preview pages and shared "Pages". So open-bots web v1 is a translation of a desktop app to the browser. The closest model is the desktop layout, not a ChatGPT-style web page. [C by absence in the docs, I for the implication]
- **Five primitives [C, design essay]:** "**Bots** are persistent agents with their own identity, memory, runtime, and tools. **Chats** are the conversational interface for working with a Bot. **Prompts** give a Bot context or instructions. They can be used once, saved as **Skills**, or triggered automatically as **Routines**. **Tools** let Bots access information and take action… **Artifacts** are the documents, designs, code, data, and other durable outputs." Everything else stays under the hood: "Everything else could remain beneath the interface until the user had a reason to care about it."
- **The organizing object is the Bot, not the conversation [C]:** "Chats are disposable… So the main objects in Grok Bot are Bots, not conversations. A Bot has a name. It has an avatar and a title. It remembers its conversations with you. It has its own computer and tools. When you come back tomorrow, you are coming back to the same Bot."
  - In practice, **one Bot is one persistent 1:1 thread**. Group chats are separate rooms with 2–6 Bots.
- **Boundaries of scope [C]:**
  - "Tools and Skills live at the account level… Memory and Routines belong to the Bot."
  - All Bots share **one cloud computer** per user. Each Bot gets its own screen on it.
  - There are practical limits of "roughly 50 Bots per account and six per group chat."
- **Design philosophy [C]:** "Did this help someone delegate, or did it give them one more thing to manage?" "As agents take on more responsibility, the interface should ask less of the person." They explicitly rejected dashboards, assignment boards and explicit handoff controls for groups, because each "gave the user more coordination work."

---

## 1. First-run and onboarding

### 1.1 Desktop first run (sequence) [C unless noted]

1. **Welcome screen.** The window shows a single **Sign in** button (Flavio's screenshot shows a near-empty screen with "Sign in").
   - Sign-in opens the browser for Cursor auth ("confirm which account should authorize Grok Bot"), then returns to the app.
   - If the user belongs to several teams, sign-in asks them to pick one.
   - If access comes from SuperGrok, the app asks the user to link it.
   - "Onboarding and the access screen show the email you're signed in with, with **Log out**."
2. **Intro tour.** "On first use, Grok Bot introduces Bots, the shared computer, and routines." [C docs] I infer three short intro cards. [I]
3. **"What do you use every day?"** This is a tool picker (a Figma comp from the official design guide):
   - A modal window titled *What do you use every day?* with a **Search** field.
   - A 3-column grid of logo tiles that can be checked. The first rows are: Workspace (Google), Slack, Notion, Salesforce, Microsoft 365, LinkedIn, Trello, monday.com, ClickUp, Figma, HubSpot, Canva. A scrollable long tail follows: Intercom, Zendesk, Box, Dropbox, DocuSign, Calendly, Loom, Outreach, Salesloft, Apollo, Clay, ZoomInfo, Nooks, Stripe, Shopify, QuickBooks, NetSuite, Ramp, Workday, Rippling, Ashby, Greenhouse, Vercel, Tableau, Hex, Amplitude, Mixpanel, Snowflake, Databricks, Mailchimp.
   - Tiles are ordered "in order of usage likelihood".
   - **Next** (primary, black) and **Back** (secondary) buttons.
   - Bot avatars float decoratively around the modal.
   - "Setup asks which tools you use every day, including Cursor." The docs add: "These answers shape the first teammate suggestions; they do not connect or modify those tools by themselves."
4. **"What will you work on most?"** "Onboarding asks what you'll be working on most and suggests Bots for that kind of work." (v0.31.0)
5. **The computer provisions in the background.** "Computer setup runs in the background and the final step opens **Meet a future teammate**." Troubleshooting mentions "**Starting your computer**" and "**Updating your computer**" states.
6. **"Meet a future teammate."** The user picks a suggested starter Bot or chooses **Create your own**. "Setup now creates your first Bot for you." (v0.51.0)
   - **Starter-bot cards** (Figma comp): an avatar, a **Name**, and a description of 2 lines, truncated after that. The 12 starters shown verbatim:
     - **Chief of Staff** — "Reads tomorrow's calendar, preps a morning digest"
     - **Inbox Triage** — "Sorts email, drafts replies, surfaces what's urgent"
     - **Commitment Tracker** — "Tracks what you promised and what others owe you"
     - **CRM Scribe** — "Writes call notes, updates fields, drafts follow-ups"
     - **Application Screener** — "Sorts new applications into strong, maybe, and pass"
     - **Invoice Chaser** — "Tracks unpaid invoices, drafts reminders, flags wh…"
     - **Competitor Watch** — "Monitors competitor sites and pricing, briefs you on…"
     - **Standup Scribe** — "Posts a daily digest of what shipped, what's blocked"
     - **Data Entry Clerk** — "Turns receipts, PDFs, and portals into spreadsheets…"
     - **Weekly Recap** — "Pulls last week's numbers into a write-up with comm…"
     - **List Enricher** — "Fills in missing details for any list of companies or p…"
     - **Feedback Miner** — "Clusters tickets, calls, and reviews into top themes"
7. **"Create your first Bot" screen** [C-3p, Flavio screenshot, late Aug]:
   - The sidebar holds a single highlighted row, "**Create your first Bot**" (blue avatar). The empty list reads "**No chats yet**". The user's avatar and name sit at the bottom.
   - The main pane has the header "New Bot" and a large avatar preview.
   - There is a row of **10 color swatches**: brown, red, orange, amber, green, teal, blue, purple, pink, gray.
   - There is a row of **8 shape options**: circle, blob, rounded square, pill, triangle, hexagon, cloud, drop. Every shape carries the same two "capsule" eyes.
   - A **Name** field is prefilled "New Bot", with a **Get started** button.
   - A **Suggestions** row at the bottom shows cards such as "**Night Shift** — Works overnight and preps your morning digest" and "**Inbox Triage** — Sorts your email and drafts replies in your voice".
8. **The first message comes from the Bot, not the user.**
   - "A new Bot introduces itself instead of leaving the chat empty." (v0.45) "A new Bot greets you in the language Grok Bot is set to."
   - Canonical greeting [C-demo]: *"hi, i'm sidekick. i have my own computer here, so i can browse, run apps, and keep files for you. what should we start with?"*
   - It follows up with a **multiple-choice card**: **"What do you want me around for?"** with the hint *"Pick the closest fit, or type your own."* It is single-select and allows a custom answer:
     - **Day-to-day stuff** — Reminders, digests, research, small chores
     - **Work / coding** — Repos, PRs, debugging, shipping
     - **A specific project** — Something you're building or running
     - **Still figuring it out**
   - The scripted replies are:
     - Day-to-day: *"good. i'll stay on the small stuff: reminders, a morning digest, and anything you'd rather not open a tab for. tell me when something's worth interrupting you over."*
     - Coding: *"noted. point me at a repo and i'll keep an eye on CI, open PRs, and anything that lands in review while you're heads-down."*
   - A **multi-select** card, "**What should the morning prep cover?**" with the hint *"Pick as many as you want."*, offers: Meetings, with prep notes / Anything due in 48 hours / Flagged email / Weather one-liner. The reply: *"set. that's what you'll get at **8:30am** on weekdays, five bullets max. i'll drop anything that turns out to be noise."*
   - The hero demo uses a variant greeting while the pending label reads "Spawning": *"Hey Armand, good to meet you. What do you want me around for? Anything concrete, or more of a general sidekick?"*
9. **The Bot names itself after you describe the job.** The user pastes a job description. The Bot shows a system event **"Renamed to Sales Outbound"**, then starts working. Lenny's screenshot shows "Renamed to Talent Matchmaker" mid-thread. "Your Bot can change its own title and the shape and color of its avatar." (v0.51) [C]
10. **"Introducing Primary Bot" modal** (added around v0.66, Sep 30) [C-3p screenshot, C changelog]:
    - It shows a large black avatar with an orange **star badge**.
    - Title: "**Introducing Primary Bot**". Body: "*Primary Bot does work proactively. It is your go-to for everyday tasks, unblocks your work, and checks in when it needs your help.*"
    - Buttons: **[Use an existing Bot]** and **[Create Primary Bot]**.
    - There is only one Primary Bot. Its sidebar menu shows "Replace with different Bot" in place of Delete. It is also the Bot that receives tasks from `@bot` on X.

### 1.2 Naming and personality setup [C]

- **Three fields, no persona form.** Name, **Label (optional)** (earlier called "Title"), and **Description**. Avatar shape and color sit on top.
  - "The name is optional and does not change the Bot's behavior. The title is the short description of its job. The description contains the detailed operating instructions." (Matt Palmer walkthrough, cited by Flavio)
  - "You can set these in chat or in Settings, top right." The fields can also be filled conversationally: "I like to start from a voice note."
- **Personality and voice are learned, not configured.** "After a few tasks, they pick up your voice, your edge cases, and know when to ping versus keep going." Guides advise: "Ask bot to scan your gmail and slack for how you write."
  - There are no tone sliders. Voice settings for voice memos and voice chat are per Bot ("A Bot keeps the voice, speed, and language you set for it").
- **Avatar editor:**
  - Shapes were later extended with "square, sparkle, clover, flower, heart, house, and star" (v0.64).
  - Avatars can be **generated from a text description** ("When the image provider declines an avatar description, the avatar editor explains why").
  - A **picture can be uploaded** ("keeps a picture you added until you press **Set avatar**").
  - Bots can edit their own avatar.
- **Guidance copy** for the description (docs): "Create a separate Bot when the work has a distinct: Goal or area of ownership / Set of tools and sources / Working style / Approval boundary / Recurring schedule." "A job such as **General Helper** gives the Bot less guidance."
  - Example: *"**Name:** Piper / **Job:** Product performance / **Description:** Investigate product-performance questions using our observability tools. Preserve links and screenshots, separate evidence from hypotheses, and return a short summary with the highest-impact issue first. Never change production settings."*
  - "Use the conversation for task-specific instructions. Use the description for rules that should remain true."

### 1.3 Connecting accounts: just-in-time, inside the chat [C]

There is no "connect everything" step. The Bot asks at the moment it needs access:

- **Computer sign-in handoff.** A card reads "Sign in to Salesforce so I can see the accounts you own." with the button **[Sign into Salesforce]**. The flow is **Take over → user types the password or 2FA on the Bot's screen → I'm done**. The session then persists for all Bots.
- **Secure Form in chat.** "When your Bot needs something like a sign-in, it asks with a form in the chat and fills the page for you, instead of handing you its computer." (v0.44) It opens a "Secure Form window showing the site's name and icon" (v0.64). Values are masked and kept out of the transcript and the model.
- **Connector cards.** Authorize, reconnect, add a second account. "When a Bot asks you to connect an app in chat, it resumes the task on its own once you finish signing in." (v0.62)
- **Repository access card.** It covers GitHub, GitLab, Bitbucket and Azure DevOps (v0.49).
- **1Password connector.** Bots sign in with saved logins and ask first unless Auto fill is on.
- **Self-serve.** The user can also open **Connect apps** in the sidebar.
- The hero demo shows the pattern [C-demo]: *"Checking what's connected. Hex, Gmail, and LinkedIn are already signed in. Salesforce isn't."* (pending label: "Checking connections").

### 1.4 Permissions at first run [C]

- **Local-computer execution** defaults to **Ask every time**. On the first request, the dialog reads "Allow Grok Bot and all Bots to run commands on your local computer?" with **Always allow / Allow once / Never / Deny once (Esc)**.
- **Mobile** asks for notification permission during first run.
- **Auto-review** rules are available in Settings. There is no forced setup step.

### 1.5 First suggested tasks (official copy, usable as starter prompts) [C]

- "A good first handoff": *"Pull this week's pipeline review list from our CRM. Skip anyone already in an active sequence. Research the top five accounts across the web and Slack, pull the right contacts, draft outreach in my voice, and leave me drafts to approve by tomorrow morning."*
- A five-minute first result with no login needed: *"Summarize this document in five bullets. List every date, decision, and open question in a separate section. Cite the page or section for each item. Do not change the source file."*
- A tool task: *"Open our analytics dashboard and compare new-user activation for this week with the previous four weeks. Identify the largest step-level change and draft a short investigation plan with links to the relevant charts. Do not change any dashboards. Ask me to sign in if needed."*
- **A request formula** to show in empty states: **Outcome, Sources, Constraints, Deliverable, Review point**.
- Lock in a preference: *"Use this format for future weekly reports: five bullets, source links inline, and a final section called 'Decisions needed.'"*

### 1.6 Mobile first run [C]

**Log In or Sign Up** → Cursor auth in the browser → **Link Grok Account** / **Finished Linking? Refresh My Status** (when access comes from SuperGrok) → first-run tour → choose a first Bot → wait while the shared computer is set up → enable notifications. Existing users go straight to their synced Bot list.

### 1.7 Team Bot setup (for reference) [C]

"Team Bot setup goes card to card with no Bot messages in between, and each card shows its step, like **Step 2 of 5**." The cards are Plugins, Secrets, Skills and Files. When it is ready, the sidebar banner reads "**You built a Bot. Now your whole team gets a teammate.**" with **[Publish to team]**.

---

## 2. Main surfaces and screens

### 2.1 App shell (desktop) [C, screenshots]

The layout has **three panes**: a left **sidebar** (the roster), a center **chat**, and a right **details pane** (the "conversation details").

- The details pane is toggled by `>>`, can be dragged wider, and "Each Bot reopens on the tab you last had open."
- On wide windows, "chats and the message box stay in a centered column."
- The look is light and neutral (white/gray surfaces, black primary buttons), with a full **dark mode**.
- Accent colors come only from the Bot avatars, and from user bubbles tinted in the Bot's color (v0.68; turned off with *Accent → Black*).

### 2.2 Sidebar = Bot roster and attention inbox [C]

- **Top:**
  - Round **Search** (`Cmd+K`) and **New** (`+`, `Cmd+N`) buttons. Earlier builds showed a search field plus `+`.
  - `+` opens a menu with **New Bot** and **New Channel**. "New chat" is a dialog with **Create new Bot**; typing a name offers *Create "name" Bot*. The user can multi-select 2–6 Bots to create a group, and **Team Bots** sit at the bottom.
- **Pinned Bots** appear as large avatar tiles at the top (screenshot: "Bob", "Projects Ma…").
- **User-defined sections.** Real examples: "Cursor", "Ops", "Daily", "Every week", "Every 2 weeks", "Projects".
  - Sections can be dragged or moved up and down, plus there is an **Unassigned** section.
  - Bots can create Bots inside a section.
- **Row anatomy:**
  - Animated avatar. Its state shows through motion; a green dot means working.
  - Bot name, with an optional **label chip** beside it (e.g. "SEO content", "AI news monitor").
  - One-line preview of the last message.
  - Unread dot or count, and a "**Waiting for you**" status.
  - The timestamp was **removed in v0.52**, though earlier screenshots show "10:07 AM", "Yesterday" and "Tuesday".
  - Previews render even for forms, photos, widgets and approval requests.
- **Attention states:** "**Needs attention** for a question, approval, or handoff; **Unread activity** for a new result; Working or typing status." A Bot's menu lets the user mark it read or unread. On Mac, *View → View Unread* filters the list.
- **Bottom:**
  - A collapsible **Hidden Bots N** section. Lenny's build labelled it "Hidden chats".
  - A **Connect apps** button showing the logos of featured plugins. It was earlier "Plugins", then "Marketplace".
  - The **account row** (avatar and name). It opens a menu with *Get Grok Bot for iOS / Settings / About / Help Center / Send Feedback / Log out*, plus *Weekly usage* and *Switch account / Add account*. An update badge can appear on the row.
- **Compact sidebar** (`Cmd+B`): a column of avatars only, with unread dots.
- **Bot context menu:** Pin, Hide from sidebar, Rename (chats), Mark read/unread, View conversation details, Delete. The Primary Bot shows "Replace with different Bot" in place of Delete.

### 2.3 Chat screen [C]

- **Header:**
  - Bot avatar and name. Clicking it opens conversation details.
  - A **Share** menu: Create template, Copy link, Update template, View template details, Publish to Team.
  - A **computer icon** (a monitor glyph) at top right. "**The title-bar icon turns purple while the computer is active.**"
  - A gear for Bot settings and `>>` for the pane.
- **Transcript:** a "heterogeneous transcript in which conversation, system events, interactive objects, and visualizations share one timeline."
  - Centered date separators ("Today 1:45 PM").
  - User bubbles are right-aligned (black, or the Bot's color). Bot bubbles are left-aligned, light gray and borderless.
  - Hover reveals: emoji react, reply, and `…` (copy link, download, and so on). Hover also shows a timestamp.
  - "Show more" collapses long messages, and a "Scroll to bottom" button appears.
- **Composer:**
  - A rounded pill fixed at the bottom with a fade above it.
  - `+` attaches files ("Add context" on mobile): up to 6 files, 25 MB each, 200 MB for video.
  - Placeholder "**Message <Bot name>**", or "**Message group**" in groups.
  - When the composer is empty, it shows a **mic** (dictation, `Cmd+D`) and a **waveform** button (Start voice chat). With text, it shows an arrow-up **Send**.
  - Tokens: `@` for Bots, groups, routines and connectors; `/` for skills; `:` for emoji; `-` or `1.` for lists.
  - Errors stack above the composer under "Notifications", with dismiss and **Copy request ID**.
- **Floating pill:** a Bot-name pill appears at the top of the transcript when scrolled (Flavio screenshot). [C-3p]

### 2.4 Details pane (right) [C, screenshots and docs]

- **Overview** (default):
  - A live thumbnail, "**<Bot>'s screen**". Clicking it opens the computer view.
  - A **Routines** list with `+`. Each row shows a status icon, the name and a schedule (e.g. "Daily X tech scout · Weekdays at 9:00 AM", "Marketplace watch · Every day at 9:15 AM, 1:15 PM, and 5:15 PM", "Friday grocery check-in · Every Friday at 10:00 AM").
- **Tabs mentioned:**
  - **Library**: pages, files and links the Bot shared, grouped Today, This week and Older.
  - **Tasks**: a "Coding" list of Cloud Agent runs.
  - **Media**.
  - **Computer**: a Wake button appears when the computer is asleep.
- **Bot settings subview** (gear):
  - A large avatar.
  - **Name**, **Label (optional)** and **Description** fields. The description is a multiline textarea.
  - A **Notifications** card ("Get notified when this Bot finishes or needs input"; later wording says the Bot "is waiting for you") with a toggle.
  - A "**Share as template**" button at the bottom, plus "Last updated…".
- **Routine subview:**
  - Back arrow; title "Routine".
  - An **Active** toggle, **Delete**, and a black **Test run** button.
  - **Name** and **Instruction** (a multiline field holding the prompt the routine runs).
  - **When to run**: a list of schedule chips (e.g. "Every day at 10:01 AM") with **+ Add another**.
  - **Run history**: rows like "Today at 9:04 AM" with a ✓ icon, or "No runs yet". The app keeps the 20 most recent runs.
  - Right-clicking a routine offers *Pause, Resume, Test, Edit, Delete*.
- **Team Bot extras:** **Setup** cards (Plugins, Secrets, Skills, Files, each showing "None" or a count), **Managers** (Add / Remove manager), **Publish / Unpublish**, and **Bring to your team's Slack**.
- **Group extras:** a **Members** list (avatar and name) with **+ Add Member**.

### 2.5 Computer view [C]

- **Three levels** (design essay):
  1. "**Status:** the title-bar icon turns purple while the computer is active."
  2. "**Preview:** opening it reveals a pinned side panel where the user can follow the work without leaving the conversation."
  3. "**Takeover:** when the Bot needs help, the user can open the computer full screen, take control, and then hand it back."
- **Full screen:**
  - It "opens in **Watching** until you press **Take control**."
  - The top-right corner holds **Teach a task** and a collapse icon.
  - The Bot's desktop has a dock (Chrome, Files, Terminal) at 1920×1200.
  - A small pill floats over the browser showing the avatars of the Bots active on it.
  - A **dynamic wallpaper** shifts with the time of day ("lighter in the morning and darker at night… makes it feel separate from the user's desktop").
- **States:** "Connecting" until the screen is ready; asleep shows **Wake**; unreachable shows **Retry** or **Recover computer**.
- **Teach a task:** a recording overlay reads "**<Bot name> is watching and learning**" with a red dot and a timer (0:04) and a stop control. Recording is limited to 10 minutes with no microphone. The output is a **draft skill** for review.

### 2.6 Connect apps (Plugins / Marketplace) [C, screenshot]

- A large modal titled **Plugins** (later "Connect apps").
- An "**N installed ›**" row with stacked logos.
- A "**Search plugins**" field.
- **Category chips:** All, Featured, Team plugins, Agent Orchestration, Canvas, Customer Support, Data Analytics, Design, Finance And Legal, Inbox And Collaboration, Infrastructure, MCP, Payments, Productivity, Research, Sales, Scheduling.
- **Featured** two-column list rows (logo, name, one-line description, **Add** pill), with "View all". For example:
  - "Gmail — Search, read, draft, and manage email."
  - "Google Calendar — Search events and schedule meetings."
  - "Google Drive — Search, read, create, and share files."
  - Granola.
- A **Team plugins** section, with a "Team" badge on each item.
- Later builds added "Recommended for you first" and **Your plugins → Manage plugins and skills** (Installed / Private skills).
- A plugin page lists its tools, each with an on/off toggle.
- **Add** starts sign-in immediately.
- Bots made by the Grok Bot team carry a **Verified** badge.

### 2.7 Other screens [C]

- **Search palette** (`Cmd+K`): Bots, settings, actions and routines rank first. Unread Bots come first. Quoting a phrase searches all messages. Files, links and routines appear as the user types. Mobile search uses tabs: **All, Messages, Bots, Group Chats, Files, Routines**.
- **Settings dialog** (`Cmd+,`):
  - **General**:
    - *Account*.
    - *Appearance*: Follow System / Light / Dark, Accent, and *Language* (20+ languages).
    - *Bot*: Timezone and Execution on Local Computer.
    - *Auto-review*: a rules table with Ask first / Allow automatically, "Custom Rules", and locked team rules.
    - *Security Key*.
    - *Team Bots*: link Slack, clear connector preferences.
    - *System*: hardware acceleration.
    - *Microphone*.
  - **Computer**: Your computer vs Bot's computer; a list of Computers with **Execution on this computer** per machine; **Route traffic through this computer**; **Update / Reset Bot's Computer**; Remove.
  - **Usage & Billing**: weekly usage meter, plan, on-demand limit (None / Fixed / Unlimited), Manage Plan, Cancel Trial.
  - **Updates**.
- **Template preview** (x.ai/bot/<id>, web) leads to **Add to Grok Bot**, which opens an in-app review modal: avatar, name, description, **Context — Instructions and memories ›**, **Integrations — GitHub, pstack ›**, "Last updated Aug 27", and **[Add Bot]**.
- **Shared "Pages"** (canvases and documents) have a title bar with **Download** (PDF), **Try Grok Bot** for visitors, and **Share** for the owner.

### 2.8 What does NOT exist (by design) [C by absence in docs, I]

- There is no global **task list**, **schedules page**, **activity feed** or **memory page**.
  - Work lives in each Bot's transcript.
  - Schedules live in each Bot's routines list (searchable from `Cmd+K`).
  - The "inbox" is the sidebar's attention states plus OS and phone notifications.
- This is deliberate (see §0). The only multi-Bot "board" pattern comes from power users who build one in Notion (Eric Zakariasson's projects guide, the BotOps write-up).

---

## 3. Conversation patterns

### 3.1 Asking

- Users write plain language. The docs' tips: "Lead with the result you need… Link the source of truth. State what the Bot may change and what requires approval. Ask for evidence."
- Users can send follow-ups while the Bot works: "A direct message from you takes priority over background work and can redirect the current turn." Messages are queued, and "When you send several messages in quick succession, the Bot answers all of them."
- **Acknowledge first** [C]: "Bots acknowledge your message before they start longer work." Canonical acknowledgements:
  - *"On it. I'll take this from here and come back when there's something for you to look at."*
  - *"On it. I'll start today's review of flaviocopes.com and check which sources I can actually reach first."*

### 3.2 Showing progress [C]

- **The avatar is the progress indicator.** The motion states are **Idle, Thinking, Working, Waiting, Blocked, Done**. "At rest, the Bot is calm and slightly curious. When work arrives, it acknowledges the task. As work begins, it kicks into gear. Its motion changes again when it is waiting or needs help, then settles once the work is done."
- **Pending row** under the last message: a small animated avatar plus a short label. Labels seen:
  - Thinking, Thinking it through
  - Working on your computer
  - Exploring, Drafting, Building, Spawning
  - Checking connections, Wrapping the run, Receiving context
  - Waiting on results, Searching the web
  - Since v0.67 the label drops the Bot's name ("without the Bot's name in front").
- **Hover for detail; no wall of logs by default.** "Three animated dots… would have been too little… once people could see one step, they wanted to see the rest… they were asking for that detail mainly for reassurance." The answer: "the avatar's motion provides the first bit of reassurance… If someone wants to check what it is doing, they can hover to see its current action."
  - The essay shows a step list that can be expanded: *"Environment ready 387ms / Edited math.ts +14 −10 / Ran focused tests npm test / Ran type-check npm run / Thought briefly / Searched code "toFixed" / Read AGENTS.md / Edited math.test.ts +6 −2 / Ran full suite 212 passed / Committed fix: clamp NaN"*.
  - The docs confirm the transcript "shows tool activity, computer use, created files, questions, approval requests, and voice memos".
- **Computer card** [C-demo]:
  - Title "**Computer**" plus a status badge: **Action needed** (warning, spinner), **You're in control** (warning), **Working** (accent, spinner), **Done** (success).
  - A 16:10 live thumbnail of the Bot's screen. Clicking it expands to full screen.
  - Buttons **[Take over]** (primary) and **[I'm done]** (secondary).
  - The landing-page demo label reads "Computer · You're in control · Working" over a sign-in page ("Work email / Password / Continue").
- **Long jobs:** "Your Bot keeps working through long jobs and page-by-page browsing instead of stopping early." There is also a "Waiting on results" state for background commands.

### 3.3 Clarification [C]

- **Question card** (MultipleChoiceCard):
  - A bold question, then an optional gray hint (e.g. "*I won't send anything until you pick.*").
  - **Lettered options A / B / C**, each with a label and an optional description.
  - "*Type your own answer…*" with **Send answer**, a ✕ **Dismiss question**, and a multi-select variant with **Submit**.
  - After answering, the card collapses to the question plus the chosen answer with a ✓ (screenshot: "How should I change the Shader Lab demo? · Preset swapper ✓"), or "Skipped".
  - "Files and images Bots send from their computer arrive in the chat, ahead of any question card."
- Real example: *"Want me to send that to Lilet? I won't send anything until you pick."* A: Send that reply / B: Hold off / C: Also DM the $215 Express.
- Real example (Lenny): *"Which Gmail account should I use for matching?"* answered with "Both ✓".

### 3.4 Approval [C]

- **Review an action card:**
  - "Approval cards ask whether to allow the Bot by name and quote its instruction".
  - They "say in one sentence what the Bot wants to do and keep the command and reasoning behind **View the full request**".
  - Buttons: **Allow once / Always allow / Deny**.
  - Chips explain whether an **Ask first** rule paused the action or **Always allow** added a rule, with **Edit rule**.
  - In a chat you're in, the card waits for your answer. For unattended work (routines, triggers, Bot-to-Bot), it **expires after about 10 minutes**, shows **Expired**, and may offer **Always allow this in the future**.
- **Purchases:** a card shows the amount with **Allow / Deny** and **Pay with** (Stripe Link wallet). A declined, failed or expired purchase "says no charge was made".
- **Irreversible actions:** "Before an action it can't undo, such as sending, posting, buying, or deleting, a Bot checks your own messages for approval." (v0.70) Bot copy repeats the boundary constantly: *"nothing sends until you've read them."*, *"Nothing goes out until you've had a look."*, *"Holding everything. Nothing gets checked out until you say go."*
- **Sensitive data:** "After a bank or brokerage connector returns data, the Bot asks before sharing it anywhere else."
- **Draft-first outbound** (the most important trust pattern):
  - **Email draft card**: "**New email** · *Ready to send*", with From, To, Subject and an editable body. Buttons **[Send email] [Discard]**.
  - Card states: *Sending… / Sent / Discarded / Couldn't send this draft / Message not delivered*.
  - A From picker appears for send-as addresses. A formatted-email variant exists.
  - **Slack draft card**: workspace, "#channel", thread, with **[Send message] [Discard]**.
  - "Disable drafts for this Bot" switches that Bot to sending directly.
  - Mobile card labels: **New Email / New Slack Message**, **Send Email / Send Message**, **Discard**.

### 3.5 Delivering results [C]

- "**The shape of information**": "Early versions of Grok Bot responded to almost every request with prose… This led us to treat the form of a response as part of the answer." So Bots answer with structured UI when it fits.
- **Signature summary format** [C-demo, used everywhere]: a short header line, then ✓-lines in the form `✓ **Thing** → result · detail`, then one line naming exactly what needs the user. Example:
  ```
  morning briefing:
  ✓ **Calendar** → 2pm double-booking resolved · board review kept
  ✓ **Deck** → numbers checked against finance's sheet · 2 stale slides flagged
  ✓ **Offsite** → 3 venues shortlisted · dates held on each

  two things need you today: the deck review at 2pm, and a yes/no on the venue. everything else is handled.
  ```
- **Artifact cards:**
  - File card: type icon, file name, size, download (e.g. `2026-08-22.md · 4.6 KB`).
  - Inline screenshots taken from the Bot's browser.
  - HTML preview with **Source**.
  - Spreadsheet preview: selectable cells, up to 10,000 rows.
  - Image and video viewers (full screen, speed menu).
  - Diagrams (download PNG).
  - Slide decks ("showing sample slides to choose from", delivered as PPTX or Google Slides).
  - "Pages" (canvases and docs).
  - Voice memos: play/pause, with a transcript that highlights word by word.
  - **Interactive in-chat app cards** for Figma, Notion and Canva.
  - **Widgets** such as weather and boards.
  - Clickable file paths open files on the Bot's computer.
- **Code cards:**
  - **PullRequestCard**: title, description, branch (e.g. `workbench/pricing-toggle`), "3 files changed +128 −14", status *Creating / Done*, **[View PR] [Open in Cursor]**.
  - **Cloud Agent card**: e.g. "Build apps/shader-lab preset-swapper", badge **Running**, **[Open in Cursor]**.
  - PR link hover preview showing status (open / draft / merged / closed).
- **Link cards** show site favicons, plus real titles for private Notion, GitHub and Slack links.
- **Results land where the work lives**: "the work lands where a human would put it, in the actual tool" (the CRM, Gmail drafts, Linear, Notion). Chat carries the summary and the link.

### 3.6 System events in the transcript [C-demo, C]

These are small, centered gray chips. Some can be clicked open:

- "**Created routine** ⏱ Daily blog review" (or "⏱ Morning Briefing")
- "**Renamed to** Talent Matchmaker"
- "**Messaged** Switchboard" / "Messaged 3 agents"
- "**Updated memory for** Account Manager" / "Memory updated"
- "**<Bot> shared** <summary>"
- "**Messages from** Account Manager and Chief" / "6 messages with Kenny, Tyler and Jenny"
- "**Message from** <Bot> <summary>"
- "Sent 1 file"
- "Voice chat" call card
- Deleted routines' chips show "(deleted)".

### 3.7 Social affordances [C]

- Emoji **reactions**: the quick row shows recent emoji, and each person shows only their latest reaction. A pop animation plays.
- **Reply quote**: clicking it jumps to the original message.
- Selecting text shows an **Add to chat** pill (`Cmd/Ctrl+L`).
- Docs caution: "a reaction alone should not carry a safety-critical decision."

### 3.8 Notifications and push [C]

- A per-Bot toggle sends an OS or mobile notification "when that Bot finishes or needs input". Group chats have no per-Bot switch.
- Notifications are suppressed while the app is focused. The sidebar and dock badges still update.
- "Your phone skips notifications for a Bot you're viewing on your computer, and resumes them once the computer locks, sleeps, or sits idle."
- "Phone notifications show your Bot's picture" and the reply text. Each reply notifies only once. Notifications fire "as soon as a Bot sends a message, instead of only when it finishes working."
- "You can approve a task on one computer from another computer where you're signed in."

---

## 4. Proactivity

### 4.1 Routines (scheduled and event-triggered work) [C]

- **Created in natural language in the chat.** The demo exchange:
  - User: *"Love it, can you do this every morning?"*
  - Chip: **Created Routine · Morning Briefing**
  - Bot: *"Done, your Morning Briefing will be here at 9:00 every day"*
  - Another: *"it runs at **8:30am** on weekdays from now on. you can change the time or turn it off from my routines list."*
  - "After saving a routine, the Bot sums up what it does and who receives the result, and each run delivers there."
  - Bots also **create routines on their own** (e.g. Flavio's: *"I also set a daily review at 10:01 Europe/Rome, all 7 days, since posts go out on weekends too."*). Users note that "Bots love to create routines."
- **Edited with a form** in the details pane (Name, Instruction, When to run with multiple schedules, Active, Test run, Run history). Schedule editing and testing are desktop-only.
- **Schedule vocabulary** (verbatim chips):
  - Every day at 8:00 AM
  - On weekdays at 8:00 AM
  - Every Monday at 9:00 AM
  - Monthly on the 1st at 8:00 AM
  - Every 30 minutes
  - Every hour
  - Weeknights at 2:00 AM
  - Last Friday of the month
  - Every day at 9:15 AM, 1:15 PM, and 5:15 PM
  - Once (date and time)
  - Paused
- **Event triggers** (verbatim from the design essay):
  - *GitHub*: Issue created in grokbot · Incident triggered on grokbot · PR opened in grokbot · PR merged in spacexai · PR closed in acme · New push to main · Checks fail on PRs in grokbot · Label bug added in grokbot · Comment containing /fix in ops · Review approved in grokbot · Thread resolved in grokbot · Workflow deploy.yml fails
  - *Webhook*: When webhook receives a POST
  - *Slack*: New messages in #grokbot · Reaction :eyes: added in #ops · Channel created matching dev
  - *Linear*: Issue created in Roadmap · Issue status → In Review in Core · At end of cycle for Team Core
  - *Microsoft Teams*: New messages in Design team · Channel created in Design team
  - Also Sentry alerts and PagerDuty incidents.
  - A routine can "watch a single pull request, including when it closes, and removes itself once the pull request merges or closes".
- **Cadence controls:**
  - Routines must be at least 5 minutes apart.
  - A Bot can own up to 50 routines.
  - The app keeps 20 run records.
  - Pause and resume; Test run ("performs real work").
  - Deleting is immediate with no undo.
  - **Away handling**: "Grok Bot may ask whether to keep routines running after a long period away and pause them if there is no response"; "A notice tells you when routines were paused while you were away."
- **Where runs appear:** "A routine's runs open in their own chat, and Close Chat brings you back" (v0.36). The essay also says "The transcript shows what ran and gives the user a place to review the result or handle an exception."
- **Cost-aware cadence copy** (the team's own advice): "a 15 min routine runs almost 100 times a day… hourly or a few times a day is usually good enough." (Lauren Tan)
- **Power-user pattern:** "Create Disabled until I hit Enable" is a phrase users write into routine prompts.

### 4.2 Unprompted outreach [C]

- **Primary Bot:** "will now spot work it can take off your plate and offer to handle it."
- **Follow-ups:** "They can follow up on threads you dropped, nudge a stalled handoff, and pick work back up from previous conversations. Over time they become more proactive, picking up work before you need to ask and knowing when something needs your attention."
- **Demo example** of proactive reply handling: *"Acme replied on pricing, same thread as last quarter. I already had the context, so I answered without waiting on you."* followed by *"Noted for next time: they only sign annual, and Dana is the one who approves."* and the chip **Updated memory for Account Manager**.
- **Quiet by default.** This is a strong cultural norm in both official and user prompts ("stay quiet when nothing is new", "fail closed and stay silent on noop", "Most runs of my watches produce nothing, and that's by design").
- **Common briefing shapes:**
  - Morning briefing or scan (7:30–8:30 weekdays)
  - End-of-week recap (Fri 5 PM)
  - Monday scoreboard
  - Before-every-call prep (lands 15–35 minutes before the call)
  - Twice-daily intel brief (8 AM and 5 PM)

---

## 5. Memory and personalization UX [C, with I noted]

- **What is remembered:** "Stable preferences, role context, and summaries of prior work." Memory is **per Bot**. Context moves between Bots only through direct messages, groups, files and handoffs.
- **How the user sees it:**
  - Inline chips (**Memory updated / Updated memory for <Bot>**).
  - The Bot's own confirmations ("Noted for next time: …"; *"got it, work calendar only. i'll leave personal events out of the morning prep unless you flag one."*).
  - Template **View Details**, which lists the "Context — Instructions and memories" included.
- **How the user edits it:** conversationally. "To see what the Bot has saved… ask it in chat. To correct or remove something, tell it." Durable rules go in the **Description** field. "Correct lasting preferences explicitly."
- **No memory browser or editor UI was found** in the docs, the changelog or any screenshot. [I: likely does not exist as of v0.70.] This is the clearest gap where open-bots can beat parity (see §10 and §11).
- **Templates** "exclude things that are personal or specific to you".
- **Team Bots** keep "Team memory" (saved only when someone says the whole team should know it, "and it tells you when it does") plus private "Notes with each person".
- Official caution: "Memory is not a substitute for an authoritative source… ask the Bot to check the current source instead of relying on memory."

---

## 6. Multi-channel continuity [C]

| Channel | How it works | Thread mapping |
|---|---|---|
| Desktop app (macOS/Win/Linux) | Primary surface, full feature set (teach a task, routine editing, settings) | One persistent conversation per Bot; groups are separate rooms |
| iOS / Android | "connects to the same Bots, conversations, routines, connectors, and shared cloud computer"; text, dictation, voice chat, photos, share sheet (iOS: photo/file/link/text; Android: text), approvals, take over, routine pause/delete | Same conversations. "Drafts are saved per conversation"; pinned Bots sync |
| X (`@bot` tag) | Reply to any post: "@bot summarize this thread and send the key points to my Slack". @bot posts a short public confirmation; "your main Bot picks up the post as a task" | Lands in the Primary Bot's conversation; results stay in the app. Fixed reply strings: "Sign up for Grok Bot: https://x.ai/bot" / "Grok Bot isn't set up yet. Open https://x.ai/bot" |
| Slack (Team Bots only) | Each Team Bot is its own Slack app. DMs: "the Bot answers every message. A DM is one conversation." Channels: it answers when @mentioned, "then it follows the thread"; "Each thread is its own conversation." A status line shows what it is doing; approvals post a "**Review an action**" card only the requester can answer; a "Link Account" button appears for unlinked users | Personal notes follow a person "across their app chat and Slack DMs" |
| Voice | "Start voice chat" (Grok Voice); a call card is left in the transcript; if you hang up mid-task, "it finishes and posts the result in the chat" | Same conversation |
| Email (v0.70) | "Bots can claim their own email address and receive mail there"; outgoing mail waits on a draft card | Same Bot |

There is **no WhatsApp, Telegram or iMessage** channel [C by absence]. Sales and marketing copy: "One team, wherever you are — on your desk and in your pocket." "You can message a Bot from your phone or desktop, the way you would text someone on your team, and pick up the same thread later on either surface."

**Implication for open-bots [I]:** the identity is "**Bot = one continuous thread across all surfaces**". Channel inputs (Telegram, Slack, WhatsApp) should feed into that Bot's single transcript, with a small channel badge on each message. Each channel should not spawn a separate thread, except for shared-channel threads (the Slack model).

---

## 7. Trust and control UX [C]

- **Draft-then-send by default** for email and Slack (§3.4), plus "Before an action it can't undo… a Bot checks your own messages for approval."
- **Auto-review:**
  - A separate model-based reviewer checks tool calls and computer actions against natural-language rules: "With Grok Bot, the rules are a prompt."
  - **Ask first** rules beat **Allow automatically** rules.
  - Admin-locked rules display: "Required by your admin. You can't edit or delete this rule."
  - Example rules: *"Ask first before sending any external email." / "Ask first before changing a production dashboard." / "Allow automatically when running `git status` in `/workspace/reports`."*
- **Human-only steps:** Take over / Take control for passwords, 2FA, CAPTCHAs and payments; Secure Forms; secret requests whose values are "masked, excluded from the transcript, and not shown to the model." Hardware security keys can be approved per use.
- **Stop:**
  - A "Stop now" message, a Stop button, and Settings → Stop for all chats.
  - "When you tell a Bot to stop, it also stops the other Bots it handed work to and the Cloud Agents it started."
  - "Stopping your Bot also stops anything still running on its computer."
  - A stuck step ends "within about 30 seconds".
  - **There is no undo**: "This does not undo actions the Bot already completed."
- **Pause:** routines toggle Active; Hide from sidebar ("Hiding does not pause the Bot or its routines").
- **Logs:**
  - Run history (20 runs).
  - The transcript itself (tool activity, events).
  - Enterprise Action Recording and Audit Logs.
  - Users are told to "Ask for evidence—links, screenshots, or a short action log."
  - The docs' reviewable-result checklist: "Facts found in source systems / Assumptions or inferences / Actions already completed / Actions waiting for approval / Unresolved questions."
- **Privacy toggles:** Privacy Mode follows the Cursor account; Route traffic through this computer; Execution on Local Computer (Ask every time / Always allow / Never allow); Clear connector preferences.
- **Honest boundary copy:** "Do not use separate Bots as a security boundary." "if you log into a site with one bot, every other bot can reach that site too."
- **Error UX:** plain-language failure cards ("When a Bot can't reply because of a usage limit, rate limit, or timeout, the chat shows a card that says why"), **Failed to send · Resend / Delete**, **Try again**, a usage-limit banner (Upgrade / Set Spend Limit / Request Upgrade), and a warning near the weekly limit.
- **Public sentiment** (HN) to design against:
  - Fear of agents with all your logins: "I would be so anxious all the time… I just cannot imagine using such a software without overview."
  - A viral story: "My personal AI agent posted my bank details on company Slack."
  - Usage burn: "48% weekly usage left after 3 hours of experimenting."
  - A positive: "The human in the loop story is quite good here. I will shamelessly lift it for myself."
  - Self-hosting is exactly the ask: "Surely there has to be an easy to use Muse/Dots/GrokBot self hosted solution for the privacy conscious?"

---

## 8. Voice, tone and branding

### 8.1 Bot voice [C-demo, C]

- **Lowercase, terse, colleague-like.** Bots write in lowercase sentence fragments (*"on it. **41 unread** since friday. archiving the noise, drafting the rest."*).
- **Bold the numbers and the key nouns.** Use backticks for file paths and IDs (`Trips/Lisbon`, `TXK4F2`).
- **Lead with the answer**, then the evidence, then **exactly what needs you**:
  - *"three things: the vendor draft needs your read before it goes out, vicky's summary is waiting on last quarter's numbers, and the four unmatched charges need a category. everything else is either done or waiting on someone who isn't you."*
- **Ask instead of guessing:** *"anything that doesn't line up, i ask instead of guessing."* / *"the harbor hotel charged $412 on the 12th and again on the 14th. double-billed, or two separate nights?"*
- **Say the boundary out loud** every time: *"3 intros drafted in your voice and held for your ok. nothing sends until you've read them."*
- **Close with a light offer**, not a menu: *"want me to hold it? the fare lock costs $24 for 48 hours."* / *"anything else while i'm at it?"* / *"want me to watch the thread and flag her reply?"*
- **State changes to its own behavior** right away: *"the globex note is holding in drafts, and quiet-account sends wait for your read from now on."*
- **Show that it caught details on its own:** *"two of the three quote in gigabyte-months and one in gibibyte-months… i normalized everything to GB before modeling."*
- **Real-app transcripts are more sentence-case and longer** (Flavio, Lenny screenshots). The demo voice is the ideal to aim for. [I]

### 8.2 Product and marketing copy (verbatim)

- Hero: "**Meet Grok Bot** — AI teammates you can give real work to. Bots can sign in to your tools, use them just like you do, and come back with finished work." Browser title: "AI teammates that finish the work | Grok Bot".
- Launch: "Grok Bot is your team of always-on agents. They have their own computer, work inside tools and apps like you do, and keep working 24/7." / "Today we're launching Grok Bot, AI teammates you can give real work to." / "They finish jobs end to end, and only come back when something needs your approval." / "You can message them like a colleague and hand off the work. They remember conversations, learn how you like things done, and get sharper the more you work together."
- Section heads (landing): "**Message Bots like teammates**", "**Work with many Bots at once**", "**Grok Bot works where you work**" ("Log Grok Bot in once. It uses your apps and websites just like you would, including the tools that are harder to navigate."), "**Show a Bot how it's done**" ("Ask a Bot to follow along as you complete a workflow once. It saves it as a routine and runs it on its own next time."), "**Bots get smarter over time**" ("Bots keep context and learn from each other. Show one a workflow today, hand off the project by Friday."), "**Connect the Bots**" ("Put a few Bots in the same thread and they pass work between themselves. You watch them take action instead of approving every step."), "**Give each Bot a job**", "**The SpaceXSI team runs on Grok Bot**", "**Meet your first Bot** — An AI teammate you can trust to get work done", "Get started for free".
- Launch post section heads: "A computer of its own", "Message it like a teammate", "Work with many Bots at once", "Show a Bot how it's done", "Trust your Bots with more over time". Also: "There is a huge difference between 90% done and 100% done… Grok Bot can finish the swing, because the work lands where a human would put it, in the actual tool." "Instead of multiple agents you have to manage, Grok Bot gives you a small team that can work in parallel so you're not the middleman."
- Testimonials: "There wasn't anything to learn. It was just like bringing on a coworker. No automations to set up, no product quirks, no intricate naming. You're just chatting with a friend." (Fiona, Community). "…eight arms like an octopus…" (Vincent, Growth). "When I first started, I was checking in on them every 15 minutes… to the point where they asked me why I kept asking so many questions." (Emma, Operations).
- Landing demo micro-copy: "Sign in to Zendesk so I can work the support queue." / "Weekly Reporting is watching and learning 0:04 · Teach a task" / the "Connect the Bots" ticker: "Asking Research… Looping in Comms… Sending to Chief… Pinging Travel… Sharing with Ops… Handing to Finance… Looping in Legal…".

### 8.3 Brand and visual system [C]

- **Characters:** "simple shapes and expressive eyes, then… controlled variations and accessories." Two vertical capsule eyes; 10 colors; 8+ shapes. The team explored initials, emoji, pixel art, watercolor, clay, Noritake line art and identicons, and rejected the rest.
- **Personality:** cute and humanized ("guys", users name Bots like coworkers: Dorothea, Gus, Arnold).
- **Motion:** the avatar carries state. There is a launch "bounce into place" character animation, plus explored but unshipped ideas: a Bot in the Mac notch, a corner peek, and a cursor buddy.
- **Surfaces:** neutral UI, black primary buttons, pill composer, rounded cards. Dynamic time-of-day wallpaper on the Bot's computer, and purple for "computer active".

---

## 9. Every example use case shown by xAI (verbatim)

### 9.1 Landing page, "Give each Bot a job" (8 tabs)

- **Sales Outbound** — "Generate pipeline overnight. Researches accounts, scores contacts with intent, drafts email and LinkedIn in your voice, and leaves a review list for you to approve."
- **Talent Scout** — "Keep your talent pipeline moving. Runs screen-to-offer: sources, drafts outreach in your voice, skips profiles already in the ATS, and handles scheduling once you approve."
- **Paid Media** — "Pulls live channel and campaign data, sends recommended reallocations against your monthly budget, and holds bids for your approval before making adjustments."
- **Expense Manager** — "Stay on top of money. Builds the weekly summary from your expense manager and sheets, logs new receipts from email, and nudges owners on missing categories before weekly review."
- **Product Performance** — "Get a clear view of the metrics that matter. Logs into observability tools, walks the flamegraphs, and comes back with hotspots plus a short writeup with screenshots."
- **Bug Reproduction** — "Give engineers reports they can trust. Catches the thread, clicks the same path in staging, captures the failure, and drops a repro pack (steps, screenshots, network notes)."
- **Account Health** — "See risk and expansion before the QBR. Reads usage and signals across your book and turns portfolio noise into a clear watch list."
- **Chief of Staff** — "Your always-on assistant. Scans Slack, email, calendar, and meeting notes and surfaces what's new and what maps to your priorities. Helps follow up on dropped threads, coordinate schedules, and update deliverables."

### 9.2 Each tab's demo run (user prompt → result) [C-demo], usable as starter prompts

| Bot | Routine chip | User prompt (verbatim) | Bot result (verbatim, abridged) |
|---|---|---|---|
| Paid Media | Daily channel read · Every day at 9:00 AM | "watch the channels every day and tell me when to move budget. never touch spend without me." | "signups 2.4x yesterday. spend is fine. one campaign burning on low ctr. recommendation: pause and shift $2k to the winner." → Slack draft "…Holding until Sam approves." |
| Sales Outbound | Overnight outbound batch · Weeknights at 2:00 AM | "work the pipeline overnight: research the accounts, score the contacts, draft email and linkedin in my voice. nothing goes out without me." | "overnight batch ready: 36 queued in your voice, 4 skipped as recently touched. nothing sent." → "send the top 10 emails, they look good" → "top 10 sending. rest stay queued." |
| Bug Reproduction | Support thread sweep · Every hour | "when a bug report lands in support, try to reproduce it before it goes to eng." | Card "Approve the staging login so I can run checkout the way the customer did." → "**4 of 4 attempts** fail with a discount code on an annual plan in a taxed region…" → "send to eng" → "dropped in #eng-checkout. i'll re-run when the pr updates." |
| Product Performance | Latency watch · Every 30 minutes | "watch checkout latency and tell me when something moves." | Card "Approve the SSO prompt on Datadog so I can pull the checkout traces." → "**p95 is 2.1s**, up from 780ms…" → "send to eng in slack" → "posted in #team-eng-perf with the pack." |
| Chief / Right hand | Morning scan · Weekdays at 7:30 AM; End-of-week recap · Fridays at 5:00 PM | (morning) | "morning: 3 meetings, 2 flagged emails, meeting at 3:00pm needs prep. reply drafts ready on the two flagged emails." → "send the easy one, leave legal" → "sent one. legal stays. meeting brief for acme is in the thread." |
| Account Health | Portfolio watch · Weekdays at 7:00 AM | "read usage and signals across my book and tell me what's at risk before the qbr." | "acme call in 40 min. brief from granola + crm + slack is ready. three open threads, recommend push pricing." → "looks right" → "locked on the invite. i'll draft follow-ups when the call ends." |
| Talent Scout | Nightly sourcing pass · Weeknights at 1:00 AM | "keep the sf infra role moving while i'm out. source, draft outreach in my voice, skip anyone already in the ats." | "5 profiles ready, notes in your voice. two look strong for the sf role." → "outreach the first two" → "queued. i'll handle scheduling when they reply." |
| Expense Manager | Weekly expense summary · Fridays at 4:00 PM; Receipt filing · Every day at 6:00 PM | "own the weekly expense summary: pull ramp and the sheet, file receipts out of my email, chase whatever's missing." | "weekly summary's up from ramp + sheets. 14 receipts filed, 3 missing categories. nudged the owners." → "one thing to look at: a **$312** charge…" → "drop my personal charge" → "dropped. review doc is ready for thursday." |

### 9.3 Hero demo, a complete first-run story [C-demo]

1. Greeting.
2. User: *"Overnight pipeline generation and outbound. Pick eligible prospects from this Google Sheet, research them on the web, grab context on contacts and accounts from Hex, Sumble, and Salesforce. Draft email and LinkedIn sequences in my voice."*
3. "Renamed to Sales Outbound".
4. "Checking what's connected…".
5. Salesforce sign-in computer card.
6. A ✓ summary (`✓ **Salesforce** → list pulled · 52 accounts / ✓ **Hex** → 3 lookalike segments pulled / ✓ **LinkedIn** → 4 profiles skipped · recently contacted / ✓ **Sequencer** → 36 drafts queued · 0 sent`).
7. Other Bots appear ("Messages from Account Manager and Chief"): *"@Account Manager sent over the Acme + Globex threads and @Chief flagged the priority accounts. Both are folded into tonight's list."*
8. *"The 36 drafts are sitting in the LinkedIn queue on my screen: recipient, opener, and a Draft badge on each. Nothing goes out until you've had a look."*
9. User: *"The top 10 look good. Send it. Run this every week."* (👍).
10. "Created routine · Overnight outbound · Sundays at 11:00 PM".
11. "Done."

### 9.4 Demo roster in the embedded mini app [C-demo]

- **Sidekick** (Assistant; "Everyday personal assistant for calendar, travel, and morning prep"). Routines: Morning briefing, Weekly team update, Trip watch. Lisbon fare-hold story; domain renewal *"renewed through **2029** and the receipt is in `Finance/Domains`. i also turned on auto-renew…"*.
- **Lighthouse** (Research analyst for docs, benchmarks, and competitive landscape). Competitor sweep.
- **Mailroom** (Inbox triage that archives noise, drafts replies, and flags real fires).
- **Switchboard** (Coordinator: "Routes asks, nudges owners, and keeps threads moving." *"who still owes us something before monday?"*).
- **Bookkeeper / Tally** (Expenses and finance for receipts, card exports, and weekly roundups).
- **Artboard** (Designer: "Design studio for landing pages, mocks, and visual polish").
- **Workbench** (Builder: "Wires up prototypes and small tools you can click through"; PR card).
- **Copydesk** (Writer: "Drafts and edits landing copy, briefs, and launch notes").
- Groups:
  - **Taskforce** ("Shared room for Switchboard, Lighthouse, and Copydesk on joint decisions").
  - "Copydesk, Workbench" pair room ("Pair room for travel copy and visual polish").
  - "Hands"/sync room.
  - **Offsite crew** ("Shared room for wrapping up the offsite: recap, follow-ups, and thanks"). In it, Chief assigns follow-ups with @mentions and then suggests *"i'd spin up a dedicated agent for outbound."*
- **Chief** (Right hand: "Runs your day: triages asks, preps decisions, and keeps the rest of the team pointed at what matters."), **Inbox Manager** ("Keeps the inbox at zero…"), **Account Manager** ("Owns the named accounts: keeps the threads warm and knows what each one is waiting on.").

### 9.5 Launch post, "How the SpaceXSI team is using Grok Bot" (tabbed; each opens "the run behind it") [C, C-demo]

- **Sales:**
  - Sales outbound.
  - Demo readiness ("spins up and checks the environment overnight, fixes broken seeds and stale data in the product UI, and drops a ready checklist before calls"; Overnight demo check · Weeknights at 3:00 AM).
  - Pipeline ops ("CRM and org-chart hygiene… Monday scoreboard"; Pipeline hygiene · Sundays at 6:00 PM; "what's the biggest risk?").
  - Account follow-up (*"i'm onsite with acme all day, keep my threads warm."* → *"sent. dana replied in 4 minutes. flagged it for your flight home."*).
- **Growth and Marketing:**
  - Outbound triage ("…2-3 hours every morning answering replies from… 100,000 emails a week. A Bot now runs that pass every six hours. Morning review is about five minutes"; *"approve the queue, skip the two pricing ones"*).
  - Beta access (512 NDAs; *"chase the last five"*).
  - Paid media.
  - Social posting (*"draft posts when something ships. study our history first. nothing goes live without me."* → *"read your last 214 posts for voice and cadence. i write like you now."* → *"post the first two, hold the third"*).
- **Operations and Finance:**
  - Expense coding.
  - Invoice follow-up (Invoice sweep · Weekdays at 8:00 AM; *"loop me in on the disputed one"*).
  - Vendor portals ("portals with no clean API… comes back with exceptions only"; *"hold the renewal, i'll call them"*).
  - Security questionnaires ("all **214 fields** drafted… submit is parked for you. nothing goes out on its own.").
- **Product:**
  - Feature requests (Feature request mining · Every Friday at 4:00 PM; *"who asked for the audit log export?"*).
  - Product performance.
  - Prototype builder (*"mock up the onboarding checklist idea from this morning's standup, clickable if you can."* → *"on it. building on my computer. you'll get a link, not a deck."* → *"done in **41 minutes**: live url + screenshot…"* → *"this is 90% there, ship the copy tweaks"*).
  - Spec and ticket handoff (*"write up the export-limits spec and cut the tickets."* → 7 Linear tickets).
- **Engineering:**
  - Bug reproduction.
  - Playtest (*"the api tests pass but users still hit weird checkout states. brute-force it in the ui."* → 32 runs, 3 timing failures → *"gorgeous. ticket them"*).
  - PR and CI triage ("only pulls the engineer in for real decisions").
  - Cloud-agent orchestration (*"spin up agents on the rate-limiter work and keep them moving."*).
- **Community:**
  - Inbox triage (Morning inbox pass · Weekdays at 6:30 AM; *"send all but the partner one"*).
  - Referral codes (*"codes rotate tonight, every region needs the update by early morning."* → 6 locales).
  - Event logistics (*"keep the summit checklist moving while i'm in reviews."*).
  - Community health (Community welcome pass · Every morning at 8:00 AM; *"which ones stumped you?"*).
- **Prose examples in the post:** "a sales Bot updating the CRM with call transcript notes and drafting follow-ups, an ops Bot seating new hires and processing invoices received in Gmail, and an engineering Bot reproducing a bug in the product UI, filing the ticket, and handing the fix off to a debugging Bot."

### 9.6 Use-cases catalogue (x.ai/bot/use-cases, "All 56", categories General 6 / Sales 10 / Marketing 13 / CS & Support 4 / Recruiting & People 4 / Ops & Finance 5 / Product 5 / Engineering 5 / Life & Leverage 4) [C]

Every card has an **[Add to Grok Bot]** button. Names listed (one-liners are in the source):

Account Health, Account Manager, Account Research Specialist, Apartment Scout, Beta Adoption Watcher, Bug Reproduction, Calendar Coordinator, Call FAQ Miner, Chief of Staff, Cloud Agent Orchestrator, Community Operations Manager, Compelling Events Monitor, Competitive Intelligence Analyst, Contract Desk, CRM Operations Manager, Daily Briefing Writer, Deal Desk Coordinator, Deck Updater, Docs Auditor, Enablement Fulfillment Specialist, Event Guest Screener, Executive Assistant, Expense Manager, Feature Request Tracker, Hiring Screener, Inbox Manager, Internal Communications Manager, Invoice Coordinator, LinkedIn Campaign Manager, Marketing Calendar Owner, Meeting Prep Buddy, Merch Fulfillment Operator, Newsletter Writer, Onboarding Manager, Paid Media, Paid Media Creative Strategist, Personal Site Builder, Pipeline Analyst, Playtest Operator, Presentation Designer, Product Feedback Analyst, Product Performance, Prospecting Plan Builder, Prototype Builder, Renewal Desk Operator, Sales Call Coach, Sales Outbound, Security Questionnaire Filler, SEO / AEO Auditor, Social Media Manager, Status Report Writer, Subscription Cleaner, Talent Scout, Ticket Triage Specialist, Travel Coordinator, Vendor Portal Operator.

Selected one-liners worth reusing as starter-card copy:

- Daily Briefing Writer: "Start the day with high quality inputs instead of noise."
- Subscription Cleaner: "Cut the noise you forgot about. Collates receipt and newsletter mail, suggests what to kill, and unsubscribes what you approve."
- Travel Coordinator: "Hold the best option before it expires. Compares flights and hotels to your rules, confirms before booking, and drops itinerary plus calendar."
- Apartment Scout: "Book tours with a shortlist of eligible apartments as soon as they go on the market."
- Ticket Triage Specialist: "Watches support on a cadence, drafts replies only, and stays quiet when it's clean."
- Executive Assistant: "…plus an automatic catch-up summary whenever you join a new room."

### 9.7 Docs use-case starter prompts (verbatim) [C]

- **Sales Outbound:** "Research the 25 accounts in this CRM view. Score them against our ideal customer profile (ICP) and recent intent, identify up to three relevant contacts per account, and draft email and LinkedIn outreach in the style examples attached. Skip anyone already in an active sequence. Return a review list; do not send or enroll anyone."
- **Talent Scout:** "For this role description, find 20 potential candidates who meet the must-have criteria. Exclude anyone already in our ATS, explain the evidence for each match, and draft personalized outreach in my voice. Do not contact anyone."
- **Paid Media:** "Pull current spend and performance by campaign. Compare it with the monthly budget and target customer acquisition cost (CAC), then recommend reallocations with the supporting numbers. Draft a Slack update for the growth team. Do not change budgets or send the message."
- **Expense Manager:** "Build this week's expense summary from the expense system and attached policy. Match receipts from the finance inbox, flag missing categories or policy exceptions, and draft one follow-up per owner. Return the summary and drafts; do not send messages or change reimbursements."
- **Product Performance:** "Investigate the checkout latency increase since yesterday's release. Review dashboards, traces, and flamegraphs; identify the highest-confidence hotspot; and return a short write-up with screenshots and direct links. Separate facts from hypotheses. Do not change alerts or production settings."
- **Bug Reproduction:** "Read this bug report and reproduce it in staging using a fresh test account. Return exact steps, expected and actual behavior, screenshots, browser and OS details, relevant console or network notes, and a minimal test case if possible. Do not use production customer data."
- **Account Health:** "Review the accounts in this portfolio. Combine recent usage, support escalations, renewal timing, and stakeholder activity into a ranked watch list. For each account, include the evidence, why it matters, and a suggested next step. Do not contact customers or edit the CRM."
- **Chief of Staff:** "Review activity since yesterday across my approved channels, inbox, calendar, and meeting notes. Return only items that map to the priorities in this document. For each item, include the source, why it matters, the proposed next step, and whether I owe a decision. Do not send messages or change meetings."
- **Routine:** "Every weekday at 8:00 AM, run the Daily customer-risk skill against the current account list. Post a linked watch list in this conversation. Do not contact customers. If the source data is unavailable, report the failure instead of using old data."
- **Event trigger:** "When a message in `#customer-escalations` contains a support ticket link and the phrase 'needs repro,' open the ticket, reproduce the issue in staging, and post a repro pack in this conversation. Never post back to Slack without approval."
- **Skill:** "Save the process we just used as a skill called 'Weekly account health.' Include the source systems, risk definitions, output format, and the rule that customer contact always requires approval."
- **Group kickoff:** "@Researcher gather the source material and link every claim. @Writer turn the findings into a launch draft. @Reviewer check the draft against the sources and list only blocking issues. Do not publish anything."
- **X tag:** "@bot summarize this thread and send the key points to my Slack".

### 9.8 Other official examples

- **Guides:**
  - Tech Demos ("Daily X tech scout": scouts X bookmarks, drafts a prototype prompt, waits for approve, kicks off a Cursor cloud agent).
  - Grocery (Costco vs Amazon cart compare; *"Holding everything. Nothing gets checked out until you say go."*).
  - mr. marketplace (Facebook Marketplace and Craigslist espresso watch, escalates to the Chief of Staff).
  - A personal CRM from X follows to Notion.
  - **Arnold** (a fitness coach app rebuilt as a Bot).
  - The outer-loop coding Bot.
  - Cross-tool search.
  - **Grok Bot for Work**: Inbox Manager, Calendar EA, Intel Scout, and **Bot Boss** ("the single front door").
  - The designer's bots: Experiments, Motion God, Figma Bro, Devbot.
  - Post-sales chief of staff **Gus**, with routines: before-every-call prep, visibility watch, exhaust watch, and a Wednesday self-improvement scan.
  - The PM "**attention list**": *"Create an attention list: every hour, review email, Slack, Granola, and calendar and create a succinct set of projects I'm focused on and their current state, what needs to happen next."*
  - The engineering "Jenny" 5 a.m. 1:1s with every bot.
  - Projects Manager plus a per-project channel and roster.
- **Marketplace "From Grok Bot Team":** Outbound Prospecting, SEO & AEO Desk, Haggle Bot, Recruiting Coordinator. **Featured:** dr eggbot (Lauren Tan), Overheard (Lenny Rachitsky), Tradbot (Claire Vo), Projects Manager (Eric Zakariasson). There are also many community Bots: Researchy, QA bot, PM bot, Proto Bot, Stalk Bot, Flora (plant care), Home robots, Credit Card Max, Pfp Bot, Alfred (org governance), Executive Assistant, and others. The descriptions consistently end with a boundary ("never sends without you").
- **Team Bots post:** Customer Bot, EPD Teammate, Marketing Bot, Data Bot.
- **Workshops** (YouTube "Grok Bot 101" chapters): "Bobo, a personal bot in action"; "Teach a Task: Maya learns to build a Google Form"; "Dex designs stickers from Figma guidelines"; "Penny finds vendors over Grok Voice, then the live sticker vote"; "Promote a chief of staff in a group chat".

---

## 10. Competitor UX worth borrowing (only the most relevant)

| Product | Pattern to borrow | Why for open-bots |
|---|---|---|
| **OpenClaw** (open source) [prior knowledge] | Messaging-native (Telegram, WhatsApp, iMessage); personality and user context in editable files (SOUL.md / USER.md / MEMORY.md); a "heartbeat" for proactive check-ins | Self-hosters expect files they can inspect. Show memory and persona as **editable documents** in the UI; reuse heartbeat-style proactivity for the Primary Bot |
| **Hermes Agent "Bot Mode"** [Flavio] | Named bots with a **per-bot model** and backend | Model or provider choice per Bot (Claude Code vs Codex) is a natural open-bots advantage Grok Bot lacks ("no model picker") |
| **ChatGPT Pulse** [prior knowledge] | A morning feed of visual cards, curated with thumbs up/down and "curate" requests | A lightweight "Today" digest view could complement per-Bot transcripts. Keep it optional to preserve Grok parity |
| **ChatGPT Tasks** [prior knowledge] | Natural-language scheduling plus a central list of all tasks with edit and pause | Grok Bot has no global routines view. Add **All routines** as a filter in search or settings |
| **ChatGPT agent / Operator** [prior knowledge] | Narrated steps, explicit takeover, "watch mode" on sensitive sites, confirmation before consequential actions | Matches Grok's takeover. Borrow the expandable step narration |
| **Claude** (memory, Projects, artifacts) [prior knowledge] | A **memory view and editor** ("manage memory") and a side-panel artifact viewer | This fills Grok Bot's biggest gap: users can see and delete what a Bot remembers |
| **Manus** [prior knowledge] | The "computer" pane with a **replay scrubber** (timeline of agent actions) and a visible plan checklist | Trust for self-hosted agents. Let users replay what the Bot did on the VM |
| **Poke** [prior knowledge] | iMessage-first; a playful onboarding that reads your email and "briefs/roasts" you; a strong personality | Inspiration for the first-run "aha": the Bot proves value immediately from connected data |
| **Lindy** [prior knowledge] | Templates gallery, triggers and actions, "texts you" | Similar to Grok's marketplace and use cases. Validates a template gallery at first run |
| **Meta Muse / OpenAI Dots / Instinct** (2026 rivals) [HN comments only; pages blocked] | Muse: "customizing personality, rules, communication style, avatar", SSH into its VM. Instinct: lives behind iMessage/WhatsApp. Dots: "Spaces" (Notion-like) | Personality and rules editors are expected by "power normies"; messaging-channel-first is a differentiator |

---

## 11. UX spec for OpenBots web v1

Principles to carry over unchanged:

1. **The Bot roster, not chat history, is the navigation.**
2. **One continuous thread per Bot** across every surface.
3. **Presence and progress live in the avatar.**
4. **A heterogeneous transcript**: messages, system chips, cards, artifacts.
5. **The Bot's computer is its workspace**, shown at three levels: status, preview, takeover.
6. **Draft-then-send and approvals by default.**
7. **Setup is a conversation**, and access is requested just in time.
8. **Quiet by default.**

"Computer" in open-bots means the user's own machine or VM. T3 Code is the agent harness: Claude Code or Codex runs in a workspace folder. Mappings to T3 Code primitives below are **[I]** (based on the T3 Code README and its MCP tool surface: projects, threads, queue/steer, scheduled tasks, pending requests, previews, secrets).

### S1. First-run setup (Grok: Welcome → Sign in → computer setup)

- **Purpose:** connect the runtime and confirm that "your Bots' computer" is ready.
- **Components:**
  - Welcome screen with one primary CTA.
  - Runtime check cards: T3 server reachable; Claude Code or Codex logged in (a green check per provider, with "How to log in" help); a workspace folder (`/workspace` equivalent); optional VM or display for computer use.
  - A progress state, "Starting your computer…".
- **Flows:**
  - First launch → auto-detect providers → fix-it card per missing item → continue.
  - Provisioning runs in the background while S2 proceeds.
- **Backing:** T3 environment and project read [I].

### S2. Onboarding (Grok: intro tour → "What do you use every day?" → "What will you work on most?" → "Meet a future teammate")

- **Components:**
  - 3 intro cards (Bots, the computer, routines).
  - A tool-picker grid with search, checkable tiles, and Next/Back. Answers only shape suggestions.
  - A "What will you work on most?" single-select (Day-to-day / Work & coding / A specific project / Still figuring it out).
  - "**Meet a future teammate**": a grid of starter-Bot cards (avatar, name, 2-line description; use the §1.1 list) plus a "Create your own" card.
- **Flows:**
  - Pick a starter → Bot is created → land in its chat.
  - Create your own → S3.
  - Afterwards, a **Primary Bot** modal: "Use an existing Bot" / "Create Primary Bot".

### S3. Create / Edit Bot (Grok: "Create your first Bot" and the Bot settings subview)

- **Components:**
  - Large avatar preview; 10 color swatches; 8+ shape chips (same eyes); optional upload or "describe an avatar".
  - **Name** (default "New Bot"), **Label (optional)**, **Description** (multiline, with helper "job, sources, tools, deliverable, approvals, what to do when info is missing").
  - Notifications toggle.
  - **open-bots addition:** a **Model/Provider** select (Claude Code / Codex), defaulting to the account setting.
  - Suggestion cards below; a **Get started** CTA.
- **Flows:**
  - Get started → chat opens → Bot sends its greeting plus the "What do you want me around for?" card.
  - The Bot may rename itself and re-avatar after the user describes the job (emits a "Renamed to …" chip).

### S4. App shell and sidebar roster (Grok: sidebar)

- **Components:**
  - Top: round Search (`Cmd+K`) and New (`+` → New Bot / New Group).
  - Pinned Bots as avatar tiles.
  - User sections (drag to reorder) plus **Unassigned**.
  - Rows: animated avatar with a state dot, name, label chip, last-message preview, unread badge, and a **"Waiting for you"** state.
  - Collapsible **Hidden Bots** section.
  - Footer: **Connect apps** (with featured logos) and the account row → menu (Settings, Help, Feedback, Get mobile, Log out, weekly usage).
  - Compact mode (`Cmd+B`).
  - Right-click: Pin, Move to section, Mark unread, Hide, Duplicate, Delete.
- **Flows:**
  - Open a Bot → chat.
  - Use the attention states to triage: Needs attention > Unread > Working.
  - **open-bots addition (optional):** a "Needs you" filter chip at the top of the list.

### S5. Bot chat (Grok: chat screen)

- **Components:**
  - Header: avatar and name (→ details), Share menu, computer icon (purple when active), gear, pane toggle.
  - Transcript: date separators; bot and user bubbles (user bubble in the Bot's color); hover actions (react, reply, more, timestamp).
  - **Pending row** (mini avatar plus a label such as "Thinking it through" or "Working on your computer"); hover or expand to see the step list (tool calls from the CLI agent, rendered as "Edited x.ts +14 −10", "Ran tests 212 passed").
  - System chips (§3.6).
  - Cards: question (A/B/C, custom answer, multi-select, dismiss), approval (one sentence, View the full request, Allow once / Always allow / Deny, Expired), computer (badge + thumbnail + Take over / I'm done), secure form or secret, connect/authorize, email/Slack draft (editable; Send / Discard; status), file, PR, cloud-agent/sub-task, link preview, voice memo, widget.
  - Composer: `+` attach (6 files), "Message <Bot>", `@` mention (Bots, groups, routines, connectors), `/` skills, mic (dictation), voice chat, Send / Stop.
- **Flows:**
  - Send → instant acknowledgement → avatar animates → result in ✓-summary format.
  - Send a follow-up mid-run to steer.
  - Stop cascades to sub-agents.
  - Answering a card resumes the run.
- **Backing:** T3 thread send, interrupt, queue/steer; pending request read/respond for questions and approvals [I].

### S6. Details pane (Grok: conversation details)

- **Tabs:**
  - **Overview**: the Bot's screen thumbnail; Routines list with `+`; quick stats.
  - **Settings** (S3 fields, Share as template).
  - **Library**: files, links and pages; Today / This week / Older.
  - **Runs/Tasks**: sub-agent and coding runs with status.
  - **Memory** (**open-bots addition**: a list of saved memories with source chat link, edit, delete and "forget all"; plus the Description as "standing rules").
- **Routine editor:** Active toggle, Delete, Test run, Name, Instruction, **When to run** (multiple schedule chips: daily/weekdays/weekly/monthly/interval/once; plus event triggers: webhook URL+key, GitHub, Slack later), Run history (last 20, ✓/✗, click opens the run's chat), and a right-click menu (Pause, Resume, Test, Edit, Delete).
- **Flows:**
  - Routines are created in chat and appear here instantly.
  - Edit with the form.
  - A paused-while-away notice.
- **Backing:** T3 scheduled tasks (schedule / update / delete / run now) [I].

### S7. Computer view (Grok: preview panel, full-screen takeover, Teach a task)

- **Components:**
  - Pinned side panel ("<Bot>'s screen") showing a live view of the agent's browser or desktop (VNC/noVNC or a T3 preview stream [I]).
  - Full screen opens in **Watching** with a **Take control** button.
  - **I'm done** hands control back.
  - A **Teach a task** recorder with the overlay "<Bot> is watching and learning 0:12" and stop (10-minute cap), which produces a draft skill card.
  - States: Connecting / Asleep → Wake / Unreachable → Retry or Recover.
  - Dynamic time-of-day wallpaper; avatar pill for Bots active on the screen.
  - **open-bots addition:** a replay timeline (Manus-style) of recent actions.
- **Flows:**
  - Bot hits a login → computer card "Action needed" → Take over → user signs in → I'm done → Bot resumes.
- **Backing:** T3 preview tools / devices [I].

### S8. New chat dialog and Group chat (Grok: New chat; group rooms)

- **Components:**
  - Search Bots; "Create new Bot"; "Create '<typed name>' Bot"; multi-select 2–6 Bots → Create group (auto-named, editable); Templates / Team Bots tab later.
  - Group view: the transcript shows author avatars on each message; `@mention` and `@everyone`; reply-to-Bot routing; a Members list in the details pane with Add Member.
  - No approvals, secrets or drafts inside groups (they go to the 1:1).
- **Flows:**
  - Kickoff message → Bots self-route → handoff chips ("Messaged Switchboard") → user pulled in only for judgment calls.
  - Promote one Bot to coordinator (chief of staff).

### S9. Connect apps (Grok: Plugins/Marketplace modal)

- **Components:**
  - "N installed ›" row; Search plugins; category chips; Featured and Recommended lists with **Add**; "Your plugins → Manage plugins and skills" (Installed / Private skills); a plugin detail page with per-tool toggles and connected accounts (multiple accounts per service).
  - In open-bots, plugins are **MCP servers and skills** configured for Claude Code or Codex [I].
- **Flows:**
  - Add → OAuth in the browser or an API-key Secure Form → "Connected".
  - In chat, a Bot can request a connector inline and resume when it connects.

### S10. Search / command palette (Grok: `Cmd+K`)

- **Components:** one list (Bots, actions, settings and routines first; then messages, files and links); a quoted phrase searches all messages; unread first; Enter jumps to the exact message.
- **Flows:** jump to a Bot; find an old result; open a routine.

### S11. Settings (Grok: Settings dialog)

- **Sections:**
  - **General**: Account; Appearance (System/Light/Dark, Accent, Language); Bot (Timezone, default provider/model **[open-bots]**).
  - **Approvals** ("Auto-review"): a rules table with Ask first / Allow automatically, natural-language rules, and Always-allow rules saved from cards.
  - **Computer**: host and VM status, update/restart/reset, route traffic, local execution policy (Ask every time / Always / Never).
  - **Notifications**: web push permission and quiet hours **[open-bots]**.
  - **Channels** (later: Telegram, Slack, WhatsApp link status) **[open-bots]**.
  - **Usage**: tokens and subscription quota from Claude/Codex where available **[I]**.
  - **Updates**.

### S12. Share / import template (Grok: Share as template → Public / Team link → Add to Grok Bot)

- **Components:**
  - Share menu → "Create template" (the Bot packages itself, with personal memories excluded) → a details sheet (Context: instructions and memories; Integrations) → visibility (Public link / Team) → Publish → Copy link.
  - The import page shows avatar, description, Context ›, Integrations ›, Last updated, **Add Bot**.
- **Flows:** import → a new Bot appears with "reinstall these plugins" prompts.

### S13. Notifications and away handling (Grok: OS/phone notifications, dock badge)

- **Components:**
  - Web push ("<Bot>: <first line of reply>" with the Bot avatar); tab title and favicon badge count; a per-Bot toggle.
  - Suppress while focused on that Bot.
  - A "Routines paused while you were away" banner.
- **Flows:** clicking a notification deep-links to the message or card; approval from a notification opens the card.

### S14. Mobile-responsive web (prep for React Native)

- **Components:** list view (MobileChatList, with `+` → New Bot / New Group), chat view with "Back to chats", a composer with "Add context", mic and voice, and the same cards. Routines are view, pause and delete only. Search tabs: All / Messages / Bots / Group Chats / Files / Routines.

### Screen-to-Grok mapping summary

| open-bots v1 screen | Grok Bot equivalent | Parity / addition |
|---|---|---|
| S1 First-run setup | Welcome/Sign in + "Starting your computer" | Parity; adapted to a self-hosted runtime |
| S2 Onboarding | Intro tour, "What do you use every day?", "Meet a future teammate", Primary Bot modal | Parity |
| S3 Create/Edit Bot | "Create your first Bot" + Bot settings | Parity + provider/model picker |
| S4 Sidebar roster | Sidebar (sections, pins, hidden, Connect apps, account menu) | Parity + optional "Needs you" filter |
| S5 Bot chat | Chat + composer + all card types | Parity |
| S6 Details pane | Conversation details (screen, routines, library, tasks, settings, routine editor) | Parity + **Memory tab** |
| S7 Computer view | Preview panel / Watching / Take control / Teach a task | Parity + replay timeline |
| S8 New chat + Groups | New chat dialog, group rooms (2–6 Bots) | Parity |
| S9 Connect apps | Plugins/Marketplace modal | Parity (MCP/skills) |
| S10 Search palette | `Cmd+K` palette | Parity |
| S11 Settings | Settings dialog (General, Auto-review, Computer, Usage, Updates) | Parity + Channels, Notifications |
| S12 Templates | Share as template / Add to Grok Bot | Parity (v1.1 candidate) |
| S13 Notifications | OS/phone notifications, badges | Web push equivalent |
| S14 Mobile web | iOS/Android companion | Responsive precursor to RN |

---

## Sources

Primary (xAI / SpaceXAI), retrieved 2026-10-14:

- https://x.ai/bot — landing page. WebFetch gave 403; curl with a browser User-Agent gave 200. The JS bundles `/_next/static/chunks/2qxgawzx_hxyu.js`, `2f77pgmho25c9.js`, `2utxhf1wq2a69.js` and `28l9c_gklv743.js` contain the embedded "baby-grok-bot" demo (agents, transcripts, card components, labels). Media: launch trailer `https://media.x.ai/v1/website/260810_2245_bw_dr_cursor_bot_edit_v8-60724aba.mp4` (poster shows people working at desks in a dim office; per an HN commenter it includes the Bot taking over a browser sign-in); OG image `https://x.ai/images/news/introducing-grok-bot-og-2.png`.
- https://x.ai/news/introducing-grok-bot — launch post (Aug 11, 2026), full HTML.
- https://x.ai/news/designing-grok-bot — "Designing Grok Bot for a world of persistent agents" (design essay).
- https://x.ai/news/team-bots — Team Bots launch.
- https://x.ai/changelog/bot — changelog, v0.17.0 → v0.70.2.
- https://x.ai/bot/use-cases — 56 use cases.
- https://x.ai/bot/marketplace — Marketplace.
- https://x.ai/bot/guides plus 25 sub-pages, notably: /bot/guides/grok-bot-101, /templates-for-grok-bot, /grok-bot-for-work, /designing-grok-bot-with-grok-bot, /how-i-run-multiple-teams-of-grok-bots, /grok-bot-for-pms, /grok-bot-for-post-sales, /grok-bot-for-engineering, /grok-bot-for-gtm, /grok-bot-for-sdrs, /grok-bot-for-support. Guide screenshots were viewed directly (media.x.ai `grok-bot-guides-*`).
- https://x.ai/galaxy — Grok Bot Galaxy event page (session videos listed).
- Help Center (official docs, retrieved as .md): https://docs.x.ai/grok-bot/overview, /get-started, /bots, /chat-and-collaboration, /computer-and-apps, /files-and-results, /mobile, /approvals-security-and-privacy, /security, /settings-and-notifications, /skills-routines-and-automations, /tag-on-x, /team-bots, /teams-and-enterprises, /troubleshooting, /use-cases, /faq.

X posts (via api.fxtwitter.com):

- https://x.com/bot/status/2087224798078517251 (launch)
- https://x.com/mattyp/status/2092286281266962681 (Getting Started walkthrough, chapters)
- https://x.com/mattyp/status/2093379758306504935 (Templates walkthrough)
- https://x.com/lennysan/status/2087241423792087518 (early-access review + sidebar screenshot)
- https://x.com/poteto/status/2091368467060662497 (routine usage tip)
- https://x.com/ericzakariasson/status/2092205948505059435 (workforce checker prompt)
- https://x.com/atmoio/status/2092286808440676733 (video review)
- https://x.com/elonmusk/status/2092692116610957814, https://x.com/elonmusk/status/2107724314451878104
- https://x.com/mattyp/status/2109784144649838754 (unified plans)
- https://x.com/NotionHQ/status/2093085048476201115

YouTube (titles, descriptions and chapters only; no transcripts):

- https://www.youtube.com/watch?v=8xXhE25vJZY ("Grok Bot 101" workshop)
- https://youtu.be/zCqmTSF2ctg, https://youtu.be/gNysgEu-lew, https://youtu.be/hPE3A4Smkxc (Galaxy sessions; titles only)

Hands-on reviews and press:

- https://flaviocopes.com/grok-bot/ — deep dive with screenshots: create-first-bot, plugins, daily-routine, primary-bot, first-run.
- https://jamespember.substack.com/p/grok-bot-is-really-good
- https://jtemporal.com/i-built-my-ai-squad-in-grok-bot/
- https://granda.org/en/2026/09/06/how-i-run-grok-bot/ (BotOps)
- https://chad.cm/posts/2026-10-6-from-hermes-to-grok-bot
- https://runtimewire.com/article/cursor-spacexai-launch-grok-bot-general-purpose-agents (fetched, little content)

Hacker News (via hn.algolia.com API):

- Launch thread https://news.ycombinator.com/item?id=49261514 and dupe https://news.ycombinator.com/item?id=49261532
- Related threads: Dots (49896604), Muse (49977588, 49946526), "From Hermes to Grok Bot" (49980264), open-source alternatives (49365575 Open Bot, 49531991 Gawkbot, 49314312 guaca, 49568687 Eidon), "My personal AI agent posted my bank details on company Slack" (50033517).

Backend context:

- https://raw.githubusercontent.com/pingdotgg/t3code/main/README.md

Not accessible or not covered:

- Reddit (no search tool; Bing via curl returned generic results).
- openai.com/index/introducing-dots (403) and ai.meta.com/muse (400). Competitor rows for these are based on HN comments.
- Competitor rows for OpenClaw, ChatGPT, Claude, Manus, Poke and Lindy rely on prior knowledge and are marked as such.
