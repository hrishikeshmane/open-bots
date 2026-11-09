# 25 - Grok Bot's changelog, part 2: what fans love that we can build

*Research date: 2026-10-21. OpenBots at `build/v1` 4ff5532c (0.6.0-alpha.1); apps v2 in flight on
`feat/apps-v2`. T3 pinned at 88d104a3. Follows research 18 (the item-by-item gap as of 2026-10-16);
uses 07 (why people love it), 02 (experience) and 12 (mobile). Legend as in 07: **[C]** primary source,
**[R]** a user or reviewer, quoted verbatim, **[I]** inference. Statuses as in 18: Have / Partial /
Missing / Different / N/A. Working files (raw downloads, parsers, the full 125-row re-score, the ten
arena proposals and five verdicts): `~/opne-bots-dev/runs/dive-changelog/`.*

> **2026-11-09:** Of the top 5, voice (dictation and read aloud), Fresh start, the Primary Bot's look-ahead and Rooms with `@everyone` are in the code. "Delegation is denied today" (§5 #15) no longer holds for Claude Bots, which start helpers through the T3 guard. Research 30 (2026-11-08) is the newer gap list; see `docs/design/t3-tools-for-bots.md` §6.

## 0. Summary

- **One release since research 18:** v0.71.2 (Oct 14, "Smarter notifications and larger file
  attachments", includes 0.71.0 and 0.71.1). **102 items: 6 new, 24 improved, 72 fixed**; 6 Teams,
  1 Enterprise. Nothing has shipped since Oct 14 (RSS `lastBuildDate`). Running total: 51 releases,
  566 items. xAI is hardening, not adding: 71% fixes, the ninth release with a "Bot went silent" fix.
- **Off the changelog, Oct 16-20** (@bot's own posts and Matt Palmer's Oct 20 video): X Chat DMs and
  @bot tagging, the iPhone Action Button and Android default-assistant voice, the Library tab, draft
  edit highlighting, "3x faster", new avatar shapes. Plus two news posts: Grok Voice 3.0 powers voice
  mode (Oct 14), and a support case study, "Give Bots jobs, not tasks" (Oct 20).
- **OpenBots caught up fast.** Of research 18's 125 rows, **Have went 16 → 31 and Missing 32 → 19**.
  Research 18's plan items 1, 2, 6, 7, 8 shipped; 3, 5, 10 shipped with gaps; 4 is partial; only 9
  (a browser per Bot) hasn't started, and research 24 owns it.
- **What fans love most** (the Cursor forum's 882 `grok-bot` topics, which 07 missed; 2,236 X
  replies; Reddit via arctic-shift; 443 store reviews since Oct 12): Bots that work together (~70),
  routines (~125), voice (~50 love, ~45 asks), the Bot's own email (17.2k likes on the launch post),
  the proactive Primary Bot. The top unmet asks: per-Bot usage (we have it), editable instructions
  (we have them), and **context hygiene without trashing the Bot** (we don't).
- **The top 5 to build**, each through an arena (two proposals, one judge):
  1. **Voice** (M): dictation, read aloud and a voice per Bot, all on the device, on T3's own
     dictation controller. About 5 days, no new dependency.
  2. **Fresh start** (S-M): a context ring and a new home chat that keeps the Bot.
  3. **The Bot's own address** (M): `you+tofu@gmail.com` and mail routines on T3's webhook routines,
     fired on loopback by a read-only poller. No public ingress.
  4. **A Primary Bot that offers work** (S-M): a star plus one quiet daily look-ahead routine.
  5. **Rooms that feel like a team** (S-M): `@everyone`, 6 Bots, Reply, and a catch-up of what each
     Bot missed.
- **Separated out:** browser and computer use, forms and Secure Form, sign-in codes (research 24);
  Marketplace, templates by link, Verified (research 23).

## 1. Sources and method

- **Changelog:** `curl` with a browser User-Agent (WebFetch is 403) on `x.ai/changelog/bot` (811 KB)
  and its RSS; the HTML and RSS agree item for item. The 50 earlier releases still have research 18's
  counts. Help Center: the same 25 pages through `docs.x.ai/llms.txt`, still saying "six attachments,
  25 MB" (stale against 0.71.2). x.ai/news, the iTunes lookup and Google Play.
- **Fans:** X through `api.fxtwitter.com` (65 threads, 2,236 replies, about 35 per thread because
  pagination is broken); **forum.cursor.com**'s Discourse JSON (163 topics, 520 posts, real votes);
  Reddit through `arctic-shift.photon-reddit.com` (467 posts, 317 comments; reddit.com itself is
  still blocked); 113 App Store and 330 Play reviews since Oct 12; HN (thin); Brave search for blogs.
  Counts are keyword tags [I], for ranking only.
- **Code:** five read-only sweeps re-scored every research 18 row against 4ff5532c, with paths, and
  checked `feat/apps-v2`. Arena judges verified their key claims in the code. No builds, no app run,
  no model calls.

## 2. The changelog since Oct 11

| Version | Date | Title (xAI's) | New | Improved | Fixed | T / E |
|---|---|---|---|---|---|---|
| 0.71.2 (+0.71.0, 0.71.1) | Oct 14 | Smarter notifications and larger file attachments | 6 | 24 | 72 | 6 T, 1 E |

Every New and Improved item, scored against OpenBots today [C]:

| # | Item (0.71.2, Oct 14) | Theme | OpenBots | Note |
|---|---|---|---|---|
| N1 | Send from a tagged address (`name+shop@`); a routine on that tag runs only for its mail | email, routines | **Missing** | Top-5 #3 |
| N2 | Forms arrive with known fields filled in | chat | Partial | Question cards; no forms |
| N3 | "Your accounts are being merged" | accounts | N/A | |
| N4 | Admins can turn off Messaging between Bots (T) | multi-agent | **Partial** | Pause handoffs exists; rooms ignore it (top-5 #5) |
| N5 | Recreate, terminate, delete members' computers (E) | admin | N/A | |
| N6 | Low disk: the Bot names the biggest files, deletes only if you agree | computer | Different | It's your disk |
| I7 | Replies notify the desktop you're using instead of your phone | notifications | **Have** | Web Push skips a Bot you're viewing |
| I8 | Files up to 250 MB, videos up to 1 GB | files | Partial | Images only in, 10 × 10 MB |
| I9 | 20 attachments per message, 200 MB total | files | Partial | 10 |
| I10 | Images load while the computer sleeps | files | N/A | |
| I11 | A dropped voice call reconnects to the same conversation | voice | **Missing** | No voice at all (top-5 #1) |
| I12 | 200 plugin skills, up from 24 | apps | Different | The Skill tool is denied |
| I13-15 | Computer wake polish | computer | N/A | |
| I16 | Bulk Outlook actions | apps | Depends on Executor | |
| I17 | Checkout uses card details or photos sent in chat | payments | Different | Financial class off |
| I18 | GitHub can't see a repo: a link to grant access | apps | Partial | App-request cards, no repo card |
| I19 | X search with date and engagement filters | apps | N/A | |
| I20 | Question cards no longer repeat themselves in a message | chat | Not checked | One persona line if they do |
| I21 | Email drafts show attachments as file cards | email | Missing | |
| I22 | Account merges keep both sets of files | accounts | N/A | |
| I23-24 | Team Bot Slack setup; access-card wording (T) | Team Bots | Different | One owner |
| I25 | Image viewer captions with links | chat | Partial | No zoom or viewer |
| I26 | The name in the info pane renames inline | chat | Different | Edit Bot page |
| I27 | The rule under "Paused by your Ask first rule" is plain text | safety | Have | Rules page |
| I28 | Smoother animated avatars | chat | Have | |
| I29 | One "Connect GitHub" action instead of every tool | apps | Have | App-request card |
| I30 | A phone call wakes the computer to act after the call | voice | N/A | Your machine is on |

The 72 fixes by theme: computer sleep, wake and network recovery (17); app shell, accessibility and
the updater (21); connectors (10: two-minute call timeout, full tool parameters, Stripe, Gmail
threads, tools kept while asleep); agent email (4, including "Disable drafts" sending at once);
Team Bots (4); files (4); routines (4: a routine that needs a sign-in asks at that step; messaging
from a new time zone moves the routine zone); Stop also ends background subagents and expires their
cards (74); multi-field logins on one Secure Form (79). For us: Stop already cancels a run's open
cards; per-routine time zones are built; secret requests are now denied outright (§3).

**Off the changelog, Oct 14-20.** Sources: @bot's posts, Palmer via Tesla North (Oct 20), and x.ai/news [C].

| Date | What | OpenBots |
|---|---|---|
| Oct 14 | Grok Voice 3.0 powers voice mode; Tesla drivers use Grok Bot hands-free | Missing |
| Oct 16 | "3x faster", a new typeface and themes; Robinhood, Coinbase, Trello connectors; voice "remembers past conversations"; @bot tagging on X | Speed is the model's; apps via Executor; X is N/A |
| Oct 18 | iOS and Android 1.16.0 (bug fixes); iOS 4.91★ from 12,789 ratings | - |
| Oct 19 | iPhone Action Button starts a voice call (16.7k likes); new avatar shapes and animations | Missing (voice); Have (avatars) |
| Oct 20 | X Chat DMs; Android default assistant; the Library tab; edit highlighting in drafts | Channels: a Telegram bridge awaits D5; Library Partial; drafts Partial |
| Oct 20 | Case study: IncidentWatch checks tickets every 5 min, and IncidentSweep sends replies in approved batches (204 tickets in ~10 min) | Batch approvals Missing (§5 #8) |

## 3. The re-scored gap (research 18 §3, 125 rows)

| Status | Oct 16 (03ea10d) | Today (4ff5532c) | After apps v2 |
|---|---|---|---|
| Have | 16 | **31** | 33 |
| Partial | 33 | **37** | 35 |
| Missing | 32 | **19** | 19 |
| Different | 31 | 28 | 28 |
| N/A | 11 | 8 | 8 |
| Depends on Executor | 2 | 2 | 2 |

Rows that changed (Oct 16 → today):

| Change | Rows |
|---|---|
| Missing → Have | handoffs between Bots (each owner-tapped, with Pause handoffs); connect an app from the chat; files the Bot sends (`out/` cards with Preview and Download); install the app (PWA); rename a chat (side chats) |
| Partial → Have | approval cards (Always allow over five rule kinds, a Rules page, Allow next time); phone and OS notifications (Web Push, the reply push opt-in); no push while you view that Bot; approve from another device; bubble colour switch; bring your own app by URL |
| Different → Have | ask the Bot for a routine (it proposes, you tap); routine runs in their own chat (opt-in); timestamp on hover |
| N/A → Have | Stop also stops handed-off work |
| Missing → Partial | group chats (Rooms, 2-4 Claude Bots); reach from anywhere (Tailscale Serve, `openbots connect` over SSH, no public link); reactions (six emoji, kept in the browser, never sent to the Bot); reply quotes; message actions; the Library; clickable `out/` paths; the badge; a small template directory; `openbots update` |
| Partial → Missing | secret requests: `request_secret` is now denied (`apps/openbots/src/control/botsSettings.mjs:293-295`). That fixed research 18's "found along the way" #3, but a Bot can't ask for a secret at all |

All three of research 18's "found along the way" items are fixed. **Still Missing (19):** acknowledge
before long work; link cards; Primary Bot; View Unread; event triggers; MCP app cards (T3); sign-in
codes; a Bot's own email; a browser (T3); forms and Secure Form; shared pages; dictation, voice memos
and voice chat; pages and canvases; slide decks; Projects; secret requests; app languages.

## 4. What fans love and ask for

| Feature | Love | Asks | Strength | OpenBots today |
|---|---|---|---|---|
| Bots that work together (group chats, Chief of Staff) | ~70: "I like how the agents can communicate within the chat instead of me having to add slack" (App Store 5★, Oct 18) [R] | Brain-dead Chiefs with 5+ topics; group chats burn usage | H | Partial (Rooms) |
| Routines and always-on work | ~125: "help me track calender and bills with reminders so I don't have to set them manually" (r/GrokBot 1x5tq6r, score 41) [R] | A routine detail view with run history (forum 175321) | H | Have, mostly |
| Voice (calls, Action Button, default assistant) | ~50: "This is what Siri should have been." (x.com/SethDillon/status/2112327989077717162) [R] | ~45, the most asked area: "A different voice per bot would be so sick" (98 likes) [R] | H | **Missing** |
| Usage per Bot and cost control | conditional love | ~185, the top forum vote (forum.cursor.com/t/169926) [C] | H | Have (per-Bot usage, 48-run cap) |
| Visible, editable instructions | backlash at the removal: "I want to be able to see their soul." (x.com/zsalem2675/status/2112674332145012910) [R] | r/GrokBot 1x2f1ib (score 51) | H | Have (Edit Bot, Memory page) |
| Context reset per Bot | - | ~33: "prune/compact an agent's context without creating a new Bot" (forum.cursor.com/t/168333, 33 posts); "I can't trust an assistant with Altsheimers" (r/GrokBot 1x85kat, score 62) [R] | H | **Partial** |
| The Bot's own email | ~20: "I gave it its own email address and it does a lot for me." (x.com/aivrar/status/2110494482655297590) [R]; 17.2k likes on the launch post [C] | ~20: rename it, one per Bot | M-H | **Missing** |
| Connector breadth, Apple most of all | ~30 | ~130: "Please get an Apple connector ASAP!" (45 likes) [R] | M-H | Executor catalog; Apple needs a Mac (D2) |
| Templates and the Marketplace | ~35 | inspect prompts before install | M | research 23 |
| Proactive Primary Bot | ~25: "Thinks ahead and does/suggests things I didn't even ask" (Play 5★, Oct 13) [R] | how it relates to a Chief of Staff | M-H | **Missing** |
| X as a front door (tagging, DMs) | ~30: "the real killer feature here" [R] | bookmarks, timeline | M | N/A; a Telegram bridge (D5) is the analogue |
| Avatars, animation, polish | ~50: "its face is basically the only progress bar I check" [R] | animate custom avatars | M | Have |
| Per-Bot isolation, workspaces | - | ~35: "Two projects where all bots share the same computer is a disaster waiting to happen" (r/GrokBot 1x0yan7) [R] | M | Have, better (per-Bot folders, grants) |
| Model choice | - | ~12: "Lets us plug our own models into ffs" [R] | M | Have (Claude or Codex per Bot) |
| Approval-first sending | "none of them can post or send anything without my approval" [R] | learn from my draft edits | M | Have, CLI-enforced |
| Files, video, Library | "This was big!" (Library) [R] | video upload, sort the Library | M-L | Partial |

Five of fans' top ten asks are things OpenBots already does better: per-Bot usage, editable
instructions, per-Bot isolation, model choice, and Linux (the forum's most-liked request, 168084, is
a Linux client; OpenBots is a web app that runs on Linux). They belong in the launch copy,
not the build list.

## 5. Ranked: what to build

Love from §4. Fit: approval-first, self-hosted, one owner, T3 reuse (++ strong, + fine). Effort:
S (≤1 week), M (1-3 weeks), L (more).

| # | Item | Grok | Today | Love | Fit | Effort | Depends on |
|---|---|---|---|---|---|---|---|
| 1 | **Voice:** dictation, read aloud, a voice per Bot; later a call | 0.20-0.71.2, Voice 3.0 | Missing | H | + | M (call L) | none for M1-M2; a speech-engine dependency OK for M3 |
| 2 | **Fresh start** without losing the Bot, plus a context ring | fans | Partial | H | ++ | S-M | none |
| 3 | **The Bot's own address and mail routines** | 0.70.2, 0.71.2 N1 | Missing | M-H | + | M | Gmail through Executor |
| 4 | **Primary Bot that offers work** | 0.66 | Missing | M-H | + | S-M | the run cap |
| 5 | **Rooms as a team:** `@everyone`, 6 Bots, Reply, catch-up | docs, 0.45, N4 | Partial | H | + | S-M | none (Codex seats later) |
| 6 | Event triggers and webhook routines from the dialog (GitHub, Linear, Sentry) | 0.17-0.56 | Partial | M | + | M | polling, or ingress |
| 7 | Drafts edited in place, with edit highlighting | 0.68.x, Oct 20 | Partial | M | ++ | M | Executor draft args |
| 8 | Batch approvals: one card, a list | Oct 20 case study, I16 | Missing | M | ++ | M | none |
| 9 | A messaging front door (Telegram bridge) | Oct 16/20 X DMs | Missing | M-H | + | M | the owner's D5 |
| 10 | Any file in: 20 per message, video | I8, I9 | Partial | M | ++ | S | none |
| 11 | A Bot that knows its own budget; cost per routine | forum 169926 | Partial | H | ++ | S | none |
| 12 | Smalls: acknowledge before long work, Delete on a failed send, link to a message | 0.62, 0.70.2 | Missing | L-M | ++ | S | none |
| 13 | Library by date, with links | 0.62, Oct 20 | Partial | M | ++ | S | none |
| 14 | Pages, canvases, slide decks, shared pages | 0.68.1, 0.70.2 | Missing | L-M | + | M-L | a sandboxed HTML preview |
| 15 | Projects: a Bot hands coding to an agent in a worktree | 0.20-0.63 | Missing | L-M | + | M | delegation is denied today |
| 16 | Apple apps (Calendar, Reminders, Notes) | fans | Missing | M-H | + | M | a Mac (D2) |
| 17 | Prefilled forms; no repeated question text | N2, I20 | Partial | L | ++ | S | none |
| 18 | Link cards (PR titles through granted apps) | 0.17-0.68 | Missing | L | + | S | connectors |
| 19 | App languages | 0.21-0.68 | Missing | L | + | L | strings are inline |

**Owned by other dives:**
- Research 24: browser and computer use, watch and take control, forms and Secure Form, 1Password
  sign-in, sign-in codes.
- Research 23: the Marketplace, templates by link, the Verified badge.

**Different, and staying that way:** Team Bots and Slack apps, payments, "Disable drafts",
self-scheduling, a model reviewer instead of cards, 200 Claude skills.

## 6. Top 5: the arena

Each item got two independent proposals: A, T3-reuse-first and smallest, and B, the best experience.
A third agent compared them, checked the key claims in the code and picked. Proposals and full verdicts
are in `runs/dive-changelog/arena/`. All five verdicts merged the two, built on A.

### 6.1 Voice (merge on A; M1+M2 about 5 days)
Re-export T3's dictation controller (`@t3tools/client-runtime/voice-input`: 511 lines, never sends,
never overwrites an edited draft) from a new `packages/t3-adapter/src/voice.ts`. T3 has no web or
server voice; only its iOS app transcribes. Bind the browser's speech recognition in on-device mode as
T3's recorder and transcriber in `apps/bot-web/src/features/voice`. Port T3 mobile's
`voiceInputPresentation` into bot-kit, with `speakable.ts` (from B: code, tables and cards read as
plain words, built on `splitFenced`). Add a mic beside Send, Read aloud in the message toolbar, and a
voice row on Edit Bot. The launcher's remote header changes `microphone=()` to `microphone=(self)`
(`apps/openbots/src/static.mjs:137`): today it blocks the mic on phones.

**Approval points:**
- The owner taps the mic for every recording, and taps Send, because dictation only edits the draft.
- One tap per device allows cloud speech or a language-pack download, labelled "Sent to Google/Apple".
- Voice never answers a card. A test checks that the voice code can't import the card responders, and
  an e2e checks that a spoken "yes send it" leaves a draft card pending.

**Later:** M3 is a local Whisper and Kokoro engine on the launcher (sherpa-onnx, about 400 MB; not in
T3's lockfile, so it needs a dependency OK and a glibc spike on AL2). M4 is B's call sheet, where every
spoken turn lands in the home chat.

**Caveat:** Linux Chrome has 0-2 on-device voices, so "a voice per Bot" holds on macOS and iOS first.

### 6.2 Fresh start without losing the Bot
(merge on A; M1+M2 about 2-3 days)

A plain restart doesn't clear a Bot's context: T3 resumes the old conversation (the v0.5 handoffs
finding), so only a new chat is clean.

- **The ring.** Port T3's context-window math (`contextWindow.ts`) into t3-adapter. Sync-ui-adapt T3's
  `ContextWindowMeter.tsx` into a composer ring, "62% · 124k/200k". Its popover lists what loads each
  turn (who the Bot is, memory, the chat) and "Summarised N times" (from B).
- **Compact** sends T3's own `/compact`, a built-in maintenance turn for both Claude and Codex, through
  our existing send.
- **Start fresh.** bot-kit `planFreshStart` gives a new chat id, appends the old one to the
  `BotState.previousThreadIds` that nothing writes today, and lists the home-bound routines. A launcher
  route, `POST /v1/bots/:slug/fresh-start {expectHome, newThreadId}`, is needed because phones may not
  change `homeThreadId`. It checks the chat belongs to the Bot, pins it with T3's
  `thread.create/pin/unpin`, writes state with a revision check and re-targets `scheduledTask.threadId`.
  It is idempotent. The old chat is renamed "Before 21 Oct" and kept; persona, memory, routines and
  grants stay.
- **Guards (from A):** `/compact` is refused as a routine prompt, a proposal or handoff text.

**Approval points:** the Compact tap; the Start fresh tap plus a confirm; the owner's answer on T3's
resume card. Bots get no tool for any of these.

**Found:** T3 asks "Compact it before continuing?" when it resumes an idle Claude session of 100k+
tokens (`ClaudeAdapterV2.ts:~8322`). OpenBots shows it as a bare question card, so a home-chat routine
can wait on it. M2 gives the card proper copy.

**Later (M3):** "Save what matters to memory first", a proposed MEMORY.md edit on a normal card (from B).

### 6.3 The Bot's own address (merge on A; M1 about 4 days, M2 about 3)
Reuse T3's webhook scheduled task unchanged:
- the `webhook` schedule with an HMAC signature (`packages/contracts/src/scheduledTask.ts:86-121`);
- the loopback route `/api/hooks/<id>/<token>`, with 60 requests a minute, 20 queued and a 1 MB body;
- `webhookTemplate`'s `<webhook-data-ID>` framing, which marks mail as untrusted;
- T3's deliveries dialog, copied whole as "Mail received".

The 48-run cap already counts webhook runs (`packages/bot-kit/src/limits/index.ts:234,422`). The Bot's
address is `owner+tofu@gmail.com`. A launcher `mail/` worker polls Gmail every 2 minutes through
`executorRequest` with a read-only tool allowlist and a `deliveredto:` query. It checks the rules (the
tag, then optional from or subject contains) without a model. Only on a match does it POST the signed
mail to T3 on loopback. Unmatched mail goes to a local log with "Handle it" (from B). The Bot gets no
Gmail grant at all. There is no public ingress, and T3 Connect's relay stays off.

**Approval points:** giving, changing or removing the address; creating the routine, or accepting the
Bot's proposal card; each outbound grant; every send's draft card, with a fail-closed From lock (from
B); Raise and resume.

**Verified limit:** Executor's tool call can't pick an account, and a pin only checks that every
linked account is the pinned one (`packages/connectors-mcp/src/catalog.ts:150`). So M1 refuses when
Gmail has two linked accounts, and B's "its own inbox" waits for M3 as a separate Gmail app install.

**Unverified:** Gmail may rewrite a plus-address From. Until a real account shows otherwise, replies
go from the owner's address with Reply-To set to the tag, and the card says so.

### 6.4 A Primary Bot that offers work (merge on A; M1 about 1.5 days, M2 about 2.5)
Copy the favourite star from T3's `apps/web/src/components/chat/ModelListRow.tsx` into the roster's
row menu. It writes the `BotState.primary` that exists but is never set
(`packages/bot-kit/src/domain/botState.ts:239`, always `false` in `bots/plan.ts:517,566`). OpenBot is
starred when it's created. A scripted bubble, with zero model turns, carries an existing routine
proposal card: "Look ahead", weekdays 08:30, in the home chat, "1 run a day of your 48". It's one T3
scheduled task bound to the home chat's `threadId`. A quiet day answers `NO_REPLY` (a quiet chip, no
push). Offers come back as the existing routine, handoff and app cards. In M2 they can also come as an
`openbots-offer` card that quotes its source, which T3's `searchThreads` must find, or the card shows
"No source" and has no Take it (from B). Not now and Dismiss feed a small ledger, so offers don't repeat.

**Approval points:** Make primary; Create routine; Take it on each offer; every card it opens; every
draft or send. Unstar turns the routine off through `setEnabled`.

**Deferred:** B's zero-token "loose ends" sweep, until local logs show most look-aheads come back
quiet. A model-free lexicon is only a prefilter.

### 6.5 Rooms that feel like a team (merge; M1 about 1 day, M2 about 1.5)
In bot-kit:
- `scanMentions` resolves `@everyone`, already reserved (`packages/bot-kit/src/domain/primitives.ts:199-205`), to every member, with the lead last.
- `MAX_ROOM_BOTS` goes from 4 to 6 in `router.ts:35` and `roomSeats.mjs:24`; 6 Bots plus 2 handoffs still fit the 12-turn cap.
- The router refuses handoff blocks while handoffs are paused. Today rooms ignore that switch (`roomHost.mjs` never reads it), which is our version of 0.71.2 N4. The read fails closed.
- `roomEnvelope` gains a capped `<since>` section (from B): what the room said since this Bot's last turn, 8k characters. Today a woken Bot sees only the current exchange (`roomHost.mjs:565`).
- A footer shows the cost before you send: "Goes to all 5 · about 95k of 1M today".

In bot-web, room rows get bot-ui's `MessageToolbar` and `QuoteCard`, so Reply wakes only the quoted
Bot. T3 is reused as is: seat projects and threads, `message.dispatch`, fresh delivery, per-turn usage.

**Approval points:** the owner sends, with the cost shown first; Reply; Pause handoffs; Stop; Raise
budget; Allow once or Deny on tool cards. Bots never route by `@mention`.

**Deferred:** the lead's plan and wrap-up round; Codex seats. Codex does report tokens; the blocker is
one permission profile for every seat.

## 7. Questions for the owner

1. **Voice:** is a one-time Chrome language-pack download from Google, behind a consent tap,
   acceptable? Do you approve the local speech engine (about 400 MB) for M3, after a spike?
2. **Email:** is a plus tag on your own Gmail acceptable? Senders see your address and the mail also
   lands in your inbox. Is "replies from your address, Reply-To the tag" fine until send-as is
   verified?
3. **Primary:** weekdays or every day? Each look-ahead is a full-context turn, even on quiet days.
4. **Rooms:** should the lead answer `@everyone` last (the verdict) or first? Is one Codex process
   per seat acceptable later?
5. **Fresh start:** should a routine run answer T3's "compact before continuing?" with "Keep
   everything" by itself (the verdict says yes), so routines never stall? Is the name "Start fresh" right?
6. **D5, the Telegram bridge**, is still waiting: fans call messaging front doors "the real killer
   feature" (§5 #9).
