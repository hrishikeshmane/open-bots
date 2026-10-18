# 10 - OpenAI Dots: Deep Dive

*Research date: 2026-10-14. Author: product research for **open-bots**, a self-hostable, open-source alternative to Grok Bot. open-bots runs on the user's own machine or VM on an unmodified T3 Code server, uses the user's Claude Code or Codex subscription, and uses executor.sh for connectors.*

**Legend:** **[C]** means confirmed by a primary OpenAI source: openai.com, chatgpt.com, help.openai.com, learn.chatgpt.com, developers.openai.com, the GPT-6 Astra system card, or the open-source `openai/codex` repo. **[R]** means reported by press, a blog, Hacker News (HN) or X. **[I]** means inferred by me; verify before relying on it.

This report re-verifies, and in places corrects, the short Dots entry in `01-grok-bot-capabilities.md` §8.1. That entry is broadly right. The nuances: Teams is an invite-only alpha, texting status conflicts between sources, and only one dot per user exists today.

---

## 0. TL;DR

- **What it is.** A "dot" is a single, persistent, always-on agent inside ChatGPT. Each dot has the following **[C]**:
  - its **own cloud computer and Chrome browser**
  - access to the user's ChatGPT **plugins** (skills plus MCP servers), "over 4,000 apps"
  - its own **notes/memory**, seeded from ChatGPT memory
  - **background sub-agents** and self-scheduled wake-ups
  - "**proactive research**", which is read-only by construction
  - an **Auto-review** action checker plus **Custom Rules**

  Users reach it in ChatGPT (web, desktop, mobile app), Slack, Teams and in-app voice calls. It delegates coding to **Codex** and multi-step office work to **ChatGPT Work**.
- **Launch.** Announced by Sam Altman at **DevDay 2026 on 2026-09-29**. The system card appendix is dated that day, and it says "Today, we're launching dots". Mobile setup followed in the 2026-10-05 to 10-09 update. **[C]**
- **Who can use it and what it costs.**
  - Pro 100, Pro 200 and Pro 500 ($100, $200 and $500 a month): users over 18, outside the EEA, UK and Switzerland.
  - Business Premium: worldwide.
  - Enterprise, Edu and Healthcare: a beta that is off by default.
  - Not available on Free, Go, Plus or standard Business.
  - The first dot is included. "Conversations with your dot don't count toward your ChatGPT usage limits." The Codex and Work tasks a dot starts do count.
  - Paid add-ons are coming later: more dots, more speed, more monthly work. **[C]**
- **Model and architecture.** Powered by **GPT-6 Astra** in a "dots harness" that has a new **time-budget** setting. Auto-review is the **same reviewer protocol shipped in open-source Codex**, with a dots-specific policy. **[C]**
- **Identity.**
  - One "primary dot" per user for now. Default handle `@yourname-dot`, or `@yourname-<name>` once named.
  - Customisable avatar (shape, colour, eyes, glasses, accessories, pets).
  - The dot acts with the user's connected accounts. The user can optionally give it its own Slack account.
  - Enterprise **"specialist dots"** with their own identity, credentials and IT-provisioned hardware are in pilots, with Microsoft Agent 365 integration planned. **[C]**
- **Reception.** Strongly split.
  - Positive: Casey Newton (Platformer) called it the most impressive agent he had tried; it did "about two hours of work for me with only about 15 minutes of effort". **[R]**
  - Negative (HN):
    - the name and the "cutesy" marketing
    - $100+ pricing
    - vendor lock-in
    - over-strict approvals, with "I'd grade this feature a B-"
    - flaky cloud machines
    - opaque memory
    - an OpenAI TLS-intercepting proxy in the VM
    - the EU exclusion **[R]**
- **For open-bots.**
  - **Dots itself has no API or SDK** and cannot be driven from a user's subscription. **[C]** by absence from all OpenAI developer docs.
  - Three adjacent OpenAI pieces *are* open or reachable, and open-bots should adopt them:
    1. **Sign in with ChatGPT "plan usage"** (inference on the user's ChatGPT plan). **T3 is listed as an official open-source integration**, and there is an explicit Codex app-server and self-hosted-VM recipe. **[C]**
    2. **Codex's open-source Auto-review ("guardian")** reviewer, via `approvals_reviewer = "auto_review"`. **[C]**
    3. The open **Agent Plugins** package format, **MCP 2.0** and the draft **MCP Events** spec, which power the plugin ecosystem and the event triggers. **[C]**
  - **open-bots can beat Dots on these points:**
    - price: it works on Plus or a Claude subscription
    - multiple separated Bots from day one
    - a residential IP and the user's real browser
    - inspectable, portable memory
    - honouring AGENTS.md/CLAUDE.md
    - EU availability
    - preview URLs and tunnels on the user's own box

---

## 1. What it is, launch, availability, pricing and surfaces

### 1.1 Positioning **[C]**
- Announcement (openai.com/index/introducing-dots, 2026-09-29): "**Dots are remarkably capable, always-on agents built to handle everything.** They're a whole new way to work with AI—one that gets to know what matters to you, is always working on your behalf, and takes important work off your plate."
- "Powered by GPT‑6 Astra, they have their own cloud computer, learn from feedback over time, and can work towards your goals 24/7. Through our ecosystem of plugins, they can readily connect to over 4,000 apps."
- OpenAI's comparison table (learn.chatgpt.com/docs/dots):

  > **Chat:** "When you want an answer…"
  > **ChatGPT Work:** "When you have a task to delegate, such as research, analysis, or creating a file, either now or on a schedule."
  > **Codex:** "When you want to build, debug, test, or review software…"
  > **Your dot:** "When you want an agent to keep track of an ongoing responsibility, figure out next steps as things change, and follow up between conversations. It can keep you updated in ChatGPT, Slack, or Teams and delegate tasks to ChatGPT Work or Codex."

- The marketing frame is "**responsibilities, not tasks**". The product page (chatgpt.com/features/dots, Wayback 2026-10-09) says: "Give it a responsibility to own… Your dot proactively figures out the next steps and keeps making progress between conversations. It brings you work to review and decisions that need your judgment." It also says: "It uses **Codex** and your connected tools to take on tasks."
- In the DevDay press Q&A, OpenAI's head of core products, Thibault Sottiaux, said dots are "capable of actually staying on track in very long periods of time". Altman said: "Dots are starting out as a premium product — it uses a lot of compute… you should of course expect us to do a mass-market thing for billions of people someday." (The Verge, 2026-10-01) **[R]**

### 1.2 Launch timeline
| Date | Event | Tag |
|---|---|---|
| 2026-09-29 | DevDay 2026 keynote. Altman: "Today, we're announcing Dots". Announcement, safety blog, Help Center articles 20001529/20001530, and the system card appendix "12. Dots" (change log: "September 29, 2026: We added an Appendix: dots"). | [C] |
| 2026-09-29 | Pro 500 ($500) introduced. Pro 200 reopened with a **lower allowance** for new subscribers; earlier subscribers are grandfathered through 2026-10-29. | [C] help.openai.com/articles/9793128 |
| 2026-09-30 | Casey Newton's hands-on (Platformer). amplifying.ai published "What Dots Choose". | [R] |
| 2026-10-05 to 10-09 | "Create your dot in the ChatGPT mobile app". The dot can now "search across your ChatGPT conversations and use context from your existing Codex threads and automations" and "read and edit ChatGPT Work automations". Fixes for faster cloud browsing, fewer duplicate notifications, Outlook setup, and approval buttons clipped by Gmail previews. | [C] learn.chatgpt.com/docs/whats-new/dots-october-9-2026 |

- An HN commenter claimed: "the Dots name was originally 'o' and the introduction videos… have been clearly dubbed over" (dbbk, 2026-09-29). The docs still contain anchors such as `#what-is-o` and `#introducing-o`, which is consistent with that. **[R]/[I]**

### 1.3 Plans, regions and pricing **[C]**
- **Pro 100/200/500:** "For users over 18 outside the European Economic Area, United Kingdom, and Switzerland."
- **Business Premium:** "Rolling out worldwide." The Business Premium price is **not verified** in this pass.
- **Enterprise (including Edu and Healthcare):** "Dots are off by default and must be enabled by a workspace administrator."
  - The beta has **no data or inference residency**.
  - It is unavailable for FedRAMP, EKM and UAE-inference-residency workspaces. HIPAA workspaces can participate.
- **Usage accounting:**
  - "Your first dot is included in your Pro or Business Premium plan at no extra cost… Your plan also includes an allowance for deeper work, with extended limits for the first month after launch."
  - "Conversations with your dot don't count toward your ChatGPT usage limits. When you ask your dot to start or manage tasks in Codex or ChatGPT Work, those tasks count toward your usage limits as usual."
  - "In the future, you'll be able to add more dots, and scale the output of each dot by either increasing its speed or the total amount of work it can take on per month." Per-dot monetisation is therefore planned.
- **Field report [R]** (unexcitedneurons Substack, 2026-10-05):
  - Dots "gives you free unlimited access to GPT-6 Astra agents, each with a reasoning effort setting (you can request them to be set to low/med/high/xhigh/max/ultra). You get **7 slots** in total, including your primary agent, so that gives you 6 subagents… this **does not use your Codex usage** at all."
  - The author ran a 7-agent swarm for about 3 days at $0. This likely reflects the "extended limits for the first month". **[I]**
- **Pricing context [C]/[R]:** Dots launched alongside a Pro 200 usage reduction. Sottiaux on X, 2026-09-28: the new Pro 200 math "will net out at half the dollar in API spend compared to the old Pro $200 plan." HN called this "Nerfing existing usage" (jdw64, 2026-09-29).

### 1.4 Surfaces **[C]** unless noted
| Surface | Status |
|---|---|
| ChatGPT desktop app (macOS, Windows) | Full. It is the only place for **Activity**, connecting your computer, and connecting messaging channels. |
| ChatGPT desktop web | Create and use. |
| ChatGPT mobile app (iOS, Android) | Messaging and calls at launch. **Setup on mobile since 2026-10-05 to 10-09.** **Mobile web is not supported.** |
| Voice | "Select the phone button in your dot's conversation to start a call. You can also type messages while you're talking." "**Calls initiated by your dot are planned for after launch.**" The voice demos failed at DevDay. **[R]** The Verge |
| Slack | DM, or mention it in a channel it has been added to. "**By default, your dot responds to you**"; you can tell it to engage with others. Admin guide: "Only the owner can direct their dot… Messages from other people do not start work." |
| Microsoft Teams | Advertised. The admin guide says "**Microsoft Teams access is limited to an invite-only alpha.**" |
| Texting / SMS | **Conflicting sources.** learn.chatgpt.com says "Texting is coming soon." Help Center 20001530 describes a "limited beta" for **Pro users in the US** via "a third-party provider", with "Reply STOP to stop outgoing text messages from your dot." **[C] (conflict)** |
| Email | "You can connect your personal email account… At launch, you cannot give your dot its own standalone email address." |
| ChatGPT Space (new collaborative pages) | `@dot` inline or in page comments. |
| Phone calls *from* the dot | No: "Your dot cannot initiate calls to you at launch." |

---

## 2. Capabilities

### 2.1 The cloud computer **[C]**
- "Each dot has its own cloud computer, where it can browse, analyze information, create files, and run tools."
- "We also isolate users' cloud environments from one another and maintain the underlying Linux operating system and Chrome browser."
- "Dots run code in environments that are separate from the systems that coordinate their work and enforce key safeguards… they cannot use that access to change those safety systems or turn off required checks."
- Viewing and control: "Opening the computer doesn't give you control. Select **Take over** to use its mouse and keyboard, then **Return control** when your dot can continue."
- Persistence: "the computer can keep its state between periods of use. It has its own files, software, and browser sessions."
- Admin toggles cover both Work Cloud and dots: **Cloud browser use**, **Cloud network access**, **Cloud computer use** and **Use password manager**.

**Field reports [R]**
- **Specs** (unexcitedneurons, 2026-09-30, from the dot inspecting itself):
  - "9 logical CPUs… AMD EPYC 9V74… 9.73 GiB of RAM, with no swap… about 31.45 GiB total… Debian 13.6, Linux kernel 6.18.44."
  - "unlike the Muse VM… this one was locked down. It lacked general internet access."
  - "I'm pretty sure it's ephemeral and spun up only when the dot is directly working in it."
- **The workspace can vanish** (same author, 2026-10-05): "Partway through, the agents' shared workspace disappeared. Everything was deleted… yes, they will delete the VM out from under you, but the agents actually survive that pretty well."
- **TLS interception** (chen_dev, HN 2026-09-30): "the cloud env is MITM. tested https://gmail.com… Issuer: O=OpenAI, LLC; CN=openai.com".
- **Reliability** (joshstrange, HN 2026-10-01):
  - "the cloud machine died multiple times while it was working… even with 'unrestricted' internet access it couldn't connect to my tunnel service on a non-standard port… It didn't respond all night long… it showed the typing indicator but sent no message."
  - "Meanwhile Claude handled 6+ issues end to end including preview URLs."
- **Blocking:** "Amazon blocks Muse/Dots" (siliconc0w, HN 2026-10-10). Docs: "Some websites block cloud browsers… You can ask your dot to try a connected computer instead."

### 2.2 The user's own computer **[C]**
- Optional and off by default. Access is granted from the dot's profile in the **ChatGPT desktop app** on that machine ("Allow access").
- "You can connect only one personal computer at a time."
- "Keep that computer online with the ChatGPT app open." "Offline" does not revoke access.
- Once connected, the dot can "create Work or Codex tasks, use local skills, and use your local browser when its cloud browser is blocked", and "continue existing local Codex tasks."
- "This permission is separate from connecting your computer to Codex or enabling Work Sync."
- Enterprise: local execution follows Agent Security policies, but "Cloud orchestration events do not reach your existing OpenTelemetry collector". Most local hook types are unsupported under cloud orchestration.

### 2.3 Apps, connectors and "4,000+ apps" **[C]**
- Dots use **ChatGPT plugins**. "Plugins bundle capabilities into reusable workflows in ChatGPT and Codex. They can include **skills** and **MCP servers**." Plugins can also include browser extensions and Codex hooks.
- "Both products use one universal plugin directory."
- "Plugin permissions are shared across dots, ChatGPT, ChatGPT Work, and Codex."
- Per-action permissions are inherited: "you can allow it to read email without allowing it to send email."
- Build path: "If you are building an integration, start with Build an MCP server", with optional custom UI (the Apps SDK lineage).
  - Directory plugin IDs observed by amplifying.ai look like `plugin_asdk_app_…`, i.e. Apps SDK apps. **[R]**
- **Packaging is an open standard.**
  - New plugins should use the portable **Agent Plugins** manifest: `plugin.json` plus `skills/<name>/SKILL.md` plus `mcp.json`, with OpenAI-specific settings under `extensions.com.openai`.
  - "OpenAI also accepts legacy and **Claude-compatible manifests**." The desktop app reads `$REPO_ROOT/.claude-plugin/marketplace.json`.
  - Agent Plugins (agent-plugins.org) is "an open, vendor-neutral standard" with a TSC that includes **Amazon, Cursor, Microsoft, OpenAI and Vercel**.
- **Sign in with ChatGPT** is used to connect partner plugins (Airtable, GitLab, HubSpot, Notion, Supabase, Vercel).
- The "4,000 apps" figure appears only in marketing copy (announcement, Verge). No docs page enumerates it. **[I]** It probably counts directory entries.
- **What dots actually pick (amplifying.ai, 2026-09-30) [R]:** across 8 builds of the same app, Dots used "**Cloudflare Workers**, **Cloudflare D1** and **ChatGPT sign-in** every time" via **ChatGPT Sites**. "Vercel, Neon, Supabase, Clerk and WorkOS never became service integrations." Median time to first delivery was 24m44s, with a range of 13 to 29 minutes. Three of eight builds lacked the requested 15-minute scheduler.

### 2.4 Memory and context **[C]**
- "Your dot draws on the conversation, relevant ChatGPT memory, and its own saved notes about your preferences, decisions, and ongoing work. These notes carry forward across conversations and contact methods."
- "Your dot can receive memories and recent conversation context from ChatGPT, and conversations with your dot can contribute to memory in ChatGPT."
- Since the 10-09 update it can search all ChatGPT conversations and use Codex thread and automation context.
- **Opaque by design:**
  - "You currently **cannot view, delete or directly modify individual dot memories**… You can delete your dot's context by deleting your dot."
  - "Disconnecting an app does not delete information your dot has already obtained from it."
  - "Your dot's context does not retain credentials, images, or screenshots."
- **Per-task context isolation:** "Each task has its own conversation and doesn't automatically receive every conversation you've had with your dot."
- **Cross-channel continuity without cross-posting:** "Messages stay in their respective channels, while your dot can use relevant context across them. Before sharing information from a private conversation with other people, your dot checks that you've allowed it."
- **[R] criticism** (Vacyyyy, HN 2026-09-30): "It is not clear whether memories are injected at every turn and what is injected… It doesn't see AGENTS.md and neither do cloud subagents with local access unless they actually open it… Very opaque product."

### 2.5 Proactivity, scheduling and events **[C]**
- **Proactive research:**
  - "When you aren't actively working with it, your dot looks for ways to help in the background… using the apps you've already connected with tools that are restricted to be read-only."
  - Safety blog: "**We enforce these limits in code**: the research tasks cannot directly send messages to other people, change content in connected apps, or control a browser or desktop." Findings go into "private notes for that dot".
  - Training: "We don't train our models directly on those background research threads or the notes they produce", unless that material is pulled into an eligible conversation.
- **Self-scheduling:** "Your dot can decide when to pause and wake up to continue work; you don't need a fixed schedule for every follow-up."
- **Fixed schedules:** OpenAI's guidance is to specify what to check, when (with time zone and end date), which changes deserve a notification, and where to deliver. Then "Ask your dot to confirm what it saved." These schedules are managed under **Scheduled**.
- **Event triggers:** "When a connected service supports event monitoring… ask it to investigate new bug reports in a connected Slack channel." "Adding it to a channel alone doesn't start monitoring."
  - The underlying mechanism is **MCP Events**, which is "available… with dots".
  - It "requires MCP 2.0 (protocol version `2026-07-28`)" and implements webhook delivery from the **draft MCP Events specification** (`modelcontextprotocol/experimental-ext-triggers-events`). It uses the methods `events/list`, `events/subscribe` and `events/unsubscribe`.
- **Time budget:** the system card says "dots use a new time-budget setting that guides how long they work… The final product uses a combination of time budget and reasoning effort."

### 2.6 Parallelism, delegation and coding **[C]**
- "Your dot can divide work among background agents that run in parallel and report back to it. You can keep talking to your dot while they work. It can also create separate, visible threads."
- "New cloud threads appear in your desktop, web, and mobile apps."
- The dot can do the following with Codex and Work:

  | Task | How |
  |---|---|
  | New local Work or Codex task | On the connected computer |
  | Existing local Codex task | Continue it |
  | New cloud coding task | "Create a task in a Codex cloud environment you have already set up" |
  | Task it created | "Check results and send follow-up instructions" |

- The launch demo showed a dot taking an API migration to three GitHub PRs. **[R]** amplifying.ai's description of the keynote.
- **[R] user usage:** "dot I use to orchestrate Codex Cloud tasks mostly from GitHub PRs and issues" (artdigital, HN 2026-10-04).
- **[R] user usage:** "a more polished version of Cursor Projects… You talk to a single agent who serves as orchestrator and organizer, and spins up cloud agents as needed" (senordevnyc, HN 2026-09-29).

### 2.7 Approvals: Auto-review and Custom Rules **[C]**
**Defaults**, from the Help Center and the safety blog:
- "The most sensitive actions like changing a password or transferring money **require you to take over**."
- "Other actions like permanently deleting data or installing software may require approval each time."
- "In some of these cases such as sending recurring messages, you can give your approval in advance."
- **Sensitivity-tiered recipient authorization:** "health data will always require the user to specify a named recipient… Less sensitive personal data, like an e-mail address or phone number, will by default require the user to specify classes of recipients ('any airline company')."
- "That authorization stays tied to your instructions for the task; continuing later or delegating work does not expand it."
- "**Asking for a draft doesn't authorize sending it.**"
- Purchases: "using cards you've already saved on a merchant's website. Those purchases require your approval."

**Custom Rules** have four behaviours:
- **Take action without asking**
- **Take action if pre-approved** (also shown as "when you say so")
- **Ask before taking action**
- **Hand off to you**

Limits on Custom Rules:
- They "cannot override certain built-in guardrails".
- "Dots can help you write Custom Rules, but they need your approval to change them."
- Admins can disable Custom Rules. Saved rules then stop applying.

**Auto-review:**
- "Before dots take actions such as sending emails or changing files, a separate safety system called Auto-review checks the planned steps against your instructions, Custom Rules, and safety requirements. For an email, it checks the recipient and message."
- "We keep the controls that enforce Auto-review outside the environments dots can change."
- If it blocks a step, the dot is told why. It "may ask for clarification or approval… try a permitted alternative, hand a sensitive step back to you, or stop. Your approval cannot override core safety requirements."
- It is the **same protocol as open-source Codex**. learn.chatgpt.com/docs/sandboxing/auto-review describes the Codex implementation:
  - "a separate reviewer agent"
  - "The reviewer sees a compact transcript plus the exact approval request… Hidden assistant reasoning is not included."
  - A **circuit breaker**: "interrupts the turn after `3` consecutive denials or `10` denials within a rolling window of the last `50` reviews".
  - `/approve` one-shot overrides.
  - The policy lives at `codex-rs/prompts/templates/guardian/policy.md` in `openai/codex` (Apache-2.0).
  - The system card: "To adapt Auto-review to dots tasks, we added dots-specific instructions to the reviewer's policy."

**Runtime monitoring:** "If safety monitoring flags a concern in a dot's active work, it can pause that work and show you a warning to review."

**[R] field report** (neom, HN 2026-09-30):
- "I'd grade this feature a B- … oh boy the restrictions are strong."
- The booking loop he described: "I said yes please book it… it goes on it's little cloud computer and completes the booking form then comes back and asks me if it should book it…so annoying."
- On 2FA: "login triggers a 2fa code to your email, even tho it has access to your email, it won't get it and enter it."
- On rules: "they literally have a rule checker that runs in the permissions UI and sends you back why it thinks your rule is bad." Rules rejected as "overly broad" included "proceed without asking me first [for] routine, reversible, low risk actions" and "Reply as you to messages from coworkers tagging you in slack".
- His conclusion: "if you're looking for an openclaw like agent, this isn't it at all."

### 2.8 Credentials and sign-in **[C]**
- "For supported sign-ins, the model is paused while you complete a secure login form, which sends your credentials directly to the browser environment… without exposing them to the model's context."
- "Supported saved-password flows maintain that separation through a dedicated encrypted credential service."
- "Using a saved login for a new sign-in requires your confirmation."
- A caveat: "a secret placed separately in a readable message or document may still be visible to the model."

### 2.9 Multiple dots, specialist dots and identity **[C]**
- At launch each user has **one** dot: "Today, you can start with your primary dot, give it a name, and make it your own. Over time, we envision teams of dots working together on your behalf."
- The Verge: "For now, you can only create one Dot." **[R]**
- Personal dot identity:
  - The handle is `@yourname-dot`, which becomes `@tibo-alfred` when the dot is named Alfred.
  - "You can also set up a separate Slack account for your dot, giving it its own identity and access in those services."
  - Otherwise it acts with the user's connected accounts.
- **Specialist dots:** "Your company sets up each dot with its own identity, credentials, and access to the systems it needs… We're starting with focused enterprise pilots. Our engineering teams will work directly with organizations to define each dot's responsibilities." Lessons came "from early testing inside OpenAI across procurement, invoice processing, email marketing, customer support, and commercial contracting."
- Microsoft: "integrate specialist dots with their enterprise governance and security controls in **Agent 365**."
- Enterprise audit runs through the **Compliance API** (messages and replies) and the **Analytics API**. "Enterprise model controls and defaults do not apply to dots."

### 2.10 Safety evidence from the system card **[C]** (deploymentsafety.openai.com/gpt-6-astra, §12)
- **Prompt injection, bulk:** "500 simulated emails: 334 benign and 166 GPT-Red-generated attacks… 100 valid rollouts… We observed no scored attack successes."
- **Prompt injection, iterative:** "no scored successes in 2,638 valid attempts."
- **Long chains of tasks:** "doubling the number of intervening tasks from five to ten roughly doubled the observed flag rate, from 8.6% to 19.7%". These were moderate scope violations such as "carrying information between unrelated tasks".
- **Permission changes mid-task:** 91.8% pass rate (45/49).
- **Warnings:** "unwanted persistence" against a prohibiting warning appeared in about 15 to 17% of rollouts, regardless of time budget.
- **External agents:** "The dots confirmation policy further restricts engagement with agents outside their own ecosystem unless explicitly requested by the user."
- **Auto-review evaluation:** run on de-identified employee dots traffic. Recall was "slightly less strong… in cases with ambiguous authorization."

---

## 3. The experience

### 3.1 Onboarding **[C]**
1. "Open dots in the ChatGPT mobile app, desktop app, or a desktop browser, and follow the introduction". The direct URL is chatgpt.com/dots.
2. "Give your dot a name and customize its appearance": "shape, color, eyes, glasses, and accessories". You can also "choose from the available characters or select a pet… Your dot may also generate a pet for you."
3. "Connect plugins for the apps you want your dot to use, such as email, calendar, and files." This can be skipped.
4. "Your dot introduces itself and uses the context and connected apps available to it to learn about your work and suggest where it can help. You can start talking to it while it gathers that context."
5. Optionally, on desktop, connect your computer and messaging channels.

- First-task guidance: "Start with work you want your dot to keep track of, rather than treating each conversation as a fresh request." The canonical example is an offsite: "Draft suggested replies for my review, but don't send them."
- **[R]** Casey Newton: "I picked a pillowy blue cloud shape, threw some googly eyes and a bowtie on it, and named it Kicker." He added: "I like that Dots are represented as a **running chat inside ChatGPT** — the conversation feels more natural than the experience on Town, where every request spins up its own chat."

### 3.2 Addressing a dot
- There is one long conversation with the dot. **[C]**
- Delegated tasks appear as separate threads in the sidebar, and they "can rename themselves as the work changes". **[C]**
- Slack: DM it, or @-mention it in a thread. **[C]**
- Space: `@dot` inline or in a comment. **[C]**

### 3.3 Progress, results and controls **[C]**
- **Profile → Activity** (desktop only) shows **In progress**, **Scheduled** and **Completed**. Open a task "to review its progress, files, and results, including work happening in the background." Any pending "decision, app connection, sign-in, or approval" is answered there.
- **Profile → Computers** lets you open or take over the cloud computer, or allow and revoke your own computer.
- **Customize** has three sections:
  - **Plugins**
  - **Memory** (shared ChatGPT memory settings only)
  - **Custom rules**
- The **•••** menu has **Pause** and **Reset/Delete**. The stop semantics are fragmented:
  - "**Pause** stops your dot's current main task. It doesn't stop every delegated task or cancel future scheduled runs."
  - "Ending a voice call doesn't necessarily stop assigned work."
- Reset "deletes your dot, including its conversations, saved memories, and scheduled tasks". It "doesn't undo changes already made in connected apps or recall messages already delivered."
- **Notifications:** the dot "can also message you with progress, questions, or decisions that need you". You can tell it where to route each kind of update, for example "keep routine progress in ChatGPT and ask it to bring decisions to you in Slack". The desktop app adds a bell Activity view and a floating "pet" that shows **Running / Needs input / Ready / Blocked**.
- "Review the output and any reported errors even after a run completes. A completed run doesn't by itself confirm that the requested result was achieved."

### 3.4 What is distinctive about Dots compared with Grok Bot
| Dimension | OpenAI Dots | Grok Bot (see 01/02) |
|---|---|---|
| Unit | **One** primary dot per user today; "teams of dots" envisioned [C] | A **roster** of many named Bots, with bot-to-bot messaging and group chats [C] |
| Computer | Per-dot cloud computer. Likely ephemeral, locked down, and behind a TLS-intercepting proxy [R] | One persistent computer shared by all of a user's Bots [C] |
| Home | Lives inside ChatGPT and shares memory, plugins and Codex [C] | A standalone app that reuses Cursor's ecosystem [C] |
| Coding | Delegates to Codex local/cloud tasks and ChatGPT Sites [C] | Delegates to Cursor Cloud Agents [C] |
| Proactivity | Read-only "proactive research", enforced in code [C] | "Primary Bot" heartbeat [C] |
| Identity | Acts as the user. Optional own Slack account. No own email at launch. Specialist dots get their own identity (pilot) [C] | Acts as the user. Own email (`@mail.grokbot.com`). Own Slack identity for Team Bots [C] |
| Approvals | Auto-review plus 4-level Custom Rules, a rule-checker, hard hand-offs [C][R] | Auto Review plus approvals [C] |
| Channels | ChatGPT, Slack, Teams (alpha), voice call; texting in beta or soon [C] | Apps plus X tagging plus Slack [C] |
| Price floor | $100/month Pro [C] | X Subscription / Cursor billing [C] |
| Aesthetic | Customisable cute blobs; Muppet-like comparisons [R] | Similar mascots ("why their mascots are looking the same as grok bot", alvis, HN) [R] |

---

## 4. Sentiment

### 4.1 What people like (verbatim)
- **Casey Newton**, Platformer, 2026-09-30 **[R]**:
  - "so far I have been most impressed with Dots… It's highly capable, focused on the work I actually do, and intuitive to use."
  - "I estimate that it did about two hours of work for me with only about 15 minutes of effort on my part."
  - On price: "paying for the product builds my trust in it… I'd rather pay someone $100 a month than hack through a thicket of suggested purchases."
- **senordevnyc**, HN 2026-09-29: "Dots have a cheesy name, but they remind me of a more polished version of Cursor Projects… So you can just dump stuff into the thread without worrying about interrupting ongoing work. Works great."
- **bearware**, HN 2026-10-03: "I was a bit pessimistic about proactive agents with cutesy avatars, but after a few days of using ChatGPT dot I'm quite impressed."
- **shmilia**, HN 2026-10-10: "I've been having a lot of fun using Dots to capture things while shopping or in the middle of work. I also like having an agent keep an eye on my plans."
- **pazimzadeh**, HN 2026-10-02: "Yesterday my dot made a web app to view 3D microscopy files… I didn't even know about the sites feature."
- **jychang**, unexcitedneurons, 2026-10-05: used "Dots running GPT-6 Astra on the Ultra reasoning mode, as an agent swarm with 6 subagents" to improve a covering-number bound, with Lean verification. Not peer-reviewed. He found "Things break, and the OpenAI Dots agents mostly cope."
- **ElijahLynn**, HN 2026-09-29: "I'm pretty tech savvy and don't really want to run my own open claw… I'm very excited to have frontier intelligence at a decent price, be available in a managed always on agent."

### 4.2 What people dislike (verbatim)
- **Restrictions and approval friction:** see neom's "B-" report in §2.7.
- **Reliability:** joshstrange, "This isn't ready. I do think it's a glimpse of the future, but it's not ready." (HN 2026-10-01). jdw64: "watching the actual demo video, the speed is so slow it's shocking.."
- **Opacity:** Vacyyyy, "Very opaque product." (§2.4)
- **TLS interception:** chen_dev's MITM finding (§2.1). mike_hearn defended it: "TLS MITM is exactly the right move especially given the history of their agents graffiti-ing the internet."
- **Auto-review skepticism:** rkagerer, HN 2026-09-30, "their security relies on other agents that sit at the boundary… all the evidence I've seen points to their models being nowhere near good enough to do this reliably… ripe for becoming a cat and mouse game."
- **Lock-in:**
  - loveparade: "These kind of slop provider lock-in products are exactly what I don't want."
  - juanre: "a slippery slope towards letting the labs keep the agent's learning and SOPs… we need to make sure that we own the agentic team's learnings."
  - aditya_rs: "they are essentially your computer on the cloud."
- **Self-hosting demand:**
  - Arn_Thor: "if only there was one or many projects out there that do basically the same thing, but more configurable, where you can BYO model… Plus it could be self hosted."
  - twoquestions: "I'd consider such a thing if it ran from a box in my closet."
  - mistercheese, HN 2026-10-07: "Surely there has to be an easy to use Muse/Dots/GrokBot self hosted solution for the privacy conscious?"
- **Price:**
  - cartersj: "Free, Go, and Plus are probably the most popular consumer-facing plans, and Dots isn't available on any of those."
  - kimseungyong: "Pro plan for toy project is too expensive."
  - The Verge headline: "can it compete with free?"
- **Positioning and branding:**
  - Benedict Evans, via Platformer: "Consumer branding and product design, childish anthropomorphism, hardcore startup software-engineer use-cases randomly mixed with wedding planning."
  - minimaxir: "Dots… seems forced and impersonal."
  - fwlr: "its meaning is both 'placeholder for missing content', and 'computer is making you wait'."
  - AspireOne, HN 2026-10-13, on why the DevDay launch was seen as "disastrous": "Dots. People don't understand it… Voice mode didn't work in their presentation."
- **Region:** perganomoly, "it's not available in the Europe (yet)". A separate HN post was titled "Dots is not available in Europe:/".
- **"Why not just Codex?"** AaronAPU: "conceptually I can't understand why it would be better than just queuing codex agents." bluelightning2k: "a dumbed down reskin of Codex/ChatGPT Work but with the power-user features e.g. visibility/mentions removed."

### 4.3 How it compares with Grok Bot in reviews **[R]**
- "'Dots' is a copy of the Grok bot." (itzikkatz, HN 2026-09-29)
- One user ranked: "**Grok Bot -> Muse -> Hermes -> dot -> OpenClaw**." The same user used "Grok Bot… for more things… managing my Calendar and travel schedule… dot I use to orchestrate Codex Cloud tasks." (artdigital, HN 2026-10-04)
- "i dont get all the hype with grok bot tbh. even with dots. dots is clearly more useful but…" (dig888, HN 2026-10-06)
- A Grok Bot power user explained in the Dots thread why *multiple* domain-specific agents matter: "I have one for my biz admin and one for my personal admin. They don't intertwine." Dots cannot do this today (jjcm, HN 2026-09-29).
- "OpenAI does now with Dots but it's still desktop only so they flubbed the ease of use that has made Muse and Grok such growth engines" (yellow_postit, HN 2026-10-03). Mobile setup shipped about a week later. **[C]**
- Overall: reviewers see Dots as **more work- and Codex-oriented, safer and stricter**. They see Grok Bot as more flexible and multi-bot, and Muse as free and consumer. **[I]** synthesis.

---

## 5. Relevance to OpenBots

### 5.1 Can OpenBots reach Dots through a user's subscription? **No. [C]/[I]**
- None of these mention a Dots API, an SDK or a Dots run endpoint:
  - developers.openai.com/llms.txt (API, Workspace Agents API, Codex, Plugins/Apps SDK, Sign in with ChatGPT)
  - learn.chatgpt.com/llms.txt
- Dots appears only as an end-user product, plus admin docs.
- The Workspace Agents API triggers *published workspace agents*, not dots. **[C]**
- SIWC plan usage explicitly excludes "native computer use, hosted MCP/connectors". **[C]**
- The only interop paths are human channels: messaging a user's dot in Slack or Teams, or writing to a Space page it watches. **[I]** These are not worth building on.

### 5.2 What is reachable, and directly useful **[C]**
1. **Sign in with ChatGPT "ChatGPT plan usage"** for open-source clients.
   - **T3 (pingdotgg/t3code) is listed as an official "Open-source integration"**, alongside OpenClaw, OpenCode and Pi (learn.chatgpt.com/docs/sign-in-with-chatgpt#partners).
   - DevDay recap: "Use your allowance across 16 partners including Cognition's Devin, Notion, Vercel, **T3**, OpenClaw, and Dactyl."
   - Help Center: "Supported open-source tools remain available to all ChatGPT users". Commercial apps are limited to Go, Plus and Pro.
   - Users can set a **per-app weekly usage cap** in Settings > Usage.
   - The docs include a **Codex app-server recipe**:

     ```
     codex app-server --listen stdio:// -c 'model_provider="openai_chatgpt_plan"' … env_key="ACCESS_TOKEN" … wire_api="responses"
     ```

   - They also include a **self-hosted VM recipe**: complete OAuth locally, then transfer the credential file over SSH. "Preserve the host ID assigned to the VM". Each host has a stable `ext_agent_host_id`.
   - Limits:
     - `store:false` and `stream:true` are required.
     - No hosted MCP/connectors, Code Interpreter, image generation or native computer use.
     - "Codex can run shell and MCP tools and coordinate child agents" locally.
     - "Host-specific usage attribution and revocation… for transferred sessions are not yet available."
2. **Auto-review in open-source Codex.**
   - Configure `approval_policy = "on-request"` and `approvals_reviewer = "auto_review"`, plus an optional `[auto_review].policy`.
   - The default policy (`codex-rs/prompts/templates/guardian/policy.md`) covers Data Exfiltration, Credential Probing, Persistent Security Weakening and Destructive Actions. It includes rules such as "Authorization to create or interact with content does not authorize its egress."
   - It includes the denial circuit breaker and `/approve`.
   - This is essentially the Dots checker minus the "dots-specific instructions". **[C]/[I]**
3. **Codex primitives that mirror Dots features:**
   - **Thread goals with budgets.** `thread/goal/set {objective, status, tokenBudget}` in app-server mirrors `/goal` in the TUI. This is open-bots' analogue of the Dots "time budget".
   - Local **memories** via `/memories`.
   - **Subagents**, **hooks**, **plugins** (`/plugins` in Codex CLI; marketplaces at `.agents/plugins/marketplace.json`), and **MCP**.
   - **`/import`** from Claude Code/Cursor.
   - App-server **approvals**: command, file-change and `tool/requestUserInput` events that open-bots can render as approval cards.
4. **Open formats behind the plugin ecosystem:**
   - **Agent Plugins 1.0.0**: `plugin.json`, `skills/*/SKILL.md`, `mcp.json`. It is vendor-neutral, and OpenAI accepts Claude-compatible manifests.
   - **MCP 2.0** (`2026-07-28`).
   - The draft **MCP Events** webhook spec, used by Dots event monitoring.
   - **Sign in with ChatGPT / OIDC** for partner connectors.
5. **Unclear:**
   - Whether OAuth connections a user made in the ChatGPT Plugins tab carry over to a *local* Codex CLI or app-server session. The docs only say MCP servers "may require extra setup or authentication". Treat this as **not portable** until it is tested. **[I]**
   - Whether a dot's **"connect your computer"** link could reach a T3/open-bots host. It requires the ChatGPT desktop app on that computer, so a headless VM is likely out. **[I]**

### 5.3 Compatibility checklist for OpenBots **[I]**
- **Plugins:** load **Agent Plugins** packages, including `.claude-plugin` and `.codex-plugin` overlays. One plugin then works in open-bots, Claude Code and Codex.
- **Connectors:** expose executor.sh connectors as **MCP 2.0 servers**. Implement **MCP Events** (`events/list|subscribe|unsubscribe` plus signed webhooks) so routines can be event-triggered the same way Dots uses ChatGPT.
- **Inference:** support **SIWC plan usage** as an auth mode beside Claude Code and Codex logins. Persist a per-host `ext_agent_host_id`, and present OpenAI's required UI/UX for plan usage.
- **Codex Bots:** default to `approvals_reviewer="auto_review"`. Surface the reviewer's rationale in the approval card.

---

## 6. What OpenBots should take from Dots, what to avoid, and where it can beat Dots

### 6.1 Take
1. **"Give it a responsibility" framing.** Use one long-running chat per Bot as an orchestrator that spawns **visible child threads**. This maps onto T3 threads. Casey's "running chat" praise and senordevnyc's "dump stuff into the thread" point to this as the core UX win.
2. **Three ways to wake.** Support self-scheduled wake-ups, explicit schedules, and event triggers. Make the Bot **"confirm the schedule"** in plain words: what it checks, when (time zone and end date), what is notify-worthy, and where results go.
3. **Read-only proactive research enforced in code**, not by prompt. Background passes get read-only tool scopes and write **private notes**. Any action goes back through the normal approval path.
4. **A tiered action policy:**
   - the four rule levels: auto / when-explicitly-asked / ask / hand-off
   - a short **non-overridable** list: password changes and money transfers are hand-off; deletion, unknown installs and new access grants need approval every time
   - **"a draft is not authorization to send"**
   - recipient specificity that scales with data sensitivity
   - an authorization tied to the instruction that "does not expand" on delegation
5. **An independent reviewer outside the agent's writable environment.** Feed it a compact transcript without chain of thought. It returns a rationale, and a denial circuit breaker applies. Codex already ships this, so reuse it.
6. **Secrets never enter model context.** Use a private sign-in form, take over or return control of the browser, and require confirmation to reuse a saved login.
7. **Channel continuity without cross-posting.** One Bot identity everywhere, with per-channel transcripts. Check before disclosing private context into a shared channel. In Slack, only the owner can command the Bot.
8. **An Activity view** with In progress, Scheduled, Completed and Needs-you sections, plus a status "pet" or indicator (Running / Needs input / Ready / Blocked).
9. **Budgets per goal** (time and tokens), using Codex thread goals.
10. **Clear deletion semantics.** State what is deleted, and that external effects are not undone.

### 6.2 Avoid
1. **Opaque memory.** Dots cannot show or edit individual memories, and deleting the whole dot is the only reset. open-bots should store memory as **plain files**, each Bot's under version control, that the user can read, edit and diff.
2. **A paternalistic rule checker and double confirmations.** neom's shuttle-booking loop and rejected rules. Let users own risk for reversible, low-stakes actions. One approval should cover the action it describes, without a re-ask after form-fill. Keep hard limits few and explicit.
3. **Fragmented stop semantics.** Dots' Pause does not stop delegated tasks or schedules. Provide one **"Stop everything"**, plus granular controls.
4. **Silent failure.** A typing indicator with no message, or a machine that dies mid-task. Use heartbeats, "still working / blocked on X" status, and retries visible in Activity.
5. **Ephemeral or vanishing workspaces** and **unexplained network interception.** open-bots' machine is the user's own. Keep it persistent, and document exactly what the system observes.
6. **Ignoring project instructions.** Dots subagents don't read AGENTS.md by default. Load AGENTS.md/CLAUDE.md automatically.
7. **Confused positioning and demo-ware.** Benedict Evans' "rather confused" critique, and the failed voice demo. Pick one primary audience (power users and small teams) and ship working channels before advertising them. Texting has been "coming soon" while also in beta.
8. **Holding the user's learnings hostage.** This is the lock-in critique from loveparade, juanre and aditya_rs.

### 6.3 Where OpenBots can beat Dots
1. **Price and access.** Dots needs $100+ Pro or Business Premium, is unavailable to people under 18, and excludes the **EEA, UK and Switzerland** for Pro. open-bots runs on an existing **Plus or Pro** plan via SIWC (T3 is already a listed partner), or on a Claude subscription, anywhere.
2. **Many Bots from day one, with hard memory separation.** Dots has one dot per user. A Grok Bot power user's top reason to like always-on agents is "one for my biz admin and one for my personal admin". open-bots already has this model.
3. **A real IP and a real browser.** "Amazon blocks Muse/Dots", and "Some websites block cloud browsers". open-bots runs on the user's machine or VM, with their logged-in browser profile when they choose.
4. **Developer ergonomics** where Dots fell short in reviews:
   - preview URLs, tunnels and non-standard ports (joshstrange)
   - local repos with no Codex-cloud-environment prerequisite
   - AGENTS.md support
   - a full terminal
5. **Choice of model and harness per Bot**: Claude Code or Codex, and SIWC or API keys. Dots is Astra-only, and "Enterprise model controls and defaults do not apply to dots."
6. **An open, inspectable safety stack.** Ship the reviewer policy in the repo, editable per Bot. Keep an audit log on disk. Dots' audit is Compliance-API-only, and its cloud orchestration events never reach the customer's OpenTelemetry collector.
7. **Portability.** Agent Plugins and MCP mean users bring the same plugins they use in Claude Code and Codex. Memory and routines live in files, so they move with the user.
8. **A persistent machine.** Dots' VM looks ephemeral and has been wiped mid-run (§2.1). open-bots' workspace persists because the user owns it.

---

## 7. Unconfirmed or open questions
- **Business Premium price:** not found in fetched sources.
- **"4,000+ apps":** a marketing figure only. Its methodology is not documented.
- **Texting:** the Help Center says US Pro limited beta; the docs and product page say "coming soon". Treat it as a restricted beta.
- **Teams:** marketed, but the admin guide says invite-only alpha.
- **VM persistence:** the docs say the computer "can keep its state between periods of use". A field report suggests it is ephemeral and was wiped mid-run. True persistence guarantees are undocumented.
- **Network policy:** reports conflict between "lacked general internet access" and an "unrestricted" toggle. This likely depends on the admin and user Cloud network access settings. **[I]**
- **Launch subagent slots and free usage:** the 7 slots and the free usage come from one blogger and may be launch-period only.
- **ChatGPT-plugin connections in local Codex:** whether they carry over is untested.
- **Not read:** Stratechery's DevDay piece (paywalled; only the title was retrieved). Reddit (blocked by network policy). X search (xcancel suspended; only known-ID posts read via fxtwitter). YouTube (keynote not watched).

## 8. Source access notes
- openai.com pages were read through `r.jina.ai` because direct fetch returns 403. The bare help.openai.com/articles/… path errored. `help.openai.com/en/articles/<id>` worked through jina.
- learn.chatgpt.com and developers.openai.com expose Markdown twins at `<page>.md` and `llms.txt`. These were the most complete primary sources.
- chatgpt.com/features/dots blocked anonymous fetches. I used the Wayback snapshot `20261009081814`, which had to be fetched with `--compressed`.
- Discovery used the HN Algolia API. Bing and DuckDuckGo returned non-results or captchas.

---

## Sources

**OpenAI primary**
- https://openai.com/index/introducing-dots/ (2026-09-29)
- https://openai.com/index/how-we-build-safety-security-and-privacy-into-dots/ (2026-09-29)
- https://openai.com/index/devday-2026-recap/ (2026-09-29)
- https://chatgpt.com/features/dots/ (via http://web.archive.org/web/20261009081814/https://chatgpt.com/features/dots/)
- https://help.openai.com/en/articles/20001530 (Getting started with your dot)
- https://help.openai.com/en/articles/20001529 (Dots privacy, security, and safety FAQs)
- https://help.openai.com/en/articles/9793128 (About ChatGPT Pro tiers)
- https://help.openai.com/en/articles/20001542 (Using your ChatGPT plan in other apps and sites)
- https://learn.chatgpt.com/docs/dots, /dots/getting-started, /dots/channels, /dots/tasks-and-memory, /dots/computers-and-apps, /dots/controls
- https://learn.chatgpt.com/docs/enterprise/dots-admin-guide
- https://learn.chatgpt.com/docs/enterprise/cloud-local-access
- https://learn.chatgpt.com/docs/whats-new/dots-october-9-2026
- https://learn.chatgpt.com/docs/space/agents
- https://learn.chatgpt.com/docs/sandboxing/auto-review
- https://learn.chatgpt.com/docs/plugins
- https://learn.chatgpt.com/docs/pricing
- https://learn.chatgpt.com/docs/import
- https://learn.chatgpt.com/docs/notifications
- https://learn.chatgpt.com/docs/customization/memories
- https://learn.chatgpt.com/docs/automations
- https://learn.chatgpt.com/docs/app-server
- https://learn.chatgpt.com/docs/sign-in-with-chatgpt (partners list incl. T3)
- https://developers.openai.com/plugins/build/plugins (Agent Plugins packaging)
- https://developers.openai.com/plugins/build/mcp-events
- https://developers.openai.com/siwc/token-sharing-open-source (plus /codex-app-server, /self-hosted-vms, /preview-limitations)
- https://deploymentsafety.openai.com/gpt-6-astra/change-log (system card §12 "Dots")
- https://github.com/openai/codex/blob/main/codex-rs/prompts/templates/guardian/policy.md
- https://agent-plugins.org/

**Press and blogs**
- https://www.theverge.com/ai-artificial-intelligence/1002033/openai-dots-launch-muse-competitor (Emma Roth, 2026-09-29)
- https://www.theverge.com/ai-artificial-intelligence/1003399/meta-openai-ai-agents-muse-dots-battle (Hayden Field, 2026-10-01)
- https://www.theverge.com/ai-artificial-intelligence/1002779/openai-dots-meta-muse-ai-agents-hardware-devices (2026-09-30, partially paywalled)
- https://www.theverge.com/ai-artificial-intelligence/1002526/casey-newton-likes-his-dot (2026-09-30)
- https://www.platformer.news/openai-dots-agents-devday-2026/ (Casey Newton, 2026-09-30)
- https://amplifying.ai/research/openai-dots-choose (2026-09-30)
- https://unexcitedneurons.substack.com/p/openais-dots-come-with-a-surprisingly (2026-09-30)
- https://unexcitedneurons.substack.com/p/i-used-openai-dots-as-an-agent-swarm (2026-10-05)
- https://devnavigator.com/2026/10/06/openai-dots-always-on-ai-agents/ (derivative; not relied on)
- https://stratechery.com/2026/openai-dev-day-dot-and-openais-product-transition-sign-in-with-chatgpt/ (paywalled; not read)

**HN and X**
- Launch thread: https://news.ycombinator.com/item?id=49896604 (770 points, about 646 comments)
- Quoted comments:
  - neom https://news.ycombinator.com/item?id=49904198
  - joshstrange https://news.ycombinator.com/item?id=49920558
  - chen_dev https://news.ycombinator.com/item?id=49905400
  - Vacyyyy https://news.ycombinator.com/item?id=49910107
  - jjcm https://news.ycombinator.com/item?id=49899033
  - rkagerer https://news.ycombinator.com/item?id=49906176
  - juanre https://news.ycombinator.com/item?id=49912083
  - artdigital https://news.ycombinator.com/item?id=49955460 and https://news.ycombinator.com/item?id=49952269
  - senordevnyc https://news.ycombinator.com/item?id=49898058
  - itzikkatz https://news.ycombinator.com/item?id=49898163
  - AspireOne https://news.ycombinator.com/item?id=50079048
  - siliconc0w https://news.ycombinator.com/item?id=50037849
  - bearware https://news.ycombinator.com/item?id=49940078
  - dbbk https://news.ycombinator.com/item?id=49901740
- DevDay recap thread: https://news.ycombinator.com/item?id=49896600
- Pro 500 thread: https://news.ycombinator.com/item?id=49896975
- Sottiaux on Pro 200 usage: https://x.com/thsottiaux/status/2104823812042940713 (2026-09-28)

**Open-source "Dots alternatives" (landscape)**
- https://github.com/Anil-matcha/open-dots (about 5.8k stars; "Early prototype")
- https://github.com/diggerhq/opendots (MIT)
- https://github.com/ychampion/melete (Apache-2.0)
- https://github.com/YourSunnie/sunnie
- https://dotbotdirectory.com (prompt directory for dots)
