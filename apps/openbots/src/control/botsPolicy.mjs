// The fixed lists of the bots settings (botsSettings.mjs): the tools a Bot never gets, T3's tools
// by class, the files and dirs a Bot never writes, the addresses it never reaches, the MCP server
// names only the launcher configures and the rule shapes it accepts. Data only: managedRules
// (botsRules.mjs) turns them into rules; codex-bots (codexBotsConfig.mjs), the edit grant and the
// files routes read the same lists.
import { COMPUTER_SERVER } from "../computer/tools.mjs";
import { T3_GUARDED_TOOLS as GUARDED_TOOL_NAMES } from "./t3Guard/index.mjs";

const t3 = (tool) => `mcp__t3-code__${tool}`;

/**
 * The Skill tool is denied outright (2026-10-15, FOUNDATION §11c). A skill's `allowed-tools`
 * (frontmatter) pre-approve tool calls once its launch is approved, and the launch card names
 * the skill but not what it grants; its `hooks` run commands outside the sandbox. A shell in a
 * Bot folder can write `notes/.claude/skills/x/SKILL.md` and Claude lists it in the SAME session
 * once a file under `notes/` is touched (dynamic skill dirs, 2.1.296), before any `ensure` can
 * turn it off by name. The rule removes the tool from the session (no skill listing either), so
 * no skill the Bot or a file it read brought can widen what runs without a card. Bare `ask`
 * rules on Bash, WebFetch and Write/Edit would also beat the grant, but Claude evaluates ask
 * before allow, so they would break "Allow this session" (T3 sends it as a session `allow` rule:
 * every later call asks again; verify:bots-offline (s)). A skill the user types as `/name` is
 * their own act and still runs. Bundled skills go too; OpenBots ships no skill for Bots.
 */
export const SKILL_TOOL_DENY = "Skill";
/**
 * Claude's own tools that reach beyond the session (security re-check of 5c16600, 2026-10-15),
 * denied outright and re-asserted by every `ensure`. Messaging other sessions stays with the user
 * and bot-web, and a Bot schedules its own routines and starts helpers only behind the T3 guard
 * (t3Guard/routines.mjs, helpers.mjs); these are the same powers under other names:
 *   - `CronCreate`, `CronDelete`, `CronList`, `ScheduleWakeup`: queue a prompt that is typed into
 *     the session later (a route from model output to a typed `/command`, which the Skill deny
 *     and the cards do not see);
 *   - `SendMessage`, `ListAgents` (`ListPeers`): deliver a message into another Claude session as
 *     `<cross-session-message>`. Checked offline: it reaches every other Bot session of the
 *     config dir (ListAgents lists them) AND, addressed as `uds:/tmp/cc-socks/<pid>.sock`, a
 *     session of ANOTHER config dir, such as the user's own `~/.claude` sessions, whose pids a
 *     Bot can count through. `t3_thread_send` is denied for the same reason;
 *   - `RemoteTrigger` (schedules remote agents on the user's claude.ai account), `Monitor`
 *     (a background stream whose lines become events), `PushNotification` (the launcher's
 *     notifier, FOUNDATION §13, is the one channel to the user's devices), `TeamCreate` and
 *     `TeamDelete` (more sessions that message each other).
 * Routines are T3's scheduler, driven by bot-web (`schedule_task` through the adapter) or by the
 * Bot's own `schedule_task` behind the T3 guard (t3Guard/routines.mjs), not these.
 * A name the build does not offer is harmless. Cost: a background subagent cannot message "main",
 * and a finished one cannot be resumed with a message; the task notification still arrives.
 */
export const SELF_DRIVING_TOOLS = Object.freeze([
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "SendMessage",
  "ListAgents",
  "ListPeers",
  "RemoteTrigger",
  "Monitor",
  "PushNotification",
  "TeamCreate",
  "TeamDelete",
  // A workflow always runs in the background and its <task-notification> starts a turn of its own,
  // even with background tasks off (MANAGED_ENV; checked offline, (g)).
  "Workflow",
]);
/**
 * The tools that start a shell command. Denied while the bwrap Claude Code would run the Bots'
 * commands in is one OpenBots does not take (sandbox.mjs refusedBwrap: older than 0.12.0, or of
 * unknown version) and the sandbox is required: Claude's own check finds such a bwrap usable, so
 * only this keeps a command out of it. `Monitor` is denied always (SELF_DRIVING_TOOLS).
 */
export const SHELL_TOOLS = Object.freeze(["Bash", "PowerShell"]);
/**
 * Tools that move a session's working directory (saved rules, security review of step 1): an
 * EnterWorktree puts later commands in a git worktree, so a saved command rule's relative paths
 * would no longer mean the Bot folder they were approved in. A Bot folder is no git checkout of
 * its own anyway. Denied by name, re-asserted by every ensure.
 */
export const CWD_MOVING_TOOLS = Object.freeze(["EnterWorktree", "ExitWorktree"]);
/**
 * Environment variables every Bot session gets through the bots settings' `env` (re-asserted by
 * every `ensure`; the user's other entries stay). Real-Claude QA RC-01: a background Bash
 * (`run_in_background`) or subagent ends with a `<task-notification>` that Claude answers as a NEW
 * turn on its own, and T3 runs it as a run: "remind me in 5 minutes" was `sleep 300 && echo …` in
 * the background (read-only to Claude, so no card), and the Bot posted five minutes later, outside
 * every routine and the cap on automatic work.
 *   - `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS`: the Bash tool loses `run_in_background` (a call with it
 *     fails input validation) and a subagent asked to run in the background runs in the foreground,
 *     inside the turn the user started. A foreground command is bounded by the Bash timeout (2 min
 *     by default, 10 at most) and is killed when it runs over, never moved to the background;
 *   - `CLAUDE_CODE_DISABLE_WORKFLOWS`: no workflows (they only run in the background; the tool is
 *     also denied by name, SELF_DRIVING_TOOLS);
 *   - `CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND`: a long MCP tool call is not moved to a background task.
 * verify:bots-offline (g), with a control: no second turn, no task notification.
 */
export const MANAGED_ENV = Object.freeze({
  CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
  CLAUDE_CODE_DISABLE_WORKFLOWS: "1",
  CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND: "1",
  // Claude's auto-memory lives per project dir in the SHARED bots config dir (`projects/<cwd>/memory/`),
  // where a name used again could find a deleted Bot's (§11f); Bots keep their memory in their own
  // folder (MEMORY.md), and the config dir is write-denied to them anyway.
  CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1",
  // Every Bash command starts in the Bot folder (saved rules, Fable round 1 change 3): Claude keeps a
  // command's cwd for the next one, so after an approved `cd notes` the same `touch here.txt` card
  // wrote to notes/ (measured, verify:bots-offline (sr-cwd)); a saved command rule's relative
  // paths must mean the folder they were approved in.
  CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1",
  // "No telemetry" (privacy review of fix/v06-qa): Claude Code's essential-traffic mode. Off: its
  // telemetry and error reports, the auto-updater and version lookups, /bug and /feedback, claude.ai
  // plugin downloads and Projects, design sync, the live-preview tunnel, trusted-device enrollment
  // and first-party model discovery (read from 2.1.282's own checks). Model calls and WebFetch's
  // domain check (its own `skipWebFetchPreflight`) are untouched; verify:bots-offline runs with it.
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1",
});
/** Claude's own output style for every Bot (a host's or a wrapper's style never applies). */
export const BOTS_OUTPUT_STYLE = "default";
/**
 * What Claude Code 2.1.296 keeps in a config dir for every session, beside `projects/`: todo lists,
 * edited files' backups, session env files and shell snapshots, debug logs, plans, pastes, the
 * session index and prompt history, `.claude.json` (per-project state). All Bots share the bots
 * config dir, so these are Read-denied to every Bot (none is read through a tool by Claude itself);
 * a name Claude has not created yet is harmless. Memory, skills, agents, rules and settings are
 * left alone (Claude skips memory files in a Read-denied dir).
 */
export const CLAUDE_SHARED_DATA_DIRS = Object.freeze(["todos", "file-history", "session-env", "shell-snapshots", "debug", "statsig", "plans", "paste-cache", "sessions", "backups", "tasks", "jobs", "teams", "logs"]);
export const CLAUDE_SHARED_DATA_FILES = Object.freeze(["history.jsonl", ".claude.json"]);

/** Denied together when the host's agents cannot all be denied by name (managedRules `agentToolReasons`). */
export const AGENT_TOOL_DENY = Object.freeze(["Agent", "Workflow"]);

/** Every tool a Bot session's model could call, denied by the lock-down (lockdownTools.mjs: no imports, so Bot folder code can use it). */
export { LOCKDOWN_TOOLS } from "./lockdownTools.mjs";

/**
 * T3's preview browser tools, by bare name (every `preview_*` tool but `preview_act`, listed
 * with the host-path tools for its `upload` action, and `t3_preview_*`): denied
 * (T3_DENIED_TOOLS, §11e).
 */
export const T3_BROWSER_TOOLS = Object.freeze([
  "preview_open",
  "preview_navigate",
  "preview_dialog",
  "preview_evaluate",
  "preview_recording_start",
  "preview_recording_stop",
  "preview_resize",
  "preview_set_appearance",
  "preview_snapshot",
  "preview_status",
  "preview_wait_for",
  "t3_preview_list",
  "t3_preview_close",
]);

/**
 * T3 tools a T3 guard group opens (t3Guard/index.mjs): no rule names
 * them while the guard is ready (its hook entry written and its probe answered), so T3's own
 * `allowedTools` runs what the guard leaves alone. Otherwise they are denied with the rest
 * (managedRules `t3Guard`). Never an allow or ask rule: Claude's `ask` beats a hook's answer.
 */
export const T3_GUARDED_TOOLS = GUARDED_TOOL_NAMES.map(t3);

/**
 * T3's own MCP tools (`t3-code`, registered per session) are DENIED BY DEFAULT (real-Claude QA RC-07).
 * T3 passes `allowedTools: ["mcp__t3-code__*"]`, so whatever is neither denied nor asked runs with
 * no card: `t3_thread_read` of any thread in the environment (every other Bot's chat), search, the
 * project and pending-request reads, `task_cancel`, the pull-request writes. Every tool the pinned
 * T3 defines is classified in exactly one of the four lists (T3_DENIED_TOOLS, T3_ASK_TOOLS,
 * T3_ALLOWED_TOOLS, T3_GUARDED_TOOLS); `npm test` fails when a T3 bump adds or drops one
 * (test/t3Tools.test.mjs reads vendor/t3code's toolkits), and verify:bots-offline (c) runs a
 * stub t3-code with every name. A tool a guard group opens leaves this list by itself while the
 * guard is ready (T3_GUARDED_TOOLS). Nothing in bot-web or the creation intro needs one: bot-web
 * creates the owner's routines as T3 scheduled tasks through the adapter, the intro asks through
 * Claude's AskUserQuestion, and Bot state lives in the launcher.
 */
export const T3_DENIED_TOOLS = [
  // Plan-gate decision 3: no cross-thread messaging, launching or scheduling, except the tools the
  // Routines and Helpers groups open while the T3 guard is ready (t3Guard/routines.mjs, helpers.mjs:
  // the Bot's own routines and helpers). run_scheduled_task_now and orchestrator_capabilities stay denied.
  "t3_thread_send",
  // T3's secret card stays closed (t3Guard/secrets.mjs says why); every secret lives in Executor.
  "request_secret",
  "t3_thread_launch",
  "create_threads",
  "schedule_task",
  "delete_scheduled_task",
  "list_scheduled_tasks",
  "run_scheduled_task_now",
  "delegate_task",
  "t3_worktree_handoff",
  "task_status",
  "task_cancel",
  "orchestrator_capabilities",
  // T3's tool search, for clients that defer its tools (McpToolExposure.ts): it lists T3's tools and
  // loads the ones it finds for the session. Claude and Codex sessions are listed every tool but it.
  "tool_search",
  // Holds this thread in Working while a background task runs (Claude only). Harmless on its own
  // (it names task ids, starts and stops nothing), but a Bot's turn state is the launcher's to keep,
  // so it opens only with delegate_task and the task tools, in the Helpers group (t3Guard/helpers.mjs).
  "t3_background_wait",
  // Linked environments (the user's other machines): list them, link one through a card, forget one.
  // A Bot must never reach or link another machine; the list shows the user's machines. The allowed
  // t3_environment_read also takes an `environmentId` and reads a LINKED machine (its label,
  // version, platform, writing instructions): the guard denies that call (t3Guard/api.mjs), whether
  // or not this server has links.
  "t3_environment_links",
  "t3_environment_link",
  "t3_environment_unlink",
  // Sends to any thread (optional threadId), with its upload pair.
  // Moves this thread, with its code, to another machine (a card links one), and its receiving half:
  // a thread made here from another machine's messages. Linked machines stay off (above).
  "t3_thread_handoff",
  "t3_thread_import",
  "t3_thread_send_attachments",
  "t3_attachment_prepare_upload",
  "t3_attachment_discard",
  // Pending questions (its own or another thread's; list, read, respond in one tool): answering
  // another Bot's would steer its chat, and reading them shows what every other Bot is waiting for.
  "t3_pending_request",
  // Its thread's provider, model or runtime mode (e.g. the user's ~/.claude instance), and preferences.
  "t3_thread_configure",
  "t3_environment_preferences_update",
  // The MCP servers this server gives every agent: the list (commands, URLs, which secrets are
  // stored) and add, replace or remove. A Bot's tools are its grants (connectors), never a server
  // it adds for itself and every other Bot.
  "t3_mcp_servers_read",
  "t3_mcp_server_update",
  // Sends text off this machine, to T3's team.
  "t3_feedback",
  // A turn's result as data, for the caller of a workflow or a delegated run: nothing of a Bot's asks for one.
  "t3_submit_output",
  // T3's own look: its published themes and the server's default; set publishes CSS that T3's web
  // app and this machine's desktop app load. A Bot's look is bot-web's tokens, never the owner's T3.
  "t3_theme_read",
  "t3_theme_set",
  // A mid-turn message in its own chat (T3's Claude system prompt asks for it). bot-web's feed
  // doesn't show it, so the owner would never read what the Bot sent: denied until the feed does.
  "send_to_user",
  // Fork a thread, merge one back into another, or read its transfers: other chats' context.
  "t3_thread_transfer",
  // Reads of other threads and projects: every Bot's chat and folder layout, in one environment.
  "t3_thread_list",
  "t3_thread_read",
  "t3_thread_search",
  "t3_thread_wait",
  "t3_project_list",
  "t3_project_read",
  "t3_worktree_status",
  "t3_worktree_list",
  // Changes to other projects, threads and queues: the user's, through bot-web (they asked before RC-07).
  "t3_project_create",
  "t3_project_update",
  "t3_project_delete",
  "t3_project_clone",
  "t3_thread_update",
  "t3_thread_organize",
  "t3_thread_interrupt",
  // Ends a run that ignores Stop, by killing its agent's process: any chat's.
  "t3_thread_force_stop",
  // Puts a thread in one of the server's own groups, or takes it out: any chat's, on a linked machine too.
  "t3_thread_group",
  // Widgets for the server's own phone app, which nobody here has: what a Bot put there no one would
  // see, and the list and the delete reach every other Bot's.
  "t3_widget_set",
  "t3_widget_list",
  "t3_widget_delete",
  "t3_workflow_stop",
  // Durable workflow runs on this server: start one, list and read any run, answer its questions.
  "t3_workflow",
  // Any thread's queued messages: list and read, and edit, cancel, reorder or steer with one.
  "t3_queue",
  // Pull requests (a Bot folder is never a git checkout).
  "link_pull_request",
  "unlink_pull_request",
  "link_pull_requests",
  "unlink_pull_requests",
  "list_thread_pull_requests",
  "watch_pull_request",
  "unwatch_pull_request",
  "write_pull_request_guides",
  "read_pull_request_guide",
  // T3 v0.1.15: the pull request itself (push a branch and open one, review, answer, merge), its
  // checks, and a project's issue tracker. Coding work, and they act as the owner on a forge.
  "pull_request_create",
  "pull_request_list",
  "pull_request_merge",
  "pull_request_read",
  "pull_request_respond",
  "pull_request_review",
  "pull_request_update",
  "ci_logs",
  "ci_rerun",
  "create_issue",
  "comment_on_issue",
  "read_issue",
  "list_issues",
  "set_issue_state",
  "link_issue",
  "unlink_issue",
  "list_thread_issues",
  // T3's SERVER reads host files these name, unsandboxed, past every read deny (security review of
  // fix/host-secrets-titles): `preview_act`'s `upload` (formerly `preview_upload`; it also clicks,
  // types, drags and scrolls in a tab) hands any absolute paths to a page (one approved card
  // could push ~/.aws/credentials, ~/.codex/auth.json or the Executor key into a site), and
  // `html_preview`/`html_render` inline every absolute image path in the page (any image or SVG the
  // user can read, wherever it is; html_preview returns its screenshot and console to the model, and
  // a rendered page may send what it inlined to a remote host). The Pages group opens the two html
  // tools behind its path check (t3Guard/pages.mjs).
  "preview_act",
  "html_preview",
  "html_render",
  // T3's preview browser (the Bot's "computer"): a tab an agent opens runs in the profile the last
  // T3 client reported as its default, or any profile the agent names (`profileId`), i.e. the
  // persistent `<T3 state>/server-browser/profiles/<id>` the user's own T3 browser panel signs into;
  // only an agent tab with no profile at all, or `incognito`, gets a throwaway context
  // (ServerBrowser.ts:753-764, :1276-1300, :1735; ServerBrowserContexts.ts:167-180). Nothing on our
  // side can force the throwaway one (Claude's rules cannot match `profileId`), so a Bot with these
  // could read the user's signed-in sites with preview_snapshot or preview_evaluate, and reach every
  // loopback port (the T3 servers, the control API, Executor). FOUNDATION.md §11e; T3's own
  // `enableAgentBrowserAccess` is off in the launcher's T3 settings too (t3Settings.mjs).
  ...T3_BROWSER_TOOLS,
  // Device control (simulators, screens): no Bot use.
  "device_list",
  "device_open",
  "device_close",
  "device_screenshot",
]
  .map(t3)
  .filter((rule) => !T3_GUARDED_TOOLS.includes(rule));

/**
 * T3 tools a Bot may use after the user says so (a card every time): none. The browser tools
 * (T3's preview tabs) are denied with the rest of T3_BROWSER_TOOLS since the isolation review of
 * 2026-10-15: their tabs cannot be kept apart from the user's own sign-ins
 * (FOUNDATION.md §11e). A tool added here gets a card on every call (T3 pre-approves its own tools,
 * and ask beats that allow).
 */
export const T3_ASK_TOOLS = [].map(t3);

/**
 * The only T3 tool that runs with no card (T3 pre-approves its own tools and no rule names it):
 * `t3_environment_read`, this server's identity and preferences, read-only. With an
 * `environmentId` it would read a linked machine: the guard denies that call, and with no hook to
 * ask the guard the tool is denied (botsRules.mjs). It is also the probe
 * `verify:bots-permissions` (c) puts on ask for its one real turn. `request_secret` is denied
 * (t3Guard/secrets.mjs).
 */
export const T3_ALLOWED_TOOLS = ["t3_environment_read"].map(t3);

/**
 * Files a Bot may read but never write, at any depth (Edit/Write denies and globs) and, literally,
 * at its folder's root (sandbox denyWrite): its spec and everything generated from it (bot.json is
 * the source the export and the edit form read, so a write there could smuggle memory out), and
 * every file Claude Code 2.1.296 loads by itself from a project folder: CLAUDE.md, CLAUDE.local.md
 * (Local memory: a planted one would persist across sessions, and no memory panel shows it),
 * AGENTS.md, .mcp.json, .lsp.json, .claude.json, .worktreeinclude (Claude's own list of project
 * config files). USER.md and MEMORY.md stay writable: they are its memory.
 */
export const PERSONA_FILES = [
  "bot.json",
  "CLAUDE.md",
  "CLAUDE.local.md",
  "AGENTS.md",
  "SOUL.md",
  "IDENTITY.md",
  "BOOTSTRAP.md",
  ".mcp.json",
  ".lsp.json",
  ".claude.json",
  ".worktreeinclude",
];
/**
 * Dirs a Bot may never write, at any depth: `.claude/` (CLAUDE.md, AGENTS.md, rules/, skills/,
 * commands/, agents/, hooks/, settings), `.claude-plugin/` and `.mcpb-cache/` (Claude's own list),
 * and `.openbots/` (the tool audit, and BotState before it moved to <state>/bots-state/).
 */
export const PROTECTED_DIRS = [".claude", ".claude-plugin", ".mcpb-cache", ".openbots"];
/**
 * At a Bot folder's root only (literal sandbox denies): git's config files and dir. A Bot folder
 * is never a git checkout, and Claude runs `git` outside the sandbox at every session start, so a
 * shell-made `.git/config` (a `core.fsmonitor` command, say) would run with the user's rights.
 * The launcher makes `.git` an empty read-only dir first (botFolderSettings.mjs ensureGitStandIn):
 * on a missing path the deny binds /dev/null, which git 2.56 refuses in every command.
 */
export const BOT_ROOT_ONLY = [".git", ".gitmodules", ".gitattributes", ".lfsconfig"];
/**
 * Addresses of this machine a Bot must never reach (T3, Executor and the launcher listen here):
 * the sandbox's `network.deniedDomains` (both IPv6 spellings) and the WebFetch denies (a URL's
 * host is `[::1]`, so only the bracketed IPv6 forms there). `0.0.0.0` and `::` connect to the
 * local host too; without them only Claude's per-host prompt held them back (FOUNDATION §5a).
 */
export const LOCAL_HOSTS = Object.freeze(["127.0.0.1", "localhost", "::1", "[::1]", "0.0.0.0", "::", "[::]"]);
export const WEBFETCH_LOCAL_HOSTS = Object.freeze(LOCAL_HOSTS.filter((host) => !host.includes(":") || host.startsWith("[")));

/**
 * MCP servers a Bot may always use: T3's own (registered per session over the SDK) and the
 * per-Bot connectors adapter (the Bot folder's `.mcp.json`). Neither ever lives in the
 * config dir's .claude.json, so an entry there under these names is stripped too.
 */
export const ALWAYS_ALLOWED_MCP_SERVERS = ["t3-code", "connectors"];
/**
 * Server names only the launcher may configure: never learned (denied), never a user opt-in. The
 * Bots' browser, `computer` (computer/enable.mjs), joins the allowlist only while some Bot has its
 * Computer on, and is then pinned by its exact command line like `connectors`.
 */
export const RESERVED_MCP_SERVERS = Object.freeze([...ALWAYS_ALLOWED_MCP_SERVERS, COMPUTER_SERVER]);

/** A connector tool name for `permissions.ask`: `mcp__<server>__<tool>` or `mcp__<server>__*`. */
export const ASK_RULE = /^mcp__[a-z0-9][a-z0-9_-]{0,63}__(?:[A-Za-z0-9][A-Za-z0-9_-]{0,127}|\*)$/;
export const MAX_ASK_RULES = 2000;
/** A read tool of the interactive connectors server, by exact name (never a wildcard). */
export const CONNECTOR_ALLOW_RULE = /^mcp__connectors__[a-z0-9][a-z0-9_]{0,127}$/;
/** A computer tool by exact name (never a wildcard). */
export const COMPUTER_ALLOW_RULE = /^mcp__computer__preview_[a-z_]{1,40}$/;
