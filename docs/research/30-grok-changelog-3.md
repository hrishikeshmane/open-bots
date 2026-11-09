# 30 - Grok Bot's changelog, part 3: what to build next, what we reuse, what we can't do

*Research date: 2026-11-08. OpenBots 0.6.0-alpha.13 plus the uncommitted v0.7 tree. T3 is pinned
at `a9e709f` (v0.1.8-nightly.20261107.4340). Executor is pinned at 2.0.0-beta.18.*

> **2026-11-09:** Executor is pinned at 2.0.0-beta.37 (C1 done), and an app's tools can be turned off for one Bot or every Bot (C2 done). Claude Bots save routines, start helpers and show Pages through the T3 guard (B1-B3), so §0's "exactly one T3 tool" and §2's "Bots can't schedule themselves" and "per-tool toggles" gaps hold only for Codex Bots now; see `docs/build/CONNECTORS.md` and `docs/design/t3-tools-for-bots.md` §6.

*This doc follows research 18 (Oct 16) and 25 (Oct 21). Computer use is research 24 and the
Marketplace is research 23.*

*New since 25:*
- *Grok v0.75.2 to v0.78.1.*
- *The owner's v0.7 direction (`docs/build/v07-plan.md`):*
  - *Grok-like seamlessness is the bar.*
  - *Safety rules are loosened where they cost seamlessness.*
  - *OpenBots runs standalone on a Mac or on an always-on host.*
  - *Reuse T3 first.*
- *Executor runs app integrations behind the scenes.*
- *An Electron desktop app, and later a mobile app based on T3's.*

*Method:* eight read-only agents.
- Three cataloged Grok's changelog and its 28 docs.x.ai pages.
- One took inventory of OpenBots.
- One mapped T3's capabilities.
- One mapped Executor's.
- One studied whether to fork T3's mobile app.
- One read the Grok app teardown.

*Raw sources:* `/tmp/grok-changelog/changelog.txt` (103 KB, read through a real browser because
WebFetch gets a 403) and `/tmp/grok-changelog/docs/*.md`. *Agent reports:* `/tmp/grok-changelog/out/*.md`.

**Owner rule for every row below: if T3 Code or Executor already has it, use it. Build our own
only when neither does, and say why.**

## 0. The answer first

- **Grok Bot is mostly Cursor's infrastructure with xAI's brand.** Cursor's servers carry several pieces:
  - sign-in, chat storage and the app-token backend;
  - Cloud Agents and the admin dashboard;
  - the per-user cloud Linux computer (one Firecracker VM shared by all your Bots, each Bot with its
    own screen).
  
  The model is Grok, or Opus 5.5 for some steps, and users can't choose. **For OpenBots, that whole
  stack maps to: your own host, plus T3's server, plus Executor.**
- **The changelog went from 51 releases to 56** (0.75.2, 0.75.5, 0.75.8, 0.77.0, 0.78.1, Oct 22-27).
  The new themes:
  - **Commerce:** a Vault, Shop Pay, X Money, product cards, order tracking and subscription
    templates.
  - **Pages:** live reports and dashboards the Bot keeps current.
  - **Fewer, clearer approvals:** Auto-review takes a second look, trusts your own words, and lets
    the Bot propose rule changes.
  - **Connector sign-in recovery.**
  - **Shared Bots in Slack.**
- **OpenBots has already caught up on most of the core loop.** These exist in the tree:
  - Bots and templates, a Primary Bot with look-ahead, and animated avatars;
  - rooms, handoffs and side chats;
  - routines with proposals and once and time-zone schedules;
  - saved rules and permission levels;
  - Executor apps with connect-from-chat;
  - Slack DM and Telegram, a PWA with push, Tailscale remote access, and Devices;
  - dictation and read-aloud, Files, the Library and Memory;
  - ⌘K and cross-chat search;
  - the Electron app (unsigned, never launched).
- **The biggest unlock is not new code. It is switching on what T3 and Executor already ship.**
  Today Bots may call exactly one T3 tool (`t3_environment_read`). Under the v0.7 direction, several
  denied tools can be opened behind permission levels:
  - `schedule_task`;
  - `delegate_task`;
  - `html_render`;
  - `request_secret`;
  - the PR tools.
  
  Executor has three unused features:
  - scoped connections (tool on/off per app);
  - app skills;
  - a 19-beta-newer release.
- **The top 10 to build** (§3 has the full list):
  1. **Grok-style approvals:** a send you asked for in your own words goes out without a card. Cards
     use one-sentence copy with an irreversible flag. A deny stops the Bot. The Bot can propose a
     rule.
  2. **Open the T3 tools behind levels:** Bots schedule their own routines (`schedule_task`), spawn
     helpers (`delegate_task`), and build Pages (`html_render`).
  3. **Executor bump and per-tool on/off** through scoped connections. Reconnect notices go to the
     Primary Bot.
  4. **Pages-lite:** Bot-built HTML reports in the Library, rendered with T3's sandboxed
     `html_render`.
  5. **A coding hand-off** to a T3 coding thread on your host, with T3's worktree, PR and watch
     tools. This is Grok's "Cloud Agents", and it is the one place T3 is stronger than Cursor's
     offer to Grok.
  6. **The Bot's own address** (`you+bot@gmail.com`) with mail-triggered routines, through Executor.
     This is research 25's item 3; it's still unbuilt.
  7. **A browser on the Mac** for computer use. Linux has one; the Mac's is hidden today.
  8. **Desktop app shipping:** signing, notarization and auto-update, with T3 desktop's updater
     ported.
  9. **Voice turns:** push-to-talk, speak, and hear the reply. This is T3 speech-to-text plus a
     text-to-speech choice, built out of the half-built `voiceChat` prop.
  10. **Shared Bots through Slack channels:** teammates talk to one owner's Bot in Slack threads.
- **Not feasible, and why** (§4):
  - **A hosted cloud computer per user:** we don't run a cloud. Your host is the computer.
  - **Verified OAuth apps for Google, Microsoft and Slack:** an open-source client can't hold a
    secret. Google's restricted scopes need a company and a yearly security audit. Executor has no
    broker.
  - **Payments:** Stripe Link, Shop Pay and X Money are partner deals.
  - **A hosted Bot mail domain.**
  - **Grok-grade realtime voice:** CLI agents take seconds per turn and have no audio model.
  - **X-only features.**
  - **An enterprise fleet admin.**
  - **True multi-user Team Bots:** T3 auth has one owner.

## 1. What Grok shipped since research 25 (v0.75.2 to v0.78.1)

All bullets are listed in `/tmp/grok-changelog/out/teams-recent.md`. The headlines:

| Version | Date | Headline items |
|---|---|---|
| 0.75.2 | Oct 22 | Pages (Bot-kept reports and dashboards, shareable). Video creation. Redesigned cards. Approval cards with app logo and irreversible flags. Citation chips. Decimal-aligned tables. `>` quotes. Attachment reorder. Shortcuts sheet. Shop Pay. X Money. GitHub and Gmail depth. Routines read the Bot's inbox. Memory shared across your chats with a Bot. |
| 0.75.5 | Oct 23 | Vault (logins, cards, contacts) that the Bot fills but never sees. Fewer approval cards for actions you asked for. A deny stops the Bot until your next message. Sends you asked for go out after review, while routine sends stay drafts. Routine cap raised to 300 runs an hour. |
| 0.75.8 | Oct 24 | The Bot proposes Auto-review rule changes on a card. A second look before showing a card. Saving its own routines isn't risky. New connector tools without reconnecting. |
| 0.77.0 | Oct 26 | 1Password approve-per-login. Import memory from another assistant. The multi-question stepper. Vault Payments order. Address autocomplete. Reconnect notices in the Primary Bot's chat. "Suggests a pairing app". A Permissions settings page (Always ask / Allow without asking). Live-streaming dictation. A new typeface. The badge counts conversations. |
| 0.78.1 | Oct 27 | Shopping product cards, carousel and Buy now. Order and shipment tracking. Subscription templates (trial-cancel, unused subscriptions, price watch). Rich copy into Slack, Gmail and Docs. Delayed generic statuses. "Something else" on single-choice cards. IME-safe Enter. |

**Their focus Aug to Oct, in order of effort:**
1. The cloud computer's reliability.
2. Fewer and clearer approvals.
3. Connector sign-in recovery.
4. Commerce and the Vault.
5. The Bot's own email.
6. Team Bots in Slack.
7. Pages and other outputs.
8. Admin.

About 70% of all items are fixes. Grok is hardening its product, not widening it.

## 2. Where OpenBots stands (compressed)

The full inventory is `/tmp/grok-changelog/out/openbots-inventory.md`. Statuses describe what the
code does; none were checked at runtime.

| Area | OpenBots today | Grok parity |
|---|---|---|
| Bots, templates, Primary Bot, avatars | Works. 13 templates, Describe a Bot, signed share files, look-ahead offer, 12×12 animated avatars | Have. Missing: picture avatars, a public gallery |
| Chat and composer | Works. Markdown (tables, math, Mermaid), `/` menu, lightbox, local reactions, quotes, deep links, ⌘F, side chats, context ring | Mostly have. UI polish is §5 (UX thread) |
| Cards | Works. Approval dock, question stepper, saved rules, permission levels (ask, important, everything), draft editing | Have the mechanics. Missing Grok's approval *feel* (§3 A) |
| Rooms and handoffs | Works (Claude Bots, owner only) | Have |
| Routines | Works. Daily, interval and once; time zones; proposals; cap; polled GitHub, Linear and Sentry events (unverified) | Partial. Bots can't schedule themselves; no webhooks without ingress; no mail triggers |
| Apps | Works through Executor (Claude Bots only). Catalog, OAuth, keys, connect-from-chat, class grants, audit | Partial. Per-tool toggles, multiple accounts, reconnect notices, file arguments, Codex |
| Channels | Slack DM and Telegram work | Grok has Slack Team Bots; we have DM only |
| Phone | PWA, Web Push and ntfy, Tailscale Serve, QR pairing, Devices | Partial. No native app |
| Voice | Server dictation, browser read-aloud | Partial. No voice turns |
| Files | Inbox, `out/`, Library, viewers, Memory page | Have files. Missing: Pages, slide decks |
| Computer | Linux bwrap browser with Take over; hidden on Mac | Partial (Linux only) |
| Desktop | Electron shell with tray, quick ask, pop-out and deep links | Missing: signing, auto-update, Windows/Linux |
| Providers | Claude Code (full), Codex (restricted), fake | **Better than Grok:** you choose the model. T3 has 9 more drivers, Grok CLI and Cursor among them |

## 3. What to build, and what each piece reuses

Effort: **S** is a week or less, **M** is 1-3 weeks, **L** is more. Each estimate is for one
builder who knows the repo. **Reuse** names the T3 or Executor piece. "Ours" means neither has it.
Rows marked **(UX)** belong to the *Chat Motion and Sidebar Spacing* thread, not this one.

### A. Approvals that feel like Grok's (their #2 investment area)

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| A1 | **Your own words count.** At level `important`, a send, post or delete the owner asked for in plain words goes out without a card, and a routine's send stays a card. The current level matcher reads the owner's last message, so add an explicit-instruction match | 0.70.2, 0.75.5, 0.77 | T3 runtime requests. Launcher `rulesLevel.mjs` | M |
| A2 | **A deny stops the Bot.** No retry until your next message | 0.75.5 | T3 `run.interrupt` | S |
| A3 | **One-sentence approval cards.** The app's logo, an "irreversible" or "sensitive" flag, and "View the full request". An expired card leaves a chat line naming what didn't run, and offers "Allow next time" | 0.56, 0.59, 0.75.2 | Executor app icons (`executorIcons.mjs`) | S |
| A4 | **The Bot proposes a rule** ("Always let me archive newsletters") on a card you confirm | 0.75.8 | Ours (proposal block, like routine proposals) | S |
| A5 | **Connector-wide and per-tool Always allow** (a `tool` rule kind; permissions-v07 open item) | 0.67, 0.77 | Executor scoped connections | S-M |
| A6 | **"Disable drafts for this Bot".** At level `everything`, drafts send directly. Research 18 blocked this for safety; the v0.7 direction allows it | 0.64, 0.71.2 | connectors-mcp `edits.ts` | S |
| A7 | **Optional model second look** before a card (Auto-review). It spends the owner's subscription, so it's off by default and runs a small model | 0.75.8 | T3 title-generation model path (like Describe a Bot) | M |

### B. Open what T3 already gives Bots (cheapest big wins)

Status (2026-11-08): B1, B2 and B3 are built for Claude Bots behind the launcher's T3 guard
(`docs/design/t3-tools-for-bots.md` §6, FOUNDATION §11m). Each opens behind a permission level, only
while the guard is ready, and is checked with `verify:bots-offline`. Codex Bots get none of them. B4
is blocked and B5 waits on the owner.

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| B1 | **Built (guarded).** **Bots schedule their own routines** with T3's `schedule_task`. The routine still shows in Routines with pause and delete, and the 48-run cap still counts it. "Saving its own routines isn't risky" (0.75.8) | 0.51, 0.75.8 | T3 `scheduledTasks/*` | S |
| B2 | **Built (guarded).** **Helpers.** A Bot fans work out to subagents in its own project with `delegate_task`. Stop cascades to them | 0.56, 0.57 (Projects) | T3 orchestrator toolkit. T3 has no depth or fan-out cap (design `docs/design/t3-tools-for-bots.md`), so the launcher enforces one level and 3 live helpers | S-M |
| B3 | **Built (guarded).** **Pages-lite.** The Bot renders an HTML report or dashboard with `html_render`. It lands in the Library as a Page, refreshed by a routine | 0.75.2 | T3 `htmlRender/*` (bot-web already copies the display) | S-M |
| B4 | **Decided (2026-11-09): secrets live in Executor; `request_secret` stays closed.** T3 delivers every secret file into one dir shared by all Bots, so a sandbox re-allow would let one Bot read another's keys (design §1.4). API keys are entered in Connect apps and held in Executor's vault, and the Bot calls the app without seeing them. The follow-up is an "Add your own API" path in Connect apps, for services that aren't in the catalog. **Secret cards (not built).** Bots ask for an API key with `request_secret`, a one-use card whose value never reaches the model. The 1Password provider supplies references | 0.54, 0.64 | T3 `secrets/*`, `secret-provider-onepassword` | S |
| B5 | **Waits on the owner's credential decision** (design §3 B5). **A coding hand-off.** "Fix this bug in repo X" becomes a T3 coding thread on your host, with worktree, PR link and PR watch. The result comes back to the Bot's chat as a card | Cloud Agents, 0.31, 0.56, 0.77 | T3 `delegate_task` worktree isolation, `pullRequest/*`, `PullRequestWatchReactor` | M |
| B6 | **Any T3 provider as a Bot engine** (Grok CLI, Cursor, OpenCode…), each behind a readiness check. Grok can't do this | n/a | T3 `builtInDrivers.ts` (refused today by `botProviderRefusal`) | M |
| B7 | **Plan mode** for long jobs: a "plan first" card before the Bot starts | n/a | T3 `interactionMode: "plan"` | S |

### C. Apps, Executor first

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| C1 | **Bump Executor from beta.18 to beta.37** and rerun the connectors e2e. The deployment-to-version rename needs a fix | n/a | Executor | S-M |
| C2 | **Tool on/off per app**, in the app page and per Bot | 0.54 | Executor scoped connections | S-M |
| C3 | **Reconnect notices** in the Primary Bot's chat when an app signs out, at most one a day per app | 0.75.2, 0.77 | Executor `account-health` and live feed (`executorLive.mjs`) | S |
| C4 | **"Suggest a pairing app"** (Calendar after Gmail) and a connect card in the first reply that names a service | 0.75.2, 0.77 | Executor catalog | S |
| C5 | **Files into app calls**: attach a Bot-folder file to a Gmail draft, or upload it to Drive or OneDrive | 0.53, 0.75.2 | Executor tools take content. Ours: connectors-mcp reads a guarded path | M |
| C6 | **Two accounts of one app.** Executor can't choose the account per call. Use one app copy per account as a stopgap, and file it as an upstream ask | 0.48, 0.77 | Executor (upstream ask) | M |
| C7 | **Apps for Codex Bots** (CONNECTORS.md §9 Q1: a key broker or a verified deny-read) | n/a | Ours | M |
| C8 | **Guided "make your own Google sign-in key"**: a 2-minute wizard with screenshots, the callback URL pre-filled, and one key shared by every Google app. This is the honest answer to §4's OAuth limit | 0.75.2 (bring-your-own client) | Executor `/v1/oauth-clients` | S |
| C9 | **MCP Apps cards** (Figma, Notion, Canva) in chat | 0.70.2 | T3 `mcpApps/*` (Codex only; Claude needs research 18's upstream ask 11) | M + upstream |

### D. The Bot's own identity and outputs

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| D1 | **The Bot's own address**, `you+bot@gmail.com`, read and sent through Executor's Gmail. A mail routine fires on matching mail, with a zero-token precheck. Unsubscribe and bounce rules apply | 0.70.2-0.78.1 | Executor Gmail. T3 scheduled tasks. Launcher `events/` poller | M |
| D2 | **Slide decks and documents**: pptx, docx and xlsx through Claude's document skills. Research 18 blocked skills; the v0.7 direction allows them for Claude Bots | 0.68.1 | T3 skills (`ClaudeSkills.ts`) | S |
| D3 | **Import memory** from another assistant: copy a prompt, paste its answer, and the Primary Bot files it | 0.77 | Ours (Memory page) | S |
| D4 | **Install bundled skills and pictures from share files** (parsed today but dropped) | 0.30, 0.77 | T3 skills | S |
| D5 | **Image creation** only when an image app (xAI or OpenAI) is connected through Executor | 0.75.2 | Executor catalog | S |

### E. Computer use

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| E1 | **A browser on the Mac.** Linux has the bwrap browser (research 24). The Mac needs either a Seatbelt-boxed Chromium with the same proxy denylist, or T3's server browser in an incognito profile behind that proxy. Decide with a spike. T3's tabs can reach loopback, and that's still the risk | 0.20-0.78 | T3 `preview/ServerBrowser*` (option b) or ours (option a) | L |
| E2 | **Chat forms that fill the page** (sign-in, address, ZIP→city) instead of handing you the screen | 0.44, 0.64, 0.77 | Ours, on E1 | M |
| E3 | **Signed-in browsing with your own cookies**, desktop only, per site, opt-in | n/a (Grok can't) | T3 desktop `browserImport` (10 browsers) | M |
| E4 | **Computer use on the owner's Mac.** One Cua Driver service per Bot in `bounded` mode: only the apps the owner approved, a hard expiry, no coordinate input or clipboard. A fixed list can never be added (terminals, IDEs, T3, OpenBots, Executor, browsers, Finder, System Settings, Keychain, password managers). Spike first (S, about 3 days): prove a sandboxed Bot shell can't reach the service socket | 0.79.3 flags (§8) | Cua Driver (MIT), research 31 | S spike + M |

**Driver review (research 31, `docs/research/31-computer-use-drivers.md`):**
- **Cua Driver:** spike, then likely use it for E4 only, pinned to one version.
- **vercel-labs/agent-desktop:** skip for now. It has no app allowlist or policy layer, and its macOS Accessibility grant lands on whatever app launched it.
- **E1/E2:** neither tool fits, because neither confines the network (both can reach loopback, the LAN and cloud metadata). Keep the plan for a boxed Chromium behind our proxy denylist.
- **Mac apps as tools:** scripted MCP servers added through Executor come first. Cua is the fallback for apps that can't be scripted.

### F. Voice

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| F1 | **Voice turns** ("Talk with <Bot>"): hold, speak, and hear the reply. This finishes the `voiceChat` prop. Text-to-speech comes from the browser, or a cloud voice when a key is set. A Bot that's still working posts its result after you hang up | ≤0.58, 0.71.2, 0.75.2 | T3 `speech/*` (speech-to-text only). Text-to-speech is ours | M |
| F2 | **Live dictation** that writes as you speak | 0.77 | T3 voice-input partials (check), browser fallback | S |

### G. Routines and triggers

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| G1 | **Webhook routines** with a public URL. T3 already verifies HMAC and fills `{{body}}`. Ingress is the gap: offer opt-in Tailscale Funnel for `/api/hooks` only. v06 refused Funnel; revisit under v0.7 | 0.21, 0.27 | T3 webhook tasks | M |
| G2 | **Routine menu**: Test, Edit, Pause, Resume, Delete; a webhook routine's URL and key, hidden until revealed | 0.68.0, 0.75.2 | T3 scheduled tasks | S |
| G3 | **Slack triggers** (mention, reaction, phrase) once Slack channels land (H1) | docs | Launcher `channels/` | M |
| G4 | **Verify the polled GitHub, Linear and Sentry events** on real accounts, or flag them (v07 §5) | 0.17 | Executor | S |

### H. Sharing and teams (the parts that fit one owner)

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| H1 | **Shared Bots through Slack channels.** One owner's Bot answers teammates in threads, keeps a note on each person, and approvals go to the owner. The DM code already exists; channels are "later" in `docs/hld/channels.md` | 0.61-0.78 | Launcher `channels/` | M-L |
| H2 | **Share a Bot by link and a community gallery** (research 23: our own catalog, signed bundles) | 0.30, 0.41 | Ours | S-M |
| H3 | **Setup scripts per Bot** (install tools into its environment) | 0.21 (Team Setup Scripts) | T3 project setup scripts (`t3.json`) | S |

### I. Clients

| # | Build | Grok | Reuse | Effort |
|---|---|---|---|---|
| I1 | **Ship the desktop app.** Developer ID signing and notarization (needs the owner's Apple account), auto-update with channels, and a "Stop and update" when a Bot is working | 0.26, 0.65, 0.77 | T3 desktop `updates/*` (port as with the rest of `apps/desktop`) | M |
| I2 | **The mobile app.** See §6 | mobile docs | T3 `apps/mobile` (copy pieces, don't fork whole) | L |
| I3 | **Notification routing.** Use the device you're on; go to the phone after about 3 minutes only when the Bot needs you. Close a notice once it's read. The badge counts conversations | 0.65, 0.71.2, 0.77 | Ours (`notify/*` presence) | S |

### J. UX polish (handed to the UX thread)

From Grok's changelog, not yet in OpenBots:
- ⌘L "Add to chat" on a selection; `>` block quotes; a `:` emoji picker; spellcheck in the desktop
  app.
- Status phrases without the Bot's name, shown at once when specific and delayed when generic.
  "Waiting on results".
- A send progress bar only after 2 seconds; "Failed to send" with Resend and Delete.
- "Show more" applied at once.
- Table copy (Slack or Markdown), full-screen tables, scroll arrows, decimal alignment; citation
  chips.
- File cards (type, name, size); attachment reorder; numbered duplicate names.
- Rich copy that pastes well into Slack, Gmail and Docs.
- A "Something else" option on single-choice cards; Enter that is safe while an input method is
  composing; typing that doesn't answer an open card.
- Hover times on Bot messages.
- PR chips (through the GitHub app only; no third-party favicon fetches).

## 4. What we can't build, and why

| Grok feature | Why not | What we do instead |
|---|---|---|
| **A hosted cloud computer per user** (VM, sleep/wake, backups, static egress IPs, takeover from anywhere) | OpenBots doesn't run a cloud and won't charge for compute. Grok's computer is Cursor's Firecracker fleet | **Your host is the computer.** A Mac mini or an AWS box is always on; the Bot's browser runs there (E1). Later: a container or microVM on your host (research 24) |
| **One-click verified sign-in for Gmail, Outlook, Slack and GitHub** | Verified OAuth apps need a company to own the client. An open-source app can't keep a client secret. Google's restricted scopes (Gmail) need a yearly third-party security assessment. Executor has no broker; Executor Cloud might, but that sends tokens off your host | The guided bring-your-own key (C8): one Google key covers every Google app. Many apps use DCR (222 of 503 OAuth apps) or keys and connect in one tap |
| **Payments**: Stripe Link one-time cards, Shop Pay, X Money, "Buy now" | These are partner deals (issuing, merchant agreements, fraud liability). X Money is xAI's own. There's no open agent-payments rail a self-hosted app can join today | Keep the financial class off. Shopping *research* cards (product, price, store from web search) are possible later as UI, but without checkout |
| **Order and shipment tracking that works on its own** | Needs the purchase rail above, or carrier APIs per region | A Bot can read shipping emails through Gmail (D1) and report status |
| **A hosted Bot mail domain** (`mail.grokbot.com`: inbox, aliases, deliverability, bounces) | Running mail for strangers means abuse handling, IP reputation and spam liability | The Bot's address on your own mailbox, `you+bot@` (D1) |
| **Grok-grade realtime voice** (barge-in, sub-second replies, voice memos with word timing) | Claude Code and Codex are CLI agents. A turn takes seconds and neither has an audio model. Grok Voice is xAI's own speech model | Turn-based voice (F1). The Bot speaks with the browser's voice or a cloud voice when you set a key |
| **Video and image creation built in** | Not part of a Claude or Codex subscription | An optional image app through Executor (D5) |
| **Public Pages and public share links** | Self-hosted, with no public endpoint by default. A public host means we'd be the publisher | Pages are private on your host (B3). Opt-in sharing through Tailscale Funnel or T3's guest share, decided later |
| **Tag @bot on X, X search without an account, X Money** | xAI-proprietary | None. An X app through Executor if the user brings X keys |
| **The enterprise fleet**: SSO/SCIM, Group Access, Conversation Insights, data residency, inference hooks, admin API, fleet computer management, team billing | One owner per install. T3 auth is single-owner device sessions. These are a company's control plane | None for now. Two cheap pieces fit later: an action log with OpenTelemetry export, and system CA and proxy support |
| **True multi-user Team Bots** (each teammate's private chat, connectors, memory and billing inside the app) | T3 has no user accounts or roles. Adding them means patching the server, which we never do | Slack-channel shared Bots under the owner (H1) |
| **Phone as a tool** (Calendar, Contacts, Location, Alarms, Siri Shortcuts, Live Activities) | Needs a native app with OS permissions; a PWA can't | **Deferred, not impossible:** it comes with the mobile app (§6) |
| **App Store push for a self-hosted app** | APNs and FCM keys belong to whoever publishes the app, and a self-hosted launcher can't hold them | A small OpenBots push relay, or Expo push, with ntfy meanwhile. This needs a decision (§6) |

## 5. Research 18's "blocked" list, rescored under the v0.7 direction

Research 18 §4.2 blocked these for safety. The owner has since asked for Grok-style rules.

| Item (18 §4.2) | Then | Now |
|---|---|---|
| "Disable drafts" and send directly | Blocked | **Build** (A6) at level `everything`; routine sends stay drafts, as in Grok |
| Bots that schedule, rename or recreate themselves | Blocked | **Build** (B1); renames and avatar changes are S. Deletes still ask |
| Claude skills | Blocked (hooks, `allowed-tools`) | **Build** for document skills and bundled skills (D2, D4). Show a skill's hooks before install |
| A model reviewer in place of cards | Blocked | **Optional** (A7). It may *remove* cards for actions the owner asked for in their own words |
| Payments | Blocked | **Still out**, for partnership reasons now rather than safety (§4) |
| A shared browser or shared sign-ins across Bots | Blocked | Keep each Bot's browser separate. Opt-in shared sign-ins per site can come later (E3) |
| Streaming text, MCP Apps for Claude, schedule kinds | T3 upstream asks | `once` schedules are in the new pin. Claude text streaming is still missing (no `text_delta` in the pin; research 21). MCP Apps for Claude is still an upstream ask |

## 6. Desktop and mobile clients

**Desktop:**
- `apps/desktop` already ports T3's Electron shell by hand (`SYNC.md`): pairing, the tray, quick
  ask, pop-out and deep links.
- What's missing: signing and notarization, `electron-updater`, and Windows and Linux builds. Port T3
  desktop's `updates/*` the same way (I1).

**Mobile:** the owner's idea is to fork T3's app. The study (`/tmp/grok-changelog/out/mobile-fork.md`)
says to **copy from it rather than fork the whole thing**.

What T3 mobile is:
- Expo 58 and React Native 0.88, React Navigation, uniwind, Effect atoms;
- about 1,043 files and 149k lines, 652 of which import `@t3tools/*`;
- its pairing (QR plus `#token=`) is what bot-web already uses.

The **Clerk** worry is answered: Clerk is optional, only for T3 Connect, and with no key the app
runs without accounts.

A literal fork costs three things:
- It breaks the "only t3-adapter imports `@t3tools`" rule in 652 files.
- It can't sit at `apps/mobile` (T3's path).
- It can't be kept in sync at that size.

Half of it is coding UI anyway (git, diffs, terminal, PRs, review).

The recommendation is a new `apps/bot-mobile` Expo shell at T3's exact versions:
- data comes through `t3-adapter` with a React Native host;
- logic comes from bot-kit;
- the composer, voice module, markdown feed, cards, attachments, QR pairing and notification taps
  are copied in and tracked in a `SYNC.md`.

Two launcher changes:
- a "native client" device kind, because device tokens are tied to a web Origin today;
- `/v1/presence` must accept native clients.

**Decide push first.** Options: an OpenBots-run relay, Expo push, or launcher-held keys for people
who build the app themselves. Effort is **L**.

## 7. Suggested order

1. **Wave A (switch-ons, about 2 weeks with 3 builders):**
   - Approvals: A1, A2, A3, A4, A6.
   - T3 tools: B1, B4, B7.
   - Executor: C1, C3, C4, C8.
   - Routines: G2, G4.
   - Notifications: I3.
   - From §8: auto-pause idle routines, Usage Review, and the Bot changing safe app settings.
   
   These reuse T3 and Executor almost entirely.
2. **Wave B (new surfaces):** Pages-lite (B3), helpers (B2), the coding hand-off (B5), the Bot's
   address (D1), document skills (D2), per-tool toggles (C2), and files into apps (C5).
3. **Wave C (bigger bets):** the Mac browser (E1, after a spike), voice turns (F1), Slack channels
   (H1), desktop shipping (I1), and more providers (B6). Also the Mac host's own strengths from §8:
   text your Bot over iMessage, and Mac apps as tools (Messages, Mail, Notes, Reminders, Calendar).
   Grok is building these next, and a Mac host can do them natively.
4. **Wave D:** the mobile app (I2, after the push decision), webhooks with ingress (G1), MCP Apps
   (C9), and Codex apps (C7).

## 8. The Grok app teardown

The installed app is **0.79.3** (built Nov 6; the changelog stops at 0.78.1). It has update tracks:
Stable, Nightly and Dogfood. Of its 983 flags, about half are Cursor IDE flags. The full report,
with the Settings tree and the ⌘/ shortcut sheet, is `/tmp/grok-changelog/out/teardown.md`. We
read it as data only and take ideas, never code or assets.

**What's coming in Grok (flags off and not in the changelog), and our take:**

| Coming in Grok | Our take | Reuse | Effort |
|---|---|---|---|
| **Text your Bot** at its own number over iMessage or RCS. A "Texting" settings section | **A natural fit for a Mac host.** An always-on Mac's Messages app can be the Bot's channel, like Telegram today. It needs a spare Apple ID | Launcher `channels/` (ours) | M |
| **Messages on your Mac as a tool**: read texts, send as you, allowed recipients, Send Without Asking | Feasible on a Mac host. Gate it with permission levels | Ours (MCP over the Messages DB and AppleScript) | M |
| **Mac apps as tools** ("On this Mac": Mail drafts, Notes, Reminders, Calendar, Contacts, location, Obsidian) | Feasible, and a strength of a Mac host. Prefer an existing MCP server added through Executor's "add from URL", or a local one | Executor (MCP import) or ours | M |
| **Computer use on your own Mac** ("Desktop goals") | Claude and Codex both have computer-use tools. Opt-in, with Screen Recording and Accessibility prompts | Provider-native tools; T3 shows them | M-L |
| **Meeting bot** that joins, transcribes and takes notes | Needs a meeting-joining service (Recall.ai-style) or a desktop audio capture. Not now | 3P | L |
| **Outbound phone calls** with transfer to you | Telephony plus realtime voice. **Not feasible** (§4 voice) | n/a | n/a |
| **Chrome cookie import** so the Bot is already signed in | Same as E3 | T3 desktop `browserImport` | M |
| **Tasks page**: task threads beside the main chat, "# need you" | Our side chats plus helpers (B2) | T3 threads, `delegate_task` | S-M |
| **The Bot changes app settings** (theme or accent are safe; Auto-review or updates count as consequential) | Cheap and Grok-like: "turn on dark mode" just works | Ours (settings actions behind levels) | S |
| **Auto-pause idle routines** ("kept running without anyone reading the results") | Cheap. It saves the owner's subscription | Ours (`limits/*`) | S |
| **Usage Review** ("What's using the most, and how could my Bots and routines use less?") | Cheap. A Primary Bot prompt over T3 usage | T3 `usage/*` | S |
| **Mount on Desktop, menu bar tray with ⌘⇧1-9, Pop Out Chat** | We already have the tray, quick ask and pop-out | `apps/desktop` | Have |
| **Page comments, design mode, routine and connector buttons on Pages** | After Pages-lite (B3) | T3 `htmlRender` | M |
| **Team learnings review queue, per-Bot analytics, service accounts, custom connectors** | Teams scope (§4). Custom connectors we already have through Executor's MCP import | Executor | Have / out |
| **Shopping cart, virtual try-on, Yelp bookings, card scanning, purchase passkeys** | Commerce (§4) | n/a | Out |
| **Referral program** ("Gift Grok Bot", a free usage reset) | Not our model | n/a | Out |

**Settings worth copying:**
- General › Threads: "Open Threads Beside the Main Chat".
- Notification sound.
- Update Track (T3 desktop has channels).
- A Network Debugger.
- Import Memory sits under General › Bot.

**Shortcuts we lack:**
- ⌘L: add the selection to chat.
- ⌘⇧W: Skills.
- ⌘⇧M: Connect apps.
- ⌘⇧N: new group chat.
- ⌘⇧,: Bot settings.
- ⌘⇧V: paste without formatting.
