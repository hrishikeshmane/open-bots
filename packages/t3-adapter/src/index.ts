/**
 * @open-bots/t3-adapter: the one place that knows T3's client packages.
 *
 *   const t3 = makeT3Client(host, { bots: { allowAnyProvider: import.meta.env.DEV } });  // once per app
 *   t3.servers.listAtom / connectionAtom(env) / infoAtom(env) / pair / remove / retry / setEnabled / refreshProviders
 *   t3.shell.atom(env)                        // ShellView: ProjectSummary[] + ThreadSummary[]
 *   t3.shell.archivedAtom(env) / archivedQuery(env)   // archived threads (T3 lists them apart)
 *   t3.thread.summaryAtom(env, id) / viewAtom(env, id) / chatAtom(env, id)   // ThreadChatView
 *   t3.thread.send / interrupt / resumeQueue / cancelQueued / steerQueued / respondToApproval /
 *     answerQuestion / dismissQuestion / answerSecret / loadEarlier / getItem / setModel /
 *     setRuntimeMode / markVisited
 *   t3.files.read / write / search / list
 *   t3.routines.listAtom(env) / upsert / setEnabled / remove / runNow
 *   t3.search.messagesAtom(env, query)       // MessageSearchState: T3's cross-chat message search
 *   t3.bots.createWorkspace (+ paused routines) / update / remove / ensureProviderInstance / supervise / providerStatusAtom(env) /
 *     restartIdleSession (a quiet thread's next turn starts a new session: persona and memory reload)
 *   t3.usage.planAtom(env) / summaryAtom(env, { sinceDay, untilDay, timeZone }) / threadAtom(env, thread) / historyAtom(env, thread, cursor, since)
 *   t3.computer.framePainter(canvas)        // paints a Bot's screen frames (the launcher streams them)
 *   t3.access.atom(env) / revokeClient       // AccessView: every signed-in device (T3's access stream)
 *   t3.access.signedIn / revokeLink          // SignedInNow: the same as one fresh answer, and the unused links
 *   t3.voice.status / model / downloadModel / transcribe / cleanUp   // the server's speech-to-text (voice.ts)
 *   runT3Command(registry, command, input)  → CommandResult
 *
 * Everything exported is our own plain type, an effect/reactivity atom of one,
 * or a T3Command over them; T3's runtime and atoms stay internal. Feature
 * slices add a file per area here; see AGENTS.md "The T3 adapter".
 */
import "./english.ts";
export * from "./types.ts";
export { makeT3Client, type BotsOptions, type T3Client, type T3ClientOptions } from "./client.ts";
export { onIpv4, onThisComputer, type Asked, type AskFirst } from "./askFirst.ts";
export { savedServers } from "./storage.ts";
export { memoryStorage, type KeyValueStorage, type T3Host } from "./runtime.ts";
export { answeredAlready, describeError, NOT_CONNECTED_ERROR, runT3Command, sendFailure, type SendFailure, type T3Command } from "./commands.ts";
export { serverCopy } from "./copy.ts";
export { summarizeWorkSteps, type WorkStepInput } from "./workLog.ts";
export {
  CONTROL_LINK_PARAMS,
  pairingRefusal,
  pairingTargetAddresses,
  RESERVED_LOCAL_PORTS,
  reservedServerReason,
  resolveVersionSkew,
  stripPairingSecretsFromUrl,
} from "./servers.ts";
export { EMPTY_SHELL } from "./shell.ts";
export { isFakeAgentInstance } from "./botsInstance.ts";
export { DEFAULT_EFFORT_ID, effortValue, withEffort } from "./modelSelection.ts";
export { rankModelPickerSearch, type ModelPickerSearchableModel } from "./client-runtime/model-search.ts";
export { sortAccessClients, toAccessClient, type AccessClientView, type AccessDeviceKind, type AccessView, type OpenLinkView, type SignedInNow } from "./access.ts";
export { TERMINAL_RUN_STATUSES, type ThreadItemView, type ThreadQuestionView, type ThreadView } from "./threadView.ts";
export { withRunFailure, type RunFailure } from "./codexTurnFailure.ts";
export { heldEditText, type AllowEdit, type AllowEditAsk } from "./heldEdits.ts";
export { botRuntimeModeRefusal, checkApprovalDecision, checkCodexApproval, checkQuestionAnswers, redirectPlan, type ApprovalResponseInput, type RedirectPlan } from "./thread.ts";
export { EDIT_GRANT_INSTANCE_ID, EditGrants, editGrantCandidate, editGrantEnded, editGrantKey, editGrantStart, heldGrant, type EditGrant } from "./editGrant.ts";
export {
  CODEX_BOTS_INSTANCE_ID,
  CODEX_LAUNCH_ARGS,
  CODEX_SESSION_ALLOW_COMMANDS,
  CODEX_SESSION_WIDE,
  codexBotsInstanceProblem,
  codexBotsProviderInstanceConfig,
  codexDecisionRefusal,
  type CodexApprovalCheck,
  type CodexApprovalCheckResult,
  type CodexApprovalVerdict,
} from "./codexBots.ts";
export { CONNECTORS_SERVER, connectorToolOf, isConnectorTool } from "./policy.ts";
export { ROUTINE_RUNTIME_MODE } from "./routines.ts";
export { MESSAGE_SEARCH_LIMIT, MESSAGE_SEARCH_MAX_LENGTH, messageSearchQuery } from "./search.ts";
export { BOT_RUNTIME_MODE, BOTS_PROVIDER_INSTANCE_ID, botProviderRefusal, botsProviderStatus, FAKE_PROVIDER_INSTANCE_ID, isSupervised, PROVIDER_NOT_ALLOWED } from "./bots.ts";
export { planLabel, totalTokens } from "./usage.ts";
export { firedAtOfMessageId, scheduledTaskIdOfMessageId, scheduledTriggerOfMessageId } from "./scheduledRuns.ts";
export { toRoutineRuns } from "./routineRuns.ts";
export { BOT_FOLDER_FILES } from "./botsFlow.ts";
export { SESSION_RESTART_REASON, sessionRestartPlan, type SessionRestartPlan } from "./sessionRestart.ts";
export { contextWindowLabel, formatContextWindowCost, formatContextWindowPercentage, formatContextWindowTokens } from "./contextWindow.ts";
export { isResumeCompactionQuestion, keepEverythingAnswers, RESUME_COMPACTION_ANSWERS } from "./resumeCompaction.ts";
