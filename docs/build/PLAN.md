# OpenBots v1 build plan (orchestrated)

Source of truth for builders, reviewers and QA. Design reference: `docs/hld/mockup.html` (desktop / tablet / phone, light / dark). Architecture: `docs/hld/open-bots-hld.html`. Repo conventions: `AGENTS.md`, written by Phase 0.

## Principles for every agent

- **Ride T3.** Never edit `vendor/t3code`. Import `@t3tools/client-runtime`, `@t3tools/contracts` and `@t3tools/shared`. UI pieces copied from T3 live in `packages/bot-ui`, with their origin recorded in `SYNC.md`.
- **Users are power users.** Keyboard first, dense, transparent: model, approval mode, files and logs are always one step away. Keep onboarding short and skippable.
- **Surface-agnostic core.** Domain logic (Bots, rooms, routines, memory, connectors, feed derivation) goes in `packages/bot-kit` as pure TypeScript with no React. Electron, React Native, and Slack/Discord bridges will reuse it later.
- **Shareable by design.** `BotSpec` is portable: no secrets, no private memory. `BotState` is local. Rooms (group chats) are reserved in the types.
- **Safety.** Bots run approval-first. Never contact the user's live T3 server (`127.0.0.1:3773`, `~/.t3/userdata`). Tests use the fake provider; across the whole build, at most a handful of tiny real-provider smoke turns.
- **Design fidelity.** Match the mockup's tokens, spacing and patterns in both themes and at all three breakpoints. Tap targets ≥44pt on phone.

## Phases

| Phase | Work | Mode |
|---|---|---|
| R | Research gate (read-only): T3 churn & roadmap (13), chat implementation guide (14), BotSpec & rooms (15) → Fable review of the plan before any feature fan-out | parallel |
| 0 | Foundation: submodule + overlay, toolchain, own pinned `t3` server, bearer pairing, connection layer, responsive shell frame, feature registry, `bot-ui`, `bot-kit` types, test scaffold | serial (1 builder) |
| 0.5 | Chat core (defines the shared renderers in `bot-ui`) | serial (1 builder) |
| 1 | F1 Roster & power-user navigation · F2 Bot lifecycle & sharing · F3 Details/profile (routines, memory, usage) · F4 First-run, account & settings | parallel worktrees |
| 1 (track) | Connectors adapter (`packages/connectors-mcp`) | parallel, already running |
| 2 | Integration merge → full QA → fix loop → QA re-verify | serial + fixers |

## Review protocol (every feature)

1. The builder finishes on its branch: typecheck, tests and screenshots at desktop / tablet / phone in light and dark.
2. A **different** reviewer agent checks:
   - fidelity to the spec and acceptance criteria below;
   - fidelity to the mockup (renders it itself);
   - code quality and reuse of client-runtime;
   - no edits under `vendor/` and no contact with the live server;
   - tests are real and pass.

   The verdict is **SHIP** or **FIX** with a concrete list.
3. The builder fixes and the reviewer re-checks. At most 2 rounds, then the orchestrator decides.
4. Big or architectural questions go to the Fable advisor through the orchestrator.

## Feature specs

### 0.5 Chat core
- Route for a Bot's chat (home thread), rendered from client-runtime thread state and its visible turn items.
- Message rendering:
  - assistant text without a bubble, as Markdown (via T3's `shared` markdown pipeline or a copy in `bot-ui`);
  - user messages in a bubble tinted with the Bot's color;
  - a collapsible "Worked for Xs ›" step log (tool calls, reasoning);
  - centered event chips (routine created or ran, memory updated);
  - a pending row with the bobbing avatar and a short label.
- Cards:
  - **question:** lettered options, free text, multi-select;
  - **approval:** Allow once / Always allow / Deny, mapped to `runtime-request.respond`;
  - **secret:** T3 secret request;
  - **draft-card presentation** for outbound connector tools (approval requests whose tool is classified outbound: To / Subject / body preview; Send = accept, Discard = decline);
  - HTML render / attachment cards where T3 already provides them.
- Composer:
  - desktop: rounded composer with attach, model chip, approval-mode chip, mic placeholder and send;
  - phone: single pill;
  - while a run is active: steer or queue, and Stop (`run.interrupt`);
  - keyboard: Enter to send, Shift+Enter for a newline, ⌘. to stop.
- Behaviour: auto-scroll anchored to the latest message, history paging, reconnect, optimistic send.
- Pure feed-derivation logic lives in `bot-kit`, with unit tests.

### F1 Roster and power-user navigation
- **Desktop sidebar:** sections, attention states derived from `ThreadShell` (needs you / working / unread), Hidden Bots, Connect apps entry, account row with plan meter.
- **Phone home:** pinned big avatars with badges, then a list sorted by recency with label chips and status words. Pinned Bots are not repeated in the list.
- **Tablet:** two panes.
- **Command palette (⌘K):** jump to a Bot, routine or setting; run actions (new Bot, stop all, toggle theme).
- **Shortcuts:**

  | Shortcut | Action |
  |---|---|
  | ⌘N | New Bot |
  | ⌘B | Toggle sidebar |
  | ⌘\ | Toggle details pane |
  | ⌥↑ / ⌥↓ | Previous / next Bot |
  | ⌘1…9 | Pinned Bots |
  | ? | Shortcut sheet |

- **Rows:** pin, hide, mark read/unread.

### F2 Bot lifecycle and sharing
- **Create / edit Bot:** name, avatar (shape + color from the character set), label, description (operating rules), provider/model, runtime mode (approval-first by default), section, pinned.
- **Creating a Bot:**
  - creates a T3 project on a managed non-Git folder;
  - writes, via `projects.writeFile`: `bot.json` (BotSpec + local state refs), `CLAUDE.md` / `AGENTS.md` (persona template), `SOUL.md`, `USER.md`, `MEMORY.md`;
  - launches a pinned home thread with auto-settle off.
- **Starter templates:** Chief of Staff, Inbox Triage, Expense Manager, Research Analyst. Power users can skip them.
- **Export / import:** a portable `.openbot.json` (BotSpec + persona + starter routines, paused; never memory or secrets). Import validates the file and shows a preview first.
- **Lifecycle:** hide, delete (with confirmation), duplicate.

### F3 Details / profile pane
- **Identity block.**
- **Computer row:** status. Open T3's preview if it's available; otherwise a clear "not available yet" state. MVP: "not available yet" for every Bot, since agent tabs share the user's T3 browser sign-ins (FOUNDATION.md §11e, upstream ask 8).
- **Usage this week:** plan windows from T3's usage service, plus a per-Bot breakdown if derivable (document what is real and what is estimated).
- **Routines:** list / create / edit / pause / delete / "Run now" via `scheduledTasks.*` RPCs, bound to the Bot's home thread. Show the time zone. Creating a routine emits the chip in chat.
- **Memory panel:** list memory files, view and edit with save (`projects.readFile` / `writeFile`), search (`projects.searchContents`), "learned today" markers, show the file path.
- **Notifications:** per-Bot toggle (local preference).
- **Placement:** desktop pane, tablet drawer, phone bottom sheet with Done.

### F4 First-run, account and settings
- **Connect / pair screen:** server URL plus pairing token (paste or deep link). Remember connections. Show the version-skew warning against the pinned T3.
- **Provider readiness:** `claude` / `codex` logged in, via T3 provider status, with fix-it hints.
- **First Bot:** a 30-second path to a first Bot from a template, skippable.
- **Account sheet / page:** host, plan meter with per-Bot usage, appearance (light / dark / system), Hidden Bots, Connect apps (placeholder until connectors are wired), Settings.
- **Settings:** default provider/model, default runtime mode, notification preferences, shortcut list, server connections, and "Open in T3" links for raw access.

## QA matrix (Phase 2)

- **Layouts:** desktop 1440×900, tablet 820×1180, phone 390×844, each in light and dark.
- **Flows:**
  - pair / connect;
  - create a Bot from a template and from scratch;
  - chat with streaming (fake provider);
  - steer and stop;
  - question, approval and draft cards;
  - create a routine, then Run now;
  - edit memory;
  - export and import a Bot;
  - command palette and shortcuts;
  - reload persistence;
  - server restart recovery;
  - server-down and version-skew error states;
  - phone navigation (home → chat → profile → computer → back).
- Plus a small real-provider smoke test: ≤3 tiny turns.
- **Bug reports:** each one has steps, expected vs actual, a screenshot, severity and a suspected file.

## Don't disrupt the user's live T3 (mandatory for every agent)

The user does a lot of other work in their live T3 Code, which also hosts these agents.

- **Never touch the live servers.** Don't touch `127.0.0.1:3773` or `127.0.0.1:3774`, `~/.t3/{userdata,runtime,worktrees}`, any other live T3 install (`$OPEN_BOTS_LIVE_T3_DIRS`), or the user's installed `t3` binary (no update, service, auth or pair commands).
- **Keep dev state out of `~/.t3`.** All dev state lives under `~/opne-bots-dev/` (isolated T3 home, Executor data, caches, pids). Use the isolated server on port 4773 and bot-web on 5174.
- **Protect T3's git data.** The live T3 keeps checkpoint refs in this repo, so never touch `refs/t3/*`. No `git gc`, `prune`, `clean -fdx` at the repo root, and no force operations on `main` or `build/v1`.
- **Keep heavy work gentle.** Use `nice -n 10` (and `ionice -c3` if available) with limited parallelism, and never build or test the whole T3 monorepo. At most 2 heavy builds at once across all agents.
- **Use an incognito browser profile.** Preview browser tabs must use `profileId: "incognito"` and be closed afterwards.
- **Limit real-provider turns.** Agent runs use the user's Claude/Codex plan, so tests use the fake provider, with only a few tiny real smoke turns across the whole build.

## Runtime decision (2026-10-14): T3 as an npm dependency

- **Runtime:** open-bots depends on an **exact** `t3@<nightly>` version from npm (T3 publishes every nightly, with per-platform binaries). The `openbots` launcher starts `t3` in the background with an isolated base dir and port, supervises it, and serves the prebuilt bot-web. We never build or modify T3, so the server is always the stock binary.
- **Build time:** `vendor/t3code` stays as a submodule pinned to the **same tag**. It is used only so bot-web can compile against T3's unpublished client packages (`client-runtime`, `contracts`, `shared`), with a filtered install.
- **Lockstep:** CI fails if the submodule tag and the `t3` version differ. `t3:bump` moves both together, weekly or sooner, plus a nightly CI job against T3 `main`.

## Plan-gate decisions (2026-10-14, after research 13–15 + Fable review)

1. **Adapter now (Phase 0.6a).** Create a `packages/t3-adapter` skeleton with one file per area: `servers.ts`, `shell.ts`, `thread.ts`, `files.ts`, `routines.ts`, `bots.ts`.
   - It is the ONLY importer of `@t3tools/client-runtime` / `@t3tools/shared`, enforced with `no-restricted-imports`.
   - Move the existing direct imports into it: `features/threads/*`, `features/connection/*`, `lib/commands.ts`, `bot-kit/src/roster/attention.ts`, `domain/schemas.ts`.
   - The chat builder owns the `thread.*` read models and feed items. F2/F3 add their own slices.
2. **T3 "Home" (#15975) is not a Bot.** It is a per-environment overseer, i.e. Chief of Staff. Bots stay ours (project + pinned home thread + AGENTS.md persona + notes). v1 builds no Chief-of-Staff watch/wakeup feature; we skin Home if it merges.
3. **Permissions.**
   - Bots run on ONE dedicated "bots" provider instance with its own `CLAUDE_CONFIG_DIR` (one extra `claude login`), never the user's `~/.claude`. Bypass is disabled.
   - The user-level settings there:
     - deny T3's cross-thread tools (`mcp__t3-code__{t3_thread_send,t3_thread_launch,create_threads,schedule_task,update_scheduled_task,delete_scheduled_task}`);
     - deny edits to persona and harness files (`CLAUDE.md`, `AGENTS.md`, `SOUL.md`, `.mcp.json`, `.claude/**`);
     - put outbound / destructive / financial connector tools on the ask list (the names are app-scoped, so the rules are global);
     - use sandbox write-deny for the same files.
   - Bot threads are always Supervised. Routines are created by bot-web through RPC, not by the agent.
   - UI mapping: Allow once = `accept`. "Always allow" = our own rule, written for non-connector tools only. Never use `acceptAlways` (it means *deny* on Claude) or session-wide accepts for connector tools.
   - Connector allowlists, manifests and keys live outside the Bot folders. The adapter checks that its cwd matches the Bot it was registered for.
   - Codex Bots get no connectors in v1.
   - **Verify with one real tiny turn** that deny rules bind to SDK-injected MCP tools, before F2 relies on them.
4. **Launcher control API (0.6a).** The `openbots` launcher exposes a loopback, bearer-gated API that bot-web uses for writes outside project roots: the bots config dir, connector allowlists and manifests, and later the Executor connect flow and Web Push. It is a thin local helper, not a fork.
5. **BotSpec v1 (0.6b).** Adopt research 15 §2: schemas, a strict decoder and tests only. Bundles, signing and scanning come in F2.
6. **Dependencies.** Keep the T3-lockfile constraint. The escape hatch is documented in FOUNDATION.md.
7. **Sequence.** Foundation review fixes → 0.6a ∥ 0.6b → 0.5 chat core → F1–F4 in parallel → connectors wiring → integration + QA.
   - *Update 2026-10-14 10:40:* F2 (lifecycle) and F4 (first-run/account/settings) started alongside 0.5, since they don't depend on the chat renderers. F1 (roster/navigation) and F3 (details pane) start once 0.5 merges. Interface contracts: F4 owns `bot-kit/prefs` (`openbots.prefs.v1`, default model) and the adapter's `usage.ts` (F3 extends it). F2 owns BotState storage (control API `/v1/bots/:botId/state`), `/bots/new`, `/bots/import` and the Hidden Bots footer section; F4's readiness links to `/bots/new`. F4 owns the sidebar footer `account.row` (host, connection dot, plan meter, theme) at order 900 and "Connect apps" at 120; orders 100–119 are for F2's Hidden Bots. F1 does not build an account row.
   - *Update 13:00:* 0.5 chat core and F4 merged. F1 (`features/roster`) and F3 (`features/details`) started. F2 exposes Bot data from the shared module `apps/bot-web/src/lib/bots/` (`useBotDirectory`, `useBotRecord`, a BotState update helper) and owns the shared nine-shape `BotAvatar` in bot-ui, which chat uses too. F1 moves the raw "T3 projects" sidebar behind a Settings toggle. F3 adds a pure bot-kit hook for UI-created routine chips.
   - *Update 14:00:* F2 merged (`ccdffce`); the shared server was restarted and the control token rotated. **F5 Connectors wiring** started in parallel with F1/F3: Executor lifecycle and readiness row, control API fronting the Executor catalog/accounts/connect flow, per-Bot grants (allowlist, manifest, rules bundle, managed ask rules, launcher-written `.mcp.json` checked by `checkMcpJson`, `serverCommand` pinning), a Connect apps page (replaces F4's placeholder at order 120), an "Apps" details section with audit, and chat-detector sync. After F1/F3/F5 come integration and full QA.
   - *Update 16:45:* F1 and F3 merged; the shared server was restarted, so the launcher's memory route is live. **Full QA round 1** started on build/v1 (everything except F5); reports go to `~/opne-bots-dev/qa/full-qa-1/{BUGS,SUMMARY}.md`. F5 is in its security fix round; connectors get their own QA pass after it merges.

### Connectors v1 scope (2026-10-14)
- **No non-read connectors without the sandbox (decided 16:20, F5 review).** Without the Bash sandbox, an approved shell command can read the Executor keys and control token (`/proc/<pid>/environ`, key files) and call every app directly. So the launcher refuses write, outbound and destructive grants while the sandbox is unavailable or opted out, unless the user sets a separate explicit opt-in (`unsandboxedConnectors`), which comes with its own confirm and the warning "approving any shell command can give this Bot full access to every connected app". Read-only grants stay allowed. On hosts like this AL2 dev box, installing bwrap + socat restores full connectors.
- The connectors adapter refuses to serve unless the calling session's `CLAUDE_CONFIG_DIR` is the bots config dir.
- Claude Bots only. Codex Bots get no connectors until a key broker or a verified `deny_read` exists.
- **Bots run ONLY on the `claude-bots` instance in v1 (decided 2026-10-14, after GHSA-gqqj-85qm-8qhf: Codex inherited the user's ChatGPT-connected Gmail and sent mail), plus `fake` in dev builds.** Enforced by the adapter (`botProviderRefusal`: `t3.bots.createWorkspace`/`update`, a Bot thread's `setModel`) and the launcher (BotState writes: 409 `provider_not_allowed`); the forms offer only those, Codex shows "Coming later", and a Bot already on another instance gets a "provider isn't allowed" state with a one-click move (routines included).
- Routines run in the Bot's home thread with the **interactive** connector entry under Supervised mode, so any approval a routine needs waits for the user (expiry and digest UX in F3).
- v1.1: unattended proposal mode, via a separate routine workspace whose `.mcp.json` uses the unattended entry, and per-class "Always allow" (`--auto app:class`).

## Decisions taken by the orchestrator (2026-10-14 17:35; the user delegated: "make data-informed decisions")

1. **Sandbox on this AL2 host: enable it in user space, without root.** Data: unprivileged user and network namespaces work (`unshare -Urn` ok, `max_user_namespaces` 756176), so bubblewrap runs unprivileged; only the `bwrap` and `socat` binaries are missing. Install both under `~/opne-bots-dev/tools/` and put them on the PATH of the `claude-bots` instance only. No sudo, no system packages, nothing in `~/.claude`. Then Bots run sandboxed (the product default) and full connectors work here. *Done (sandbox-host branch): bubblewrap 0.12.0 (built from the signed AL2023 SRPM) and socat 1.7.3.2 (signed AL2 RPM) in `~/opne-bots-dev/tools/bin`, on the `claude-bots` PATH through its T3 instance environment; verify turn (e) passed (FOUNDATION.md §5a).*
2. **Host rules and skills stay OUT of Bot sessions.** Data: about 50 KB of `~/.claude/rules/*.md` and a listing of 159 host skills load into every Bot session (through parent-folder discovery, since Bot folders sit under `$HOME`). They're irrelevant to Bots and cost context on every turn. Exclude them in the bots `settings.json` (`claudeMdExcludes` plus skill overrides), never by touching `~/.claude`. The Bots' own safety lives in our persona harness. *Done (sandbox-host branch): `claudeMdExcludes` + `skillOverrides`; per turn 49.5 → 1.2 KB of instructions, 65 → 12.9 KB of skill listing; verify (f) (FOUNDATION.md §11b).*
3. **Host MCP servers a wrapper or `~/.mcp.json` injects stay blocked for Bots.** A publishing tool is an exfiltration channel and a wrapper's own server reaches the user's work systems; super users can opt a server in (with a confirm).
4. **Upstream T3 asks: draft, don't file.** Filing issues on a public repo publishes under the user's identity, so only the user files them. Issue-ready drafts live in FOUNDATION.md "Upstream asks"; filing them is a single `gh issue create` whenever the user wants.
5. **Prune QA pairings on the isolated dev server (4773 only)** after QA round 1: revoke `bot-web`/script sessions that are not connected and are older than 2 h. The user's live T3 is never touched.
6. **QA real-provider smoke: approved, 2 tiny turns** on `claude-haiku-5-5` via `claude-bots`, run sandboxed once item 1 is done.

## MVP: real Claude and Codex calls (user directive, 2026-10-15)
The user said: "this is important. ability to actually make claude and codex calls … I want complete MVP built." That changes v1:
1. **Real Claude end to end.** Every core flow runs on real Claude through the UI, not just the fake agent: the dev stack with `--with-claude` on the `claude-bots` instance. Real turns are now allowed for this: Haiku for most flows, Sonnet 5.5 (the default) for the default path. The budget is about 60 small turns, and the agent reports turns and tokens.
2. **Codex Bots move from v1.1 into the MVP.** They run on a hardened `codex-bots` instance: its own `CODEX_HOME` (never `~/.codex`), ChatGPT apps and connectors off (GHSA-gqqj-85qm-8qhf), the sandbox required, approval-first parity with `claude-bots`, and an MCP allowlist. Then `botProviderRefusal` is lifted for it in the adapter and launcher together. The order is design, a Fable review, build, a security review, then QA with real Codex.
3. **Real connectors** on one real app through Executor: deferred by the user ("Later", 2026-10-15) until real Claude and Codex are done.
4. **Fresh install** by README in non-dev mode in a scratch state dir, after 1 and 2.

## MVP tagged: v0.1.0-mvp (2026-10-16)
The final live re-check (`~/opne-bots-dev/qa/mvp-recheck/`) found:
- **Claude Bots: ship.** Readiness is green. The session edit grant works (chip, auto-allowed in-folder edit, an outside write still asks, Revoke), Bash exits 0, and delete is clean.
- **Codex Bots:** approvals, the gate and honest cards work. RC4-01 (an approved patch couldn't create a new folder) is fixed in v0.1.1-mvp, reviewed SHIP, so Codex Bots are no longer beta.

Every user-facing "T3" is gone. The tag is local only, not pushed. The dev stack now serves the built bundle on :5174, because the host's inotify limit is exhausted by leaked `dbus-daemon`s (user decision pending), so Vite can't watch files.

## Rule: T3 Code is an internal abstraction (user, 2026-10-16)
The user said: "T3 code is internal abstraction". User-facing surfaces never name T3: bot-web UI copy, cards, readiness, errors, toasts, CLI output, and the user sections of the README. Use "OpenBots", "the server" or "the app" instead. There are no "Open in T3" entry points in the product. Internal docs and code comments, plus a credits or architecture line, may still name it. Any user-visible "T3" is a bug.

## Pace reset (user: "why are we running so slow?", 2026-10-16)
The data: 55 merges into build/v1 in 24 h, 221 commits across branches, and build/v1 started on 2026-10-14. The time went on:
- review loops: up to 5 security rounds on one branch, and low-severity findings run as FIX rounds;
- three real-Claude QA rounds and two fresh-install rounds, each opening new fix cycles;
- T3 server restarts cancelling agents about 10 times, with work resumed or duplicated each time;
- two home-dir incidents that paused real QA;
- scope growing (Codex in the MVP, the fresh install).

New rules until MVP close:
- **One review round per branch.** FIX only for correctness or security at medium and above. Low findings and nits go to the backlog.
- **No new hardening branches before MVP close.** The host-side sandbox namespace check is deferred, since the hash pin already guards it.
- **Close order:** the Codex case-insensitive fix, then the RC3-08 session grant plus the path audit, then one short live re-check (a Codex file change and the Claude session grant), then tag the MVP.

## Real-Claude QA round 3: Claude Bots SHIP; Codex Bots pending (2026-10-16)
Every round-2 finding is fixed on real Claude, the Bash exit-1 P1 is fixed (7ccfac6), and the core regression passes. Remaining before the MVP is complete:
- **RC3-02:** Codex file-change cards are Deny-only (`/home` vs `/local/home` path spelling).
- **RC3-08:** the session file-edit grant.
- **Codex RC3-03 to 05.**

Then a short live re-check of Codex file changes and of the session grant. Details are in `~/opne-bots-dev/qa/real-claude-3/`.

## Fresh install re-check: 14/15 fixed, one new P1 (2026-10-16)
The README path works end to end, through install-cli and uninstall. The new P1, NEW-1: every Claude Bot Bash command returns exit 1 because Claude's cwd-tracking file under the new Bot-private TMPDIR fails (a regression from RC2-06), and an urgent fix is in flight. NEW-2 to NEW-5 are small and in flight. Details in `~/opne-bots-dev/qa/fresh-install/r2/`.

## Fresh install by README: no-ship, narrowly (2026-10-16)
Normal mode works end to end with custom state and ports (`~/opne-bots-dev/qa/fresh-install/`). The fixes are split three ways:
- **install, CLI and docs:** FI-01 wording, 03, 06, 07, 08, 14, 15;
- **Codex:** FI-04, 05, 10, 11;
- **app:** FI-02, 09, 12, 13.

**Decision on FI-01 (orchestrator, data):** keep Claude's built-in read-only allowance (`ls`, `cat`, `uname` run in the sandbox without a card, and the work log shows each). Carding every read would bury the cards that matter and break "Allow this session". Fix the README to say exactly that: anything that writes, sends or deletes waits for a tap, and read-only commands run in the sandbox without one.

## Codex Bots merged (2026-10-16)
`feat/codex-bots` is merged (b16b327) after Fable r1 and r2 and a security review, all SHIP. The live check passed on real Codex (gpt-5.6-luna on Bedrock), 4 turns and about 75k tokens: a command card where Allow once ran the command in the sandbox, and a file-change card where Allow once wrote USER.md. The canary shows nothing of the run in `~/.codex`, `~/.claude` or `~/.mcp.json`. Known gaps:
- connectors are off for Codex Bots;
- an approved command can read another Bot's folder (needs per-Bot profiles, v1.1);
- ~~Codex token usage isn't shown in the details pane yet;~~ shown (v0.6 V5, 2026-10-19: T3 records each Codex turn's tokens; one real Bedrock turn read 10.3k in the pane);
- T3's own UI can answer approvals past the gate (only the user, and it's documented in the UI).

## Real-Claude QA round 2: no-ship, close (2026-10-16)
All round-1 bugs are fixed except streaming, which is upstream. Blockers: RC2-06, Bot shells reading the user's Claude temp folder `/tmp/claude-<uid>`; RC2-08, no node or `$HOME` in Bot shells under the dedicated HOME; and RC2-03, "Set up" re-enabling claude-bots in dev. Details are in `~/opne-bots-dev/qa/real-claude-2/{BUGS,SUMMARY}.md`. Fixes are in flight: settings for RC2-06, 08, 03 and 04; chat for RC2-01, 05 and 07.

## Real-Claude QA round 1: no-ship, fixes in flight (2026-10-15)
Run on real Claude through the UI, 36 turns. Everything core works, but there are 3 High bugs: self-scheduling through background shell tasks, persona edits not applying until a session restart, and an unavailable model silently running Opus. There are also 7 Medium and several Low. Details are in `~/opne-bots-dev/qa/real-claude-1/{BUGS,SUMMARY}.md`. The fix groups:
- **claude-bots settings (launcher):** background tasks off, the launcher owns the model and output-style keys, T3 tools deny-by-default, dev without `--with-claude` really off, and host secrets plus title generation (already in flight).
- **Adapter:** persona reload, usage accuracy.
- **Chat:** streaming (upstream check), Stop vs pending cards, file-change content, the Lows.
- **Lifecycle:** delete removes transcripts and logs, the stale-port warning, intro recovery, the routine copy.

## Incident: OpenBots' T3 may have touched the user's ~/.claude and ~/.codex (2026-10-15)
OpenBots' T3 runs with the user's real `HOME`. In dev, `--with-claude` also enabled T3's built-in `claudeAgent` instance, which has no config dir of its own, so T3's capability probe and skill scan for it ran against the real `~/.claude`. That covers real-Claude QA round 1, round 2's start, and verify:bots-permissions. The Codex builder's first private T3 also left the built-in `codex` instance on, against `~/.codex`, and three early Codex runs sent startup telemetry to the user's Codex wrapper's collector, which appends under a state dir in `~/.codex`. The exact writes can't be attributed, because the user's own sessions write to both dirs all the time. No credentials were read or copied.

The fix, `fix/t3-builtin-instances-off`: built-in `claudeAgent` and `codex` are always off in OpenBots' T3, in dev and prod; every script that starts a T3 goes through that; readiness warns if they're on; and a canary test runs with a scratch `HOME`. Codex OTel export is off. Real-provider QA was paused until the fix merged.

**Closed (2026-10-16):** `fix/t3-builtin-instances-off` (9a95e8e) and `fix/t3-dedicated-home` (64b3d64) are merged. OpenBots' T3 and every Bot session run with `HOME=<state>/home` on Linux. Real paths are passed by env only, never copied, and the real home is hidden from Bot shells. The real-home canary e2e shows no change from OpenBots. Real QA has resumed.

**What a probe writes**, measured against a scratch HOME in the e2e control: through a vendor claude wrapper, its `rules/*.md`, `backups/`, its own state dir, `.setup-state` and `sessions/`, plus rewrites of `~/.claude/settings.json` and `~/.claude.json`. These are the same files the wrapper rewrites on every one of the user's own `claude` starts. At 22:4x the shared 4773 was restarted without `--with-claude`, so all built-ins there are off. The fix (always off, with empty homes; a canary e2e at 44/44) is under security review.

## Incident: Codex's sandbox left empty files in the user's home (2026-10-15)
Codex's bubblewrap creates an empty 0444 file at every denied path that doesn't exist. The Codex builder's test sessions left 12 of them in the user's real home and 2 in the dev state:
- `~/.kube`, `~/.netrc`, `~/.npmrc`, `~/.executor`, `~/.azure`, `~/.git-credentials`, `~/.password-store`;
- `~/.cargo/credentials{,.toml}`;
- `~/.config/{gcloud,git,op}`.

The builder removed them after checking each was empty and 0444, and the orchestrator re-checked that all are absent. Now the codex-bots deny lists name only existing paths, leftovers are reported with an `rm` hint and never auto-deleted, and offline check r4 covers it. Whether Claude's sandbox does the same is being measured on `fix/t3-dedicated-home`.

## Decision: no browser for Bots in the MVP (orchestrator, 2026-10-15)
T3's agent tabs use the persistent `default` profile, which is shared with the user's own browser-panel tabs and their sign-ins. Any Bot can also pass `profileId: "default"`. Nothing on our side can force a throwaway profile, and navigation has no host filter, so loopback ports such as the control API and the user's T3 are reachable (`ServerBrowser.ts:753-764, 1276-1300`; `preview.ts:138-174`). So:
- every `preview_*` tool is denied to Bots, and the launcher sets `enableAgentBrowserAccess: false` in its T3;
- the Computer row reads "Not available yet";
- upstream ask 8 (a per-thread throwaway context plus an origin denylist for agent tabs) is drafted, not filed.

Revisit when T3 supports isolated agent tabs. Branch `fix/bot-browser-isolation` is under security review.

## Final smoke: SHIP (2026-10-15)
The release candidate passed (716cdd2, re-run on 8510611): every flow worked at 3 sizes × 2 themes, with no bugs and no perf-merge regressions. There's nothing left of the rebrand in the UI. Details are in `~/opne-bots-dev/qa/final-smoke/{BUGS,SUMMARY}.md`. Done since round 3: the motion review 2 fixes, the streaming perf pass plus its nits, the rebrand, and this smoke.
Remaining before release:
- ~~the sandbox persona fix~~ merged c66977d after five security re-check rounds (Skill denied, host agents denied by name or fail closed, self-scheduling and cross-session tools denied, nested config never loads);
- ~~pruning QA pairings~~ done: 742 stale bot-web sessions revoked on the dev server (35 left: recent ones and the launcher);
- ~~worktree cleanup~~ done with the user's OK: 28 merged, clean worktrees removed (+28 GB free); their branches are kept;
- LICENSE (the copyright holder) plus the OpenBots trademark check and name claims: deferred by the user (2026-10-15, "we will do this later"); not a blocker until publishing.
Not covered by QA: real phone hardware, real-device perf traces, the Missed marker, the provider move.

## QA round 3 closed (2026-10-14 23:45)
All 15 round-3 bugs are fixed and verified (R3-001 was environmental). Rounds 1, the connectors round and round 3 are all closed. Remaining before release:
- motion review 2 fixes;
- the long-chat streaming performance pass;
- the OpenBots rebrand plus launch copy;
- a final smoke QA on the release candidate;
- pruning QA pairings;
- worktree cleanup.

## Name: OpenBots (user decision, 2026-10-14 23:10)
- **Brand:** the user chose **OpenBots**. Research 17 recommended Botfolk and flagged that an "OpenBots" RPA vendor exists (trademark risk) and that several OSS projects use the same name, so the user should get a trademark check and claim the npm, GitHub and X names and the domain under their own accounts.
- **Naming in code:**
  - The display name becomes "OpenBots" everywhere: UI, docs, README.
  - The CLI stays `openbots`, and the state dir stays `~/.openbots`.
  - Internal workspace packages stay `@open-bots/*` (unpublished), to avoid churn.
  - The share file extension becomes `.openbots.json`; import still accepts `.openbot.json`.
  - The published launcher package name is decided at publish time (`openbots` if free, otherwise scoped).
  - The local checkout folder stays where it is, because the user's live T3 tracks that path.

## Principle: destination cards fail closed (2026-10-14 21:00)
An outbound draft card must account for EVERY destination-bearing value in the tool input: structured fields, Gmail `raw` headers, duplicate or aliased keys, nested containers, and any address, id or handle found anywhere. A name is shown as authoritative only when it is resolved from an id by Executor or the manifest, never when the Bot supplies it. Anything not accounted for makes "View full request" mandatory, and Send stays disabled until the user has read it.

## Host hygiene (2026-10-14 20:40)
- Headless Chrome in our QA scripts leaked an orphaned session `dbus-daemon` per launch, each holding an inotify instance. The per-user limit is 128 and we reached 124, which could starve Vite, T3 and the user's own tools. The orchestrator killed today's 32 idle leaked daemons (no clients, started after 03:30), bringing it down to 92/128. 70 older idle ones (1–2 days old) were left, since they likely belong to the user's other work. Root fix in progress: `DBUS_SESSION_BUS_ADDRESS=disabled:` for every Chrome launch.
- Agents should stop their Vite when they aren't actively testing.

## QA status (2026-10-14 20:15)
- **Round 1:** 37 verified plus 6 audit items. Reopened: QA-017 and B13 (with the chat fixer). Open: QA-012 and QA-044 (lifecycle fixer), and QA-045 (chat fixer).
- **Connectors round:** 10 bugs, all fixed and merged.
- **Real-provider turns used:** 0.6a verify, MCP fix verify, F5 connector turn, host sandbox verify, plus 2 QA turns: 6 total. All tiny Haiku turns.
- **Decision QA-044:** new Bots default to Sonnet 5.5, with a cost hint in the picker.

## v1 scope after research 16 (2026-10-14 20:00; data in `docs/research/16-oss-alternatives-and-rakazo.md` §6)

The field has converged on our product shape, so we compete on DEFAULTS AND POSTURE: approval-first, a required sandbox, official CLIs, per-Bot connectors. We don't race on breadth.

**Adding before launch:**
1. **Push notifications from the launcher (ntfy):** needs-you, routine done, routine failed. Off until a topic is set. Web Push comes later.
2. **Honest routines:**
   - missed and overdue markers, with Run now;
   - `[SILENT]`/`NO_REPLY` folds into a quiet chip with no push;
   - `[ROUTINE_FAILURE]` sets the routine to failed;
   - plan-limit text shows "hit plan limit, resets …" and is never shown as the Bot's answer.
3. **Visible scoping:** a "Can access" line on each Bot, and outbound draft cards show the resolved destination and audience.
4. **A cap on automatic work:** 48 automatic runs per Bot per day by default, paused via T3 with a card offering Keep paused / Raise and resume, plus a warning at 80% of the plan window. The owner's own messages are never blocked.
5. **Audit-before-act and a hash-chained audit** (F5 batch).
6. **Claude-only Bots in v1** (Codex disabled until a hardened `codex-bots` instance exists). *Update
   2026-10-15:* the hardened `codex-bots` instance is built (docs/hld/codex-bots.md, Fable round 1
   APPROVE WITH CHANGES, every required change in; `verify:codex-bots-offline` 42 checks). Bots may
   run on it; connectors stay Claude-only.
7. **A creation intro turn:** the new Bot restates its role and asks 2–3 questions (no persona-diff interview yet).
8. **Rename before the first public push:** "open-bots" collides with five same-category projects. Candidates are being vetted; the final name is the user's call.

**Launch copy** leads with safety and posture. We don't claim "isolated", "tamper-proof", "always on", or exact per-Bot cost.

**Kept out of v1:** voice, native apps, our own containers, rooms and Chief of Staff, Telegram, Composio/Pipedream defaults, and telemetry.

**v1.1:**
- importers (Bot Directory, rakazo, OpenMausBot, Hermes, OpenClaw, agentcompanies);
- memory hygiene;
- exact saved-command grants and an outbound allowance;
- the unattended proposal mode with an effect ledger;
- rooms with handoff;
- a per-Bot Chromium profile;
- the decision log;
- a hardened `codex-bots` instance;
- partnership drafts (the user sends them).

## Decision: Bots may write USER.md (2026-10-14 19:40)
- USER.md ("About you") is how a Bot learns about its owner, and the persona tells it to keep the file current. So Bots keep write access, and the owner can edit it too (via the launcher memory route, QA-020).
- The `@`-import injection risk is covered by three layers:
  - Claude skips imports from outside the folder in these sessions;
  - `claudeMdExcludes` keeps host files out;
  - `~/.claude` and the host secret dirs are read-denied.
- The owner's saves escape unsafe imports. Revisit if v1.1 adds unattended runs.

## Motion and design-taste phase (2026-10-14 19:10)

- **Audit:** `docs/design/motion/` (AUDIT, OPPORTUNITIES, MOBILE, BREAK-UI, BUGS-FROM-AUDIT, 11 PLANS), produced with the emilkowalski skills in `.claude/skills/`.
- **Order:** plan 001 (tokens and primitives) first. Then 002–006 and 008–010 in parallel, once the chat/details QA fixer has merged, since 003 and 004 touch chat files. 007 comes after 006, and 011 after 002.
- **Decisions:**
  - plan 005 step 5 (hold roster reorder while the pointer is over the list): ADOPT (the Linear/Slack pattern);
  - plan 002 optional theme crossfade: SKIP (instant is right for power users);
  - plan 008 Undo on the hide toast: ADOPT;
  - phone pin captions and grid cap: Fable to rule (it revisits the round-3 ruling).
- **Audit bugs:**
  - B5, B10, B11, B12, B16: lifecycle fixer;
  - B6, B8, B14: roster fixer;
  - B7, B9, B13: chat fixer;
  - B3: F5 builder;
  - B1, B2, B4, B15: inside motion plans 001, 011 and 009.

## Follow-ups backlog (from reviews; none block v1)

- **QA pass 2 UI leftovers (fix/qa-2-ui):** the three design notes are done (a disabled model chip says why; a once routine says "It sends this:" and "Done"; turning push on sends no stale push).
  - Sending while scrolled up follows only this tab's sends and steers; a queued message (the tray) doesn't scroll.
  - A fresh-chat routine's "Created routine" chip shows it as the home chat first saw it: `recordRoutineCreated` skips thread-less routines, so a "run at your time" shift isn't recorded for them.
  - Rows that may carry the Bot's words get only whole sentences of the server's own (`serverSentence`): a server error with "thread" inside a longer sentence still shows as the server wrote it.

- **verify:bots-offline vs bwrap mount flakes:** like the Codex suite (fix/codex-r3), name a command whose sandbox bwrap could not set up ("Can't bind mount /oldroot/ on /newroot/") and run that session again; the failures come in bursts while other sandboxed suites run on the host ((k), (ro), (n), (f) control seen failing that way, each passing alone).
- **macOS case-insensitive write denies:** measure Seatbelt's path matching for Claude's Bash `denyWrite` (persona files, `.claude/`) and Codex's own profile against case variants (`agents.md`, `.CLAUDE/`). Linux bwrap denies are mounts (casefold-safe), Claude's Edit/Write rules match in any case (verify:bots-offline b-case), the Codex patch gate folds names (fix/codex-r3).
- **Chat fixes nits:** cancel the usage history pager on unmount; prune routine-snapshot keys for deleted Bots/threads and cap their total size; bullet side for RTL list items.
- ~~**Host secret read-denies (accept for v1):** extend `hostSecretDirs`/`Files` with `~/.git-credentials`, `~/.config/gcloud`, `~/.azure`, `~/.cargo/credentials`.~~ Done (fix/host-secrets-titles): those plus `~/.codex`, `$CODEX_HOME`, `~/.config/op`, `~/.password-store`, `~/.local/share/keyrings`, `~/.config/git/credentials`, `~/.cargo/credentials.toml`; `verify:bots-offline` (r) (FOUNDATION.md §11).
- **Cross-tab freshness:** an edit made in another tab shows only once this tab gets focus (by design); consider a BroadcastChannel nudge for side-by-side windows.
- **Bots messaging listener (v1.1):** drop `CLAUDE_CODE_MESSAGING_SOCKET`/`_TOKEN` from the claude-bots env so same-user sessions can't inject cross-session messages into a Bot (today it's same-user only, sockets are 0600, and approvals still gate every action).
- **PR watches vs session restarts:** leave `pull-request-watch:` task ids out of `toThreadSummary`'s background count. Bots can't create PR watches (the tools are denied), so this is low.
- **Draft key:** `sessions.tsx` should reuse `composerDraft.ts`'s `draftKey`/`readDraft`.
- **Retry nits:** hide Retry when our own image pre-check refused (it can't succeed); show a failed bubble's images; count Stops from the roster and T3 web for the refused-steer fallback.
- **Bot shells and node:** mise's node and a wrapper's bin dir sit under the now-hidden real home, so `node`/`npx` may not run in Bot shells. If Bots need node, re-allow the node install dir read-only (not the wrapper's). Being checked in real-Claude QA round 2.
- **Credential helpers under the dedicated HOME:** a host whose AWS credential helper hard-wires a path under `$HOME` would fail login under the dedicated HOME. Readiness flags a failed login; `OPEN_BOTS_HOME_POINTERS` covers helpers that take an env pointer.
- **Codex usage in the details pane:** it shows "tokens not reported" for Codex Bots; wire Codex's usage reports through.
- **Codex chats kept in Codex's own SQLite (decision, 2026-10-16):** `state_5.sqlite` and `thread_history_1.sqlite` in codex-bots' `CODEX_HOME` keep a deleted Codex Bot's thread list and history. Codex can't delete a thread, and the files are live and shared, so OpenBots leaves them, as it does T3's database, and the delete dialog lists them under "Kept". Revisit if Codex adds thread deletion.
- **Decision RC3-08, "Allow this session" on Claude file edits (orchestrator, 2026-10-16):** T3 resets Claude's `acceptEdits` mode before each prompt (`ClaudeAdapterV2.ts:8227-8229`), so the grant silently lasted one turn. Fix on our side: the adapter keeps a session grant for Claude file-change cards. It covers only paths inside the Bot folder, never persona or protected files, never Bash, MCP or connectors. It is keyed to thread plus provider session, ends on restart, Stop or Revoke, and is never persisted. The feed shows auto-allowed edits, and a "Edits allowed this session · Revoke" chip shows the grant.
- **bot.json compare-and-swap:** saves re-read state and bot.json just before writing (a few ms window remains). A launcher-side conditional bot.json write (CAS on the digest) would close it.
- **Sandbox trial, host-side namespace check (deferred post-MVP):** compare the sandboxed child's `/proc/<pid>/ns/*` with the launcher's, so a printing fake fails even without the hash pin.
- **Post-MVP roadmap from research 18 (Grok Bot changelog gap):**
  1. the phone loop: PWA, push, Tailscale Serve;
  2. narrow saved rules;
  3. files in and out;
  4. routine proposals, one-time reminders and time zones;
  5. search;
  6. connect from the chat;
  7. side chats;
  8. handoffs, then Rooms;
  9. a browser per Bot (upstream ask 8);
  10. chat polish.

  Bugs found along the way (all fixed on `feat/search`, 2026-10-16):
  - in-browser notification switches showed nothing: removed (below);
  - the import notice pointed to webhook routines the dialog can't create: it now says they are
    left out because OpenBots can't create them yet;
  - Bots could request a secret no allowed tool can use: `request_secret` is denied with the rest
    of T3's tools, and the persona rule and lint copy that promised it are gone.
- **Chat polish, roadmap item 10 (built on `feat/chat-polish`, 2026-10-16):** message actions
  (a hover toolbar with the time, React, Quote, Copy, Send again, and Edit on your last message; a
  long-press sheet on phones), reactions kept in this browser and never sent to the model,
  quote-replies (above the composer, sent as Markdown quote lines, shown as a card that jumps to
  the quoted message), Show more on long replies (except the newest), and Settings › Appearance ›
  Colored bubbles. Decisions: T3 rewinds a thread only to a ready git checkpoint and only through
  its Claude and Codex adapters (`checkpoint.rollback`, CommandPolicy `ensureRollback`); Bot
  folders never hold git, so their checkpoints are `missing` (probed on a private server) and no
  Bot chat can rewind: "retry from here" is Send again (a new message, nothing taken back) and
  editing your last message is Edit as a new message; a raw thread in a git repo could rewind
  later. Reactions are per browser (one owner; a launcher store would sync them across devices).
  A quote of a reply is its rendered text, not its Markdown. The bubble tint never followed the
  Bot's color (a :root custom property keeps its own `--bot`): the chat now recomputes its
  derived surfaces in its own scope. Not done: link cards, a recent-emoji row, Delete on a failed
  send, the "acknowledge before long work" rule.
- **Files in and out, roadmap item 3 (built on `feat/files`, 2026-10-16; design
  `docs/hld/files.md`):** any file (25 MB) attached in a Bot's chat is uploaded into its `inbox/`
  by a launcher route that writes only there, under a name the server makes (protected names get
  `upload-`), through the open folder so no link at any level is followed, with a quota (200 MB,
  300 files); the message names each file on its own line and the bubble shows cards. A Bot
  delivers by writing `out/` and linking it; the reply shows cards, the details pane a Files
  section, `/bots/:slug/files` both folders, and one viewer previews raster images, PDF (the
  browser's viewer in a new tab), text, Markdown and CSV. Downloads are attachments with nosniff and
  a sandbox CSP. Decisions: the type is sniffed from the bytes and HTML/SVG are text (no same-origin
  rendering, no iframe); files upload on send, not on attach (no orphans from removed chips, and the
  phone's scope has no inbox delete); images the model takes still go as images; the chat's
  Markdown leaves relative links as text; Codex delivers text files only (apply_patch). For phase C,
  `files.mjs` exports `FILE_ROUTE_SCOPES` (`upload` and `files` device-allowed, inbox reads and
  removal `admin`). Not done: folders and bulk download, image thumbnails in lists, range requests.
- **Routines you can ask for, roadmap item 4 (built on `feat/routine-proposals`, 2026-10-16;
  design `docs/hld/routine-proposals.md`):** the persona's rule (RC2-07) now has a Bot propose a
  routine as a fenced `openbots-routine` block; the chat shows a card (what, the exact prompt as
  text, when on the owner's clock with the next runs, where, runs a day against the cap) and only
  Create routine makes it, through the dialog's own path, once per card. One-time reminders and a
  time zone per routine, in proposals and the dialog. Decisions: T3 has no one-shot or zone
  (`Schedule.ts`: interval, fixed_time on the server's wall clock, webhook), so a once reminder is a
  T3 interval of the time left that the launcher's limits worker pauses after it ran (missed if its
  time passed; a drifted interval corrected), and each routine's wall time and zone live in the
  launcher's routine clock (`<state>/control/limits/clock.json`), from which the worker re-times
  the T3 row across either zone's DST. The install's zone comes from the first browser and is set in
  Settings › Routines; the pane never shows the server's "UTC" again. A proposal over the cap alone
  can't be created. Not done: webhook routines in the dialog and the GitHub/Linear/Sentry presets
  (they need public ingress), cron, routine hits in ⌘K; upstream ask 10 (native `at`, `timeZone`)
  stays optional.
- **Search, roadmap item 5 (done on `feat/search`, 2026-10-16):** an adapter slice over T3's
  `orchestration.searchThreads` (`t3.search.messagesAtom`). T3 returns ONE match per thread (the
  person's messages first, then the newest), so ⌘K's Messages group and `/bots/search` show each
  Bot's best match and say so ("Open it to find the others there"); the chat's ⌘F finds the rest.
  ⌘K lists messages after the Bots, commands and settings it ranks; a quoted query is messages
  only (Grok 0.68). A result opens the chat with the find bar on the query and pages back to the
  message (bot-kit `locateMatchRow` matches T3's snippet; T3 sends no message id). ⌘F searches
  the loaded messages' DOM with CSS Custom Highlights (no re-render, survives streaming), counts
  newest first, and loads older pages until it finds one (25 per step). The phone home gets a
  search field that opens `/bots/search`. Not done: memory-file and routine hits in ⌘K (the
  Memory page has its own search), attachment names, unread-first ranking.
- **Decision, in-browser notifications (research 18 bug 1, 2026-10-16):** remove the switches,
  don't wire them. The approved phone-loop design (docs/hld/phone-loop.md §5.5, phase B) replaces
  "In this browser" with "This device" (Web Push) and says the page never calls
  `new Notification()`, so there is exactly one notification per event on each device; wiring them
  now would add a second path that phase B deletes. Settings' "In this browser" section is gone,
  and the details pane's per-Bot switch is the launcher's `mutedBots` only (kept while push isn't
  set up, with a Settings link). bot-kit prefs drop `notifications` and `bots`; old documents keep
  the keys, unread. (A wired version passed its e2e on this branch first; it was taken out once the
  design landed on build/v1.)
- **Sensitive-file cards in an acceptEdits turn (high priority after MVP):** when a Claude file-change card arrives with no suggestions (for example `.vscode/settings.json`), the user's own "Allow edits this session" makes T3 add a bare session `Write` allow, wider than the label says. Offer only Allow once on such cards.
- **Saved approval rules: building** (design in `docs/hld/saved-rules.md`; Fable r1 APPROVE WITH CHANGES in `design-review/saved-rules-r1.md`).
  - **Answerer:** a launcher-side answerer replies Allow once; there are never Claude allow rules.
  - **Command rules:** an allowlist of programs.
  - **Destination rules:** internal destinations and the user's own addresses only.
  - **Deny race:** a user's Deny suspends a rule that raced it.
  - **Build order:** first the shell rc pin (`fix/bot-shell-rc`), then the edit kind, the command kind, and web-host/destination.
- **Phone loop: building phase 1** (design `docs/hld/phone-loop.md`; Fable r1 APPROVE WITH CHANGES in `design-review/phone-loop-r1.md`).
  - **Phase 1, loopback only:** the installable app, Web Push (needs-you, test, opt-in reply-ready), the badge, and the "waiting on your computer" banner. The service worker sits behind a launcher flag.
  - **Phase 2:** reminders and presence.
  - **Phase C (remote via Tailscale Serve):** the gate with canonical paths and pipe-after-101, no `filesystem:read` on the phone session, and a mandatory owner check.
- **Bot shell HOME config (low):** at ensure, warn if `/etc/zshenv` sets ZDOTDIR. Decide whether to pin `GIT_CONFIG_GLOBAL`, `NPM_CONFIG_USERCONFIG` and `PYTHONNOUSERSITE` for Bot shells (it breaks the per-Bot .gitconfig), or document that approved commands may run config the Bot wrote in its shell HOME. Everything still runs in the sandbox, so this is about honest cards, not escape.
- **Phone loop phases 1 and 2 merged.** Low item: start the presence `lastInput` at none, not at page load, so a restored tab doesn't count as attention. Next is phase C (remote via Tailscale Serve with the gate, device tokens, a device-scoped rule-claim route). Low items: refuse launcher ports at endpoint parse in dev, and note the per-Bot push Topic pseudonym in the design.
- **Phone loop phase C merged** (d099e13; security rounds 1-5, SHIP). Remote access over Tailscale Serve: the gate, mandatory owner check, device tokens bound to this origin, every route scoped (fail closed, completeness test, files routes included: a phone reads `out/` and uploads into `inbox/`, listing/opening/removing `inbox/` stays on the computer), pairing, Settings › Devices, renewal, revoke, drift turns it off. On Linux every launcher write goes through open folders (`writeThroughFds`); off Linux a phone reads only root-level memory and bot.json and can't write into folders.
  - Backlog: on macOS a Bot could still race the computer's own path-based writes (predates phase C; phones can't reach it; needs macOS fd support, e.g. a small native helper or `F_GETPATH`). NITs: an EACCES during a write names `/proc` path parts ("7/memory") instead of the folder; folders that are write-and-search only (0300) now refuse writes (`O_RDONLY|O_DIRECTORY`).
- **Side chats merged** (d52cdf6; code r2 SHIP, design r2 SHIP; roadmap item 7). Follow-ups merged (7a8dfe0, both SHIP): the grouped routine row unfolds on tap, run rows titled by when they ran, desktop routine row truncation, copy nits; `homeThreadId`/`previousThreadIds` admin-only on the state route (a phone could point Bot A's sweep at Bot B's home log); refuse thread ids shaped like a server-made id's truncated log name.
  - Backlog: a phone's server session can delete a chat directly (`orchestration:operate`), skipping the launcher's narrowed sweep; its transcripts stay until the Bot is deleted. Consider a periodic sweep of sessions whose thread no longer exists. Archived routine runs aren't counted by the cap.
  - NITs: runs in the same minute look identical in the grouped row (add seconds or "2nd run" only then); the look-alike log-name check assumes UUID project ids (true for every Bot bot-web makes).
- **Post-MVP QA-1 fixes and saved-rules follow-up merged** (2065ae5, 55893e0; independent review SHIP both rounds). Residual: a Cancel pressed in the server's own web UI reads as nobody's answer (the server records no answerer), so that card can offer Allow next time; saving still needs the owner's click on the exact text. Pushes and the roster say "use the web" for web cards (they can't see Claude's record).
- **QA post-MVP pass 2** (`~/opne-bots-dev/qa/post-mvp-2/SUMMARY.md`): no-ship for phones (B1 P1: minified CSS `.48s` read as 0.48 ms, so every tap is a long press), ship for desktop. B1 fixed and merged (1824440; nits: e2es don't warn on a stale `dist`, `preview:web` defaults to 5174 when `OPEN_BOTS_WEB_PORT` is unset). Fixing on `fix/qa-2-runtime` (merged ab704df, review r3 SHIP; residual: a routine can fire once if the host's models change while it's due within 5 s of a restart: B2 a deleted side chat's transcript rewritten after the sweep; B3 an unavailable model silently runs on Opus on Bedrock; B4 a model failure reads as the Bot's words), `fix/qa-2-ui` (merged 722f539, review r2 SHIP: B5 a user-visible "T3 Code restarted" chip; B8 user-visible "thread"/"T3" strings and a wider check guard; B6 roster stuck after offline; B7 send while scrolled up; P3s).
  - QA infra note: a stray partial `/tmp/.git` (Oct 15, not a valid repo) can make Claude attach git status to Bot turns whose state lives under `/tmp`; QA stacks should use a scratch dir outside `/tmp` root or set `GIT_CEILING_DIRECTORIES`.
- **Decision (copy):** "run" stays for routines, the owner's own automations ("Run now", "5 runs", "Ran once"): it's plain product language there. It stays out of agent internals (a Bot's turn, sessions, delivery). "T3", "T3 Code", "t3-code" and "thread" never appear in user-facing text (the check guard covers "thread" since `fix/qa-2-ui`).
- **Decision (handoff answers):** render with a safe-subset renderer that is complete by construction (paragraphs, bold/italic, inline and fenced code with the info string as plain text, lists with source numbers, quotes, ATX headings, links as "text (address)"); everything else shows as its source text. Defence in depth: the answer's tokens must appear in order on the page, else plain text with chips. Refinements (rounds 5-6): a single `*` is never emphasis (italic only from `_x_`) so `ls *foo*` keeps its stars; literal blocks wrap and runs of 4+ spaces show as a chip, so nothing is pushed off screen. Why: three review rounds kept finding GFM constructs (definitions, extra table cells, fence info strings) that hide words from the owner; full GFM can't be made faithful against adversarial input cheaply.
- **Security (launcher → server login):** the launcher's workers sent their server bearer to whatever listened on the server port (a port squatter, e.g. another user's program on a shared host, received orchestration:read+operate tokens; reproduced). Merged b353414 (review r2 SHIP: no request reached a squatter at start or in the restart gap): every credentialed connect is gated on our own process group owning the listening socket (listener.mjs), fail closed; a failed gate revokes the launcher's sessions; the CLI's start success requires the same check. Must land before v0.2.
- **QA final pass for v0.2** (`~/opne-bots-dev/qa/v0.2-final/SUMMARY.md`): no-ship until H1 (P1 regression from handoffs: owner messages outside the server's ~20-message view count as automatic work, so caps trip and routines pause). Everything from QA-2 verified fixed on the production build. Merged: `fix/handoffs-qa` 76e207a and `fix/v02-copy` 3e13d78 (both r2 SHIP); follow-up `fix/handoffs-queue` (more queued owner messages than the server's view count as automatic; over-counts, safe). Were: `fix/handoffs-qa` (H1, H2 the Always-allow button off screen at 390, H4 wrong busy state, H5 a lasting paused notice) and `fix/v02-copy` ("run" for a Bot's turn, Computer copy, server lines in `openbots logs`, Rules loading state). Then the port-squatter fix (`fix/cli-polish`), a short recheck, and the v0.2.0 tag.
- **v0.2.0 tagged** (2026-10-17, on build/v1 after eefbd09): release recheck GO (check --build 2,610 tests; every offline e2e green; the H1 repro 15/15: 60 owner messages plus 15 queued count 0 automatic work; fresh install from the README). Follow-up: three e2e scripts assert old copy (usage-backfill "runs", lifecycle-cleanup and chat-claude-fixes "T3") and chat-claude-fixes imports dev-only modules on the production build. Next: the backlog, the per-Bot browser (needs upstream), Rooms.
- **v0.3 polish 1 merged** (2f83fbd, review r2 SHIP): handoffs in the roster and badge, side-chat titles from the first message, long-press in Chats, the phone header, legible Stop copy. Decisions: the cross-device rename gap (a chat renamed to exactly a generic title on another device can be retitled) is accepted; the handoff ledger read cache must fail closed exactly as before.
- **v0.3 backlog 1 merged** (review r2 SHIP): orphaned chat sweep (deletedAt only; a missing record or an unreadable home chat blocks the Bot), archived runs in the cap, same-minute runs, write error names, the sandbox trial's holding shell. Residual: a chat created and deleted between two sweeps without bot-web recording it isn't found; a deliberately reset server leaves the Bot blocked with an hourly log line.
- **v0.4 "Simplify" plan** (`docs/build/v04-plan.md`, Fable, from research 19–21, simplify-v04 and install-v04): quiet UI (three surfaces, decision dock), `npx openbots` with an always-on service, one origin plus Tailscale Serve and a terminal QR for a Mac mini or personal server, streaming readiness for upstream #17270. No vendor-specific providers (owner, 2026-10-17: a general open-source tool like T3 Code). Streaming: work with what T3 provides (owner, 2026-10-17): no word-by-word reveal and no upstream comment on #17270; Claude streams when T3 fixes it. Awaiting the owner's go and decisions (Funnel in v0.5, npm name, a Mac).
- **v0.4 building** (owner: "build all in 0.4 in parallel", 2026-10-17). Remote access: T3's way of applying Tailscale Serve plus T3's QR and pairing, with our reviewed phone protections kept. Merged: M7+M6 (569267d), M4 (971d3fc), M1 (19a52b6), M2+M3 (3b71791; residual LOWs: Ctrl-C before the health wait leaves the new version current; a read-back failure on an empty crontab says "removed again" while our lines stay; the npm-install path for a release that changes the server pin has no e2e). M5a decisions dock merged (bac5b51), M10 merged (83db0d8). M5b merged (1a92082; follow-ups: shorten the 390 sandbox row and link the no-root guide; chat-polish and routine-proposals still open bare /settings). fix/dock-question merged (b2764df; P1: a docked question card kept Answer disabled). In flight: feat/v04-one-tree (publish/clean's generalisation into build/v1). Next: M9 (docs, fresh-install QA, final QA, push). Next: M5 (UI batches B and C) after M1; M9 (update/uninstall, docs, fresh-install QA) last. Deferred: macOS bring-up until a Mac is available; npm name claim is the owner's call.
- **Decision (sandbox):** bubblewrap 0.12.0 or newer is required; the prebuilt tools ship 0.13.1. Why: CVE-2026-87766 / GHSA-pxhw-h44j-8pfx (high, CVSS 8.8): before 0.12.0 bwrap can follow a symlink out of the sandbox during setup, and a Bot can plant symlinks in its own folder (verified by the M7 review). Recorded 0.11.0 installs get a warning and are replaced by the pinned prebuilt.
  - M7 merged (569267d). Follow-up: an old *system* bwrap is warning-only (distros backport); add a functional symlink probe to the sandbox trial (validated against a real 0.11.x and a patched distro build before it blocks) and drop the warning when the package changelog names CVE-2026-87766.
- **Decision (install):** `openbots update` refuses npm registry updates until the package name is claimed and a verified source is configured (an unclaimed `openbots` would let whoever claims it run code on every updating install); updates take a local tarball or pinned URL with a sha256. Uninstall never disables lingering (it can stop the user's own T3 service). `--purge` removes only directories OpenBots created.
- **Published** d0cc6c8 to github.com/hrishikeshmane/open-bots main (private), 2026-10-18: one squashed commit on the Initial commit, from `publish/clean` (scrubbed: machine- and company-specific defaults became env vars, see FOUNDATION §11l on that branch). Next: bring `publish/clean`'s generalisation back into build/v1 so there's one codebase, with this host's settings in a local, uncommitted env file. Was: **Publishing** (owner, 2026-10-18): GitHub repo hrishikeshmane/open-bots, private for now, MIT. One squashed commit on top of its Initial commit, authored with the owner's personal email; nothing company-internal or machine-specific in the tree (a detached agent scrubs `publish/clean`). Builders now run detached from the server (`bg-agent`, outside the repo) so restarts stop cancelling them.
- **One tree** (`feat/v04-one-tree`, 2026-10-18): `publish/clean` merged into build/v1's v0.4 line, so the published generalisation and the newer features (M10, M5a) are one codebase. Host-specific protections live in `<root>/config/host.env` (0600, never committed; install.md "Settings for this machine", FOUNDATION §11l): the launcher applies it on every command, dev and installed, over the shell's values; `openbots status` says `host settings: N`. On this host the file restores build/v1's built-in denies exactly (the Bots' Read and sandbox deny lists and live-T3 refusals match d8c8e24's). Residual: `OPEN_BOTS_CODEX_NATIVE` is a fixed path, where the old code followed a wrapper's current Codex version; after a wrapper updates Codex, edit the path.
- **v0.4 M10, connectors from the UI** (owner: a MUST feature, 2026-10-18): no CLI needed. Setup and a "Turn on apps" button start Executor; apps are added from OpenBots' own Connect apps page via Executor's API (custom sources if Executor supports them); a clear three-step empty state. Merged 83db0d8 (security r3 SHIP): presets Notion, Linear, Atlassian (vendor docs cited); Slack (no dynamic client registration), GitHub (an app per host) and Google (preview, own Cloud client) point to Executor. A live OAuth sign-in through a preset needs the owner.
- **Decision (apps):** Executor ships no default catalog feed (verified in its binary and docs), and its public registry is unvetted community apps. So OpenBots offers presets in "Add a custom app": vendor-run OAuth MCP servers whose URLs are verified from the vendor's own docs (one tap fills name and URL; adding grants nothing). Copy promises only what's true. A managed Executor runs with loopback http off unless a local app is added.
- **v0.4: one codebase merged** (81cd055, security r2 SHIP). All v0.4 milestones are in build/v1; this host's settings live in a local, never-committed `<root>/config/host.env`. Next: M9 final QA (fresh install from the packed tarball, every v0.4 flow at 1440 and 390, recounts, docs), then tag v0.4.0 and push a squashed commit.
- **v0.4 QA** (`runs/qa-v04/REPORT.md`): no-ship on 3 P1s (a docked draft card's "Tap to confirm" does nothing; the red-sandbox fix fails with no download host; the version still reads 0.2.0) plus P2/P3s. Decision: ship the prebuilt pinned sandbox tools inside the npm package (x86_64), so no download host is needed. Fixing on `fix/v04-qa-ui`, `fix/v04-qa-install`, `fix/v04-qa-e2e` (detached), then a recheck and the v0.4.0 tag.
- **v0.4 QA install fixes merged** (review SHIP). Backlog LOWs: on an Intel Mac `tools install` blames a missing bundle instead of "Linux x64 only"; the bundled manifest's build.mjs hash is stale (rebuild it); on musl the glibc gate is skipped and only the 5-exit cap stops a crashing Executor; pack ships any stray file in sandbox-tools/; `status`'s sign-in blocker ignores CLAUDE_CODE_OAUTH_TOKEN and apiKeyHelper.
- **v0.4 QA fixes all merged** (54c5230): UI (Tap to confirm, phone buttons, header refresh, folds, search labels), install (bundled sandbox tools, 0.4.0, glibc gate, status), push and e2e. Backlog: search still shows the sender's raw handoff block in its own chat; Home's readiness wording (B8). Release recheck running; then tag v0.4.0 and push.
- **v0.4.0 tagged** (2026-10-18): release recheck GO (check --build; every offline e2e green apart from two load flakes; the three QA P1s verified fixed; fresh install from the packed tarball; identifier scan 0). Follow-ups: update search-e2e, routine-proposals-e2e and codex-bots-stub-e2e assertions to the v0.4 copy; detect a wrapper `codex` (or set OPEN_BOTS_CODEX_NATIVE) and rerun verify:codex-bots-offline.
- **v0.4 follow-ups merged** (5fc29db, security r2 SHIP): wrapper Codex found and verified (an unfollowable wrapper is unverified), search shows handoffs like the chat, Home's "Finish setting up", stale e2es updated, install lows.
- **v0.5 "Together" plan** (`docs/build/v05-plan.md`, Fable): I1 Rooms (smallest safe phase, design delta + Fable round first), I2 public link via Funnel (gated on the owner reversing "Funnel refused"), I3 routine calendar + catch-up, I4 Bot sharing finish, I5 macOS (gated on hardware). Started (detached): I1 design delta, I3, I4. Owner decisions pending: D1 Funnel, D2 a Mac, D3 npm name, D4 repo public at v0.5.0.
- **Owner (2026-10-18): "update readme when done, have screenshots too".** After the v0.5 items merge (calendar, sharing, Rooms), a docs pass updates README and docs/guide for every v0.4 and v0.5 feature, and regenerates the README shots with scripts/qa/readme-shots.ts (desktop and phone, dark and light; dock, setup wizard, apps, Rooms, calendar), then pushes.
- **v0.5 I4 sharing merged** (90daf0c, security r2 SHIP; new deps @noble/curves, @noble/hashes, yaml: run `npm run setup` after pulling). Calendar: review FIX (a catch-up just before the next slot ran twice), fixing. Rooms: building. README: a simple, condensed rewrite running (owner, 2026-10-18).
- **README simplified** (726ff9d, 116 lines; details in docs/guide). **v0.5 I3 calendar merged** (339c881, review r2 SHIP).
- **v0.5 I1 Rooms merged** (7cc67e1; security r3 SHIP, design r2 SHIP).
  - **Shipped handoff bug, fixed here:** on real Claude every handoff into a home chat with history was refused ("couldn't give B a clean start"), since after a detach T3 resumes the chat's conversation. The fake agent never resumed. Now every delivery and answer runs in a new chat; the start check stays strict; the fake agent has `--resume` and `/recall`. Fable approved the shape with changes (folded Handoffs row, archive and prune, A's context in the answer, one handoff at a time per Bot).
  - **Decided (data):** every run in a chat the ledger names is handoff-class whoever types (T14 narrowed, not closed); prune archives, never deletes, a chat the owner typed in; a seat's earlier tool results stay readable (only what that seat saw); rooms take Claude Bots only (ACP turns carry no tokens, so the budget can't be read).
  - **Follow-up (Low):** the ledger's named-chats list has no write-side cap; warn before the reader's limit.
  - Next: README and shots for v0.5, the v0.5 QA pass, then tag.
- **v0.5.0 shipped** (tag v0.5.0 on b2c42f63, local only; QA recheck SHIP, 527/527 offline e2e, real Claude room and handoff smoke).
  - QA's first pass was NO-SHIP: version still 0.4.0, a bare `npx openbots` ran `status` (since v0.4), real Claude rooms paused every two turns (the adapter dropped T3's token object). All fixed and reviewed, with the P2 UI items (room card docked at 390, exact-budget pause lifting on the new day, needs-you from a handoff chat, inert tiles).
  - Decided (data): room budget 1M tokens a day by default (a real one-line reply is ~19k); New room lives on the New Bot page (2+ Bots); npm 11's emptied npx copy is detected and named, not prevented (T3's platform package).
  - Open, P3 (v0.5.1): copy ("Settings › Bots runtime" paths, a disabled-instance line, the Bedrock hint, server "thread" lines in `logs`), "shell watch failed" logged at start, room row lag from Home, Stop all toast vs banner, same-version update notice, docs (sandbox-without-root path, commands, rooms needs 2 Bots, shots at 1M), the named-chats list cap, verify:rooms-offline scratch on interrupt.
- **v0.6 "Out the door" plan** (`docs/build/v06-plan.md`, Fable, 2026-10-19): publish (npm + public repo), the Funnel public link, a Telegram bridge (new D5), macOS, Codex honesty smalls, a T3 bump; awaiting the owner's go and decisions D1–D5.
- **v0.6 progress (2026-10-19).** D1–D5 asked in text (the question prompt failed); no answer yet. Recommended: D3 + D4 yes, D1 yes opt-in, D5 yes with limits, D2 the owner's call. Started meanwhile, as unblocked: V5 and V6.
  - **V5 Codex honesty merged** (0be315a3, review SHIP): tokens and an instant model failure were already right on this pin, now pinned by a real-run fixture; the model card's switch offers a model that ran in the chat, else the lightest.
  - **V6 T3 bump merged** (6aa255c4, security SHIP): `.3021` → `.3190`, 273 commits. T3 #19635 answers later Codex requests of a kind itself after one "Allow this session", so Codex Bots offer Allow once / Deny only. #17270 still open (Claude doesn't stream).
  - **The .3203 ceiling:** from `.3203` npm `t3` drops the platform package and downloads the server at first run. Fable's HLD (e0e2c54c, `docs/hld/t3-runtime-fetch.md`): fetch T3's release archive at setup and update only, sha256 pinned in t3-pin.json; building (`feat/v06-runtime-fetch`), then a supply-chain security review.
  - Not posted (owner: work with what T3 provides): the upstream asks for platform packages or attested archives, and for a scoped Codex session allowance.
  - **Runtime fetch merged** (89389438, security r2 SHIP; GitHub CI green on a fresh machine): the server is T3's release archive, sha256-pinned, fetched at setup/update only; versions are 35 MB; pin `.3348`; telemetry off is enforced. 0.5.x reaches it through the new release's own launcher (`npx --package=<new> openbots update …`, install guide).
  - Follow-ups (Low): serverGuard.test.mjs's squatter test flakes under full-suite load (an extra `invalidate`); the CI step label still says "npm t3".
  - Everything left in v0.6 (V1–V4) waits on D1–D5.
- **Codex parity recheck: SHIP (2026-10-22 06:49 UTC, ~/opne-bots-dev/runs/qa-codex-parity-2/REPORT.md).** 14 Codex turns, 0 Haiku. CP-01 fixed (same chat and a new chat use the browser with no restart; the prompt card reads "Allow this in the browser? Open example.com?"), CP-02/03/04/06/07/08 fixed on real Codex, CP-05 fixed on the stub, CP-09 roster fixed (search not retested), RC3-03 mostly fixed. Free gates: verify 60/60, stub 49/49, honesty 18/18, computer 8/8, stale-session 13/13, env-pointers 15/15, honest-routines 29/29, providers-shots 14/14; codex-parity-real 41/41; codex-bots-real 26/27 (a bwrap mount flake, nothing leaked). By design unchanged; only the two by-design lines say "Claude" to a Codex owner. New P3s: a T3-reported failed Codex command shows no exit code (bot-kit `codexCommandResult` adds it only for unreported commands, feed.ts:809); each quiet routine chip has an orphan "Worked for 2.4s" fold under it; the browser approval row says only "Allowed once", not what was allowed. Pushing GitHub main from this tree.
- **0.6.0-alpha.6 shipped to the test installs (2026-10-22 05:45 UTC):** from 1ec0e986, sha256 8d34b18e…c658 (copy at ~/opne-bots-dev/fresh/); fresh (5384) and friend (5484) healthy, data unchanged, alpha.5 kept for rollback; openbots-connect.mjs unchanged. Readiness after the restart: no "drifted", no "Allow once only"; the one warning (executor-al2 keys.json readable) predates alpha.5. Headless: Providers shows one muted usage line under the signed-in Claude row, Codex "Not set up" with no usage line; Computer Off; cost hints on all 10 Claude models. Not visible on the owner's install: Codex Bots aren't set up there (Set up on Settings › Providers › Codex is the owner's to press), so no Bots (Codex) select, Codex usage line or Codex Bot chat yet. GitHub main push waits on the parity recheck.
- **0.6.0-alpha.6 on build/v1 (2026-10-22 ~05:40 UTC, aeafe50f):** fix/codex-ui-smalls merged (70a37787) after round 2 (the closing-token rule opt-in for routine runs only with an announcing lead-in and no fence, never for owner turns, handoffs or rooms; Codex usage from the launcher's codexHome and `amazonBedrock` counted as Bedrock; the delete dialog names a moved Bot's connector settings when grants remain; one muted usage line under signed-in providers only; the one-click move and Edit call `movedBotModel(models, { proven })` identically). Two additive conflicts resolved (feed.ts options, useChat deps). `npm run check` green (launcher 1433, bot-kit 1434, bot-web 513). Version bumped. **Running:** release builder `release-alpha6` (pack, update fresh 5384 + friend 5484, headless checks incl. no "drifted" readiness after the restart); QA recheck `qa-codex-parity-2` (free gates, codex-parity-real ≤8 turns, codex-bots-real 3 turns, by hand CP-01/02/RC3-03; budget 14 Codex + 2 Haiku). Open from the UI round: the routine lead-in pattern is English-only (a non-English lead-in shows as a reply, not swallowed); the plan-meter branch has no shot.
- **Merged into build/v1 (04:55 UTC, 9d7afc69): fix/codex-computer** after round 2 (exit code read only from Codex's header before `Output:`; `call-result` takes up to 20 call ids on one shared scan budget; bot-web's `codexCallReader` sends one batched request at a time, asks each call once, re-asks only pending patches and unreported commands; the stale-session e2e checks the earlier messages reached the model). On build/v1: launcher 1433/1433, t3-adapter 258/258, bot-kit 1418/1418. Worktree removed. Left for later: routines skip the CP-05 repair (smallest fix: the hourly chat sweep runs `repairClaudeSession` on quiet Claude chats whose newest run failed); a command whose output lands after ~1 s is never re-asked (key the reader on call id + run status); codex-computer-e2e's negative control stays manual (no kill switch for a correctness fix).
- **review-codex-ui (04:49 UTC): SHIP WITH CHANGES; fixer resumed.** CP-04, CP-07 copy, CP-09 sound; e2es green on the built bundle. Required: R1 the new closing-token rule swallows REAL replies ("…I answer with just:\n\nNO_REPLY", a report ending in the token, a handoff block then the token): an owner turn shows only the chip, a routine hides its card, a handoff reads "nothing to send back", a room post is dropped → make it opt-in for routine runs only and reject a fenced preamble; R2 the Codex 7-day usage line never appears (T3 sends homePath null for codex-bots; use the launcher's codexHome); R3 T3 reports codex-bots auth as `amazonBedrock`, not `bedrock`, so Codex shows a JSON-RPC error instead of "Usage isn't reported"; R4 the delete dialog misstates what goes for a Claude→Codex-moved Bot that kept grants (truthfulness). Shoulds: one muted line instead of two bordered cards at 390 when nothing to report; the one-click move ignores `proven` while Edit uses it; a leftover Google-key dialog hides the Providers shots.
- **Merged into build/v1 (04:42 UTC, 45ff32c8): fix/codex-env-pointers** after round 2 (`launcherEnvironmentRefusal`: a launcher list with an invalid, home or loader name fails both ensures whole, nothing reaches T3, readiness says why; Codex Set up uses `readLauncherControl(environmentId)`; the "dropped extra name stays" gap documented in botsInstance.ts and FOUNDATION §11i). On build/v1: t3-adapter 258/258, t3Settings green. Worktree removed. Follow-up kept: let the launcher upsert both instances itself so the browser never relays environment.
- **Reviews back (04:32 UTC), both SHIP WITH CHANGES; fixers resumed.** review-codex-computer: CP-01 and CP-05 correct and safe (restarts never detach a busy run; call-result reads only `<state>/codex-bots/sessions` tails, the rollout's cwd must equal the Bot folder; claude-session derives every path part itself, writes `wx`, refuses a live transcript). Required: R1 codexRollout.mjs:413 reads an exit code from the command's own output (a printed "Exit code: 0" shows completed); R2 useCodexCalls.ts fires one request per call, retried 3× even on found:false, each a sync scan of up to 96 MB (30 old patches = 90 scans blocking approval-check). review-codex-pointers: the guard matches sandbox.mjs name for name, values only from the launcher's response, no new browser path (bot-web's T3 session could always write instance env; the boundary is the launcher token + loopbackUrl). Required: R1 a refused name must fail the WHOLE ensure, not be dropped (a refused name proves the response isn't our launcher's, yet its PATH was applied). Shoulds: codexBots.ts:79 uses the active environment's launcher, not `readLauncherControl(environmentId)`; a removed extra name stays on the instance unflagged (document). Real fix later: the launcher upserts the instances itself.
- **fix-codex-pointers done (04:24 UTC, fix/codex-env-pointers, 0 real turns):** the adapter's managed set is now the fixed names plus every name in the launcher's `providerEnvironment` (`managedEnvironmentNames`, botsInstance.ts); Set up registers each name and value from `GET /v1/codex-bots` / `GET /v1/bots-provider`, the adapter refuses the names sandbox.mjs refuses as a second guard, never the browser's or user's environment; the drift check uses the same set, so a pre-fix entry reads as drifted once and Set up repairs it. Periodic ensure unchanged (both writers now agree). Proofs: t3-adapter 256/256, launcher t3Settings 29/29, new `scripts/qa/env-pointers-e2e.ts` 15/15 with a negative control (old adapter fails 2), check green. Reviewer `review-codex-pointers` started (security read of the allowlist: can a browser push LD_PRELOAD/CODEX_HOME/AWS_* into the instances?).
- **fix-codex-computer done (04:20 UTC, fix/codex-computer, 5 commits, 0 real turns):** CP-01 the Computer route also writes codex-bots' config.toml and, once the host listens, restarts the Bot's quiet sessions (measured: a loaded thread on T3's one app-server keeps its MCP servers; a resume or new chat re-reads the config; a busy chat's restart is retried 15 s–15 min). CP-03/06/RC3-03: T3 keeps only a patch's first file and never learns a refused command's exit code, so a new `POST /v1/codex-bots/call-result` reads them from the rollout bound to the asking folder; cards name every file, "Edited USER.md +1", a refused write shows failed with "Exit code 1". CP-05 is T3's state: when Claude stops before saving a prompt T3 keeps resuming a `--session-id` whose transcript is missing (it recovers from an empty one); new `POST /v1/bots/:bot/chats/:thread/claude-session` writes an empty transcript and restarts the session; bot-web calls it before a send when the newest Claude run failed. Proofs: verify:computer-offline 63/65 (the 2 are pre-existing bwrap controls, same on base), verify:codex-bots-offline 60/60, codex-computer-e2e 9/9, claude-stale-session-e2e 12/12, stub-e2e 49/49, check green. Open: routine runs skip the CP-05 repair; upstream ask (not posted): treat a missing Claude transcript as empty. Design note on Codex memory reads (every start-of-session `cat` is a card): half of Q7, the persona refresh writes a capped "What you remember" block into the Codex AGENTS.md. Reviewer `review-codex-computer` started (security read of the two new routes).
- **Merged into build/v1 (04:20 UTC, f9417fe6): fix/codex-qa-scripts** after review round 2 (R1 the live-cards env audit compares every codex process against the launcher's `providerEnvironment` values; R2 `scripts/lib/turnBudget.mjs` holds the ≤8 cap in code, a non-integer `--turns` is refused before any stack starts; step 6 takes `movedBotModel` when present). 16/16 unit tests on build/v1. Worktree removed.
- **fix-codex-ui done (04:09 UTC, fix/codex-ui-smalls, 6 commits, 0 real turns):** CP-02 the real cause was a failed `cat` step keeping the run unfolded so the token printed as text; now a quiet "Nothing new" chip, `quietReply` accepts a bare token after a ≤300-char lead-in, a streaming partial token is held back. CP-04 `movedBotModel` (a light model that ran here → newest Haiku → last-listed luna/nano/mini → default; new Bots stay on Sonnet 5.5). CP-07 no app words for Codex Bots (intro, template, Fresh start, delete). CP-08 model names in the switch chip, Codex cost hints, per-provider cards in Settings › Providers with Codex usage from T3's scan of the codex-bots home. CP-09 previews through `replyBlocks`, `[file]` markers dropped. `npm run check` green; search 27/27, fresh-start 35/35, honest-routines 29/29, handoffs 103/103. Reviewer `review-codex-ui` started (adversarial on quiet detection, the move rule, the delete dialog's truthfulness, the Providers layout at 390).
- **review-codex-qa (04:07 UTC): SHIP WITH CHANGES.** Stamp seeding sound (scripts only; the launcher never reads a dev stamp; no TOCTOU that matters). R1 live-cards' env audit accepts the script's own shell variable as proof; R2 `--turns abc` → NaN defeats the ≤8 cap. Both back to the fixer (resumed). Merge meaning with the UI branch's `movedBotModel` consistent (both land on `gpt-5.6-luna`). **Product bug, new fixer `fix-codex-pointers` (fix/codex-env-pointers):** bot-web's Set up registers claude-bots/codex-bots with only the MANAGED env names (t3-adapter codexBots.ts:42, botsInstance.ts:68), dropping the home pointers and $OPEN_BOTS_PROVIDER_ENV the launcher writes (codexBotsConfig.mjs:558-568); until a launcher restart, sessions get them only if T3 inherited them (a service install usually doesn't). t3Settings.mjs:178's comment is false.
- **fix-codex-qa done (04:01 UTC, fix/codex-qa-scripts 37e9937c):** the two stale Codex scripts repaired (--with-codex, More options, Settings route, dev host.env read), the "Allow once only" false warning on private stacks fixed by the scripts seeding the dev root's stamp only when path+inode+size+sha256 match (the launcher unchanged: an install never reads a dev stamp), and `scripts/qa/codex-parity-real.ts` (≤8 real turns; 39/41 on a real run, the 2 misses are CP-04 reproduced). Found on the way: `lightestModel` on build/v1 picks `openai.gpt-6-luna`, which Bedrock refuses (the UI fixer's `movedBotModel` picks the LAST listed luna, `gpt-5.6-luna`; the reviewer checks the two agree); a "pointer gap": Set up registers only managed env names, so a home pointer (e.g. an extra tools dir) reaches codex-bots only at the next launcher start (measured, not fixed). Reviewer `review-codex-qa` started.
- **Codex parity QA done (2026-10-22 03:26 UTC, ~/opne-bots-dev/runs/qa-codex-parity/REPORT.md): no-ship on one P1.** 26 Codex turns (~28k tokens each on effort high) + 1 Haiku. Free gates 58/58, 47/47, 18/18. Parity PASS: template+intro, USER.md card, memory, persona, Stop, Run now quiet chip + reply, routine proposal, budget line, ring/Tidy up/Start fresh, inbox file+image, side chats+search, handoffs in and out, provider move with a routine, phone dock, Read aloud UI, delete with "Kept". FAIL: **CP-01 P1** a Codex Bot can't use the Computer until the launcher restarts (the computer route runs only ensureBotsSettings, config.toml never gets [mcp_servers.computer], the codex app-server never reloads). P2: CP-02 quiet routine shows "NO_REPLY" as text after a preamble; CP-03 Codex file-change cards name no file (approval-check has the paths); CP-04 a provider move picks GPT-6-Astra / Opus 5.5 instead of the lightest; CP-05 (Claude) a chat whose first run failed before its session started fails every later turn ("No conversation found with session ID"). P3: CP-06 two-file patch shown as 1 file; CP-07 Codex Bots offered apps in template/intro/Fresh start/delete copy; CP-08 slug in the switch chip, no Codex cost hints, no Codex usage line; CP-09 roster preview shows raw handoff JSON, search snippets show "[file] inbox/…". Tooling: codex-bots-real.ts and live-cards were stale (patch in the run dir); private stacks always warn "Allow once only" (stamp only in the dev root). RC3-03 partly fixed (work log row says "No result" on exit 1); RC3-04 fixed in code; RC3-05 not reproducible. By design: rooms, apps, Allow this session, batch cards, drafts/events. **Fixers started (detached):** fix-codex-computer (CP-01, 03, 05, 06, RC3-03; branch fix/codex-computer), fix-codex-ui (CP-02, 04, 07, 08, 09; fix/codex-ui-smalls), fix-codex-qa (scripts patch, the stamp on private stacks, a codex-parity-real.ts harness; fix/codex-qa-scripts). Next: review each by a different agent, merge, rerun the parity sweep.
- **Codex parity QA started (2026-10-22, owner: "test that it's working with Codex, same things"):** detached run `qa-codex-parity` (brief and report in ~/opne-bots-dev/runs/qa-codex-parity/). (First launch died at once: bg-agent's model argument `claude-opus-5-5[1m]` was a zsh glob in the tmux command; relaunched 02:13 UTC on the default model, which is the same one.) Real Codex on `openai.gpt-5.6-luna`, budget 30 Codex + 6 Haiku turns, private stacks only. Covers the free gates, codex-bots-real and live-cards, a parity sweep of every Claude-round surface on a Codex Bot, the by-design gaps (rooms, apps, Allow this session, batch cards, drafts/events) and RC3-03..05. Next: fixers per finding, then a rerun. Tooling fixed on `fix/codex-qa-scripts` (2026-10-22): codex-bots-real and live-cards run again, private stacks carry the dev root's Codex stamp when it matches (no "Allow once only"), and `scripts/qa/codex-parity-real.ts` reruns the sweep's real-model steps in ≤8 turns (first run: 5 turns, 39/41; the 2 failures are CP-04).
- **Owner decision (2026-10-22): four features dropped.** Not doing: the Bot's own email address (a plus tag on the owner's Gmail), the Telegram bridge (D5 answered no; V3 leaves v0.6), a streamed upload for big video (25 MB a file stays), and voice M3's local speech engine (sherpa-onnx; on-device Dictate and Read aloud stay as shipped). They leave the queue and the hourly check's blocker list. What remains is unblocked and the owner's to start: confirm the GitHub/Linear/Sentry read-tool names on a real connected account; computer-use phase 3 (routines, the cdp-url provider); the before-public list; open decisions D1 (Funnel), D2 (a Mac), D3 (npm name), D4 (repo public).
- **0.6.0-alpha.5 shipped to the test installs (2026-10-21 ~20:35 UTC):** from 6df87f4b, sha256 33145124…37d3 (copy at ~/opne-bots-dev/fresh/); fresh (5384) and friend (5484) healthy, data unchanged, alpha.4 kept for rollback. GitHub main 18d9ea54 matches. Note: no app is connected on the owner's fresh install (Gmail "not signed in"), so "When something happens" is hidden there until GitHub, Linear or Sentry is connected. Two test fixes merged after (fix/files-shots-dir). **Nothing is building.** The queue waits on the owner: the Bot's email plus-address, Telegram (D5), a streamed upload for big video, voice M3's dependency. Unblocked but lower value: confirm the GitHub/Linear/Sentry read-tool names on a real connected account; computer-use phase 3 (routines, cdp-url provider); the before-public list.
- **0.6.0-alpha.5 on build/v1 (2026-10-21 ~20:00 UTC):** wave 4 merged (feat/wave4 c134193e): event triggers by polling (events/ worker, read-only allowlist, cursor + dedupe, signed POST into T3's webhook routine; the adapter's misread of T3 webhook run ids fixed so event runs count against the 48), drafts edited in place (edit handed to the launcher before Allow; connectors-mcp substitutes text fields into exactly the approved call once, both hashes audited; destinations never editable; Claude's built-in Write and Gmail raw not editable), Library links across the 12 newest side chats, Files links in the Bot panel, phone fits. 17 e2es green; 2 real Haiku runs (an edited Gmail send arrived exactly as edited; an event routine ran once). Version bumped (ab2620ea). `npm run check`: one timing race in computer-host-box.test.mjs under load (2/2 on rerun; the release builder widens the wait on fix/files-shots-dir). GitHub main pushed. Release builder `release-alpha5` updates both installs. Open: confirm the GitHub/Linear/Sentry read-tool names on a real connected account; Sentry may need org/project; the edit route carries the approve scope (phones can edit cards).
- **Wave 4 started (2026-10-21 17:40 UTC, feat/wave4; the owner said "continue"):** the unblocked remainder: (A) event triggers by polling for GitHub, Linear and Sentry (a launcher events/ worker with read-only app calls, matchers without a model, a signed delivery into T3's webhook routine on loopback; no ingress; "Events received" = T3's deliveries dialog); (B) drafts edited in place with a diff highlight, the edited fields routed through the same app-call path; (C) Library links across side chats, Files links in the Bot panel, two phone fits. Still the owner's: the Bot's email plus-address, Telegram (D5), a streamed upload for big video, voice M3's dependency.
- **0.6.0-alpha.4 shipped to the test installs (2026-10-21 ~10:55 UTC):** from 17891ea6, sha256 9d1e79ce…7e3b (copy at ~/opne-bots-dev/fresh/); fresh (5384) and friend (5484) healthy, data unchanged, alpha.3 kept for rollback. GitHub main 5874c08f matches. Headless check green; the wave-3 surfaces (Copy link, the Library's day groups and search, routine costs, This week, the ring) need one real turn and one routine on the owner's install to show. **Nothing is building.** Queue: the owner's decisions (Bot email plus-address; Telegram bridge D5; a streamed upload for big video), then from research 25: #6 event triggers by polling, #7 drafts edited in place; from the dives' follow-ups: Library links for side chats, phase 3 computer use (routines, cdp-url provider), voice M3 (local engine, needs a dependency OK), the before-public list.
- **0.6.0-alpha.4 on build/v1 (2026-10-21 ~10:30 UTC):** wave 3 merged (feat/wave3 db144ab0): batch approvals (one card per run for file changes or sends through one app; never commands, deletes, app writes, web calls, questions, handoffs; cap 20; Always allow only on single cards), 20 attachments a message with video into inbox/ (25 MB a file still), the `<openbots-budget>` line on every owner message (stripped from the UI; routines don't get it since T3 sends their prompt), routine costs and "This week", the smalls (acknowledge rule, Delete on a failed send, Copy link + `#message=<id>`), the Library by day with search and Open in chat (home chat only). 15 e2es green; 2 real Haiku turns 9/9 (one real batch card via parallel subagents; the budget answer). Version bumped (17891ea6), `npm run check` green. Release builder `release-alpha4` updates both installs. GitHub main pushed. Follow-ups noted: a streamed upload route for big video; Library links for side chats; phone fit of long routine costs.
- **0.6.0-alpha.3 shipped to the test installs (2026-10-21 ~08:20 UTC):** from f3cb5718, sha256 def5dc64…2c0f (copy at ~/opne-bots-dev/fresh/); fresh (5384) and friend (5484) healthy; the star migration ran on the owner's install (OpenBot primary, the Look ahead offer sits in its chat); Dictate mic, Voice row, Take over before a page all seen headlessly; verify:codex-bots-offline 58/58 on Codex 0.163. Not visible with zero turns: Read aloud, the context ring. GitHub main 36d4c0f1 matches. **The owner's three asks are delivered:** marketplace (catalog + Describe), computer use (phases 1–2), changelog fan favourites (wave 1 + voice). **Wave 3 (no owner decision needed, from research 25 §5):** #8 batch approvals (one card for a list of sends), #10 any file in (20 per message, video), #11 a Bot that knows its budget + cost per routine, #12 smalls (acknowledge before long work; Delete beside Retry on a failed send; link to a message), #13 Library by date with links. Left for after the owner's test round: #6 event triggers by polling, #7 drafts edited in place (Executor draft args), the Bot's address and Telegram (owner decisions).
- **0.6.0-alpha.3 on build/v1 (2026-10-21 ~07:45 UTC):** computer use phase 2 merged (feat/computer-use-2, 25 commits: Take over first, browser-site rules with "Allow for this site" and "Sites this Bot may use", a downloads quarantine 0600 with Save to the Bot's folder, a second visible tab, Off answers "off", a trimmed PSL dated 2026-10-21 with a trim script in psl-tools/, cross-site frames gated; verify:computer-offline 61/61, computer-e2e 106/106, 2/2 real Haiku turns; a real renderer hang fixed). Version bumped (f3cb5718), `npm run check` green. Release builder `release-alpha3` packs and updates the fresh (5384) and friend (5484) installs and reruns verify:codex-bots-offline on Codex 0.163. GitHub main pushed from this tree. Residual risks as the report lists (site rules Claude-only; Codex Bots ask every time; a GET can carry data; cookies don't survive the idle stop). **Phase 3 later:** routines/unattended browser work (acts return proposals), the cdp-url provider, a Podman desktop with pixel tools, a login vault, hosted adapters.
- **Merged into build/v1 (2026-10-21 ~06:55 UTC):** fix/alpha3-smalls (star OpenBot once on older installs via control/migrations.json; the Created routine chip formats in the owner's zone both live and after reload; after @everyone the lead adds what's missing and always answers; decided after a real run where the lead went NO_REPLY) and feat/voice (Dictate on T3's controller, Read aloud with speakable.ts, a voice per Bot in BotState.voice, consent per device in local storage, microphone=(self) in the remote header, an import-graph test that voice can't reach the card responders; voice-e2e 71/71). `npm run check` green (9039fb78). GitHub main pushed from this tree. **Decisions taken (owner may override):** a one-time Google speech-pack download behind one consent tap is OK; iOS Safari stays on the keyboard's own dictation for now (no "Sent to Apple" path until a phone test); the local engine M3 (sherpa-onnx, ~400 MB) waits for the owner's dependency OK. Ships to the installs as 0.6.0-alpha.3 together with computer-use phase 2.
- **0.6.0-alpha.2 shipped to the test installs (2026-10-21 ~05:40 UTC):** from b3f5b582, sha256 93213b85…2904 (copy at ~/opne-bots-dev/fresh/); fresh (5384) and friend (5484) healthy, data unchanged, alpha.1 kept for rollback. Headless check: Connect apps grid with every dark tile showing a glyph, New Bot 12 rows + Describe, Providers 3 rows, the Computer row Off, Make primary in the row menu, rooms 2 to 6, OpenBot's sidebar preview fixed. Not seen with zero turns: the context ring (needs a turn with usage). Found: existing installs' OpenBot has no star (only new Bots get it) → decided: a one-time migration (builder alpha3-smalls, with the routine chip clock bug and the room lead's echo).
- **0.6.0-alpha.2 on build/v1 (2026-10-21 ~05:10 UTC):** computer use phase 1 and changelog wave 1 merged (builder merge-cu-cw1: additive conflicts in control/scopes.mjs, server.mjs, botState, t3-adapter script.ts, README; every e2e green after); build/v1 fast-forwarded to b678eff0, version bumped (b3f5b582), `npm run check` green. Release builder `release-alpha2` packs and updates the fresh (5384) and friend (5484) installs. GitHub main pushed from this tree (scan-gated). **Next:** wave 2 (voice M1+M2 on-device: T3's dictation controller, a mic beside Send, Read aloud, a voice per Bot, consent before any cloud speech); computer-use phase 2 (start the browser on Take over, site rules, masking, quarantined downloads, routines, the cdp-url provider); clean up the merged worktrees (cw1-{a,b,c} need --force because of the submodule).
- **Computer use phase 1 built (feat/computer-use 5462aad2, 2026-10-21):** works end to end on a stub model and one real Haiku turn (example.com through the gate and the card). verify:computer-offline 37/37; computer-e2e 60/60. Measure-first: Playwright keeps the pipe through bwrap (216 ms to ready, 117 MB, Seccomp 2); T3 stores MCP images as base64 in sqlite (~355 KB a shot) so thumbnails are our own files; the Claude ask card showed raw JSON with the token → bot-kit now renders "Allow this in the browser?" with the summary only. Residual risks as the HLD lists them, plus: cross-site frames only proxy-filtered, a page's own POST outside a step is stopped not asked, a small built-in suffix list, Codex Bots all see the tools once one has Computer on, phones paired before need re-pairing for Take over. Phase 2 question: start the browser on Take over so the owner can sign in before the Bot's first page (leaning yes).
- **Changelog wave 1 built (feat/changelog-wave1 d0a2192a):** Fresh start (ring, Tidy up = T3's /compact, Start fresh keeps persona/memory/routines/grants; old chat renamed "Before 21 Oct"), Primary Bot (star, Look ahead offer, offers ledger), rooms as a team (@everyone lead last, 6 Bots, Pause handoffs honoured, <since> catch-up, cost footer, Reply). 7 e2es green; 4 real Haiku calls (Tidy up 17.9k→3.9k tokens; @everyone in a room of 2). Follow-ups: the lead echoes the other Bot on real Claude (lead prompting); the "Created routine" chip shows the server's clock after reload (older bug).
- **Merging both into build/v1:** additive conflicts in control/scopes.mjs and control/server.mjs (computer scope+routes vs drafts vs fresh-start); builder `merge-cu-cw1` resolves on feat/computer-use, then build/v1 fast-merges. Dev host.env now points OPEN_BOTS_CODEX_NATIVE at Codex 0.163.0.739 (0.162.1 is gone).
- **Shipped to the test installs (2026-10-21 03:12 UTC):** 0.6.0-alpha.1 from ae7e8371 (sha256 943bc15f…c66f, copy at ~/opne-bots-dev/fresh/) on the owner's fresh install (5384) and the friend's (5484); both healthy, data unchanged, 0.5.1-dev.1 kept for rollback. The README pass merged after (f5651af8), docs only; GitHub main eaeec53f matches build/v1. Open smalls on fix/dark-app-icons: dark-theme app tiles show a white glyph on a white tile (tile background must follow the icon variant); OpenBot's sidebar row says "No messages yet" during the scripted first run.
- **Merged into build/v1 (2026-10-21 02:30 UTC):** feat/apps-v2 (b7a78621) and feat/bot-catalog (ae7e8371). `npm run check` green except one timing flake in rulesAnswerer.test.mjs ("never answers with a rule suspended while it read the card"; 3/3 green on rerun under load 30; a candidate for a wider wait). Release builder `release-alpha1` packs 0.6.0-alpha.1 and updates the fresh (5384) and friend (5484) installs. GitHub main pushed from this tree (scan-gated). Open from the catalog report: confirm the Describe prompt's "passwords" fix on real Claude once (1 Haiku turn), or relax lint `secret-request` for negated sentences; the draft turn's transcript sits under claude-bots/projects for ≤150 s unread-denied to Bots (alpha: accepted; on the before-public list). Open from the apps merge: connectors.md still points Gmail/Slack/GitHub setup at "the apps dashboard" (readme-v06 fixes it).
- **The friend's Mac install:** the checkout path (clone --recurse-submodules, corepack enable, npm run setup && build && pack, npx the tarball). Apple silicon only (the server pin has darwin-arm64, no darwin-x64). macOS untested on our side; the likely rough edges are the first `npm run setup` and the launchd login item.
- **Changelog dive done, decided (Fable, 2026-10-21):** research 25 merged (v0.71.2; the gap re-scored: Have 16→31, Missing 32→19; fans' top unmet ask is a fresh start that keeps the Bot). Arena top 5 all merged on the T3-reuse-first proposal. Building now, wave 1 on feat/changelog-wave1 (small, no owner decision needed): **Fresh start** (context ring from T3's meter, Compact = T3's own /compact, Start fresh = a new pinned home chat that keeps persona, memory, routines and grants; routine runs answer T3's compact prompt with Keep everything so they never stall), **Primary Bot** (T3's favourite star writes BotState.primary; OpenBot starred at creation; one scripted offer of a weekday 08:30 Look ahead routine, NO_REPLY when quiet), **Rooms as a team** (@everyone with the lead last, 6 Bots, Reply via bot-ui's toolbar and quote card, a capped catch-up in the envelope, the cost shown before send, rooms honour Pause handoffs). Wave 2 after the catalog and computer use land: **Voice M1+M2** on-device only (T3's dictation controller; a consent tap before any cloud speech or language pack). **Waiting on the owner:** the Bot's own address (a plus tag on their Gmail, replies from their address with Reply-To the tag), the Telegram bridge (D5).
- **Computer-use dive done, decided (Fable, 2026-10-21):** research 24 + `docs/hld/computer-use.md` merged. Verdict: not T3's browser tabs (a T3 child outside the Bot's sandbox; the spike read EC2 metadata from an un-namespaced browser; only upstream can close that). Build the blend, phase 1 on feat/computer-use: one Chromium per Bot held by the launcher in bwrap `--unshare-net`, egress only through a launcher proxy copying T3's publicProxy deny table, CDP over a pipe; a `computer` MCP server with T3's `preview_*` schemas plus `preview_confirm`; gates from browser facts (new site, non-GET, cross-site submit → needs_approval card; password/OTP/card fields → Take over); the existing ComputerPage fed by a launcher long-poll relay with Take over from the phone (new `computer` scope); `verify:computer-offline`. Off by default per Bot. Phase 2 later: site rules, masking, downloads quarantine, routines, cdp-url provider.
- **Marketplace dive done, decided (Fable):** research 23 merged. Grok publishes recipes (memories, skills, routines, apps) on 90 marketplace pages and 56 use-case pages, but no export, spec or API, and its terms forbid re-exporting a Bot's configuration; AUP bans scraping. So: **no Grok importer, never fetch x.ai.** Building the arena's blend on feat/bot-catalog: (1) a first-party catalog of 12 jobs in our own words with search and categories under New Bot; (2) "Describe a Bot": one model turn turns the owner's pasted description into a draft that goes through the import preview (lands paused, no grants).
- **Ops note:** the hand-built AL2 app runtime (~/opne-bots-dev/executor-al2/bin/executor-al2) now sets EXECUTOR_URL_ALLOW_HTTP_ORIGINS as a JSON array of the three installs' web origins (a comma list made it refuse to start); sign-in returns to OpenBots from any of them.
- **Apps v2 built** (feat/apps-v2 d3d8a065: 39/39 e2e; the real 1,839-app catalog, our own sign-in return page, the Google/Microsoft key card, key form, accounts, detail). Its merge into build/v1 conflicts with Providers in 8 files; a builder is merging (apps v2's dialog wins; the Providers section and account-menu line stay; the Google "How" line becomes the in-app key card). README pass for v0.6 running in parallel (docs/readme-v06). The friend's install is up at 5484 (~/opne-bots-dev/friend/HOWTO.md). The shared AL2 app runtime now allows the three installs' origins so sign-in returns to OpenBots.
- **Owner (2026-10-21): three deep dives, then arenas, then build; "you just orchestrate".** (1) Bring in Bots from the Grok Bot marketplace (research/grok-marketplace → docs/research/23). (2) **Computer use, "the biggest feature we want"**: agents get their own computer/browser locally (research/computer-use → docs/research/24 + docs/hld/computer-use.md; four approaches in an arena: per-Bot Playwright/CDP browser, T3's own browser tabs, a per-Bot Linux computer in bubblewrap/microVM with a live view, a hosted computer). (3) Fan-favourite features from the Grok Bot changelog since research 18 (research/grok-changelog → docs/research/25, top-5 arena). Each lead fans out its own subagents. Also: a friend tests from his Mac tonight over SSH (own install ~/opne-bots-dev/friend); macOS itself still needs a Mac (D2). README refresh after apps v2 merges.
- **Providers merged (759f39d3) and on the owner's fresh install** (updated in 7 s, data intact). Version bumped to 0.6.0-alpha.1 so `openbots update` takes plain packs again (every pack was 0.5.0, the installed version, and update refused it). Follow-up: the Google "How" link points at the private GitHub guide; apps v2 should open the guide in-app.
- **Apps v2 decided and building (2026-10-20 night).** Research 22 (17028ecc) answers the gating questions: Executor honours our own OAuth return address (oauth/start takes redirectUri; only its dashboard forces /api/oauth/callback), and one stored OAuth client per issuer covers every Google app (26); no device code; URL import is MCP-only; 222 of 503 OAuth apps need no client. Design docs/design/apps-v2.md (70dfac5c). Building research §11 steps 1–7 on feat/apps-v2: catalog on (1,839 apps), icons from our origin, SSE status, the dialog, our own /apps/callback, the key form, the Google/Microsoft key card, accounts, detail, plain errors. Step 8 (OpenAPI/GraphQL via generated apps) later.
- **Owner (2026-10-20 evening): "I want OpenBots to feel like an abstraction, a complete product."** Executor's own desktop (Add an integration: search/paste a URL, OpenAPI/MCP/GraphQL, icon+name+description cards) is the bar for Connect apps, and nothing of Executor may show in user flows. Two deep dives started: the Executor local API end to end (docs/research/22-executor-api.md) and the complete in-OpenBots apps UX (docs/design/apps-v2.md). Build follows from both.
- **Owner's first-run tour (2026-10-20 16:20): OpenBot FTUX works** (named themself Tofu, kept OpenBot). Asks, building in feat/providers-settings: (1) "why Amazon Bedrock here? a Providers section like T3 Code": the plan card leaves the account menu; Settings › Providers (Claude, Codex, status + sign-in, usage under its provider), Advanced slims down; (2) the keys.json warning banner leaves Connect apps (Diagnostics only); (3) Gmail's "Callback URL not valid" is Executor's OAuth needing a user-created Google client: a plain line on Google tiles + a #google guide section.
- **Merged for the owner's fresh test (2026-10-20 evening):** one-tap apps (f16429df), OpenBot FTUX + the question-card fix (edaa5ff9); T3 toasts merged (18ef949f + cd90a54c, a cross-branch showToast fix). GitHub snapshot 6d205fb1. **A fresh install (cd90a54c) failed:** pack ships executor-pin.json since one-tap apps but install's PAYLOAD didn't copy it, so SHA256SUMS failed. Fixed in b8bef6fc with a PAYLOAD/pack parity test (pushed 7fd…). Lesson: a merge of several branches needs one real pack+install before it's handed to the owner. The owner's fresh install runs at 5384 (~/opne-bots-dev/fresh, packed with the fix); apps point at the hand-built AL2 runtime. The app runtime runs on the AL2 desktop by hand (~/opne-bots-dev/executor-al2, patchelf'd glibc; dev only, not in the product). FTUX decisions taken as built: once per browser is fine for alpha; rename optional (bubbles 4–5 don't wait for it); OpenBot not in the New Bot gallery. Follow-ups: Use another computer (remote app runtime over SSH) is a stub; the 60-word intro cap is a prompt instruction, unverified on real Claude.
- **Owner testing day (2026-10-20), decisions (Fable):** (a) `connect` merged (fa54620c): `openbots start/open` open a signed-in link; `openbots connect user@host` from a Mac; the owner's test install is on it (0.5.1-connect.1, 5284). (b) Apps must be one tap: the Connect apps grid always shows and the first Connect turns the app runtime on silently (feat/apps-one-tap); no shell command in the UI ever; a separate probe tries the app runtime on the AL2 desktop with the same glibc trick as the server. (c) FTUX: the first visit opens a scripted Bot "OpenBot" (greeting, your name, its name, about me, an inline Gmail/Calendar card), zero model turns until the owner types; templates stay under New Bot (feat/ftux-openbot). (d) Bug: a Bot's question tool rendered as a Deny-only permission card (isPermissionRequest matches header words); fixed in the FTUX branch.
- **Owner (2026-10-20): private alpha.** "Spend time getting it working first; only me and my friends test it; security rounds when we go public; trust T3 Code's way for security." Fable orchestrates (Opus 5.5 subagents). Review rounds paused until launch.
  - **Before public (one security round at launch):** per-browser device tokens (the master token rides the pairing link today, and `connect` puts it on the Mac); re-squash GitHub history (a snapshot carried a machine path); the named-chats ledger cap; the connect flow (credential over SSH); T14's residual; the npx-cache detection.
- **Owner (2026-10-20): "lets not do NPM yet. I want to test it before that."** D3 (npm name) and V1's publish wait until the owner has tested the build end to end. Calm UI merged (94bd5bb0, design review r2 SHIP) and the README shots retaken (50926689); the MVP QA pass is running.
- **MVP QA: SHIP** (no P0/P1; newcomer install 22 s, first reply ~8 actions; 4 real Haiku turns pass). Its P2/P3s fixed in fix/mvp-polish (8fee9e1e, security SHIP). Pushed e023fe3e, then e788aff3.
  - **Before the repo goes public:** GitHub snapshot e023fe3e carried one machine-specific path in a test comment (fixed in e788aff3; the push wasn't gated on the scan). Re-squash GitHub history to one commit at launch (a force push: ask the owner first). Shrink the README PNGs (T3's surface grain made some ~1.8 MB).
- **Handoffs and Rooms: design approved with changes** (`docs/hld/handoffs-rooms.md`, Fable r1 in `design-review/handoffs-rooms-r1.md`).
  - **Phase 1 scope:**
    - depth 1 only, and every answer waits for the owner's tap;
    - delivery is restart, verify, then start, and the session-allow drop is a gating measurement;
    - the handoff rule kind, without `scope: all` and bound to Bot identity;
    - the ledger denied to Bots, failing closed;
    - envelope hygiene;
    - T14 named.
  - **Deferred:** chains, `all` scope, auto-returned answers, all of Rooms.
  - **Phase 1 built** on `feat/handoffs-1` (2026-10-16; HLD "Phase 1 measurements" and "Phase 1 as built"). The measurements came first:
    - (a) on the fake agent: T3 keeps the session id across a restart and queues a start behind an intervening run. So delivery is reserve (`defer_start`), restart, verify, release, verify by run order. This is a documented deviation from Fable r1 change 1, approved by the orchestrator with five conditions, all met.
    - (b) on real Claude and Codex: a restarted session drops "Allow this session". It took 9 real turns: 3 Codex turns on `openai.gpt-6-luna` failed at once before the rerun on codex-bots-real's model.
  - **Found on the way:** the chat's edit grant could outlive a restart (T3 reuses the session id). It is now bound to the session record's `createdAt`, with a regression test.
  - **Follow-ups (not in phase 1):**
    - a push when a handoff waits for the owner (needs-you, privacy modes);
    - roster status lines ("Waiting for you: a handoff to X", "Working on a handoff from X");
    - Stop all pausing the worker;
    - per-handoff side threads (T14's v1.1 shape, now that side chats exist);
    - Rooms.
- ~~**A Codex turn that fails at once on a model id (unverified):**~~ Verified, not silent (v0.6 V5, 2026-10-19): Bedrock answers `openai.gpt-6-luna` with a 404 ("The model … does not exist"), Codex retries it 5 times in about 8 s, and T3 records one failed error item, which the chat shows as the model card. Its one-click switch offered the first listed model, GPT-6.1 Sol (the priciest); it now offers a model that replied in the chat, else the light tier. Regression fixture `packages/t3-adapter/src/testdata/codex-real-model-404.json`. The original note: in the handoffs measurement, three codex-bots turns on `openai.gpt-6-luna` (listed by T3 for the instance) ended `failed` within seconds, with no reply and no card. The script didn't capture whether T3 recorded an error item, so it's unknown whether the chat showed the owner an error card or went silent. Reproduce with one Codex turn on that model when real turns are allowed, and check the chat. If it's silent, give the run a "model not available" card (bot-kit `modelUnavailable`).
- **Queue errors:** `resumeQueue` and `cancelQueued` drop T3's errors (the tray stays as it was, so it's visible); toast them like `steerQueued`.
- **Roster refetch:** add a 2–5 s minimum interval to focus/visibility Bot directory refetches (QA fix review nit).
- **F1 (roster):** skip roster navigation commands (⌘1…9, ⌥↑↓) while an `aria-modal` dialog is open; retry a failed or timed-out preview fetch with backoff instead of waiting for the next run; the screenshot script should wait for previews before Settings shots.
- **Upstream asks (user decision pending):** see FOUNDATION.md "Upstream asks" (shell-row `latestVisibleMessage`; `writeFile` refusing symlinks).

- **Codex Bots (moved into the MVP, see above):** a hardened `codex-bots` instance before any Bot may run on Codex: its own `CODEX_HOME` (never `~/.codex`), ChatGPT apps and connectors disabled, the sandbox required, and MCP allowlist parity with `claude-bots`; then lift `botProviderRefusal` for it (adapter and launcher together).

- **Connectors (v1.1):**
  - ~~`checkMcpJson`: match the server's own entry by its exact argv, reject repeated flags, and resolve the script path. Do this before `--with-unattended` ships.~~ Done (F5): exactly one entry with this process's interpreter, script (resolved), arguments and env, under the key it enforces; repeated value flags refused in `.mcp.json` and on the CLI; the adapter also refuses a cwd other than its Bot folder and stops (`rules_changed`) once its bundle is regenerated or removed.
  - Refuse non-read calls when a trusted settings file sets `defaultMode: bypassPermissions`.
  - Give `check-host` exit codes per rule.
  - Match ask rules exactly instead of trimming.
  - Run Executor as its own Unix user on shared installs, and wherever Bash may run unsandboxed: today an approved unsandboxed command runs as the user and can read the key file, `keys.json` and the control token, and Executor's memory (ptrace). The F5 round-1 sandbox rule keeps acting grants off there until then (or until the user opts in).
- **Launcher:**
  - The `lock.steal()` race needs 3 contenders plus a stale lock; re-check after the put-back.
  - The e2e race test should use a random port and a temp dir.
  - ~~The supervisor should exit after repeated uncaught errors.~~ Done (v0.4 M3): five within a minute stop the server and exit 70, so the service (systemd, launchd, the cron watchdog) starts a fresh one (`src/errorBudget.mjs`).
  - Sandbox trial (merged cfbf78c, review nits): read the pipe identities from the runner's own ends via `/proc/self/fd` (no race with a binary swapping fd 0/1); a `setsid` descendant escapes the group kill; README: for a system bwrap (no pin) the guard is root ownership of `/usr/bin`; the retry test should use `TRIAL_RETRY.attempts`. The trial can't defeat a binary built to fool it (pipes handed to a decoy); the sha256 pin is the guard.
- **Bots / control API (do these before real Bot runs):**
  - ~~**High priority:** MCP servers injected by the wrapper (e.g. a publishing server from `~/.mcp.json`, plus the wrapper's own server) connect to Bot sessions without appearing in any `.claude.json`.~~ Done: Claude's `allowedMcpServers` plus learned name denies, a transcript audit and verify check (d) (FOUNDATION.md §11a).
  - ~~**v1.1: pin `connectors` by `serverCommand` in the allowlist.**~~ Done (F5) for stdio: while any Bot has connectors installed, `allowedMcpServers` lists each installed `connectors` command line and the opted-in stdio servers' configured ones, and Claude 2.1.296 then starts no other stdio server (checked offline). Remote servers too (F5 review round 1): `serverUrl` pins for T3's own `t3-code` (`<t3>/mcp`) and opted-in remote servers, so a remote `connectors` does not connect; each pin also needs the Bot's `.mcp.json` entry to equal `installed.json` (env included), and pin mode survives a dropped pin. Checked offline by `npm run verify:mcp-pins`. Original note: The allowlist matches names, and `enabledMcpjsonServers: ["connectors"]` auto-starts a `connectors` from a PARENT folder's `.mcp.json` (e.g. `~/.mcp.json`) in every Bot folder without its own `.mcp.json` (confirmed by review). Today it is only reported (`mcpServers.widening` `shadowsAllowed`, `configuredElsewhere[].allowedNames`). Once any `serverCommand` entry exists Claude matches every stdio server by command, so opted-in stdio servers need their commands pinned too.
  - ~~F4 Settings: show `GET /v1/bots-provider` `mcpServers.unexpected`, `widening`, `unsafeNames`, `problems`, `droppedSettings` (permanent drops) and `unvalidatedSettingsKeys` (add them to bot-kit's `BotsProviderInfo`); nothing reads them yet.~~ Done in F4: bot-kit `normalizeBotsProviderInfo` + `readiness` (`mcpWarnings`, `settingsWarnings`), shown on /welcome and /settings.
  - Bash prefix denies are bypassable with `env …` or `bash -c …`; the read-deny and write-deny rules are the real protection, and the docs should say so.
  - The import check misses Vite `resolve.alias` and tsconfig `paths` pointing at T3, and string-concatenated `import()`.
  - 35 `bot-web` browser sessions are left over from headless QA pairings, each valid for 30 days. Prune them once the user agrees.
- **BotSpec / F2:**
  - ~~canonical base64 in integrity digests;~~ Done (F2): `Integrity` accepts only the canonical spelling.
  - ~~add the tag block (U+E0000) to `UNSAFE_TEXT`;~~ Done (F2).
  - ~~a hidden-text and homoglyph lint (decode punycode, flag mixed scripts);~~ Done (F2): `bot-kit/bots` `lintSpec`, shown in the import preview.
  - the installer checks resolved IPs (nip.io-style names);
  - a TeamSpec strict decoder plus cross-checks before any team import;
  - ~~a roster entry with null state has no slug;~~ Done (F2): `RosterEntry.slug`.
  - ~~move `RESERVED_SEGMENTS` into bot-kit's slug module.~~ Done (F2); `uniqueSlug` never hands one out.
  - F2 follow-ups: install bundled skills and knowledge files (listed, not installed yet; skills also need the plugin-only route of FOUNDATION §11c, because Bot sessions deny the Skill tool since 2026-10-15); verify SSH signatures; "Adopt edits into the Bot" for drifted persona files (drift is shown, saving overwrites); fold the five extra avatar shapes into the chat core's `BotAvatar`.

### 0.6a decisions (2026-10-14)
- Keep the extra T3 tool denies for Bots: `t3_pending_request_respond` (an agent could answer its own approval cards), `t3_thread_configure` (it could move its thread to the user's `~/.claude` instance), and 5 others. Put 13 project/thread/queue tools on "ask".
- **F2 moves BotState out of the Bot folder** into launcher-managed storage behind the control API, so agents can't read or write their own grants or audiences. Until then, `.openbots/**` is deny-write.
- The control API token is persisted per state root, because a shared server across worktrees would otherwise cut paired clients off on every restart.
- Bots do **not** inherit user-scope MCP servers: a vendor wrapper `claude` may seed its own server into new config dirs. Only `t3-code` and `connectors` are allowed by default, with a configurable allowlist for opt-in.
- The sandbox is **required by default** (`failIfUnavailable: true`). There is an explicit user-visible opt-out for hosts without bwrap/socat (like this AL2 dev host), and the UI shows sandbox availability.
- On this host, Claude authenticates via inherited Bedrock (`CLAUDE_CODE_USE_BEDROCK`), so the bots instance needs no `/login`. Readiness is gated on T3's provider auth status, not on a credentials file.
