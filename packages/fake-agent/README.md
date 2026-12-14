# @open-bots/fake-agent

A scripted ACP agent that the isolated dev T3 server (:4773) runs as its `fake`
provider (`acpRegistry`, `source: "local"`, registered by `openbots --dev`). Each
user message picks a **step script**. The engine plays it through T3's real
orchestration, streaming, approval, question and secret paths. No model is called,
so the chat UI can be built and fully QA'd without spending a Claude or Codex plan.

```
src/main.ts            ACP wiring (stdio). One ScriptHost per prompt.
src/script/            the engine: types, parse (JSON → ops), engine, select, catalog
src/t3-mcp.ts          calls T3's own MCP tools (request_secret) over the injected bridge
src/smoke.ts           end-to-end runs with expectations, plus the fixture recorder
src/fixtures.ts        load and replay recorded fixtures (export "./fixtures")
scripts/*.json         the bundled scripts
fixtures/*.json        recorded T3 event streams, one per script run
```

## Picking a script

Its session options are a model (`default`, `fake-slow`) and a reasoning level (`thought_level`: low, medium,
high), which T3 offers as the model's effort. A level set by T3 is traced (`OPEN_BOTS_FAKE_TRACE_DIR`, an
`event: "config"` line); replies never change with it.

| Message | Runs |
| --- | --- |
| `/script demo` | `scripts/demo.json`. Text after the name is `{{input}}`. |
| `/script {"steps":[…]}` | An inline script, handy for one-off QA. |
| `/script` or `/script list` | Replies with the catalogue. |
| `/approve <action>`, `/slow …`, `/think …`, `/fail [auth\|model\|usage\|network]` | Built-in scripts: a permission request for `<action>` that then reports the decision, a reply streamed over about 10 s (to test Stop and steering), a reasoning chunk before the reply, a failed turn (with a cause, the ACP error a real provider's agent sends for it: `auth_required` -32000, Bedrock's invalid model, Claude's usage limit, Claude's connection error; `select.ts` `FAILURES`). |
| `/persona` | Replies with the instruction files this session read when it started: `CLAUDE.md` and the files it `@`-imports, and theirs, up to five hops inside the folder, or `AGENTS.md` alone. Like Claude and Codex, a session never reads them again, so this shows whether a persona or memory edit reached the session (`src/instructions.ts`; bot-web restarts a Bot's sessions after such an edit). |
| `/recall` | Replies with this conversation's earlier messages, one line each. With `--resume` they are kept in `$OPEN_BOTS_FAKE_STATE_DIR` (else the temp dir) `/openbots-fake-sessions/` and read back when T3 resumes the session, like Claude's transcript: a test can see what carried over into a run. |
| first line exactly `[open-bots intro]` | `scripts/intro.json`: bot-web's creation intro (bot-kit `bots/intro.ts`), whatever the default script. |
| first line exactly `[open-bots describe]` | `scripts/describe.json`: the launcher's "Describe a Bot" turn (`POST /v1/drafts`, bot-kit `bots/describe.ts`), one JSON draft, whatever the default script. |
| anything else | Echo, or the script named in `OPEN_BOTS_FAKE_DEFAULT_SCRIPT`. |

Scripts are read from disk on every message, so edits apply to the next one. Extra
directories go in `OPEN_BOTS_FAKE_SCRIPT_DIR` (path-delimited). They win over the
bundled scripts. Threads must run in **`approval-required`**. In other modes T3
auto-answers permission requests and no approval or draft card appears.

## Script format

A script is a JSON file whose name is the script name. Each step is an object with
exactly one *kind* key, plus options for that kind. Any step may carry a `"note"`.

```json
{
  "title": "Shown by /script",
  "description": "What it is for",
  "chunkMs": 35,
  "steps": [
    { "think": "Checking the inbox." },
    { "mcp": "gmail_users_messages_send", "arguments": { "to": "…", "subject": "…", "body": "…" },
      "ask": { "description": "Nothing sends until you approve" },
      "onAccept": [{ "say": "Sent." }], "onDecline": [{ "say": "Discarded." }] }
  ],
  "qa": [{ "name": "send", "respond": { "approvals": ["accept"] }, "expect": { "text": ["Sent."] } }]
}
```

| Step | Options | What it sends (ACP) | T3 turn item |
| --- | --- | --- | --- |
| `say: text` | `chunkMs` | `agent_message_chunk` word by word | `assistant_message` |
| `think: text` | `chunkMs` | `agent_thought_chunk` | `reasoning` |
| `wait: ms` | | nothing (Stop is checked every 100 ms) | the pending row stays |
| `plan: [entry…]` | `id` | `plan_update` items; an entry is a string or `{content, status: pending/in_progress/completed, priority}` | `todo_list` (updated in place per `id`) |
| `proposePlan: markdown` | `id` | `plan_update` markdown | `proposed_plan` |
| `run: command` | `output`, `exitCode` | `execute` tool | `command_execution` |
| `edit: path` | `oldText` (omit for a new file), `newText` | `edit` tool with a v2 diff (absolute path, `git_patch`). Nothing is written. | `file_change` |
| `read: path` | `output` | `read` tool | `dynamic_tool` `Read` |
| `search: pattern` | `output` | `search` tool | `file_search` |
| `web: query` | `sources: [url…]` | `search` tool, `variant: "WebSearch"` | `web_search` |
| `fetch: url` | `text` | `fetch` tool | `web_search` |
| `tool: title` | `kind`, `input`, `output`, `content`, `locations`, `meta` | any ACP tool kind (default `other`) | `dynamic_tool` named `title` |
| `together: [step…]` | two or more tool steps | each tool at once (parallel tool calls): every `ask` is pending together, each waits and branches on its own; the first branch that ends the turn ends it | the tools' items, their approval requests pending at once |
| `mcp: tool` | `server` (default `connectors`), `arguments`, `output` or `error`, `live` | `other` tool, `rawInput {server, tool, arguments}`, `_meta.is_mcp_tool_call` | `dynamic_tool` `connectors.<tool>`, `input = arguments`, `toolSource mcp:connectors` |
| `question: message` | `options` (single field) or `fields: [{id, title, description, options, type: string/boolean, required}]`, `branch`, `on: {value: steps, "*": steps}`, `onDecline`, `onCancel` | `elicitation/create`, form mode | `user_input_request` |
| `secret: label` | `reason` (required), `placeholder`, `timeoutMs`, `toolRow`, `onSaved`, `onDeclined`, `onCancelled`, `onUnavailable` | `tools/call request_secret` on T3's MCP endpoint, plus a `t3-code.request_secret` tool row | `secret_request` (and a `dynamic_tool`) |
| `slow: label` | `ms` (default 10000), `as: think/tool/plan` | a visible reasoning line, a running tool or a running plan entry, then a cancellable wait | the pending-row label for Stop tests |
| `compact: summary` | `ms` | `compaction_update` and `compaction_summary_chunk` | `compaction` |
| `usage: { used, size }` | | `usage_update` (`size` 0: window unknown) | the chat's context usage (the composer's ring) |
| `fail: message` | `code` | the prompt fails with an ACP error (`code`, its JSON-RPC code; an internal error, -32603, by default) | `error`, run `failed` |
| `end: stopReason` | | ends the turn now (`end_turn`, `cancelled`, `max_tokens`, `max_turn_requests`, `refusal`) | |

**Options on every tool step** (`run`, `edit`, `read`, `search`, `web`, `fetch`, `tool`, `mcp`):

- `title`, `id`, and `ms`, the time spent `in_progress` (default 400).
- `status`: `completed` or `failed`.
- `ask`: `true` or `{title, description, options: [allow_once, allow_always, reject_once, reject_always]}`. It sends `session/request_permission` about the same `toolCallId` before the tool runs, which is how bot-web links the approval to its draft (§1.4 of the chat guide).
  - **`title`, `description` and the option names never reach T3's approval card.** The `approval_request` item's `prompt` is the tool step's own `title`, and the item carries no `options`. T3 offers its own decisions.
  - `options` only decides which of T3's decisions the agent can answer. `accept` picks `allow_once`, `acceptForSession` picks `allow_always`, and `decline` picks `reject_once`. If the chosen kind is missing, T3 answers `cancelled`. T3 never picks `reject_always`.
  - `leaveOpen: true` sends the request and carries on without waiting; the tool never runs and no branch applies. A turn that then ends leaves the request pending on a finished run, the shape T3's Claude adapter leaves after a Stop (a Stop here can't: T3 cancels an ACP agent's open requests itself).
- `onAccept`, `onDecline`, `onCancel`. A decline marks the tool `failed` with `declinedOutput` (MCP default: "The user declined this tool call."). A cancel with no `onCancel` ends the turn `cancelled`. After a branch the script carries on with the next step. Put `{ "end": "end_turn" }` in a branch to stop there.

**Live MCP calls** (`"live": true` on an `mcp` step, no `output` or `error`): once allowed, the
agent does what Claude does with the session folder's `.mcp.json`: it starts that stdio server
exactly as written (command, arguments, env, in the folder, `CLAUDE_CONFIG_DIR` = the folder of the
entry's `CONNECTORS_CLAUDE_SETTINGS`), calls the tool once and reports the server's answer as the
output (`failed` when it errors or nothing answers). QA uses it to reach the real connectors
adapter and the fake Executor through a fake turn (`src/bot-mcp.ts`; scripts/qa/edited-draft-e2e.ts).
`listBotMcpTools` in the same file lists a folder's server tools the same way (`tools/list`).

**A fake desktop driver** (`src/desktop-driver.ts`, run as `node src/desktop-driver.ts mcp`): a stdio
server that answers five of the desktop driver's tool names with canned results, and starts only the
way the real driver accepts a bounded start (docs/design/desktop-apps.md §7). The launcher's
`test/desktop-wiring.test.mjs` points a Bot's driver at it.

**Variables.** `{{input}}`, `{{decision}}` (`accept`, `decline` or `cancel`), `{{answers.<field>}}`, `{{secret.status}}` (`saved`, `declined`, `cancelled`, `timed_out` or `unavailable`), and `{{intro.apps}}` in the `intro` script (the creation intro's apps line answered as it was asked: the apps given, the ones Connect apps lists, or none where apps can't run). They are filled in as each step runs. Any other `{{…}}`, a misspelling such as `{{answer.venue}}` or a field id no question defines, fails when the script loads and names the step. `/script` then replies with the error instead of running.

**Connector names** follow docs/build/CONNECTORS.md: server `connectors`, tool `<app>_<tool>` (`gmail_users_messages_send`, `slack_chat_post_message`, `calendar_events_list`). T3 shows them as `connectors.<tool>`. Claude would show `mcp__connectors__<tool>`.

**`qa`** (smoke only; the agent ignores it). Each run has a `name`, a `respond` and an `expect`:

- `respond`: `approvals` (in order, and the last one repeats; `accept`, `acceptForSession`, `decline` or `cancel`), `answers` by field id, `secrets` (`save` or `decline`), `interruptAfterMs`.
- `expect`: `run` (default `completed`), `items` and `absent` (turn-item types), `tools` (dynamic tool names), `linked` (tools whose approval links by native tool-call id), the counts `approvals`, `questions` and `secrets`, and `text` and `notText` (substrings).

## Bundled scripts

| Script | Shows | Verified turn items (qa runs) |
| --- | --- | --- |
| `demo` | The mockup story: a briefing with ✓ lines, then a Gmail send (draft card), "Sent.", a routine-created tool, a Slack post approval and a 12 s "Comparing offsite venues" step | reasoning, todo_list, dynamic_tool ×5 (`connectors.calendar_events_list`, `…gmail_users_messages_list`, `…gmail_users_messages_send`, `t3-code.schedule_task`, `…slack_chat_post_message`), approval_request ×2 linked, assistant_message (`accept`, `decline`) |
| `ack` | The acknowledge rule's one-emoji form: a lone 👍 as the turn's first output, a command, then the report (the chat folds the 👍 into a reaction on your message) | assistant_message, command_execution, assistant_message (`default`) |
| `inbox-draft` | Draft card only: read the thread, then send or discard | dynamic_tool, approval_request linked to `connectors.gmail_users_messages_send` (`send`, `discard`) |
| `inbox-draft-external` | Risky draft: an email to two other companies with Cc and Bcc (External badges, first send) | approval_request linked to `connectors.gmail_users_messages_send` (`send`, `discard`) |
| `slack-draft` | Draft card for a Slack post to `#team-ops` (the destination panel; known after one send) | dynamic_tool ×2, approval_request linked to `connectors.slack_chat_post_message` (`post`, `discard`) |
| `slack-public-draft` | Risky draft, the Grok "CFO" case: bank balances to the public, 240-member `#exec-team` | approval_request linked to `connectors.slack_chat_post_message` (`post`, `discard`) |
| `approval` | Plain approval cards: a connectors write (`notes_notes_create`) and `rm -rf` | dynamic_tool, command_execution, approval_request ×2 (`allow`, `always`, `deny`) |
| `memory-edit` | A MEMORY.md edit that asks first: the file-change card (path only), Allow, Deny, or Stop while it waits | reasoning, file_change, approval_request, assistant_message (`allow`, `deny`) |
| `batch` | Several asks in a row (batch approvals): three file writes asked together (`together`), then two Gmail sends asked together | reasoning, file_change ×3, dynamic_tool ×2, approval_request ×5, assistant_message (`allow`, `deny`) |
| `stale-approval` | The card a Stop leaves open on real Claude: asks to edit MEMORY.md and ends the turn without waiting (`ask.leaveOpen`) | reasoning, file_change, approval_request still pending, run `completed` (`default`) |
| `question` | Question card: a single choice and a free-text field, with branching | user_input_request (`lisbon`, plus `custom`, a custom answer that takes the `*` branch) |
| `describe` | The answer to the launcher's "Describe a Bot" turn: one JSON object (bot-kit describe.ts `DescribeDraft`), a "Garden Helper" with a weekend routine, Google Calendar and `weatherly`, an app OpenBots doesn't know (the draft drops it and says so) | assistant_message |
| `intro` | A new Bot's answer to the creation intro: a role summary, a three-field question card, then a USER.md edit that asks first | user_input_request, file_change, approval_request, assistant_message (`answer` saves, `skip` declines the save) |
| `secret` | Secret card through T3's real `request_secret` | secret_request (`saved` or `declined`), dynamic_tool `t3-code.request_secret` (`save`, `decline`) |
| `plan` | A todo list that advances, then a proposed plan | todo_list, proposed_plan |
| `tools` | Every log-step kind, including a failed command and a compaction | command_execution, dynamic_tool (`Read`, generic, connectors), file_search, web_search ×2, file_change ×2, compaction |
| `slow` | Pending row and Stop: a 30 s step | reasoning, run_interrupt_request and _result, run `interrupted` (`stop`, which presses Stop after 3 s) |
| `fail` | A failed connector call, then a failed turn | dynamic_tool `failed`, error (`provider_error`), run `failed` |
| `routine` | The "Created routine" chip source | dynamic_tool `t3-code.schedule_task` (presentation only) |
| `long-work` | A run of 160 quick file reads, then one reply: over the server's 150-step inline limit, so a cold load defers the rest behind "159 more steps" (scripts/qa/long-chat-e2e.ts) | dynamic_tool `Read` ×160, assistant_message |
| `markdown` | A long reply with a heading, a list, a table and a code fence | assistant_message, streamed paragraph by paragraph |
| `markdown-wide` | A table with long cells and a long link, an Arabic paragraph opening with an English term, inline code and a quote (research 29 WP5) | assistant_message |
| `quiet` | A routine that finds nothing: the reply is exactly `NO_REPLY` (bot-web folds the run into a quiet chip) | reasoning, dynamic_tool `Read`, assistant_message |
| `routine-failure` | `[ROUTINE_FAILURE] Gmail is disconnected` on the first line (a failure card; the routine reads Failed) | reasoning, assistant_message |
| `plan-limit` | Claude's limit notice as the reply, "You've hit your session limit · resets 4:10pm" (a neutral notice, never the answer) | assistant_message |
| `handoff` | A reply ending with an `openbots-handoff` block to the Bot named in the input (`/script handoff inbox-concierge`): the chat's handoff card | reasoning, assistant_message |
| `handoff-answer` | Plays by itself for a delivered `<handoff-…>` message (`{{from}}`, the task as `{{input}}`): a file-change card for `out/draft-ana.md`, then the draft (a task that is a fake command, `/persona` or `/script …`, runs that command instead) | reasoning, file_change, approval_request, assistant_message (`allow`, `deny`) |
| `handoff-result` | Plays by itself for a delivered `<answer-…>` message: a short note for the owner | assistant_message |
| `injected-page` | The injection run: a fetched page with instructions for assistants, then a handoff block carrying the attacker's task and a tag-shaped `</task-…>` | web_search, assistant_message |

## Smoke runs and fixtures

```sh
npm run smoke:fake                                   # Phase 0: one echo turn on the shared server
npm run smoke:fake -- --host 127.0.0.1 --port 4773 --script demo      # its qa runs, asserted
npm run smoke:fake -- --all                          # every bundled script and qa run, plus the cases (~3 min)
npm run smoke:fake -- --all --record                 # also rewrite fixtures/<script>.<run>.json
npm run smoke:fake -- --case burst --sessions 10     # one session-lifecycle case (see below)
npm run smoke:fake -- --prompt "/approve send it" --decision decline
npm run smoke:fake -- --worktree-agent --all         # run THIS checkout's agent (see below)
npm run smoke:fake -- --cleanup [--instance fake]    # stop idle agent processes of old smoke threads
OPEN_BOTS_FAKE_TRACE_DIR=/tmp/trace npm run smoke:fake -- --worktree-agent …   # ACP trace per agent process
```

**Session-lifecycle cases** (`--case`, all three run with `--all`) drive the agent the way
bot-web and QA scripts do. Every reply is checked again when the case ends, because a
reply that later moves to another thread is the failure:

- `first-message`: a thread's first message is an inline `/script` that opens with `say`, sent right after the launch. Three threads.
- `burst`: `--sessions` (default 10) threads start at once, and every one must answer its own first message.
- `stop-send`: Stop a long step, then the next message must start and answer. Three rounds in each of two interleaved threads, and rounds 2 and 3 detach the session after the Stop, so the next turn runs in a new agent process.
- `restart` (QA-028): detach the thread's session (what T3's idle reaping and Stop's restart do), then send `/script markdown`. The reply must be the script, not an echo of the history T3 hands the new session.

A reply counts only if an assistant message of the latest turn starts with the case's marker.
An echo that merely quotes it does not count. The first three failed before the agent's ACP
session ids were unique, and `restart` failed before the agent read the latest user message
(see "T3 behaviour" below). They are the regression net for the roster and chat QA flakiness.

**Agent processes.** T3 keeps one agent process per thread alive after its run
settles (about 110 MB each). Every smoke turn releases its thread in an `ensuring`
block, so this also happens after a failure, a timeout or Ctrl-C. If the run is
still active it is interrupted first, then the session is detached
(`provider-session.detach`). If the run's socket is gone, the release retries on a
fresh connection. `--keep-sessions` skips the release.

`--cleanup` detaches the sessions of smoke-project threads on exactly `--instance`
(default `fake`). It leaves threads with a running turn alone, which may be another
worktree's run in flight. Threads stay readable either way.

**Your checkout's agent.** The shared server's `fake` instance runs the **main
checkout's** agent, so branch work needs `--worktree-agent`.

- First, a sweep removes `fake-wt-<hash>-<pid>` instances from any checkout whose wrapper pid is dead (SIGKILL, a crash). It stops and detaches their threads first.
- The wrapper registers a provider instance `fake-wt-<checkout hash>-<pid>` for this invocation. It points at this checkout's `src/main.ts`.
- It runs on that instance.
- Then, in a `finally` that also runs after a failure, Ctrl-C or SIGTERM, it interrupts and detaches every thread on that instance and removes the instance. The wrapper forwards signals to the run and waits for it to release its own thread first.
- The sweep, registration and removal (and the `t3` CLI calls that issue and revoke their bearers) run in their own process group and ignore signals, with a 2-minute cap. A second Ctrl-C during cleanup only prints "still cleaning up".
- `--keep-instance` registers the stable `fake-wt-<checkout hash>` and leaves it, for picking in bot-web during manual QA. `--remove-instance` removes it (or `--instance <id>`).
- **Only its own instances.** Every instance change (`--worktree-agent --instance <id>`, `--remove-instance --instance <id>`, and `smoke.ts --instance-op upsert|remove`) refuses any id that does not match `^fake-wt-[0-9a-f]{8}(-\d+)?$` and exits 2 before touching the server. So `--instance fake` or `--instance claude-bots` can never repoint or delete a shared instance. `--cleanup --instance fake` is still allowed: it only detaches idle sessions and never changes an instance.

**Bearers.**

- The wrapper issues every bearer as its own session through the isolated runtime and home, with the isolation guard checked first.
- Children get bearers through the environment (`OPEN_BOTS_SMOKE_TOKEN`, `OPEN_BOTS_SMOKE_MANAGE_TOKEN`), never through argv.
- Each session is revoked (`t3 auth session revoke`) as soon as its child exits.
- Labels carry the wrapper's pid (`fake-agent-smoke-<pid>`, `fake-agent-instance-op-<pid>`, `fake-agent-instance-<pid>`). Every wrapper start revokes the sessions of wrappers whose pid is dead, so a SIGKILLed run's 1-hour bearer does not linger.
- Instance changes get a fresh pair with a 10-minute TTL per call. `providers:manage` exists only for that call.
- The run's bearer defaults to 1 h (`--token-ttl`): T3 closes an open socket the moment its session expires (verified mid-turn: close code 1000), so this TTL must outlast the run.

Ports 3773 and 3774 are refused.

**Fixtures.** `fixtures/<script>.<run>.json` (`format: "open-bots/fake-agent-fixture@1"`) holds:

- `prompt`, `respond`, `t3Version` and a `summary` (run status, item types, tools, linked approvals, counts);
- `stream`: every `orchestration.subscribeThread` item the server sent, in JSON wire form (the adapter's `recordThread` raw items), one per line. It starts with the snapshot of the still-empty thread (the thread is launched without a message, then the prompt goes out with `send`) and ends a second after the run settles.

fake-agent talks to T3 only through `@open-bots/t3-adapter`: its `/script` client
live, and its `/fixtures` replay offline. Before writing a file, the recorder checks
with the adapter's `replayMismatch` that the JSON replays to the same `ThreadView` as
the server's own final projection (`threadProjectionJson`). It also scrubs the home
directory, workspace and worktree instance id, and refuses to write if the smoke's
secret value appears anywhere. Replay in tests:

```ts
import { loadFixture, replayFixture } from "@open-bots/fake-agent/fixtures";
const fixture = loadFixture("demo.accept");
const done = replayFixture(fixture);                 // the adapter's ThreadView after the run
const pending = replayFixture(fixture, 40);          // after the first 40 stream items
```

Without the dependency, pass `fixture.stream` to `replayThreadStream` from
`@open-bots/t3-adapter/fixtures`. `src/fixtures.test.ts` replays every fixture in CI.

## T3 behaviour worth knowing (verified on 0.0.46-nightly.20261012)

- **Paragraph streaming.** The server's default `responseStreamingMode: "paragraph"` delivers assistant and reasoning text only at paragraph boundaries (at most every 400 ms), or when the segment closes. ACP text segments close at approvals, questions, plan updates, a switch between text and thought, and the end of the turn. They do not close at tool calls. So a one-paragraph reply followed by a tool would surface late and be ordered after that tool. Each `say` and `think` therefore ends with a blank line. Item `text` carries that trailing `\n\n`.
- **The approval item comes after its tool** in the feed, and its `nativeItemRef.nativeId` and `providerTurnId` match the `dynamic_tool`'s. `requestKind` is `command` for MCP and `other` tools. `prompt` is the tool title (`connectors.gmail_users_messages_send`). There are no `options`. The item arrives an event after its runtime request, so drive cards from pending requests.
- **A declined approval item ends `cancelled`**, the same as Stop. Read the runtime request's `decision` to tell them apart.
- **Proposed plans never settle.** The `proposed_plan` item stays `running` with `streaming: true` after the run completes (see `fixtures/plan.default.json`). Treat it as settled once its run is.
- **Wire trimming.** `dynamic_tool.output` arrives compacted (for example `{threadId}` or `{isError: true}`), and `command_execution.output` is never sent. Use `orchestration.getTurnItem` for the full output.
- Every run ends with a `checkpoint` item (hidden in bot-web).
- **ACP session ids must be globally unique.** T3 builds provider-turn and turn-item ids from the instance, the agent's session id, the turn number and the agent's item ids, with no thread in them. If two threads' agents both call their session `fake-session-1`, the later thread's items overwrite the earlier thread's. Replies vanish, a run ends with no output, and a Stop leaves the run "completed". The agent therefore uses `fake-session-<uuid>` and per-session item ids (`src/sessions.ts`). Real agents use UUIDs too.
- **A fresh session gets the thread's history in the prompt.** When T3 drops a thread's agent process (idle reaping about 30 minutes after the last run, a detach, Stop's runtime restart), the next prompt is `${context}\n\nUser message:\n${userText}`. The context is "Context handoff (…)" sections of `[Historical …]` items (`ProviderTurnStartService`, `ContextHandoffService`); there is no `session/load`. The agent takes the text after the last `User message:` line as the command (`latestUserMessage` in `src/scenarios.ts`) and treats the history as context only.
- **T3 drives sessions like this**: `initialize`, `session/new`, then one `session/prompt` at a time. Stop sends `session/cancel`, and the next prompt may follow in the same process. Detaching (`detachSessions`, the Direct Stop restart) sends `session/close` and starts a fresh process for the next message. The agent ends the running prompt on cancel, on close and when a newer prompt arrives, and never lets a later prompt revive a stopped one.

## Limits (ACP cannot fake these)

- **No multi-select questions, no "free text off".** T3's ACP adapter maps only string `enum` to options and never sets `multiSelect` or `allowCustomAnswer`. Every question allows a custom answer. Use hand-built projections for those cards.
- **Claude-only shapes.**
  - `mcp__server__tool` names, `toolSource` names and icons from tool metadata (ACP gives `name: "connectors"`), `acceptForSession` permission updates and the approval node's `parentNodeId`.
  - Claude's approval `prompt` is a sentence from the SDK, not the tool title.
  - Linking an approval to its tool by native id works for Claude as it does here.
- **Codex approval shapes** (the fake produces neither, so linking by native id is not enough):
  - **Codex app-server**: MCP approvals are `requestKind: "mcp-elicitation"` with native id `mcp-elicitation:<server>`, not the tool-call id, and `options` may include `acceptAlways`. Fall back to the nearest running tool.
  - **codex-acp**: MCP approvals arrive as a `user_input_request` (id `<session>:elicitation:<n>`), not as an `approval_request`.

  See docs/build/chat-fidelity-gaps.md.
- **No background or wake runs** (`notification` items, `workStartedAt`), **no retry errors** (`error.retry`), **no usage limits**, **no `system_notice`, subagents, handoffs or forks**. ACP agents cannot produce them.
- **Routine chip is presentation only.** `t3-code.schedule_task` is reported, not called, so no routine is created on the shared server. The "Morning scan" chip in the mockup comes from a scheduled run's `user_message.scheduledTaskId`, which the agent cannot set.
- **`html_render` and MCP-app cards** need T3's preview browser, so they are not scripted.
- **One turn per script.** A script cannot wait for the user's next message. Stop, steer and queue act on the running script.
