# 16c: OpenMausBot (milind-soni/OpenMausBot), a direct-competitor teardown

Snapshot: `main@9cedd31` (2026-10-14), read-only shallow clone, nothing installed or run. Also read: GitHub API, mausbot.com (home, pricing, the Grok Bot comparison post) and HN Algolia. Tags: **[C]** confirmed in code, docs or API; **[I]** inferred. Paths are repo-relative to OpenMausBot unless prefixed `open-bots:`. This extends research 11 §3.2 and 15 §1.5.

## 0. TL;DR

- **It is our pitch, shipped and moving fast.** It is an Electron app plus a localhost harness that runs your own `claude`, `codex` and `grok` CLIs (plus 19 other engines), with approval cards, memory, routines, rooms, a Chief of Staff, voice, computers, native phone apps and a paid cloud. It has 4,861★, 817 forks, about 120 contributors, 66 releases in 64 days, roughly 4,360 commits and 2,311 PRs. About 100 commits land per day, many co-authored by Claude. **[C]**
- **It owns its whole stack.** The harness, 22 drivers, store, job runtime, Electron shell and phone apps are all its own, with about 132k server and 92k UI lines (`server/index.ts` alone is 18,024 lines). It borrows *ideas* from T3 Code (permission levels, some MIT ports) but runs no T3. **[C]**
- **On 2026-10-14 it switched every bot to Full access by default** "like t3code" (commit `593fd1c`, `shared/approval-mode.ts:51`), imported bots included. The README still says "Bots ask before they act." **[C]** This is the biggest opening for an approval-first, sandboxed open-bots.
- **Its approval engineering is good and worth stealing:**
  - a per-thread permission broker;
  - provider-native modes;
  - exact-command and MCP-read grants;
  - an outbound "Send on your behalf?" card in every mode (for Composio), with a daily allowance;
  - a redacted decision log.
- **Its security model has a structural hole.** Loopback counts as the owner (desktop, and self-hosted by default), so any local process, including a Full-access Bot's own shell, can answer cards and loosen grants. The code admits it in comments. There is no OS sandbox for Bots on the host. **[C]**
- **Threat: high for mindshare and SEO; medium as a substitute** for our super-user buyer, who wants safety, no vendor brokers (Composio, Boat, Jev) and no telemetry.

## 1. What it is

- **Maturity and activity. [C]**
  - Created 2026-08-11. Latest release is v0.1.109 (2026-10-14), plus `android-v1.0.0`.
  - 527 issues; 1,174 `*.test.ts` files; 13 CI workflows.
  - About 17.9k installer downloads, and update manifests fetched about 505k times: a real auto-updating install base. **[C, API]**
- **License and business. [C]**
  - Apache-2.0, except `enterprise/` (source-available, license key: whitelabel, admin, budgets, billing, SSO planned).
  - Paid **MausBot Cloud** (an always-on Fly machine): Personal, Pro and Max at $29, $49 and $99 a month. Team is $169 and Business $599 a month. Telegram, Slack and iMessage come only on Pro/Max (mausbot.com/pricing).
  - Its blog still says "we do not operate one [a server]" and "no paid tier," which is stale.
- **Traction outside GitHub is thin.** The only HN presence is the author's comment in the Sept 2026 "What are you working on?" thread (id 49709051). **[C]**

## 2. How it drives the CLIs

| Engine | Transport | Session | Ask / Edits / Auto / Full |
|---|---|---|---|
| Claude Code | `claude -p` with stream-json in and out; one retained process per thread (`server/drivers/claude.ts:1-2, 1155-1161`) | `--resume <id>` or `--session-id` (`:1461-1462`); `--system-prompt-snapshot off` | `default` / `acceptEdits` / `auto` / `bypassPermissions` (`:1132-1136`) |
| Codex | `codex app-server` JSON-RPC (`codex.ts:2-3`) | Codex thread id; `thread/start` or `thread/resume` | `on-request`+`workspace-write` / not offered / `auto_review` / `never`+`danger-full-access` (`codex.ts:357-384`); refuses to start if the sandbox Codex reports differs (`:388-397`) |
| Grok Build | ACP over stdio (`grok … agent stdio`), using the grok.com subscription login (`drivers/acp/grok.ts:1-2`) | ACP session, closed when idle (`acp/core.ts:615-621`) | native modes; Full also auto-answers leftover ACP permission requests |
| 19 others | ACP (Gemini, Cursor, Antigravity, Qwen, OpenCode, Kimi, Droid, Hermes, Cline, custom), Pi, OpenAI-compatible APIs (`drivers/builtIn.ts`) | per driver | `docs/approval-levels.md:209-223` |

- **Plumbing.** Drivers normalise into one runtime event stream, logged per thread as NDJSON (`harness/bus.ts:207`). The UI folds one SSE stream. State lives in JSON files plus SQLite. **[C]**
- **Claude isolation.** Bots run with:
  - `--strict-mcp-config` and `--setting-sources project` (`claude.ts:1190-1191`);
  - `claudeMdExcludes` covering `~/.claude/CLAUDE.md` (`:1321`);
  - `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`, so nothing outlives a turn's approvals (`:1328`);
  - a 0600 MCP config file. **[C]**
- **The "agent team." [C]**
  - Every Bot mounts an `agents` MCP server with **41 harness tools** (`drivers/agents-catalog-goldens/full.tools-list.json`). They include:
    - work and routing: `coordinate_bots` (work or `consult`), `post_to_room`, `start_thread`, `retry_thread`;
    - memory: `memory_update`, `session_search`;
    - proposals: `propose_routine`, `propose_profile`, `propose_model`, `propose_team_setup`;
    - credentials and logins: `request_credential`, `fill_login` (saved passwords from an encrypted store);
    - environment: `vm_exec`, `add_mcp_server` (saved switched off).
  - A **Chief of Staff** prompt names up to 40 teammates. It delegates, ends its turn and resumes when results return (`server/chief-of-staff.ts:5-40`).
  - Delegation runs through one **job runtime**: an assignment tree in SQLite with depth and budget limits, dedupe, an append-only event audit and a wake inbox (`docs/runtime-contract.md:1-49`).
  - Each Bot has its own workspace, `~/.openmausbot/workspaces/<botId>`. **Channels** add shared instructions, a working folder and responder rules. "Auto" rooms pick the responder with an external decision model (Jev or OpenRouter) and fall back to the lead (README:166-176).
- **Subscriptions and ToS. [C]**
  - It spawns the unmodified binaries, the policy-safe pattern.
  - Hosted sign-in pipes `claude auth login`, described as "the sign-in Anthropic permits for a hosted, unmodified Claude Code" (`docs/self-hosting.md:394-397`).
  - Gray areas:
    1. `server/plan-usage.ts:109-113, 610, 680, 847` reads the **OAuth access tokens** in `~/.claude/.credentials.json` (or the Keychain), `~/.codex/auth.json` and Grok's auth file, and calls undocumented usage endpoints (`api.anthropic.com/api/oauth/usage`, `chatgpt.com/backend-api/wham/usage`). Stock T3 does the Claude half too (`open-bots: vendor/t3code/apps/server/src/provider/claudeResetCredits.ts:154-175`), so this is a shared risk, not a differentiator.
    2. An opt-in **prompt-cache keep-warm** sends "Reply with the single word: warm" every 50 minutes on subscription logins (`server/cache-keepwarm.ts:6-14`, `drivers/claude-keepwarm.ts:21`). That is synthetic traffic on a consumer plan. **[I risk]**
    3. The paid hosted Cloud runs on consumer subscriptions, which research 11 §5.2 says needs the Commercial ToS. **[I risk]**

## 3. Approval cards

**What's gated. [C]**
- Native permission requests: shell, edits, MCP, and sandbox widening (held in every level but Full).
- The harness's own proposal cards: routines, profile/SOUL, model, skills, team setup, Bot deletion.
- Optional peer-comms cards (`server/peer-approval.ts:1`).
- Outbound connector calls.

Network is not a gated class; it is whatever the engine's sandbox does.

**Mechanism. [C]**
- **Claude** gets `--permission-prompt-tool mcp__ogb__approve` (`claude.ts:1287`). A stdio MCP proxy (`server/permission-proxy.ts`) forwards each ask over a per-thread 0600 Unix socket to the broker (`claude.ts:565-685`). The broker:
  - makes a card;
  - denies after **15 minutes** (`:572, 635-641`);
  - fails closed on duplicate ids and on asks that arrive after the turn.
- **Codex** uses app-server requests (`item/commandExecution|fileChange|permissions/requestApproval`, plus MCP elicitations; `codex.ts:1036-1099`).
- **ACP** uses `session/request_permission` option matching (`acp/core.ts:968-1000`).

**UI. [C]**
- The transcript card (`src/components/ApprovalCard.tsx:274-339`) reads "{Bot} wants to {action}", with the raw tool id, a `<pre>` of the input, an amber "held" note on why it still asks, and a status line.
- An action bar docked by the composer (`PendingApproval.tsx:233-290`): **Cancel turn · Deny · [Always allow | Always allow this session | Always allow this command] · Allow once**.
- Proposals show Cancel/Confirm, then an "applied" line with **Undo**.
- Cards can be answered **by voice**.

**"Always" semantics, compared with ours.**

| Decision | OpenMausBot | open-bots (research 14 §3.6, PLAN gate 3) |
|---|---|---|
| Allow once | Claude `{behavior:"allow"}`; ACP `allow_once` | T3 `accept` |
| Session allow | Claude: returns the CLI's own `permission_suggestions` as `updatedPermissions` (`permission-proxy.ts:171-188`). ACP: `allow_always` if offered, else the driver's exact-operation set for the native session (`acp/core.ts:622-624, 979`) | T3 `acceptForSession` (the same underlying behaviour, Grok persistence included); never `acceptAlways` |
| Persistent grants | **Exact command**: Bot + provider + cwd + byte-exact string; refuses credentials and `..`; max 200 per Bot (`server/command-allowlist.ts:9-45`). **MCP read tool** keyed to the exact server config, revocable (`approval-levels.md:125-134`) | our own "Always allow" rule, non-connector tools only |
| Connector tools | Pre-allowed at the CLI (`claude.ts:1214`) and gated in the harness's Composio relay: per-Bot app read/write scope; a verb classifier (`shared/outbound.ts:15-80`) triggers **"Send on your behalf?"**, held 9 minutes, "in every approval mode, Full included" (`index.ts:10332, 16519-16610`). Optional **daily allowance** (default `ask`, cap 25); grants **re-checked at dispatch** (`:16653-16680`) | Executor + `connectors-mcp`: outbound/destructive on the Claude ask list, a draft card, never session-allowed, writes refused without the sandbox |
| Unanswered | Permission → deny. **Question → "No answer was given — use your best judgment."** (`permission-proxy.ts:181`) | the card waits |

**Audit. [C]**
- `server/decision-log.ts:1-80` writes one append-only NDJSON file per month, mode 0600.
- Rows are redacted. Each records the kind (`auto-approved | card-shown | user-approved | user-denied | user-undone | review-would-*`), `source`, the deciding `rule`, an `unattended` flag and the `actor`.
- Retention is 180 days. Peer `ask_bot` cards are not covered.

**Gaps in the outbound guard. [C]** Full mode approves *before* the outbound check (`server/auto-approve.ts:105-107`), so a user-added MCP server's send tools run unprompted in Full. Only Composio keeps the card. The classifier is name-based.

## 4. Memory, scheduling, connectors, channels, mobile

- **Memory. [C]** `MEMORY.md` loads at most 200 lines or 24 KB, with a gauge. Alongside it: topic files, an archive and daily logs. `· until DATE` marks expiry. Credential-looking strings are redacted before they reach disk. Writes are atomic with mode 0600. There is an undo journal, and nightly upkeep is on by default (`docs/memory.md:19-60`). It is still the best memory UX in the space.
- **Routines. [C]**
  - Schedules: once, weekdays, every 5–1,440 minutes, cron with an IANA zone, and webhooks.
  - The confirm card shows the rule, zone and **next three dates**; "Nothing is scheduled until you confirm … no model runs in the background" (`docs/routine-schedules.md:7-10`).
  - Overlapping runs are skipped.
  - The webhook receiver has its own port, exposing only `/health` and `/hooks/*` (README:409-415).
- **Connectors. [C]** Composio (a hosted broker that needs a project key), zero-code custom MCP servers and MCP OAuth. Bots may only *add* servers, switched off.
- **Channels. [C]** None in OSS; Slack/Telegram/iMessage are paid Cloud features.
  - An external stdio MCP server lets Claude Desktop or Cursor drive the team, without approvals or credentials (`docs/mcp-server.md`).
  - A headless `openmausbot run` CLI serves scripts and CI.
- **Mobile. [C]** Native iOS/Android companions (QR pairing, HPKE credential transport) and a PWA, but **no closed-app push**: "Once iOS suspends or closes the app, new alerts cannot arrive" (`docs/ios-companion.md:55-57`, `docs/phone-web-app.md:23`).
- **Extras. [C]** Voice TTS and calls; Boat cloud desktops, a Cua Local VM, and opt-in host control.

## 5. UI

- **Tech. [C]** React 19, Vite, Tailwind, one reducer over SSE, shiki, mermaid, KaTeX, Vega-Lite widgets, 12 locales.
- **Screenshots. [C]**
  - A Telegram-style dark two-pane layout: a Bot list with triangular mascot avatars, a preview and a time.
  - A header with a model pill, call and computer buttons.
  - A right "Computer" panel with a live screen, "Runs on: Cloud box / This Mac / Off" and Routines.
  - The model picker is a T3-like provider rail.
  - Question cards use lettered options plus "Type your own answer."
  - It is clean but generic, and raw tool ids (`mcp__ogb__ask_user`) leak into chips.
- **Power-user features. [C]** ⌘K palette, new/jump/switch Bot, find, edit last message, shortcut sheet (`src/lib/keyboard-shortcuts.ts`), and right-click Bot menus. It is thinner than our F1 plan. **[I]**
- **Telemetry. [C]** PostHog is **on by default** (opt-out), with an email identify after an "email gate" (`src/lib/analytics.ts:4-23, 73-81, 110-118`).

## 6. Self-hosting and install

**[C]**
- Signed macOS DMGs; an unsigned Windows installer; a beta Ubuntu `.deb` and AppImage.
- `npx openmausbot` with arrow-key onboarding.
- `serve --tunnel|--tailscale`, and Docker Compose with Caddy.
- Pairing uses a 12-character, five-minute code and a 30-day cookie (`docs/self-hosting.md:404-417`).
- API keys are stored **in plaintext** with mode 0600 (README:471-472).

## 7. Security model and visible weaknesses

1. **Full access by default. [C]**
   - Applies to new Bots, threads, a Chief's teammates and **imports** (`docs/team-sharing.md:85-88`). On Claude, Full is `bypassPermissions`.
   - It needs no confirmation and can be set by "a bot or script calling the local API" (`approval-levels.md:28-34`).
2. **Loopback = owner. [C]**
   - `resolveLoopbackTrust` returns `owner` on the desktop and by default when self-hosted (`server/request-auth.ts:58-86`).
   - `cardAnswerRefusal` lets owner loopback answer any card, outbound ones included (`server/index.ts:1081-1086`).
   - The code admits it: "Known gap: … one curl from the bot they constrain" and "A shell can forge an Origin header" (`routes/bot-patch.ts:486, 500`).
   - The busy-Bot block on loosening is skipped whenever an Origin header is present (`:520-521`).
   - So a prompt-injected Full Bot can approve its own outbound card. **[I exploit, C path]**
3. **No OS sandbox for host Bots** (no bwrap or seatbelt in `server/`). **[C]**
4. **Self-modification applies at once in Full.** SOUL.md, skills, routines and model changes take effect immediately, with Undo (`approval-levels.md:25`). That is an injection-persistence vector. **[I]**
5. **Timed-out questions tell the agent to guess** (`permission-proxy.ts:181`). **[C]**
6. **Vendor clouds in core paths:** Composio, Boat, Jev/OpenRouter, PostHog. **[C]**
7. **Churn.** The code size in §0, a runtime rewrite that "replaces the two delegation systems, the six wake lanes, the dozen clocks…" (`runtime-contract.md:5`), and a security default flipped overnight. **[C/I]**

## 8. Compared with OpenBots

| Area | OpenMausBot | open-bots | Ahead |
|---|---|---|---|
| Stack | Owns everything; T3 only as a reference (`NOTICE`, `approval-levels.md:245-250`) | Stock pinned T3 + our web app | Them on breadth; **us on maintenance and upstream fidelity** |
| Engines | 22, incl. Grok Build | Claude + Codex | Them |
| Default posture | Full access, no sandbox | Approval-first, Supervised, sandbox required, bypass off | **Us** |
| Can the agent answer its own cards? | Yes, via loopback | No: `t3_pending_request_respond` denied, bearer-gated control API, BotState outside the Bot folder | **Us** |
| Approval UI | Card + docked bar, 3 kinds of "always", voice | Allow once / this session / Deny + draft card | Even; they have saved-command grants |
| Outbound | All-mode card (Composio) + allowance + recheck | Draft card; connector tools never session-allowed | Even; steal the allowance and recheck |
| Audit | Fleet decision log | Per-app audit (F5) | Them |
| Teams / rooms | Chief of Staff, job runtime, Auto routing | Rooms reserved; no CoS in v1 | Them, by far |
| Memory | Gauge, expiry, redaction, undo | Files: view, edit, search | Them |
| Connectors | Composio + custom MCP | Executor, local, no broker | **Us on purity**; them on catalog |
| Phone | Native + PWA, no closed-app push | PWA; Web Push planned | Them now; **push is our opening** |
| Sharing | Imports at Full | BotSpec lint, integrity, preview; approval-first | **Us** |
| Telemetry / licence | PostHog opt-out; open-core + paid cloud | None [I]; OSI, no paid tier | **Us** |

## 9. What to steal

1. **The decision log** (`server/decision-log.ts`): monthly, redacted, 0600 NDJSON with kind, source, rule, `unattended` and actor. Put it behind our control API, fed by T3 request events and connector calls, and show it in Details → Apps and a global Activity view.
2. **Outbound daily allowance + dispatch-time recheck** (`shared/outbound.ts`, `index.ts:16519-16680`):
   - per Bot: `ask` or `allow up to N per day`;
   - the card shows "{app} · {label}" plus the first 400 characters of the arguments;
   - re-read grants before dispatch.

   Classify by Executor manifest class, not verbs.
3. **An exact saved-command grant** (`command-allowlist.ts:20-45`): byte-exact command + cwd + provider, refuse anything that looks like a credential. This beats the prefix rules we know `env …`/`bash -c` bypass.
4. **"Held" notes on cards** (`auto-approve.ts:123-131`): "This sends something on your behalf, so it always asks first."
5. **Proposal previews and Undo receipts**: a routine confirm shows the rule, zone and next three dates; applied changes leave an Undo line.
6. **Detect the effective mode.** OMB reads Claude's `init` frame and warns once when `auto` silently ran as manual (`approval-levels.md:145-156`). We should check T3's effective runtime mode against the one we requested.
7. **`CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1`** on the bots instance, if T3 passes it through.
8. **A separate-port webhook receiver**, and an **external MCP control plane that excludes approvals** (v1.1 shapes).
9. **A `.openmaus.json` importer** (research 15 §2.7) that lands Bots approval-first and paused, as a switcher on-ramp.

## 10. What to avoid

- Full access by default and imports at Full; marketing that contradicts the defaults.
- Any approval path reachable from the agent's shell. Keep the control token and T3 auth out of anything the sandbox can read.
- "Use your best judgment" when a person didn't answer.
- An outbound guard that relies on name heuristics, or that Full mode skips.
- Opt-out telemetry and email gates in a "local-first" product.
- Undocumented usage endpoints and keep-warm pings; don't extend T3's own token read.
- 22 drivers, an 18k-line entry point, and vendor clouds in core flows.

## 11. Threat assessment and positioning

- **Threat: HIGH for mindshare, MEDIUM for our buyer. [I]**
  - It owns the "open-source Grok Bot alternative" term.
  - It ships about 100 commits a day and will out-feature us on breadth.
  - It now monetises.
  - Its weak points are exactly what super users care about: unsafe defaults, owner-loopback, no sandbox, brokers, telemetry, ToS-gray extras, churn.
- **Don't race them on features.** Position open-bots as **"the safe-by-default Bot app on stock T3"**:
  1. **Approval-first and sandboxed.** A Bot can't approve itself; connectors never get session trust.
  2. **No broker, no cloud, no telemetry.** Executor is local; it's OSI open source.
  3. **Rides T3.** T3's Claude/Codex fidelity, checkpoints, diffs and roadmap come free, and every Bot is an inspectable T3 project ("Open in T3").
  4. **Web Push approvals on the phone,** which they lack.
- **Moves.**
  - Ship the decision log and the outbound allowance in v1.1.
  - Publish a factual "Why approval-first" page.
  - Add the `.openmaus.json` importer.
  - Watch for them adopting T3 or reverting the Full default.

## Sources

- **Repo:** `milind-soni/OpenMausBot@9cedd311c14d936a54d21a0d356995f38e3ba635` (files cited inline).
- **GitHub REST API:** repo, releases, contributors and search counts (2026-10-14).
- **Web:** mausbot.com (home, /pricing, /blog/grok-bot-vs-openmausbot); HN 49709051 and Algolia.
- **open-bots:** research 11 §3.2 and §5, research 14 §3.6, research 15 §1.5 and §2.7, `docs/build/chat-fidelity-gaps.md`, `docs/build/PLAN.md`.
