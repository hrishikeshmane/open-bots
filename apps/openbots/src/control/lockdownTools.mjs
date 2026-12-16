// The tools the lock-down denies (botsRules.mjs lockdownRules, botFolderSettings.mjs folderLockdown).
// No imports: Bot folder code (botFolderSettings.mjs, which bots.mjs and the channels reach) uses it.

/**
 * Every tool a Bot session's model could call, denied by the bots settings' lock-down: written
 * instead of the full settings when those would be larger than Claude reads (botsSettingsState.mjs
 * CLAUDE_SETTINGS_MAX_BYTES). Claude takes a denied tool out of what it offers the model: the names
 * Claude 2.1.345 offered a Bot session, those it keeps behind ToolSearch, older and newer names, and
 * botsPolicy.mjs SELF_DRIVING_TOOLS and CWD_MOVING_TOOLS (test/botsSettingsBound.test.mjs holds
 * them here). verify:bots-offline (size-lock) checks a session under the lock-down is offered no
 * tool at all, so a tool a newer Claude adds fails it.
 */
export const LOCKDOWN_TOOLS = Object.freeze([
  "Bash",
  "BashOutput",
  "KillShell",
  "KillBash",
  "PowerShell",
  "Read",
  "Edit",
  "MultiEdit",
  "Write",
  "NotebookEdit",
  "NotebookRead",
  "Glob",
  "Grep",
  "LS",
  "LSP",
  "WebFetch",
  "WebSearch",
  "Agent",
  "Task",
  "TaskCreate",
  "TaskGet",
  "TaskList",
  "TaskUpdate",
  "TaskStop",
  "TaskOutput",
  "Workflow",
  "Skill",
  "SlashCommand",
  "ToolSearch",
  "TodoWrite",
  "AskUserQuestion",
  "ReportFindings",
  "ExitPlanMode",
  "EnterPlanMode",
  "Monitor",
  "DeferredToolPlaceholder",
  "CronCreate",
  "CronDelete",
  "CronList",
  "ScheduleWakeup",
  "SendMessage",
  "ListAgents",
  "ListPeers",
  "RemoteTrigger",
  "PushNotification",
  "TeamCreate",
  "TeamDelete",
  "EnterWorktree",
  "ExitWorktree",
]);
