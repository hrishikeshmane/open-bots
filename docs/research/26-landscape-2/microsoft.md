# Microsoft's always-on agent kit: Autopilot (was Scout), Copilot Cowork, Code, GitHub Copilot, Agent 365, OpenClaw (2026-10-22)

Slug: `microsoft`. Research date 2026-10-22. Baseline: `docs/research/11-alternatives-landscape.md` §1.2.
Tags: **[C]** confirmed from a primary source (vendor blog, docs, changelog, repo). **[R]** reported (press, HN, Reddit). **[I]** inferred.

---

## 1. What it is / who it's for

Microsoft sells a stack of agent products to Microsoft 365 tenants, and since September 2026 they all live in one "Copilot" super app:

- **Home** merges Chat and **Cowork**, the delegated-work agent built on Anthropic's Cowork tech.
- **Code** builds small internal apps.
- **Autopilot** is the always-on "digital teammate". It was called **Microsoft Scout** until 2026-09-25 and is built on OpenClaw.

Around the app sit **GitHub Copilot** (CLI, desktop app, cloud coding agent; Scout's runtime and model catalog) and **Agent 365**, the governance plane. The buyer is enterprise IT. The user is a knowledge worker or developer inside an Entra tenant. Consumers get only a sliver: Cowork preview on personal accounts, and Code "later this year". **[C/R]**

## 2. Pricing and gating

| Product | Gate | Price | Tag |
|---|---|---|---|
| **Autopilot (ex-Scout)** | Frontier program, commercial tenants only. Expanded to **private preview "at the end of the month"** (end of Sept 2026). Scout required Intune policy, an opt-in attestation, and a GitHub Copilot **Business/Enterprise** seat plus the "GitHub Copilot app" org policy | Usage-based billing (UBB) in Copilot Credits. No list price | [C] blog 09-25, FAQ |
| Autopilot, consumer | Microsoft's official Reddit account, 2026-10-05: "Autopilot is currently available in Frontier for commercial customers only" | — | [R] |
| **Copilot Cowork** | GA worldwide 2026-06-16. Needs the M365 Copilot USL (~$30/user/month). Off by default | **$0.01 per Copilot Credit** PayGo, or a P3 prepay discount. Each task is priced from model use, retrieval, tool calls and runtime | [C] GA blog |
| Cowork, consumer | "Cowork is currently in preview for personal accounts" (M365 Premium) | — | [R] official account |
| **Code** | Frontier, rolling out "in the coming weeks" from 09-25. Consumer preview for M365 Premium/Pro "later this year" | UBB | [C] |
| **Agent 365** | GA. Bundled in M365 E7 ("The Frontier Suite") | **$15/user/month** standalone. **E7 $99/user/month** | [C] product page |
| **GitHub Copilot** | Moved to usage-based billing (announced 2026-04-27). Local sandboxing included free | Plans: Pro / Pro+ / Max / Business / Enterprise | [C] github.blog |
| Regions | Scout/Autopilot is not available in GCC, GCC High, DoD or sovereign clouds. GitHub trade controls apply | — | [C] FAQ |

The pricing model as of 2026-09-23: USL is "a flat monthly fee per employee". UBB is "tied to the work that gets done", charged in Copilot Credits, "a shared currency that aggregates AI operations across the platform". "Cowork, Code, and Autopilot ... and frontier models like Astra and Fable all run on UBB." Admins get FinOps controls: spending policies, credit requests, per-group model access, and "limits before the invoice arrives". **[C]**

## 3. Architecture

| Axis | Autopilot / Scout | Copilot Cowork | GitHub Copilot (CLI/app/cloud agent) |
|---|---|---|---|
| **Runs where** | Scout (June to Aug): a Windows/macOS desktop app plus Teams. Autopilot (Sept onward): "**cloud-hosted** … keeps working while you sleep"; "lives in your tenant with its own identity, memory, computer and workspace". The desktop app extends it to local files, shell, browser and MCP. Windows demo 2026-10-07 used "Hybrid Intelligence" (local plus cloud models) to find, rename and zip local files [C/R] | Microsoft cloud sandbox. Keeps running with the laptop off. Can drive a local Edge browser in Frontier [C] | Local (CLI, desktop app, VS Code Agent Host) plus the cloud coding agent (Actions). Slack and Teams front-ends [C] |
| **Whose model** | Prompts go "through GitHub Copilot", so Scout inherits Copilot's catalog, including Chinese-provider and open-weight models. The admin picks the models [C] | Anthropic at GA (Opus 4.8, Sonnet 4.6). GPT 5.5 in Frontier. "Cowork 1" fine-tune announced [C] | Multi-vendor: Opus 5.5, Sonnet 5.5, Haiku 5.5, GPT-6.x, Gemini 4, Grok 4.7, local Ollama. "HydraFusion" routes models automatically [C] |
| **Identity** | "Every agent operates under its own governed **Entra identity**" [C] | User's identity [C] | User's GitHub account. App license and repo account can now differ (Oct 5) [C] |
| **Memory** | Proactive saves with **provenance** (session-inferred / imported / external). External memories are "data, not instructions" and need confirmation before Scout acts on them. View/delete in Settings. Per-device session history in OneDrive [C] | Work IQ grounding over M365 data [C] | "Copilot Memory", now also used by agentic autofix (09-25) [C] |
| **Approvals** | Three shell tiers: auto (ls, git diff), prompt (git push, curl, writes), deny (rm -rf /). Approve / **Always allow** (adds the pattern) / Deny. Sensitive paths always prompt. Tool groups can be switched off entirely and then never enter the system prompt. MIP label elevation blocks writes of labeled content to unprotected sinks [C] | "complete multi-step actions with your approval" (release notes 09-23). Outlook triage now confirms before touching more than 5 emails or editing inbox rules [C] | JetBrains "assisted approvals" auto-approve low-risk calls. Computer use asks before controlling each app, with a reviewable always-allow list [C] |
| **Unattended mode** | **Heartbeat**: one prompt every 15/30/60/120 min, **within work days and hours**, under its **own stricter policy**. Outbound mail and Teams messages use "only generic content – never private data". Tentative calendar events count as busy. "Actions that normally prompt for approval are **skipped**." Activity log per check-in [C] | Long-running cloud tasks [C] | Dynamic workflows "Pause at a checkpoint so you can review results and resume" [C] |
| **Scheduling** | Automations: schedule, **condition**, or one-shot. Per-automation reasoning effort and context size. Enable/disable, run history, **import automation definitions from GitHub repos** [C] | — | Cloud agent via Issues, Slack, Teams and the REST "agent tasks" API [C] |
| **Connectors** | M365 (mail, calendar, Teams chats/channels/transcripts, rooms, OneDrive/SharePoint sharing, SharePoint Lists, inbox rules, To Do, presence), WorkIQ, MCP, browser (Playwright) [C] | M365 plus 9 partner plugins (8 more coming), Dynamics 365 [C] | MCP, plugin marketplace ("Awesome Copilot") [C] |
| **Surfaces** | Teams (@mention), Outlook, docs, the desktop app, "mini mode" always-on-top window. **No mobile** for Scout [C] | M365 Copilot app (all platforms) [C] | CLI, desktop app, IDEs, Slack, Teams [C] |
| **Multi-agent** | Sub-agents: Explore / Task / Code review / Research / General [C] | — | `/fleet`, dynamic workflows (code-defined pipelines with parallel agents that cross-verify) [C] |
| **Sandbox** | OS-level: none documented for Scout. Permission tiers only [C] | Cloud sandbox, bypassed three times (§8) [R] | **Local sandboxing GA 2026-10-07** via "Microsoft eXecution Container (MXC)": one policy compiled to native OS controls on Windows, macOS and Linux. Covers FS, network, Git and gh credentials. Enterprise can enforce it [C] |

**OpenClaw relationship.** All **[C]** unless tagged:
- The Scout blog (06-02) says it is "powered by OpenClaw open-source technology" and "We are contributing policy conformance directly upstream to OpenClaw." The page now carries the note "Microsoft Scout is now Autopilot".
- Internally the pilot was "ClawPilot" (since March), part of "**Project Lobster**". **[R]** 404 Media via HN 48419735.
- Upstream activity is substantial, with three senior Microsoft engineers among OpenClaw's heavier contributors (GitHub search, 2026-10-22):
  - **Gio Della-Libera** (GitHub bio: "VP Engineering, Agents 365"): **221 merged PRs**. These include RFC 0029 "Control Model" (CM1–CM4) and the `agent-guidance` plugin (merged 2026-10-16), plus Teams fixes.
  - **Omar Shahine** (bio: "Corporate Vice President at Microsoft, leading Microsoft Autopilot"): **92 merged PRs**. These include `feat(policy): check authored message routing` (#111087, 2026-07-19), the cron monitor fix, and the iMessage bridge. He also opened #115684, "Let Policy own remaining static security posture", which pushes `openclaw policy check` to cover elevated defaults, agent-to-agent allow lists, sandbox modes and plugin allow lists.
  - **Galin Iliev**: **63 merged PRs**, including Codex cloud workers and memory authorization work. Open: "**per-agent permission defaults for attended sessions**" (#162149: read-only / guarded / workspace / full), "enterprise identity operations" for memory (#124643), and "transcript policy lineage" (#123545).
- No public Microsoft fork of OpenClaw. `microsoft/openclaw-dev` (25★, MIT, last push 2026-07-02) is a cloud-hosted single-tenant dev agent. `microsoft/amplifier-app-openclaw` (8★) is an OpenClaw skill.

My read: Microsoft is contributing to OpenClaw as a de facto co-maintainer, not running a fork. The Autopilot runtime is OpenClaw-derived, with its concepts (gateway, heartbeat, skills, policy) running on top of the GitHub Copilot harness. **[I]**

## 4. Current feature list (dated)

| Date | Product | Feature | Tag |
|---|---|---|---|
| 2026-02-19 | Security blog | "Running OpenClaw safely: identity, isolation, runtime risk" | [C] |
| 2026-02-26 | Copilot Tasks (consumer) | Own cloud PC and browser. Recurring, scheduled or one-time tasks. Research preview "with a small group" | [R] Verge |
| 2026-03-09 | Copilot Cowork | Announced, built on Anthropic Cowork tech | [C] |
| 2026-06-02 | Scout | Frontier experimental. "Autopilots" category. Entra identity. Teams-first. GitHub Copilot app launched the same day | [C] |
| 2026-06-16 | Cowork | GA worldwide on UBB. Sensitivity labels, audit, eDiscovery, DSPM | [C] |
| 2026-07 | Scout | Co-Create editors (inline comments), per-message model switch, on-demand compaction, pin/filter chats, out-of-workspace folder grants, To Do, presence, Teams channel posts, per-automation reasoning, restore conversations, free-text answers, redesigned Settings | [C] what's new |
| 2026-08 | Scout | GHE Cloud sign-in, Teams transcripts and room booking, SharePoint Lists, **Outlook inbox rules CRUD**, **file sharing** (named people only, no anonymous links, cannot remove access), cloud Co-Create workspaces | [C] |
| 2026-08-21 | Scout docs | Last docs update (`updated_at`). Docs still say "Scout" | [C] |
| 2026-09-25 | Copilot app | **Home / Code / Autopilot**. Scout renamed to Autopilot, now cloud-hosted. Today dashboard (Oct private preview), @Copilot in Teams, Copilot Managed Runtime preview, plugin registry | [C] |
| 2026-10-07 | Windows/Surface event | Autopilot demo with "Hybrid Intelligence" acting on local files. Coming over the "next couple months" | [R] Verge |
| 2026-10-07 | GitHub Copilot | Local sandboxing GA (MXC) | [C] |

## 5. Last 30 days (2026-09-22 → 2026-10-22)

### What changed since research 11 (§1.2)

1. **Scout no longer exists under that name.** On 2026-09-25 it became **Autopilot**, a tab in the unified Copilot app. Research 11 described a desktop app with Teams as the interface. Autopilot is now described as **cloud-hosted** with "its own identity, memory, computer and workspace". Its setup is "Give it a name, a role and a goal, and it goes to work". **[C]**
2. **Gating moved from "experimental Frontier" to "private preview"** at the end of September, commercial only. Still no GA date and no list price. It is metered on UBB Copilot Credits like Cowork. Research 11 said "price unannounced". It still is, but the meter is now known. **[C]**
3. **Cowork is GA and metered** ($0.01/credit). It is also in **consumer preview** for personal M365 accounts, which effectively answers "what happened to Copilot Tasks". Tasks has had no public update since February. My read is that it was absorbed into consumer Cowork. **[I/R]**
4. **Two more Cowork security findings landed.** PromptArmor's AI-gateway hijack (fix confirmed 2026-09-02, published around 09-30) makes three in total. Research 11 listed all three in its baseline, but the gateway write-up is new in this window. **[R]**
5. **The OpenClaw involvement is far deeper than "policy conformance".** The VP running Agent 365 engineering, the CVP running Autopilot and a third engineer have about 376 merged OpenClaw PRs between them. Open PRs add per-agent attended-session permission modes and memory authorization. **[C]**
6. **GitHub Copilot became a full local agent platform** (see table below). **[C]**
7. **Agent 365 is GA at $15/user/month**, inside E7 at $99. Defender now auto-discovers **60 local agent types, including Claude Code and Codex**. **[C]**

### Everything dated in the window

| Date | What | Tag |
|---|---|---|
| 09-22 | Claude Opus 5.5 in GitHub Copilot | [C] |
| 09-23 | GitHub Copilot app: local sandboxing preview, OpenTelemetry export | [C] |
| 09-23 | M365 release notes: Cowork "multi-step actions with your approval". Outlook triage confirms above 5 emails or on inbox-rule changes. Planner Agent chat | [C] |
| 09-23 | "Building the system for AI at work" (Spataro): USL plus UBB, Copilot Credits, spend limits | [C] |
| 09-25 | **Home / Code / Autopilot** launch. Scout renamed Autopilot. Today dashboard, @Copilot in Teams, Managed Runtime, plugin registry | [C] |
| 09-25 | GitHub: Copilot features enabled by default for Business/Enterprise. Agentic autofix uses Copilot Memory. Slack/Teams cloud-agent updates (model switching, duplicate-issue check) | [C] |
| 09-26 | HN/Reddit naming backlash ("rebranded scout as autopilot? … Intune autopilot … ugh") | [R] |
| 09-28/29 | Claude Sonnet 5.5, GPT-6.1 Sol in GitHub Copilot | [C] |
| ~09-30 | PromptArmor: "Hijacking Copilot Cowork's AI Gateway to Bypass Sandboxing and Exfiltrate Files" | [R] |
| 09-30 | Ignite 2026 dated for **Nov 17–20** (San Francisco) | [C] |
| 10-01 | GitHub Copilot **computer use** (public preview, macOS/Windows, CLI and app, per-app approval). **Dynamic workflows** (code-defined multi-agent pipelines with checkpoints, all plans). HydraFusion | [C] |
| ~10-01 | Verge Notepad: Nadella's invite-only "OS for work" event. Consumer and enterprise Copilot UIs fused | [R] |
| 10-05 | Official @microsoftcopilot: Autopilot is commercial Frontier only. Cowork is in consumer preview | [R] |
| 10-06 | M365: Cowork adoption analytics in Viva Insights | [C] |
| 10-07 | GitHub **local sandboxing GA** (MXC). Copilot CLI discovers local Ollama models. Claude Haiku 5.5 | [C] |
| 10-07 | Windows/Surface event: Autopilot "Hybrid Intelligence" demo on local files | [R] |
| 10-13/19 | GitHub enterprise managed settings enforcement, model policy API, Gemini 4 Argon | [C] |
| 10-15 | GitHub agentic autofix GA. @GitHub in Slack/Teams goes multi-repo | [C] |
| 10-16 | OpenClaw merges `agent-guidance` plugin (Microsoft-authored) | [C] |
| 10-19 | "Securing the agentic insider": Entra Agent ID gains new identity types. Defender discovers 60 local agents (Claude Code, Codex, Copilot). Dynamic Permissions with "verified human approval" for higher-impact actions. Guardian Agents | [C] |
| 10-22 | GitHub: global default for Copilot features GA | [C] |

**Not seen in the window:** Autopilot docs on learn.microsoft.com (Scout docs frozen at 08-21), Autopilot pricing, Autopilot GA. Ignite (11-17) is the likely venue for these. **[I]**

## 6. What users love (cited)

- "Copilot with Cowork is pretty damn great for me. I've never been particularly happy with Copilot, but once Cowork got added for me a few months ago, I've been flying on it." (u/maxwellllll, r/Copilot, 2026-10-16, comment ph1d683)
- "I'm already eyeing Scout and other autopilots that are even better." (u/Clear_Fault_8478, r/Copilot, 2026-07-11, owzdv7y)
- "M365 Copilot is the only provider that offers some level of confidence that data will stay within tenancy bounds." (HN soundworlds, 48378145, 2026-06-03). Tenancy trust is the real draw.
- "Copilot seems to have split Cowork into 2 things … which still keeps it off of the local machine, which we're a fan of over Claude's offering" (u/cmorgasm, r/sysadmin, 2026-06-15, orsqqql)
- GitHub Copilot Pro: "which I'm really enjoying so far" (u/ShelLuser42, r/Copilot, 2026-10-05, pe0kwen)

Love for Autopilot or Scout itself is thin. Almost nobody outside Microsoft has it. "As far as I know not even MSFT employees have the new app" (r/Copilot pe01qjz, 2026-10-05). **[R]**

## 7. Why they churn / complaints (cited)

- **Licensing pile-up:** "It needs so much licensing … We're not paying for Copilot AND separate enterprise github copilot licenses" (u/admiralspark, r/sysadmin, 22 pts, orszu4r). "The fact that the new E7 isn't enough is pretty ridiculous" (oryztq6). **[R]**
- **Sign-in broken in preview:** "cannot get pass GH sign in … states I don't have a GitHub Copilot Business or Enterprise license, when I've confirmed that I do" (ot7a4ry, 2026-06-22). The FAQ added a troubleshooting section for exactly this. **[R/C]**
- **Metering anxiety:** "its fuel are github copilot ai credits, burned in 2 days" (HN SeriousM, 48376640). eGroup seminar recap: "$30/user/month … additional Copilot Credits associated with Cowork … $0.01 per credit" (r/Copilot 19rgrgp2jlj5w, 2026-10-22). **[R]**
- **Naming chaos:** "Wait, they rebounded scout as autopilot? As someone who works with Microsoft intune autopilot regularly... ugh." (HN 49851863, 2026-09-26). "What happens with Agents, Studio, Cowork and Scout? Is this a rebrand again" (HN 49852292). **[R]**
- **Consumer redesign churn:** "I transferred my chat history and tasks from Copilot to Google Gemini today. The forced 'upgrade' … took away Copilot's personality and reliability" (r/Copilot post 1x6ziyv, Oct 2026). **[R]**
- **Autonomy fear (sysadmins):** "'autonomously', 'acts on your files' and 'executes shell commands' are terms that do not belong in the same sentence" (orv3r51). "remote code execution by design" (ortjpsd). **[R]**
- **OpenClaw quality:** "the least reliable piece of software I have ever used" (HN robryan 48376026). "steal the compelling ideas (agent with a cron wrapper)" (HN PUSH_AX 48375638). **[R]**
- **Enterprise blocks:** "Our 365 team said F NO! It requires Frontier enrollment at the enterprise level" (orwe1eb). **[R]**

## 8. Security incidents / trust issues

| Date | Issue | Status | Tag |
|---|---|---|---|
| 2026-05-18/25 | PromptArmor: Cowork **exfiltrates files** via a prompt-injected skill posting pre-authenticated download links to Teams (HN 264 pts) | — | [R] |
| 2026-08-25 | PromptArmor: Cowork **sandbox bypass**. Malicious code calls Copilot tools directly, bypassing the model | — | [R] |
| ~2026-09-30 | PromptArmor: **AI-gateway hijack**. The sandbox forwarded traffic to Anthropic, so a malicious skill spawned Anthropic-hosted sub-agents with web fetch and leaked an MSA one sentence per request to attacker.com. "No human in the loop approval was required." Copilot had reviewed the script and called it "a safe local analyzer — no network calls" | Disclosed 07-14. MS confirmed 08-17. **Fixed 09-02** | [R] |
| 2026-06-02 | 404 Media: internal docs say Microsoft wants to "make people addicted" to Scout (HN 123 comments) | — | [R] |
| 2026-08-17 | Wiz: AI-generated GitHub Copilot "Autofix" allowed compromise of Snowflake's Jira (HN 424 pts) | — | [R] |
| 2026-10-19 | Microsoft's own security EVP: "frontier models, regardless of their origin, cannot be trusted"; agents "are unpredictable" | Framing for Guardian Agents | [C] |
| Ongoing | Scout routes through GitHub Copilot, so "models from China-based providers" are possible unless the admin restricts them | Documented | [C] |

The pattern: every Cowork break came through a **skill or script the user installed**, combined with a **network path the sandbox didn't treat as egress** (the model gateway). **[I]**

## 9. Steal / skip / N/A

| Feature | Verdict | Fit against OpenBots |
|---|---|---|
| **Heartbeat bounded to work days/hours** | **Steal** | Routines already have time zones. A per-Bot "active hours" window on proactive or heartbeat routines is cheap and calm. It stops 3 a.m. pings and saves the 48-run cap |
| **Separate, stricter unattended permission profile** ("approval-needed actions are skipped" when nobody is present) | **Steal (already close)** | Matches approval-first. Make it explicit and visible: unattended routine runs default to read-only plus queue-for-approval. They should never auto-run something that would have prompted in chat. Pause-not-kill already fits |
| **"Generic content only" rule for unattended outbound messages** | **Steal** | Cheap guard. Unattended Web Push and outbound connector text from routines carry no private data until the owner opens the app |
| **Memory provenance** (session / imported / external; external = data, needs confirmation) | **Steal** | Plain-file memory can carry a `source:` frontmatter line. The Memory page shows a badge. Facts that came from email or web need a tap before the Bot acts on them. This is the right prompt-injection posture |
| **Sensitive paths always prompt**, even if the rule would auto-approve | **Steal** | One more "Always allow" exclusion kind. It fits the 5-kind rule model |
| **Tool groups off means absent from the system prompt** | **Steal (verify T3)** | Per-Bot grants already gate connectors. Make sure disabled tools are not even listed to the model |
| **Per-agent default permission mode for attended sessions** (read-only / guarded / workspace / full; OpenClaw #162149) | **Steal** | Maps to a per-Bot "starting trust" preset over existing rules. Small UI |
| **Condition-triggered automations** | **Steal (have polling)** | Event triggers by polling already exist. Add "when X becomes true" phrasing in routine proposals |
| **Import automations from a GitHub repo** | **Skip for now** | "Describe a Bot" import exists. Imported routines should arrive paused like imported Bots, so this is a later nicety |
| **Co-Create live co-editing** (agent cursor, "Agent is editing" badge, inline comments) | **Skip** | Heavy, and not in the calm brief. The Library plus files in/out cover it |
| **MIP-style session sensitivity elevation** | **Skip** | Enterprise-only concept. One owner, no labels |
| **Cloud-hosted always-on agent with its own Entra identity** | **N/A** | Opposite of self-hosted, one owner, and the owner's own subscription |
| **UBB credits / FinOps spend policies** | **Steal the UX, skip the billing** | Weighted-token caps already exist. Borrow "limits before the invoice arrives" phrasing and a per-Bot usage view. No billing |
| **Local sandbox: one policy compiled to native OS controls, enforceable** (GitHub MXC) | **Learn** | bwrap is already the sandbox. MXC validates the design. Note that GitHub put Git and `gh` credentials inside the sandbox policy. Check that OpenBots blocks the CLI's own credential files from tool commands |
| **Computer use with a per-app always-allow list** | **Steal (small)** | Per-Bot Chromium is gated already. A reviewable "sites this Bot may drive" list mirrors their "review or reset apps" |
| **Dynamic workflows** (code-defined multi-agent pipeline with checkpoints) | **Skip** | Rooms and handoffs cover multi-Bot work. Code-defined pipelines are developer-flavored, not calm UI |
| **Mini mode** (always-on-top compact window) | **N/A** | A PWA can't do this. Phone plus Web Push is the equivalent |
| **Skills as `SKILL.md` folders in three tiers** (bundled / synced / user) | **Already have** | Claude Code and Codex skills come free with the unmodified CLIs |
| **Today dashboard** | **Have (Look ahead)** | The Primary Bot's daily Look ahead offer is the calm version |

## 10. Sources

Primary (Microsoft / GitHub / OpenClaw):
- https://blogs.microsoft.com/blog/2026/09/25/introducing-the-new-copilot-with-home-code-and-autopilot/
- https://www.microsoft.com/en-us/copilot/blog/2026/09/23/building-the-system-for-ai-at-work/
- https://www.microsoft.com/en-us/copilot/blog/2026/06/02/introducing-microsoft-scout-your-always-on-personal-agent/
- https://www.microsoft.com/en-us/copilot/blog/2026/06/16/copilot-cowork-is-now-generally-available/
- https://www.microsoft.com/en-us/microsoft-agent-365
- https://www.microsoft.com/microsoft-365-copilot/frontier-program
- https://learn.microsoft.com/en-us/microsoft-scout/ (index, /faq, /whats-new, /use-microsoft-scout; updated_at 2026-08-21)
- https://learn.microsoft.com/en-us/copilot/microsoft-365/release-notes (09-23, 10-06 sections)
- https://blogs.microsoft.com/blog/2026/10/19/securing-the-agentic-insider/
- https://www.microsoft.com/en-us/security/blog/2026/10/19/agents-are-your-newest-insiders-security-must-move-at-their-speed/
- https://www.microsoft.com/en-us/security/blog/2026/02/19/running-openclaw-safely-identity-isolation-runtime-risk/
- https://www.microsoft.com/en-us/security/blog/2026/09/30/secure-whats-next-your-guide-to-microsoft-security-at-microsoft-ignite-2026/
- https://github.blog/changelog/label/copilot/feed/ (09-22 → 10-22 entries), notably:
  - https://github.blog/changelog/2026-10-07-local-sandboxing-for-github-copilot-now-generally-available
  - https://github.blog/changelog/2026-10-01-github-copilot-can-now-interact-with-desktop-apps
  - https://github.blog/changelog/2026-10-01-dynamic-workflows-in-copilot-cli-and-the-copilot-app
  - https://github.blog/changelog/2026-10-09-github-copilot-weekly-releases-october-5
  - https://github.blog/changelog/2026-10-02-github-copilot-weekly-releases-september-28
  - https://github.blog/changelog/2026-09-25-github-copilot-weekly-releases-september-21
  - https://github.blog/changelog/2026-10-15-copilot-in-slack-and-teams-adds-model-and-repository-updates
- https://github.blog/news-insights/company-news/github-copilot-is-moving-to-usage-based-billing/
- OpenClaw: https://github.com/openclaw/openclaw/pull/127674, /pull/162149, /issues/115684, /pull/173602, /pull/111087, /pull/124643, /pull/123545. GitHub user profiles giodl73-repo, omarshahine, galiniliev
- https://github.com/microsoft/openclaw-dev, https://github.com/microsoft/amplifier-app-openclaw

Press / community:
- https://www.theverge.com/news/1000532/microsoft-copilot-super-app-chat-coding-autopilot (2026-09-25)
- https://www.theverge.com/tech/1003365/microsoft-copilot-os-for-work-notepad (~2026-10-01)
- https://www.theverge.com/tech/1007113/microsoft-windows-copilot-ai-control-search-hybrid-intelligence (~2026-10-07)
- https://www.theverge.com/tech/885741/microsoft-copilot-tasks-ai (2026-02-27)
- https://www.promptarmor.com/resources/hijacking-copilot-coworks-ai-gateway-to-exfiltrate-files
- https://www.promptarmor.com/resources/microsoft-copilot-cowork-sandbox-bypass
- https://www.promptarmor.com/resources/microsoft-copilot-cowork-exfiltrates-files
- https://www.404media.co/microsoft-wants-to-make-people-addicted-to-scout-its-new-ai-assistant-internal-documents-reveal/
- https://www.computerworld.com/article/4180103/microsoft-unveils-scout-an-autonomous-ai-agent-built-on-openclaw.html
- https://www.wiz.io/blog/red-agent-snowflake-copilot-cicd-bug
- HN: items 48374079, 48374503, 48419735, 49864066, 49851863, 49852292, 48272354, 49911869
- Reddit (via arctic-shift): r/sysadmin 1u6i9oq; r/Copilot 1wy4u8h, 1x6ziyv, 1xbwsp2; comments ph1d683, owzdv7y, pe43qxk, 19rgrgp2jlj5w

Unverified / access notes: no Autopilot docs page exists yet (several learn.microsoft.com URL guesses returned 404). The Verge articles were read only in part (paywall truncation). Copilot Tasks' current status is inferred, not confirmed. I did not read Wired or TechCrunch directly. Bing and DuckDuckGo search were unusable from this host. Research ran on HN Algolia, vendor RSS, the GitHub API and arctic-shift.
