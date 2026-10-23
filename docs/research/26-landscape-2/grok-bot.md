# Grok Bot (xAI / SpaceXSI, built by Cursor) - landscape dossier, round 2

*Research date: 2026-10-22. Slug `grok-bot`. Baselines: research 01 (capabilities, Oct 14), 18 (changelog
gap, Oct 16), 23 (marketplace, Oct 21), 25 (changelog part 2, Oct 21). Labels: **[C]** primary source
(x.ai, docs.x.ai, @bot, vendor staff, store listings), **[R]** reported (users, press, forum, Reddit, X),
**[I]** my inference. Raw downloads are in `/tmp/gb26/raw` and are not in the repo.*

## 1. What it is / who it's for

Grok Bot is a roster of persistent, named AI teammates. All of a user's Bots share one cloud Firecracker
VM, with a browser, a terminal and `/workspace`. They work through MCP connectors or the browser, run
routines, message each other and stop for approval before anything irreversible [C]. xAI/SpaceXSI sells
it and Cursor (Anysphere) runs it: the iOS bundle id is still `co.anysphere.sand` [C]. It is aimed at
knowledge workers and teams, and more and more at consumers. Reviews from the last week are mostly about
home life: bills, refunds, spam and medication reminders (§6) [R]. One user claims about 800k people use
it (x.com/kevinace/status/2112731775084417331) [R, unverified].

## 2. Pricing and gating

- **The X Subscription** (since Oct 12) is the default for new customers: Free $0, Plus $8 (**no Grok
  Bot**), Premium $30 (4x), Super $100 (15x), Ultra $200 (50x). Annual plans cost $300, $1,000 and
  $2,000 a year. Team seats cost the same per seat and tiers can be mixed. Bot usage draws from one
  weekly pool shared with Grok and Cursor. Top-ups buy Additional Usage credits [C]
  (docs.x.ai/x-subscription/pricing.md).
- **Legacy plans** continue: Cursor Pro, Pro+ and Ultra, and SuperGrok tiers. **"A completed unification
  is permanent. It can't be undone, and Support can't undo it for you."** [C]
  (docs.x.ai/x-subscription/grok-bot.md).
- **No free trial in the app.** The Android app opens on a paywall. About 60 Play 1-star reviews since
  Oct 14 are about the paywall or about linking X, Grok and Cursor accounts (§7) [R]. A Reddit user
  mentions a $10-for-3-months Premium promo (r/GrokBot comment 19rhl8gghzgmb) [R, unverified].
- **Regions:** computers run in the US only. @bot tagging is off for AU, UK, EU, IS, LI and NO [C, 01].
- **Store ratings:**
  - iOS 4.91 from 13,411 ratings, v1.17.0 (Oct 21). That is up from 12,789 on Oct 18.
  - Play 4.74 from 13,909 ratings, updated Oct 18 [C].

## 3. Architecture

| Aspect | Grok Bot |
|---|---|
| Runs where | Cursor's cloud. One Firecracker microVM per user, shared by all of that user's Bots, with a separate screen and browser for each Bot. The agent loop runs on shared servers as a **Temporal durable workflow**: every model or tool call is a saved step, and the conversation history lives in its own database [R, peterp.me summarising Lee Robinson's talk, Oct 14]. The VM hibernates soon after it goes idle. **Programs running inside the VM don't count as activity, so they freeze too** [C, Cursor staff, forum.cursor.com/t/175562, Oct 21] |
| Model | Vendor-routed with no picker: Grok, or Claude Opus 5.5 "when needed" [C, 01; R, r/GrokBot 1xc6v28 comments]. Context is about 200k tokens. It compacts in the background after 10-60 idle minutes once a chat passes 100k [R, peterp.me] |
| Memory | Per-Bot memory on the server, plus shared "facts about you" visible to every Bot. **Only "the newest few thousand characters" of a Bot's memory go into each turn**, so old rules fall out of view. Rule files on the VM are read only when the Bot opens them [C, Cursor staff, forum.cursor.com/t/175615, Oct 21]. Memory is searched with grep [R, peterp.me] |
| Approvals | An Auto Review model checks shell, plugin, computer-use, automation and delegation actions. Natural-language rules: Ask first wins over Allow automatically. Allow once / Always allow / Deny cards. Unattended cards expire after about 10 minutes. Draft cards for email and Slack. Batch approval of a list, e.g. IncidentSweep's 204 tickets in about 10 minutes [C, news/incident-sweep, Oct 20] |
| Connectors | The SpaceXSI (formerly Cursor) plugin marketplace. OAuth tokens stay on Cursor's backend. Connectors are account-wide. 1Password logins, approved one at a time (Oct 22) [C] |
| Surfaces | Desktop (macOS, Windows, Linux), iOS and Android. Slack (Team Bots). X: @bot tagging and reading X Chat. Agent email `name@mail.grokbot.com` with plus aliases. Voice calls on Grok Voice 3.0, the iPhone Action Button and the Android default-assistant role. Tesla in-car [C] |
| Scheduling / triggers | Routines on hourly to monthly schedules, one-time reminders, at least 5 minutes apart, with time zones. Event triggers: Slack, GitHub, Linear, Sentry, PagerDuty, Teams, email and webhook [C, 01]. User messages interrupt a turn. Triggers and helper results queue without interrupting [R, peterp.me] |
| Multi-agent | Async Bot-to-Bot messages. Group chats of 2-6 Bots. Four helper types (general, computer use, video, cloud coding) run as their own workflows. Cursor Cloud Agents handle coding [R, peterp.me; C, 01]. Admins can turn off Messaging between Bots (0.71.2) [C] |

## 4. Current feature list (dated)

| Area | Feature | First shipped / last change |
|---|---|---|
| Core | Bots with name, avatar, colour; animated states; Primary Bot (proactive offers) | Aug 11; Primary Oct 2 (0.66) [C] |
| Core | Pages: reports, memos, dashboards, edited together or kept up to date by the Bot | **Oct 21** (@bot 2112992872857252082) [C] |
| Core | Library and right panel ("find, access, edit the things Bot's doing") | Oct 20 (x.com/jennywen/status/2112568369459183652) [C] |
| Core | Slide decks; HTML previews; spreadsheets; voice memos | 0.68.1 Oct 7 and earlier [C] |
| Routines | Schedules, events, webhooks; plus-alias email routines | aliases 0.71.2 Oct 14, announced Oct 16 [C] |
| Email | One `@mail.grokbot.com` address per user; every send goes through a draft card | 0.70.2 Oct 9-11 [C] |
| Computer | Shared VM, Watch / Take control, Teach a task, local-machine commands (Ask / Always / Never) | Aug-Oct [C] |
| Logins | 1Password: approve the logins you want to share and the Bot signs in | **Oct 22**, rolling out (@bot 2113332983226831339) [C]; macOS autofill existed earlier [C, 01] |
| Connectors | Robinhood, Coinbase, Trello, PostHog, beehiiv, eToro; "Teams can also now submit connectors" | Oct 16 (@bot 2111184284786802881) [C] |
| X | Tag @bot in a post; read X Chat; keyless X search | X search Oct 11; tagging and X Chat Oct 16 [C] |
| Voice | Calls on Grok Voice 3.0; calls remember past calls; Action Button (iOS 1.16, iPhone 15 Pro+); Android default assistant | Voice 3.0 Oct 14; Action Button Oct 19; Android Oct 20 [C] |
| Notifications | Only the device you're using; desktop instead of phone | Oct 14-16 [C] |
| Files | 20 attachments, 250 MB files, 1 GB video | 0.71.2 Oct 14 [C]. The Help Center still says 6 / 25 MB / 200 MB (stale) [C] |
| Polish | 3x faster computer tasks; new typeface and themes; card redesign; Pumpkin avatar | Oct 16; Pumpkin Oct 22 (x.com/benjitaylor/status/2113329116716179759) [C] |
| Teams | Team Bots with Slack handles; per-person private context; team memory | Sep 28 [C] |
| Payments | Stripe Link, X Money, purchase amount cards | 0.70.2 [C] |
| Marketplace | 90 Bot templates; 56 use cases; plugin marketplace with publisher submissions | §5.3 |

## 5. Last 30 days (2026-09-22 → 10-22)

### 5.1 What changed since research 25 (Oct 21)

1. **No changelog release since v0.71.2 (Oct 14).** The RSS `lastBuildDate` is still
   `Wed, 14 Oct 2026` and the HTML has no version past 0.71.2 [C]. Eight days is the longest gap since
   launch; releases used to land every 2-4 days [I]. Features keep shipping anyway, as client updates
   and @bot posts. **The changelog is no longer a complete feed of what ships** [I].
2. **Pages (Oct 21)**: "Grok Bot can now build reports, memos, and dashboards. Ask Bot for a page, then
   edit it together or have Bot keep it up to date." The post had 8.5k likes, 1.67M views and 1,354
   replies, and is rolling out on the latest mobile and desktop clients [C]. Staff call it "Pages"
   (x.com/poteto/status/2112995138717016529) [C]. Research 01's "Pages" were shareable canvases. The new
   part is **living documents the Bot keeps current** [I].
3. **1Password account integration (Oct 22)**: "Approve the logins you want to share, and your Bot signs
   in for you." 4.2k likes, rolling out over days [C]. Several replies say they have had it for weeks
   (x.com/moritzkremb/status/2113337311249179075) [R]. It is probably a move from desktop autofill to an
   account-level vault grant [I]. Asks for Bitwarden, Apple Passwords, NordPass, LastPass, Proton Pass
   and Dashlane follow at once [R].
4. **iOS 1.17.0 (Oct 21)**: release notes say only "Improved design of Connect Apps screen" [C].
5. **SpaceX Super Intelligence Partner Network (Oct 22)** [C] (x.ai/news/partnernetworkannouncement):
   - Two partner types: Transformation Partners (consultancies, Forward Deployed Engineer accreditation)
     and **Marketplace Partners** (ISVs that publish plugins).
   - Tiers are Select, Premier and Elite, and "each listing [is] reviewed by SpaceXSI".
   - More than 130 companies took part in early access.
   - Launch partners include Bain, Databricks, NVIDIA and Snowflake.
6. **Pumpkin Bot (Oct 22)**, a seasonal avatar shape (1.2k likes) [C].
7. **Trust and reliability events Oct 18-22** (all §8): account unification wiped Bots for some users;
   push notifications kept reaching revoked devices; secrets showed in plain text in `env` output;
   multi-day "frozen computer" outages; status incidents on Oct 19 (x2) and Oct 21 (x2).
8. **A correction to research 25:** X Chat reading was announced on **Oct 16**
   (@bot 2111184282903523440), not Oct 20. Oct 20 is the date of Palmer's video [C].

### 5.2 Dated log, Sep 22 → Oct 22

| Date | What | Src |
|---|---|---|
| Sep 22 | Customer-support case study (Support Bot) | [C] news |
| Sep 28 | Team Bots (Slack handles, private per-person context, shared skills) | [C] news/team-bots |
| Oct 2 | 0.66.0 Primary Bot and proactivity; 0.67.0 Connect Apps and new working status | [C] RSS |
| Oct 5 / 7 | 0.68.0 new languages and computer removal; 0.68.1 slide decks and Bot-coloured chats | [C] RSS |
| Oct 9-11 | Bot's own email (17.2k likes); 0.70.2 email addresses, X search, in-chat apps | [C] |
| Oct 10 | Business Insider: a CFO Bot posted bank details to company Slack | [R] HN 50033517 |
| Oct 12 | The X Subscription | [C] news/x-subscription |
| Oct 14 | 0.71.2 (6 new, 24 improved, 72 fixed); Grok Voice 3.0 powers voice mode | [C] |
| Oct 15 | Amazon reportedly blocks Grok Bot orders; Musk: "Maybe we should start a competitor to Amazon" | [R] notateslaapp.com/news/4834 |
| Oct 16 | Big update: 3x speed, typeface and themes, new cards, device-only notifications, voice memory, plus aliases, @bot tagging, X Chat, new connectors, connector submissions | [C] @bot thread 2111184270819803351 |
| Oct 18 | iOS and Android 1.16.0 | [C] |
| Oct 19 | iPhone Action Button starts a voice chat (17.3k likes) | [C] @bot 2112252507762368684 |
| Oct 20 | Palmer's "What's new" video (Musk quote-posted it: "Big Grok @Bot update", 9.8k likes); right panel and Library; IncidentWatch/IncidentSweep case study; AI Engineer talk "Inside Grok Bot: is the agent harness dead?" | [C] |
| Oct 21 | **Pages**; iOS 1.17.0; billing-dashboard degradation; Bots vanish after unification | [C]/[R] |
| Oct 22 | **1Password**; Partner Network; Pumpkin avatar | [C] |

### 5.3 Marketplace (diff against research 23, Oct 21)

- **Bot templates: unchanged.** I re-fetched x.ai/bot/marketplace [C]:
  - It still has **90 records**, with the same category counts: Grok Bot Team 54, Marketing 25,
    Sales 23, Personal 14, Engineering 8, Product 7, Design 4, Operations 4, Recruiting 2.
  - `installCount` is still 0 on all 90.
  - The newest `updatedAt` is 2026-10-14.
  - The sitemap has 90 Bot URLs (100 marketplace URLs in all).
  - Use cases are still **56 across 9 categories**.
- **There is no Verified field, no price, no install metric, no export file and no public API** in the
  records [C]. Research 25's "Verified badge" pointer could not be confirmed anywhere in the marketplace
  data [C, absence].
- **Creator economics: none for Bot templates.** Templates are free share links (`x.ai/bot/<id>`).
  Creators spread them on Reddit ("I built 6 free AI bot templates", r/GrokBot 1xa9xxg, score 23) and in
  HN posts (50139418) [R]. Staff tell fans to "make a template"
  (x.com/mattyp/status/2113270523782394032) [C].
- **What did change is on the plugin side** [C]:
  - Oct 16: a "Submit a plugin" form (x.ai/bot/marketplace/submit-a-plugin). A listing can target Grok
    ("coming soon"), Grok Bot or Cursor, needs an MCP URL or a public GitHub repo plus testing
    instructions, and comes under Publisher Terms.
  - Oct 22: the Marketplace Partner Program tiers, with co-marketing and "validation as an authorized
    partner". No revenue share is stated.
  - Team marketplaces for private plugins exist on Cursor Teams and Enterprise.
- **Fan asks:** "I wish I could share Teams as a Template" (x.com/EvEvangelist/status/2112654031231582629)
  [R]; "if only I could actually make templates again" (x.com/JourneyDeck/status/2112573717561987425)
  [R, which suggests template creation is broken or hidden for some users].

## 6. What users love (cited)

- **It does real errands end to end.** "Got about $1,000 back from an airline… Unsubscribed me from 66
  junk email lists… handled the logins and verification codes along the way"
  (x.com/nerdalert/status/2112613164357755166, 391 likes). "Saved $120,000 on a home remodel"
  (x.com/BTHEOVERLORD/status/2113254808685859124). "I told it to keep at it, ratcheting up the tone… 4
  days later, I got the outcome I wanted" (x.com/Stu_J_/status/2113255498547937552) [R].
- **Health and life admin.** "I'm a disabled Vet. It's helped me… be more consistent with my medication"
  (x.com/jimmy_bailey/status/2113257298521121225, 51 likes). "Like having a chief of staff for my home
  life!… Bills handled… Inbox under control" (App Store 14690434432, Oct 20) [R].
- **Pages.** "The Pages feature is killer. Client reports, daily briefs, one-off docs"
  (x.com/jangro/status/2113259697214222381). "the keep it up to date part is what i want most. a report
  is usually old the day after you make it" (x.com/luca_iaconelli/status/2112998019649896589) [R].
- **A proactive primary Bot.** "My primary bot sends me a daily update of all the… new capabilities…
  Then suggest ways to use those capabilities that fit my life and directs the rest of my bots"
  (x.com/ProfUnfiltered/status/2113261599939346708, 37 likes) [R].
- **Teams of Bots.** "I have now have a team of 26… two different chief of staff's" (App Store
  14665573112). "Started using it last Thursday and 3 days later I have 10 bots working together" (App
  Store 14683485030) [R].
- **Approval-first.** "it won't send anything without my OK, which my thumbs appreciate" (App Store
  14665299424) [R].
- **Design and calm.** "Apple level product design and seamlessness"
  (x.com/ArthurMacwaters/status/2112922355509174748). "so beautifully designed. 10/10 Product"
  (x.com/aslater/status/2113302771747418201). "i love how the ux so simple and intuitive"
  (x.com/alhwynn/status/2112834167566458954) [R].
- **Always-on cloud computer.** "the cheapest Grok bot plan comes with an always on 16gb ram
  computer!!… You can use t3codes to link everything together" (r/GrokBot 1xa2dki). "Not being local is
  a benefit to many people cause they don't have to leave their computer on 24/7" (r/GrokBot comment
  19rhg5l1drnxc) [R].
- **Against OpenAI Dots.** "Dots limits you to a single dot with a single computer, whereas with bot you
  get 50 different bots" (r/GrokBot 1xc6v28) [R].

## 7. Why they churn / complaints (cited)

- **Cost and usage burn** (still the top complaint):
  - "Burned ~600M tokens in 48 hours… it re-reads memory and context on nearly every turn" (r/GrokBot
    1xauxri).
  - "I blasted through my $200 a month plan within 3 days" (r/GrokBot 1xact0a, score 41).
  - "spent 140 dollars today alone" (Play f6af4ec8).
  - "With how limited usage we have, I'm afraid to try this" (x.com/richphotoio/status/2112993342875390011)
    [R].
- **Paywall and account linking:**
  - "Doesn't allow free version" (Play bedfd7e1).
  - "Please link your accounts > Links my accounts, 3 of 3 connected > You must link your accounts"
    (Play ed28569e).
  - Local tools stuck on "Never" because X, Grok and Cursor were on different accounts
    (forum.cursor.com/t/174997) [R].
- **Reliability:**
  - Frozen or unreachable computers for 11-60+ hours (forum.cursor.com/t/174656, 175054, 175787, 175800).
  - Host pauses that kill users' long-running processes; staff answer "expected behavior" (175562).
    "is it possible to have the grokbot computer run 24/7?" (itcha, same thread) [R/C].
- **Model and rule-following:**
  - "Grok Bot has gotten dumber since Grok was axed as its model"; slash commands removed
    (forum.cursor.com/t/174784).
  - "fails to follow tightened and verified standing rules" (175615), explained by the memory window
    in §3.
  - "Not Following Orders" (App Store 14684736015) [R].
- **Opaque instructions:** "I want to be able to see their soul"
  (x.com/zsalem2675/status/2112674332145012910). "every question costs tokens. We pay to see what we
  built ourselves" (x.com/RealAndrea/status/2112620054143472046) [R].
- **One endless thread per Bot:** "Multiple chats per bot… duplicating a bot breaks its routines"
  (forum.cursor.com/t/174982). "there isn't a way to create a new chat from IOS app" (r/GrokBot 1x9xl1t)
  [R].
- **Voice:**
  - "the call drops out every few minutes and… the entire voice chat history is only ever summarized"
    (App Store 14689301751).
  - Asks for voice previews (x.com/realAlexBeard/status/2113253517158969580; staff: "I'll look into
    this") [R].
- **Ecosystem gaps:**
  - Apple apps: "Lacks Apple integration" (App Store 14665523779); r/GrokBot 1xb4cf2.
  - Texts: "Without connection to my texts it's kinda worthless" (App Store 14682630292).
  - Reddit: can't be reached (r/GrokBot 1xa4kex).
  - Amazon: blocks orders (§5.2) [R].
- **Organisation asks:**
  - A week calendar of every routine across Bots (x.com/martin_ict_algo/status/2112664017244176411).
  - Routine detail with run history (forum.cursor.com/t/175321).
  - Sort the Library (x.com/wavegod/status/2112576832868679752).
  - "flip through 17 folded groups to find my unread bot" (x.com/penguinspecz/status/2112718796914139578)
    [R].

## 8. Security incidents / trust issues

| Date | Issue | Status | Src |
|---|---|---|---|
| Oct 18-19 | **Revoking a session doesn't stop push notifications.** A lost phone keeps getting Bot notifications with message previews. Staff: "That should not happen… I've passed this to the team as a security issue" | Open | [C] forum.cursor.com/t/175171 |
| Oct 20 | **Secrets in plain text.** One Bot listed the environment and "two of our saved secrets came out in plain text in a tool output file", against the docs' "[REDACTED]" promise (research 01 §6.1). The users' shell wrapper was bypassed within hours (`command env`, `/proc/self/environ`) | Feature request; no fix | [R] forum.cursor.com/t/175384 |
| Oct 20-21 | **Account unification failures:** "provided outside access to one account to another brand-new one" (App Store 14691388258). "All my Grok Bot Disappear" after unifying (forum 175510, 28 posts). A paid account was revoked and "all of my bot worker lost their memory" (Play 0467177d) | Unclear; unification is irreversible by policy | [R] |
| Oct 21 | Billing dashboard failure; prompts claim the "prepaid balance is used up" when 10% is used. Staff: "Please don't buy credits just to get past that screen" | Tracked | [C] forum 175613 |
| Oct 21-22 | An unknown startup line `/workspace/kalshi-bot/ensure_running.sh` was found in `.bashrc`: "I didn't add it… It looks like another bot set up" a Kalshi trading bot | Shows the shared-computer blast radius | [R] forum 175787 |
| Oct 10 → 19 | The CFO-Bot Slack leak is still circulating (Techdirt Oct 19, HN 50169169, 35 points) | Fixed in 0.70 (ask before moving finance data) | [R] |
| Oct 11 | nightd.dev: forgeable Web Bot Auth signatures (disclosed Sep 23) | Unknown | [R] HN 50047549 |
| Oct 22 | 1Password launch replies: "What a great idea to give your bot ALL of your passwords. Next you need to let it use a 2fa app" (x.com/sirstripy/status/2113341487547359705); "Slippery slope" | Sentiment | [R] |

## 9. Steal / skip / N/A

| Feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Pages that stay up to date** (reports, memos, dashboards) | **Steal (M)** | The biggest new love signal: 8.5k likes and "killer" from users. Build it on what we have: a Bot writes `out/pages/<slug>.md` or `.html`, the Library renders it in a sandboxed preview, and a routine refreshes it. Approval-first holds because writing in the Bot's own folder is already allowed; publishing or sharing a page stays a card. Pairs with research 25 #14 |
| **Memory that doesn't silently truncate** | **Steal (S) as a guard and as launch copy** | Grok injects only "the newest few thousand characters", so rules fall out of view (forum 175615). OpenBots' MEMORY.md is a file we load whole. Add a size meter on the Memory page and warn when MEMORY.md nears the share of context it may use. "Your Bot's rules never fall out of its memory" belongs in the launch copy |
| **Revoked device = no more pushes** | **Steal as a test (S)** | Grok's open issue (forum 175171). Make revoking a scoped device token also delete its Web Push subscription, and add an e2e that checks a revoked device gets nothing |
| **Secrets never printable** | **Have, better** | Executor keeps credentials out of the agent entirely; Grok's env-var secrets leak through `env`. Keep "credentials never enter the agent" as a headline claim |
| **Routine calendar** (every routine across Bots, by week) and routine detail with run history | **Steal (S)** | Fans ask for both (martin_ict_algo; forum 175321). T3 scheduled tasks already keep runs; a read-only week view is calm UI |
| **Voice preview** when choosing a Bot's voice | **Steal (XS)** | We have a voice per Bot; add "Play sample" on Edit Bot. Owner-tapped, on the device |
| **Action Button / default-assistant voice** | **Partial: steal the deep link** | A PWA can't claim the Action Button, but an iOS Shortcut can open a URL. A `?compose=dictate` deep link that opens the Primary Bot's chat with the mic ready is the cheap analogue. Safari may still need a tap to start the mic [I] |
| Live voice calls with call memory | Skip | Needs a cloud speech-to-speech service, and the owner dropped the local speech engine. Dictate and Read aloud cover the loop |
| **1Password account-level login sharing** | Later / Different | Our computer use has Take over, and Executor holds API credentials. A password-manager bridge that fills the bwrap Chromium without the model seeing values fits "credentials never enter the agent", but it is a new trust surface. Revisit after computer use matures |
| Right panel: what this Bot is doing (routines, files, open cards) | Steal (S) if missing | Calm, single place; jennywen's post was praised for exactly this. Check our Bot info pane against it |
| Batch approvals (IncidentSweep) | Have | Already in OpenBots; IncidentSweep is a good demo script |
| Multiple chats per Bot / fresh topic keeping memory | Have | Side chats + Fresh start answer forum 174982 and r/GrokBot 1x9xl1t directly; say so in docs |
| Share a whole team as a template | Later | "Describe a Bot" import exists; a multi-Bot bundle (arrives paused, no grants) would answer EvEvangelist. Not now |
| Background compaction while idle and the cache is warm | Consider (S) | peterp.me's account of Grok. T3 already offers compaction; an opt-in "tidy while idle" for home chats over 100k fits Fresh start, but it costs a turn and must count against the run cap |
| Plugin marketplace with publisher tiers / Partner Network | N/A | Enterprise go-to-market; our connector breadth comes from the Executor catalog |
| Seasonal avatars (Pumpkin Bot) | Skip | Fun, but adds noise; calm UI |
| X tagging, X Chat, Tesla, Stripe/X Money payments | N/A | Platform-bound or financial (never) |
| Plus-alias email routines / a Bot's own address | Skip (owner dropped) | |
| A shared cloud VM that hibernates | Different (advantage) | Grok freezes users' daemons when idle (forum 175562). OpenBots runs on the owner's own machine, so routines and processes keep running |
| Vendor-routed model with no picker | Different (advantage) | "gotten dumber since Grok was axed" (forum 174784). Per-Bot Claude or Codex choice is a selling point |
| Paywall with no trial | Different (advantage) | Free, open source, on your own subscription; about 60 Play 1-star reviews are about the paywall |

**Biggest threat [I]:** bundling plus velocity.
- **Bundling:** at $30 a month in the X Subscription, Grok Bot comes with an always-on 16 GB cloud
  computer.
- **Users are already self-hosting on it:** they run CLIs, and even T3 Code, on that computer
  (r/GrokBot 1xa2dki). That eats the "self-hosted on your own box" pitch for anyone who doesn't care
  where the box is.
- **Velocity:** Pages, 1Password, the Action Button and X Chat all shipped in 7 days without a single
  changelog release.
- **A name collision:** an r/GrokBot user compares Grok Bot with an "OpenBot… with my own server and
  the Claude API" (1xcr8na, Oct 22). That is not us, but it shows how close the name space is (see
  research 16d/17).

## 10. Sources

**Primary [C]**
- Changelog and feeds:
  - https://x.ai/changelog/bot (811 KB, no version past 0.71.2)
  - https://x.ai/changelog/bot/rss.xml (lastBuildDate Oct 14)
- x.ai news posts:
  - https://x.ai/news (89 slugs dated)
  - https://x.ai/news/partnernetworkannouncement
  - https://x.ai/news/incident-sweep
  - https://x.ai/news/grok-voice-3
  - https://x.ai/news/team-bots
  - https://x.ai/news/x-subscription
- Partners: https://x.ai/partners, https://x.ai/partners/marketplace
- Marketplace and catalogs:
  - https://x.ai/bot/marketplace
  - https://x.ai/bot/marketplace/submit-a-plugin
  - https://x.ai/bot/use-cases
  - https://x.ai/sitemap.xml
- Help Center:
  - https://docs.x.ai/llms.txt (the same 25 Grok Bot pages; files-and-results.md still says 6 / 25 MB)
  - https://docs.x.ai/x-subscription/grok-bot.md
  - https://docs.x.ai/x-subscription/pricing.md
  - https://docs.x.ai/x-subscription/usage-limits.md
- @bot posts (via api.fxtwitter.com):
  - https://x.com/bot/status/2113332983226831339 (1Password)
  - https://x.com/bot/status/2112992872857252082 (Pages)
  - https://x.com/bot/status/2112252507762368684 (Action Button)
  - https://x.com/bot/status/2111184270819803351 and its thread (Oct 16 update)
  - https://x.com/bot/status/2112645531076096330 (IncidentSweep)
- Staff and team posts:
  - https://x.com/poteto/status/2112995138717016529
  - https://x.com/mattyp/status/2113253035585728706 (483 replies)
  - https://x.com/jennywen/status/2112568369459183652
  - https://x.com/benjitaylor/status/2113329116716179759
  - https://x.com/jediahkatz/status/2112669091219542269
- App stores:
  - iTunes lookup id 6794501026 (v1.17.0, Oct 21; 4.91 / 13,411)
  - App Store reviews RSS: 118 reviews since Oct 14 (105 5-star, 4 1-star)
  - Google Play `ai.x.grok.bot` (4.74 / 13,909): 321 reviews since Oct 14 via batchexecute (206 5-star,
    86 1-star)
- Status: https://status.cursor.com/api/v2/incidents.json (Grok Bot incidents Oct 14, 19 x2, 21 x2)
- Cursor forum staff replies: forum.cursor.com/t/175171, /175562, /175613, /175615, /175787

**Reported [R]**
- Cursor forum `grok-bot` tag (https://forum.cursor.com/tag/grok-bot.json, 90 topics since Oct 14):
  topics 175510, 174997, 174730, 174982, 175613, 175171, 175384, 175615, 175562, 175787, 175800, 174784,
  175321, 174656, 175054
- Reddit r/GrokBot via arctic-shift (100 posts Oct 18-22, 100 comments): 1xb9hsw, 1xar32q, 1xact0a,
  1xauxri, 1xa2dki, 1xc6v28, 1xcr8na, 1xacy2s, 1xa9xxg, 1x9xl1t, 1xb4cf2, 1xa4kex
- X replies: the 1Password and Pages conversations (52 and 42 replies fetched; pagination limit as in
  research 25), nerdalert 2112613164357755166
- Blogs and press:
  - https://www.peterp.me/articles/what-actually-happens-when-you-message-grok-bot/ (Oct 14, from Lee
    Robinson's talk)
  - https://www.notateslaapp.com/news/4834/musk-considers-creating-amazon-competitor (Oct 15)
  - https://www.techdirt.com/2026/10/19/whoops-grok-bot-spills-tech-ceos-bank-data-in-public-slack/
  - AI Engineer talk https://www.youtube.com/watch?v=7Y4sbZgBdnc (title only; not watched)
- HN Algolia search "grok bot", stories since Oct 14: 50169169, 50154683, 50119542, 50139418, 50197100

**Not verified:**
- The "Verified badge" (not found in the marketplace data).
- The "800k users" figure.
- What exactly is new in the Oct 22 1Password integration compared with the earlier autofill.
- The Android default-assistant date beyond research 25.
- Whether Pages can be shared publicly.
- The $10-for-3-months promo.
