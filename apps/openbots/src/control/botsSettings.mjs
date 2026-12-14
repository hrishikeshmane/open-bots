// The user-level Claude settings of the "bots" provider instance
// (<state>/claude-bots/settings.json, its CLAUDE_CONFIG_DIR). Bots run on
// their own config dir, never the user's ~/.claude (plan-gate decision 3),
// with:
//   - bypass and auto mode disabled, reads outside the working dirs blocked;
//   - T3's cross-thread tools denied (an agent must not message other
//     threads or answer approval cards); the T3 tools a Bot may use (its own
//     routines, helpers, Pages) open only behind the T3 guard (t3Guard/);
//     T3's browser and device tools denied (they reach the network and
//     local files);
//   - Edit/Write denied on persona and harness files (CLAUDE.md, AGENTS.md,
//     SOUL.md, .mcp.json, .claude/**, .openbots/** where BotState lived), on
//     T3's home and the live installs, and on the launcher's own state, for
//     every spelling of each path ($HOME here is a symlink: /home/u -> /local/home/u);
//   - Read denied on Executor's data, connector state, Bot state, secrets and T3's state DB;
//   - Bash denied for the launcher and T3 CLIs (pairing codes, tokens);
//   - MCP servers: only `t3-code`, `connectors`, `computer` (while a Bot's
//     Computer is on) and opted-in names, fail-closed
//     through Claude's `allowedMcpServers` (every source: user, project and
//     ancestor `.mcp.json`, plugins, --mcp-config); every other name we learn
//     (a wrapper's seeded server, one in ~/.mcp.json, `$OPEN_BOTS_DENY_MCP`,
//     session transcripts) is denied as well, because a deny beats any allowlist
//     a project file adds (mcpPolicy.mjs); user-scope entries are stripped;
//   - the Bash sandbox required (`failIfUnavailable`), with an explicit opt-out;
//   - connector tools on `permissions.ask` (bot-web sets them through the API).
//
// Merge-friendly: entries the user (or the connectors bundle) added by hand
// survive; entries this launcher wrote last time are replaced, tracked in
// <state>/control/bots-settings.state.json. Our required keys always win.
// Options a super user may change live in <state>/control/bots-options.json.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath } from "../paths.mjs";
import { recordAuditHeads } from "./auditChain.mjs";
import { MAX_DENIED_TEMP_DIRS, writeBotFolderSettings } from "./botFolderSettings.mjs";
import { botFolderPaths, botIdentity, ceilingViolation, importCeiling, projectsTempDir, readBotMcpJson, storedBotState } from "./bots.mjs";
import { roomSeatFolders } from "./roomSeats.mjs";
import { usableRules } from "./rules.mjs";
import { BOTS_INSTANCE_ID } from "./config.mjs";
import { quarantineViolation } from "./appQuarantine.mjs";
import { installedConnectorRules } from "./connectors.mjs";
import { endpointProblems, readEndpoints, t3McpUrl } from "./endpoints.mjs";
import { executorDenyPaths } from "./executor.mjs";
import { chmodManaged, ensureRoot, GuardError, readManaged, removeManaged, writeManaged } from "./fsguard.mjs";
import { ADMITTED_SIGNALS, auditSessions, configuredOptInServers, discoverConfiguredMcpServers, MCP_POLICY_NAME } from "./mcpPolicy.mjs";
import { dropInvalidPreservedSettings, VALIDATED_KEYS } from "./settingsShape.mjs";
import { AGENT_RULE_NAME, discoverHostAgents, discoverHostSkills, discoverNestedBotSkills, hostMemoryExcludes, SKILL_OVERRIDE_VALUES } from "./hostContext.mjs";
import { botsPath, botsPathReadAllowed, botsPathWriteDenied, botsProviderEnvironment, botsSandboxSupport, sandboxToolsBin } from "./sandbox.mjs";
import { agentBrowserStatus, builtInInstanceHomes, builtInInstancesStatus, pinnedOffHistory, pinnedSettingsStatus, readT3Settings, textGenerationStatus } from "../t3Settings.mjs";
import { claudeComputerRules, computerRoot, ensureComputerRoot, NO_COMPUTER_RULES } from "../computer/enable.mjs";
import { claudeToolRule, COMPUTER_SERVER, CONFIRM } from "../computer/tools.mjs";
import { claudeDesktopRules, DESKTOP_RULE, DESKTOP_SERVER, desktopRoot, ensureDesktopRoot, NO_DESKTOP_RULES } from "../desktop/enable.mjs";
import { guardAllowRead, T3_GUARDED_TOOLS as GUARDED_TOOL_NAMES } from "./t3Guard/index.mjs";
import { folderHooksProblem, HOOK_SCRIPT, isGuardHookEntry, t3GuardInstall } from "./t3Guard/api.mjs";

/** preview_confirm by its rule name: never allowed (the owner's card). */
const CONFIRM_RULES = CONFIRM.map(claudeToolRule);

export const SETTINGS_FILE = "settings.json";
/** Claude's own state file in CLAUDE_CONFIG_DIR; holds user-scope `mcpServers`. */
export const CLAUDE_STATE_FILE = ".claude.json";
const STATE_FILE = "bots-settings.state.json";
const OPTIONS_FILE = "bots-options.json";
const MAX_SETTINGS_BYTES = 4 * 1024 * 1024;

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
/**
 * The shell startup files a Bot command's shells read, pinned (Fable review of the saved-rules
 * design, fix/bot-shell-rc). A Bot's shell `$HOME` is its own and writable (botFolderSettings.mjs,
 * `CLAUDE_ENV_FILE`), and zsh sources `${ZDOTDIR:-$HOME}/.zshenv` for every shell, `-c` ones
 * included; bash sources `$BASH_ENV`, sh `$ENV`. Measured on 2.1.296 (verify:bots-offline (rc)):
 * Claude's own shell for a command starts with the dedicated `$HOME`, which the sandbox hides,
 * but a zsh the command starts (`zsh -c …`, a `#!/bin/zsh` script) ran the `.zshenv` the Bot had
 * planted in its shell home. ZDOTDIR is an empty dir the Bot can't write (`paths.botsZdotdir`,
 * made by every ensure), BASH_ENV and ENV are /dev/null. codex-bots pins ZDOTDIR the same way.
 */
export function shellStartupEnv(paths) {
  return {
    ...(typeof paths.botsZdotdir === "string" ? { ZDOTDIR: canonicalPath(paths.botsZdotdir) } : {}),
    BASH_ENV: "/dev/null",
    ENV: "/dev/null",
  };
}
/**
 * Makes `dir` the empty, read-only ZDOTDIR (shellStartupEnv): anything found in it is removed and
 * reported, as for codex-bots' (codexBotsConfig.mjs). Returns the problems.
 */
export function ensureEmptyZdotdir(dir) {
  ensureRoot(dir);
  const problems = [];
  if ((fs.statSync(dir).mode & 0o200) === 0) fs.chmodSync(dir, 0o755);
  for (const name of fs.readdirSync(dir)) {
    problems.push(`${dir} held ${name}; removed (it must stay empty)`);
    removeManaged(dir, [name], { recursive: true, allowDot: true });
  }
  fs.chmodSync(dir, 0o555);
  return problems;
}
/** Every Bot whose saved rules answer nothing now, and why: `[{ botId, reason }]`. */
function brokenRuleStores(paths) {
  if (typeof paths.rulesDir !== "string") return [];
  const broken = [];
  for (const folder of botFolderPaths(paths)) {
    const botId = path.basename(folder);
    let identity = null;
    try {
      identity = botIdentity(paths, botId);
    } catch {
      identity = null;
    }
    if (identity === null) continue;
    const usable = usableRules(paths, botId, { identity });
    if (!usable.ok) broken.push({ botId, reason: usable.reason });
  }
  return broken;
}
/** Claude's own output style for every Bot (a host's or a wrapper's style never applies). */
export const BOTS_OUTPUT_STYLE = "default";

/**
 * The models that resolve for Bot sessions on this host, from the bots settings (`settings` parsed,
 * or null): the keys of `modelOverrides`. A wrapper may pass the same overrides and an
 * `availableModels` list in a `--settings` flag at every launch, and Claude replaces a requested
 * model outside that list with its own default (Opus) without a word: checked offline, (o).
 * `restricted: false` (no overrides): every model T3 lists may run. A key is no proof the model
 * runs (fresh-install QA FI-02: Haiku 4.5's Bedrock profile was rejected), so `hostHaiku` names
 * the host's own default Haiku (ANTHROPIC_DEFAULT_HAIKU_MODEL in the bots settings' `env`, else
 * the launcher's environment, which Bot sessions inherit) as a listed slug (a Bedrock id is mapped
 * back through the overrides), or null: T3's titles run on it (t3Settings `botsTextGenerationModel`).
 */
export function botsModelsInfo(settings, { env = process.env } = {}) {
  const overrides = isRecord(settings) && isRecord(settings.modelOverrides) ? settings.modelOverrides : null;
  const available = overrides === null ? [] : Object.keys(overrides).filter((key) => typeof overrides[key] === "string" && overrides[key] !== "").sort();
  const settingsEnv = isRecord(settings) && isRecord(settings.env) ? settings.env : {};
  const named = [settingsEnv.ANTHROPIC_DEFAULT_HAIKU_MODEL, env?.ANTHROPIC_DEFAULT_HAIKU_MODEL].find((value) => typeof value === "string" && value.trim() !== "")?.trim() ?? null;
  let hostHaiku = null;
  if (named !== null && /^[\w.:/[\]-]{1,200}$/.test(named)) {
    if (available.length === 0) hostHaiku = /haiku/i.test(named) ? named : null;
    else hostHaiku = available.includes(named) ? named : (available.find((key) => overrides[key] === named) ?? null);
  }
  return available.length > 0 ? { restricted: true, available, source: "modelOverrides", hostHaiku } : { restricted: false, available: [], source: null, hostHaiku };
}

/**
 * `botsModelsInfo` of the bots settings as they are now (an unreadable or missing file: unrestricted),
 * for the limits worker's model guard (limits/models.mjs).
 */
export function readBotsModels(paths, { env = process.env } = {}) {
  const settings = fs.existsSync(paths.claudeBotsDir) ? readJson(paths.claudeBotsDir, [SETTINGS_FILE]).value : null;
  return botsModelsInfo(settings, { env });
}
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
  // version, platform, writing instructions): the launcher keeps linkedEnvironmentsEnabled off
  // (t3Settings.mjs PINNED_OFF_SETTINGS), so this server has no links for it to follow.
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
 * `t3_environment_read`, this server's identity and preferences, read-only (with an
 * `environmentId` it reads a linked machine, and the launcher keeps links off: PINNED_OFF_SETTINGS); it is also the probe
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
export const RESERVED_MCP_SERVERS = Object.freeze([...ALWAYS_ALLOWED_MCP_SERVERS, COMPUTER_SERVER, DESKTOP_SERVER]);
const MCP_SERVER_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
const MAX_UNEXPECTED_EVENTS = 50;
/**
 * Learned names kept (a Bot must not grow the state file without bound); the injected seeds
 * are always denied. Names a transcript shows Claude ADMITTED (servers that got past the
 * allowlist) are kept in their own list, ahead of the rest and never evicted by host-config
 * names; host-config and older names share the second cap.
 */
export const MAX_ADMITTED_MCP_SERVERS = 256;
export const MAX_SEEN_MCP_SERVERS = 512;
const MAX_DROPPED_SETTINGS_HISTORY = 20;
/**
 * A name usable in an `mcp__<name>` permission rule: one with `__` would match another
 * server's tools (`mcp__connectors__gmail_send` is connectors' gmail_send), so it gets the
 * name-based denies (deniedMcpServers, disabledMcpjsonServers) only, and is reported.
 */
const ruleSafe = (name) => !name.includes("__");

/** A connector tool name for `permissions.ask`: `mcp__<server>__<tool>` or `mcp__<server>__*`. */
export const ASK_RULE = /^mcp__[a-z0-9][a-z0-9_-]{0,63}__(?:[A-Za-z0-9][A-Za-z0-9_-]{0,127}|\*)$/;
export const MAX_ASK_RULES = 2000;

export const DEFAULT_OPTIONS = Object.freeze({
  version: 1,
  /** "required": Bot sessions refuse to start without a working sandbox. "optional": Claude warns and runs Bash unsandboxed. */
  sandbox: "required",
  /** User-scope MCP servers (from the config dir's .claude.json) a super user opted in to. */
  userMcpServers: [],
  /**
   * Connector grants that write, send or delete while Bash runs unsandboxed. Off: such grants
   * are refused and installed ones paused. On only with UNSANDBOXED_CONNECTORS_CONFIRM.
   */
  unsandboxedConnectors: false,
});

/**
 * Why acting grants need the sandbox: an unsandboxed shell command runs as the user, so it can
 * read the Executor key and the control token (and Executor's /proc environment) and call
 * Executor or this API directly for every app and class, self-granting included.
 */
export const UNSANDBOXED_CONNECTORS_WARNING = "Without the sandbox, approving any shell command can give this Bot full access to every connected app.";
/** The `confirm` value `PUT /v1/bots-provider/options { unsandboxedConnectors: true }` needs. */
export const UNSANDBOXED_CONNECTORS_CONFIRM = "full-access-to-every-connected-app";

/**
 * Whether connector grants may act (write, send, delete): only while Bash runs in a required,
 * available sandbox, or after the explicit opt-in. Read-only grants are always allowed.
 */
export function connectorSandboxPolicy(paths, { env = process.env, options = readOptions(paths.controlDir) } = {}) {
  const sandbox = botsSandboxSupport(paths, { env });
  // Hand-kept settings that run commands outside the sandbox: with any, it does not count as on.
  const settings = fs.existsSync(paths.claudeBotsDir) ? readJson(paths.claudeBotsDir, [SETTINGS_FILE]).value : null;
  const escapes = sandboxEscapes(settings);
  const sandboxed = sandbox.available && options.sandbox === "required" && escapes.length === 0;
  const unsandboxedOptIn = options.unsandboxedConnectors === true;
  return { sandboxed, unsandboxedOptIn, nonReadAllowed: sandboxed || unsandboxedOptIn, available: sandbox.available, required: options.sandbox === "required", missing: sandbox.missing, escapes };
}

/**
 * Preserved bots-settings keys that let commands run outside Claude's sandbox (an excluded
 * `docker`, a forwarded socket, the weaker nested sandbox): with any of them an approved shell
 * command can still read the Executor key, so the connector rule treats the sandbox as off.
 * The launcher keeps them (they are the user's), it only says so (`policy.escapes`).
 */
export function sandboxEscapes(settings) {
  const sandbox = isRecord(settings?.sandbox) ? settings.sandbox : {};
  const network = isRecord(sandbox.network) ? sandbox.network : {};
  const out = [];
  if (Array.isArray(sandbox.excludedCommands) && sandbox.excludedCommands.length > 0) out.push("sandbox.excludedCommands");
  for (const [holder, prefix] of [
    [sandbox, "sandbox"],
    [network, "sandbox.network"],
  ]) {
    if (Array.isArray(holder.allowUnixSockets) && holder.allowUnixSockets.length > 0) out.push(`${prefix}.allowUnixSockets`);
    if (holder.allowAllUnixSockets === true) out.push(`${prefix}.allowAllUnixSockets`);
  }
  if (sandbox.enableWeakerNestedSandbox === true) out.push("sandbox.enableWeakerNestedSandbox");
  return out;
}

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
/** A `serverCommand` Claude accepts: a non-empty array of non-empty strings. */
const validCommand = (command) => Array.isArray(command) && command.length > 0 && command.every((part) => typeof part === "string" && part.length > 0);
/** Valid command lines, each once, in order. */
function uniqueCommands(commands) {
  const seen = new Set();
  return commands.filter((command) => {
    if (!validCommand(command)) return false;
    const key = JSON.stringify(command);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The path as typed and as resolved (symlinks), e.g. /home/u/x and /local/home/u/x. */
export function spellings(p) {
  return unique([path.resolve(p), canonicalPath(p)]);
}

/**
 * The user's own Claude temp dirs a Bot must not read (RC2-06, FOUNDATION §11j): `dirs`, each
 * `<root>/claude-<uid>` in its spellings (sandbox denyRead and Read/Edit/Write denies). Never one
 * that is, holds or lies inside the Bots' own temp root (`paths.botTmpDir`, the instance's TMPDIR):
 * the Bots' sessions keep their task outputs there. Literal dirs only, never a `claude-*` glob:
 * Claude 2.1.296 hands a `Read()` deny glob to its Linux sandbox, which expands it with ripgrep
 * into one mount per matching file, following links (measured: `/tmp/claude-*\/**` became ~500
 * mounts per command, through the user's task-output links into their ~/.claude), and past 9000
 * bwrap arguments every Bot command fails. Other uids' `claude-<uid>` dirs are theirs, 0700.
 */
export function hostClaudeTempRules(paths) {
  const temps = isRecord(paths.hostClaudeTemps) ? paths.hostClaudeTemps : { dirs: [] };
  const own = paths.botTmpDir ? spellings(paths.botTmpDir).map(canonicalPath) : [];
  const inside = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const near = (dir) => own.some((tmp) => inside(tmp, canonicalPath(dir)) || inside(canonicalPath(dir), tmp));
  const absolute = (list) => (Array.isArray(list) ? list : []).filter((entry) => typeof entry === "string" && path.isAbsolute(entry));
  return { dirs: unique(absolute(temps.dirs).filter((dir) => !near(dir)).flatMap(spellings)) };
}

/** Bash prefix rules for the launcher and T3 CLIs: an approved one would print a pairing code or the control token. */
function bashDenies(paths) {
  const prefixes = [
    "openbots",
    "npx openbots", // npx-ok: a deny rule, never shown
    // The checkout's scripts that run the launcher: `npm run openbots` and its older name.
    "npm run openbots",
    "npm run -s openbots",
    "npm run --silent openbots",
    "npm run t3", // t3-copy-ok: a command prefix, never shown
    "npm run -s t3", // t3-copy-ok: a command prefix, never shown
    "npm run --silent t3", // t3-copy-ok: a command prefix, never shown
    "npm --prefix apps/openbots",
    "npx t3",
    "t3",
    "node apps/openbots",
    "apps/openbots/",
    "./apps/openbots/",
  ];
  for (const dir of (paths.launcherDirs ?? []).flatMap(spellings)) prefixes.push(dir, `node ${dir}`);
  return unique(prefixes).map((prefix) => `Bash(${prefix}:*)`);
}

/** No connector rules: no Bot has its apps installed. */
export const NO_CONNECTOR_RULES = Object.freeze({ ask: [], allow: [], pins: [], pinMode: false });
/**
 * A `serverCommand` no server has (not an absolute path, so nothing can be launched as it):
 * listed when pin mode has no real command to pin, so stdio servers stay matched by command.
 */
export const NO_STDIO_SERVER = Object.freeze(["openbots-no-stdio-server-is-pinned"]);

/** A connectors-server permission rule that would let a call run without asking, unless we put it there. */
const CONNECTOR_ALLOW = /^mcp__connectors(?:-unattended)?(?:__|$)/;
/** A read tool of the interactive connectors server, by exact name (never a wildcard). */
export const CONNECTOR_ALLOW_RULE = /^mcp__connectors__[a-z0-9][a-z0-9_]{0,127}$/;
/** A `computer` permission rule: ours alone (a hand-added allow of preview_confirm would skip the owner). */
const COMPUTER_ALLOW = /^mcp__computer(?:__|$)/;
/** A `desktop` permission rule (desktop/enable.mjs): ours alone, like the computer's. */
const DESKTOP_ALLOW = /^mcp__desktop(?:__|$)/;
/** A computer tool by exact name (never a wildcard). */
export const COMPUTER_ALLOW_RULE = /^mcp__computer__preview_[a-z_]{1,40}$/;

/**
 * Every managed rule, given the launcher's paths, options and the MCP servers seen in the dir. Pure.
 *
 * `connectorRules` are the installed Bots' connector rules (grants.mjs, from each Bot's bundle):
 * `ask` (every non-read tool), `allow` (read tools and connectors_status, by exact name) and
 * `pins` (each Bot's `.mcp.json` connectors command line). With any pin, Claude's allowlist
 * also matches stdio servers by command (`serverCommand`): only those exact command lines (and
 * the opted-in stdio servers' configured ones, `optInCommands`) start, so a `connectors` from a
 * parent folder's `.mcp.json` no longer gets the read allows. `executorPaths` are the configured
 * Executor key file and data dir when they sit outside the default Executor dirs.
 */
export function managedRules(
  paths,
  {
    askRules = [],
    options = DEFAULT_OPTIONS,
    seenMcpServers = [],
    sandbox = { available: true },
    connectorRules = NO_CONNECTOR_RULES,
    computerRules = NO_COMPUTER_RULES,
    desktopRules = NO_DESKTOP_RULES,
    optInCommands = [],
    optInUrls = [],
    t3Mcp = null,
    executorPaths = { dirs: [], files: [] },
    hostSkills = [],
    hostAgents = [],
    agentToolReasons = [],
    pathWriteDenied = [],
    pathReadAllowed = [],
    botFolders = [],
    t3Guard = NO_T3_GUARD,
  } = {},
) {
  const guardReady = t3Guard.ready === true && t3Guard.hook !== null;
  // A dir as typed, resolved, and under every spelling of $HOME (a realpath like
  // /local/home/u/x is also denied as /home/u/x).
  const homeSpellings = (dir) => {
    const real = canonicalPath(dir);
    const viaHomes = paths.homes.flatMap((home) => {
      const realHome = canonicalPath(home);
      return real.startsWith(`${realHome}${path.sep}`) ? [path.join(home, real.slice(realHome.length + 1))] : [];
    });
    return unique([...spellings(dir), ...viaHomes.flatMap(spellings)]);
  };
  // A PATH-derived deny must never cover a home or the Bot folders (e.g. the prefix of ~/bin is ~).
  const within = (child, parent) => child === parent || child.startsWith(`${parent}${path.sep}`);
  const coversBots = (dir) => {
    const real = canonicalPath(dir);
    return [...paths.homes, paths.projectsDir, paths.root].filter(Boolean).some((protectedDir) => within(canonicalPath(protectedDir), real));
  };
  const projectBases = unique([paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings));
  const bases = unique([...paths.homes.flatMap(spellings), ...projectBases]);
  // `.openbots/` only inside Bot folders: home-wide, `~/**/.openbots/**` would match the
  // prod state root ~/.openbots itself and with it every Bot folder under ~/.openbots/projects.
  const dirBases = (dir) => (dir === ".openbots" ? projectBases : bases);
  const executorDirs = [...paths.executorDirs, ...(executorPaths.dirs ?? [])];
  // The Bots' browsers (computer/): profiles with sign-ins, the host's sockets, shots and audits.
  // Every Bot, always, whether or not any Computer is on.
  const computerDir = typeof paths.root === "string" && paths.root !== "" ? computerRoot(paths) : null;
  // Apps on this computer (desktop/): the grants, the driver's manifests, the driver itself.
  const desktopDir = typeof paths.root === "string" && paths.root !== "" ? desktopRoot(paths) : null;
  const writeDenied = unique(
    [
      computerDir,
      desktopDir,
      paths.claudeBotsDir,
      paths.connectorsDir,
      paths.connectorsArchiveDir,
      paths.botsStateDir,
      // Saved approval rules (rules.mjs): a Bot that could write them would approve its own calls.
      paths.rulesDir,
      // The handoff ledger (handoffs.mjs): it alone says which runs get no rules, no session allow
      // and no edit grant (Fable r1 change 6). Inside controlDir too, but named on its own.
      paths.handoffsDir,
      paths.controlDir,
      // The fallback temp dir of the launcher's writes into Bot folders (bots.mjs botFolderTempDirs).
      projectsTempDir(paths),
      // Push notifications: a Bot that could edit the config would choose where pushes go.
      paths.notificationsDir,
      // Channels: a Bot that could write here would pair itself, post as the owner or read the tokens.
      paths.channelsDir,
      // The empty ZDOTDIR every Bot shell gets: a file planted there would run in every zsh.
      paths.botsZdotdir,
      paths.t3Home,
      // tools/bin is first on the Bots' PATH: a bwrap planted there would wrap every command.
      paths.toolsDir,
      // The installed releases: the launcher's own code (install-v04 §3.5).
      paths.appDir,
      // Claude Code as "Connect Claude" installs it (providerInstall.mjs): the Bots run it, and its
      // tmp/ holds a download before it is checked, so nothing may be planted in either.
      paths.cliDir,
      // The T3 guard's hook script (outside the sandbox, every T3 call): its folder, wherever the launcher runs from.
      t3Guard.hook === null ? null : path.dirname(HOOK_SCRIPT),
      ...(paths.liveT3Dirs ?? []),
      ...executorDirs,
      ...paths.secretDirs,
    ]
      .filter(Boolean)
      .flatMap(spellings)
      // Every non-system dir on the Bots' PATH (sandbox.mjs botsPath): Claude runs programs from
      // it outside the sandbox (git at session start), so nothing may be planted there.
      .concat(pathWriteDenied.filter((dir) => dir && !coversBots(dir)).flatMap(homeSpellings))
      // The native binaries' dirs the host names (config.mjs nativeBinaryDirs): a wrapper runs them outside the sandbox.
      .concat((paths.nativeBinaryDirs ?? []).filter((dir) => !coversBots(dir)).flatMap(homeSpellings)),
  );
  const hostSecretDirs = (paths.hostSecretDirs ?? []).filter(Boolean).flatMap(homeSpellings);
  const readDenied = unique([
    ...[computerDir, desktopDir, paths.connectorsDir, paths.connectorsArchiveDir, paths.botsStateDir, paths.rulesDir, paths.handoffsDir, paths.controlDir, projectsTempDir(paths), paths.notificationsDir, paths.channelsDir, paths.codexTmpDir, paths.appDir, ...executorDirs, ...paths.secretDirs].filter(Boolean).flatMap(spellings),
    ...hostSecretDirs,
  ]);
  const executorFiles = unique((executorPaths.files ?? []).filter(Boolean).flatMap(spellings));
  // The ntfy access token and config by name too, not only through their directory's rule.
  // The ntfy token, the Web Push key and the subscribed browsers' endpoints too.
  const notificationFiles = paths.notificationsDir
    ? [path.join(paths.notificationsDir, "config.json"), ...["ntfy-token", "vapid.json", "webpush.json"].map((name) => path.join(paths.notificationsDir, "secrets", name))]
    : [];
  // The channels' tokens and the continue links' key by name too.
  const channelFiles = paths.channelsDir ? ["slack.json", "telegram.json", "link-key"].map((name) => path.join(paths.channelsDir, "secrets", name)) : [];
  const readDeniedFiles = unique([
    ...[...paths.credentialFiles, ...(paths.t3StateFiles ?? []), ...executorFiles, ...notificationFiles, ...channelFiles].flatMap(spellings),
    ...(paths.hostSecretFiles ?? []).filter(Boolean).flatMap(homeSpellings),
  ]);

  const computerPins = uniqueCommands(computerRules.pins ?? []);
  const computerOn = computerPins.length > 0;
  // A Bot turned off keeps the read and act tools allowed (claudeComputerRules `off`): its running
  // session's next call answers "off" instead of asking; no server starts for a new one.
  const computerAllowed = computerOn || (computerRules.off ?? []).length > 0;
  // Apps on this computer: pinned and allowed only while some Bot has a grant (desktop/enable.mjs).
  const desktopPins = uniqueCommands(desktopRules.pins ?? []);
  const desktopOn = desktopPins.length > 0;
  const allowedMcp = new Set([...allowedMcpServerNames(options), ...(computerOn ? [COMPUTER_SERVER] : []), ...(desktopOn ? [DESKTOP_SERVER] : [])]);
  // Servers the host is known to slip into Bot sessions (controlPaths `injectedMcpServers`: a
  // wrapper seeding a user-scope server into every new config dir, a server in ~/.mcp.json, which
  // Claude reads as a project server for every folder under $HOME), and every name seen since.
  const deniedMcp = unique([...(paths.injectedMcpServers ?? []), ...seenMcpServers]).filter((name) => !allowedMcp.has(name));

  const deny = [
    ...T3_DENIED_TOOLS,
    // Fail closed: a guarded tool runs only while the hook entry is written and its probe answered.
    ...(guardReady ? [] : T3_GUARDED_TOOLS),
    SKILL_TOOL_DENY,
    ...SELF_DRIVING_TOOLS,
    ...CWD_MOVING_TOOLS,
    ...deniedMcp.filter(ruleSafe).map((name) => `mcp__${name}`),
    // The driver's tools no Bot gets (scripts, the owner's browser, settings, installs), by name.
    ...(desktopOn ? (desktopRules.deny ?? []).filter((rule) => DESKTOP_RULE.test(rule)) : []),
    // The host's own agent definitions (hostContext.mjs): not launchable, their text never reaches the model.
    ...hostAgents.filter((name) => typeof name === "string" && AGENT_RULE_NAME.test(name)).map((name) => `Agent(${name})`),
    // Fail closed: when names cannot cover the host's agents (a name that cannot be a rule, a
    // folder the scan could not read or bound), no subagent can start for this ensure. `Workflow`
    // goes too: its `agent({ agentType })` resolves host agents from the same registry and a bare
    // `Agent` deny does not stop it (checked on 2.1.296).
    ...(agentToolReasons.length > 0 ? AGENT_TOOL_DENY : []),
  ];
  // Claude matches these with node-ignore, whose default ignores case: `agents.md` and `.CLAUDE/…`
  // are denied too, as a case-insensitive filesystem needs (verify:bots-offline (b-case), measured
  // on a case-sensitive disk, so it is the rule that matches, not the disk).
  for (const tool of ["Edit", "Write"]) {
    for (const file of PERSONA_FILES) {
      deny.push(`${tool}(**/${file})`);
      for (const base of bases) deny.push(`${tool}(/${base}/**/${file})`);
    }
    for (const dir of PROTECTED_DIRS) {
      deny.push(`${tool}(**/${dir}/**)`);
      for (const base of dirBases(dir)) deny.push(`${tool}(/${base}/**/${dir}/**)`);
    }
    for (const dir of writeDenied) deny.push(`${tool}(/${dir}/**)`);
    for (const file of executorFiles) deny.push(`${tool}(/${file})`);
  }
  for (const dir of readDenied) deny.push(`Read(/${dir}/**)`);
  for (const file of readDeniedFiles) deny.push(`Read(/${file})`);
  // Every Bot shares the bots config dir, so one Bot must not read what Claude keeps there for the
  // others (FOUNDATION.md §11f): the shared per-session data by name. Not `projects/` as a whole: a
  // session reads its own large tool outputs back from `projects/<cwd>/<session>/tool-results/`
  // with the Read tool, and a deny there would block that too (measured). The other Bots' whole
  // project dirs are denied per Bot, in each Bot folder's own `.claude/settings.json`
  // (botFolderReadDenies), and the sandbox denies the whole dir. No `Read()` glob, ever: Claude
  // 2.1.296 hands a Read deny glob to its Linux sandbox, which expands it into one bwrap mount per
  // matching file ("Expanded denyRead glob …: N matches -> N mounts"; the transcript globs here
  // were one mount per transcript of every Bot), and past 9000 bwrap arguments every Bot command
  // fails (verify:bots-offline (q)). Literal paths only (FOUNDATION §11j, the glob audit).
  if (paths.claudeBotsDir) {
    for (const dir of spellings(paths.claudeBotsDir)) {
      for (const name of CLAUDE_SHARED_DATA_DIRS) deny.push(`Read(/${path.join(dir, name)}/**)`);
      for (const name of CLAUDE_SHARED_DATA_FILES) deny.push(`Read(/${path.join(dir, name)})`);
    }
  }
  // The T3 server, Executor and this API listen on loopback.
  for (const host of WEBFETCH_LOCAL_HOSTS) deny.push(`WebFetch(domain:${host})`);
  deny.push(...bashDenies(paths));

  const sandboxDenyWrite = unique([
    ...writeDenied,
    ...executorFiles,
    // Literal paths for every Bot folder the launcher knows (bots.mjs botFolderPaths): Claude's
    // Linux sandbox skips glob entries ("Skipping glob pattern on Linux/WSL"), and a Bot folder is
    // the sandbox's writable cwd. Each persona file (a missing one is blocked from being created)
    // and the .claude/.openbots dirs as directories (they cover their children). Checked offline:
    // verify:bots-offline (w).
    ...botFolders.filter(Boolean).flatMap(homeSpellings).flatMap((folder) => [...PERSONA_FILES, ...PROTECTED_DIRS, ...BOT_ROOT_ONLY].map((name) => path.join(folder, name))),
    // The globs still bind on macOS.
    ...bases.flatMap((base) => PERSONA_FILES.map((file) => `${base}/**/${file}`)),
    ...PROTECTED_DIRS.flatMap((dir) => dirBases(dir).map((base) => `${base}/**/${dir}`)),
  ]);
  // A sandboxed shell never needs the bots config dir (checked: commands run, the session's own
  // tool outputs still read through the Read tool), and Claude would otherwise bind its
  // `session-env/` and `shell-snapshots/` back into the shell for every session of every Bot.
  //
  // The user's whole home, when Bot sessions run with the dedicated $HOME (FOUNDATION.md §11h):
  // blockReadsOutsideWorkingDirectories hides `$HOME` from a sandboxed shell (a tmpfs, the Bot
  // folder bound back), which is then the dedicated home, and leaves the user's home readable outside
  // the named secrets (checked on 2.1.296: verify:bots-offline (r-home)). A denyRead on it binds the
  // same way: the home hidden, the Bot folder (inside it) still read and written. Not as a Read()
  // rule, which has no exception for the Bot folder.
  const userHome = paths.dedicatedHome === true && Array.isArray(paths.homes) && paths.homes.length > 0 ? spellings(paths.homes[0]) : [];
  const hostTemps = hostClaudeTempRules(paths);
  const sandboxDenyRead = unique([...readDenied, ...readDeniedFiles, ...(paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []), ...userHome, ...hostTemps.dirs]);
  for (const dir of hostTemps.dirs) deny.push(`Read(/${dir}/**)`, `Edit(/${dir}/**)`, `Write(/${dir}/**)`);
  // Node's install prefix, read-only, inside the hidden home (RC2-08): only when it holds nothing
  // denied above, is no home or state folder, and is not a wrapper's install (`wrapperDirs`).
  const readAllowed = [];
  const readAllowSkipped = [];
  const guarded = unique([...readDenied, ...readDeniedFiles, ...hostTemps.dirs, ...(paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []), ...(paths.wrapperDirs ?? []).flatMap(spellings)]);
  for (const dir of unique(pathReadAllowed.filter((entry) => typeof entry === "string" && path.isAbsolute(entry)))) {
    const real = canonicalPath(dir);
    const clash = real === path.parse(real).root || coversBots(dir) || guarded.some((other) => within(canonicalPath(other), real) || within(real, canonicalPath(other)));
    if (clash) readAllowSkipped.push(dir);
    else readAllowed.push(...homeSpellings(dir));
  }
  // macOS: Seatbelt lets the user-home denyRead win over a Bot session's working dir (measured on
  // 2.1.319: `cat` of a file in the Bot folder "Operation not permitted"), where bubblewrap binds
  // it back. So the Bot folders' roots and the Bots temp root are re-allowed by name; the denies
  // inside them (persona files, .openbots-tmp) still hold there (measured).
  if (userHome.length > 0 && (paths.platform ?? process.platform) === "darwin") {
    readAllowed.push(...[paths.projectsDir, paths.roomsDir, paths.botTmpDir].filter((dir) => typeof dir === "string").flatMap(homeSpellings));
  }
  const pins = uniqueCommands(connectorRules.pins ?? []);
  // Pinned while any Bot has connectors installed, even when every pin was dropped (a tampered
  // or paused Bot): name matching would let that Bot's entry start again. A Computer that is on
  // pins too: its server starts only as `node <launcher>/src/computer/mcp.mjs --socket <its sock>`.
  const pinMode = (connectorRules.pinMode ?? pins.length > 0) || computerOn || desktopOn;
  const commandPins = uniqueCommands([...pins, ...computerPins, ...desktopPins, ...optInCommands]);
  const urlPins = unique([...(t3Mcp ? [t3Mcp] : []), ...optInUrls].filter((url) => typeof url === "string" && url.length > 0));

  return {
    deny: unique(deny),
    ask: unique([
      ...T3_ASK_TOOLS,
      ...askRules,
      ...(connectorRules.ask ?? []).filter((rule) => ASK_RULE.test(rule)),
      // preview_confirm: the owner's card for a gated browser step (Allow once / Deny).
      ...(computerOn ? (computerRules.ask ?? []).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)) : []),
    ]),
    /**
     * Connector read tools by exact name: the only `mcp__connectors…` allow rules that stay. The
     * computer's read and act tools by exact name while a Computer is on (the host gates the acts),
     * or one was turned off (its running session's calls answer "off"); never preview_confirm.
     */
    allow: unique([
      ...(connectorRules.allow ?? []).filter((rule) => CONNECTOR_ALLOW_RULE.test(rule)),
      ...(computerAllowed ? (computerRules.allow ?? []).filter((rule) => COMPUTER_ALLOW_RULE.test(rule) && !CONFIRM_RULES.includes(rule) && !(computerRules.ask ?? []).includes(rule)) : []),
      // The desktop tools a Bot's grant gives it, by exact name (the wrapper and the driver's manifest gate each call).
      ...(desktopOn ? (desktopRules.allow ?? []).filter((rule) => DESKTOP_RULE.test(rule) && !(desktopRules.deny ?? []).includes(rule)) : []),
    ]),
    /**
     * `serverCommand` allowlist entries (pin mode only): each installed Bot's connectors command
     * line and the opted-in stdio servers'; NO_STDIO_SERVER when none is left, so Claude still
     * matches stdio servers by command (and starts none) instead of falling back to names.
     */
    allowedMcpCommands: !pinMode ? [] : commandPins.length > 0 ? commandPins : [NO_STDIO_SERVER],
    /**
     * `serverUrl` allowlist entries (pin mode only): T3's own `t3-code` endpoint and the opted-in
     * remote servers'. With any, Claude matches remote servers by URL (checked on 2.1.296), so a
     * remote server named `connectors` (or `t3-code`) elsewhere does not connect.
     */
    allowedMcpUrls: pinMode ? urlPins : [],
    sandboxDenyWrite: unique([...sandboxDenyWrite, ...hostTemps.dirs]),
    sandboxDenyRead,
    /** Read-only re-allows inside the denied home: node's install prefix (sandbox.mjs botsPathReadAllowed), and what open guard groups ask for. */
    sandboxAllowRead: unique([...readAllowed, ...(guardReady ? guardAllowRead(paths) : [])]),
    /** PATH install prefixes not re-allowed (they hold or are something denied): node stays unreadable to Bot shells. */
    sandboxAllowReadSkipped: unique(readAllowSkipped),
    deniedDomains: [...LOCAL_HOSTS],
    /** ZDOTDIR, BASH_ENV and ENV for every Bot shell (shellStartupEnv). */
    shellEnv: shellStartupEnv(paths),
    enabledMcpjsonServers: ["connectors", ...(computerOn ? [COMPUTER_SERVER] : []), ...(desktopOn ? [DESKTOP_SERVER] : [])],
    /** The Bots that may use apps on this computer, pinned (desktop/enable.mjs claudeDesktopRules). */
    desktopBots: desktopOn ? unique(desktopRules.bots ?? []) : [],
    /** The Bots whose Computer is on and pinned (computer/enable.mjs claudeComputerRules). */
    computerBots: computerOn ? unique(computerRules.bots ?? []) : [],
    failIfUnavailable: options.sandbox === "required",
    // Claude's own MCP policy: a name allowlist over every non-managed source, plus
    // name denies (a deny beats every allowlist, including one a project file adds).
    allowedMcpServers: [...allowedMcp],
    deniedMcpServers: deniedMcp,
    disabledMcpjsonServers: deniedMcp,
    /** Denied names that cannot be `mcp__` permission rules (they contain `__`). */
    unsafeMcpNames: deniedMcp.filter((name) => !ruleSafe(name)),
    sandboxAvailable: sandbox.available,
    // The host's own instructions and skills stay out of Bot sessions (hostContext.mjs).
    claudeMdExcludes: hostMemoryExcludes(paths).globs,
    skillOverrides: unique(hostSkills.filter((name) => typeof name === "string" && name.length > 0 && name !== "__proto__")),
    /** Why the Agent tool is denied outright for this ensure (empty: it is not). */
    agentToolReasons: unique(agentToolReasons.filter((reason) => typeof reason === "string")),
    /** The Bot folders whose root files the sandbox write denies list literally (as of this ensure). */
    botFolders: unique(botFolders.filter(Boolean)),
    /** The T3 guard's PreToolUse entry (t3Guard/api.mjs t3GuardInstall), or null. */
    t3GuardHook: t3Guard.hook,
    /** Whether the guarded T3 tools are open (`ready`), and why not. */
    t3Guard: { ready: guardReady, problem: guardReady ? null : (t3Guard.problem ?? "not installed") },
  };
}

/** managedRules' default: no hook, every guarded tool denied. */
export const NO_T3_GUARD = Object.freeze({ hook: null, ready: false, problem: "not installed" });

/**
 * Bot folders the last ensure did not list (made straight through T3, renamed, or copied in):
 * the control API runs an ensure when the Bots listing finds one, so its root files get their
 * literal sandbox write denies before a session starts there.
 */
/** Room seats the last ensure couldn't isolate in full (a cap cut their deny plan), or null when it can't tell. */
export function seatsNotIsolated(paths) {
  const state = readState(paths.controlDir);
  const truncated = state.seatIsolation?.truncated;
  return Array.isArray(truncated) ? truncated : null;
}

export function uncoveredBotFolders(paths) {
  const listed = readState(paths.controlDir).managed?.botFolders;
  const known = new Set(Array.isArray(listed) ? listed : []);
  return [...botFolderPaths(paths), ...roomSeatFolders(paths)].filter((folder) => !known.has(folder));
}

/** The MCP server names Bots may use: t3-code, connectors and the super user's opt-ins. */
export function allowedMcpServerNames(options = DEFAULT_OPTIONS) {
  return unique([...ALWAYS_ALLOWED_MCP_SERVERS, ...(options.userMcpServers ?? []).filter((name) => name !== COMPUTER_SERVER)]).filter((name) => MCP_POLICY_NAME.test(name));
}

/** `[{ serverName }]` entries ours first, then the user's own entries we did not write last time. */
function mergeServerEntries(current, previousNames, nextNames) {
  const previous = new Set(previousNames ?? []);
  const ours = nextNames.filter((name) => MCP_POLICY_NAME.test(name)).map((serverName) => ({ serverName }));
  const kept = (Array.isArray(current) ? current : []).filter(
    (entry) => validServerEntry(entry) && !(Object.keys(entry).length === 1 && typeof entry.serverName === "string" && previous.has(entry.serverName)),
  );
  const seen = new Set();
  return [...ours, ...kept].filter((entry) => {
    const key = JSON.stringify(entry);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * A `deniedMcpServers` entry Claude accepts: exactly one of serverName (its regex),
 * serverCommand (non-empty string array) or serverUrl (string). Claude drops the WHOLE
 * settings file over one bad value, so anything else is not kept.
 */
function validServerEntry(entry) {
  if (!isRecord(entry) || Object.keys(entry).length !== 1) return false;
  if (entry.serverName !== undefined) return typeof entry.serverName === "string" && MCP_POLICY_NAME.test(entry.serverName);
  if (entry.serverCommand !== undefined) return Array.isArray(entry.serverCommand) && entry.serverCommand.length > 0 && entry.serverCommand.every((part) => typeof part === "string");
  if (entry.serverUrl !== undefined) return typeof entry.serverUrl === "string";
  return false;
}

/** Our entries first, then whatever else is there that we did not write last time. */
function mergeList(current, previousManaged, nextManaged) {
  const previous = new Set(previousManaged ?? []);
  const kept = (Array.isArray(current) ? current : []).filter((entry) => typeof entry === "string" && !previous.has(entry));
  return unique([...nextManaged, ...kept]);
}

/**
 * `skillOverrides`: `"off"` for each host skill we hide, then the user's own entries for other
 * names (a value Claude does not accept would void the whole file, so those are not kept).
 */
function mergeSkillOverrides(current, previousNames, nextNames) {
  const previous = new Set(Array.isArray(previousNames) ? previousNames : []);
  const ours = new Set(nextNames);
  const merged = {};
  for (const name of nextNames) merged[name] = "off";
  for (const [name, value] of Object.entries(isRecord(current) ? current : {})) {
    if (ours.has(name) || previous.has(name) || name === "__proto__" || !SKILL_OVERRIDE_VALUES.includes(value)) continue;
    merged[name] = value;
  }
  return merged;
}

/**
 * The settings object to write: `existing` (the file as found, or null),
 * `previous` (what we managed last time), `rules` from managedRules().
 */
export function buildBotsSettings(existing, previous, rules) {
  const settings = isRecord(existing) ? structuredClone(existing) : {};
  const prev = isRecord(previous) ? previous : {};
  const permissions = isRecord(settings.permissions) ? settings.permissions : {};
  permissions.deny = mergeList(permissions.deny, prev.deny, rules.deny);
  permissions.ask = mergeList(permissions.ask, prev.ask, rules.ask);
  if (permissions.allow !== undefined && !Array.isArray(permissions.allow)) delete permissions.allow;
  // Connector allow rules are ours alone: only the installed Bots' read tools, by exact name.
  // Anything else on the connectors servers (a hand-added send, `mcp__connectors__*`, the
  // unattended key) would let a non-read call run without a card, so it is dropped.
  // The same for the computer's tools: only ours (never preview_confirm, never a wildcard).
  const ownAllow = new Set(rules.allow ?? []);
  const allow = mergeList(
    (Array.isArray(permissions.allow) ? permissions.allow : []).filter((entry) => typeof entry !== "string" || !(CONNECTOR_ALLOW.test(entry) || COMPUTER_ALLOW.test(entry) || DESKTOP_ALLOW.test(entry)) || ownAllow.has(entry)),
    prev.allow,
    rules.allow ?? [],
  );
  if (allow.length > 0 || permissions.allow !== undefined) permissions.allow = allow;
  permissions.defaultMode = "default";
  permissions.disableBypassPermissionsMode = "disable";
  permissions.disableAutoMode = "disable";
  permissions.blockReadsOutsideWorkingDirectories = true;
  settings.permissions = permissions;
  // Both spellings Claude accepts for disabling auto mode.
  settings.disableAutoMode = "disable";
  // Our environment variables win; the user's (and a wrapper's, e.g. AWS_REGION) stay.
  settings.env = { ...(isRecord(settings.env) ? settings.env : {}), ...MANAGED_ENV, ...(isRecord(rules.shellEnv) ? rules.shellEnv : {}) };
  // Models (real-Claude QA RC-03/RC-16): T3 names every Bot thread's model, so no default `model`
  // (a wrapper may seed the priciest, Opus 5.5 1M) and no `fallbackModel` (an overloaded Haiku would
  // move to Opus without saying so). The host's `modelOverrides` (Bedrock ids) stay: they are what
  // makes the models resolve, and `models` in GET /v1/bots-provider lists them for the pickers.
  // The output style is Claude's default: a wrapper's "Concise" reached every Bot.
  delete settings.model;
  delete settings.fallbackModel;
  settings.outputStyle = BOTS_OUTPUT_STYLE;
  delete settings.skipDangerousModePermissionPrompt;
  delete settings.enableAllProjectMcpServers;
  settings.enabledMcpjsonServers = mergeList(settings.enabledMcpjsonServers, prev.enabledMcpjsonServers, rules.enabledMcpjsonServers);
  // Required: exactly our allowlist (opt-ins go through the options API, never a hand edit).
  // Fail-closed: Claude refuses every server not named here, whatever source adds it. With a
  // `serverCommand` entry, Claude matches every stdio server by its exact command line instead
  // of its name (checked on 2.1.296): only the commands listed start. Likewise a `serverUrl`
  // entry makes Claude match remote servers by URL: T3's `t3-code` (http) is listed, so it stays.
  settings.allowedMcpServers = [
    ...rules.allowedMcpServers.map((serverName) => ({ serverName })),
    ...(rules.allowedMcpCommands ?? []).map((serverCommand) => ({ serverCommand: [...serverCommand] })),
    ...(rules.allowedMcpUrls ?? []).map((serverUrl) => ({ serverUrl })),
  ];
  settings.deniedMcpServers = mergeServerEntries(settings.deniedMcpServers, prev.deniedMcpServers, rules.deniedMcpServers);
  settings.disabledMcpjsonServers = mergeList(settings.disabledMcpjsonServers, prev.disabledMcpjsonServers, rules.disabledMcpjsonServers);
  // The host's own instructions and skills stay out of Bot sessions (hostContext.mjs): our globs
  // and "off" entries win; the user's other entries stay.
  settings.claudeMdExcludes = mergeList(settings.claudeMdExcludes, prev.claudeMdExcludes, rules.claudeMdExcludes ?? []);
  settings.skillOverrides = mergeSkillOverrides(settings.skillOverrides, prev.skillOverrides, rules.skillOverrides ?? []);
  // The T3 guard's hook (t3Guard/index.mjs): ours replaced, anyone else's PreToolUse entries and
  // other events kept. Hooks can't be turned off here: with the guard missing, its tools are denied.
  const hooks = isRecord(settings.hooks) ? settings.hooks : {};
  const preToolUse = (Array.isArray(hooks.PreToolUse) ? hooks.PreToolUse : []).filter((entry) => !isGuardHookEntry(entry));
  if (rules.t3GuardHook) preToolUse.push(structuredClone(rules.t3GuardHook));
  if (preToolUse.length > 0) hooks.PreToolUse = preToolUse;
  else delete hooks.PreToolUse;
  if (Object.keys(hooks).length > 0) settings.hooks = hooks;
  else delete settings.hooks;
  delete settings.disableAllHooks;

  const sandbox = isRecord(settings.sandbox) ? settings.sandbox : {};
  sandbox.enabled = true;
  // Required by default: without bwrap/socat Claude would otherwise run Bash unsandboxed with a warning.
  sandbox.failIfUnavailable = rules.failIfUnavailable;
  // Sandboxed Bash still asks under Supervised; no escape hatch out of the sandbox.
  sandbox.autoAllowBashIfSandboxed = false;
  sandbox.allowUnsandboxedCommands = false;
  const filesystem = isRecord(sandbox.filesystem) ? sandbox.filesystem : {};
  delete filesystem.disabled;
  filesystem.denyWrite = mergeList(filesystem.denyWrite, prev.sandboxDenyWrite, rules.sandboxDenyWrite);
  filesystem.denyRead = mergeList(filesystem.denyRead, prev.sandboxDenyRead, rules.sandboxDenyRead);
  const allowRead = mergeList(filesystem.allowRead, prev.sandboxAllowRead, rules.sandboxAllowRead ?? []);
  if (allowRead.length > 0 || filesystem.allowRead !== undefined) filesystem.allowRead = allowRead;
  sandbox.filesystem = filesystem;
  const network = isRecord(sandbox.network) ? sandbox.network : {};
  network.deniedDomains = mergeList(network.deniedDomains, prev.deniedDomains, rules.deniedDomains);
  network.allowLocalBinding = false;
  sandbox.network = network;
  settings.sandbox = sandbox;
  return settings;
}

/**
 * `{ value, invalid, raw?, problem? }`: an unreadable file (a planted symlink, a FIFO, over
 * MAX_SETTINGS_BYTES) is reported as `problem` instead of thrown, so a Bot cannot brick
 * `ensure` (and with it the policy) by growing or replacing one of these files.
 */
function readJson(root, segments, { allowDot = false } = {}) {
  let raw;
  try {
    raw = readManaged(root, segments, { maxBytes: MAX_SETTINGS_BYTES, allowDot });
  } catch (error) {
    if (!(error instanceof GuardError)) throw error;
    return { value: null, invalid: false, problem: `${segments.join("/")}: ${error.message}` };
  }
  if (raw === null) return { value: null, invalid: false };
  try {
    return { value: JSON.parse(raw.toString("utf8")), invalid: false };
  } catch {
    return { value: null, invalid: true, raw };
  }
}

/** What the last ensure paused or did not pin: `{ suspended, mismatched }` (Bot ids). */
export function connectorEnsureState(paths) {
  const state = readState(paths.controlDir);
  const list = (value) => (Array.isArray(value) ? value.filter((id) => typeof id === "string") : []);
  return { suspended: list(state.connectorsSuspended), mismatched: list(state.connectorsMismatched), aboveCap: list(state.connectorsAboveCap) };
}

/** The launcher's own state; unreadable or invalid means empty (the policy is rebuilt from paths and options, fail-closed). */
function readState(controlDir) {
  const file = readJson(controlDir, [STATE_FILE]);
  if (isRecord(file.value)) return file.value;
  const problem = file.problem ?? (file.invalid ? `${STATE_FILE}: not valid JSON` : null);
  return { askRules: [], managed: {}, seenMcpServers: [], lastScrub: null, mcpAudit: null, ...(problem ? { problem } : {}) };
}

export function validateAskRules(rules) {
  if (!Array.isArray(rules) || rules.length > MAX_ASK_RULES) throw new GuardError(400, `rules must be an array of at most ${MAX_ASK_RULES}`);
  for (const rule of rules) {
    if (typeof rule !== "string" || !ASK_RULE.test(rule)) throw new GuardError(400, `not a connector tool rule: ${String(rule).slice(0, 80)}`);
  }
  return unique(rules);
}

/** The super-user options (sandbox opt-out, opted-in user MCP servers), defaults when unset. */
export function readOptions(controlDir) {
  // Unreadable options fall back to the defaults (sandbox required, no opt-ins): fail-closed.
  const stored = readJson(controlDir, [OPTIONS_FILE]).value;
  if (!isRecord(stored)) return { ...DEFAULT_OPTIONS };
  return {
    version: 1,
    sandbox: stored.sandbox === "optional" ? "optional" : "required",
    userMcpServers: Array.isArray(stored.userMcpServers)
      ? unique(stored.userMcpServers.filter((name) => typeof name === "string" && MCP_POLICY_NAME.test(name)))
      : [],
    unsandboxedConnectors: stored.unsandboxedConnectors === true,
  };
}

export function validateOptions(patch, current) {
  if (!isRecord(patch)) throw new GuardError(400, "options must be an object");
  const next = { ...current };
  if (patch.sandbox !== undefined) {
    if (patch.sandbox !== "required" && patch.sandbox !== "optional") throw new GuardError(400, 'sandbox must be "required" or "optional"');
    next.sandbox = patch.sandbox;
  }
  if (patch.userMcpServers !== undefined) {
    if (!Array.isArray(patch.userMcpServers) || patch.userMcpServers.length > 64) throw new GuardError(400, "userMcpServers must be an array of at most 64 names");
    // Claude's allowlist accepts only letters, digits, `_` and `-` in a name; any other opt-in could never connect.
    for (const name of patch.userMcpServers) {
      if (typeof name !== "string" || !MCP_POLICY_NAME.test(name)) throw new GuardError(400, `invalid MCP server name ${String(name).slice(0, 64)}`);
      if (name === COMPUTER_SERVER) throw new GuardError(400, `"${COMPUTER_SERVER}" is the Bots' own browser; turn it on per Bot instead`);
      if (name === DESKTOP_SERVER) throw new GuardError(400, `"${DESKTOP_SERVER}" is apps on this computer; it is given per Bot instead`);
    }
    next.userMcpServers = unique(patch.userMcpServers);
  }
  if (patch.unsandboxedConnectors !== undefined) {
    if (typeof patch.unsandboxedConnectors !== "boolean") throw new GuardError(400, "unsandboxedConnectors must be true or false");
    // Its own confirm: a generic options save (e.g. the sandbox opt-out) never turns this on.
    if (patch.unsandboxedConnectors && patch.confirm !== UNSANDBOXED_CONNECTORS_CONFIRM) {
      throw new GuardError(409, `${UNSANDBOXED_CONNECTORS_WARNING} To allow it anyway, send confirm: "${UNSANDBOXED_CONNECTORS_CONFIRM}".`, "confirm_required");
    }
    next.unsandboxedConnectors = patch.unsandboxedConnectors;
  }
  return next;
}

/**
 * Removes MCP servers Bots may not inherit from the config dir's .claude.json (user scope,
 * and local scope under `projects`): everything but `keep` (the super user's opt-ins; an
 * entry named t3-code or connectors there is an impostor). Returns what it found and removed.
 */
export function scrubUserMcpServers(configDir, keep) {
  const file = readJson(configDir, [CLAUDE_STATE_FILE], { allowDot: true });
  if (file.problem) throw new GuardError(409, file.problem);
  if (!isRecord(file.value)) return { found: [], removed: [] };
  const state = file.value;
  const found = [];
  const removed = [];
  const scrub = (holder) => {
    if (!isRecord(holder?.mcpServers)) return;
    for (const name of Object.keys(holder.mcpServers)) {
      found.push(name);
      if (!keep.has(name)) {
        delete holder.mcpServers[name];
        removed.push(name);
      }
    }
  };
  scrub(state);
  if (isRecord(state.projects)) for (const project of Object.values(state.projects)) scrub(project);
  if (removed.length > 0) writeManaged(configDir, [CLAUDE_STATE_FILE], `${JSON.stringify(state, null, 2)}\n`, { allowDot: true });
  else chmodManaged(configDir, [CLAUDE_STATE_FILE], 0o600, { allowDot: true });
  return { found: unique(found), removed: unique(removed) };
}

/** Names a transcript shows Claude admitted (`called` alone is the model's say-so and is ignored). */
const admittedNames = (sessions) =>
  sessions.flatMap(({ servers }) => [...servers].filter(([, signals]) => [...signals].some((signal) => ADMITTED_SIGNALS.has(signal))).map(([name]) => name));

/**
 * MCP server names Bot sessions actually got despite the policy, from the transcript audit:
 * `[{ name, session, signals, at }]`, newest last, capped. Each name is also learned (denied).
 */
function unexpectedEvents(previous, sessions, allowed, at) {
  const events = Array.isArray(previous) ? previous.filter((event) => isRecord(event) && typeof event.name === "string") : [];
  for (const { session, servers } of sessions) {
    for (const [name, signals] of servers) {
      if (allowed.has(name) || ![...signals].some((signal) => ADMITTED_SIGNALS.has(signal))) continue;
      events.push({ name, session, signals: [...signals].sort(), at });
    }
  }
  return events.slice(-MAX_UNEXPECTED_EVENTS);
}

/** How far back a server that reached a Bot session still counts against readiness. */
export const UNEXPECTED_WINDOW_MS = 7 * 24 * 3600 * 1000;

/** A verify run's Claude project dir (`<projects>/verify-bots-permissions-<stamp>`, scripts/verify-bots-permissions.mjs): never a Bot. */
const VERIFY_PROJECT_DIR = /-verify-bots-permissions-[^/]*$/;

/**
 * The audit's unexpected-server events that still say something about Bots now (real-Claude QA
 * RC3-06): seen in the last 7 days, not in a verify run's project dir (a leftover
 * `verify-bots-permissions-*` session is no Bot's), and with the transcript still on disk (a
 * deleted Bot's are removed with it). Any other session on claude-bots counts: a Bot outside the
 * projects root, or a thread of another project on the instance. So readiness can be green again,
 * and a live leak on a Bot is never hidden. Every event still taught its name to the deny list.
 */
export function currentUnexpected(paths, events, { nowMs = Date.now() } = {}) {
  const list = Array.isArray(events) ? events.filter((event) => isRecord(event) && typeof event.name === "string" && typeof event.session === "string") : [];
  if (list.length === 0 || typeof paths.claudeBotsDir !== "string") return [];
  const projects = path.join(paths.claudeBotsDir, "projects");
  const onDisk = (session) => {
    const segments = session.split("/");
    // The audit's own keys (`<project dir>/<session>.jsonl`, or a subagent's below it); anything else is none.
    if (segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === ".." || segment.includes("\0"))) return false;
    try {
      return fs.lstatSync(path.join(projects, ...segments)).isFile();
    } catch {
      return false;
    }
  };
  return list.filter((event) => {
    const at = Date.parse(event.at);
    if (!Number.isFinite(at) || nowMs - at > UNEXPECTED_WINDOW_MS) return false;
    return !VERIFY_PROJECT_DIR.test(event.session.split("/")[0]) && onDisk(event.session);
  });
}

/**
 * Ensures the bots config dir exists (0700, a plain directory), strips user-scope MCP
 * servers it may not inherit, learns the names of servers configured where Bot sessions
 * would pick them up (ancestor and Bot-folder `.mcp.json`, Bot-folder settings) and of any
 * that reached a session (transcript audit), and writes its settings.json (0600).
 * `askRules` replaces the managed connector ask rules; `options` patches the super-user options.
 */
export function ensureBotsSettings(paths, { askRules, options: optionsPatch, env = process.env, t3Probe, t3GuardProbe } = {}) {
  ensureRoot(paths.claudeBotsDir);
  // The saved rules' store and the handoff ledger's dir exist before any deny names them (an absent path binds no mount).
  if (typeof paths.rulesDir === "string") ensureRoot(paths.rulesDir);
  if (typeof paths.handoffsDir === "string") ensureRoot(paths.handoffsDir);
  const zdotdirProblems = typeof paths.botsZdotdir === "string" ? ensureEmptyZdotdir(paths.botsZdotdir) : [];
  // Whatever goes wrong below short of the dir itself is reported, never a reason to skip
  // writing the policy: an unreadable state, settings or .claude.json must not leave Bots
  // without their allowlist.
  const problems = [...zdotdirProblems];
  const state = readState(paths.controlDir);
  if (state.problem) problems.push(`launcher state reset (${state.problem})`);
  let options = readOptions(paths.controlDir);
  const optionsFile = readJson(paths.controlDir, [OPTIONS_FILE]);
  if (optionsFile.problem) problems.push(`options at their defaults (${optionsFile.problem})`);
  if (optionsPatch !== undefined) {
    options = validateOptions(optionsPatch, options);
    writeManaged(paths.controlDir, [OPTIONS_FILE], `${JSON.stringify(options, null, 2)}\n`);
  }
  const nextAsk =
    askRules === undefined ? (Array.isArray(state.askRules) ? state.askRules.filter((rule) => ASK_RULE.test(rule)) : []) : validateAskRules(askRules);
  // `computer` counts as allowed here (the Bot folders' own entries are the launcher's); the
  // settings allowlist names it only while a Computer is on (managedRules).
  const allowed = new Set([...allowedMcpServerNames(options), COMPUTER_SERVER, DESKTOP_SERVER]);
  let scrubbed = { found: [], removed: [] };
  try {
    scrubbed = scrubUserMcpServers(paths.claudeBotsDir, new Set(options.userMcpServers));
  } catch (error) {
    problems.push(`${CLAUDE_STATE_FILE} not scrubbed (${error.message}); the allowlist still applies`);
  }
  const discovered = discoverConfiguredMcpServers({ projectsDirs: [paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings), allowed, top: paths.ancestorsTop ?? null });
  const previousAudit = isRecord(state.mcpAudit) ? state.mcpAudit : {};
  const audit = auditSessions(paths.claudeBotsDir, isRecord(previousAudit.cursor) ? previousAudit.cursor : {}, {
    doneBefore: Number.isFinite(previousAudit.doneBefore) ? previousAudit.doneBefore : 0,
  });
  const now = new Date().toISOString();
  const mcpAudit = {
    cursor: audit.cursor,
    doneBefore: audit.doneBefore,
    unexpected: unexpectedEvents(previousAudit.unexpected, audit.sessions, allowed, now),
    configured: discovered.sources,
    widening: discovered.widening,
    at: now,
  };
  // Two capped lists, so names a Bot makes up cannot grow the state without bound and host
  // config cannot push out what really connected: admitted names (earlier ones first) come
  // ahead of everything; then what the host configures right now (re-learned on every
  // ensure), then names seen before. The injected seeds are denied regardless (managedRules).
  // Opted-in names stay learned (an opt-out denies them again); t3-code, connectors and computer never can be denied.
  const validName = (name) => typeof name === "string" && MCP_SERVER_NAME.test(name) && !RESERVED_MCP_SERVERS.includes(name);
  const admittedAll = unique([...(Array.isArray(state.admittedMcpServers) ? state.admittedMcpServers : []), ...admittedNames(audit.sessions)]).filter(validName);
  if (admittedAll.length > MAX_ADMITTED_MCP_SERVERS) {
    problems.push(`${admittedAll.length - MAX_ADMITTED_MCP_SERVERS} admitted MCP server names over the cap of ${MAX_ADMITTED_MCP_SERVERS} not kept`);
  }
  const admittedMcpServers = admittedAll.slice(0, MAX_ADMITTED_MCP_SERVERS);
  const admittedSet = new Set(admittedMcpServers);
  const seenAll = unique([...scrubbed.found, ...discovered.names, ...(Array.isArray(state.seenMcpServers) ? state.seenMcpServers : [])]).filter(
    (name) => validName(name) && !admittedSet.has(name),
  );
  if (seenAll.length > MAX_SEEN_MCP_SERVERS) problems.push(`${seenAll.length - MAX_SEEN_MCP_SERVERS} learned MCP server names over the cap of ${MAX_SEEN_MCP_SERVERS} not kept`);
  const seenMcpServers = seenAll.slice(0, MAX_SEEN_MCP_SERVERS);
  const sandbox = botsSandboxSupport(paths, { env });
  const policy = connectorSandboxPolicy(paths, { env, options });
  // The connectors audit's chain heads, as of now (auditChain.mjs): a later edit shows as altered.
  try {
    recordAuditHeads(paths);
  } catch (error) {
    problems.push(`connector audit heads not recorded (${error.message})`);
  }
  if (policy.escapes.length > 0) {
    problems.push(`settings.json keeps ${policy.escapes.join(", ")}: what they cover runs outside the sandbox, so connector grants that write, send or delete count as unsandboxed (kept as you set them)`);
  }
  // Where T3 listens (the t3-code URL pin): recorded by `openbots start`, and probed by the server
  // routes that ensure (probeT3); sync callers (t3Probe undefined) reuse the last probe; null: not
  // probed this time (the launcher's own start, T3 still booting), so no earlier verdict is kept.
  const endpoints = readEndpoints(paths);
  const lastProbe = t3Probe === undefined ? (isRecord(state.t3Probe) ? state.t3Probe : null) : t3Probe;
  problems.push(...endpointProblems(endpoints, lastProbe));
  // Recomputed from disk on every ensure, never stored: what every installed Bot's bundle needs,
  // each Bot's installed entry checked against its folder's .mcp.json (command, args and env),
  // acting grants paused while Bash runs unsandboxed (unless opted in).
  const installed = paths.connectorsDir
    ? installedConnectorRules(paths.connectorsDir, {
        mcpEntry: (botId) => readBotMcpJson(paths, botId).doc?.mcpServers?.connectors ?? null,
        allowNonRead: policy.nonReadAllowed,
        // Above an imported Bot's cap, or carrying a held-back app slug (appQuarantine.mjs): paused.
        aboveCeiling: (botId, apps) => ceilingViolation(importCeiling(paths, botId), apps) ?? quarantineViolation(paths, apps),
      })
    : { ask: [], allow: [], pins: [], bots: [], problems: [], mismatched: [], suspended: [], aboveCap: [], pinMode: false };
  problems.push(...installed.problems.map((problem) => `connectors: ${problem}`));
  // The Bots whose Computer is on (BotState) with their `.mcp.json` entry exactly ours: pinned.
  const computerProblem = ensureComputerRoot(paths);
  if (computerProblem !== null) problems.push(`computer state dir: ${computerProblem}`);
  const computer = claudeComputerRules(paths);
  if (computer.mismatched.length > 0) problems.push(`computer: the .mcp.json entry is missing or changed for ${computer.mismatched.join(", ")}; their browser does not start until it is turned off and on again`);
  // The Bots that may use apps on this computer, their entry exactly ours: pinned.
  const desktopProblem = ensureDesktopRoot(paths);
  if (desktopProblem !== null) problems.push(`desktop state dir: ${desktopProblem}`);
  const desktop = claudeDesktopRules(paths);
  if (desktop.mismatched.length > 0) problems.push(`desktop: the .mcp.json entry is missing or changed for ${desktop.mismatched.join(", ")}; their apps stay closed to them until it is turned off and on again`);
  const optIns = !installed.pinMode && computer.pins.length === 0 && desktop.pins.length === 0
    ? { commands: [], urls: [], unpinned: [] }
    : configuredOptInServers({ configDir: paths.claudeBotsDir, projectsDirs: [paths.projectsDir, paths.roomsDir].filter(Boolean).flatMap(spellings), names: options.userMcpServers, top: paths.ancestorsTop ?? null });
  if (optIns.unpinned.length > 0) problems.push(`opted-in MCP servers found in no config the launcher reads, so nothing is pinned for them (they cannot start while connectors are pinned): ${optIns.unpinned.join(", ")}`);
  // Host skills Bot folders would inherit (re-read on every ensure: the host adds and removes them).
  const hostSkills = discoverHostSkills(paths);
  if (hostSkills.truncated) problems.push(`more host skills than the ${hostSkills.names.length} hidden from Bots; the rest still list`);
  // Host agent definitions Bot folders would inherit: `Agent(<name>)` denies (same reasoning as the skills).
  const hostAgents = discoverHostAgents(paths);
  if (hostAgents.reasons.length > 0) {
    problems.push(`the Agent and Workflow tools are denied to Bots until this is fixed (host agents that names alone cannot deny): ${hostAgents.reasons.join("; ")}`);
  }
  const memoryExcludes = hostMemoryExcludes(paths);
  // Every Bot folder (with or without bot.json yet): literal sandbox write denies for its root
  // files, and skills or commands someone put in a `.claude` below its root turned off.
  // Room seats (roomSeats.mjs) are folders like Bot folders here: the same literal write denies,
  // the same per-folder transcript and temp denies, plus their own (R3).
  const botFolders = [...botFolderPaths(paths), ...roomSeatFolders(paths)];
  // Each Bot folder's own project settings deny it the OTHER Bots' transcripts and tool outputs (§11f)
  // and temp dirs, and start its shell in a home and temp dir of its own (§11j).
  // A Bot whose Computer was turned off (BotState computer.enabled false, not merely never on) denies its tools.
  const computerOff = new Set(
    botFolders
      .map((folder) => path.basename(folder))
      .filter((botId) => {
        try {
          return storedBotState(paths, botId)?.computer?.enabled === false;
        } catch {
          return false;
        }
      }),
  );
  const folderSettings = writeBotFolderSettings(paths, botFolders, { computerOff });
  problems.push(...folderSettings.problems);
  const nestedSkills = discoverNestedBotSkills(botFolders);
  for (const { dir, names } of nestedSkills.found) problems.push(`skills or commands below a Bot folder's root (${dir}: ${names.join(", ")}): hidden from Bots`);
  // Agent definitions below the root are not loaded by Claude 2.1.296 (verify:bots-offline (t)); reported in case a newer one does.
  for (const { dir, names } of nestedSkills.agents) problems.push(`agent definitions below a Bot folder's root (${dir}: ${names.join(", ")}): not loaded by Claude 2.1.296 (verify:bots-offline (t)), reported in case a newer one reads them`);
  if (nestedSkills.truncated) problems.push("Bot folders too large to scan for nested skills in full");
  // The Bots' PATH (built, never copied; sandbox.mjs): its non-system dirs are write-denied.
  const builtPath = botsPath({ env, toolsBin: sandboxToolsBin(paths) });
  problems.push(...builtPath.problems, ...builtPath.toolsProblems.map((problem) => `sandbox tools changed: ${problem}`));
  if (memoryExcludes.unsafe.length > 0) problems.push(`host instructions above Bot folders not excluded (glob syntax in the path): ${memoryExcludes.unsafe.join(", ")}`);
  // The T3 guard (t3Guard/index.mjs): its hook whenever it can be installed; its tools only once the
  // probe of exactly that command passed (the server probes after it listens: t3GuardProbe; sync
  // callers reuse the last one; null: not probed this time, so no earlier verdict is kept).
  const guardInstall = t3GuardInstall(paths);
  const lastGuardProbe = t3GuardProbe === undefined ? (isRecord(state.t3GuardProbe) ? state.t3GuardProbe : null) : t3GuardProbe;
  const guardCommand = guardInstall.hook?.hooks[0].command ?? null;
  const guardProblem =
    guardInstall.problem ??
    folderHooksProblem(botFolders) ??
    (lastGuardProbe === null ? "not checked yet" : lastGuardProbe.command !== guardCommand ? "the hook changed since its last check" : lastGuardProbe.ok === true ? null : `its check failed (${lastGuardProbe.detail ?? "no answer"})`);
  if (guardProblem !== null && GUARDED_TOOL_NAMES.length > 0) problems.push(`Tool guard missing (${guardProblem}): ${GUARDED_TOOL_NAMES.join(", ")} stay denied to Bots`);
  const rules = managedRules(paths, {
    askRules: nextAsk,
    options,
    seenMcpServers: [...admittedMcpServers, ...seenMcpServers],
    sandbox,
    connectorRules: installed,
    computerRules: computer,
    desktopRules: desktop,
    optInCommands: optIns.commands,
    optInUrls: optIns.urls,
    t3Mcp: t3McpUrl(endpoints),
    executorPaths: executorDenyPaths(paths, { dev: paths.dev === true }),
    hostSkills: [...hostSkills.names, ...nestedSkills.names],
    hostAgents: hostAgents.names,
    agentToolReasons: hostAgents.reasons,
    pathWriteDenied: botsPathWriteDenied(builtPath),
    pathReadAllowed: botsPathReadAllowed(builtPath),
    botFolders,
    t3Guard: { hook: guardInstall.hook, ready: guardProblem === null, problem: guardProblem },
  });
  for (const dir of rules.sandboxAllowReadSkipped) problems.push(`node at ${dir} stays unreadable to Bot shells (its install folder holds or is something Bots must not read): install node outside the home`);
  if (rules.unsafeMcpNames.length > 0) problems.push(`MCP server names with "__" denied by name only (no mcp__ rule): ${rules.unsafeMcpNames.join(", ")}`);
  const existing = readJson(paths.claudeBotsDir, [SETTINGS_FILE]);
  if (existing.problem) problems.push(`settings.json rewritten from scratch (${existing.problem})`);
  if (existing.invalid) {
    // Keep the unreadable file for the user instead of silently dropping their edits.
    writeManaged(paths.claudeBotsDir, [`${SETTINGS_FILE}.invalid`], existing.raw, { mode: 0o600 });
  }
  const base = isRecord(existing.value) ? structuredClone(existing.value) : null;
  const droppedSettings = dropInvalidPreservedSettings(base).map((drop) => ({ ...drop, at: now }));
  for (const { key, expected } of droppedSettings) {
    problems.push(`settings.json ${key} dropped permanently: it was not ${expected}, and Claude ignores the whole file over one invalid value; nothing re-adds it, restore a valid value by hand if it is needed`);
  }
  // Drops are permanent, so they stay visible after this ensure's problems are replaced.
  const droppedHistory = [...(Array.isArray(state.droppedSettings) ? state.droppedSettings.filter(isRecord) : []), ...droppedSettings].slice(
    -MAX_DROPPED_SETTINGS_HISTORY,
  );
  const settings = buildBotsSettings(base, state.managed, rules);
  // Written fresh, so 0600 again even if a wrapper rewrote it 0644.
  writeManaged(paths.claudeBotsDir, [SETTINGS_FILE], `${JSON.stringify(settings, null, 2)}\n`, { mode: 0o600 });
  const lastScrub = { removed: scrubbed.removed, at: now };
  writeManaged(
    paths.controlDir,
    [STATE_FILE],
    `${JSON.stringify(
      {
        askRules: nextAsk,
        managed: rules,
        connectorBots: installed.bots,
        connectorsSuspended: installed.suspended,
        connectorsMismatched: installed.mismatched,
        connectorsAboveCap: installed.aboveCap,
        computerMismatched: computer.mismatched,
        admittedMcpServers,
        seenMcpServers,
        lastScrub,
        mcpAudit,
        droppedSettings: droppedHistory,
        t3Probe: lastProbe,
        t3GuardProbe: lastGuardProbe,
        // Some Bots' temp dirs readable to other Bots (over the per-Bot cap): readiness says so plainly.
        tempIsolation: { cap: MAX_DENIED_TEMP_DIRS, notDenied: folderSettings.tempNotDenied ?? 0, at: now },
        // Room seats whose deny plans a cap cut (Fable rooms r1 change 5): the room host won't wake them.
        seatIsolation: { truncated: folderSettings.seatsTruncated ?? [], at: now },
        lastEnsure: { problems, at: now },
      },
      null,
      2,
    )}\n`,
    { mode: 0o600 },
  );
  return botsProviderInfo(paths, { env });
}

/** A fixed name in the dir exists (plain lstat: never a read, never following a link). */
function fileExists(dir, name) {
  try {
    fs.lstatSync(path.join(dir, name));
    return true;
  } catch {
    return false;
  }
}

/** Top-level settings keys in the dir that this launcher does not manage (e.g. a wrapper's statusLine). */
const MANAGED_KEYS = new Set([
  "permissions",
  "disableAutoMode",
  "enabledMcpjsonServers",
  "allowedMcpServers",
  "deniedMcpServers",
  "disabledMcpjsonServers",
  "sandbox",
  "claudeMdExcludes",
  "skillOverrides",
  // Owned since real-Claude QA RC-01/RC-03: our env entries win, no default or fallback model, the default output style.
  "env",
  // The T3 guard's PreToolUse entry (others' entries kept), and hooks never turned off.
  "hooks",
  "disableAllHooks",
  "model",
  "fallbackModel",
  "outputStyle",
]);

/**
 * What bot-web shows about the bots dir. Whether the instance is logged in is T3's call
 * (its provider auth status: a /login, an API key or inherited Bedrock all count), so this
 * only reports whether a credentials file exists, never reading it.
 */
/** `CLAUDE_CODE_USE_BEDROCK` turned on in any of these env objects (the launcher's, the bots settings' `env`, the instance's). */
export function usesBedrock(envs) {
  return envs.some((env) => isRecord(env) && typeof env.CLAUDE_CODE_USE_BEDROCK === "string" && /^(1|true|yes|on)$/i.test(env.CLAUDE_CODE_USE_BEDROCK.trim()));
}

/** Whether the last recorded check of T3's address failed (so a GET may look again). */
export function lastProbeFailed(paths) {
  try {
    const probe = readState(paths.controlDir).t3Probe;
    return isRecord(probe) && probe.ok === false;
  } catch {
    return false;
  }
}

export function botsProviderInfo(paths, { env = process.env } = {}) {
  ensureRoot(paths.controlDir);
  const present = fs.existsSync(paths.claudeBotsDir);
  if (present) ensureRoot(paths.claudeBotsDir); // refuses a planted symlink
  const state = readState(paths.controlDir);
  const options = readOptions(paths.controlDir);
  const settings = present ? readJson(paths.claudeBotsDir, [SETTINGS_FILE]) : { value: null };
  const t3Settings = paths.t3SettingsFile ? readT3Settings(paths.t3SettingsFile) : null;
  const sandbox = botsSandboxSupport(paths, { env });
  const audit = isRecord(state.mcpAudit) ? state.mcpAudit : {};
  const list = (value) => (Array.isArray(value) ? value : []);
  const unmanaged = isRecord(settings.value) ? Object.keys(settings.value).filter((key) => !MANAGED_KEYS.has(key)) : [];
  const providerEnvironment = botsProviderEnvironment({ env, toolsBin: sandboxToolsBin(paths), home: paths.homes?.[0], serverHome: paths.serverHome, botTmp: paths.botTmpDir });
  return {
    instanceId: BOTS_INSTANCE_ID,
    configDir: paths.claudeBotsDir,
    settingsPath: path.join(paths.claudeBotsDir, SETTINGS_FILE),
    settingsPresent: settings.value !== null,
    credentialsFile: present && fileExists(paths.claudeBotsDir, ".credentials.json"),
    /** The owner's own Claude Code sign-in is the Bots' (sandbox.mjs ownerLoginStore): plain `claude`, then /login. */
    loginCommand: "claude",
    managedAskRules: Array.isArray(state.askRules) ? state.askRules : [],
    /** The T3 guard (t3Guard/index.mjs): `ok` while its tools are open to Bots, else `missing` (`t3GuardProblem` says why). */
    t3Guard: state.managed?.t3Guard?.ready === true ? "ok" : "missing",
    t3GuardProblem: state.managed?.t3Guard?.ready === true ? null : (state.managed?.t3Guard?.problem ?? "not installed"),
    /** The installed Bots' connector rules, as the last ensure wrote them (grants.mjs). */
    connectorRules: {
      bots: list(state.connectorBots),
      ask: list(state.managed?.ask).filter((rule) => rule.startsWith("mcp__connectors__")),
      allow: list(state.managed?.allow).filter((rule) => rule.startsWith("mcp__connectors__")),
      /** Bots whose acting grant is paused: Bash runs unsandboxed and there is no opt-in. */
      suspended: list(state.connectorsSuspended),
      /** Bots whose folder's .mcp.json entry is not the installed one (not pinned, does not start). */
      mismatched: list(state.connectorsMismatched),
      /** Imported Bots whose installed grant is above what their spec allows now (paused). */
      aboveCap: list(state.connectorsAboveCap),
    },
    /** The Bots' browsers, as the last ensure wrote the rules: pinned Bots, their allow/ask rules, Bots on but not pinned. */
    computerRules: {
      bots: list(state.managed?.computerBots),
      allow: list(state.managed?.allow).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)),
      ask: list(state.managed?.ask).filter((rule) => COMPUTER_ALLOW_RULE.test(rule)),
      mismatched: list(state.computerMismatched),
    },
    /** Whether connector grants may write, send or delete now (the sandbox, or the opt-in). */
    connectors: (() => {
      const policy = connectorSandboxPolicy(paths, { env, options });
      return { nonReadAllowed: policy.nonReadAllowed, sandboxed: policy.sandboxed, unsandboxedOptIn: policy.unsandboxedOptIn, available: policy.available, required: policy.required, escapes: policy.escapes, warning: UNSANDBOXED_CONNECTORS_WARNING, confirm: UNSANDBOXED_CONNECTORS_CONFIRM };
    })(),
    options,
    sandbox: {
      available: sandbox.available,
      missing: sandbox.missing,
      /** What works but should change: a bwrap older than 0.12.0 (sandbox.mjs BWRAP_MIN_VERSION). */
      warnings: sandbox.warnings ?? [],
      required: options.sandbox === "required",
      /** Where Bot sessions find bwrap and socat (null: not found), and the launcher's tools dir when it is on their PATH. */
      binaries: sandbox.binaries,
      toolsBin: sandbox.toolsBin,
      /** The one step that makes it work here, when that is AppArmor's user-namespace rule (sandbox.mjs sandboxFix), else null. */
      fix: sandbox.fix ?? null,
    },
    /**
     * The claude-bots T3 instance `environment` the launcher manages (the adapter's
     * ensureProviderInstance sets it): the Bots' built `PATH` (sandbox.mjs botsPath: the checked
     * tools/bin, root-owned system dirs, node's bin and the dir of the server's `claude`; never
     * the rest of this process's PATH), with the dedicated `$HOME` the pointers to the user's
     * AWS profiles and tools (sandbox.mjs homePointers), `$OPEN_BOTS_PROVIDER_ENV`, and `TMPDIR` and
     * `CLAUDE_CODE_TMPDIR` set to the Bots' temp root (FOUNDATION §11j); refreshed
     * whenever bot-web sets the instance up again, and by the launcher at every start.
     */
    providerEnvironment,
    /** Whether the Bots sign in through inherited Amazon Bedrock (`usesBedrock`): readiness names Bedrock only then. */
    bedrock: usesBedrock([env, isRecord(settings.value) ? settings.value.env : null, Object.fromEntries(providerEnvironment.map((entry) => [entry.name, entry.value]))]),
    /**
     * A dev launcher's `--with-claude` (claude-bots on), null in prod or when not known. False: the
     * launcher keeps claude-bots off (Bots run on the fake agent, titles go nowhere), and bot-web's
     * Set up registers the instance off instead of turning it on (real-Claude QA RC2-03).
     */
    devWithClaude: typeof paths.devWithClaude === "boolean" ? paths.devWithClaude : null,
    /** A dev launcher's QA instances whose cards get "Always allow" offers too (OPEN_BOTS_DEV_FAKE_RULE_OFFERS); [] in prod. */
    devRuleOfferInstances: Array.isArray(paths.devRuleOfferInstances) ? paths.devRuleOfferInstances : [],
    /** A dev launcher's QA instances bot-web offers Tidy up on (OPEN_BOTS_DEV_FAKE_COMPACT); [] in prod. */
    devCompactInstances: Array.isArray(paths.devCompactInstances) ? paths.devCompactInstances : [],
    /**
     * Whether every Bot's temp dir (task outputs, shell home) is denied to every other Bot's shell,
     * as of the last ensure: `notDenied` > 0 when there are more than `cap` of them, and a Bot is
     * denied only `cap` (botFolderSettings.mjs MAX_DENIED_TEMP_DIRS, FOUNDATION §11j).
     */
    tempIsolation: {
      cap: MAX_DENIED_TEMP_DIRS,
      notDenied: isRecord(state.tempIsolation) && Number.isInteger(state.tempIsolation.notDenied) ? state.tempIsolation.notDenied : 0,
    },
    /**
     * Saved approval rules that answer nothing right now (rules.mjs `usableRules`: a store that is
     * not a regular 0600 file or does not parse, an audit that does not verify): readiness names
     * each Bot and why (step 3 review).
     */
    savedRules: { broken: brokenRuleStores(paths) },
    /**
     * The `$HOME` OpenBots' T3 and every Bot session run with: `dedicated` (`<state>/home`), or the
     * user's own (`OPEN_BOTS_DEDICATED_HOME=0`).
     */
    serverHome: { path: paths.serverHome ?? null, dedicated: paths.dedicatedHome === true },
    /** Host instructions and skills kept out of Bot sessions, as the last ensure wrote them (hostContext.mjs). */
    hostContext: {
      claudeMdExcludes: list(state.managed?.claudeMdExcludes).length,
      hiddenSkills: list(state.managed?.skillOverrides).length,
      /** Host agent definitions denied (`Agent(<name>)`). */
      hiddenAgents: list(state.managed?.deny).filter((rule) => /^Agent\(/.test(rule)).length,
      /** `denied` (the Agent and Workflow tools, with `agentToolReasons`) when the host's agents cannot all be denied by name; restored by the next ensure when they can. */
      agentTool: list(state.managed?.agentToolReasons).length > 0 ? "denied" : "enabled",
      agentToolReasons: list(state.managed?.agentToolReasons),
      /** `denied`: no skill (the Skill tool is off) can pre-approve tools or run hooks in a Bot session (SKILL_TOOL_DENY). */
      skillTool: list(state.managed?.deny).includes(SKILL_TOOL_DENY) ? "denied" : "enabled",
      /** `denied`: no Cron, wakeup or cross-session messaging tool (SELF_DRIVING_TOOLS). */
      selfDrivingTools: SELF_DRIVING_TOOLS.every((tool) => list(state.managed?.deny).includes(tool)) ? "denied" : "enabled",
    },
    mcpServers: {
      /** What settings.json allowlists (Claude refuses every other server). */
      allowed: allowedMcpServerNames(options),
      /** Names denied on top (learned or known to be injected). */
      denied: list(state.managed?.deniedMcpServers),
      removedLastEnsure: list(state.lastScrub?.removed),
      /** Where the host configures servers Bots would otherwise inherit, e.g. ~/.mcp.json (as of the last ensure). */
      configuredElsewhere: list(audit.configured),
      /** Bot-folder settings that widen the allowlist (their names are denied; command/url entries cannot be). */
      widening: list(audit.widening),
      /**
       * Servers a Bot session got despite the policy (transcript audit, admitted signals only):
       * should stay empty. Nothing reads it yet; bot-web's settings page shows it in F4.
       */
      unexpected: currentUnexpected(paths, list(audit.unexpected)),
      /** Denied names that cannot be `mcp__` permission rules (they contain `__`). */
      unsafeNames: list(state.managed?.unsafeMcpNames),
      /**
       * `serverCommand` pins (with any installed connectors): Claude then starts a stdio server only
       * when its exact command line is listed, so a `connectors` defined elsewhere does not start.
       */
      pinned: list(state.managed?.allowedMcpCommands),
      /** `serverUrl` pins (same condition): T3's own `t3-code` endpoint and opted-in remote servers. */
      pinnedUrls: list(state.managed?.allowedMcpUrls),
      auditedAt: typeof audit.at === "string" ? audit.at : null,
    },
    /**
     * Where T3 runs its own text generation (thread titles, git texts), from its settings.json
     * (t3Settings.mjs): the launcher pins it to the bots instance; `warning` when Bot text could
     * reach an instance OpenBots does not harden (another selection, a disabled or missing bots
     * instance, a project override).
     */
    textGeneration: textGenerationStatus(t3Settings, { models: botsModelsInfo(settings.value, { env }) }),
    /**
     * T3's agent browser: `allowed: false` (its preview tools are denied, §11e; a Bot's own browser is
     * the `computer` server), plus T3's own `enableAgentBrowserAccess` as its settings.json has it (`agentBrowserStatus`).
     */
    agentBrowser: { allowed: false, ...agentBrowserStatus(t3Settings) },
    /**
     * T3's linked environments and guest sharing, which the launcher keeps off (`pinnedSettingsStatus`): `on` lists any
     * that are on; `lastTurnedOffAt`, `lastKeys` and `turnedOffLastHour` when the supervisor last turned one back off
     * (`pinnedOffHistory`, the last day).
     */
    pinnedOff: { ...pinnedSettingsStatus(t3Settings), ...pinnedOffHistory(paths.controlDir) },
    /**
     * T3's built-in `codex` and `claudeAgent` instances (`builtInInstancesStatus`): the launcher keeps
     * them off, each on an empty home of its own, so nothing in OpenBots' T3 runs on the user's own
     * ~/.codex or ~/.claude; `warning` when T3's settings (or a project override) turned one back on.
     */
    builtInInstances: builtInInstancesStatus(t3Settings, { homes: paths.builtInHomesDir ? builtInInstanceHomes(paths.builtInHomesDir) : null }),
    /**
     * The models that resolve for Bots on this host (`restricted`: only `available`, the slugs the
     * host's `modelOverrides` map; any other is silently replaced by Claude's default). bot-web's
     * pickers offer only these.
     */
    models: botsModelsInfo(settings.value, { env }),
    unmanagedSettingsKeys: unmanaged,
    /** Unmanaged keys whose shape this launcher cannot check (an invalid value there would void the whole file). */
    unvalidatedSettingsKeys: unmanaged.filter((key) => !VALIDATED_KEYS.has(key)),
    /** What the last ensure could not do cleanly (reset state, dropped settings keys, …). */
    problems: [...(state.problem ? [`launcher state unreadable (${state.problem})`] : []), ...list(state.lastEnsure?.problems)],
    /** Every preserved settings key an ensure dropped (permanent: nothing re-adds them), last 20: `{ key, expected, at }`. */
    droppedSettings: list(state.droppedSettings),
  };
}
