# B-DESIGN: opening five T3 tool groups to Bots behind permission levels

> **2026-11-09:** Built. Claude Bots can save routines, start helpers and show Pages through the
> T3 guard (`apps/openbots/src/control/t3Guard/`). `request_secret` stays closed, and every secret
> lives in Executor. §2 describes the tree before the build. §6 has what shipped.

*2026-11-08. Research only, nothing in the repo was edited. T3 pin `a9e709f`. All `vendor/` paths
are relative to `vendor/t3code/`. Owner approval: "T3: we can open five tools behind permission
levels … yes we should do this." Target rows: research 30 §3 B1-B5. What was built, and how it differs from this design: §6.*

## 0. The answer first

- **Most of these tools can't be allowed as they are.** In the pin, `schedule_task`,
  `list_scheduled_tasks` and `delete_scheduled_task` accept any `projectId` or `scheduledTaskId` in
  the environment. The PR tools accept any `threadId`. `html_render` and `html_preview` inline any
  absolute image path on the host. Claude's permission rules match tool names only, and the
  launcher's settings are one file shared by every Bot (`buildBotsSettings`,
  `apps/openbots/src/control/botsSettings.mjs:988-1081`). So no settings rule can say "this Bot's
  project only", and no settings rule can vary by a Bot's level.
- **Some are already scoped to the caller.** `task_status` and `task_cancel` only read tasks that
  the calling thread started (`OrchestratorMcpService.ts:1487-1497`). `html_render` publishes into
  the caller's thread only. `request_secret` shows its card only in the caller's own live run.
  `t3_background_wait` acts only on the caller's thread. A local `delegate_task` always runs in the
  caller's project (`:2411-2419`).
- **Recommended mechanism: one launcher-owned "T3 guard".** It is a Claude Code `PreToolUse` hook
  on `mcp__t3-code__*`, written by the launcher into the bots settings. For each call it posts the
  call to a launcher control route. The launcher knows the Bot (from the realpath of cwd), the
  calling thread and run (Claude `session_id` to T3 `providerThreads.nativeThreadRef`), the run's
  origin (owner, routine, handoff, channel, helper) and the Bot's level. The route answers:
  - **deny** when an argument would leave the Bot;
  - **ask** when the Bot's level asks for that action class (T3's card then goes to the owner);
  - **no decision** when the level runs it. T3 already pre-approves its own tools with
    `allowedTools: ["mcp__t3-code__*"]` (`botsSettings.mjs:278-288`), so the call runs.
  
  We reuse T3's own tools, cards and scoping, and add only argument pins and levels. **The guard
  fails closed.** Any error, timeout or unknown Bot is a deny (exit code 2). A guarded tool stays
  on the deny list unless the hook entry is present and its probe passes.
- **Why not the alternatives:**
  - **(c) MCP wrappers:** these can't act *as the calling thread*. `delegate_task`,
    `request_secret` and `html_render` need T3's thread-scoped MCP invocation (`actsAsCaller`,
    `McpToolAccess.ts:130-138`). A wrapper calling T3 over RPC loses Stop cascades, completion
    wakes and the secret card.
  - **(b) Putting everything on ask and extending the answerer** (`rulesAnswerer.mjs:462-546`):
    a card would flash on every call. Routine runs would be declined after their wait, so a
    routine could never refresh a Page. And a call that crosses a Bot boundary would still reach
    the owner as a card they might approve.
- **Codex Bots keep every newly opened tool disabled.** Codex has no hooks (`codexBotsConfig.mjs:84-94`,
  `:759-762`). Today the Codex lists are derived from the Claude lists (`:64-80`), so that
  derivation must be split.
- **Correction to research 30 B2: T3 has no delegation depth cap or fan-out cap in this pin.**
  The only "depth" is for analytics: `MAX_REPORTED_DEPTH = 5` (`telemetry/ProviderDimensions.ts:115`),
  walked in `McpHttpServer.ts:900-915`. `delegate_task` is not hidden from subagents (no
  `hiddenFromSubagents`, `toolkits/orchestrator/tools.ts:86-97`; compare `McpInvocationContext.ts:158-163`).
  The guard must enforce depth and fan-out.
- **B5 (PR tools) does not open on Bot threads.** It becomes a launcher-owned coding hand-off to a
  separate coding thread. It waits on one owner decision: how that coding thread gets git and GitHub
  credentials (§3 B5).

## 1. What T3 implements (per tool)

Notes for every row below:
- **"Live caller"** is `assertLiveCaller` (`OrchestratorMcpService.ts:1236-1260`): the calling
  thread must have an active run owned by this provider instance.
- **Modes:** T3 never lets a call run work above the caller's runtime and interaction modes.
  Bots run `approval-required` (`routineMapping.ts:9`).
- **`environmentId`:** this arg forwards a call to a linked machine. Links are off in our T3
  (`PINNED_OFF_SETTINGS`, cited at `botsSettings.mjs:311-315`). The guard still requires it to be
  absent.

### 1.1 Routines (B1)

| Tool | Args | How T3 scopes it | Server side | Caps in T3 |
|---|---|---|---|---|
| `schedule_task` (create) `tools.ts:159-170`, handler `handlers.ts:81-104` (`startsThreads`, links refused) | `environmentId?`, `projectId?`, `prompt`, `schedule` (interval / fixed_time / once / **webhook**, `orchestratorMcp.ts:65-71`), `title?`, `enabled?`, `bindToCurrentThread?`, `freshSession?`, `clientRequestId?` (`orchestratorMcp.ts:658-680`) | `projectId` defaults to the caller's project, **but the caller may name any project** while its run is live (`resolveProjectTarget` `:1171-1183`, `assertLiveCallerForOtherProject` `:1227-1234`). `bindToCurrentThread` defaults to true in its own project, giving runs that post in the calling thread. False means a new thread per run, with a **worktree** workspace strategy (`:1898-1906`) | Upserts a scheduled task with the caller's model and modes, `createdBy:"agent"`, `creationSource:"mcp"` (`:1989-2047`) | Interval of at least 60 s (`scheduledTask.ts:25`, `:205-206`). No count cap, no run cap |
| `schedule_task` (update, with `scheduledTaskId`) handler `handlers.ts:105-118` (`writes`) | any `scheduledTaskId` plus fields | **Any task in the environment** whose run modes are within the caller's (`loadScheduledTask` `:1963-1987`). Cross-project needs a live caller | Same upsert, keeping project, model and modes (`:2068-2142`) | none |
| `list_scheduled_tasks` (`reads`) `handlers.ts:119-125` | `environmentId?`, `projectId?` | Default is the caller's project. **Any `projectId` reads that project's tasks, prompts included** (`:2049-2066`) | read | none |
| `delete_scheduled_task` (`writes`) `handlers.ts:126-132` | `environmentId?`, `scheduledTaskId` | **Any task** within the caller's modes (`:2144-2157`) | delete | none |
| `run_scheduled_task_now` (`toolkits/thread/tools.ts:219-238`, `handlers.ts:94-110`) | `environmentId?`, `taskId` | `writesEnvironment`: needs a full-access caller (`McpToolAccess.ts:284-310`). **Bots are Supervised, so it always fails for them** | runNow | none |

### 1.2 Helpers (B2)

| Tool | Args | Scope | Server side | Caps |
|---|---|---|---|---|
| `delegate_task` (`actsAsCaller`) `tools.ts:86-97` | `task`, `target?{providerInstanceId, driverKind, model, options, environmentId, projectId}` (`orchestratorMcp.ts:96-125`), `title?`, `role?`, `isolation? shared or worktree`, `mode? async or wait`, `timeoutMs?`, `runtimeMode?`, `interactionMode?` (`:168-197`) | Local tasks are pinned to the caller's project: a different `target.projectId` is refused (`OrchestratorMcpService.ts:2411-2419`). The caller **may pick another provider instance or model** (`resolveTargetRechecking` `:2441-2446`). `isolation:"worktree"` builds a git worktree from the project root (`:2457-2490`). Modes can't rise (`:2447-2456`). `environmentId` delegates to a linked machine (`:2395-2409`) | Dispatches `delegated_task.request`. The child is a subagent thread in the same project. With `completionWake` the parent wakes on completion (`:2491-2536`) | **No depth or fan-out cap** (see §0). A child may delegate again |
| `task_status` (`actsAsCaller`) | `taskId` | Only tasks of the calling thread (`readTask` `:1479-1497`) | read, which marks the result delivered | none |
| `task_cancel` (`actsAsCaller`) | `taskId`, `reason?` | Same as `task_status`. Stops the child, its own delegates and its PR watches, after checking each child's modes (`:2597-2700`) | `thread.stop` and `stopDelegatedTasks` | none |
| `orchestrator_capabilities` (`reads`) `tools.ts:72-84` | `environmentId?`, `search?` | Lists every provider instance and model on the server (`:2310-2392`) | read | none |
| `t3_background_wait` (`actsAsCaller`) `tools.ts:140-157`, `handlers.ts:62-80` | `taskIds[1..20]`, `waiting?` | Only the caller's thread (`requireThreadScope`) | Holds the thread in Working | none |

**Stop:** in our tree, bot-web's Stop is `run.interrupt` with `holdQueue` (`packages/t3-adapter/src/thread.ts:15`,
`script.ts:433`). T3's `thread.stop` defaults to also stopping delegated tasks (contracts
`orchestrationV2.ts:2909-2918`). It is not verified that `run.interrupt` cascades to children.
Plan for the adapter to send `thread.stop` when live helpers exist.

### 1.3 Pages (B3)

| Tool | Args | Scope | Server side (unsandboxed T3) | Caps |
|---|---|---|---|---|
| `html_render` (`actsAsCaller`) `toolkits/html/tools.ts:73-103`, `handlers.ts:39-54` | `html` up to 512 KB, `title`, `height` | Publishes only into the caller's thread (`requireThreadScope`). The file goes to T3's `attachmentsDir` (`HtmlRender.ts:416-463`) | **Reads every absolute image path the HTML names, anywhere on the host** (`LOCAL_IMAGE_PATTERN` `HtmlRender.ts:157-168`, `inlineLocalImages` `:234-320`). The file's bytes must look like an image or SVG (`isImageBytes` `:181-195`), so `~/.aws/credentials` can't be inlined, but any photo, screenshot or SVG the user can read can. Then it **runs the page's scripts in headless Chrome** to measure it (`:443`), through a SOCKS proxy that only reaches public addresses (`publicProxy.ts:8-40`, `headlessChrome.ts:185-207`). The page loads from a synthetic origin with no file access (`headlessChrome.ts:461-487`) | Page and image byte limits |
| `html_preview` (`readsAsCaller`) `tools.ts:26-71` | `html`, `width?`, `appearance?` | Caller thread required | Same inlining. **Returns a PNG screenshot and the console output to the model**, so an inlined image is shown to the model | same |
| Viewer | n/a | n/a | T3 serves the page with `Content-Security-Policy: sandbox allow-scripts allow-forms allow-popups allow-downloads` (`http.ts:63-64`): **no `connect-src`**. bot-ui frames it with `sandbox="allow-scripts allow-forms"` (`packages/bot-ui/src/chat/HtmlRenderDocument.tsx:84`). Page scripts can make requests from the owner's browser to any host | n/a |

The display already exists. `chatView.ts:284-298` maps the render, bot-kit `feed.ts:1705-1706` makes
it an `artifact` row, and `apps/bot-web/src/features/chat/Attachments.tsx:149-170` shows `HtmlArtifact`.

### 1.4 Secrets (B4)

| Tool | Args | Scope | Server side | Caps |
|---|---|---|---|---|
| `request_secret` (`actsAsCaller`) `tools.ts:198-210` | `label`, `reason`, `placeholder?`, `delivery? "secretRef" or "file"`, `value?` (pasted), `timeoutMs?` (up to 1 h), `clientRequestId?` (`orchestratorMcp.ts:750-772`) | Only the caller's thread, and only with an active run owned by this provider session (`OrchestratorMcpService.ts:2159-2172`). The card closes when the run ends (`:2214-2253`) | `secretRef`: one-use, and **its only consumer is a webhook routine's signature** (`scheduledTask.ts:168-186`). `file`: "an owner-only file … deleted after 24 hours" (`orchestratorMcp.ts:782-787`), under T3's `secretsDir` (`config.ts:55`, `:171`) | one-use ref, 24 h file |

- **Verified in S4 (pin `a9e709f`, Claude 2.1.302, macOS):** T3 writes a `delivery: "file"` answer
  to `<T3 secretsDir>/files/<32 hex>` (`SecretRequests.saveToFile`). That one dir is shared by every
  thread of every Bot, and each file stays 24 hours. The Bots' sandbox read-denies the secrets dir,
  so a Bot's shell reads the file only through a `sandbox.filesystem.allowRead` re-allow, and none is
  narrow enough:
  - `allowRead <files>`: `ls` lists every Bot's files and `cat` reads each one;
  - `allowRead <files>/*`: the listing is hidden, but any file whose name is known still reads;
  - the secret store's own `*.bin` files stay unreadable either way.

  Either way one Bot can read another Bot's delivered keys, so `request_secret` stays denied (§3 B4's
  fallback, "What shipped" below). Opening it needs a per-Bot delivery dir first.
- **Card UI exists in our tree:**
  - adapter: `chatView.ts:249-250` (`kind:"secret"`), `thread.ts:394-415` and `script.ts:510-516`;
  - bot-web: the secret row in `features/chat/FeedRow.tsx` (in `Feed.tsx` before the row's view moved
    out), rendered by `SecretCard` in `packages/bot-ui/src/chat/Cards.tsx`.
- **1Password:** T3 accepts `{type:"reference", reference}` answers, read once through a configured
  secret provider, when the server advertises `secretRequestReferences` (contracts `secretRequest.ts:11-14`).

### 1.5 Pull requests (B5)

- **Inputs:** `link_pull_request`, `unlink_pull_request`, `watch_pull_request` and
  `unwatch_pull_request` take `PullRequestTargetInput`: `environmentId?`, `threadId?` (default: this
  thread), and either `url` or `repository` with `number` and `host`
  (`toolkits/pullRequests/tools.ts:36-57`). `link_pull_requests` and `unlink_pull_requests` take
  `threadId?`.
- **Access:**
  - **The writes accept any thread** within the caller's modes (`writesThread`, `handlers.ts:357-359`).
  - **`list_thread_pull_requests` reads any thread** (`reads`, `:518`).
  - Watch and unwatch are hidden from subagents (`tools.ts:387`, `:401`).
- **Side effects:**
  - **Linking "settles the thread on merge"** (`:296`).
  - **A watch wakes the thread on comments, reviews and checks.** That is untrusted text starting
    turns.
- **They only work in a git checkout.** Reading a PR needs a project that is a checkout of that
  repository (`:163-166`), and a Bot folder never is (`botsSettings.mjs:433-438`).
- **Guides:** `write_pull_request_guides` and `read_pull_request_guide` spend a model and are off
  by default (`FOUNDATION.md:1112`).

## 2. What the launcher has today

- **Lists:** `T3_DENIED_TOOLS` (`botsSettings.mjs:289-385`), `T3_ASK_TOOLS = []` (`:394`),
  `T3_ALLOWED_TOOLS = [t3_environment_read]` (`:403`). Codex derives its lists from these
  (`codexBotsConfig.mjs:64-80`, `:459`, `:497-502`).
- **Levels:**
  - bot-kit `PERMISSION_TABLE` (`packages/bot-kit/src/permissions/index.ts:52-67`) and
    `docs/design/permissions-v07.md`;
  - the answerer's level step (`rulesAnswerer.mjs:507-546`) and `rulesLevel.mjs:81-100`;
  - `botLevel` and `recordLevelUse` (`permissions.mjs:40`, `:81`).
  
  Levels only answer cards on runs the owner attended. `runOrigin` returns `"unknown"` for
  `createdBy:"agent"` messages (`packages/bot-kit/src/handoffs/origin.ts:39-55`). **So today a
  helper's cards would never be answered by a level.**
- **Routines:**
  - bot-web creates them through `packages/t3-adapter/src/routines.ts`, whose header says "never
    by the agent" (`:1-5`). They are Supervised, use `root` and bind to a thread (`routineMapping.ts:9`, `:68-84`).
  - The Routines page filters by `projectId` (`apps/bot-web/src/features/details/RoutinesSection.tsx:113`)
    and already labels "another chat" (`:287-288`).
  - The limits worker reads every routine row in every Bot's project (`apps/openbots/src/limits/service.mjs:1-12`).
    **A Bot-made routine is counted toward the 48-run cap with no change.**
  - The persona tells Bots "You can't schedule anything yourself" and gives the proposal block and
    a 15-minute floor (`packages/bot-kit/src/bots/persona.ts:55-63`).
  - Routine prompts must pass `maintenancePromptProblem` (`/compact`, `/logout`:
    `packages/bot-kit/src/chat/maintenance.ts:25-27`). **A `/logout` routine or helper task would
    log out the shared bots Claude config.**
- **Hooks:** the launcher writes none today. The only `disableAllHooks` in the docs is T3's
  title-generation run (`FOUNDATION.md:1128`). Skill and agent hooks are the reason Skill and
  Agent are denied (`FOUNDATION.md` §11c).

## 3. Decisions per group

### The guard (shared by B1-B4)

- **Hook entry**, owned by `buildBotsSettings`, like `allowedMcpServers`:
  `hooks.PreToolUse = [{ matcher: "mcp__t3-code__.*", hooks: [{ type: "command", command: "NODE_OPTIONS= NODE_PATH= <abs node> <runtime>/t3GuardHook.mjs <controlUrl> <tokenFile> || exit 2", timeout: 600 }] }]`.
  `disableAllHooks` is forced off. The script lives in the launcher's runtime, outside every Bot
  folder, so Bots can't write it. Its token file is 0600 in `<state>/control`, which Bots can't read.
- **The hook** reads stdin (`tool_name`, `tool_input`, `cwd`, `session_id`, `transcript_path`),
  POSTs it to `POST /v1/t3-guard` (a new `t3-guard` scope that no phone or device ever holds),
  prints Claude's `hookSpecificOutput.permissionDecision` (`deny` with a one-line reason, or `ask`),
  or prints nothing.
  - **Its own 3 s deadline beats Claude's timeout.** Any throw, non-200 or timeout exits 2 (block).
    Claude's timeout is 600 s, not 30 s: the deadline starts only once node runs, and a hook Claude
    times out is non-blocking, so a loaded host must never make node's start outlast Claude's wait.
  - **The route signs its answer.** The hook presents a bearer derived from the token, sends a
    fresh nonce, and believes only an answer whose HMAC (key also derived from the token) covers
    that nonce, the decision and the reason. It refuses redirects. Whatever else listens on the
    control port after a crash learns no key and gets every call blocked.
  - **Tradeoff:** Claude treats a hook that crashes or times out with a non-2 exit as non-blocking,
    which fails open. So the script must never exit any other way, and verify must prove it.
- **The route** (pure policy in `t3Guard/<group>.mjs`, context in `t3Guard/context.mjs`) does this:
  1. Finds the Bot by the realpath of `cwd` equal to `<projectsDir>/<botId>`. A rooms seat folder,
     a worktree or an unknown path is denied.
  2. Finds the calling thread: the thread in the Bot's project whose provider thread
     `nativeThreadRef` equals `session_id` (contracts `orchestrationV2.ts:1085-1093`; S0 checks this
     on 2.1.296).
  3. Finds the active run and its origin (`ledgerAttribution`, `handoffs.mjs:338-347`) and the
     thread's lineage (subagent or not).
  4. Reads the Bot's level.
  5. Applies the group's pins, then the level's verdict for the action class. A "run" verdict is
     recorded with `recordLevelUse` so the feed's "Allowed by …" line shows it.
- **Fail closed in settings too.** `T3_GUARDED_TOOLS` is removed from the deny list only when
  `ensureBotsSettings` wrote the hook and a probe passed: a cross-project `list_scheduled_tasks` must
  come back denied. Readiness then shows `t3Guard: ok | missing`.
- **No allow rule is ever written.** T3's own `allowedTools` already runs what the guard leaves alone.
- **Readiness also needs** no `disableAllHooks` or `allowManagedHooksOnly` in the managed settings
  (JSON, drop-ins, the macOS MDM plists) or in `<claudeBotsDir>/remote-settings.json`; a plain,
  parseable `.claude` in every Bot and seat folder (the launcher makes the dir; on Linux the
  sandbox's write deny binds only to a path that exists); and a `claude-bots` instance with no
  `launchArgs` and no `binaryPath` of its own (Set up replaces it otherwise: a launch arg can carry
  `--settings {"disableAllHooks":true}`).
- **Bot-made routines.** A run of a routine a Bot saved (`createdBy: "agent"`) is origin
  `bot-routine` in the guard, and `unknown` for bot-kit's `runOrigin`. It is not owner-attended: no
  saved rule or level answers its cards, it can't change routines, start helpers or ask for a
  secret, and the guard answers its calls as **Ask every time**.
- **The sandbox must be required.** With the bots settings' `sandbox: "optional"`, Bash may run
  unsandboxed: a Bot can then read the guard token and the credential Claude holds for T3's MCP
  endpoint, and call T3 past the hook. The guard holds only with the sandbox required.
- **New action classes** in `PERMISSION_TABLE` (verdicts for ask / important / everything):
  - `routine-save` (create or update its own routine): **ask / run / run**. Grok 0.75.8: "saving its
    own routines isn't risky".
  - `helper`: **ask / run / run**.
  - `page`: **run / run / run**. It only changes what the Bot's own chat shows.
  - `secret-card`: **run / run / run**. The card is the consent; the owner always sees it.
  - Existing classes are reused: `delete` (ask / ask / run) and `read` (run everywhere).

### B1 Routines: option (c-guard)

| Call | Pins (deny otherwise) | Class |
|---|---|---|
| `schedule_task` create | `environmentId` absent. `projectId` absent or the Bot's own. `bindToCurrentThread` absent or true. `schedule.type` is not `webhook` (it needs T3 Connect, and a URL-token-only trigger would start turns from untrusted bodies). An interval is at least 15 min (the persona's proposal floor). Prompt passes `maintenancePromptProblem`. Run origin is `owner`: no self-spawning from routine, handoff, channel or helper runs. At most 10 agent-made routines per Bot | `routine-save` |
| `schedule_task` update | Task's `projectId` is the Bot's. Same schedule and prompt pins. A task with `createdBy:"user"` (made by the owner) is classed `other` (ask / ask / run). `enabled:false` alone (a pause) is `read` | `routine-save` / `other` / `read` |
| `list_scheduled_tasks` | `projectId` absent or own, `environmentId` absent | `read` |
| `delete_scheduled_task` | Task in its own project | `delete` (Grok: deletes still ask) |
| `run_scheduled_task_now` | **Stays denied**: inert for Supervised callers, and the Routines page owns Run now | n/a |

**UI:**
- **Routines page:** no list change. Add a "Made by <Bot>" badge from `createdBy:"agent"`, which
  `toRoutineView` already exposes (`routineMapping.ts:46-47`).
- **Chat:** the tool row reads "Saved routine 'X' · next run …" and links to the Routines page.
- Pause, delete and the cap work as they do today.
- At level `ask` the owner gets T3's card. The proposal block stays the fallback the persona
  describes for Codex Bots.

### B2 Helpers: (a) for status, cancel and wait; (c-guard) for delegation

- **`delegate_task` pins:**
  - `target.environmentId` and `target.projectId` absent.
  - `target.providerInstanceId` absent or the caller's own instance. A Claude Bot must not start
    `codex-bots` children, which get no guard. `driverKind` absent.
  - `model` absent, or one of the host's resolvable models (`botsModelsInfo`, `botsSettings.mjs:221-232`).
  - `isolation` absent or `shared`. A worktree would put the child's cwd outside the Bot folder.
  - `runtimeMode` and `interactionMode` absent or `inherit`.
  - The task passes `handoffTaskProblem` (`maintenance.ts:30`).
  - **Depth 1:** the calling thread must not be a subagent.
  - Origin `owner` or `routine`.
  - At most 3 live helpers per Bot, and 24 started per Bot per local day. Both are config in limits.
  - Class: `helper`.
- **`task_status`, `task_cancel`, `t3_background_wait`, `orchestrator_capabilities`:** class `read`,
  with `environmentId` absent. T3 already scopes the first three to the calling thread.
- **Needed outside the guard:**
  1. **Attribution.** A run started by `delegated_task.request` in a Bot's project inherits its
     parent run's origin. Today it is `"unknown"` (`origin.ts:39-55`), so every helper card would
     go to the owner, or be declined when away.
  2. **Stop cascades.** Parent Stop sends `thread.stop`, which stops delegated tasks by default,
     whenever app-owned children are live.
  3. **Helper UI:**
     - side-chat lists hide subagent threads;
     - the parent message shows helper chips (bot-kit `steps.ts:257` already folds `subagent` items);
     - a Helpers sheet gives status and Stop for each helper;
     - a child thread's pending cards show in the parent chat's dock.
- **Tradeoff:** helpers spend the owner's subscription. The 48-run cap counts routine runs, not
  helpers, so the daily helper cap above is the lever.

### B3 Pages: (c-guard)

- **`html_render` and `html_preview` pins:**
  - Every `LOCAL_IMAGE_PATTERN` match must realpath inside the Bot folder, with no symlink out.
    S3 mirrors the regex, with a drift test that reads `HtmlRender.ts`.
  - Origin must not be `channel` or `room`, which have no viewer.
  - Class: `page`.
  - **Allowed in routine runs**, so a routine can refresh a Page.
- **Library:** a "Pages" section lists `artifact` rows from the Bot's threads. The latest per title
  is the Page, with "Updated …". The persona line on Markdown dashboards (`persona.ts:55`) becomes
  "render with html_render and propose or save a refresh routine".
- **Tradeoff, flagged:**
  - A rendered page runs scripts in the owner's browser with unrestricted network (`http.ts:63-64`).
    It can send what it shows to any host, or send blind no-cors requests to the owner's LAN.
  - Server-side egress at publish only reaches public hosts. The Bot already has WebFetch, so that
    adds no new leak once image paths are pinned to the folder.
  - Recommended for the Library view (owner decision): serve Pages through a launcher route that
    reads T3's attachment and sets `default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:`.
    That gives no network. The chat inline frame keeps T3's URL, as T3 itself does.
- **Lifetime:** Pages are T3 attachments, so deleting a thread or a Fresh start removes them.

### B4 Secrets: (c-guard)

- **Pins:**
  - `delivery` must be `file`. A `secretRef`'s only consumer, a webhook routine, stays denied.
  - Origin `owner`: no routine, handoff, channel or helper runs. Nobody is there to answer, and
    T3 says "Never from an old thread".
  - Class: `secret-card`.
- **Must verify (S4):** the delivered file must be readable by the Bot's sandboxed shell. If it
  sits under the T3 state's `secretsDir`, the sandbox's read denies probably block it. Then add one
  narrow `sandbox.filesystem.allowRead` for exactly that file dir. If that can't be narrow, keep
  `request_secret` denied.
- **Tradeoff, flagged:** "the value never reaches the model" holds only while the Bot behaves. A
  value delivered as a file can be `cat`ed or sent by a prompt-injected Bot. App keys belong in
  Executor (connect-from-chat), where the Bot never holds them. Use secret cards only for CLI tools
  and scripts in the Bot folder.
- **1Password:** `SecretCard` gets "From 1Password" (an `op://…` reference, sent as
  `{type:"reference"}`) when the server advertises `secretRequestReferences`.
  - **Caveat:** our T3 runs with its own `HOME` (§11h), so the `op` CLI session must exist there.
  - Readiness says so when it doesn't.

### B5 PR tools: coding hand-off, launcher-owned (c)

- **Still denied on Bot threads:** every PR tool and both guide tools, for these reasons:
  - Bot folders are not checkouts, so reads fail.
  - Linking settles the Bot's chat on merge.
  - A watch starts turns from untrusted PR comments.
  - The writes and `list_thread_pull_requests` accept any `threadId`.
- **Flow:**
  1. The Bot asks for a coding hand-off, either as a proposal block (like routine proposals) or
     with one tool on a launcher MCP server, pinned like `computer`. The request names a repo and
     a task.
  2. The owner's card names the repo, the task and the model.
  3. The launcher, over its operate session, reuses or creates a T3 project for the repo. The repo
     must be on an owner allowlist (Settings › Coding repos).
  4. The launcher launches a thread with `workspaceStrategy:{type:"worktree"}` on a dedicated
     **coding instance** with its own config dir and settings.
  5. Only that instance's threads get the PR tools. The guard pins `threadId` and `environmentId`
     absent there.
  6. T3's `PullRequestWatchReactor` wakes the coding thread.
  7. On finish (PR link or summary), the launcher delivers a result card into the Bot chat through
     the existing handoffs ledger and the dock's `handoff-answer` row.
- **Blocking owner decision:** git push and PR creation need GitHub credentials, which Bots are
  read-denied today. Three options:
  - a launcher credential helper backed by Executor's GitHub connection;
  - the owner's `gh` auth, explicitly opted in for the coding instance only;
  - push-less: the Bot gets a patch and a branch, and the owner pushes.
  
  §11g also keeps T3's built-in instances off, so the coding instance is new. Ship B1-B4 first.

### Still denied after this change

- `t3_thread_*`: read, list, search, wait, send, send_attachments, launch, update, organize,
  interrupt, configure, transfer.
- `create_threads`, `t3_queue`, `t3_pending_request`, `t3_workflow_stop`.
- `t3_project_*` and `t3_worktree_*`.
- `t3_environment_links`, `t3_environment_link`, `t3_environment_unlink`,
  `t3_environment_preferences_update`.
- `t3_attachment_*`, `run_scheduled_task_now`.
- Every `preview_*` (including `preview_act`), `t3_preview_*` and `device_*`.
- All PR and guide tools on Bot threads.
- All newly opened tools for Codex Bots.

## 4. Tests

- **`apps/openbots/test/t3Tools.test.mjs`** today asserts three lists and "allows only the
  environment read, asks for nothing" (`:33-49`). Change it to:
  - four lists (`denied`, `ask`, `allowed`, `guarded`), each tool classified exactly once against
    the pinned names (`:23-31` stays);
  - guarded equals the opened set, and the still-denied list above is denied;
  - `managedRules` puts guarded tools in deny when the guard is not installed, and never in allow;
  - Codex's enabled tools are unchanged (`t3_environment_read` only).
- **New `apps/openbots/test/t3Guard.test.mjs`:** a table of tool × args × origin × level ×
  lineage for the decision. Plus:
  - the context: cwd outside every Bot, a symlinked cwd, an unknown session, the launcher down,
    all deny;
  - hook script behavior: throw, timeout and malformed stdin all exit 2.
- **`scripts/verify-bots-offline.mjs` (c)** (`:1866-1958`) runs real Claude against a stub
  `t3-code` with T3's `--allowedTools`. Rewrite it data-driven from each group's `VERIFY_CASES`:
  - In-bounds calls reach the stub with no card at `important`.
  - Out-of-bounds calls never reach it and raise no card: other `projectId`, other
    `scheduledTaskId`, a webhook schedule, `environmentId`, `isolation:"worktree"`, another
    `providerInstanceId`, a helper delegating, an image outside the folder, a `secretRef` delivery.
  - At level `ask`, guarded writes raise a card.
  - **Controls:**
    - with the hook entry removed, a cross-project `list_scheduled_tasks` reaches the stub, which
      shows the hook is load-bearing;
    - with the guard route returning 500 or hanging, the call is blocked.
  - Today's check text "only t3_environment_read is offered" changes.
- **Other tests:**
  - **limits:** an agent-made routine row is counted and paused at the cap.
  - **bot-kit:** `origin.ts`, a delegated run inherits its parent's origin; `permissions`, the new
    table cells (`permissions.test.ts`).
  - **adapter:** Stop with live children sends `thread.stop`.

## 5. Implementation slices (parallel worktrees)

The group policy files split the work, so S1-S4 never edit the same launcher file. S0 lands first,
or in parallel against stub group modules that deny everything.

| Slice | Owns | Acceptance |
|---|---|---|
| **S0 Guard foundation** | new `apps/openbots/src/control/t3Guard/{index,context,api}.mjs` and `t3GuardHook.mjs`; stub `t3Guard/{routines,helpers,pages,secrets}.mjs` (each exports `TOOLS=[]`, `check`, `VERIFY_CASES=[]`, `SANDBOX_ALLOW_READ=[]`); `botsSettings.mjs` (`T3_GUARDED_TOOLS` from the group `TOOLS`, hook entry, fail-closed deny, composed allowRead); `codexBotsConfig.mjs` (a separate Codex list); `server.mjs` and `scopes.mjs` (route, `t3-guard` scope, token); `packages/bot-kit/src/permissions/index.ts` and its test (4 classes); `docs/design/permissions-v07.md` table; `apps/openbots/test/t3Tools.test.mjs`, new `t3Guard.test.mjs`; `scripts/verify-bots-offline.mjs` (c) harness | `npm test` green. verify (c) green with empty groups: same behavior as today, plus both controls (no hook means a leak; guard down means blocked). Codex lists unchanged |
| **S1 Routines (B1)** | `t3Guard/routines.mjs` and its test; `apps/bot-web/src/features/details/RoutinesSection.tsx` (badge); chat tool-row copy (bot-kit `chat/steps.ts` title for `schedule_task` only); limits test case | Every pin in §3 B1 has a deny case and an allow case. verify (c): own create runs with no card at `important` and asks at `ask`; webhook, 1-min interval, other project and owner-routine delete are denied or asked as specified. The routine shows on the Routines page and counts toward the cap |
| **S2 Helpers (B2)** | `t3Guard/helpers.mjs` and its test; `packages/bot-kit/src/handoffs/origin.ts` (inherit) and its test; `packages/t3-adapter/src/thread.ts` (`interrupt`: `thread.stop` when children are live), lineage in `threadView.ts`; bot-web `details/ChatsSection.tsx`, `threads/ThreadsSidebarSection.tsx` (hide subagents), helper chips and sheet (new `features/chat/Helpers.tsx`), child cards in the dock (bot-kit `chat/dock.ts`) | Depth 2, worktree, cross-instance, a 4th live helper, and routine-origin delegation from a helper are denied. A helper's in-folder edit is answered by the level. Parent Stop ends the children (adapter test, plus a fake-agent run if possible) |
| **S3 Pages (B3)** | `t3Guard/pages.mjs` and its test (regex mirror plus a drift test against `vendor/…/HtmlRender.ts`); `apps/bot-web/src/features/files/FilesPage.tsx` and new `PagesSection.tsx`; optional launcher route `control/pages.mjs` with a strict CSP (owner decision) | Images outside the folder, symlinks out and `..` are denied; in-folder images are allowed; `html_preview` follows the same rules. Allowed in a routine run, denied in channel and room runs. The Library shows the latest Page per title |
| **S4 Secrets (B4)** | `t3Guard/secrets.mjs` and its test (exports `SANDBOX_ALLOW_READ`); `packages/bot-ui/src/chat/Cards.tsx` (`SecretCard`: From 1Password); the `answerSecret` reference type in `packages/t3-adapter/src/thread.ts`. **This touches the same file as S2, but a different function.** One line in `apps/bot-web/src/features/chat/Feed.tsx` | `secretRef` delivery denied; routine and helper origins denied. A sandboxed shell in verify can read the delivered file and nothing else in `secretsDir`. If not, the tool stays guarded-off and the slice reports it. The reference answer saves |
| **S5 Coding hand-off (B5)** | after the owner's credential decision: new `control/codeHandoff.mjs`, the coding instance config (new `control/codingInstance.mjs`), the Settings › Coding repos UI, the handoff result card | Separate design gate. Not in the first wave |
| **S6 Integration (last)** | `packages/bot-kit/src/bots/persona.ts:39-63` (schedule, helpers, pages and secrets wording per level), the `packages/t3-adapter/src/routines.ts` header, a `docs/build/FOUNDATION.md` §11 entry for the guard, the research 30 B2 depth-cap correction | `npm test`, `verify:bots-offline`, and `verify:bots-permissions` in one real turn |

**Merge order:** S0, then S1-S4 in parallel. The only shared files are `thread.ts` (S2 and S4,
different functions) and one line of `Feed.tsx` (S4). S6 goes last.

## 6. What shipped (2026-11-08)

Every open group is Claude-only, and open only while the guard is ready (FOUNDATION §11m). Codex
Bots keep `t3_environment_read` alone. The persona (bot-kit `OPEN_BOTS_RULES`) says "if you have
the tool", and keeps the routine proposal block and the Markdown `out/pages/` page as fallbacks.

| Group | Status | Tools open |
|---|---|---|
| Guard (S0 + review fixes) | Built | none of its own |
| B1 Routines (S1) | Open, guarded | `schedule_task`, `list_scheduled_tasks`, `delete_scheduled_task` |
| B2 Helpers (S2) | Open, guarded | `delegate_task`, `task_status`, `task_cancel`, `t3_background_wait` |
| B3 Pages (S3) | Open, guarded | `html_render`, `html_preview` |
| B4 Secrets (S4) | Pins written, tool closed (§1.4). **Owner decision 2026-11-09:** every secret is saved in Executor, and `request_secret` stays closed | none |
| B5 Coding hand-off | Not started, waits on the owner's credential decision | none |

**Deviations from §3, by group.** Each is in the group file's header or its tests.

- **Guard** (`t3Guard/index.mjs`, `context.mjs`, `api.mjs`, `t3GuardHook.mjs`):
  - A deny is exit 2 with the reason on stderr, not a printed `permissionDecision`.
  - The hook command ends `|| exit 2` and clears `NODE_OPTIONS` and `NODE_PATH`.
  - The thread is found by `session_id`, and the hook's cwd must agree with it.
  - `SANDBOX_ALLOW_READ` entries are functions of `paths`. VERIFY_CASES may use `__BOT__`,
    `__OWN_PROJECT__` and `__OTHER_PROJECT__`.
  - The review fixes added more. Verdicts are HMAC-signed over a per-call nonce, and redirects are
    refused. Claude's hook timeout is 600 s. An `environmentId` is denied at any depth. Capped tools
    are checked one at a time with 60 s reservations. Readiness also reads the MDM plists and
    `remote-settings.json`, needs a plain `.claude` in every Bot and seat folder, and treats an
    unparseable folder settings file as a problem.
  - New origin `bot-routine`: a run of a routine a Bot saved is answered at Ask every time.
- **Routines** (`t3Guard/routines.mjs`):
  - `delete_scheduled_task` deletes only routines the Bot made. The owner's routines are denied, not
    asked: the owner deletes them on the Routines page.
  - Any prompt that starts with `/` is denied, a wider check than `maintenancePromptProblem`.
  - Every change is pinned to the owner's chat, updates included. A helper or a Claude subagent
    inside the session is refused.
  - Only a task with `createdBy: "agent"` is the Bot's own. Any other (the owner's, or `"system"`)
    can't be deleted, and a change to it is class `other`. The context goes the other way for runs:
    a run of any task not `createdBy: "user"` is `bot-routine`. Both choices fail closed.
  - The chat's tool row says "Saved routine “X”" (or Paused, Resumed, Changed). It has no "next
    run" and no link to the Routines page yet. The Routines page shows "Made by <Bot>".
- **Helpers** (`t3Guard/helpers.mjs`):
  - `orchestrator_capabilities` stays denied (§3 B2 classed it `read`): it lists every provider
    instance and model on the server, and a Bot has no use for another instance.
  - `HELPERS_LIVE = 3` and `HELPERS_PER_DAY = 24` are constants in the group file, not limits config.
  - A Claude subagent inside the Bot's session counts as one level down: it can't delegate, and it
    counts as a working helper.
  - Every argument T3 doesn't define for the tool is denied. `target` may carry only
    `providerInstanceId` (the Bot's own), `model` and `options`.
  - A named model is checked only when the bots settings restrict the models.
  - `task_status` and `task_cancel` are also checked against the calling chat's own delegated
    tasks, on top of T3's own scoping.
  - Side-chat lists hide helper chats through `threads/model.ts` and bot-kit `chats.ts`, not
    `ChatsSection.tsx`. The chip, sheet and docked cards are in `features/chat/Helpers.tsx`.
- **Pages** (`t3Guard/pages.mjs`, `control/pages.mjs`):
  - Origins are an allowlist, owner and routine only. Channel, room, handoff, unknown and
    `bot-routine` runs are denied, so a routine a Bot saved can't refresh a Page.
  - An image with `..` anywhere is denied, even when it resolves inside the folder. So is a hard
    link or a folder.
  - The Library route shipped, with the strict CSP: a no-script frame plus a sandboxed page with no
    network, opened by a one-page view ticket. WebRTC is outside CSP where the browser lacks
    `webrtc 'block'`. The chat's inline frame keeps T3's URL.
- **Secrets** (`t3Guard/secrets.mjs`):
  - `TOOLS` stays empty, with the pins written and tested. §1.4 has why.
  - The 1Password reference answer (`SecretCard` "From 1Password", `answerSecret` reference type)
    was not built.

**Still open:**
- One real-T3 turn (`verify:bots-permissions`) that checks a guarded call end to end. The offline
  checks run the Claude CLI, and T3 runs Claude through the Agent SDK. This is left for the owner.
- The B5 credential decision.
