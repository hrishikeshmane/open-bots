# Apple: Siri AI, Apple Intelligence and on-device agents (dossier, 2026-10-22)

Slug: `apple`. Research date: 2026-10-22. Diff baseline: `docs/research/11-alternatives-landscape.md` §1.5.
Tags: **[C]** confirmed from a primary source (apple.com, developer.apple.com, webkit.org), **[R]** reported (press, HN, blogs), **[I]** inferred.

---

## 1. What it is / who it's for

Siri AI is Apple's rebuilt Siri. It was announced at WWDC on 2026-06-08 and shipped as a **beta** in iOS/iPadOS/macOS/watchOS/visionOS 27 on 2026-09-14 **[C]**. It is a free, default assistant for every Apple Intelligence-capable device (iPhone 15 Pro and later). It combines four things: a chatbot (Siri app plus "Search or Ask"), **personal context** over Mail/Messages/Photos/Notes, **on-screen awareness**, and **app actions** that developers expose through App Intents **[C]**.

For developers, Apple also shipped the following, all aimed at **native** apps **[C]**:
- the Foundation Models `LanguageModel` protocol, so apps can plug in Claude, Gemini or any provider;
- Private Cloud Compute (PCC) access;
- agent-security guidance.

The audience is Apple's whole installed base. It is not aimed at self-hosters, and none of this is reachable from a web app **[I]**.

## 2. Pricing and gating

| Item | Status | Tag |
|---|---|---|
| Siri AI price | Free. Server-side features (Siri AI, Image Playground, AFM 3 Cloud in Shortcuts, developer PCC use) have **daily usage limits**. "Expanded access ... will be available for a fee in the future." No price yet. | [C] newsroom 2026-09-14 |
| Beta and waitlist | Labelled beta. At launch, some users were told they were on a **waiting list**. | [C] beta label, [R] Pogue 2026-09-17 |
| Languages | English only at launch (AU, CA, IE, IN, NZ, ZA, UK, US). French, Japanese, Korean, Portuguese and Spanish come in **iOS 27.2** (RC seeded 2026-10-19). | [C] newsroom, [R] MacRumors 2026-10-19 |
| EU | **Not available on iOS, iPadOS or watchOS in the EU.** Apple blames the DMA and gives "no timeline". EU users do get it on macOS and visionOS. HomeView (Oct) is not sold in the EU. | [C] newsroom 2026-06-08, 2026-10-13 |
| China | Siri AI and the new Apple Intelligence features are not available. A guide for a Qwen Siri extension on Mac appeared on 2026-08-08 and was pulled a day later. | [C] newsroom, [R] MacRumors 2026-08-10 |
| Age | Not available to users under 13. | [C] |
| Devices | Apple Intelligence devices: iPhone 15 Pro and later, M1+ iPad/Mac, Vision Pro, some Apple Watches. The custom Siri voice and better dictation need an iPhone 17 Pro or Air or newer. | [C] |
| Developer PCC | Free ("no cloud API cost") only for Small Business Program members with **under 2M first-time downloads** and a PCC entitlement. Past that, developers must migrate within 6 months. Daily limits apply. | [C] developer.apple.com/private-cloud-compute |
| Third-party models in apps | Billed per token by the provider (Anthropic, Google). Apple tells developers to use OAuth or token providers plus Keychain and never ship keys in the app. | [C] WWDC26 241/339 |

## 3. Architecture

- **Runs where.** A system orchestrator runs on-device and uses the **Spotlight semantic index** and the **App Toolbox**, both "entirely on device" **[C]**. Larger models run on PCC, which Apple has extended to **Google Cloud on NVIDIA hardware** ("Expanding PCC", 2026-06-08) **[C]/[R]**. The Apple Foundation Models were built "in collaboration with Google and its Gemini models" **[C]**.
- **Whose model.** Apple's AFM 3 (on-device and Cloud) **[C]**. iOS 27 code shows two hooks, neither open to third parties yet **[R]**:
  - **Model Delegation**: a third-party assistant appears as an "Ask …" Siri extension. Only the ChatGPT extension works.
  - **Model Manager Services**: a third-party model *replaces* the server planner and receives "Apple's native Siri planner prompt and tool definitions".
- **Memory model.** Personal context comes from the semantic index over Apple apps, plus third-party apps that adopt `IndexedEntity` **[C]**. The Siri app syncs conversation history through iCloud, with pinning and new chats **[C]**. Answers link to the source email, note or message **[R]** (Pogue; HN jjice).
- **Approvals model** (WWDC26 session 347) **[C]**:
  - **System-managed risk evaluation.** It combines static intent-schema metadata with dynamic state. High-risk calls ask the user; a decline means "the intent is never invoked". Destructive, data-exfiltrating and shared-content side effects count as riskier.
  - **Ownership.** `OwnershipProvidingEntity` marks shared or public entities. Private ones may skip confirmation (session 343).
  - **Authentication.** `authenticationPolicy` can only be overridden to be **stricter** (a weaker override is a build error), because "the agent may be reachable from the lock screen".
  - **In-app agents.** Foundation Models agents get `.onToolCall` (a deterministic pre-execution gate) and `.historyTransform` (spotlighting untrusted output with `<<UNTRUSTED>>` markers, or redaction).
- **Connectors.** App Intents schemas, `IntentValueQuery` structured search, interaction donations, and entity IDs on notifications, Now Playing and AlarmKit **[C]**. MCP appears only in **Xcode 27** (agents plus MCP plus ACP), not in Siri **[C]**.
- **Channels and surfaces.** Siri app, "Search or Ask" (which replaces Spotlight; swipe down or the Dynamic Island), side button, "Hey Siri", CarPlay, AirPods, Watch, HomePod mini 2, Apple TV and HomeView **[C]**. There is no Messages channel for agents. **Messages for Business** approved Poke on 2026-06-04 after "a couple of months", with AI labelling, live human support and Apple UI rules **[R]** (TechCrunch).
- **Scheduling and triggers.** Siri itself has no routines. Scheduling lives in **Shortcuts automations** **[C]**:
  - triggers on time, location, app, screenshot, keyboard, and a new **Notification-from-app trigger with keyword filter**;
  - **Describe a Shortcut** builds one from text;
  - **Use Model** (web-aware AFM);
  - **Storage**, global values synced through iCloud, which Apple suggests for things "for example an API key".
- **Multi-agent.** None user-facing. Developers get the Foundation Models agent loop (sessions 242/243/299) **[C]**.

## 4. Current feature list

| Feature | Date | Status | Tag |
|---|---|---|---|
| Siri AI announced (app actions, on-screen awareness, personal context, PCC) | 2026-06-08 | Announced | [C] |
| Foundation Models `LanguageModel` protocol; Anthropic and Google publish Swift packages; MLX and Core AI local models | 2026-06-08 | Shipped with SDK 27 | [C] |
| PCC for small developers (8K on-device / 32K PCC context per session 241) | 2026-06-08 | Shipped | [C] |
| Xcode 27 agents (Anthropic, Google, OpenAI) plus MCP plus Agent Client Protocol | 2026-06-08 | Shipped | [C] |
| Siri AI beta in iOS 27 (English); Siri app; Write with Siri; Visual Intelligence "Siri mode" in Camera | 2026-09-14 | Shipped (beta) | [C] |
| Describe a Shortcut; AFM 3 Cloud in Shortcuts (daily limits) | 2026-09-14 | Shipped | [C] |
| Third-party app actions: WhatsApp, Audible live; Outlook, Notability, Tripsy "coming soon" | 2026-09-14 | Partial | [C] |
| Siri Recap / Live Rewind (always-listening Watch) | late 2026 | Announced, beta later | [C] |
| Model Delegation / Model Manager hooks for third-party assistants | 2026-09-14 (code) | Not user-facing; entitlement closed | [R] |
| `fm` CLI on macOS 27 (`fm respond`, `fm serve` local endpoint) | 2026-06 / 2026-10-21 HN | Shipped | [C] session 241 names `fm`; [R] `fm serve` |
| Siri AI on HomePod mini 2 / Apple TV / HomeView (27.2 beta) | announced 2026-10-13 | Ships Oct 30 / Nov 13 | [C] |
| Siri AI in 5 more languages | iOS 27.2 RC 2026-10-19 | Expected by end of Oct | [R] |
| iWork "Intelligent Assistant" (Creator Studio, $12.99/mo) | 2026-10-22 | Beta | [R] |
| Home Screen web apps: any site opens as a web app (iOS 26); Declarative Web Push (iOS 18.4); Web Push for Home Screen apps (iOS 16.4) | 2025 / 2025-03 / 2023 | Shipped | [C] webkit.org |
| Safari 27: Service Worker static routing; **no new Web Push or web-app features** | 2026-09 | Shipped | [C] webkit.org/blog/18325 |

## 5. Last 30 days (2026-09-22 → 2026-10-22)

### What changed since research 11 §1.5

1. **"Siri AI (WWDC 2026-06-08)" has now actually shipped, as a beta.** It arrived on 2026-09-14 in iOS 27, English only, with a waitlist and daily server limits. It is excluded from EU iPhones, and that is now permanent for this cycle ("no timeline") **[C]**. Doc 11 read as if it were announced only.
2. **"Foundation Models can now call server models including Claude and Gemini" needs narrowing.** That holds **only inside native apps** that import the Anthropic or Google Swift packages, are billed per token, and use OAuth/Keychain **[C]**. Siri itself cannot be pointed at Claude. Code shows Model Delegation and Model Manager hooks, but Apple has not opened the entitlement. Only the ChatGPT "Ask …" extension works **[R]**. HN asked for exactly the self-hosted version: "let me point it to an OpenAI-compatible API endpoint ... like a Mac Mini running Hermes on my LAN" (HN 49696734). Apple has not delivered it.
3. **"No API lets third-party agents act inside Messages" still holds.** App Intents runs the other way: apps expose tools *to Siri*. Messages for Business remains a business-account, approval-gated path (Poke, June) **[C]/[R]**.
4. **Doc 11's implied iMessage path is now at risk.** That path was the local `chat.db` read plus AppleScript, which needs Full Disk Access. On **2026-10-02** Apple posted "Updates to Full Disk Access in macOS". It said FDA exposes "files, mail, messages, and even browsing history", and that "as AI agents become increasingly capable and autonomous, the risks ... will grow substantially". Apple will add controls requiring "very explicit user action". There is no version or date yet **[C]**. Expect chat.db bridges (OpenClaw, Claude Channels' iMessage) to get harder **[I]**.
5. **New since doc 11:** a real approvals architecture, and confirmation that PWAs gained nothing. Apple published a deterministic, schema-driven confirmation model for agent actions (§3). It is the closest big-platform analogue to OpenBots' side-effect classes **[C]**. Safari 27 added no Web Push or web-app capability **[C]**.

### Dated log

| Date | Event | Tag |
|---|---|---|
| 2026-09-22 | "I said no and Apple said yes" (dbushell): macOS 27 removed the Apple Intelligence off switch. HN 49797982, 886 points | [R] |
| 2026-09-21 | Apple support doc on restricting Apple Intelligence on Mac (HN 49790409). "Ask HN: Is it impossible to disable Siri on macOS 27?" | [C]/[R] |
| 2026-10-02 | Apple Developer: **Updates to Full Disk Access in macOS** (AI-agent rationale) | [C] |
| 2026-10-02 | $250M "Siri AI false advertising" settlement claims open ($25–95 per device for iPhone 15/16) | [R] |
| 2026-10-04 | RemoveMacAI (GitHub) reaches HN #1 (775 points). The Verge covers it on 10-05. "Pared" on 10-07; "Tell HN: Apple not letting removal of AI models ... outrageous" | [R] |
| 2026-10-13 | HomeView, HomePod mini 2 and Apple TV 4K announced with Siri AI (27.2 beta). HomeView not sold in the EU | [C] |
| 2026-10-14 | CNET claims Siri AI is coming to HomePod mini 1, then corrects it | [R] |
| 2026-10-15 | "Siri is so bad at everything" (Reddit), HN 50104465 (132 points) | [R] |
| 2026-10-16 | App Review Guidelines update (new 2.5.19 on hidden or dormant features; nothing agent-specific) | [C] |
| 2026-10-16 | heise: AI-assisted untethered jailbreak for iOS 27.0.1 on iPhone 18 Pro | [R] |
| 2026-10-19 | **iOS 27.2 RC**: Siri AI in FR/JA/KO/PT/ES; Call Context anniversaries | [R] |
| 2026-10-19 | Apple blocks compromised eMudhra certificates | [R] |
| 2026-10-21 | HN: macOS 27 `fm` CLI, an offline LLM callable from Terminal, with `fm serve` | [R] |
| 2026-10-22 | iWork Intelligent Assistant (beta, Creator Studio) | [R] |
| 2026-10-22 | Australian Federal Court orders the iPhone opened to rival app stores (Epic v Apple) | [R] |
| 2026-10-23 | iPhone Duo (foldable) launches. No new Siri features found | [R] |

**Not verified:** whether iOS 27.1 shipped as a separate release (27.0.1 exists; 27.2 is at RC). Any Siri or EU change after 2026-07-01 (FT reported "constructive" Cook–EU talks). Whether Anthropic has shipped a Siri extension. None was found.

## 6. What users love (cited)

- "It's a phone-changer ... It replaces most Google searches, most ChatGPT or Claude interactions." Each answer "is generally equipped with a link to the email, note, message, or other source." (David Pogue, 125 tests, 2026-09-17, pogueman.substack.com) **[R]**
- "handled context well. It allows you to see where it got the context from, which is great" (HN 49701162, jjice, 2026-09-14) **[R]**
- "Siri is definitely worth using now ... It can surprise you in good ways, but it isn't consistently good yet." (HN 49701276) **[R]**
- "it's hard to remember to even use it ... But when I do it can often shock me." (HN 49745231, MBCook) **[R]**
- On the swappable-model code: "a very clever platform play ... make models interchangeable" (HN 49695932). "Create a platform where app actions can be invoked with a permission model by any AI model" (HN 49696473) **[R]**

## 7. Why they churn / complaints (cited)

- **Reliability and latency:** "Play Powerwolf" returned "Power by Katy Perry" twice, and "15 seconds to add a reminder" (HN 50105040). Watch Siri: "Cannot set a timer because the Clock app is not installed" (HN 50104795). "it's terrible ... less responsive than ... my Series 8" (HN 50105117) **[R]**
- **No consent / can't turn it off:** "Apple had removed the 'no' switch" (dbushell, 2026-09-22). "please let me say 'no' and remove the models and kill the processes" (HN 49798461). "I wouldn't mind it being useless if only I could remove it" (HN 50105031). RemoveMacAI's 775 points show the demand **[R]**
- **Disk use:** about 12 GB of models on macOS (The Verge, 2026-10-05) **[R]**
- **EU exclusion:** "New Siri is not available in the EU ... I'll probably switch to Android" (HN 49701214) **[R]**
- **Device gating:** "disappointing to see the on-device models being limited to so few devices" (HN 48449616). "I wish they allowed iCloud subscribers with older hardware to use cloud-only Siri AI" (HN 49701260) **[R]**
- **Agent friction for developers:** "the new macOS 'privacy/security' measures ... are going to curb agentic workflows even more" (HN 49957430, on the FDA change) **[R]**
- **Trust in the history:** the $250M settlement over the never-shipped 2024 Siri (Reuters, 2026-05-05) **[R]**

## 8. Security incidents / trust issues

- **CVE-2026-20685:** path traversal in PCC's `darwin-init`. It allowed root file writes and redirected inference telemetry. Found through Apple's VRE; $150k bounty (Sentry, 2026-07-31) **[R]**, with the CVE assigned by Apple.
- **Expanded PCC on Google Cloud.** Matthew Green finds the details "a bit vague" and warns about private agents acting on "the raw data of your life" (2026-06-09) **[R]**. EFF (2026-09) notes "there's no immediate visual indication ... when data leaves the device" **[R]**.
- **Siri Recap.** The Watch is always listening. Condensed text goes to PCC, and Apple concedes that filtering "may not remove all sensitive information" (MacRumors, 2026-09-10) **[R]**.
- **Prompt injection.** Apple itself says "Solving indirect prompt injection is an active research area", and "it is the model which decides which intent to call" (WWDC26 347) **[C]**.
- **Ads.** Code suggests sponsored results inside Visual Intelligence (MacRumors, 2026-09-10) **[R]**.
- **Other:** an iOS 27.0.1 untethered jailbreak (heise, 2026-10-16) **[R]**. Old safety-filter extraction (2025-07) **[R]**.

## 9. Steal / skip / N/A

| Feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Stricter-only override of risk policy** (schema default sets the floor; weaker override is an error) | **Steal** | Maps directly onto the side-effect classes. An "Always allow" rule, Bot grant or catalog import can *tighten* a class but never loosen it below the class floor (financial = never). Cheap, approval-first, testable. |
| **Dynamic risk re-evaluation** (a "harmless" action whose free-text field can carry injected text gets confirmed based on state) | **Steal** (small) | When an action's arguments contain text that came from untrusted tool output (web, email, connector read), drop the "Always allow" shortcut and show the card. Same idea as Apple's timer `label` example. |
| **Lock-screen / auth gate for risky tools** | **Steal** | Phone approvals for destructive or outbound actions require device presence: a re-auth (passkey/WebAuthn) on the PWA before **Approve** on high-risk cards. Web Push taps can arrive from the lock screen. |
| **Spotlighting untrusted tool output** (`<<UNTRUSTED>>` wrapping) | Steal as a prompt convention only | Can't modify upstream CLIs, but Executor connector results can be wrapped before they reach the Bot. Treat it as probabilistic; approvals stay the real gate. |
| **Answers cite their source** (link to the email/note behind a personal-context answer) | **Steal** | The most-praised detail (Pogue, HN). When a Bot answers from MEMORY.md, USER.md, memory/*.md or a past chat, show a tappable source chip that opens that file or message. Calm and trust-building. |
| **Real "No"** (consent backlash, RemoveMacAI) | **Steal (principle)** | Every proactive OpenBots surface (Look ahead, proposals, push) needs a one-tap permanent off, not "maybe later". Already approval-first; make it explicit in Settings. |
| **Shortcuts as the iPhone integration path** ("Ask <Bot>" shortcut: Siri voice / Action Button → Get Contents of URL → OpenBots over the Tailscale remote with a scoped device token) | **Steal (later, small)** | The only way to put a self-hosted Bot behind Siri voice and the Action Button without a native app [I]. Ship a send-only token scope (create message; no approve, no read-back of memory) plus a shareable shortcut recipe. Apple's new Shortcuts **Storage** global values can hold the token, but they sync through iCloud, so the token must be narrow and revocable. A new endpoint is a network-exposure change and must go through the project's security review first. |
| **Shortcuts Notification trigger** (run an automation when an app's notification contains a keyword) | Investigate | Could chain OpenBots Web Push ("Routine done: …") into iPhone automations. Unverified whether Home Screen web-app notifications count as an "app" for this trigger [I]. |
| **Describe a Shortcut / routine from text** | Already have | Validates OpenBots' proposals-from-chat for Routines and "Describe a Bot". No change. |
| **Daily server limits, paid "expanded access" later** | Already have | Validates the 48-run/day cap plus weighted-token caps and the visible Raise-and-resume. |
| **Siri app: iCloud-synced history, pin, new chat** | Already have | Matches home chat, side chats and Fresh start. Nothing to copy. |
| **Model Delegation ("Ask Claude" inside Siri)** | Skip / N/A | Needs a native app and an Apple entitlement that isn't open. Revisit if Apple opens it under DMA pressure. |
| **Foundation Models `LanguageModel` protocol, PCC for developers** | N/A | Native-app only. OpenBots runs the owner's Claude Code/Codex CLI on their own host. Bridging would mean credential proxying, which breaks policy-safe-by-construction. |
| **App Intents / semantic index / on-screen awareness** | N/A (no native app) | A PWA can't register intents, index entities or annotate its screen. Siri AI can't see OpenBots except screenshot-style [I from EFF + session 343]. Revisit only if a native shell is ever built. |
| **Messages for Business** | Skip | Business account, months of approval, live human support, Apple UI rules (Poke). Built for a hosted company, not one owner. The owner's no-bridge stance stays. |
| **iMessage via chat.db + Full Disk Access** | Skip | Apple is tightening FDA explicitly over AI agents (2026-10-02). Building on it would be fragile and off-principle. |
| **`fm` CLI / `fm serve` local model** | N/A | OpenBots runs on the owner's Claude/Codex subscription. A 4–8K local model has no role in the agent loop. |
| **Siri Recap (always-listening wearable)** | Skip | Trust-negative and off-brand for calm, approval-first. |
| **Home Screen web app + Declarative Web Push** | Keep / verify | Already the phone loop. iOS 26+ opens any added site as a web app with no manifest required. Push still requires a Home Screen install (16.4+). Consider Declarative Web Push (18.4+) for reliable display without SW wake-ups [C]. Safari 27 brought nothing new, so there's no new constraint to absorb. |

### What this means for reaching iPhone users

- **The PWA stays the right bet** **[I]**. Apple added nothing to web apps in 27, but took nothing away either. iOS 26 made "Add to Home Screen" always produce a web app, and Web Push works for installed web apps **[C]**.
- **Siri, personal context and App Intents are closed to web apps.** That is the cost of having no native app. The low-cost bridge is **Shortcuts → HTTPS** (Siri phrase, Action Button, automations) **[I]**.
- **EU iPhones have no Siri AI.** So in the EU, OpenBots doesn't compete with a built-in assistant at all **[C]/[I]**.

## 10. Sources

Primary (Apple / WebKit):
- https://www.apple.com/newsroom/2026/09/major-updates-for-apples-software-platforms-are-now-available/ (2026-09-14)
- https://www.apple.com/newsroom/2026/09/siri-ai-a-profoundly-more-capable-and-personal-assistant-is-here/ (2026-09-14)
- https://www.apple.com/newsroom/2026/06/apple-introduces-siri-ai-a-profoundly-more-capable-and-personal-assistant/ (2026-06-08)
- https://www.apple.com/newsroom/2026/06/due-to-dma-siri-ai-delayed-in-eu-for-ios-27-and-ipados-27/ (2026-06-08)
- https://www.apple.com/in/newsroom/2026/06/apple-aids-app-development-with-new-intelligence-frameworks-and-advanced-tools/ (2026-06-08)
- https://www.apple.com/newsroom/2026/10/meet-apple-homeview-a-new-way-to-enjoy-entertainment-and-manage-the-home/ (2026-10-13)
- https://www.apple.com/apple-intelligence/ (footnotes)
- https://developer.apple.com/news/?id=p6zjojqw (Updates to Full Disk Access in macOS, 2026-10-02)
- https://developer.apple.com/news/?id=92th7e5i (App Review Guidelines, 2026-10-16)
- https://developer.apple.com/private-cloud-compute/
- https://developer.apple.com/videos/play/wwdc2026/241/ (What's new in Foundation Models)
- https://developer.apple.com/videos/play/wwdc2026/339/ (Bring an LLM provider to Foundation Models)
- https://developer.apple.com/videos/play/wwdc2026/343/ (Advanced App Intents for Siri and Apple Intelligence)
- https://developer.apple.com/videos/play/wwdc2026/347/ (Secure your app: mitigate risks to agentic features)
- https://developer.apple.com/videos/play/wwdc2026/310/ (What's new in Shortcuts)
- https://developer.apple.com/videos/play/wwdc2026/204/ (What's new in WebKit for Safari 27)
- https://developer.apple.com/videos/wwdc2026/ (session list)
- https://security.apple.com/blog/expanding-pcc/ (via HN 48453181; not fetched)
- https://webkit.org/blog/18325/webkit-features-for-safari-27-0/
- https://webkit.org/blog/17333/webkit-features-in-safari-26-0/
- https://webkit.org/blog/16574/webkit-features-in-safari-18-4/
- https://webkit.org/blog/18178/webkit-features-for-safari-26-6/

Press / blogs:
- https://www.macrumors.com/2026/09/14/siri-can-be-swapped-out-for-chatgpt-claude/
- https://www.macrumors.com/roundup/ios-27/
- https://www.macrumors.com/2026/10/19/apple-releases-ios-27-2-rc/
- https://www.macrumors.com/2026/10/22/iwork-apps-intelligent-assistant/
- https://www.macrumors.com/2026/10/14/homepod-mini-1-to-support-siri-ai-says-cnet/
- https://www.macrumors.com/2026/08/10/apple-posts-guide-for-connecting-siri-to-qwen-ai/
- https://www.macrumors.com/2026/09/10/apple-considering-ads-inside-visual-intelligence/
- https://www.macrumors.com/2026/09/10/apple-watch-siri-recap/
- https://www.macrumors.com/2026/10/22/apple-blocks-certificates-that-could-help-attackers/
- https://www.macrumors.com/2026/10/22/rival-app-stores-in-australia-ordered/
- https://9to5mac.com/2026/10/02/apple-says-its-tightening-macos-privacy-controls-amid-the-rise-of-ai-agents/
- https://techcrunch.com/2026/06/04/apple-approves-poke-as-the-first-ai-agent-on-its-messages-for-business-platform/
- https://pogueman.substack.com/p/125-tests-of-the-new-ai-siri (2026-09-17)
- https://dbushell.com/2026/09/22/apple-intelligence/
- https://blog.cryptographyengineering.com/2026/06/09/apples-siri-ai-or-more-shouting-into-the-void-about-private-agents/
- https://www.eff.org/deeplinks/2026/09/how-limit-what-apples-new-siri-ai-can-access-ios-27
- https://blog.sentry.security/beyond-prompt-injection-hacking-apples-private-cloud-compute/
- https://www.heise.de/en/news/Works-on-iPhone-18-Pro-AI-helps-create-untethered-jailbreak-for-iOS-27-0-1-11490907.html (title and date only)
- https://www.theverge.com/ai-artificial-intelligence/1004672/mac-delete-apple-intelligence-ai-tool (via HN)
- https://github.com/omlahore/RemoveMacAI (via HN)
- https://www.reuters.com/legal/litigation/apple-settles-lawsuit-over-late-siri-ai-features-250-million-2026-05-05/ (via HN)
- https://www.ft.com/content/807d25c3-f4ac-4402-b815-3aa91018237d (via HN; not fetched)

HN threads (news.ycombinator.com/item?id=…): 48449084, 49701004, 49695409, 49744549, 49797982, 49957116, 50104465, 49790409, 49786609, 49993338, 50185265, 48463024.
