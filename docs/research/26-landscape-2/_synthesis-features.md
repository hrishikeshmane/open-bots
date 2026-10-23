# Landscape 2 synthesis: the ranked strong-features list (for research 26 §3)

*2026-10-22. Inputs: all 14 dossiers in this folder (their steal/skip tables and §6 love sections),
research 25 §4–5, research 11 §11, and `docs/build/PLAN.md` through 0.6.0-alpha.6. "Today" claims were
checked by grep in `apps/` and `packages/` (no builds, no runs). Dossier names are given without `.md`.*

**Excluded on purpose.** The four features the owner dropped (a Bot's own email address, a Telegram bridge,
big-video upload, a local speech engine), plus their relatives (phone numbers, WhatsApp/iMessage bridges,
calls the agent places). Also excluded is everything already shipped with no real gap, checked in code:

- batch approvals; side chats and many chats per Bot; Fresh start and Tidy up;
- the routine calendar (`apps/bot-web/src/features/details/RoutineWeek.tsx`);
- question cards, i.e. Lindy's "Quick questions" (`packages/bot-kit/src/chat/questions.ts`);
- Rooms without connectors, i.e. Lindy's tools scoped by surface (`apps/openbots/src/control/roomHost.mjs:284`, `connectors: "none"`);
- the five roster states with needs-you first (`packages/bot-kit/src/roster/status.ts:35`); the decision dock; no push while you view a Bot;
- per-Bot usage, routine costs and plan reset times (`apps/bot-web/src/features/account/format.ts:34`);
- read-only persona files; credentials that never enter the agent; the per-Bot Chromium with site rules and Take over;
- a voice per Bot; Describe a Bot; an update that keeps the previous version (`apps/openbots/src/update.mjs:191`).

## 1. Candidate pool

Each candidate is either something at least two products have, or something fans single out with cited love.
Each line gives the products, then the best quote with its cite (copied from the dossiers).

- **F1 Plan-aware pacing.** Background work sleeps near the 5-hour or weekly window. Chat keeps a reserve. Every pause shows its exact reset time. Routines get active hours and a cadence floor. *Who:* Spool, Conch and Hermes limit chips, OpenMausBot reschedule-at-reset, Codync "rest", the per-app weekly cap in Sign in with ChatGPT, Autopilot work hours, GenTeam active hours, Duet "every few hours". *Love:* "This is a terrible trait for an always-on agent. How am I supposed to rely on it if I do not know when it will go on a break?" (openai/codex#51540; openai-dots §7)
- **F2 Watch routines and standing orders.** A cheap read-only check runs on a schedule, and the model runs only when something changed. Also "watch → if → act → notify", ending when done, and "flag if X hasn't happened by Y". *Who:* Rakazo #1462, OpenMausBot event automations, Comma loops, Cue, Perplexity Automations, Gemini event conditions, Autopilot conditions, Conch check-ins. *Love:* "Without any cron jobs… it proactively pushes relevant updates… notifies me whenever bands announce shows nearby." (r/museagent 1xaza24, 87↑). Also "find cheap servers and computer parts on ebay… send me everything he decided is a good deal" (Rakazo testimonial, oss-b §6)
- **F3 Memory history and Undo.** Every memory write becomes a version you can restore. *Who:* Lindy Brain, OpenClaw Skill Workshop 2.0, nanobot GitStore and `/dream-log`, Perplexity Brain on Git, Rakazo #1316, Conch. *Love:* "you own your own memory files. It's seemless to switch from an OpenClaw with Sol to a Hermes with Opus." (HN 50196222). *The fear behind it:* "MEMORY.md and the whole memory/ daily-notes folder disappeared… The assistant forgot who it was." (r/openclaw 1x4vky8)
- **F4 Pages that stay up to date.** Reports, memos and dashboards the Bot builds and keeps current. *Who:* Grok Pages (8.5k likes, 1.67M views, Oct 21), Lindy Live pages, Duet Make tab, Muse Spaces, Sauna Apps. *Love:* "The Pages feature is killer. Client reports, daily briefs, one-off docs" (x.com/jangro/status/2113259697214222381). Also "the keep it up to date part is what i want most" (x.com/luca_iaconelli/status/2112998019649896589)
- **F5 Memory hygiene.** Rewrites arrive as proposals. Routines, rooms and handoffs may only append. Facts carry staleness and provenance, conflicts get flagged, and a size meter shows the Bot's memory share. *Who:* ClaudioBot, Codync v2.21, 5dive "may be outdated", Talorys supersession, Autopilot provenance, the OpenMausBot gauge, Grok's truncation bug. *Love (pain):* "Old notes contradict newer ones, and I've caught it acting on preferences I changed weeks ago." (r/museagent 1x9m3qy). Also "fails to follow tightened and verified standing rules" (forum.cursor.com/t/175615)
- **F6 Source chips on answers.** A tappable link to the memory file, email or message an answer came from. *Who:* Duet, Siri AI, Gemini Daily Brief. *Love:* Each answer "is generally equipped with a link to the email, note, message, or other source." (Pogue, 125 tests). Also "It allows you to see where it got the context from, which is great" (HN 49701162)
- **F7 Human-check handoff.** A push says "Bot X needs you on example.com" for a login, 2FA code or CAPTCHA, and the owner can clear a Bot's browser data. *Who:* Hermes Bot Screen, BrowserOS neo "Ask for human help", Browserbase `pauseWhen`, Google "Delete remote browser data", GenTeam "Forget all logins". *Love:* "When there's a captcha, AI notifies me to solve it, I do, it continues." (HN 50142452)
- **F8 Morning brief, then quiet.** Each item gets thumbs up/down feedback that goes into memory, a source, and "what to hear about". *Who:* Duet, Gemini Daily Brief, OpenMausBot Chief of Staff brief, Lindy brief card, Grok Primary, Conch's morning note. *Love:* "It is really useful, especially the morning check-in." (HN 50186333). Also "if it pings me ten times a day I'll mute it in a week" (botsinproduction review)
- **F9 Routine run history and recovery.** Each run shows what triggered it. A failed run gets "Diagnose" in a side chat. A run retries only if it hadn't acted yet. A failure streak alerts once. The next run reads a last-run note. *Who:* Perplexity Automations, Claw "Last Run Failed", Codync, OpenMausBot #3052, Hermes self-healing cron, Talorys. *Ask:* a routine detail view with run history (forum.cursor.com/t/175321; grok-bot §7)
- **F10 Taint-after-read.** Once a run has read a web page, an email or a connector result, outbound steps ask again even when a saved rule exists. *Who:* Conch Auto mode, Apple's dynamic risk re-evaluation (WWDC26 347), Autopilot "external = data, not instructions". *Love (incident):* "Claude Code just accepted and signed a contract for me. Without asking" (HN 49798257)
- **F11 Bring your memory.** A prompt to paste into ChatGPT or Claude, whose reply becomes a USER.md diff for review. Also import from OpenClaw/Hermes files. *Who:* Gemini memory import, the Muse WhatsApp beta, Conch "Come home", OpenMausBot imports. *Love (lock-in):* "A lot of the value is in the agent memory and there's no easy way to export that" (HN 50108163)
- **F12 Backup and safe migrations.** `backup`/`restore` for the whole install, and a snapshot before anything migrates a Bot folder. *Who:* OtoDock 1.8.0, OpenClaw 10.6, Hermes rollback-by-consent, Leka74/OpenBot drain-and-switch. *Pain:* "IT WAS A DISASTER… no migration path from 7.3 to 10.5… I decided to download Hermes and Migrate" (r/openclaw 1xa91i3)
- **F13 Phone deep links and Shortcuts.** Manifest shortcuts per Bot, `?dictate=1`, and an iOS Shortcut recipe for the Action Button. *Who:* the Dots "Open your dot" Shortcut (Messaging / Dictation / Call), Grok Action Button, the Apple Shortcuts→HTTPS path. *Love:* the Action Button post (17.3k likes, @bot 2112252507762368684). Also "10 minutes on the morning dog walk talking through my plans for the day" (metedata)
- **F14 Headful, human-paced browsing plus per-site notes.** *Who:* Instinct `browser_guidance`, Muse users' home-IP tunnels, Cloudflare's behaviour-based classing. *Love:* "the dots/muse/etc browsers all are seemingly getting blocked so federating it out would seem to solve that problem too" (HN 50188184)
- **F15 Receipts and replay.** A verbatim record of every outbound action, browser session replay, and a log of refused actions. *Who:* BrowserOS neo replay, Muse call transcripts, Sauna "Everything it sends, you can read", cc-agent refused-action reports, Claude `safety_event`. *Love:* "I can read exactly what was said on my behalf." (r/museagent 1xbaowh)
- **F16 Secure sign-in card or vault fill.** *Who:* ChatGPT Work/dots, Hermes, 1Password for Agents (Grok, Muse, Duet). *Love (mixed):* the 1Password post got 4.2k likes, against "What a great idea to give your bot ALL of your passwords" (x.com/sirstripy/status/2113341487547359705)
- **F17 Live status and a subagent strip with Stop.** *Who:* Hermes, OpenClaw panels, Muse status log, littleguys. *Pain:* "I cannot reliably tell whether my Dot agent is working and, if it is, what it's working on" (metedata)
- **F18 Park the gated step and finish the rest.** *Who:* Duet, Botloft Questions box, Rakazo #1567, Autopilot heartbeat. *Love:* "The Cancel button is the product… anything that leaves the company… is gated." (botsinproduction)
- **F19 Rooms polish.** A needs-you badge, a reply mode (mention / all), a "Sent automatically: why?" footer, and plans marked proposal vs accepted. *Who:* Hermes, GenTeam 1.6.4, Sauna. *Love:* "The aha moment came when watching multiple agents work together on one task." (r/genspark_ai 1x1yx3i)
- **F20 Self-paced next wake.** "Check again in 45 min" becomes a capped one-time routine. *Who:* Spool, heartbeat, Claude Code `/loop`, Dots.
- **F21 Cross-Bot Unread / Needs attention lists.** *Who:* Gemini side panel, Pizza Bot, Duet Tasks tab. *Love:* "an asynchronous inbox/task system is a necessity" (HN 49719663)
- **F22 API-credit lane for routines.** For Max owners, using the monthly Console credits. *Who:* the policy dossier (sanctioned "in third-party harnesses"), Conch and tybo API keys. *Love:* "PSA: Anthropic's October 7 update is actually good news… PLUS you now get API credits" (r/ClaudeAI 1x0j9g9)
- **F23 Provider fallback at limit (Claude ↔ Codex).** *Who:* Codync, cc-connect #2041, tybo, Conch.
- **F24 Health panel ("Fixed on its own", one-tap fixes).** *Who:* Conch, OtoDock checks.
- **F25 "What's new" after update, a claim-status table, an agent-readable install.md.** *Who:* OtoDock, gawkbot #1257, Type.com, Xiryn/life/Torii.
- **F26 Voice preview ("Play sample").** *Ask:* x.com/realAlexBeard/status/2113253517158969580, which staff answered with "I'll look into this".
- **F27 End-of-turn checks / verified completion.** *Who:* OtoDock 1.7.0, Dudes, cc-agent wrap-up.
- **F28 "Make this a routine" in the composer.** *Who:* Gemini's Chat | Task toggle, Dots self-scheduling.
- **F29 The Bot proposes a skill from repeated work (gated).** *Who:* Gemini drafted skills, Lindy Watch and Learn, OpenClaw Workshop, Rakazo. *Love:* "the more you use it, the more useful it is" (HN 50177141)

## 2. Scored table, ranked

**Columns.**
- **Love:** H, M or L. "pain" means the love is the inverse of a cited complaint.
- **Fit:** against approval-first, self-hosted, one owner, unmodified upstream and calm UI; scored ++, +, 0 or −.
- **Effort:** S is up to about a week, M is 1–3 weeks, L is more.

| # | Feature | Products / evidence | Love | Fit | Effort (what we reuse) | Dependency | OpenBots today |
|---|---|---|---|---|---|---|---|
| 1 | F1 Plan-aware pacing | 9 products; loudest complaint in Dots, Grok, Muse, Lindy and the policy risk #1 | **H**: limits and burn top every complaint list (codex#51540, r/GrokBot 1xact0a) | ++ | **S–M**: `limits/service.mjs` pause path, plan telemetry already shown in `account/format.ts`, routine settings | Official limit signals only (no token reads) | **Partial**: 48-run/day plus weighted caps pause routines (`limits/service.mjs:10`); resets shown; no window-aware sleep, chat reserve or active hours |
| 2 | F2 Watch routines and standing orders | 8 products | **H**: Muse 87↑, Rakazo eBay watcher | ++ (read-only; saves runs) | **M**: generalise the wave-4 `events/` worker (cursor, dedupe, read-only allowlist, signed POST into the server's webhook routine) to a fingerprint over a file, command or read tool | Read-tool names on a real connected account (open in PLAN) | **Partial**: polling triggers for GitHub/Linear/Sentry only (PLAN wave 4) |
| 3 | F3 Memory history and Undo | 6 products | **M–H**: ownership love; memory loss is the top trust killer | ++ | **S–M**: launcher-side snapshots in control state (a `.git` in the folder is refused, `codexBotsConfig.mjs:128`); diff and restore on the Memory page | none | **Missing**: only the editor's merge Undo (`MemoryPage.tsx:156`) |
| 4 | F4 Pages that stay up to date | 5 products; Grok's biggest new signal | **H**: "killer" (jangro), 8.5k likes | + (own folder; sharing stays a card) | **M**: `out/pages/*`, bot-ui `HtmlRenderDocument` in a sandboxed Library viewer, a refresh routine | CSP/sandbox for HTML | **Partial**: `out/` cards with Preview, Library by day (PLAN wave 3); no living page |
| 5 | F5 Memory hygiene | 7 products | **M–H** (pain): Muse drift, Grok truncation | ++ | **M**: write rules in `botsSettings.mjs` (routine, room and handoff runs append only; a rewrite is an edit card); a "Proposed" lane and size meter on the Memory page | none | **Partial**: Bots write MEMORY.md/USER.md directly (`botsSettings.mjs:411`); "learned today" markers and @import neutralize exist |
| 6 | F6 Source chips | 3 products | **M–H**: the most-praised Siri detail | ++ | **S–M**: a persona-template instruction plus a link chip in bot-kit `replyBlocks` (clickable `out/` paths exist) | none | **Missing** |
| 7 | F7 Human-check handoff push, Clear browser data | 5 products | **M–H**: HN 50142452, 49841420 | ++ (never solve CAPTCHAs) | **S**: a `needs_human` result from `computer/gates.mjs` into a notify pipeline push reason; Take over exists; one button on ComputerPage | Computer phase 2 (shipped) | **Partial**: password and OTP fields hand off to Take over; no push reason or captcha detection; no clear-data button |
| 8 | F8 Morning brief, then quiet | 6 products | **H**: "killer feature" (HN 50186333) | + | **S–M**: `bot-kit/src/bots/primary.ts` Look ahead, NO_REPLY, per-item thumbs written to memory, sources (F6) | F6 for sources | **Partial**: one scripted weekday 08:30 Look ahead offer, quiet when nothing (PLAN wave 1) |
| 9 | F9 Routine run history and recovery | 6 products | **M**: fan ask (forum 175321) | ++ | **S–M**: the server's scheduled-task run records, `RoutineDialog.tsx`, a side chat for Diagnose | none | **Partial**: last run status and error (`RoutineDialog.tsx:447`), runs in their own chat, calendar; no trigger line, Diagnose or retry rule |
| 10 | F10 Taint-after-read | 3 products | **M**: incident-driven (HN 49798257) | ++ | **M**: the launcher's saved-rules answerer suspends outbound and destination rules for the rest of a run that read untrusted input | Saved rules (shipped) | **Missing** |
| 11 | F11 Bring your memory | 4 products | **M**: lock-in fear in the Dots, Muse and Duet threads | ++ | **S**: the Describe a Bot one-turn draft plus the import preview diff into USER.md | none | **Partial**: Describe a Bot and BotSpec import/export exist; no memory-import prompt |
| 12 | F12 Backup and safe migrations | 4 products | **M** (pain): OpenClaw upgrade wipes | ++ | **S**: an `openbots backup/restore` CLI over Bot folders and control state (refuses a newer backup); snapshot in `update.mjs` before migrations | none | **Partial**: an update keeps the previous version (`update.mjs:191`); no data backup |
| 13 | F13 Phone deep links and Shortcuts | 3 products | **M–H**: Action Button 17.3k likes | + | **S**: manifest `shortcuts`, `?dictate=1` into the shipped Dictate; a send-only token scope later (M) | A send-only scope needs an exposure review | **Missing**: `manifest.webmanifest` has no shortcuts |
| 14 | F14 Headful, human-paced browsing plus site notes | 3 products, Cloudflare data | **M**: HN 50188184 | ++ | **M**: Xvfb headful in `computer/box.mjs`; `memory/sites/<host>.md` | Measure block rates first | **Missing**: headless only (`computer/provider.mjs:38`) |
| 15 | F15 Receipts and replay | 5 products | **M**: 1xbaowh | ++ | **M**: `computer/audit.mjs`, throttled frames, draft hashes, the proxy's deny log | Computer phase 2 | **Partial**: computer audit and draft hash audit; no owner-facing log |
| 16 | F19 Rooms polish | 3 products | **M**: group love (Genspark, Grok) | + | **S**: `roomHost.mjs` reply mode, footer, proposal state | none | **Partial**: Rooms with @everyone, Reply and budget (PLAN v0.5/wave 1) |
| 17 | F17 Live status and subagent strip | 4 products | **M** (pain): metedata | + | **S**: the server's work-log rendering in the thread | none | **Partial**: roster status line (`roster/status.ts`); subagents not surfaced |
| 18 | F21 Cross-Bot Unread / Needs-you lists | 3 products | **M**: HN 49719663 | + | **S**: roster states plus the dock | none | **Partial**: per-Bot triage order, no cross-Bot list |
| 19 | F22 API-credit lane | Policy, 2 wrappers | **M**: r/ClaudeAI 72 points | + | **M**: a separate API-key instance on the server, routine opt-in | Owner decision; Max only | **Missing** |
| 20 | F18 Park and continue | 4 products | **M** | + | **M–L**: a pending request blocks the run; only batch cards ease it | Upstream behaviour | **Partial**: batch cards, dock |
| 21 | F16 Secure sign-in / vault fill | 3 products plus 1Password | **M** (mixed) | + (new trust surface) | **M–L**: CDP field fill from a device form | 1Password is partner-gated | **Partial**: Take over |
| 22 | F24 Health panel | 2 | L–M | + | S: `statusBlockers.mjs`, Home readiness | none | Partial |
| 23 | F25 What's new, claim table, install.md | 4 | L | + | S: copy, `docs/guide/install.md` | npm launch | Partial |
| 24 | F20 Self-paced next wake | 4 | L | + | S: one-time reminders plus routine proposals | Pacing (F1) | Partial |
| 25 | F26 Voice sample | 1 plus a fan ask | L | + | XS: the voice feature | none | Missing |
| 26 | F29 Skill proposals | 4 | M | + if gated | L: the Skill tool is denied in Bot sessions (PLAN F2 follow-ups) | Plugin-only route | Missing |
| 27 | F23 Provider fallback | 4 | L | 0 (grants per lane; Codex lacks rooms and apps) | M: `movedBotModel` | Pacing (F1) | Partial: one-click move (`BotForm.tsx`) |
| 28 | F27 End-of-turn checks | 3 | L | + | M | none | Missing |
| 29 | F28 Composer routine toggle | 2 | L | + | S: routine proposals | none | Partial |

## 3. Proposed top 12 to build

1. **Plan-aware pacing (S–M).** It has the highest love and the best fit, and it answers both the loudest complaint about every rival and the policy dossier's top risk (headless metering at 1.5–3×). It reuses the pause path that already exists.
2. **Watch routines and standing orders (M).** Eight products converged on it, it has two cited love quotes, it stays read-only, and it saves runs against the cap. It is the wave-4 polling worker, generalised.
3. **Memory history and Undo (S–M).** Plain-file memory is our moat. A version you can restore turns "the assistant forgot who it was" from a fear into one tap.
4. **Pages that stay up to date (M).** It is the strongest new love signal of the month. It reuses `out/`, the Library and bot-ui's HTML renderer, and it stays private by default.
5. **Memory hygiene (M).** Making unattended runs append-only and turning rewrites into cards is approval-first applied to memory. It fixes the drift and truncation pain that Muse and Grok users report.
6. **Source chips (S–M).** It is cheap, calm and trust-building, Siri's reviewers praise it most, and it feeds the morning brief.
7. **Human-check handoff push plus Clear browser data (S).** Users love exactly this loop. It reuses Take over and the phone loop and keeps us policy-safe: we never solve CAPTCHAs.
8. **Morning brief, then quiet (S–M).** Fans call it "the killer feature". We already have the Look ahead offer, so this adds feedback, sources and restraint.
9. **Routine run history and recovery (S–M).** It is small, closes a known fan ask, and makes failures legible without adding noise.
10. **Taint-after-read (M).** Approval quality is now the differentiator (wrappers §11). This rule hardens saved rules exactly where injected content strikes.
11. **Bring your memory (S).** It is the cheapest answer to lock-in fear in every cloud product's thread, and an on-ramp for switchers.
12. **Backup and safe migrations (S).** One owner with plain files makes this trivial, and memory loss on update is the top reason people leave OpenClaw.

**Honourable mentions:**
- **F13 phone deep links:** high love, but iOS PWAs get no manifest shortcuts, and the Siri path needs a send-only token that must go through an exposure review.
- **F14 headful browsing plus site notes:** measure block rates first.
- **F15 receipts and replay:** pairs well with F10.
- **F19 Rooms polish:** small, but Rooms are already good.
- **F22 API-credit lane:** a strategic hedge that needs the owner's call.

## 4. Cheap hardening (build queue, not the top 12)

1. **Pin `permissions.defaultMode`. Already done:** `botsSettings.mjs:994` sets `default`, `disableBypassPermissionsMode` and `disableAutoMode`. Keep a regression test against the upstream auto-mode default (Claude 2.1.284).
2. **Turn the Codex daemon off. Already done:** `daemon_auto_start` is in `CODEX_FEATURES_OFF` (`codexBotsConfig.mjs:114`) and `check_for_update_on_startup` is false (`:342`). Still to do: verify the pinned Codex doesn't keep the first session's `HTTPS_PROXY` (openai/codex#48195) and doesn't copy packages into the dedicated home.
3. **Stop pushes to revoked devices. Already done:** revoking a device removes its subscriptions (`control/server.mjs:394`). Add the e2e Grok lacks: a revoked device gets zero pushes (forum 175171).
4. **Per-destination fetch gate in the Rakazo style (#1694, #1089).** Claude WebFetch is free only for exact search-result URLs or approved hosts. Check that grants never derive "read" from a tool's name (Rakazo's verb-keyed bug).
5. **Lessons from Perplexity's "Escaping SPACE".** The proxy already resolves DNS itself and connects to the checked address (`computer/proxy.mjs:3-4`). Add: the CONNECT host must equal the TLS SNI, UDP and raw IPs are refused, and shared-CDN fronting is written up as a known gap.
6. **Approvals bound to the shown payload (Talorys #27).** Drafts are already applied exactly once with both hashes audited (PLAN wave 4). Extend this to the saved-rules answerer and batch cards: refuse if the target changed between the card and Allow.
7. **No "Always allow" for delete, destructive or sign.** And "nothing typed in chat approves" (Conch, ClaudioBot). Add a test that no rule kind can cover these.
8. **Stricter-only floors (Apple).** Imports, grants and rules may tighten a side-effect class and never loosen it below the floor (financial = never). Make it a test.
9. **Credential hygiene in CI (policy §10.3).** Assert that OpenBots only checks for the existence of `auth.json` and `.credentials.json` (`codexBotsConfig.mjs:687`), that Bot tools can't read config dirs, and that subscription instances have no base-URL variables. Also refuse to start on loose 0700/0600 modes (the GenTeam daemon does this).
10. **Wrap polled event bodies as untrusted** (Duet's `<routine-fire-payload>`, Apple's spotlighting) in event-routine prompts.
11. **Idempotent retries and deliveries.** A retried run or push never re-posts (Type.com; nanobot outbox; Codync).
12. **A hard-Stop e2e.** Stop kills the turn and its queued tool calls. Google's Stop re-plans instead of stopping.
13. **Card copy and timeouts.** "No answer is treated as no" on expiring cards (GenTeam). Never set `sandbox.allowNestedUserNamespaces`. Any future hook ships with `onFailure: "block"`.
14. **Before going public:** phone re-auth with a passkey before Approve on high-risk cards (Apple's lock-screen rule), and decide on the Leka74/"OpenBot" name collision before the npm name (D3).

## 5. What moved against research 25 §5

- **Pages (25 #14) went up to #4.** Slide decks and shared or public pages went down to skip. Muse's GhostShares exposed 6,800 links, OpenClaw's world-readable links can't be recalled, and a self-hosted install can't publish anyway.
- **Projects (25 #15, hand coding to an agent in a worktree) went down, out of the list.** There is no new love. Dots is "worse in every way" at coding, Jules has stalled, Codex Cloud delegation leaves the sandbox, and we already sit on a coding server.
- **Apple apps (25 #16) went down.** They still need a Mac (D2), and Apple's 2026-10-02 Full Disk Access tightening targets exactly the `chat.db`-style agent bridges.
- **Prefilled forms (25 #17) are now dropped as Have.** Question cards cover Lindy-style "Quick questions".
- **Link cards (25 #18) went down.** No dossier shows love for them. Source chips (F6) are the better form of the idea.
- **Voice "later a call" (25 #1) went down to skip.** A call needs cloud speech-to-speech, the local engine was dropped, and Grok's call users complain it "drops out every few minutes".
- **App languages (25 #19) stay low.** Hermes and Talorys added languages, but the effort is still L.
