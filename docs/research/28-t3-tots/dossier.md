# T3 Tots (Deepusleepy/t3-tots) — code dossier

Source: read-only clone at `scratch/t3-tots/repo`, HEAD `321440d` = tag `v1.4.29` (2026-10-27). Nothing was executed.
Markers: [C] confirmed from code, [R] from docs/skills only, [I] inferred.

## 1. What it is

[C] A **skill pack + helper-script bundle** that lets a chat agent operate a user's **T3 Code** desktop app. There is no server, web app, daemon-with-UI, or model call of its own. All reasoning is done by the host agent; the repo ships 22 `skills/*/SKILL.md` prose files (~5.3k words of rules) and 9 small scripts (t3ctl 643 LOC, t3listen 561, t3q.py 300, scan.py 164, make_report.py 165, report.py 80, export.js 43, survey.js 29, t3ui 28) plus 5 AppleScripts and 2 `.cmd` wrappers. `manifest.json` lists every file with sha256 and an OS target list.

[C] **Primary host is Grok Bot** (xAI's desktop/cloud agent). The skills are written for Grok Bot's tool vocabulary: `ListMachines` (24 uses), `SendToUser` (20), `CopyToBox` (10), `CopyFromBox` (5), `UpdateSkill` (5), `Shell` (6), `UpdateAvatar` (2), `UpdateRoutine` (1), `CloudAgent` (1). `t3-getting-started/SKILL.md:9`: "If you are not Grok Bot, stop here." Other agents (Claude Code, Codex, Cursor, Hermes) get a degraded single-computer mode via `AGENTS.md` and the `t3-tots-rules` "Grok Bot only" table (`SKILL.md:73-85`): no multi-machine, no box, no routines, no cards, no memory, no phone answers.

[C] **"Grok Bot box" vs "each computer"**: the *box* is Grok Bot's cloud sandbox at `/workspace` (master tool copy `/workspace/t3-tots-tools/`, fetcher `/workspace/t3tots_fetch.py`, reports `/workspace/t3-out/`, skill sync `/workspace/t3-tots-skill-sync/`, live skills `/home/box/agent-data/workflows`, headless `google-chrome` for screenshots) — `t3-install-tools/SKILL.md:53-55,262`, `t3-tots-rules/SKILL.md:79,158`. *Each computer* is a user desktop registered through the Grok Bot desktop app (`t3-getting-started:17`), where tools land flat in `~/t3-tots` (Windows `%USERPROFILE%\t3-tots`) next to a `token` file. `make_report.py` and `report.py` are box-only (`manifest.json` targets `["box"]`).

[R] **End-to-end flow** (`t3-getting-started`):
1. User says "set up T3 Tots". Agent fetches pinned release to the box, runs a read-only probe on every connected desktop (OS, `~/.t3/userdata/statev2.sqlite`, Python/Node versions), reports in ≤8 lines, asks one batched yes (install tools + issue token; "yes, read-only" skips token).
2. On yes: install tools per OS (sha256-verified), issue a T3 session token via `~/.t3/bin/t3 auth session issue --scope orchestration:read --scope orchestration:operate --ttl 90d` (`t3-tots-rules:202`), verify with `t3q.py health` / `t3ctl projects`, set the bot avatar from the pinned PNG via `UpdateAvatar`.
3. Ask oversight mode (Monitor / Orchestrate / PM coworker), push install of "pstack (Lauren Tan's poteto principles)" as "required" (`:69`), offer phone answers, show six paused routines (daily digest, weekly wrap-up, waiting check 2x/day, weekly health, out-of-date check, weekly usage).
4. Daily use: "what's waiting on me", "status", "new thread in X: …", "watch <thread>", "catch me up on <project>", "make a PM thread", "clean up my mac", "update T3 Tots".

## 2. Architecture

All T3 access is to the local T3 Code server. Discovery: read `host`, `port`, `pid` from `<T3CODE_HOME|~/.t3>/userdata/server-runtime.json` (`t3ctl:19-21`, `t3q.py:196-198`, `t3listen:65-66`). `0.0.0.0`/`::` is rewritten to `127.0.0.1`. **No fixed port** (no `3773` anywhere). Auth: `Authorization: Bearer <token>` + `x-t3-orchestration-protocol: 2` (`t3ctl:24`). Token file is `token` beside the script, read by t3ctl, t3listen, export.js, survey.js only; never printed [C].

### Transport (confirmed method names)
- HTTP GET `/api/orchestration/shell` (projects, threads, archivedThreads) and `/api/orchestration/threads/<id>` (projection: runs, turnItems, runtimeRequests, checkpoints, subagents) — `t3ctl:44,162`.
- WebSocket `ws://host:port/ws?orchestrationProtocol=2`, one request per socket: `{_tag:"Request", id:"1", tag, payload, headers:[]}` → `Exit{Success|Failure}`, with `Ping/Pong` — `t3ctl:46-61`.
- RPC tags used: `orchestration.dispatchCommand`, `orchestration.launchThread`, `orchestration.getFullThreadDiff`, `orchestration.searchThreads`, `orchestration.subscribeShell` (t3listen only), `attachments.createUploadUrl` (+ POST to `relativeUrl`), `pullRequests.list|summary|checks`, `scheduledTasks.list|upsert|setEnabled|runNow|delete`.
- `dispatchCommand` types: `message.dispatch` (dispatchMode `start_immediately` | `steer_active` | `queue_after_active`), `runtime-request.respond`, `run.interrupt` (with `holdQueue`), `queue.resume`, `queued-run.cancel|edit|reorder`, `queued-message.promote-to-steer`, `thread.settle|unsettle|snooze|unsnooze|fork`, `thread.metadata.update` (title; `limitRecovery{runId,resetAt,autoResume|snooze}`), `thread.model-selection.set`, `provider.switch`, `subagent.stop`.
- SQLite (t3q.py only, `?mode=ro`, `t3q.py:61`): tables `orchestration_v2_projection_threads|runs|runtime_requests|messages`, `projection_projects`, legacy `projection_pending_approvals` (`:40-41,65-68`). Usage reads `usage-scan-cache*.json` + `usage-model-rates.json` (`:259-262`).

### Per tool
| Tool | Talks to | Auth | Writes | Outbound | Lifetime |
|---|---|---|---|---|---|
| `t3q.py` | SQLite ro; `server-runtime.json` (host/port/pid only); `ps`/`lsof`/`netstat` for health; `git` for `thread` | none | nothing | none | on demand |
| `t3ctl` | HTTP + WS above | token | `answered-here.json`, `started-here.json`, `watch-state.json`, `out/prompts/*.md`, `out/<files>`, `out/skills-backup/`, `<to>/.t3-tots-skills.json` | none (uploads images to T3 only) | on demand |
| `t3listen` | WS `orchestration.subscribeShell` stream + HTTP thread fetch; WS `thread.metadata.update` to arm resume | token + `listen.json` | `listen.json` (0600/icacls), `listen-state.json`, `listen.log`, `listen.pid`, LaunchAgent plist / Task Scheduler task or Startup `.lnk` / systemd user unit | **POST JSON to one https webhook** | long-lived at login |
| `export.js` | HTTP shell + threads | token | `--out` JSON | none | on demand |
| `survey.js` | HTTP shell | token | stdout | none | on demand |
| `t3ui` + `ui-*.applescript` | macOS System Events on the running "T3 Code*" process (AXPress, keystroke) | Accessibility permission | nothing | none | on demand |
| `cleanup/scan.py` | filesystem walk; hashes big files for dupes (skips sensitive names) | none | `--out` JSON | none | on demand |
| `cleanup/make_report.py` | plan JSON → self-contained interactive HTML (checkbox picks → "Copy my picks" text) | none | HTML | none | box, on demand |
| `report/report.py` | export JSON → static HTML briefing | none | HTML | none | box, on demand |
| `t3ctl.cmd`/`t3listen.cmd` | `@node "%~dp0t3ctl" %*` (CRLF) | — | — | — | — |

[C] **No model calls**: grep for openai/anthropic/x.ai/completions finds only model-name alias mapping (`t3ctl:102-104`: `claude-haiku-5-5`, `codex`, `cursor`/grok provider guess). [C] **No server/UI of its own**; the only UIs are generated static HTML files sent via `SendToUser`. [C] `t3ctl watch` is not a daemon: it diffs a snapshot against `--state` and prints only changes; the skill has Grok Bot run it from a 5–10 min routine (`t3-watch:21`).

[C] `t3ctl new` and `tasks --upsert` send `runtimeMode: o.runtime || "full-access"` (`t3ctl:496,602`) — new threads bypass T3's per-command approval unless `--runtime` is passed. An attempt in #36 to default to `approval-required` was reverted inside the same PR ("Thread permission mode is a user preference").

## 3. Approvals and safety

**Two request kinds** (`t3ctl:191-203`): `user_input` (questions with options / free text) and everything else = approval (`approval.requestKind`, `prompt`, `reason`, `options[{decision,label,warning}]`). `pending`, `pending --json`, `watch`, and t3listen payloads all expose `reason` ("why it asks") since #36.

**Before #36 (v1.3.0–v1.4.28)** [C, git]: `t3ctl` shipped a ~330-line regex classifier `riskOf()` returning `high|normal|low` for approval prompts (deletes, force push, main push, secrets, deploy, sudo…). `t3ctl answer --decision <any>` sent whatever it was given with no gate. Skills: `t3-tots-rules@v1.4.28` "Decisions" §2: "Accept approvals whose risk hint is `low` or `normal`. Never accept a `high` approval without the user's yes"; §3 "Standing approvals: the user may list kinds of approvals to accept". `t3-watch@v1.4.28`: `approval-low`, `approval-normal` → "Accept it with `t3ctl answer … --decision <d>`". 23 of the 37 tags (v1.4.3–v1.4.25, all 2026-10-25) were hardening that regex against quoting/ANSI-C/brace-expansion evasions.

**#36 (v1.4.29) change** [C]: commit body: "Normal was the fallback for any command the regex did not recognize, so unknown commands were accepted with no human involved … T3 shows a model-written description as the prompt, not the command, so no text check can tell whether it is safe. On real prompts the old regex rated 6 of 7 as normal." Result:
- Classifier deleted (−1816 lines incl. tests). Intermediate "standing approvals" (exact-command allowlist) added then removed in the same PR because it "matched on the prompt text, which the model writes".
- `approvalAllowed = (d, userApproved) => REFUSALS.has(d) || userApproved === true` (`t3ctl:214-215`). Any non-`decline`/`cancel` decision without `--user-approved` exits `NEEDS_USER_APPROVAL` and sends nothing (`:306`).
- New `--decision decline --redirect`: declines, then `message.dispatch`es a fixed text into the thread (`redirectText`, `:392-400`: "T3 Tots declined this permission request because the user is away … Don't run it again, and don't get around the check … skip that step and carry on … list what still needs the user's OK"). If delivery fails it writes the text to `out/prompts/` and exits `REDIRECT_NOT_DELIVERED` (`:384-391`).
- `pickRequest`: several open approvals or a suffix `--request` hitting >1 → `AMBIGUOUS` instead of picking one (`:277-286`).
- Skills now: "Never accept an approval yourself … Decline it with … `--decision decline --redirect`" (`t3-tots-rules:49`); approvals only reach chat as cards with the reason, accepted "only after your yes for that request" (`README:74`).

**What a remote Grok Bot can make a T3 session do** (with token) [C]: create threads in any project in full-access mode; send/steer messages into running runs (`sendText`, `:377-383`); answer `user_input` questions (in delegated mode, *on its own*, `t3-tots-rules:48`); decline/cancel approvals freely; accept approvals by passing `--user-approved`; interrupt/stop runs and subagents; fork, rename, settle, snooze, switch model/provider; create/enable/run/delete T3 scheduled tasks (full-access prompts on a timer); edit/reorder/cancel queued messages; arm resume-at-reset; read full thread diffs; copy changed project files into `out/` (filtered by `sensitivePath`, `:133-135`). [R] Token scopes "don't cover usage or cost totals, T3 settings …, worktrees, file writes or terminals" (`t3-tots-rules:130`).

**Trust boundaries** [I]:
1. Grok Bot cloud → user desktop: Grok Bot's own `Shell` tool runs arbitrary commands on the user's machines; T3 Tots sits on top of that and does not constrain it.
2. Scripts → T3 server: bearer session token (90 d, revocable via `t3 auth session revoke`), `127.0.0.1` only.
3. t3listen → webhook: https-only (`t3listen:31`), header from Grok Bot's routine panel; URL/key never logged (`redact`, `:124-128`).
4. **`--user-approved` is a CLI flag the agent itself passes.** Nothing verifies a human clicked anything; the gate is a policy speed bump enforced by skill prose, not by T3. Same for delegated-mode question answering and the "user's yes" before every write.
5. Threads' own text (titles, replies, approval prompts) flows into the host agent's context via `t3ctl read`, `t3listen` payloads and `t3q.py` — a prompt-injection surface the docs do not mention; the only mitigation is `README:98` "Never decide an approval by reading its text".

**SECURITY.md threat model vs code** [C]: SECURITY.md:7 lists four issue classes: reading anything beyond its own `token`; installer fetching non-published files; `t3ctl skills` writing outside `--to`/`out/`; `answer` accepting without `--user-approved`. Code matches these (ro SQLite, `host/port/pid` only, `SENSITIVE_NAME` regex shared across t3ctl/t3q/scan and test-enforced, `approvalAllowed`). Not in the model: full-access default for new threads, agent-answered questions, token-file theft, webhook endpoint auth, prompt injection, Grok Bot shell access.

**Hash-checked manifest** [C]: `t3-install-tools` embeds `PIN = "v1.4.29"` and a `PINNED` dict of 16 tool sha256s (`SKILL.md:35-52`); the fetcher refuses if the tag's `manifest.json` disagrees with `PINNED` or any downloaded byte hash differs (`HASH_MISMATCH … nothing installed`); `t3ctl skills install` refuses without a `manifest.json` (`BAD_MANIFEST`). Protects against: installing from a moved `main`, a tampered raw.githubusercontent response, or a partially-downloaded file; keeps all machines on one tag. Does not protect against: a malicious tag author (the pins live in a skill fetched from the same repo — trust root is whatever skill text Grok Bot already holds), or post-install local edits (only rehashed when the agent runs "Checking a computer").

## 4. Memory, multi-bot, scheduling, channels

- [C] **No personas / multiple bots / rooms / connectors.** Grep for persona, room, connector, Gmail, Telegram: nothing. Slack/Discord appear only in the redaction regex and the cleanup location table. One bot, one user.
- [C] **Memory is the host's.** `t3-tots-rules:210-215`: "Save decisions, modes and preferences, not activity … Keep personal facts … in the user's memory, never in a skill." Non-Grok agents: "Ask, or use the notes file the user names" (`:83`). Local state files are operational only (`watch-state.json`, `templates.md`, `trackers/*.md`, `update-prefs.json`, `sync-prefs.json`).
- [R] **Scheduling = Grok Bot routines** (six shipped, paused; watches are routines every 5–10 min) plus **T3's own `scheduledTasks`** via `t3ctl tasks --upsert --every|--at`. Other agents: "Run the check once when asked" (`:81`).
- [C] **Channel = one webhook.** `t3listen` POSTs to a Grok Bot routine's webhook URL (`t3-phone-answers:21`), which re-enters the agent to render tap-to-answer cards; answers go back via `t3ctl answer` on the owning machine. No Slack/Telegram transport of its own.
- [C] **t3listen events/payload** (`t3listen:99-116,176-198,218-245`): `request.opened` {machine, threadId, title, project, requestId, kind, createdAt, answerable, context ≤400 chars, text, questions[] | approval{requestKind,prompt,reason,appName,options}}; `request.resolved` {+status resolved|cancelled|expired|archived|deleted|gone, answeredHere, answers|decision, resolvedAt}; `thread.finished|failed|cancelled` {kind, delegated, runId, status, threadStatus, startedAt, completedAt(+Local), durationSec, lastReply ≤600, error ≤300, usageLimit, autoResumeSet, resumeAt(+Local), autoResumeNote, eventId}; `test`. Approvals only when `listen.json` `"approvals":true` or `install --approvals` (`:174`). Sub-task threads only on failure. Retries: 3 immediate, then every 60 s (24 h for 5xx/network, 10 rounds for 4xx), queue ≤100.
- [C] **Redaction** (`:79-88`): `SECRET_KEYS` (sk-/sk_live/whsec_/ghp_/github_pat_/xox*/xapp-/npm_/glpat-/AKIA/AIza/PEM/Slack+Discord webhook URLs) + JWT `eyJ…` + `api_key|token|secret|password = …` → `[redacted]`; `$HOME` → `~`; applied to every string field except `id`/`*Id`; also applied before `listen-state.json` is written. Same regex is byte-identical in export.js/survey.js/scan-private.py (test-enforced).

## 5. Maturity and velocity

- [C] 41 commits, 2026-10-15 → 2026-10-27 (13 days); one person (`Deepu`/`Deepusleepy`, same GitHub id 181001606); `Co-Authored-By: Claude Opus 5.5` on #36. Commits/day: 4,1,1,6,**24**,2,3. PRs #1–#36 (every change since 10-21 is a self-merged PR). 37 lightweight tags v1.0.0…v1.4.29; releases are the tags (`gh release download`). MIT.
- [C] Unmerged branch `origin/fix/tots-bug-fixes` = v1.4.30 (10 commits, 2026-10-28, "review findings from Grok / DeepSeek / Sol and GLM"): extracts `tools/thread-match.js`, adds `--worktree <base>` (workspaceStrategy `worktree`), `orchestration.getArchivedShellSnapshot`, `files --include`, asks before copying files only "seen changing". +691/−129.
- [C] **Tests: 7 files, 116 cases**, run by `scripts/check.sh` (node --check, py compile, `node --test`, python unittest, manifest freshness, CRLF on `.cmd`, private-word scan):
  - `t3ctl.test.js` (32): pure helpers (deliveryOf, stallHint, watchSnap/Diff, parseWhen/Every, decodeText UTF-16, pickThread/Project AMBIGUOUS rules, sensitivePath incl. HTTPAuth/author.md edge cases, outPath), `approvalAllowed`, and an **end-to-end stub T3 server with a hand-rolled WebSocket** proving NEEDS_USER_APPROVAL / decline / --user-approved / --redirect / REDIRECT_NOT_DELIVERED / AMBIGUOUS; manifest never overwrites data files.
  - `t3listen.test.js` (26): pickThread parity with t3ctl, cleanEvent redaction, approvalsLine, staleMinutes, usage-limit arming logic, catch-up watermark races, systemd unit quoting, `preview-finish` against a stub server.
  - `skills.test.js` (12): skills installer (dry-run, update, kept-if-edited, --force backup outside `--to`, HASH_MISMATCH, BAD_MANIFEST, repo verifies against its own manifest).
  - `install_test.py` (27): the fetcher embedded in `t3-install-tools` (pins match VERSION, flat install, bad hash installs nothing, emitted sh/PowerShell installers), `sync-skills` leak blocking, `scan-private` patterns, SENSITIVE_NAME/SECRET_KEYS identical across tools, osascript snippets keep paths in argv, `t3ui` quoting with a stub `osascript`.
  - `t3q_test.py` (17): fake SQLite DB; waiting/overview/health/thread matching; `server-runtime.json` never shell-interpolated; BAD_SETTING; T3_SCHEMA_CHANGED / T3_DB_BUSY.
  - `scan_test.py` (1): dupes never open sensitive paths. `export.test.js` (1): project matching + redaction.
  - Not tested: any real T3 server; skill prose behaviour; t3listen install on real launchd/systemd/Task Scheduler.
- [C] **macOS-only**: `t3ui` + 5 AppleScripts (needs Accessibility; drives composer by AX roles and pixel positions `x 400-440`, `ui-model.applescript:9`), LaunchAgent, `caffeinate`, `tmutil`/`diskutil` in cleanup. **Windows**: `.cmd` wrappers (CRLF, "drop double quotes", `t3-tots-rules:106`), `py -3`, Task Scheduler with Startup-shortcut fallback, `icacls` lockdown, UTF-16 prompt files, `netstat`/`tasklist`, UAC pattern in rules. **Linux**: systemd `--user` unit; otherwise same scripts.
- [C] **Unofficial stance**: `README:5` "T3 Tots is unofficial. `t3ctl` and `t3listen` use T3 Code's internal local websocket API, which isn't public or stable … A T3 Code update can break them. T3 Tots will move to the official API when T3 ships one." No T3 version pin or check; the only compatibility anchors are protocol `2` headers and runtime drift detection: `sqlite3.OperationalError` → `T3_SCHEMA_CHANGED` (`t3q.py:303-306`), legacy approvals table fallback (`:65-68`), tolerant field reads (`it.text ?? it.content ?? it.message.text`). `t3-update` reads `CFBundleShortVersionString` only to report what is installed.

## 6. Verbatim load-bearing quotes

1. `README.md:3` — "Grok Bot / chat companion for T3 Code, with skills and helper tools. Thread status, waiting items, new threads, answers, reports, watches, and updates." [C: matches `t3ctl` CMDS list]
2. `README.md:5` — "`t3ctl` and `t3listen` use T3 Code's internal local websocket API, which isn't public or stable, and `t3q.py` reads its database read-only. A T3 Code update can break them." [C]
3. `README.md:7` — "No accounts or telemetry. The only outbound send is optional `t3listen` to a webhook you set up." [C: outbound URL grep finds only the webhook, nodejs.org in error text, apple.com DTD]
4. `README.md:34` — "Install from a release tag, not from `main`. Every file is checked against that tag's `manifest.json` before it is used." [C]
5. `README.md:72` — "In delegated mode the agent never says yes to these. It declines them with `t3ctl answer --decision decline --redirect`, which tells the thread not to retry or work around it, to use a safer way or skip that step, and to keep going." [C: `redirectText`]
6. `README.md:74` — "An accept without `--user-approved` is refused with `NEEDS_USER_APPROVAL`, and nothing is sent." [C: `t3ctl:306`, test `t3ctl.test.js:302-313`]
7. `README.md:76` — "Threads that `t3ctl new` and `t3ctl tasks --upsert` start run in full access unless you pass `--runtime`." [C: `t3ctl:496,602`]
8. `README.md:86-87` — "`t3q.py` opens `statev2.sqlite` read-only. From `server-runtime.json` it reads only `host`, `port` and `pid`. Scripts never open T3's `secrets/` or other credentials. The only token they read sits next to them, after your yes, with a 90-day TTL, and is never printed." [C: `t3q.py:61,198`; token TTL is in the skill-issued CLI command, not enforced by code]
9. `README.md:98` — "Never decide an approval by reading its text. T3 often shows a description instead of the command. Approval decisions go through `approvalAuthority`." [C for the first two sentences; **`approvalAuthority` does not exist in the code** — the function is `approvalAllowed`]
10. `skills/t3-tots-rules/SKILL.md:48` — "Answer routine questions yourself and tell the user afterwards what you picked and why." (delegated mode) [C: no code gate on `user_input` answers]
11. `skills/t3-tots-rules/SKILL.md:11` — "Change nothing on the user's computers unless the user approved that exact change in chat. Approval for one change is not approval for the next." [R: prose only]
12. `skills/t3-getting-started/SKILL.md:69` — "pstack, the principles pack by Lauren Tan (poteto), sets this bot's quality bar and is a required install." [R: unrelated third-party plugin pushed at setup]
13. `tools/t3listen:5` — "No polling: it follows T3's live event stream." [C: `orchestration.subscribeShell` + `Chunk`/`Ack`]
14. `SECURITY.md:7` — "T3 Tots tools are read-only by default and never read T3's secrets or auth files; the only credential they read is their own `token` file." [C]

## Bottom line for comparison

[I] T3 Tots is a thin, well-tested *remote control* for T3 Code aimed at Grok Bot users: it adds nothing T3 lacks except reachability from a phone chat and a disk-cleanup/report side quest. Its safety story improved sharply on 2026-10-27 (never auto-approve), but enforcement is a CLI flag plus skill prose, and new threads still default to full-access. It has no memory, personas, channels, scheduling or multi-bot model of its own — every one of those is Grok Bot's — and it is explicitly one maintainer, two weeks old, and expecting T3 updates to break it.
