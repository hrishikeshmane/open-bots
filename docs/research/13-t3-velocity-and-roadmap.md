# 13: T3 velocity, API churn and roadmap (what to ride, what to build)

Date: 2026-10-14. This was read-only research.

- **Sources:**
  - a full-history clone of `pingdotgg/t3code` (HEAD `cb65643b`, 2026-10-14) in `~/opne-bots-dev/research/t3code-full`;
  - read-only `gh` queries (merged and open PRs, issues, discussions, releases);
  - the npm registry (`npm view t3`).
- **Pin studied:** `v0.0.46-nightly.20261012.3021` (`7b6d9075`).
- **Tags:** **[C]** means confirmed from code, git, GitHub or our own measurement. **[I]** means inferred.
- **Raw data and scripts** are in `~/opne-bots-dev/research/{data,probe,gh,scripts}`; see §7.

---

## 0. TL;DR

- **T3 is moving faster than "50 commits a day" suggests, and it just had a rewrite.**
  - Commit rate: 1,542 commits in 30 days (51/day) and 3,553 in 90 days (39/day). It has been about 79/day since Orchestrator V2 landed on 2026-10-02. [C]
  - The V2 landing was **PR #2829, one squash commit** (+380k / −203k lines, 1,907 files). It bumped `ORCHESTRATION_PROTOCOL_VERSION` 1 → 2 and broke everything: 114 new type errors in mobile's glue overnight. [C]
  - **V2 is not in any stable release yet.** npm `latest` is `0.0.45`, which is pre-V2; V2 ships only as `nightly`. [C]
- **The data model has calmed down, but the wiring has not.**
  - Since V2 landed, the contracts types we read changed only additively: turn items 23 → 24, commands 49 → 51, ThreadShell fields 52 → 54 (all optional), RuntimeRequest and ID brands unchanged. [C]
  - The breaks are in client-runtime **connection, platform, relay, session and runtime wiring**: layer exports moved into namespaces, store interfaces gained members, cache schema literals changed, subpaths were renamed. [C]
- **How often a bump breaks us, by type-checking real consumer code at tag X against packages at tag Y** [C]:
  - **Mobile app** (the closest analogue to bot-web), post-V2:
    - 1-day bumps break 63% of the time (median 2 errors in 1 file);
    - 3-day bumps 88% (median 4);
    - **7-day bumps 100% (median 12 errors in 10 files, max 44)**.
    - Before V2, weekly bumps broke 5 of 6 times, with a median of 3 errors.
  - **Bot-web's actual Phase-0 imports** (53 symbols), AST diff: 7-day windows broke 27% of the time outside the rewrite, **80% post-V2, median about 4 symbols**. Bumping the pin to today's nightly (10-12 → 10-14) breaks nothing.
- **Fix size:** a typical weekly fix is **small and mechanical**: rename an import, add a store method, update a schema literal, add a `Record` key. Our estimate is about 0.5–2 hours a week at bot-web's planned size [I]. The exception is a protocol bump or rewrite: the V2 week cost mobile 147 errors in 29 files.
- **Direction:**
  - T3 is shipping scheduled tasks and webhooks, a server-side inbox, delegate/subagents, OAuth MCP access for outside agents, MCP Apps and a server-side preview browser. All of these are nightly-only. [C]
  - It is about to ship **"Home"**, an always-on agent thread with persona, notes and cross-machine reach (#15975, open, by Theo), and **Settings → Tools** for MCP servers (#17101, open, by Julius). [C]
  - It is **not** shipping personas or custom system prompts, memory, Web Push, a plugin runtime, or **npm packages for client-runtime/contracts** (Ideas #7000 and #6977 got no reply). [C]
  - Outside feature PRs need prior approval and are mostly closed; focused fixes get merged. [C]
- **Recommendation:**
  1. **Keep** compiling against the vendored packages, but put a **thin adapter package** (`packages/t3-adapter`) between them and the rest of our code. It is the only importer of `@t3tools/client-runtime`, and it hands out our own small view types and commands (§6.2).
  2. **Bump weekly** in lockstep (submodule plus npm `t3`), with a nightly canary against T3 `main`.
  3. **Treat any protocol bump or rewrite as a planned migration**, not a routine bump.
  4. Never pin `preview` builds.

---

## 1. Velocity at a glance

| Metric | Value | Tag |
|---|---|---|
| Repo age | First commit 2026-02-07; 5,491 commits total | [C] |
| Commits on `main`, last 30 days (since 2026-09-14) | 1,542 (≈51/day) | [C] |
| Commits on `main`, last 90 days (since 2026-07-16) | 3,553 (≈39/day) | [C] |
| Commits since V2 landed (2026-10-02 19:22 UTC, ≈11.5 days) | 908 (≈79/day; peak 124 on 10-10) | [C] |
| PRs merged to `main`, last 90 days | 3,461 | [C] |
| History shape | Linear, squash merges; subjects end in `(#NNNNN)` | [C] |
| Nightly tags, last 30 / 90 days | 106 / 424 (3–8 per day; built by a 30-minute check) | [C] |
| Stable tags | v0.0.37 (08-31), .38 (09-01), .39 (09-06), .40 (09-07), .42 (09-15), .43 and .44 (09-29), **.45 (10-02, pre-V2)** | [C] |
| npm dist-tags | `latest` 0.0.45 · `nightly` 0.0.46-nightly.20261014.3093 · `preview` 0.0.46-preview.20261010.2909 | [C] |
| Open PRs / open issues / Ideas discussions | 1,539 / 1,379 / 1,458; issues opened per month 404 → 896 → 985 → 1,234 (Oct 1–14) | [C] |

**The event that dominates the window:** [#2829](https://github.com/pingdotgg/t3code/pull/2829) "feat(orchestrator): introduce new orchestrator".

- It was squash-merged on 2026-10-02 (`de34391427`): 1,907 files, +379,874 / −202,796.
- It created `apps/server/src/orchestration-v2`, `packages/contracts/src/orchestrationV2.ts`, `apps/server/src/scheduling` and `apps/server/src/scheduledTasks`.
- It bumped the protocol 1 → 2 and rewired client-runtime. [C]
- `v0.0.45` (10-02 10:33 PDT) is **not** a descendant of it. No stable has shipped since, and the migration issue [#14871](https://github.com/pingdotgg/t3code/issues/14871) gives no date for "V2 stable". [C]

**Release channels** (`docs/operations/release.md`) [C]:

- `nightly` is the release candidate.
- `stable` is a promoted nightly commit.
- `preview` is the maintainers' test train. It can be built from **unmerged branches**, nothing resolves it by default, and its release body is a warning rather than notes.
- Release notes are auto-generated PR lists, with no feature summaries and no 0.1 or 1.0 plan.

---

## 2. Churn per path

Lines added and removed **exclude #2829** unless noted. "Non-test" excludes `*.test.*`, `*.spec.*`, `__tests__` and fixtures. Post-V2 means 10-02 20:00 UTC to 10-14, about 11.5 days. [C]

| Path | Non-test LOC now | 30d commits | 30d +/− | 90d commits | 90d +/− | Post-V2 commits | Post-V2 +/− (non-test) |
|---|---|---|---|---|---|---|---|
| packages/client-runtime | 40.3k | 168 | +30,392 / −4,587 | 356 | +67,007 / −9,182 | 116 | +19,069 / −4,136 (+8,263 / −2,361) |
| packages/contracts | 27.6k | 198 | +7,030 / −1,529 | 439 | +19,444 / −2,500 | 120 | +4,987 / −1,022 (+3,729 / −805) |
| packages/shared | 24.3k | 166 | +15,410 / −1,227 | 296 | +30,936 / −2,512 | 110 | +11,252 / −780 (+6,192 / −574) |
| apps/web/src/components/ui | 6.6k | 71 | +1,373 / −1,011 | 147 | +2,760 / −2,125 | 25 | +377 / −118 |
| ↳ the 37 files we copy into `bot-ui` | – | 56 | +731 / −681 | 111 | +1,329 / −955 | 18 | +252 / −52 |
| apps/web/src/components/chat | 38.9k | 227 | +19,270 / −4,178 | 554 | +58,046 / −19,190 | 134 | +13,013 / −2,167 |
| apps/server/src/orchestration-v2 | 94.4k | 176 (dir created 10-02) | +57,446 / −53,006 | = 30d | = 30d | 174 | +57,158 / −53,003 (+17,482 / −34,563) |
| apps/server/src/scheduling | 0.06k | 6 | +40 / −11 | = 30d | = 30d | 5 | +40 / −11 |
| apps/server/src/scheduledTasks (the real feature) | – | 12 | +3,039 / −354 | = 30d | = 30d | 11 | +3,039 / −354 |
| apps/server/src/mcp | 10.7k | 63 | +9,820 / −2,820 | 84 | +13,342 / −3,188 | 53 | +9,139 / −2,714 |
| apps/mobile/src (reference consumer) | – | 317 | +71,009 / −23,050 | 680 | +154,999 / −46,389 | 183 | +43,047 / −8,571 |

Named surface files, as commits in 30d / 90d / post-V2, with post-V2 lines [C]:

| File | 30d | 90d | Post-V2 | Post-V2 lines |
|---|---|---|---|---|
| client-runtime `connection/` (dir) | 21 | 45 | 16 | +4,221 / −559 |
| `connection/catalog.ts` | 5 | 7 | 4 | +30 / −0 |
| `state/connections.ts` | 2 | 5 | 2 | +24 / −1 |
| `state/threads.ts` | 8 | 18 | 4 | +81 / −111 |
| `state/shell.ts` | 3 | 9 | 2 | +127 / −6 |
| `state/threadCommands.ts` | 7 | 15 | 4 | +20 / −1 |
| `operations/commands.ts` | 8 | 16 | 6 | +69 / −1 |
| `state/server.ts` (scheduled tasks, secrets) | 15 | 39 | 10 | +86 / −19 |
| client-runtime `package.json` (exports map) | 26 | 52 | 20 | +86 / −28 |
| contracts `orchestrationV2.ts` | 25 | 25 | 24 | +585 / −38 |
| contracts `rpc.ts` | 27 | 63 | 17 | +249 / −36 |
| contracts `scheduledTask.ts` | 4 | 4 | 3 | +157 / −3 |

What the numbers mean:

- The files named in the brief churn **modestly and mostly additively**. Most of the volume goes into new subpaths: client-runtime grew from **36 to 103 subpaths** between 08-15 and 10-14. [C]
- The surface itself is growing about 1 subpath a day. [I]
- The copied UI primitives move about 13 lines a day, which a monthly re-sync covers. [I]

---

## 3. Breaking changes to the surface bot-web uses

### 3.1 Method

Three complementary measurements over all 61 daily nightlies from 2026-08-15 to 2026-10-14 (the last nightly of each day) [C]:

1. **AST export diff.**
   - What it covers: every exported symbol of `@t3tools/contracts`, `@t3tools/client-runtime` (all subpaths, with `export *` and namespace re-exports resolved) and `@t3tools/shared`.
   - How: each symbol is fingerprinted with the TypeScript 5.8 parser (parameters, interface and Schema fields, union members keyed by discriminator, keys of returned atoms), then diffed.
   - What counts as a break: a removed symbol or subpath, a changed parameter or field type, a removed field, union member or returned key, or a field going from optional to required.
   - Union additions are counted separately as "soft" (they break exhaustive switches only).
   - It is an upper bound, because some type refactors still compile. It is applied to four consumer sets:
     - **bot-web actual**: the 53 symbols in 17 subpaths that bot-web and bot-kit import today (Phase 0);
     - **bot-web planned**: about 135 client-runtime symbols for connection, shell, threads, operations, runtime, server, thread requests/inbox/execution, platform and environment, plus the contracts closure of `OrchestrationV2TurnItem`, `RuntimeRequest`, `ThreadShell`, `ConversationMessage` and `ScheduledTask` (`data/botweb-manifest.json`);
     - **mobile**: the 651 (subpath, symbol) pairs `apps/mobile` imports at the pin;
     - **whole packages**.
2. **Differential type-check: the ground truth for "would it compile".**
   - Consumer code from tag X is compiled against the `packages/` of tag Y using T3's own `tsc` 7.0.2 from `vendor/t3code`. The score is new errors relative to X-against-X.
   - Consumers:
     - **mobile**: 120–253 `apps/mobile/src/**/*.ts` files that import `@t3tools/*`;
     - **web**: 199–333 such files in `apps/web/src`.
   - T3 sources were only parsed and type-checked, never executed.
3. **Protocol and RPC set**: `ORCHESTRATION_PROTOCOL_VERSION` plus the values of `WS_METHODS` and the orchestration method constants.

### 3.2 Weekly bumps at the 1-, 2-, 4- and 8-week spans the brief asked for

AST diff, as breaks (distinct symbols). Probe columns are new type errors (files).

| Bump | Bot-web planned | Mobile manifest | Whole packages | **Mobile probe** | **Web probe** | WS methods | Protocol |
|---|---|---|---|---|---|---|---|
| 08-19 → 08-26 | 0 | 0 | 1 (1) | 0 | 0 | 102→105 | – |
| 08-26 → 09-02 | 0 | 2 (2) | 47 (43) | 7 (4) | 7 | 105→107 | – |
| 09-02 → 09-09 | 6 (6) | 27 (20) | 371 (362) | 3 (3) | 13 | 107→124 | – |
| 09-09 → 09-16 | 17 (2) | 21 (5) | 46 (27) | 8 (7) | 10 | 124→143 | –→**1** |
| 09-16 → 09-23 | 0 | 3 (2) | 25 (20) | 1 (1) | 1 | 143→147 | 1 |
| 09-23 → 09-30 | 0 | 3 (2) | 5 (4) | 2 (1) | 1 | 147→152 | 1 |
| **09-30 → 10-07 (V2)** | **80 (61)** | **76 (48)** | **324 (284)** | **147 (29)** | **198 (36)** | 152→185 (−3) | 1→**2** |
| 10-07 → 10-14 | 1 (1) | 17 (9) | 65 (49) | 5 (4) | 57 (28) | 185→196 | 2 |
| **1-week span** (10-07 → 10-14) | 1 (1) | 17 (9) | 65 (49) | 5 (4) | 57 (28) | +11 / −0 | 2 |
| **2-week span** (09-30 → 10-14) | 80 (61) | 86 (53) | 365 (313) | 150 (31) | 244 (57) | +47 / −3 | 1→2 |
| **4-week span** (09-16 → 10-14) | 77 (59) | 86 (54) | 379 (323) | 155 (33) | 230 (53) | +56 / −3 | 1→2 |
| **8-week span** (08-19 → 10-14) | 86 (59) | 111 (62) | 727 (651) | 111 (30) | 189 (45) | +97 / −3 | –→2 |
| post-V2 span (10-03 → 10-14) | 23 (13) | 40 (20) | 129 (93) | 45 (17) | 79 (41) | +23 / −3 | 2 |
| **pin 10-12.3021 → 10-14.3093** | **0** | **0** | 4 (4) | **0** | **0** | 196→196 | 2 |

[C] Every span of 2 weeks or more crosses the V2 rewrite, so it measures "rewrite" rather than "steady state". The rolling windows below separate the two.

### 3.3 Rolling windows: how often a bump of length N breaks us

Mobile and web probe columns show broke / windows, then the median new errors (files) when broken. Bot-web columns show broke / windows and the median broken symbols. [C]

| Bump length | Period | Mobile probe | Web probe | Bot-web planned (AST) | Bot-web actual, 53 syms (AST) |
|---|---|---|---|---|---|
| 1 day | all, excl. V2 day | 23/59 (38%), 2 (1) | 27/59 (45%), 2 (2) | 9/59 (15%), 2 | 4/59 (6%), 4 |
| 1 day | post-V2 | 7/11 (63%), 2 (1) | 8/11 (72%), 13 (6) | 5/11 (45%), 2 | 2/11 (18%), 3 |
| 3 days | post-V2 | 8/9 (88%), 4 (3) | 8/9 (88%), 24 (15) | 7/9 (77%), 2 | 4/9 (44%), 3 |
| 7 days | pre-V2 weekly | 5/6 (83%), 3 (3), max 8 | 5/6 (83%), 7, max 13 | 16/42 (38%), 3 | 13/47 (27%)\*, 10 |
| 7 days | post-V2 rolling | **5/5 (100%), 12 (10), max 44** | 5/5, 71 (35) | 5/5 (100%), 6 | **4/5 (80%), 4** |
| 14 days | excl. V2-spanning | – | – | 23/35 (65%), 6 | 16/35 (45%), 14 |

\* For bot-web actual, the pre-V2 row covers all 7-day windows that don't span V2.

Of the breaking errors, the share in **glue directories** (connection, state, persistence, rpc, runtime) is:

- mobile: 45% of post-V2 daily bumps hit glue, with a median of 1–2 glue errors; 7-day windows have a median of 6 glue errors;
- web: the glue median is 2–13. Most of web's errors sit in `components/` (chat markdown, composer), which **we copy rather than compile against**. [C]

### 3.4 What actually broke (representative, all [C])

- **Wiring and namespaces:**
  - `Connectivity.make`, `CredentialStore.layer`, `ProfileStore.layer` and `Wakeups.make` removed (09-06);
  - `boundedThreadSnapshotLoaderLayer` → `BoundedThreadSnapshotLoader.layer` and `remoteHttpClientLayer` → `layerRemoteHttpClient` (10-06);
  - `createEnvironmentRpcCommand` and `createEnvironmentRpcQueryAtomFamily` generics changed (10-07).
- **Platform interfaces we implement:**
  - connection store interfaces gained `listDisabled` (09-13) and `setRoutes` (10-05);
  - `Persistence.ConnectionPersistenceError.operation` and `removeConnectionFromCatalog` changed (10-05);
  - client metadata dropped `scopes` (10-07);
  - the `StoredOrchestrationThreadSnapshot` cache schema literal moved 3 → 4 (10-10).
- **Atom factories:**
  - `createThreadEnvironmentAtoms` gained a required parameter and lost `create` (09-15);
  - `createProjectEnvironmentAtoms` lost `ensureScratch` (10-04);
  - `createEnvironmentSessionAtoms` changed (10-07).
- **Contracts:**
  - `ForwardCompatibleArray` was introduced, retyping `ThreadProjection.turnItems` and `ScheduledTaskListResult.tasks` (10-05);
  - providers were added to `Record<ProviderKind, …>` maps (`grok` 08-27, `pi` 10-11);
  - subpaths were removed or renamed (`markdown-links`, `codex-artifact-templates`, 10-08).

### 3.5 Protocol version and WS RPC set

- **`ORCHESTRATION_PROTOCOL_VERSION`** has changed twice in its whole life [C]:
  - introduced as `1` on 2026-09-15 ([#11974](https://github.com/pingdotgg/t3code/pull/11974), "block incompatible server connections");
  - bumped to `2` on 2026-10-02 (#2829).
  - So it moves only with rewrites. Cadence ≈ 1 bump in 4 weeks; the sample is too small to extrapolate. [I]
- **WS RPC method set:** 101 methods on 08-15, 196 on 10-14 (+95 in 60 days, ≈1.6 a day). There were **3 removals in 60 days**, `previewAutomation.connect/respond/focusHost` on 10-06. The V2 landing added 23 and removed none. [C]
  - The wire surface is effectively append-only. Breakage comes from the TypeScript client layer, not the wire. [I]

### 3.6 V2 contracts: additive since landing

From 10-03 to 10-14 [C]:

- `OrchestrationV2TurnItem`: 23 → 24 (adds the secret-request item, 10-05).
- `OrchestrationV2Command`: 49 → 51 (`prepared-run.retry` 10-04, `subagent.stop` 10-10).
- `OrchestrationV2ThreadShell`: 52 → 54 fields (`latestUserAuthoredMessageAt` 10-04 and `goal` 10-05, both optional).
- `OrchestrationV2RuntimeRequest`, `ThreadId`, `ProjectId`, `EnvironmentId`, `RunId` and `MessageId`: unchanged.
- T3's decoders are forward-compatible: unknown turn items and events decode to unknown variants.

So bot-kit can safely read contracts types structurally. It should not switch exhaustively over T3's unions. [C/I]

### 3.7 Estimate: weekly bump cost for bot-web

- **Today's bot-web** (Phase 0, 53 symbols): a weekly bump breaks about **80%** of the time post-V2 (27% in calmer periods). The median is about 4 symbols, all in `connection/`, `platform`, `relay`, `state/session` and `state/shell` wiring. [C]
- **Planned bot-web v1** (about 150 symbols plus chat feed and routines): expect a break **almost every week** [I]. The mobile probe says a post-V2 week costs a median of **12 errors in 10 files** for a consumer of mobile's size (max 44, outside the V2 week). Bot-web's planned surface is about a quarter of mobile's (about 150 of 651 symbols) [I], so roughly **3–6 errors a week**. Each is typically a one-line import rename, an added store method or a literal bump: about **0.5–2 engineer-hours a week** [I].
- **Rewrite weeks** (V2-scale; one in the last 8 weeks): mobile needed 147 errors and 29 files of change. Budget **2–5 days** for one [I].
- **Without an adapter**, those errors land in whichever feature files touched the symbol: in mobile, 10 files for 12 errors. **With an adapter**, they collapse into 1–3 adapter files [I] (§6.2).

---

## 4. T3's direction: what is shipping or about to ship

Status as of 2026-10-14. "Nightly" means merged to `main` after v0.0.45 (V2), so not in stable.

| Area | State in T3 | Key PRs / issues (date) | Tag |
|---|---|---|---|
| **Inbox / attention** | Stable: settle, snooze, pin, server-side auto-settle, beta "Working" section ("hides busy threads until they need you"). Nightly: `thread.visit`, `thread.mark-unread`, agent tool `t3_thread_organize`. Status (`approval/input/working/waiting/failed/ready`) is **derived in the client**; the server stores `settledOverride`, `snoozedUntil`, `lastVisitedAt`. Bug: a failed dispatch is typed `never` and crashes RPC clients | [#4026](https://github.com/pingdotgg/t3code/pull/4026) (07-22), [#8600](https://github.com/pingdotgg/t3code/pull/8600), [#11800](https://github.com/pingdotgg/t3code/pull/11800), [#13926](https://github.com/pingdotgg/t3code/pull/13926) (10-01); open [#15464](https://github.com/pingdotgg/t3code/pull/15464) (maria-rcks, 10-04: MCP inbox, approvals and diff tools); bug [#18477](https://github.com/pingdotgg/t3code/issues/18477); Idea [#6899](https://github.com/pingdotgg/t3code/discussions/6899) "standing threads" (no reply) | [C] |
| **Scheduled tasks and webhooks** | **Nightly, shipped.** Triggers: `interval` (≥60 s), `fixed_time` (HH:MM plus weekdays, **server time zone**), `webhook` (HMAC; can be held by the relay while the host is offline). No cron, no one-shot; missed runs are skipped. A task starts a new thread or **queues into a bound thread**, tagging the message with `scheduledTaskId`. Interfaces: WS `scheduledTasks.*` and MCP `schedule_task` and related tools | #2829 (10-02), webhooks [#15085](https://github.com/pingdotgg/t3code/pull/15085)–[#15088](https://github.com/pingdotgg/t3code/pull/15088), [#15487](https://github.com/pingdotgg/t3code/pull/15487) (10-05); open model binding [#18467](https://github.com/pingdotgg/t3code/pull/18467), [#19143](https://github.com/pingdotgg/t3code/pull/19143), background tasks [#17893](https://github.com/pingdotgg/t3code/pull/17893); Idea [#6748](https://github.com/pingdotgg/t3code/discussions/6748) (top Idea, 56 upvotes; Theo: "The schedule belongs to the environment server") | [C] |
| **Notifications / Web Push** | Web and desktop notifications are client-side only, opt-in, `notificationMode` defaults to `off`. **No Web Push** (no VAPID or PushManager in the repo). Mobile push goes server → hosted relay → APNs/FCM, and only reaches T3's own app bundles | [#11481](https://github.com/pingdotgg/t3code/pull/11481) (09-12), [#10416](https://github.com/pingdotgg/t3code/pull/10416) (09-09, outside contributor); open [#16618](https://github.com/pingdotgg/t3code/pull/16618) (separate push relay) | [C] |
| **T3 Connect relay** | Hosted `relay.t3.codes` (Cloudflare Tunnels and Durable Objects, Clerk identity). The relay URL is baked into client builds; default limit 3 tunnels per user. Webhooks are forwarded through it | maintainer PRs [#10716](https://github.com/pingdotgg/t3code/pull/10716), [#11674](https://github.com/pingdotgg/t3code/pull/11674) open and stale | [C/I] |
| **T3 MCP server and MCP Apps** | `/mcp` (`t3-code`): orchestrator, thread, queue, pending-request, preview, device, html and `request_secret` tools. **Hosted agents (ChatGPT etc.) can sign in with OAuth** under a mode ceiling. MCP Apps render inline but only work with Codex | [#16718](https://github.com/pingdotgg/t3code/pull/16718) (10-07, nightly), [#16236](https://github.com/pingdotgg/t3code/pull/16236) (10-07); outside draft [#19133](https://github.com/pingdotgg/t3code/pull/19133) "Connect Grok Bot" | [C] |
| **MCP servers and skills config** | **Not in T3 yet.** Open maintainer PR adds Settings → Tools: MCP servers and skills per environment or project, injected into every provider | [#17101](https://github.com/pingdotgg/t3code/pull/17101) (juliusmarminge, open since 10-08) | [C] |
| **Preview browser / devices** | `preview_*` stable since v0.0.28. Server-side headless browser, shared across devices: nightly. iOS and Android simulators (`device_*`) since v0.0.42. Computer-use drafts open | [#15328](https://github.com/pingdotgg/t3code/pull/15328) (10-06), [#10677](https://github.com/pingdotgg/t3code/pull/10677); drafts [#16531](https://github.com/pingdotgg/t3code/pull/16531), [#16532](https://github.com/pingdotgg/t3code/pull/16532), [#18584](https://github.com/pingdotgg/t3code/pull/18584) | [C] |
| **Mobile app** | Expo/RN. **Store builds are V1 and cannot connect to V2 servers.** V2 "2.0" is on TestFlight, a Play closed track and the `android-nightly` APK (since 10-12). The stores move to V2 when V2 goes stable | [#14871](https://github.com/pingdotgg/t3code/issues/14871) (10-02, open, 49 comments); SwiftUI experiment [#5178](https://github.com/pingdotgg/t3code/pull/5178) | [C] |
| **"Home" agent (biggest overlap)** | **Open, by t3dotgg**, +5,318 / −295, 91 files. An opt-in persistent agent thread "like the Codex dots agent". Its persona lives in a section of `<baseDir>/home/AGENTS.md`; notes and instructions survive "Start fresh". It is woken by **watch reports** when the threads it started finish or need you. It acts across machines (`environmentId`, `FleetService`) and can answer approvals, settle and snooze. Its messages are marked "Sent by Home". Hotkey ⌘⇧0 | [#15975](https://github.com/pingdotgg/t3code/pull/15975) (opened 10-05, updated 10-13) | [C]; likely to merge given the author [I] |
| **Personas / custom instructions** | **None user-settable.** T3 appends its own instructions. The only instruction settings are for side features (branch names, writing style, review guide). AGENTS.md / CLAUDE.md is the de facto mechanism | outside PR [#18225](https://github.com/pingdotgg/t3code/pull/18225) (project custom agents from `.agents/*.md`, open) | [C] |
| **Memory** | Nothing shipped, no open PR. Home's notes folder is the only precedent | Idea [#15858](https://github.com/pingdotgg/t3code/discussions/15858) (no maintainer reply) | [C] |
| **Multi-environment** | Shipped: one client, many servers, several routes each (LAN, Tailscale, relay, SSH). Pairing token → `/oauth/token` bearer → WS ticket. Fine-grained scopes. Open: server-to-server "linked environments" | [#16655](https://github.com/pingdotgg/t3code/pull/16655), [#16719](https://github.com/pingdotgg/t3code/pull/16719), [#16751](https://github.com/pingdotgg/t3code/pull/16751), [#17129](https://github.com/pingdotgg/t3code/pull/17129) (open) | [C] |
| **Agents / subagents / workflows** | V2 `delegate_task` creates child threads with a Lineage view; worktree isolation landed 10-14. `t3_workflow_stop` covers Claude workflows only. No merged feature is called "bot" | [#19102](https://github.com/pingdotgg/t3code/pull/19102) (10-14); Ideas [#6741](https://github.com/pingdotgg/t3code/discussions/6741) and [#6689](https://github.com/pingdotgg/t3code/discussions/6689) answered "V2 has this" | [C] |
| **Plugins / extension points** | Shipped: ACP Registry plus "Local ACP command", OAuth for outside agents, MCP Apps, environment-published themes. **No plugin runtime**; maintainer spikes dormant since 08-23. An outside 18-PR plugin stack has no approval | [#8569](https://github.com/pingdotgg/t3code/pull/8569) (themes, 08-29); [#16045](https://github.com/pingdotgg/t3code/pull/16045)–[#16065](https://github.com/pingdotgg/t3code/pull/16065); Ideas [#6837](https://github.com/pingdotgg/t3code/discussions/6837) (15 upvotes, no reply) | [C] |
| **Publishing client-runtime / contracts** | **Not planned.** All `packages/*` are `private: true` with raw `.ts` exports; only the `t3` CLI is published. An outside PR adds a private typed `@t3tools/client`; its body says "There is no supported way for a script to talk to a T3 Code environment" and "No maintainer has agreed". The WS RPC is not documented as public; `/mcp` with OAuth is the only documented outside surface | Ideas [#7000](https://github.com/pingdotgg/t3code/discussions/7000) and [#6977](https://github.com/pingdotgg/t3code/discussions/6977) (0 comments); [#15874](https://github.com/pingdotgg/t3code/pull/15874) (saphid, open) | [C] |
| **Roadmap** | None published: Projects disabled, 0 milestones, no wiki or roadmap doc. In practice the roadmap is [#14871](https://github.com/pingdotgg/t3code/issues/14871), `docs/orchestration-v2/*` and the maintainers' open PRs. AGENTS.md says "We share our roadmap" and that "a large number of our users run forks" | – | [C/I] |

### 4.1 T3's stance on outside contributions

**Policy** (`CONTRIBUTING.md`, `.github/pull_request_template.md`) [C]:

- "We are not actively seeking outside contributions and have limited review capacity."
- Features and behaviour changes need **prior explicit maintainer approval in an Ideas discussion**, linked from the PR.
- Allowed without prior approval: "very small, focused fix for an obvious bug" and "focused configuration option for an established capability".
- One problem per PR; evidence required (before/after screenshots for UI).
- Triage is automated; maintainers' AI agents post many of the closing comments.
- Only six logins bypass triage: bmdavis419, juliusmarminge, maria-rcks, markflorkowski, t3dotgg, Yash-Singh1.

**Reality over the last 90 days** [C]:

- Of 3,461 merged PRs: maintainers 2,061 (59.5%: Julius 1,070, Theo 564, Maria 349, Yash 74), 344 other people 1,323 (38.2%), bots 77 (2.2%).
- Outside merges are 76% fixes and only 10% features, and about 15 repeat contributors write most of them.
- Of outside PRs **opened** in the window, 19.5% merged and 61% were closed unmerged; maintainers merge about 80%.

**Accepted outside examples:** [#10416](https://github.com/pingdotgg/t3code/pull/10416) Android FCM notifications, [#8569](https://github.com/pingdotgg/t3code/pull/8569) environment themes, [#19102](https://github.com/pingdotgg/t3code/pull/19102) delegated tasks in worktrees, [#17879](https://github.com/pingdotgg/t3code/pull/17879) per-project provider toggles. [C]

**Refused without approval:**

- These overlap with us: [#16466](https://github.com/pingdotgg/t3code/pull/16466) shared MCP servers, [#11864](https://github.com/pingdotgg/t3code/pull/11864) agents create threads via MCP, [#12250](https://github.com/pingdotgg/t3code/pull/12250) scheduled-task improvements (closed the same day), [#15084](https://github.com/pingdotgg/t3code/pull/15084) agent-to-agent message UI, [#13196](https://github.com/pingdotgg/t3code/pull/13196) snooze until done. [C]

**What is realistic for us upstream** [I]:

- Focused bug fixes we hit in client-runtime or server, such as #18477-style typing bugs and reconnect/cache issues.
- Small configuration options on existing capabilities, for example a scheduled-task time zone.
- Not realistic: personas, memory, Web Push, a plugin API, or publishing the packages. Unless a maintainer approves an Ideas thread first, assume refusal. Even approved work may be reimplemented by maintainers.

---

## 5. Defer, build thin, or build ourselves

| open-bots feature | Decision | Why (data) |
|---|---|---|
| Pairing, multi-server, reconnect, version skew | **Defer to T3** (client-runtime `ConnectionOnboarding`, catalog, supervisor) | Mature and shared by web and mobile. It is also the most churny wiring (§3.4), so it goes **behind the adapter** [C] |
| Thread state, streaming, history paging, optimistic send | **Defer to T3** (`state/shell`, `state/threads`) | Forward-compatible snapshot and stream; V2 contracts additive since 10-03 [C] |
| Steer / queue / stop / approvals / questions / secrets | **Defer to T3** (`startThreadTurn` dispatch modes, `interruptThreadTurn`, `respondToThreadApproval`, `respondToThreadUserInput`, `answerSecretRequest`) | All exist with typed commands [C] |
| Attention states (needs you / working / unread), pin, hide, snooze, mark read | **Build thin**: store in T3 (pin, settle, snooze, visit, mark-unread, archive); derive our attention labels in bot-kit from a narrowed `ThreadShell` | T3 derives status client-side too; server fields are stable and additive [C] |
| Chat feed (step log, chips, cards) | **Build ourselves on T3 data**: our own `FeedItem` derivation in bot-kit, lifted from mobile's `lib/threadActivity.ts` | T3's chat components are 39k lines of IDE-shaped UI churning +13k lines in 11 days; compiling against them is a non-starter [C/I] |
| Routines | **Defer to T3 scheduled tasks** (thin UI; bind to the Bot's home thread with `threadId`; use `scheduledTaskId` to label automation turns) | Shipped in nightly with webhooks. Gaps: no cron or one-shot, server time zone only, missed runs skipped; model binding in flux (#18467, #19143). Don't build a scheduler [C/I] |
| Webhook / trigger routines | **Defer to T3** (`webhook` schedule) | Shipped 10-05 [C] |
| Persona (SOUL / USER / AGENTS.md) | **Build thin**: files in the Bot's project via `projects.writeFile`; providers read `AGENTS.md` / `CLAUDE.md` | T3 has no persona or system-prompt setting; Home (#15975) uses the same AGENTS.md approach, which validates ours [C] |
| Memory | **Build ourselves**, kept file-based (`MEMORY.md`, notes dir) with `projects.readFile/writeFile/searchContents` | Nothing in T3 or in PRs; align the layout with Home's notes folder so we could converge later [C/I] |
| "Chief of Staff" / cross-Bot overseer | **Watch #15975, then defer or reuse.** If Home merges, make Chief of Staff a skin over Home, or drop it, rather than a competitor | Overlaps one-to-one: persistent thread, persona, notes, watch reports, cross-machine [C/I] |
| Connectors (MCP servers per Bot) | **Build thin now, converge on #17101.** Until Settings → Tools lands, write provider-native MCP config into the Bot's project. Shape our connector model like #17101 (per environment or project) | T3 has no MCP config today; #17101 is a maintainer PR [C/I] |
| Notifications | **Build ourselves**: Web Push from the `openbots` supervisor, driven by shell-stream attention transitions. Per-Bot toggles stay local | No Web Push in T3; mobile push only reaches T3's own app bundles [C] |
| Usage meter, provider readiness, model lists | **Defer to T3** (`createServerEnvironmentAtoms`: usage, providers, config) | Exists [C] |
| Computer / preview | **Defer to T3** (preview tools; server-side browser in nightly) | [C] |
| Subagents / delegation | **Defer to T3** (`delegate_task`, lineage) | [C] |
| Rooms / group chats, Bot sharing (export/import) | **Build ourselves** | Nothing in T3; an outside agent-to-agent UI PR was refused (#15084) [C] |
| Remote access | **Use LAN or Tailscale routes; don't depend on T3 Connect** | Hosted relay, URL baked into client builds, 3-tunnel default limit [C/I] |
| Mobile (later) | **Build our RN app on client-runtime plus the same adapter**; don't count on T3's store app | Store app is V1 until V2 stable [C] |

---

## 6. Is "compile against vendored client packages" sustainable?

### 6.1 Verdict

**Yes, with a boundary.** Keep compiling against `client-runtime`, `contracts` and `shared` from the pinned submodule. The alternatives are worse:

- Re-implementing the client would mean about 40k lines of supervision, auth and sync logic. [C]
- Talking raw WS RPC would mean an undocumented wire that T3 treats as internal. [C]
- Waiting for npm packages: they aren't coming (#7000, #6977, #15874). [C]

But at the measured rates, letting every feature file import `@t3tools/client-runtime/*` would spread each week's 3–12 errors across many files. Mobile's errors land in about 10 files per weekly bump [C], and the V2 rewrite touched 29.

The breaks concentrate in wiring and platform, and the contracts we read are additive. So a **thin adapter that owns all wiring and maps T3 types into small view types** localizes nearly all of the breakage. [I]

### 6.2 The adapter boundary (`packages/t3-adapter`, framework-agnostic, Effect atoms)

Rules:

- It is the **only** package that imports `@t3tools/client-runtime/*` or `@t3tools/shared/*`.
- `@t3tools/contracts` may be imported only by the adapter (bot-kit gets ID brands re-exported from it).
- Enforce this with `no-restricted-imports` in bot-web, bot-kit and bot-ui.
- bot-ui's copied primitives stay source copies (no compile coupling); re-sync them monthly through `SYNC.md`.

**A. Runtime and platform.** This absorbs the churn in `connection`, `platform`, `relay`, `rpc` and `state/session` (§3.4).

```ts
// ours: tiny and stable. bot-web uses localStorage/IndexedDB; RN later uses SecureStore/SQLite
interface BotPlatformHost {
  kv: { get(k: string): Promise<string | null>; set(k: string, v: string): Promise<void>; remove(k: string): Promise<void> };
  secrets: BotPlatformHost["kv"];               // bearer tokens
  visibility: { isActive(): boolean; onChange(cb: (active: boolean) => void): () => void };
  fetch: typeof globalThis.fetch;
}
makeT3Runtime(host: BotPlatformHost): T3Runtime   // builds Connection.layerWithOptions(...),
  // ShellSnapshotLoader / BoundedThreadSnapshotLoader / ThreadHistoryController layers, layerRemoteHttpClient,
  // Socket, the ManagedRelay stub, and implements Persistence.{ConnectionTargetStore, ConnectionRegistrationStore,
  // EnvironmentCacheStore, EnvironmentOwnedDataCleanup}, ClientCapabilities.*, PlatformConnectionSource,
  // CredentialStore, ProfileStore, Wakeups, Connectivity on top of `host`
```

**B. Servers (connections).**

```ts
type ServerView = { id: EnvironmentId; label: string; url: string;
  phase: "connecting" | "online" | "offline" | "blocked" | "needs-update"; error: string | null;
  serverVersion: string | null; protocolOk: boolean };
servers.listAtom: Atom<ReadonlyArray<ServerView>>                    // createEnvironmentCatalogAtoms
servers.pair(input: { pairingUrl: string } | { host: string; code: string }): Command<EnvironmentId>
servers.remove(id) / servers.retry(id) / servers.setEnabled(id, on)
versionSkew(view: ServerView): { ok: boolean; pinned: string; actual: string | null }
```

**C. Read models.** These are our own plain types: copies, never T3 objects, with an `unknown` fallback.

```ts
type ThreadSummary = { id: ThreadId; projectId: ProjectId; title: string; status: string; activeRunId: string | null;
  pending: { id: string; kind: string } | null; lastMessage: { role: string; text: string } | null;
  settledAt: string | null; snoozedUntil: string | null; pinnedAt: string | null; archivedAt: string | null;
  lastVisitedAt: string | null; updatedAt: string; model: { instanceId: string; model: string };
  runtimeMode: string; lastError: string | null };                     // from OrchestrationV2ThreadShell
shell.atom(env): Atom<AsyncResult<{ projects: ProjectView[]; threads: ThreadSummary[] }>>   // createEnvironmentShellAtoms
type FeedItem =
  | { kind: "user" | "assistant"; id: string; text: string; streaming: boolean; attachments: AttachmentView[]; automation?: { routineId: string } }
  | { kind: "reasoning" | "notice" | "error"; id: string; text: string }
  | { kind: "tool"; id: string; label: string; status: string; detail?: string }      // via work-log/presentation
  | { kind: "approval" | "question" | "secret"; id: string; requestId: string; view: RequestView }
  | { kind: "plan"; id: string; steps: string[] }
  | { kind: "unknown"; id: string; type: string };                     // never switch exhaustively on T3 unions
thread.atom(env, threadId): Atom<AsyncResult<{ summary: ThreadSummary; items: FeedItem[];
  pending: PendingView; running: boolean; hasMoreHistory: boolean }>>   // createEnvironmentThreadStateAtoms +
                                                                        // createEnvironmentThreadDetailAtoms + derivePendingThreadRequests
thread.loadEarlier(env, threadId)
server.statusAtom(env): Atom<{ providers: ProviderReadiness[]; usage: UsageWindow[]; version: string }>  // createServerEnvironmentAtoms
routines.atom(env, { threadId? }): Atom<RoutineView[]>                 // scheduledTasksLive
```

**D. Commands.** Our input types; the adapter maps them to `operations/*` and command atoms.

```ts
send({ env, threadId, text, attachments?, mode: "now" | "queue" | "steer" })   // startThreadTurn(dispatchMode)
stop({ env, threadId })                                                  // interruptThreadTurn
answerApproval({ env, threadId, requestId, decision: "once" | "session" | "always" | "deny" })
answerQuestion({ env, threadId, requestId, answers }) / dismissQuestion(...)
answerSecret({ env, requestId, value })                                  // answerSecretRequest
createBotWorkspace({ env, folder, title, files: Record<string, string>, model, runtimeMode, firstMessage? })
                                                                        // createProject + projects.writeFile + launchThread (auto-settle off)
organize({ env, threadId, action: "pin" | "unpin" | "settle" | "unsettle" | { snoozeUntil: string } | "unsnooze" | "visit" | "markUnread" | "archive" | "delete" })
configure({ env, threadId, model?, runtimeMode? })
files.read / files.write / files.search({ env, projectId, path | query })   // projects.readFile/writeFile/searchContents
routines.upsert(RoutineInput) / setEnabled / remove / runNow             // scheduledTasks.* via createServerEnvironmentAtoms
```

**Budget and guardrails** [I]:

- Size: about 1–1.5k lines of adapter code, with most wiring ported from bot-web's existing `connection/*` (678 lines today). bot-kit consumes only adapter types, and the narrowed `ThreadSummary` replaces its direct `OrchestrationV2ThreadShell` import (`packages/bot-kit/src/roster/attention.ts`).
- Testing: give the adapter its own contract tests against the pinned `t3` with the fake provider. Each weekly bump becomes "fix the adapter until its tests pass". Feature code changes only when we choose to adopt something new.

### 6.3 Bump cadence

**Weekly, lockstep, gated** [I, from §3.3]:

- 1-day bumps break less often per bump but not less overall.
- 14-day bumps double the broken symbols per bump (median 14 for current imports).
- Spans that cross a rewrite explode: 150 errors in mobile for 2 weeks across V2.

The process:

1. **Nightly canary in CI** against T3 `main`'s latest nightly:
   - Type-check the adapter and run the AST-diff tool (`scripts/apisurface.cjs` and `diffsurface.cjs`, §7).
   - File an issue listing the broken symbols.
   - This gives about a week of warning before each bump.
2. **Weekly bump** (fixed day) of the submodule tag and the exact npm `t3@<nightly>` together, as `t3:bump` already does.
   - Pick the newest nightly whose canary is green, or nearly green, and has no protocol change.
   - When T3 cuts a **stable**, prefer that exact commit: a stable is a promoted nightly that has had maintainer verification.
3. **Gates that turn a bump into a planned migration:**
   - `ORCHESTRATION_PROTOCOL_VERSION` changed;
   - any WS method removed;
   - more than about 20 adapter type errors;
   - more than 5 new client-runtime subpaths in our imports renamed or removed.
   - Each of these gets a migration branch and up to a week of overlap; rewrite weeks are rare (one in 8 weeks).
4. **Never pin `preview` tags.** They are maintainer test builds that can come from unmerged branches. [C]
5. **Watch list for the next bumps** [C/I]:
   - V2 stable (it will move npm `latest` to V2; keep using exact pins);
   - #15975 Home;
   - #17101 Tools/MCP;
   - #18467 and #19143 (scheduled-task model binding);
   - #15464 (MCP inbox and approvals);
   - the linked-environments series.

---

## 7. Reproduction, sources and caveats

**Data and scripts** (outside the repo, `~/opne-bots-dev/research/`):

- `t3code-full/`: full-history clone (blobs refetched).
- `scripts/churn.sh` → `data/churn.tsv`.
- `scripts/apisurface.cjs` (fingerprint at a ref) and `scripts/diffsurface.cjs` (tiers, WS set, protocol) → `data/surface/*.json`, `data/pairs-{daily,weekly,span}.txt`, `data/rolling*.txt`.
- `data/botweb-manifest.json`, `data/botweb-actual-imports.json` and `data/mobile-manifest.json`: the consumer sets.
- `scripts/compat_probe.py` and `scripts/run_matrix.sh` → `probe/results/{mobile,web}/pairs.jsonl`; `scripts/analyze_probe.py` summarizes them.
- `gh/q2-findings.md`: the full direction research (about 9.4k words) with raw `gh` dumps.

**Primary sources:**

- PR #2829 and issue #14871.
- `CONTRIBUTING.md`, `AGENTS.md`, `.github/TRIAGE_EXEMPTIONS.td`.
- `docs/operations/release.md`.
- `packages/contracts/src/{environment,orchestrationV2,rpc,scheduledTask}.ts`.
- `packages/client-runtime/package.json` and `src/{connection,platform,state,operations}`.
- npm `t3` dist-tags.
- The PRs and discussions linked in §4.

**Caveats:**

- The AST diff is an upper bound: some "breaks" are type refactors that still compile, and type changes that are only inferred are missed. The probe is the ground truth for "does it compile", but:
  - mobile and web consume far more surface than bot-web;
  - unresolved native modules (RN) turn some types into `any`, which can hide breaks;
  - compiles used the pin's `effect` 4.0.2 for every tag (T3 went 4.0.0-beta → 4.0.1 on 10-05 → 4.0.4 on 10-14), which may add or mask a few errors in older tags.
- The bot-web planned manifest is defined at the pin, so pre-V2 windows undercount symbols that didn't exist then.
- Only about 11 days of post-V2 history exist. The post-V2 rates (5 weekly windows) are indicative, not stable statistics. [I]
- Runtime behaviour changes that type-check (event semantics, defaults) are not measured. That is what the adapter's contract tests are for. [I]
