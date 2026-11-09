# 19: Mausbot (mausbot.com), the product: setup, UX, pricing, and what to take from it

*Research date: 2026-10-17. Read-only. This is the product and website view. Research 16c (2026-10-14)
is the code teardown of the same project (OpenMausBot); where the two disagree, this report is newer
and says what changed.*

**Sources and method**
- **Site pages**, fetched with curl and turned into text:
  - mausbot.com: `/`, `/download`, `/pricing`, `/pro`, `/solutions`, `/solutions/call-center`,
    `/enterprise`, `/alternatives`, `/partners`, `/demo`, `/contact`, `/post-about-us`,
    `/privacy`, `/terms`, `/refund`, `/blog`;
  - nine blog posts;
  - botmrr.io.

  WebFetch summarised and wouldn't quote at length, so the quotes below come from the raw HTML.
- **The scripted demo** (`/demo`) runs in the browser, so I drove it in headless Chromium. I opened
  four bots, answered an approval and typed a message.
- **Docs.** The live docs are at docs.openmausbot.com. I read their source in the repo
  (`apps/docs/content/docs`), plus `docs/*.md` and the README, at `main@351c04d` (2026-10-17 19:46
  UTC).
- **Other sources:**
  - repo screenshots in `docs/screenshots/`;
  - the GitHub REST API (stars and releases);
  - the npm registry.
- **Tags:** **[C]** means confirmed on a page, in the docs or in the code. **[I]** means inferred or
  estimated by me.

**Not fetched:**
- the Discord, which is where the phone apps are handed out;
- the X testimonial links;
- the Cloud checkout and sign-in at cloud.openmausbot.com (I didn't sign up);
- Product Hunt.

`mausbot.com/docs` and `docs.mausbot.com` return 404. `www.openmausbot.com` redirects (308) to
mausbot.com.

---

## 0. TL;DR

- **What it is.** Mausbot is OpenMausBot renamed (it was OpenGrokBot before that). It's a free,
  Apache-2.0, Telegram-style desktop app. Each contact in it is a Claude, Codex or Grok agent (plus
  8 other CLIs) running on your machine, under your own logins. A paid hosted "Cloud" (from $29 a
  month) keeps the bots running while your laptop is closed.
- **It's faster to start than OpenBots.** The site's path is 4 user steps and the real flow is about
  6. It is a signed `.dmg`, an `.exe` or a `.deb`, or `npx openmausbot` (a 4-question wizard).
  Bots use the CLI login you already have.
  - **OpenBots:** 7 steps and Linux only, including a terminal `/login` in a separate config folder.

    > **2026-11-09:** OpenBots also installs on a Mac with Apple silicon, and Claude Bots use the owner's own Claude Code login with no second sign-in. This holds for §2.7's Platforms and Model sign-in rows too; see `docs/guide/install.md` and `docs/dev/provider-instances.md`.
- **It reaches phones without Tailscale.** There are native iOS and Android companions (handed out
  on Discord) and a PWA. Remote access comes three ways:
  - same Wi-Fi;
  - Tailscale;
  - an emailed-code account that sets up `https://c-….openmausbot.com` through a Cloudflare Tunnel.
- **The site sells approvals that the app no longer shows by default.**
  - v0.1.109 (Oct 14): "Bots start with Full access, on every engine."
  - v0.1.111 (Oct 15): "Full access no longer asks before sends", meaning email, Slack, posts and
    payments.
  - The docs now say: "OpenMausBot adds no approvals of its own on top of the access level you
    chose."
  - Yet the demo, the README ("Bots ask before they act") and `/alternatives` ("an approval card
    before every shell command by default", facts dated Oct 8) still sell approvals.
- **It has accreted a lot.**
  - 11 engines, Composio, Boat cloud desktops, a local VM and host control, saved website logins.
  - Voice: text-to-speech, calls and OpenAI "Live".
  - Rooms, a Chief of Staff, threads and folders, triggers, webhooks.
  - Its business lines: white-label, an AI call center, paid partner placements, rewards for
    posting about it.
  - The demo is clean. The real app's header, New bot dialog and settings are crowded (§3.4).
- **The five moves for us** (§6.3), in order:
  1. a one-command install with in-app Bot sign-in;
  2. a no-install scripted demo that shows *our* approval cards;
  3. a routine calendar and catch-up runs;
  4. make "approval-first by default" the headline contrast;
  5. outcome-framed templates plus a Mausbot team importer.

---

## 1. What Mausbot is, who it's for, and the pitch

- **Pitch, from the site:**
  - The hero says "Your business on autopilot" and "The open source Grok Bot alternative."
  - The footer says "Your own team of AI bots, in a chat app. Free, open source, and running on your
    own machine." (https://mausbot.com/)
- **Pitch in one line [I]:** a messaging app where every contact is a coding-agent CLI on your
  computer, with an optional paid cloud machine that keeps them working when you don't.
- **Who it's for.** The plan cards say "For trying it on your own computer", "For personal
  workflows", "For knowledge workers" and "For solo business owners" (https://mausbot.com/pricing).
  - The homepage's eight example jobs are business ops: Sales Follow-up, Chief of Staff, Recruiter,
    Bookkeeper, Bug Fixer, Support Triage, Competitor Watch and SEO Growth.
  - `/enterprise` sells white-label workspaces to software companies.
  - `/solutions` sells "AI call center" voice agents.
  - The demo bots (Inbox, Release, Chief of Staff, Weekly numbers, Research, Review) read as a
    developer-founder's team.
- **Who makes it.** Supamaus Software Private Limited (Baramati, Pune, India), with creators Milind
  Soni and Omkar Satpute (https://mausbot.com/contact). The installers and code still say
  OpenMausBot ("Installer filenames may still use the project's original OpenMausBot name",
  /download).
- **Traction [C]:**
  - GitHub: 5,046 stars, 850 forks and 389 open issues; created 2026-08-11 (API, 2026-10-17).
  - Releases: 30 between v0.1.84 (Sep 17) and v0.1.114 (Oct 16).
  - The partners page claims "10k+ people using the app", "90k unique visitors a month" and "2.7k
    people in our Discord".
  - The site has 39 blog posts, mostly "X vs MausBot" SEO pages (Grok Bot, Muse, dots, Cue,
    Instinct, Bops, Hark, Rakazo, OpenBot by CopilotKit, OpenClaw, Hermes). None mentions OpenBots.
- **Money lines [C]:**
  - Cloud plans and Team/Business plans (§5).
  - White-label at $1,000, $3,000 or $9,000 a month, plus a "One-time setup of $5,000"
    (https://mausbot.com/enterprise).
  - Paid "Featured Partner" placements in the app (https://mausbot.com/partners).
  - "Post about MausBot. Get paid in Claude credits", up to $50 (https://mausbot.com/post-about-us).
  - GitHub Sponsors.
  - BotMRR (https://botmrr.io), a template site of "Bot templates that make money" with 20 teams and
    10 sponsor slots, all of them still open.

---

## 2. Install and setup

### 2.1 Hosted or self-hosted, and always-on

- **Both.** The free app is self-hosted on your own desktop: "A single server on 127.0.0.1 owns
  every agent process … Transcripts, keys, and events live in ~/.openmausbot on your own disk"
  (home).
  - Cloud is hosted: "Your own cloud machine runs your bots 24/7, so they keep working when your
    laptop is closed" (https://mausbot.com/pro).
- **Is an always-on machine needed? Only for the paid path.** "Bots hosted on that computer cannot
  work while it is asleep, offline, or shut down. To keep working independently of your laptop, you
  need an always-on host, such as a separately configured server or the optional paid MausBot Cloud
  workspace" (home FAQ).
  - The desktop has **Keep this computer awake** for the phone companion, "off by default"
    (docs: mobile/ios-companion).
  - Routines can **Also run when OpenMausBot starts**, which catches up on a missed run "by more
    than 12 hours" (docs: features/automation).

### 2.2 Path A: the desktop app (what the site leads with)

The site gives four steps: "Download the desktop app · Connect one provider · Create your first bot
· Send a small, useful task" (https://mausbot.com/#quickstart). The real flow, from the docs and
screenshots, is six:

1. **Download** a 255–322 MB installer (v0.1.114 assets: `.exe` 255 MB, `.deb` 261 MB, Apple
   silicon `.dmg` 305 MB, Intel `.dmg` 322 MB).
2. **Install.**
   - macOS: "Signed & notarized"; drag it to Applications.
   - Windows: "needs no administrator rights", but it isn't code-signed, so "SmartScreen shows
     'unknown publisher': More info → Run anyway" (README).
   - Ubuntu: `sudo apt install ./OpenMausBot-amd64.deb`, "Beta; GNOME is the supported desktop".
3. **The welcome card** asks for a name and email: "Bots that do real work on their own computer.
   Tell us who you are and we'll let you know when big things ship." It has a **Maybe later** link
   (screenshot `docs-onboarding.png`).
   - Since v0.1.113 the welcome tour also offers to import skills and MCP servers from Claude Code,
     Codex, Cursor, Claude Desktop or Gemini, and pitches Cloud.
4. **The engine check**, titled "Your engines: Bots run on AI tools installed on this computer —
   here's what we found."
   - Engines appear as **Ready** or **Needs setup**, with the exact install command (screenshot
     `docs-engine-detection.png`).
   - If the CLI isn't signed in, you leave the app: "Run it once in a terminal and complete sign-in.
     Restart OpenMausBot" (docs: getting-started/installation).
5. **New or share → New bot.** It's a dialog with **Identity, Model, Soul, Skills, Memory,
   Routines, Access, Permissions, Voice & alerts**, then **Create bot**.
   - "A working folder is only needed for tasks involving files."
   - "New bots start at Full access unless the saved defaults pick another level" (docs:
     getting-started/first-bot).
6. **Send a first task.** The site's sample: "Help me plan tomorrow morning. I have two hours to
   reply to emails, write a project update, and prepare for a meeting…" (/download).

- **Time to first useful result.** No page states one.
  - **[I]** My estimate: 5–10 minutes when `claude` or `codex` is already signed in, mostly the
    300 MB download.
  - Add the CLI's own install and login when it isn't.
- **Why it's short:** Claude bots run on the CLI login you already have, with isolation flags. No
  bot-only sign-in is needed (docs: getting-started/configuration, "Claude Code isolation").

### 2.3 Path B: terminal, `npx openmausbot`

- **Command:** `npm install -g openmausbot` then `openmausbot`, or `npx openmausbot`. It needs
  Node 24; npm 0.1.114 unpacks to 50 MB.
- **A four-question Clack wizard** (docs `cli-onboarding.md`):
  1. Choose ChatGPT/Codex, Claude Code or an API service.
  2. Sign in or paste a hidden key. "Setup asks before installing a missing Codex or Claude CLI.
     Codex also offers device-code sign-in."
  3. Choose a model.
  4. Optionally connect a phone.
- **Then it runs:** it "opens its local address in a browser". It's a foreground server: "Keep the
  terminal open."
- **The gaps:** "API-key connections currently support chat only." "API keys are saved as plaintext,
  not encrypted, in private `config.json` (`0600`)."

### 2.4 Path C: server or VPS

`npx openmausbot serve` takes `--tunnel` (after `npx openmausbot login`), `--tailscale`, or your
own domain through Docker Compose with Caddy. There's also `service install` (docs: self-hosting,
deploy-vps).

### 2.5 Path D: Cloud (hosted)

- **Steps:** "Pick a plan" → hosted checkout → emailed sign-in link → "Open in the app" (or
  **Settings → MausBot Cloud**) → "Sign in to Claude or ChatGPT on your Cloud, or add an API key"
  (/pro).
- **Speed:** v0.1.113 puts the purchase in the app, and Cloud is "ready, in about two minutes".

### 2.6 Reaching it from a phone away from home

- **The apps:** "Android 8.0 or newer" and "iOS 17.0 or newer" companions. "Join our Discord and ask
  for the Android app. The current build is shared there." The iOS link is shared there too
  (/download).
  - **The PWA:** "This web app does not add offline chat, push notifications or native phone
    computer control" (`docs/phone-web-app.md`).
- **Pairing:**
  - The desktop opens "a two-minute pairing window with a high-entropy QR credential and a six-digit
    manual fallback". Each device gets its own token in the iOS Keychain (docs:
    mobile/ios-companion).
  - CLI codes are "single-use, and expire after five minutes".
- **Routes** (docs: mobile/ios-companion, /privacy):
  - **Same trusted Wi-Fi:** "Bonjour discovery and direct HTTP".
  - **Tailscale:** "with the computer's MagicDNS name", typed in by hand.
  - **"Use your phone anywhere":** a passwordless emailed code "provisions one HTTPS address for
    that computer". An outbound `cloudflared` connector carries the traffic.
    - "Messages, approvals, transcript responses, and screen frames pass through Cloudflare in
      transit, but are not written to our database" (/privacy).
    - No page states a price for it.
- **Push:**
  - **iPhone:** closed-app alerts go through APNs, via the hosted control plane, and only when
    hosted access is on. "An alert carries only its kind, the bot's and room's names and opaque
    IDs; never message text" (`docs/ios-privacy.md`).
    - The older docs callout still says "a terminated iOS app cannot be awakened without a future
      APNs relay".
  - **Desktop and Android:** browser notifications for new messages since v0.1.112.
  - **Pricing:** "Phone alerts when a bot finishes or needs you" is listed as a Personal-plan
    feature. **[I]** That likely means the always-on Cloud, since a free install's alerts stop
    when the computer sleeps.

### 2.7 Against OpenBots

| | Mausbot | OpenBots |
|---|---|---|
| Install | 1 download, or `npx openmausbot` | `git clone`, `npm run setup`, `npm run build`, `npm run install-cli` |
| Platforms | macOS, Windows, Ubuntu (beta) | Linux x64 (macOS untested) |
| Model sign-in | Reuses your CLI login; the wizard can install the CLI | A separate login: `CLAUDE_CONFIG_DIR=~/.openbots/claude-bots claude`, then `/login` |
| Steps to first chat | 4 (site), about 6 (real) | 7: install, start, pair, Get ready (Set up, sign in, sandbox), create, intro |
| Phone | Native apps (Discord) + PWA; Wi-Fi, Tailscale or a managed Cloudflare address | PWA only; Tailscale Serve (`openbots remote enable --apply`, `sudo tailscale set --operator`) |
| Always-on | Paid Cloud | None; "Bots and routines run while your computer and OpenBots run" |

---

## 3. The core UX

### 3.1 The screens

- **Sidebar**, from screenshots `hero.png`, `docs-fresh-bot.png` and `triggers-v2/chat-card-after.png`:
  - top: Search;
  - **Bots**: triangular mascot avatars, a name, a time, a one-line preview;
  - named teams, as sections;
  - **Tools**: Automations, Team map;
  - Files, Connected apps;
  - the profile ("You") with a settings gear.
- **Chat header:** the bot's name with an edit pencil, **+ Task** (now threads), a model pill
  ("Claude Sonnet 5"), a call icon, a computer icon, an Inspector (bug) icon and "…".
- **Right pane:** the Agent profile, or the Computer panel (a live screen, plus "Runs on").
- **Other pages:**
  - **Automations:** List or Calendar, Day or Week, a mini month, a **My bots** list with "Drag a
    bot onto any time to schedule it";
  - Team map, Files, Settings.
- **Phone** (`activity-full-bubbles-ios.jpg`): a back button with an unread count, call, the
  avatar, a **Threads** button, a computer button, a thread picker ("Pepper · Triage Gmail ▾"), and
  a composer reading "Sends after this turn" with Stop and mic.
- **Home screen: there isn't one.** The app opens on a chat. A new bot greets you ("Hey — I'm
  Bramble. Nice to meet you.") and shows a question card: "What do you mostly want help with? …
  A Work & projects · B Writing & research · C Life admin · D A bit of everything · Type your own
  answer".

### 3.2 How a chat looks (the scripted demo, https://mausbot.com/demo)

The demo labels itself "Scripted interactive preview. Replies are simulated; this is not a
recording of the shipping app or a live agent."

- **Tool calls** show as monospace chips, each with a ▸ disclosure. Inbox: "Sweep my inbox before
  standup." → "▸ Reading 62 unread threads" → "▸ Archived 26 newsletters and receipts" →
  "▸ Drafted 6 replies" → "Done. Archived 26, drafted 9 routine replies, and left 6 for you to
  check."
  - **[I]** Note the figures disagree: 6 drafted in the chip, 9 in the reply.
- **Approval.** Release: "Cut 0.1.18 for Windows." → "▸ pnpm package:win" → "▸ Built
  OpenMausBot-setup.exe (98 MB)". Then a card:
  - **Publish release to openmausbot-releases**
  - `gh release upload v0.1.18 OpenMausBot-setup.exe`
  - **Allow** (green) and **Deny**.

  After Allow, the card collapses to "✓ Allowed" and the reply follows.
- **Delegation.** Chief of Staff: "▸ Delegating to Research: signup funnel, last 14 days",
  "▸ Delegating to Inbox: …", "▸ Research reported back: drop starts Tuesday, mobile only", then
  one consolidated answer.
- **Streaming [C]:** "Streaming responses with live tool activity" (docs: features). In the demo,
  "Inbox is working…" shows under the chips while the turn runs.

### 3.3 How the real chat works (docs, release notes)

- **The approval card.** v0.1.111 made it "One compact approval card. A permission ask is now one
  short row with Deny and Allow once. The details sit behind a chevron."
  - The broader set, from research 16c §3: Allow always, this session, or this command.
  - Cards can be answered **by voice**.
- **Changes a bot makes to itself** apply at once, with no card: "each change shows in the
  conversation as one plain line, for example 'Clive set up the team: added @Mira', with
  **Details** … and **Undo**" (docs: approvals-and-inspector).
- **Routine card in the chat:** "Set up: Every weekday at 9 AM, Scout sends you a summary of your
  inbox · Last ran today 12:58 AM ✓ … Pause · Edit · Undo". The bot creates it "with no
  confirmation".
- **Groups.** "the notes it writes while working fold into a **Worked for…** row above that reply"
  (docs: bots-and-tasks).
- **Busy bots.** Messages to a busy thread queue, and supported providers can be steered. The usage
  chip shows uncached input, cached input and output (docs: chat-and-teams).

### 3.4 Simple or cluttered?

- **The demo is simple:** six bots, one composer, two header icons, short replies.
- **The real app is crowded.** Concrete examples:
  - **The header** has 5–6 controls: + Task, the model pill, call, computer, Inspector, ….
  - **The New bot dialog** has 9 sections before **Create bot**.
  - **The Agent profile pane** opens on the avatar. It offers 10 mascot expressions, 10 colours and
    4 shapes, plus "Generate with GPT Image 2" with a paste-your-OpenAI-key field, all **above** the
    Name field (`agent-profile-desktop.png`).
  - **The vocabulary keeps changing:**
    - "The conversations previously called **Tasks** are now **Threads**."
    - "Groups are the conversations previously called channels or rooms."
    - The sidebar went from "Tasks & routines" to "Automations", and from "Plugins" to "Connected
      apps".
  - **Thread model rules** take a paragraph: "(bot's model)", "Use Ada's model", "Switch them too",
    plus the rule for what happens when "a thread's own model can't run".
  - **The settings surface** is wide: Engines, Connections, MCP servers, Decision model, Logins,
    Remote access, Companion, Usage analytics, Defaults for new bots, multiple Claude accounts,
    `config.json` instance scopes.
- **Their own words on the trade:** "a chat app is a worse place to read a diff than an editor is.
  It always will be" (https://mausbot.com/blog/chat-app-not-an-ide).

---

## 4. Features: Mausbot against OpenBots

**OpenBots status:**
- **Have**: we do it.
- **Partial**: some of it, or a narrower version.
- **Missing**: we don't do it.
- **Different**: we do it another way on purpose.

| Area | Mausbot [C] | OpenBots | Status |
|---|---|---|---|
| Bot persona and instructions | Identity and Soul sections | Persona per Bot, templates | Have |
| Readable, editable memory | Plain-text memory, team memory; gauge, expiry, undo (16c §4) | `MEMORY.md` and `USER.md`, view, search, edit | Have (theirs has more polish) |
| Profile shared by every bot | "About me", up to 24,000 characters | `USER.md` per Bot | Partial |
| Engines | Claude, Codex, Grok, Cursor, Kimi, Droid, Antigravity, OpenCode, Qwen, Hermes, Pi, OpenAI-compatible APIs, Mistral | Claude (plan, API key, Bedrock) and Codex | Partial |
| Model per bot and per chat | Per bot, with a per-thread override, switchable mid-chat | Per Bot in settings | Partial |
| Another engine when limits run out | "Continue on another engine when one runs out" (v0.1.111) | A card offers a model that worked, when a model is refused | Partial |
| Uses your own CLI login | Yes, by default | Bots sign in separately; `~/.claude` and `~/.codex` are never used | Different |
| Default approval posture | **Full access** since v0.1.109 | Approval-first; anything that writes, sends or deletes waits | Different (ours is stricter) |
| Approval card | Compact Deny / Allow once; always grants; voice answers | Allow once, this session, Always (an exact rule), Deny; a draft card for sends | Have |
| Guard on outbound sends | "Send on your behalf?" below Full only; skipped at Full (v0.1.111) | Drafts with Send / Edit / Discard; never allowed for a session | Have (ours is stricter) |
| Decision log | Fleet-wide, redacted NDJSON (16c §3) | Per-app audit | Partial |
| OS sandbox for host bots | None (16c §7) | bubblewrap required | Have (ahead) |
| Routines | Once, weekdays, every 5–1,440 min; a bot creates them without asking; remember the last run; run on start | Once, schedules, time zones; a Bot proposes and you create; a daily cap | Partial |
| Webhook triggers | Separate receiver on :8800 | None | Missing |
| Calendar of routines | Week and day calendar, drag to schedule | List in the details pane | Missing |
| Threads and side chats | Threads, folders, up to 3 running per bot | Side chats per Bot | Have (no folders) |
| Search | Bot names and message history | Search across every chat | Have |
| Files in and out | Attachments (10 MiB images, 25 MiB docs, 512 MiB quota); Files page | `inbox/` and `out/`, file cards, previews | Have |
| Group chats | Groups with @mentions, Everyone, Auto routing, per-bot stop | Not built | Missing |
| Chief of Staff delegation | Delegates to up to 40 teammates, `create_bot` | A Chief of Staff template; handoffs | Partial |
| Bot-to-bot handoff | `coordinate_bots`, without owner OK | Handoffs, "with your OK each way" | Have (different on purpose) |
| Connected apps | Composio (hosted broker, "500+ apps"), HighLevel, per-bot grants | Executor, local; early | Partial |
| Browser and computer use | Built-in Chrome, Local VM, Boat cloud desktop, host control, saved logins | None | Missing |
| Voice | Text-to-speech (ElevenLabs, Fish, Mac, Chatterbox, Grok), voice notes, calls, OpenAI Live | None | Missing |
| Dictation | macOS on-device | The OS's own only | Missing |
| Desktop app | Electron for macOS, Windows, Ubuntu; auto-updates | A web app on Linux | Different |
| Phone | Native iOS and Android companions, and a PWA | PWA | Partial |
| Remote access | Wi-Fi, Tailscale, managed Cloudflare address | Tailscale Serve only | Partial (narrower on purpose) |
| Push | APNs through a hosted relay; browser notifications | Web Push and ntfy | Have |
| Always-on hosting | Cloud, $29–99 a month | None | Different |
| Sharing and templates | Team files, presets, org library, BotMRR one-click teams | `.openbots.json` export and import, with a preview, routines paused | Partial |
| Usage visibility | Per-thread tokens and cost | Plan meter, per-Bot tokens, share of the plan window | Have |
| Inspector and raw events | Inspector pane | A "Worked for 12s ›" work log | Partial |
| Command palette | ⌘K | Ctrl+K | Have |
| Teams and multiple users | Team, Business, white-label | One owner per install | Different |
| External control | A stdio MCP server; `openmausbot run` for CI | CLI for start, pair, status, logs | Missing |
| Languages | 10 on the site; 12+ after v0.1.112 | English | Missing |
| Telemetry | PostHog **on for a fresh install** (`src/lib/analytics.test.ts`: "is on for a fresh install"), with an optional email link | "There is no telemetry" | Have (ahead) |

The privacy page says "The desktop and companion apps contain no advertising SDKs and no
third-party analytics SDKs" (/privacy, updated Oct 9). The README and `docs/analytics.md` describe
optional PostHog in the app, on until switched off. The two don't match.

---

## 5. Models, providers, pricing and limits

### 5.1 Models and providers

- **Bring your own.** "Bots run on the claude, codex, and grok CLIs already installed on your
  computer, using your logins and your subscriptions, with no proxy in the middle" (home). More
  engines come through ACP and OpenAI-compatible endpoints (docs: providers).
- **Cloud credit.** "Your free trial includes $5 of Claude credit … Bots use it through MausBot's
  own engine, not Claude Code" (/pro).
  - **[I]** That suggests an API-backed engine of theirs.
  - 16c §2 flags hosted consumer-plan sign-in as a ToS grey area.
- **"No second AI bill."** "Model usage is billed by your provider, never marked up by us"
  (/pricing).

### 5.2 Pricing (https://mausbot.com/pricing, https://mausbot.com/pro)

| Plan | Price | Machine | Computers at once | Computer-hours a month | Voice | Claude credit |
|---|---|---|---|---|---|---|
| Free | $0 | Your computer | — | — | — | — |
| Personal | $29 a month | 2 vCPU · 2 GB, 10 GB | 1 | 50 | about 30 min | trial only |
| Pro | $49 a month | 4 vCPU · 4 GB, up to 50 GB | up to 4 | 200 | about 1 hour + live calls | $10 a month |
| Max | $99 a month | 8 vCPU · 8 GB, up to 100 GB | up to 8 | 500 | about 3 hours | $20 a month |
| Team | $169 a month ($135 billed yearly) | shared | 4 | 250 | about 5 h | none |
| Business | $599 a month ($479 billed yearly) | shared | 10 | 1,000 | about 20 h | none |
| Business self-hosted | $299 a month, billed yearly | your servers | no cap | no cap | your own key | none |

- **Seats.** Team covers up to 5 people. Business covers 20, with extras at $25 each a month; the
  self-hosted Business plan charges $10 a seat.
- **Extra hours:** "Extra cloud computer-hours are $0.05 each."
- **Research tools:** 5,000 lookups a month on Pro, 15,000 on Max.
- **White-label:** $1,000, $3,000 or $9,000 a month, a 12-month agreement and $5,000 setup; on your
  own servers, $5 per user a month with a $1,000 minimum.
- **Trial:** "3-day free trial, with $5 of Claude credit … Checkout asks for a card, and your first
  payment is on day 4", "one per person". The trial gives "3/30 of each monthly allowance". If you
  don't subscribe, "files are kept for 3 days, then deleted."
- **Refunds:** "No refunds for part of a month"; Dodo Payments is the merchant of record (/refund).
- **Coming soon:** "Slack, Telegram and iMessage · On Pro and Max" and "Spending cap on your AI
  bill" (/pricing).
  - /pro contradicts that part: "Slack agents … Not included in Personal, Pro or Max yet."
- **Marketing maths:** "A virtual assistant costs about $39 an hour … Up to $19,401 saved a month"
  on Max. The small print: "Compares hours, not output."

### 5.3 Limits [C]

- **Free:** bots work only "while your computer is on".
- **Cloud:** computers and voice are under "fair use". "A small computer counts as half an hour."
  Allowances reset "on the 1st of each month (UTC)". "Heavy 24/7 use can hit your plan's limits;
  Claude Max or an API key is recommended" (/pro).
- **App:**
  - "Up to three direct threads can run per bot, including threads waiting for your approval."
  - Codex starts are limited to "at least 2, or one per CPU" (v0.1.110).
  - Attachments: 10 MiB per image, 25 MiB per document, 50 MiB and 4 items per message, 512 MiB
    in total.
  - Voice notes are capped at 1,000 characters.
  - "Approval coverage depends on the engine and tool, so it is not a guarantee that every action
    will pause" (home FAQ).

---

## 6. What to copy, what to avoid, and the top five

### 6.1 Copy

- **The engine-check screen:** "Ready" and "Needs setup", with the exact next command. Then run the
  sign-in for the user. Their wizard offers to install the missing CLI and Codex device-code sign-in
  (`cli-onboarding.md`), where we send people to a terminal `/login`.
- **A one-command start:** `npx openmausbot` with four questions, then the browser opens.
- **A scripted, no-install demo on the website:** "nothing you type leaves this page". It's an
  honest label and a 30-second pitch.
- **Routine receipts in the chat**: "Last ran … ✓ … Pause · Edit · Undo". Also **Post results to**
  a thread, **Remember the last run** (the previous report, up to 2,000 characters), and **Also run
  when OpenMausBot starts**, which covers runs missed by more than 12 hours.
- **The calendar of every routine.** A user on /pricing: "having the crons on a calendar is great!
  Haven't seen them visualised like that before."
- **Outcome-framed job cards:** each says what the bot does, **Runs** (when), **Uses** (which apps),
  and "Nothing sends until you approve it" (home).
- **"Continue on another engine when one runs out."** It's offered and never automatic ("Nothing
  switches unless you pick one", v0.1.111).
- **A compact approval row** for the phone, with details behind a chevron.
- **Content-free push payloads:** kind, names and opaque IDs.
- **Honest comparison pages:** a "Where Grok Bot is still ahead" section
  (/blog/grok-bot-vs-openmausbot), and a FAQ that answers "What happens when my computer is off?"
  plainly.
- **A first-message question card:** lettered options plus "Type your own answer".

### 6.2 Avoid

- **Defaults that contradict the pitch.** They run Full access by default, and at Full sends go out
  with no card (v0.1.109, v0.1.111), while the site, the demo and the README still sell "ask before
  they act".
- **Bots that change themselves with only an Undo.** Skills, profile, model, team setup and their
  own routines all apply "at every approval level".
- **Analytics on by default, plus an email gate at first run,** in a "local-first" app whose privacy
  page says it has none.
- **Sprawl.**
  - Settings and engine sprawl.
  - Renaming core nouns every few releases.
  - An avatar studio that sits above the bot's name.
  - 30 releases in 30 days, with fix releases for the previous day's regressions (v0.1.109: "fixes
    two problems in 0.1.108").
- **Store friction:** phone apps handed out through Discord, and an unsigned Windows installer.
- **Plaintext API keys** in `config.json`.
- **Vendor brokers in core flows** (Composio, Boat, Cloudflare, PostHog), and a funnel spread over
  white-label, call centres, paid partner slots and paid posts.

### 6.3 The five highest-leverage ideas, ranked

1. **Ship `npx openbots` with in-app Bot sign-in**, replacing clone, setup, build, install-cli and a
   terminal `/login`. *Why: their 4-question wizard against our 7 steps is the biggest adoption gap
   we have, and closing it costs us nothing in safety.*
2. **Put a no-install scripted demo on our site and README.** It should show a real approval card,
   a draft send and a routine proposal. *Why: approval-first is our differentiator, and a
   30-second demo sells it to people who will never clone a repo.*
3. **Add a routine calendar (week view) and "run when OpenBots starts" catch-up**, plus
   **Remember the last run** and a results thread. *Why: users single out the calendar, and
   catch-up runs blunt our "computer off" weakness without a hosted cloud.*
4. **Make "approval-first by default, sandboxed, no telemetry" the headline,** on a dated, factual
   page. Cite their v0.1.109 and v0.1.111 notes and our sandbox. *Why: the best-known open
   alternative just dropped that position, so it is now the clearest provable contrast in the
   category.*
5. **Build outcome-framed templates and a Mausbot / BotMRR team importer.** Each template card says
   what it does, when it runs, which apps it uses and what waits for your OK. Imports land
   approval-first, paused and with no apps. *Why: it shows value before setup and gives their
   5,000-star user base a safe on-ramp to switch.*

---

## Appendix: sources

- **Site:** https://mausbot.com/ (/, /download, /pricing, /pro, /solutions, /solutions/call-center,
  /enterprise, /alternatives, /partners, /demo, /contact, /post-about-us, /privacy, /terms, /refund,
  /blog), fetched 2026-10-17.
- **Blog posts:** /blog/meet-mausbot, /blog/chat-app-not-an-ide, /blog/grok-bot-vs-openmausbot,
  /blog/open-source-ai-agent-apps-compared, /blog/what-your-bot-remembers,
  /blog/best-self-hosted-ai-agents, /blog/ai-agent-that-controls-your-computer,
  /blog/open-source-alternative-to-grok-bot, /blog/claude-code-and-codex-side-by-side.
- **Docs:** https://docs.openmausbot.com, live; content read from
  `milind-soni/OpenMausBot@351c04d:apps/docs/content/docs/`:
  - getting-started: installation, first-bot, quick-tour, configuration;
  - features: index, approvals-and-inspector, chat-and-teams, bots-and-tasks, automation,
    voice-and-memory, attachments-and-search;
  - mobile;
  - self-hosting: index, networking;
  - security: permissions-and-secrets;
  - providers: index.
- **Repo docs:** README.md, docs/cli-onboarding.md, docs/approval-levels.md, docs/phone-web-app.md,
  docs/ios-companion.md, docs/ios-privacy.md, docs/analytics.md, docs/self-hosting.md,
  src/lib/analytics.ts and its test. Screenshots: hero, approval-card, docs-onboarding,
  docs-fresh-bot, docs-engine-detection, agent-profile-desktop, triggers-v2/automations-calendar,
  triggers-v2/chat-card-after, activity-full-bubbles-ios.
- **APIs:** the GitHub REST API (repo; releases v0.1.84–v0.1.114, with the v0.1.109–v0.1.114
  notes); the npm registry (`openmausbot@0.1.114`).
- **Other:** https://botmrr.io.
- **OpenBots:** README.md, docs/guide/{chat,remote-access,routines,safety}.md, research 16c and 18,
  docs/build/PLAN.md.
