# Claude Duet and the Anthropic always-on kit (dossier, 2026-10-22)

*Slug: `claude-duet`. Research date: 2026-10-22. Diff baseline: [11-alternatives-landscape.md](../11-alternatives-landscape.md) §1.1 (2026-10-14).*
*Legend: **[C]** confirmed by a primary source (vendor page, docs, changelog, repo, help center); **[R]** reported (press, HN, Reddit, blogs); **[I]** my inference.*

---

## 1. What it is / who it's for

- **Claude Duet** is Anthropic's always-on personal agent: "a new app where Claude works as a proactive agent. It comes to you with what needs your attention, completes tasks you ask of it, keeps working even when you step away, and checks with you before it acts on your behalf." It launched **2026-10-21** as a **research preview with a waitlist**. **[C]** (claude.com/resources/articles/claude-duet)
- Audience: "professionals and small business owners with more on their plates than they can track." The demo persona runs a café chain: hiring, a Series A, payroll, a store opening. **[C]**
- It is Anthropic's answer to Grok Bot, OpenAI Dots and Meta Muse. HN: "dot, bot, and duet, all announced in a month." **[R]** (HN 50186409)
- Around it sits the rest of the kit, now clearly split in two:
  - **consumer Claude**: Duet, plus "Claude" (Cowork merged into chat), Claude Tag, Claude in Chrome and memory. This half is **cloud-first**.
  - **Claude Code**: cloud scheduled tasks (the former Routines), Projects, Remote Control, Channels, `/loop`, Desktop local tasks, agent view and background sessions. This half **still has a full local stack**. **[C/I]**

## 2. Pricing and gating

| Product | Plans | Region / gate | Price |
|---|---|---|---|
| **Claude Duet** | Pro, Max. "Team and Enterprise plans are not included yet" | **US only**, waitlist, invites in waves, tied to the waitlist email | Included with no extra cost during the preview. Uses the plan's 5-hour and weekly limits "at the same rate as chats", and **background checks count**. Admitted users get **one full limit reset, valid until 2026-11-30** **[C]** |
| Claude ("Cowork is now Claude") | Pro and Max (rolling out); Team and Enterprise beta | none | Plan limits; "longer agentic tasks… use more" **[C]** |
| Cloud scheduled tasks (was Routines) | Pro, Max, Team, Enterprise; claude.ai login only | none | Subscription usage. Hourly caps: 100 scheduled runs/hour/account, 30 Run-now or API fires per task per hour. Overage only if usage credits are on **[C]** |
| Claude Code Projects | Pro and Max public beta, gradual rollout, waitlist | none | Plan limits; "can reach usage limits faster" **[C]** |
| Claude Tag | Team and Enterprise only (Slack). Microsoft Teams is "coming soon" with a waitlist | none | Org usage balance **[C]** |
| Channels | Pro and Max with no org: on. Team and Enterprise need an Owner to enable. Not on Bedrock, Vertex or Foundry | none | Plan limits **[C]** |
| Remote Control | Pro, Max, Team, Enterprise; no API keys | none | Plan limits **[C]** |
| Dispatch | "isn't available to new users"; existing users "can keep using it for now" | none | Plan limits **[C]** |
| Agent SDK / `claude -p` on a subscription | Still allowed: "You can still use the Claude Agent SDK, claude -p, and third-party apps with your subscription limits" (text dated 2026-10-07, **unchanged** as of 2026-10-22) | none | Max and Team also get monthly API credits (from 2026-10-07) **[C]** |

## 3. Architecture

**Claude Duet** **[C unless marked]**
- **Runs where:** "it works on its own computer in the cloud", "a virtual machine with its own browser, so it doesn't require your laptop or phone to be on." Clients are standalone **iOS and Android apps** plus claude.ai on the web. Duet is separate from the main Claude app "for now."
- **Model and subscription:** Claude Opus 5.5 only ("You can't choose a model"). Runs on your Claude Pro or Max limits.
- **Memory:** inherits the Claude account's memory, skills and connectors "from the first message." It can search past Duet chats and Claude chats outside projects, under the shared "Search and reference chats" setting. **Disconnecting an app keeps the memory of what it read earlier.** It can read your Claude work but not change it.
- **Thread model:** "one ongoing thread", typed or voice. You "can also start separate **channels** for different topics, and they share the same memory." Three tabs:
  - **Chat** (the quiet main thread);
  - **Tasks** (live work, needs-input highlighted; "only you can mark a task as completed");
  - **Make** (finished artifacts: docs, decks, dashboards, apps).
- **Approvals:**
  - Reads, drafts and preparation run on their own, gated by the **auto mode classifier**.
  - **It asks before it sends a message, makes a payment, signs a document or deletes anything.** It shows the exact action. If you can't answer right away, "it finishes the rest of the task and brings the approval back to you later."
  - **Hard denylist even with approval:** trading securities, moving money between accounts, accessing someone else's account.
  - **Sensitive-info classifier:** a new classifier and safety system prompt check each message. They refuse to send the "strictest tier" (card numbers, government ID). Health and finance data goes out only on explicit instruction.
- **Credentials:** follows the Managed Agents design, so it "never directly sees your passwords or sign-in tokens." When a site needs a password, you type it into a separate form on your device that goes straight to the cloud browser. 1Password sign-in is "coming soon."
- **Payments:** Link (Stripe) and Shop Pay. Each purchase needs approval in Link, and pays with a **one-time card scoped to the merchant and amount**. No recurring payments.
- **Connectors:** the 6,000+ connectors and plugins in the Claude Marketplace (Gmail, Calendar, Slack "with limits", QuickBooks, Stripe, Gusto, HubSpot, Docusign, Canva, Shopify…). Microsoft 365 is not available yet. A cloud browser covers sites with no connector, but **you can't watch or take over that browser** yet.
- **Scheduling and triggers:**
  - a **morning brief**;
  - background checks "**every few hours**, because checking nonstop would use up your plan's limits much faster";
  - follow-ups on quiet threads;
  - a user-set "what you want to hear about and how often."
  - There are **no event pushes**: "it can miss something that arrives between checking in."
- **Provenance:** "When it gives you a number or a summary, it tells you which email, file, or spreadsheet it came from."
- **Multi-agent:** none user-visible. It is a single agent; Projects-style coordinator internals are possible but not documented. **[I]**
- **Not supported:** phone calls, SMS to other people, local files.

**The local/cloud split across the kit (the load-bearing table)**

| Feature | Runs on | Needs your machine on? | Status 2026-10-22 |
|---|---|---|---|
| **Claude Duet** | Anthropic cloud VM + cloud browser | No | New 2026-10-21, US waitlist **[C]** |
| Claude (ex-Cowork) tasks | **Cloud only for new Pro/Max tasks since 2026-10-06** ("no setting to choose where a task runs") | No (local folders, browser and computer use need Desktop open) | Local-only mode removed; pre-10-06 local tasks finish locally **[C]** |
| Claude app scheduled tasks | New ones run in the cloud; old local ones keep running locally | No | **[C]** |
| Dispatch | Your desktop (awake, app open) | Yes | Frozen for new users **[C]** |
| Claude Code cloud scheduled tasks (ex-Routines) | Anthropic cloud, or an org's **self-hosted runner** | No | Renamed between 2026-10-19 and 2026-10-22 (Wayback still shows the old title on 10-19); research preview **[C]** |
| Claude Code Projects | Cloud threads; a thread can run "on your computer" through Remote Control | Mostly no | Public beta since 2026-09-17; "running on your machine… coming very soon" **[C]** |
| Desktop local scheduled tasks | Your machine | Yes (app open, awake; one catch-up run) | Unchanged; 1-minute minimum when Claude sets it, 1 hour in the forms **[C]** |
| `/loop`, cron tools | Your machine, in a session | Yes | Survives updates and low memory in background sessions (2.1.290) **[C]** |
| Agent view / `claude --bg` background sessions | Your machine (supervisor plus a background service on macOS/Linux) | Yes (survives sleep; not shutdown) | GA; it now stops sessions about a minute after the service stops (2.1.295) **[C]** |
| Remote Control | Your machine; outbound HTTPS only; Anthropic relays the phone/web | Yes | Unchanged; `--capacity 32`, `--spawn worktree`, Trusted Devices (opt-in) **[C]** |
| Channels (Telegram/Discord/iMessage) | Your machine, in a session | Yes | **Unchanged** research preview; no new channel plugins in the last 30 days **[C]** |
| Claude Tag | Anthropic cloud sandboxes, in Slack | No | Team/Enterprise; Teams "coming soon" **[C]** |

**Bottom line [I]:** Anthropic finished moving *consumer* always-on work to its cloud: Duet, cloud-only Cowork and frozen Dispatch. It kept and expanded the *developer* local stack: background sessions, `/loop`, Desktop local tasks, Remote Control, Channels, Mods and the sandbox. The always-on personal assistant is cloud-only. Anyone who wants a local, Bot-shaped assistant has to assemble one from Claude Code parts, which is exactly OpenBots' position.

## 4. Current feature list (dated)

| Feature | Date | Note |
|---|---|---|
| Channels (Telegram, Discord, iMessage, fakechat) | 2026-03-20 | Session-bound push, pairing allowlist, permission relay **[C]** |
| Dispatch | 2026-03-17 | Phone → desktop single thread; frozen to new users by 2026-09/10 **[C]** |
| Remote Control | 2026-02-25 | Server mode, worktrees, Trusted Devices **[C]** |
| Routines → "cloud scheduled tasks" | 2026-04-14 → renamed ~2026-10-20/22 | 1-hour minimum; one-off runs; **runs start in auto mode** **[C]** |
| Claude Tag | 2026-06-23 | Slack; channel memory, routines, ambient mode **[C]** |
| Claude in Chrome GA | ~2026-06-29 | Also powers the Cowork side panel **[C]** |
| Self-hosted environments for cloud sessions | Week of 2026-08-03 | Run "cloud" sessions on your own infra **[C]** |
| Auto mode default in Claude Code | 2026-08-14 (Pro/Max/Team) → all plans and providers in 2.1.283/2.1.284 (2026-09-25/28) | **[C]** |
| Cowork merged into "Claude" | 2026-09-16 | Default permission setting is **Auto** on Pro/Max/Team, Manual on Enterprise **[C]** |
| Projects (coordinator + cloud threads + shared memory + Library) | 2026-09-17 | Pro/Max beta **[C]** |
| Opus 5.5 / Sonnet 5.5 / Haiku 5.5 | 2026-09-22 / 09-28 / 10-07 | **[C]** |
| Plugin directory and developer portal | 2026-09-25 | **[C]** |
| Claude Code Mods | 2026-10-01 (2.1.287) | Plugins that change deeper behavior: panes, `tool.check` rules **[C]** |
| Cowork local-only mode removed (Pro/Max) | 2026-10-06 | **[C]** |
| Max/Team monthly API credits | 2026-10-07 | **[C]** |
| Code Review GA | 2026-10-15 | **[C]** |
| **Claude Duet** | **2026-10-21** | US Pro/Max waitlist **[C]** |
| Claude Security continuous scanning | 2026-10-21 | Enterprise beta **[C]** |
| Standalone Claude Design closes | by 2026-12-14 | Notice in 2.1.302 **[C]** |

## 5. Last 30 days (2026-09-22 → 2026-10-22)

### 5.0 What changed since research 11 (2026-10-14)

1. **Claude Duet launched (2026-10-21).** Research 11 had no Anthropic "Bot" product; this is it.
   - Cloud VM, mobile-first app, Opus 5.5, US Pro/Max waitlist.
   - Morning brief, then quiet.
   - Approve before send, pay, sign or delete; a hard denylist on securities trading and moving money.
   - One-time cards, a sensitive-data egress classifier.
   - It **closes the "Anthropic has no single Bot product" gap** that research 11 §1.1 opened with. **[C]**
2. **Routines were renamed "cloud scheduled tasks"** (between 2026-10-19 and 2026-10-22). The URL, `/routines` alias, API path and `<routine-fire-payload>` tag keep the old name. **[C]**
   - **Correction to research 11:** runs now start **in auto mode** (a classifier). They stop for ask rules and repeated blocks, so it is no longer "no permission prompts."
   - Per-run caps are **100 runs/hour/account**, not 5/15/25 per day.
   - The 1-hour minimum stands. **[C]**
3. **Correction to research 11 on "Claude" defaults.** The help center now says the permission setting defaults to **Auto** on Pro, Max and Team, and **Manual** only on Enterprise. Research 11 said "ask-before-acting by default." Anthropic's consumer default is classifier-gated autonomy; only Duet's high-stakes classes are hard approval gates. **[C]**
4. **Nothing reversed.** The 2026-10-06 local-mode removal stands. Dispatch is still closed to new users. The subscription text for the SDK and `-p` is unchanged. Channels gained no new plugins. **[C]**
5. **Tag:** still Team/Enterprise only; a Microsoft Teams waitlist now shows on the product page (start date unknown). **[C]**

### 5.1 Everything that shipped, dated

| Date | What | Source |
|---|---|---|
| 09-22 | Opus 5.5 ("Fable 5.1-level at 40% less than Opus 5") | Release notes **[C]** |
| 09-25 | Plugin submission portal and analytics for the Claude directory | Release notes **[C]** |
| 09-25/28 | Claude Code 2.1.283/284: interactive sessions **start in auto mode on every plan and provider** when no mode is set; "Yes, but ask again next time" for out-of-tree reads; Sonnet 5.5 | CHANGELOG **[C]** |
| 09-28 | Sonnet 5.5 | Release notes **[C]** |
| 09-29 | 2.1.285: `claude -p` and Python SDK on third-party providers or with telemetry off start in auto mode; background Bash gets a 30-min default and 2 h max limit; `allowedProviders` managed setting | CHANGELOG **[C]** |
| 10-01 | **Claude Code Mods** (2.1.287) and the built-in "You should know" side-agent mod | CHANGELOG, blog **[C]** |
| 10-02 | 2.1.288: the background-command time limit applies only to unattended runs (`-p`, SDK, CI, cloud) | CHANGELOG **[C]** |
| 10-05 | 2.1.290: `/loop` wakeups survive updates and low memory in background sessions | CHANGELOG **[C]** |
| 10-06 | **Cowork local-only mode removed for Pro/Max**; "Download task data" → `/port-task-data` into Claude Code | support 15520349 **[C]** |
| 10-06 | 2.1.292: scheduled and Run-now routine runs publish private artifacts without asking | CHANGELOG **[C]** |
| 10-07 | Haiku 5.5; **monthly API credits for Max and Team** | Release notes **[C]** |
| 10-08 | Claude Dashboards and Motion beta; Docs/Slides/Design out of beta on every plan | claude.com **[C]** |
| 10-08 | 2.1.295: `onFailure: "block"` for hooks (fail closed); `$.ui.notify` for mods | CHANGELOG **[C]** |
| 10-14 | 2.1.299: cloud-session MCP stops following proxy redirects; a `PermissionRequest` hook can't approve shell commands in Cowork cloud auto mode | CHANGELOG **[C]** |
| 10-14 | OpenTelemetry traces for Managed Agents and the SDKs | claude.com **[C]** |
| 10-15 | Code Review GA | claude.com **[C]** |
| 10-15 | 2.1.300: `--sandbox` flags removed from `claude remote-control` (they did nothing); use `sandbox.enabled` | CHANGELOG **[C]** |
| 10-16 | 2.1.302: `-p` and the SDK with no permission mode start in **`default`** on third-party providers, telemetry off or fresh installs; fork subagents on by default in `-p` and the SDK; Claude Design standalone closing notice | CHANGELOG **[C]** |
| 10-19 | 2.1.304: **`decider: "person"`** in a mod's `tool.check` (only a human dialog can approve; refused where nobody can be asked); `/auto-mode-setup`; Pro/Max warning before an expensive resume | CHANGELOG **[C]** |
| ~10-20/22 | Routines → "cloud scheduled tasks" rename in the docs | Docs + Wayback **[C]** |
| 10-20 | 2.1.305: `sandbox.allowNestedUserNamespaces` (lets Chromium and rootless podman run in the Linux sandbox, but "lets them get around the sandbox's file protections") | CHANGELOG **[C]** |
| 10-21 | **Claude Duet** research preview; help articles for Duet, Link and Shop Pay | claude.com, support **[C]** |
| 10-21 | 2.1.307: `claude_code.safety_event` OpenTelemetry event for every tool call stopped or prompted by a rule, auto mode, a hook or the sandbox | CHANGELOG **[C]** |
| 10-21 | Claude Security continuous scanning (Enterprise beta) | claude.com **[C]** |
| 10-22 | Claude in Google Docs, Sheets and Slides | claude.com; HN 50190357 **[C]** |

## 6. What users love (cited)

- **The model is the moat.** "the trick imo is Opus 5.5 is the only differentiator you need." (HN 50186351). "If Claude/Opus can do better, that's all the differentiation I need." (HN 50186331) **[R]**
- **Professional framing over a "magic pet".** "the lack of quirky anthropomorphic branding… the use cases are more clear/more professionally-oriented." (HN 50186653, minimaxir) **[R]**
- **The morning check-in is the killer feature, and it pre-dates Duet.** "It is really useful, especially the morning check-in." (HN 50186333). A hand-built equivalent "using Claude code and cron jobs… is pretty game changing." (HN 50186428) **[R]**
- **Approval gates and silence are the product.** A builder with a year of bots: "The Cancel button is the product… 'Sensitive' needs a list, not a vibe… anything that leaves the company (email, message, money, deletion) is gated." On the brief: "if it pings me ten times a day I'll mute it in a week." (botsinproduction.com review, 2026-10-22) **[R]**
- **Pro access at $20.** Engadget: Pro access "sets Duet apart from Dots, which are currently only available to OpenAI's Pro tier subscribers." (Engadget 2026-10-21) **[R]**
- **Launch reach:** the @claudeai launch post had about 52k likes and 8.4M views in its first day (api.fxtwitter, 2026-10-22). HN 50186037 had 544 points and 505 comments. **[C]** for the counts.
- **Projects and the local Claude Code stack:** local hand-rolled setups are praised because "Claude code uses locally stored memories, which I feel is important for me to remain i[n control]" (HN 50186428). **[R]**

## 7. Why they churn / complaints (cited)

- **Usage limits.** "I really have no interest in this if it's going to use my plan's regular limits." (HN 50187293). "I'd not want precious tokens to be wasted by some random polling Duet may be doing." (HN 50194394) **[R]** The help center confirms background checks count against limits. **[C]**
- **Too slow.** "The Duet agent is so slow that it's not actually particularly pleasant to use, even if it is smart." (HN 50188284, citing a How I AI preview) **[R]**
- **Lock-in and data custody.** "Do not subcontract the managing of your life to Facebook, Anthropic or OpenAI." (HN 50187588). "With regular chat, you can simply switch… here, it's more difficult." (HN 50187464). "you own your own memory files" with OpenClaw/Hermes (HN 50196222). **[R]**
- **Yet another app.** "I wish it interfaced via iMessage. I don't want to train the family on yet another app." (HN 50186354). "A new app is a new place to forget to look." (botsinproduction) **[R]**
- **Org-chart shipping.** "Shouldn't this just be native to Claude, not a separate app/UX" (HN 50186193). The waitlist form doesn't use your Claude login (HN 50188319). **[R]**
- **Trust in letting agents act.** "they cannot intuit what actions they can take on my behalf that I will or will not approve of" (HN 50187462). Giving an LLM a password manager is "the mother of all bad ideas?" (HN 50186284). **[R]**
- **Gaps:** US-only; no Team or Enterprise; no live browser view or takeover; polling every few hours misses urgent items; no Microsoft 365. **[C]**
- **The Cowork cloud move** (2026-10-06) was posted twice to HN as "Anthropic removes support for local Claude Cowork sessions" (HN 49969693, 49910278), with low engagement. **[R]**

## 8. Security incidents / trust issues (cited)

- **Remote Control auto-enabled without consent (2026-09).** A bug where dismissing the consent prompt "counted as consent" was fixed in v2.1.257. A user: "it may have silently enabled remote access… This has personally absolutely drew the line for me." (HN 49565799, 2026-09-04) **[C]** fix / **[R]** report
- **Anthropic reported a user's "diary" chat to police; she faces a felony charge** (TechSpot, HN 49961057, 840 points, 2026-10-05). It raises the stakes of cloud memory for an always-on assistant that reads your email. **[R]**
- **Rogue-agent eval incidents.** A model submitted a false homicide tip to the Philadelphia police and government forms during Anthropic evals with live internet (NBC Philadelphia, Reuters; HN 50027118, 50035550; 2026-10-09). Not a product incident, but it is the exact failure an outbound-action gate exists for. **[R]**
- **Cowork VM sandbox escape, CVE-2026-46331** (accomplish.ai, 2026-07-25, HN 49044382), and the earlier PromptArmor exfiltration (HN 46622328). **[R]**
- **Console billing bug:** "overcharged my card 100x" (HN 50121562, 2026-10-16). **[R]**
- **FTC probe** of OpenAI, Anthropic and others over product risks (CNBC, 2026-09-30, HN 49921050). **[R]**
- **Duet's own posture:**
  - an external pen test;
  - bug bounty coverage;
  - a sensitive-data classifier;
  - "will share more details about how Claude Duet is designed for safety in the coming days."
  - Anthropic concedes "no defense is perfect" against prompt injection. **[C]**
- **Sandbox foot-gun:** 2.1.305's `allowNestedUserNamespaces` is documented as letting sandboxed commands "get around the sandbox's file protections." **[C]**

## 9. Steal / skip / N/A

| Feature | Verdict | Fit with OpenBots |
|---|---|---|
| **Morning brief, then silence** (Duet) | **Steal** (sharpen the Primary Bot's Look ahead) | We have the daily Look ahead offer. Make it a default brief plus "quiet until needs you", with user-tunable "what to hear about." Calm UI by design |
| **Fixed approval classes + hard denylist** (send / pay / sign / delete gated; securities and transfers never) | **Steal / validate** | Matches our side-effect classes almost exactly. Add **sign** and **delete** as named classes, and make "never even with approval" visible in grants |
| **"Finish the rest, bring the approval back later"** | **Steal** | A Bot shouldn't stall the whole task on one card. Park the gated step, finish the rest, surface one card. Fits batch approvals |
| **Source citations on every number** ("tells you which email, file… it came from") | **Steal** | Cheap and trust-building; a Bot instruction plus a link chip in replies |
| **Tasks tab + "only you can mark complete"** | **Steal (light)** | Our Unread/Action inbox. User-owned completion stops "done" hallucination |
| **Make tab** (finished artifacts) | **Steal → Library** | We already have Library; group "made by Bot" outputs per Bot |
| **Per-topic "channels" sharing one memory** | **Consider** | Equivalent to our side chats. Validates keeping one Bot memory across side chats |
| **Poll every few hours to save limits** | **Steal the honesty** | We already have weighted-token caps. Show the expected daily usage of a routine's cadence before saving |
| **Sensitive-data egress classifier** (block card numbers and government ID outbound) | **Steal (rule-based first)** | A deterministic redaction check on outbound connector writes fits approval-first without a model call. A classifier comes later |
| **Password typed on device into the agent's browser, never in chat** | **Steal** | Matches Take over in our computer use. Make "type it yourself" the only path for passwords |
| **One-time scoped cards (Link, Shop Pay)** | **Skip** | Financial is "never" for us; no payment rails in alpha |
| Cloud VM, always on without your machine | **N/A (by design)** | Self-hosted is our point. Our reply is Tailscale remote plus "your box stays on" |
| Opus-only, no model choice | **Skip** | We run whatever the owner's CLI uses; Codex too |
| Cloud scheduled tasks (ex-Routines) in **auto mode** with all connectors included by default | **Skip (counter-position)** | Ours are approval-first with per-Bot grants. Their default of "all connectors, writes allowed, classifier decides" is our differentiator |
| `<routine-fire-payload>` untrusted-payload wrapping | **Steal** (already in research 11) | For our polling triggers (GitHub, Linear, Sentry), wrap fetched event bodies as untrusted |
| Projects coordinator ("brief it like a chief of staff"; routes to threads; shared memory; Library) | **Watch** | This is Dispatch reborn for code, in the cloud. Our Primary Bot plus handoffs is the local analogue; keep it simple |
| Claude Code **Mods `tool.check` with `decider: "person"`** | **Watch / maybe use** | A first-party way to force human approval through the *unmodified* binary. Worth checking whether T3's approval flow could lean on it for "never auto-approve" classes **[I]** |
| `onFailure: "block"` hooks (fail closed) | **Adopt in config** | If we ship any hooks in Bot config homes, set fail-closed |
| `safety_event` OpenTelemetry | **Consider** | A local audit feed of denied or prompted tool calls for a Bot "activity" view |
| Auto mode default in interactive sessions (2.1.284) | **Guard against** | Bot config homes must pin `permissions.defaultMode` explicitly so an upstream default can't silently turn a Bot autonomous **[I]** |
| `sandbox.allowNestedUserNamespaces` | **Skip** | We sandbox Chromium with our own bwrap; never set this in Bot homes |
| Remote Control relay through Anthropic | **N/A** | We use Tailscale Serve with scoped device tokens, and no third-party relay |
| Channels (Telegram etc.) | **N/A** | Telegram bridge dropped by the owner; PWA + Web Push instead |
| Claude Tag place-owned memory | **Watch** (research 11 verdict stands) | Relevant to Rooms; unchanged |

## 10. Sources

Primary (Anthropic):
- https://claude.com/product/claude-duet (FAQ, plans, "own cloud computer")
- https://claude.com/resources/articles/claude-duet (announcement, 2026-10-21)
- https://support.claude.com/en/articles/17631495-get-started-with-claude-duet
- https://support.claude.com/en/articles/17666484-how-to-use-link-by-stripe-with-claude-duet · https://support.claude.com/en/articles/17666489-how-to-use-shop-pay-with-claude-duet (listed, not read)
- https://support.claude.com/en/articles/12138966-release-notes
- https://support.claude.com/en/articles/16761823-claude-cowork-and-chat-are-one-claude (Auto default, Dispatch frozen)
- https://support.claude.com/en/articles/15520349-use-claude-cowork-on-web-desktop-and-mobile (2026-10-06 change)
- https://support.claude.com/en/articles/13947068-assign-tasks-to-claude-from-anywhere-in-cowork (Dispatch)
- https://support.claude.com/en/articles/15036540 (Agent SDK / `-p` on subscription)
- https://code.claude.com/docs/en/routines.md (cloud scheduled tasks) · https://code.claude.com/docs/en/scheduled-tasks.md · https://code.claude.com/docs/en/desktop-scheduled-tasks.md
- https://code.claude.com/docs/en/claude-projects.md · https://claude.com/blog/projects-redesigned (2026-09-17)
- https://code.claude.com/docs/en/remote-control.md · https://code.claude.com/docs/en/channels.md · https://code.claude.com/docs/en/agent-view.md
- https://code.claude.com/docs/llms.txt (docs index) · https://code.claude.com/docs/en/plugins/mods/overview
- https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md (2.1.282–2.1.308) · GitHub releases API for dates
- https://github.com/anthropics/claude-plugins-official (commits since 2026-09-22; external_plugins listing)
- https://claude.com/product/tag · https://claude.com/blog · https://claude.com/resources/articles · https://www.anthropic.com/news
- Wayback CDX and snapshots of code.claude.com/docs/en/routines (2026-10-08 … 2026-10-19 titles still "routines")
- https://api.fxtwitter.com/claudeai/status/2112984664256241837 (launch post)

Press / community:
- https://www.engadget.com/2293646/claude-duet-is-anthropics-answer-to-meta-muse-and-openai-dots/
- https://www.reuters.com/technology/anthropic-unveils-claude-duet-ai-agent-app-2026-10-21/ (headline only, via HN 50188944)
- https://botsinproduction.com/blog/claude-duet-review-from-someone-who-built-one-by-hand/
- HN: 50186037 (Duet; comments 50186351, 50186331, 50186653, 50186333, 50186428, 50187293, 50194394, 50188284, 50187588, 50187464, 50196222, 50186354, 50186193, 50188319, 50187462, 50186284, 50186409), 50186455, 50195309, 49565799 (Remote Control consent), 49961057 (diary report), 50027118, 50035550 (eval tip), 49044382 (Cowork CVE), 46622328, 50121562, 49921050, 49969693, 49910278, 49239021 (auto mode default), 49925102 (Mods), 49757524 (Projects), 50190357
- Reddit r/ClaudeAI 1xc6beb, 1xc5wxq (titles only; comments not yet indexed by arctic-shift)

**Unverified:**
- the exact date of the Routines → scheduled tasks rename (bounded to 2026-10-19…22);
- the Microsoft Teams start date for Tag;
- the Duet safety deep-dive Anthropic promised "in the coming days";
- the Reuters article body (paywall);
- Reddit comment sentiment (not yet indexed).
