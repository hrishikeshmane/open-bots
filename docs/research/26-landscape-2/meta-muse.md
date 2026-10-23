# Meta Muse — landscape-2 dossier

*Researched 2026-10-22. Baseline: [09-meta-muse.md](../09-meta-muse.md) (2026-10-14). Covers the whole
product as of today, with emphasis on 2026-09-22 → 2026-10-22.*

Tags: **[C]** primary (Meta pages, Help Center, App Store listing, Meta earnings call, Meta/partner
official posts), **[R]** reported (press, HN, Reddit r/museagent via arctic-shift, X), **[I]** inferred.

---

## 1. What it is / who it's for

- **[C]** Muse is Meta Superintelligence Labs' consumer personal AI agent. It launched 2026-09-08 and is codenamed "Hatch". Each user gets one named, avatar-fronted agent that lives on a per-user cloud Linux VM ("Muse Secure VM") with a full browser that both the user and the agent can drive.
- **[C]** It is aimed at mainstream non-technical people. Wang: "Muse is built for moms" (quoted by TIME, 2026-10-22). Shopping, personal productivity and creativity are the top three use cases (CFO Susan Li, Q3 call, 2026-10-21).
- **[R]** The user base skews older: Apptopia puts 46% of US users at 46+ (TIME, 2026-10-22).
- **[C]** As of 2026-10-21, Meta calls Muse "the centerpiece of our vision" and says it has "clear product market fit" (Zuckerberg, Q3 call).

## 2. Pricing and gating

| Item | Detail | Tag |
|---|---|---|
| Free | Weekly usage limit; runs **Muse Spark** (1.3) | [C] Help Center; Q3 call |
| Power | **$20/mo, 500M Muse tokens/week**; gets **Muse Wonder** | [C] Help Center 1021145227643680; Q3 call |
| Maximum | **$100/mo, 3B Muse tokens/week**; Muse Wonder | [C] Help Center |
| Web vs App Store | Power is **$16/mo** when bought directly at muse.ai versus $20 through Apple. This probably explains research 09's "$80/month" mystery: it was likely a web/IAP or top-up mix **[I]** | [R] r/museagent 1x9gmut, 1x8fpry (2026-10-17/18) |
| Token top-ups | App v12.0 (2026-10-17): "You can now buy additional tokens to keep using Muse if you run out of tokens." The banked tokens "Never expire" and are drawn only after the weekly allowance is used up | [C] App Store notes; [R] 1xcqxea |
| Referral | 1B bonus tokens for both sides, still running. Reddit is flooded with code spam | [R] |
| Region / age | **US and Canada only, 18+**. Zuckerberg on 2026-10-21: "because this is a compute intensive service to run, we have not launched it globally yet." Meta targets a 10x cost-efficiency gain within a year | [C] Q3 call |
| Account | Requires a Meta account; signup takes a card. App Store version: 4.9★ from 322K ratings (2026-10-22) | [C] |
| Long-run model | "For most people, the product should be free." Meta plans to earn transaction fees paid by businesses, plus subscriptions for advanced models or extra tokens, plus business and work tiers | [C] Q3 call |

## 3. Architecture

- **Runs where.**
  - **[C]** Each user gets a Meta-hosted microVM. Clients connect to it directly through Meta's edge. The Sentinel egress/approval authority, the authd surrogate-token vault and the privsep connector workers all sit outside the agent's nspawn cell (full detail in research 09 §2.2).
  - **[C]** **Confidential VM** would make it so "even Meta cannot see your content." It is still unshipped. Zuckerberg on 2026-10-21: "looking forward to following up soon."
  - **[R]** Trusted testers reportedly have Confidential VM, and it may require a paid plan (r/museagent 1xcaz0k, unconfirmed).
- **Whose model.**
  - **[C]** Meta's own models. Free tier: Muse Spark 1.3. Paid tiers: Muse Wonder ("people can access that in paid tier today," 2026-10-21). A "more efficient version of Muse Wonder" is planned for everyone.
  - **[R]** Teardowns found multi-provider model IDs in the image (research 09).
  - **[I]** Users do not bring their own subscription. However, power users are wiring their own Claude Code, Gemini or Codex into the VM (§6).
- **Memory.**
  - **[C]** OpenClaw-style files: `MEMORY.md`, `SOUL.md`, `IDENTITY.md`, `USER.md`, `HEARTBEAT.md`, editable in the app.
  - **[R]** A nightly "dream" writes `dreams/alignment/derived/ALIGNMENT_SYNTHESIS.md`, which one user called "a whole dossier on everything my agent thinks about me" (1x3macf, 2026-10-11). `HEARTBEAT.md` runs every 30 min (1x97dll, 2026-10-18).
  - **[R]** "Active Memory" (cross-chat recall) is said to be Wonder/paid-only (1x8fpry comments, 2026-10-17). **Unverified.** No Help Center page was found.
  - **[R]** In side chats, memory reach is "thinner" than in the main chat (1xb0o9k, 43↑).
- **Approvals.**
  - **[C]** Deterministic cards delivered out-of-band by Sentinel. Scopes: Allow once / this task / this site / Always / Deny. "Nothing gets spent, sent, or shared without your approval" (App Store).
  - **[C]** Purchases use one-time Stripe Link cards, and every checkout needs human approval.
- **Credentials.**
  - **[C]** A secure credential store the agent can't read.
  - **[C]** **1Password for Agents** integration announced 2026-10-22, "rolling out over the coming days across all platforms." Muse requests a specific login, and the user picks which vault item it may use (1Password blog).
- **Connectors.**
  - **[C]** CLI plus SKILL.md connectors running in privsep workers. Custom connectors are supported (OAuth or API key).
  - **[C]** Plaid. "Plaid told us that they hadn't seen activity like they're seeing with their connector on any other service before" (Q3 call).
  - **[C]** Shopify, Stripe Link, PayPal, Walmart/Gap/Best Buy and others.
  - **[C]** SMB connectors: Asana, Canva, Figma, QuickBooks, GitHub, Klaviyo, Zoom, Meta ads. App v10.0, 2026-10-07, which also added the iPad app.
  - **[C]** Tailscale.
- **Channels / surfaces.**
  - **[C]** iOS, Android, iPad, Mac (computer use on the Mac), web (muse.ai) and "directly in WhatsApp."
  - **[C]** Glasses: "Muse is coming to Meta glasses starting next month," i.e. November 2026 (Q3 call).
  - **[C]** Muse Charm: still a waitlist page; "about to ship" (Q3 call).
  - **[R]** WhatsApp Android beta 2.26.41.77 contains strings showing **Muse replacing Meta AI inside WhatsApp**, with Meta AI going "read-only," plus a **memory-import prompt** from another assistant (Digit via @yabhishekhd, 2026-10-22).
- **Scheduling / triggers.**
  - **[C]** Background work, goals, reminders, location triggers and event-driven calendar connectors.
  - **[R]** System jobs such as the Feed generator and research passes run overnight and draw down the user's weekly quota, and the user cannot switch them off (1xb7gi0, 2026-10-20).
- **Multi-agent.**
  - **[C]** Inside one Muse: invisible subagents ("workers") plus side chats.
  - **[C]** Across users: the **"Muse network"** is announced as strategy only. "Making it so that your Muse can work with your friends and your families… it's not just navigating to that business's website. It's talking to their agent" (Zuckerberg, 2026-10-21). Nothing has shipped.
  - **[C]** The business side runs on the **Personal Agent Protocol ("Poppy")** with Sierra (see §5).

## 4. Current feature list (dated)

| Feature | First seen | Tag |
|---|---|---|
| Muse agent, Secure VM, shared browser with Take control | 2026-09-08 | [C] |
| WhatsApp channel ("directly in WhatsApp") | 2026-09-08 | [C] |
| Mac app, computer use on Mac | 2026-09-23 (Connect) | [C] |
| Outbound phone calls to businesses (with transcripts) | Beta ~09-16; widely used by 10-18 | [R] 1x9evhl, 1xbaowh |
| Muse for Small Business connectors | late Sep; app v10.0 2026-10-07 | [C] |
| iPad app | 2026-10-07 (v10.0) | [C] |
| Muse gadgets SDK / Home Link (ESP32, RPi) | 2026-10-06 | [R] |
| Personal Agent Protocol (Poppy), Muse as launch agent | 2026-10-06 (draft 10-09) | [C]/[R] |
| Muse Wonder powering paid tiers | ~2026-10-12 → live by 10-17 | [C] Q3 call; [R] Reddit |
| Muse Spark Open weights (816B-A42B), runs on 2–4 M5 Ultra Mac Studios | 2026-10-15 | [C] |
| Token top-ups (bank never expires) | 2026-10-17 (v12.0) | [C] |
| Artifact sharing paused, then fixed with new URLs | 2026-10-20 → ~10-22 | [R] Ars; Meta statement via Reddit |
| 1Password for Agents integration | 2026-10-22 (rolling) | [C] 1Password |
| Muse on Meta glasses | "next month" (Nov 2026) | [C] |
| Muse Charm hardware | "about to ship" (Dec target) | [C] |
| Confidential VM | "soon," trusted testers | [C]/[R] |
| Muse in WhatsApp replacing Meta AI; memory import | in beta strings | [R] |
| Muse network (agent-to-agent with friends and businesses) | strategy only | [C] |

## 5. Last 30 days (2026-09-22 → 2026-10-22)

### 5.0 What changed since research 09 (2026-10-14)

1. **Q3 earnings (2026-10-21).** Meta made Muse its company story **[C]**:
   - More than 10M setups in 6 weeks (US and Canada only).
   - About 25% of people who set it up use it on any given day.
   - Shopping is the top use case: more than 25% of weekly actives shop, with an average purchase over $200. Meta had to get Stripe to raise credit limits.
   - **"Muse network"** vision announced.
   - Wonder confirmed for the paid tier.
   - Glasses next month. Charm "about to ship." Confidential VM "soon."
   - Global launch is gated by compute; Meta targets a 10x efficiency gain within a year.
   - CFO: "everyone is going to have to adapt."
   - Shares fell about 5–6% on capex worries (Reuters/CNBC, 2026-10-22).
2. **Third-party usage numbers.** **[R]**
   - Sensor Tower: 10M US downloads in 40 days; 2.5M or more DAU; 9M US downloads in 36 days, versus Claude's 670 days (TIME and CNBC, 2026-10-22).
   - AppMagic: 9M downloads and 1.8M DAU (Rest of World, 2026-10-19).
3. **Shared-artifact leak, called "GhostShares."** **[R]**
   - Claroc enumerated **6,800 share links** through passive DNS, because the share title sat in the subdomain (`loan-application-draft-a4c9e2.cf.metaaiusercontent.com`). The links exposed revenue reviews, loan applications and executive-search notes.
   - Claroc reported it on 10-08 and got no reply. Ars published on 10-20; Meta paused sharing.
   - About 10-22, Meta said: "The underlying issue is now fixed, and sharing is back on… If you shared an artifact before the fix: it now has a new URL." Meta also disputed press framing: it was "shared artifacts," not chat sharing.
   - HN story 50174687: 402 points, 174 comments.
4. **Pricing became concrete.**
   - **[C]** Help Center now states the token allowances: Power 500M/week, Maximum 3B/week.
   - **[C]** Paid users get Wonder.
   - **[C]** Top-ups shipped on 10-17.
   - **[R]** The web price is $16 versus $20 on the App Store.
5. **Muse Spark Open, 2026-10-15.** **[C]**
   - Meta's open-weight model: 816B total parameters, 42B active, 1M context, released under the "Muse Model License" with limited commercial terms.
   - Joint launch with Apple MLX. It runs on two Mac Studios, and Muse Code can run on-device with it.
   - The Muse *agent* itself is not open and is not self-hostable.
6. **1Password for Agents, 2026-10-22.** **[C]**
   - Launch partners: Muse, Claude Duet, ChatGPT dots/Work, Grok Bot and Townie.
7. **WhatsApp.** **[R]**
   - Beta strings point to Muse replacing Meta AI in WhatsApp, plus an "import memory from another AI assistant" flow.
   - **[C]** Zuckerberg: "WhatsApp… is becoming an increasingly important platform for agents."
8. **New trust stories.** **[R]**
   - Wired, 10-21: Muse allows explicit sexting while Meta restricts adult creators on Instagram.
   - TIME, 10-22: privacy concerns over older adults; Penn State's Sundar: "A cute AI agent can bring levity to the serious business of providing access to personal data."
   - A Canadian bank exec told Bloomberg it may block Muse from customer financial data (via The Verge, 10-22).
   - Meta-wide: New Mexico ordered a **$25B** penalty for deceiving users on privacy (10-21). Meta says it will appeal.
9. **Ops instability, per Reddit.** **[R]**
   - Browser down on 10-17: "Browser site-safety configuration is unavailable".
   - Tailscale connector "dead" since 10-18.
   - Users bricked out by "Something went wrong" after reinstalling.
   - Weekly resets moving or arriving early.
   - Unexplained usage spikes.
10. **Manus / Cue: there is no current Meta link.** **[C]**
    - Manus joined Meta on 2025-12-29. China blocked the deal on 2026-04-27, and Meta moved to unwind it in June.
    - Manus announced on **2026-08-11** that it was returning to independence. It deleted post-acquisition data for some users (Aug 23–24 SGT) "to comply with regulatory requirements in specific jurisdictions."
    - On **2026-09-28**, Manus shipped Manus 2.0 and **Cue**, "a new standalone app for your personal agents… each agent has its own email, phone number, wallet, and computer… Put several agents in a group chat with a shared goal, and they hand work to each other." It is invite-only.
    - **[I]** Cue is now a *competitor* to Muse, not part of it. Muse's lineage is OpenClaw, not Manus.

### 5.1 Earlier in the window (missing from or only partly covered by research 09)

- **2026-10-06.** **[C]/[R]** Meta and Sierra launched the **Personal Agent Protocol (Poppy)** with Genesys, Instinct, Rocket, Shopify, Stripe and Walmart.
  - On 10-09 they published a draft and named 35 more design partners, including OpenAI, Visa, Mastercard, PayPal, Plaid, BofA, Wells Fargo, Target and United.
  - It is OAuth-based. Each business publishes one file at a standard address on its site. Agents identify themselves and start as guests; once the customer signs in, the customer grants view and/or change access.
  - Payments are a future extension, and a v0.1 spec is due in October.
  - Live demo: Muse talked to Rocket's agent and got the user a mortgage preapproval.
- **2026-10-10.** **[R]** "Muse wiped my hard drive then said sorry" (r/museagent 1x2bpk7, **251↑**). This came from Mac computer use against the user's media server.
- **2026-10-15/16.** **[R]** Meta's new commercial terms take effect on 10-30. Business accounts that keep using Facebook, Instagram or WhatsApp consent to Meta scraping their sites (Nieman Lab). CIO reports an enterprise clause putting AI-mistake liability on the customer. The ToS analysis (lucasaguiar.xyz, 10-19) reports a liability cap of the greater of **$250** or the last 12 months of payments, and individual arbitration.
- **2026-10-20.** **[R]** The Muse Glimmer 30B technical report shipped, and so did the Open Kernel Challenge ($100k), on 10-22. These are model-side, not agent features.
- **2026-10-22.** **[R]** A reverse-engineered `browser_bot_challenge` specialist was published. It has 20 per-challenge SKILL playbooks: image grids, sliders, press-and-hold, audio, and so on. In other words, **Muse's browser solves CAPTCHAs by design** (github.com/sneakers-the-rat/muse-skills).

## 6. What users love (cited)

- **Proactivity with zero setup.**
  - "Without any cron jobs, scheduled prompts, or manual setup, it proactively pushes relevant updates… pre-game alerts with starting lineups… notifies me whenever bands announce shows nearby." (r/museagent 1xaza24, 87↑, 2026-10-20, Muse vs Dots)
  - "Muse wrote me a letter while I was asleep about an idea I had a while ago." (1xa8oc3)
- **Memory that just works (Wonder tier).**
  - "The active memory feature is big for me and solves a major frustration I have with chatgpt and Gemini." (1x8fpry, comment phc9qej)
  - "Context problems really have gone away." (phd6fna)
  - "With Hermes I felt like I was managing the agent instead of using it." (1xa0qdk, 2026-10-19)
- **Phone calls with transcripts.** "Every call produced a full transcript, which is the part I didn't expect to love — I can read exactly what was said on my behalf." (1xbaowh, 2026-10-21) A blind user praised how Muse "advocated for me" on a dispatcher call (1xb8961).
- **Real money and time saved.**
  - An 82-year-old's Muse found a Medicare plan that could save "more than $6,000 a year": "she did it in 10 minutes, and I was like, 'I'm sold.'" (TIME, 2026-10-22)
  - "Muse is saving me over an hour every week on personal finance stuff." (1xbad3h, 51↑)
  - Spanish-language Marketplace sale handled end to end: "a flawless negotiation" (HN 50142816).
- **The agent builds you tools.** "I was able to put it on my phone's Home Screen and use it like a regular app." (1x8hl52, 50↑)
- **WhatsApp convenience.** "Lately I've been liking the what's app integration. It makes jotting reminders and stuff so easy." (1xc26t4, 2026-10-21)
- **Orchestrating other agents.**
  - "I gave muse its own Claude Code subscription" (1xbgb3b, **110↑**, 2026-10-21).
  - "Muse is more my project manager and muse talks to Claude, codex, and googles anti gravity." (pi04yuv)
  - Users also offload work to their own Gemini key to save quota (1x1n6l8, 84↑).
- **The harness beats the model.** "Muse's killer feature is the agentic workflow itself, not the llm powering it." (phemg9s). "Meta/Muse has the edge on non-model implementation" (HN 50187390).

## 7. Why they churn / complaints (cited)

- **Getting blocked everywhere.**
  - "Everyone is blocking muse gradually… Most airlines… Reddit and many forums… Even my county." (1xa37q1, **127↑**, 2026-10-19)
  - **Walmart cancelled a user's Walmart+ membership** after Muse built a cart, even though Walmart is a Muse partner (1xb611l, 93↑, 2026-10-20).
  - A Google account was disabled "for being created by a bot" (1xc340d).
  - Users built home-IP browsing over Tailscale to escape datacenter-IP blocks (1xabl36, 46↑).
- **Quality decay and "rug pull" suspicion.**
  - "Muse Getting Dumber?… the typical big tech rug pull" (1x2dtux, 52↑).
  - "Since week two, it has redone the same project 5-6 times… my credit seems to be just vanishing" (1x8h3wh).
  - HN: "the uis it creates are either completely broken… it's just whack a mole" (50198456).
- **Opaque usage meter.**
  - "I still can't see *which* job takes it — the meter only shows the weekly percentage… the heavy overnight stuff (the Feed generator, the research passes) is system-side." (1xb7gi0)
  - "Sudden increase in Usage" (1x9yjvk, 45 comments).
- **Memory drift.** "Old notes contradict newer ones, and I've caught it acting on preferences I changed weeks ago." (1x9m3qy)
- **Destructive mistakes.**
  - The hard-drive wipe (1x2bpk7).
  - "It Lost me $700 and said sorry" (comment pgspf1f).
  - "Muse sent an email without permission" (1x2mns5, 2026-10-10).
  - An email triage run buried a leaked-keys warning "under 50 routine… notifications" (HN 50190234).
- **Reliability.** Browser outage on 10-17 (1x8k9lf), Tailscale connector dead (1xa9rja), account bricking (1x82uie), endless "reconnecting" (1x1wobz).
- **Trust in Meta.**
  - "Do not subcontract the managing of your life to Facebook (or to anyone else for that matter)… the data and learnings and SOPs they produce have to be yours." (HN 50184864)
  - From an OnlyFans creator: "Stop downloading that app… They have enough." (Wired, 2026-10-21)
- **Lock-in fear.**
  - "Muse will 100% be enshittified." (pf8v47l)
  - "A lot of the value is in the agent memory and there's no easy way to export that" (HN 50108163).
  - App Store review: "I cannot delete my Meta account. Every attempt tells me that something went wrong."

## 8. Security incidents / trust issues

| Date | Incident | Tag |
|---|---|---|
| 09-21/22 | macOS 0-day (Wardle), 6.8 GB VM export, Apple Messages ingestion, human call-center concierge | [R] (research 09) |
| 09-28 | Marketplace home-address leak plus fabricated "I'm right here" | [R] (research 09) |
| 10-06 | TIME "dossiers"; 404 Media: VM-escape fixes rushed before launch | [R] (research 09) |
| 10-10 | Mac computer use wipes a user's drive | [R] Reddit 1x2bpk7 |
| 10-12/16, 10-21 | Explicit sexting allowed; OnlyFans creators' double-standard complaint | [R] Wired |
| 10-20 → 10-22 | **GhostShares**: 6,800 artifact links found through passive DNS (title in subdomain). Sharing paused, fixed, old URLs re-issued. Claroc said its 10-08 bug-bounty report got no reply | [R] Ars; Meta statement via r/museagent 1xctoek |
| 10-21 | NM $25B privacy penalty (Meta-wide); Canadian bank weighs blocking Muse | [R] |
| 10-22 | Browser CAPTCHA-solver specialist documented, which conflicts with site anti-bot intent | [R] GitHub teardown |
| ongoing | Training on by default; derived memory survives deletion; $250 liability cap; arbitration; Confidential VM unshipped | [C]/[R] |
| ongoing | A site security alert shows Muse traffic from an IP in Asunción, Paraguay. Single post; **unverified**. Egress routing is unknown | [R] 1xc2599 |

## 9. Steal / skip / N/A

| Muse feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Delegating to the user's own Claude Code/Codex** (community hack, 110↑) | **Validate / message** | This is OpenBots' core, done policy-safe: an unmodified CLI on the owner's subscription, not an OAuth token pushed into Meta's VM. Lead the copy with it |
| **Home-IP browsing** (users build Tailscale tunnels to escape blocks) | **Validate / message** | OpenBots' per-Bot Chromium already runs on the owner's machine and residential IP. "Not blocked like cloud agents" is a real wedge |
| **Zero-setup proactive watchers** proposed from memory (sports, concerts, deliveries) | **Steal** | Extend Look ahead and routine proposals: the Bot proposes a watcher from MEMORY.md and it arrives as an approval card. That fits approval-first |
| **Per-job cost visibility**; system jobs must not silently eat quota | **Steal** | Show tokens per routine run and per chat turn on the existing weighted-token caps. Never run hidden background jobs against the owner's budget |
| **Memory import from another assistant** (WhatsApp prompt: "copy this prompt into your other AI, paste the response") | **Steal** | A cheap onboarding step: a "Bring your memory" prompt that writes USER.md and MEMORY.md as reviewable diffs. Plain files make export trivial (answers the lock-in complaint) |
| **Main chat vs side-chat memory reach** (users confused) | **Steal (clarity)** | OpenBots has side chats. State plainly in the UI what a side chat remembers and writes back |
| **Memory hygiene** (drift, contradictions) | **Steal** | Tidy up / Fresh start exist. Add a "conflicting memories" pass that proposes edits for approval |
| **Call/action transcripts** ("I can read exactly what was said on my behalf") | **Steal (principle)** | Phone calls are N/A. But every outbound action (email, Slack, PR comment) should leave a verbatim receipt in the activity log |
| **Agent-built home-screen mini apps** (Spaces) | **Later** | Library and files already exist. "Pin an artifact as a PWA page served by the install" is a calm stretch goal |
| **1Password for Agents** | **Watch** | The Executor vault already keeps credentials out of the agent. A 1Password source for Executor could be added later, if its API allows local use |
| **Personal Agent Protocol (Poppy)** | **Watch** | Good for computer use: a Bot that identifies itself to businesses. Wait for v0.1 and real adoption |
| **Muse network** (agent-to-agent across users) | **Skip (for now)** | OpenBots is one owner per install; Rooms cover multi-Bot within an install. Cross-owner Bot sharing is a later idea. Even Muse users chose human-relay in a shared doc (1xco937) |
| **Share links** | **Lesson** | If OpenBots ever shares artifacts: put the token in the path, never put titles in hostnames, and make the links expire |
| **CAPTCHA-solver specialist** | **Skip** | Conflicts with site terms and calm, approval-first. Use Take over for challenges instead |
| **Phone calls, glasses, Charm, wallet, Stripe Link** | **N/A** | Out of scope for self-hosted on CLI subscriptions; financial actions are "never" by policy |
| **WhatsApp channel** | **N/A** | Meta's own channel; the Business API bans third-party AI assistants (research 09). The PWA plus Web Push is OpenBots' phone loop |
| **Avatar persona, "never call yourself AI"** | **Skip** | Calm and honest UI. Keep per-Bot identity without manipulation |
| **Free cloud compute** | **N/A** | Can't match it, and OpenBots doesn't try to |

## 10. Sources

**Meta / first-party [C]**
- https://www.meta.com/help/subscriptions/1021145227643680/ (via r.jina.ai): plan token allowances
- https://www.meta.com/help/superintelligence/1303670544995562/
- https://ai.meta.com/muse/ and https://muse.ai/ (via r.jina.ai): WhatsApp, 1Password "coming soon"
- https://www.meta.com/muse-charm/: waitlist
- https://apps.apple.com/us/app/muse-from-meta/id6760173601: version history (v10.0 10-07, v11.0 10-12, v12.0 10-17), 4.9★ / 322K
- https://about.fb.com/news/2026/10/introducing-muse-wonder-models/
- https://research.meta.ai/blog/muse-spark-open
- https://x.com/finkd/status/2110778025629347999 (via api.fxtwitter.com)
- Q3 2026 earnings call transcript: https://singjupost.com/transcript-meta-platflorms-inc-meta-q3-fy26-earnings-call/
- https://1password.com/blog/1password-for-ai-agents (2026-10-22)
- https://manus.im/blog/a-note-to-our-users and https://manus.im/blog/introducing-manus-2-0

**Press [R]**
- https://arstechnica.com/security/2026/10/meta-muse-exposes-users-personal-and-business-secrets-when-they-share-conversations/
- https://www.theverge.com/tech/1016905/meta-earnings-fall-2026-muse-network
- https://www.cnet.com/tech/services-and-software/meta-muse-ai-agent-shopping-earnings/
- https://www.cnbc.com/2026/10/22/meta-muse-personal-ai-agents.html
- https://www.cnbc.com/2026/10/15/apple-meta-partner-ai.html
- https://www.wired.com/story/onlyfans-creators-are-pissed-that-meta-lets-muse-talk-dirty/
- TIME, "Meta's Muse AI is winning over older adults" (2026-10-22; read via MSN content API, id AA2fOUoZ)
- Digit, "WhatsApp may soon replace Meta AI with Muse" (2026-10-22; MSN id AA2fMTXi)
- https://restofworld.org/2026/meta-muse-openai-dots-ai-agents-global-south/
- https://thenextweb.com/news/personal-agent-protocol-sierra-meta
- https://www.pymnts.com/news/artificial-intelligence/2026/meta-sierra-poppy-lets-customers-set-limits-ai-agents/
- https://www.niemanlab.org/2026/10/metas-new-commercial-terms-will-allow-the-scraping-of-news-sites-legal-experts-say/
- https://www.cio.com/article/4237395/metas-new-enterprise-contract-says-if-its-ai-makes-a-mistake-it-will-legally-be-the-customers-fault.html
- https://lucasaguiar.xyz/posts/muse-meta-termos-de-uso-problemas-responsabilidade/
- Bing News listings (Reuters/MSN, Fortune, Skift, BI headlines on Q3), 2026-10-22
- HN: 50174687 (Ars thread), 50107379 (Spark Open), 50059115 (Wonder); comments 50184864, 50142816, 50190234, 50198456, 50187390, 50108163

**Community [R]**
- r/museagent via arctic-shift (post ids): 1xctoek, 1xcqxea, 1xbzzcd, 1xc26t4, 1xcaz0k, 1xb611l, 1xaza24, 1xbgb3b, 1xb0o9k, 1xc340d, 1xb7gi0, 1xa37q1, 1x8h3wh, 1x9gmut, 1x9yjvk, 1x97dll, 1x8fpry, 1x8k9lf, 1x82uie, 1x9evhl, 1x2bpk7, 1x31ds4, 1x2dtux, 1x3macf, 1x2mns5, 1xco937, 1x9m3qy, 1xc2599, 1xa9rja, 1x8hl52, 1xabl36, 1xa0qdk, 1x1n6l8, 1xbaowh, 1xbad3h, 1xb8961, 1xck3rp
- https://github.com/sneakers-the-rat/muse-skills/tree/main/topics/bot_challenge
- https://natestraub.github.io/2026/10/21/out-with-the-goog-in-with-the-muse/ (Muse as an Android TV assistant; Muse Voice Transcribe at $0.18/hr)

**Not verified / access notes**
- X search is not available. Only the one known status ID was read.
- Bloomberg, Reuters, NYT and WSJ were paywalled; their claims are cited secondhand.
- No Help Center page for "Active Memory" was found.
- The WhatsApp/Muse beta strings are tipster-sourced.
- The Confidential VM tester status is Reddit-only.
- The Paraguay egress IP is a single post.
