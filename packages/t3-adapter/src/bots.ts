/**
 * Bots on T3: a Bot is a project (its folder: AGENTS.md persona, notes,
 * bot.json) plus a pinned home thread with auto-settle off, running
 * Supervised on the dedicated "bots" provider instance.
 *
 * The bots instance is a `claudeAgent` instance whose CLAUDE_CONFIG_DIR is
 * the launcher-managed `<home>/claude-bots/` (never the user's ~/.claude).
 * The launcher control API writes that directory's settings.json (deny and
 * ask rules); `ensureProviderInstance` registers the instance with T3 over
 * `server.updateSettings`. The Bots use the owner's own Claude Code sign-in
 * (the managed `CLAUDE_SECURESTORAGE_CONFIG_DIR`, botsInstance.ts).
 */
import { CODEX_BOTS_INSTANCE_ID, codexBotsInstanceEnvironment, codexBotsInstanceProblem, codexBotsProviderInstanceConfig, type CodexInstanceSettings } from "./codexBots.ts";
import {
  archiveThread,
  createProject,
  deleteProject,
  unarchiveThread,
  pinThread,
  setThreadAutoSettle,
  setThreadRuntimeMode,
  updateProject,
  updateThreadMetadata,
} from "@t3tools/client-runtime/operations";
import { request, subscribe } from "@t3tools/client-runtime/rpc";
import {
  createAtomCommandScheduler,
  createEnvironmentCommand,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommand,
} from "@t3tools/client-runtime/state/runtime";
import { CommandId, ProjectId, ProviderSessionId, ScheduledTaskId, ThreadId, type EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ORCHESTRATION_V2_WS_METHODS, type OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Atom, type AtomRegistry } from "effect/reactivity";

import {
  BOT_RUNTIME_MODE,
  BOTS_PROVIDER_INSTANCE_ID,
  botProviderRefusal,
  botsEnvironmentMatches,
  botsLaunchArgs,
  botsInstanceEnvironment,
  botsProviderInstanceConfig,
  botsProviderStatus,
  launcherEnvironmentRefusal,
} from "./botsInstance.ts";
import { failure, newId, wrapCommand, type T3Command } from "./commands.ts";
import { toT3ProviderInstance, toT3RuntimeMode } from "./modes.ts";
import { createBotFlow, removeBotFlow, updateBotFlow, type BotFlowSteps } from "./botsFlow.ts";
import { isSameCreatedThread, isThreadAlreadyExists } from "./threadCreate.ts";
import { toThreadChatView } from "./chatView.ts";

/**
 * `thread.create` that a retry can repeat (threadCreate.ts): T3 refuses an existing thread id, and
 * "it exists and it is ours" (same project and title) is success, anything else still an error.
 * Sent as the command itself: T3's own apps start a thread with its first message, so from v0.1.18
 * its client has no operation for an empty one.
 */
type CreateThreadCommand = Extract<OrchestrationV2Command, { readonly type: "thread.create" }>;
const createThreadOnce = (input: Pick<CreateThreadCommand, "commandId" | "threadId" | "projectId" | "title" | "modelSelection" | "runtimeMode" | "interactionMode" | "branch" | "worktreePath">) =>
  request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, { ...input, type: "thread.create", createdBy: "user", creationSource: "web" }).pipe(
    Effect.catchIf(
      (error) => isThreadAlreadyExists(error, input.threadId),
      (error) =>
        request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, { threadId: input.threadId }).pipe(
          Effect.flatMap((projection) => (isSameCreatedThread(projection.thread, input) ? Effect.void : Effect.fail(error))),
        ),
    ),
  );
import { toUpsertInput, withModel, withPrompt } from "./routineMapping.ts";
import { scheduledTaskIdOfMessageId } from "./scheduledRuns.ts";
import { isoOrNull } from "./time.ts";
import { SESSION_RESTART_REASON, sessionRestartPlan } from "./sessionRestart.ts";
import type { T3Runtime } from "./runtime.ts";
import type { Servers } from "./servers.ts";
import type { BotWorkspace, ChatReplyText, CommandResult, CreateBotWorkspaceInput, InstanceEnvironmentEntry, ModelRef, ProviderInstanceInput, SessionRestartResult, ThreadSummary, UpdateBotInput } from "./types.ts";
import { toModelSelection } from "./modelSelection.ts";

export {
  BOT_RUNTIME_MODE,
  BOTS_PROVIDER_INSTANCE_ID,
  botProviderRefusal,
  botsLaunchArgs,
  botsProviderInstanceConfig,
  botsProviderStatus,
  FAKE_PROVIDER_INSTANCE_ID,
  PROVIDER_NOT_ALLOWED,
} from "./botsInstance.ts";

export const isSupervised = (thread: Pick<ThreadSummary, "runtimeMode">): boolean => thread.runtimeMode === BOT_RUNTIME_MODE;

/** The instance's environment entries in the server's settings (redacted secrets keep their flag). */
function instanceEnvironment(settings: ServerSettings | null, instanceId: string): ReadonlyArray<InstanceEnvironmentEntry> {
  const existing = settings?.providerInstances[ProviderInstanceId.make(instanceId)];
  return (existing?.environment ?? []).map((entry) => ({
    name: entry.name,
    value: entry.value,
    sensitive: entry.sensitive,
    ...(entry.valueRedacted === true ? { valueRedacted: true } : {}),
  }));
}

/**
 * True when the server's settings already hold this instance, whatever its environment: its config
 * dir, on or off as asked (`enabled`; off: a dev launcher without `--with-claude`), the Bots' gate as its
 * launch args and no binary of its own: a `--settings {"disableAllHooks":true}` launch arg would turn the T3
 * guard's hook off for every Bot, and another binary bypasses the built PATH (as codex-bots: codexBotsInstanceProblem).
 */
function hasBotsInstanceConfig(settings: ServerSettings | null, instanceId: string, configDir: string, enabled: boolean): boolean {
  const existing = settings?.providerInstances[ProviderInstanceId.make(instanceId)];
  if (!existing) return false;
  const { homePath, launchArgs, binaryPath } = (existing.config ?? {}) as { homePath?: unknown; launchArgs?: unknown; binaryPath?: unknown };
  const unset = (value: unknown, ...defaults: ReadonlyArray<string>) => value === undefined || (typeof value === "string" && ["", ...defaults].includes(value.trim()));
  return (
    existing.driver === "claudeAgent" &&
    (existing.enabled !== false) === enabled &&
    homePath === configDir &&
    launchArgs === botsLaunchArgs(configDir) &&
    unset(binaryPath, "claude")
  );
}

/** True when the server's settings already hold this exact instance: its config, and the launcher's managed environment (`environment`: the Bots' built PATH). */
export function hasBotsProviderInstance(
  settings: ServerSettings | null,
  instanceId: string,
  configDir: string,
  environment: ReadonlyArray<InstanceEnvironmentEntry> = [],
  enabled = true,
): boolean {
  return hasBotsInstanceConfig(settings, instanceId, configDir, enabled) && botsEnvironmentMatches(instanceEnvironment(settings, instanceId), environment);
}

/**
 * What claude-bots' Set up registers (the ensure command's decision, pure): null when the
 * server's settings already hold exactly it, else the instance to upsert: its config dir, the
 * instance's own variables, then every name and value of the launcher's `providerEnvironment`
 * (`environment`; botsInstance.ts managedEnvironmentNames), the same instance a launcher start
 * writes (t3Settings.mjs). Nothing comes from the browser's or the user's environment. Throws on a
 * list our launcher would never send (`launcherEnvironmentRefusal`): no upsert at all. `waits` (the
 * ensure's `instanceWaits`): null too while only the environment differs, which the launcher writes
 * once the replies under way are done (a write ends them); anything else is written now.
 */
export function botsInstanceUpsert(
  settings: ServerSettings | null,
  input: { readonly instanceId: string; readonly configDir: string; readonly environment?: ReadonlyArray<InstanceEnvironmentEntry>; readonly enabled?: boolean; readonly waits?: boolean },
): ProviderInstanceInput | null {
  const managed = input.environment ?? [];
  const enabled = input.enabled !== false;
  if (hasBotsProviderInstance(settings, input.instanceId, input.configDir, managed, enabled)) return null;
  if (input.waits === true && launcherEnvironmentRefusal(managed) === null && hasBotsInstanceConfig(settings, input.instanceId, input.configDir, enabled)) return null;
  return botsProviderInstanceConfig(input.configDir, botsInstanceEnvironment(instanceEnvironment(settings, input.instanceId), managed), enabled);
}

/**
 * What codex-bots' Set up registers (pure): null and no problem when T3's entry is exactly the
 * managed one (codexBotsInstanceProblem), else why not and the hardened entry to upsert, with the
 * launcher's whole `providerEnvironment` as its managed environment (as `botsInstanceUpsert`, and
 * throws the same way; `waits` as there).
 */
export function codexInstanceUpsert(
  settings: ServerSettings | null,
  input: { readonly codexHome: string; readonly environment: ReadonlyArray<InstanceEnvironmentEntry>; readonly enabled?: boolean; readonly waits?: boolean },
): { readonly problem: string; readonly instance: ProviderInstanceInput } | null {
  const existing = settings?.providerInstances[ProviderInstanceId.make(CODEX_BOTS_INSTANCE_ID)];
  const current = instanceEnvironment(settings, CODEX_BOTS_INSTANCE_ID);
  const enabled = input.enabled !== false;
  const problem = codexBotsInstanceProblem(existing ? { ...existing, environment: current } : null, input.codexHome, input.environment, { enabled });
  if (problem === null) return null;
  // Right but for its environment, which the launcher writes after the replies under way.
  if (input.waits === true && existing && codexBotsInstanceProblem({ ...existing, environment: input.environment }, input.codexHome, input.environment, { enabled }) === null) return null;
  return { problem, instance: codexBotsProviderInstanceConfig(input.codexHome, codexBotsInstanceEnvironment(current, input.environment), enabled) };
}

export class BotWorkspaceError extends Schema.TaggedError<BotWorkspaceError>()("BotWorkspaceError", { message: Schema.String }) {}

/**
 * The server's scheduled tasks, once. T3 removed `scheduledTasks.list` (#26238); the live
 * subscription's first value is the current list, so take it and close the stream.
 */
const scheduledTasksOnce = subscribe(WS_METHODS.scheduledTasksSubscribe, {}).pipe(
  Stream.runHead,
  Effect.timeoutOption("15 seconds"),
  Effect.flatMap((head) => Effect.fromOption(Option.flatten(head))),
  Effect.catchTag("NoSuchElementError", () =>
    Effect.fail(new BotWorkspaceError({ message: "The server did not list its routines in time." })),
  ),
);

export interface BotsOptions {
  /** The provider instance Bots must run on (default claude-bots). */
  readonly instanceId?: string;
  /**
   * Dev and tests only: also allow the fake agent for Bot workspaces (never another instance:
   * `botProviderRefusal`). A function is asked on every call, for flags that arrive after
   * start-up (bot-web's /openbots.json).
   */
  readonly allowAnyProvider?: boolean | (() => boolean);
}

export function makeBots(rt: T3Runtime, servers: Servers, options: BotsOptions = {}) {
  const { atomRuntime, server, threads } = rt.core;
  const scheduler = createAtomCommandScheduler();
  const botsInstanceId = options.instanceId ?? BOTS_PROVIDER_INSTANCE_ID;
  const anyProvider = () => (typeof options.allowAnyProvider === "function" ? options.allowAnyProvider() : options.allowAnyProvider === true);
  // A custom bots instance (tests) stands in for claude-bots; the rule is the same.
  const refusal = (instanceId: string) => botProviderRefusal(instanceId === botsInstanceId ? BOTS_PROVIDER_INSTANCE_ID : instanceId, { dev: anyProvider() });

  const createWorkspace = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:create-workspace",
    scheduler,
    concurrency: { mode: "serial", key: ({ environmentId }: { readonly environmentId: EnvironmentId }) => environmentId },
    execute: Effect.fn("execute")(function* (input: CreateBotWorkspaceInput) {
        const refused = refusal(input.model.instanceId);
        if (refused !== null) return yield* new BotWorkspaceError({ message: refused });
        const projectId = ProjectId.make(input.projectId ?? newId());
        const homeThreadId = ThreadId.make(newId());
        const modelSelection = toModelSelection(input.model);
        const runtimeMode = toT3RuntimeMode(BOT_RUNTIME_MODE);
        yield* createProject({
          commandId: CommandId.make(newId()),
          projectId,
          title: input.title,
          workspaceRoot: input.workspaceRoot,
          // The launcher created the folder exclusively (POST /v1/bots/:slug/folder), so a failed
          // create can remove exactly the folder it made; T3 must not make one on its own.
          createWorkspaceRootIfMissing: false,
          defaultModelSelection: modelSelection,
        });
        const rest = Effect.gen(function* () {
          // Create only: T3's projects.writeFile is not one of the launcher's fd-safe writers (no
          // O_NOFOLLOW walk). That is safe here because the launcher just made this folder
          // exclusively and no Bot has run in it, so nothing can have planted a link under it;
          // this includes an import's knowledge/ files (createBotFlow takes them on create only).
          // Never write knowledge files into an existing Bot folder this way.
          for (const [relativePath, contents] of Object.entries(input.files)) {
            yield* request(WS_METHODS.projectsWriteFile, { cwd: input.workspaceRoot, relativePath, contents });
          }
          // No titleSeed: it would spend a provider call on generating a title (research 14).
          yield* createThreadOnce({
            commandId: CommandId.make(newId()),
            threadId: homeThreadId,
            projectId,
            title: input.title,
            modelSelection,
            runtimeMode,
            interactionMode: "default",
            branch: null,
            worktreePath: null,
          });
          // The home thread stays at the top and never settles away on its own.
          yield* pinThread({ commandId: CommandId.make(newId()), threadId: homeThreadId });
          yield* setThreadAutoSettle({ commandId: CommandId.make(newId()), threadId: homeThreadId, enabled: false });
        });
        // A half-made Bot is worse than none: remove the project (and its thread) on any failure.
        yield* rest.pipe(
          Effect.tapError(() => deleteProject({ commandId: CommandId.make(newId()), projectId, force: true }).pipe(Effect.ignore)),
        );
        return { projectId, homeThreadId };
      }),
  });

  type EnsureInput = { readonly configDir: string; readonly instanceId?: string; readonly environment?: ReadonlyArray<InstanceEnvironmentEntry>; readonly enabled?: boolean; readonly waits?: boolean };
  const ensureInstance = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:ensure-provider-instance",
    scheduler,
    concurrency: {
      mode: "serial",
      key: ({ environmentId }: { readonly environmentId: EnvironmentId; readonly input: EnsureInput }) => environmentId,
    },
    execute: Effect.fn("execute")(function* (input: EnsureInput, registry, environmentId) {
        const instanceId = input.instanceId ?? botsInstanceId;
        // A list our launcher never sends: no upsert at all (Set up shows why).
        const refused = launcherEnvironmentRefusal(input.environment ?? []);
        if (refused !== null) return yield* new BotWorkspaceError({ message: refused });
        const instance = botsInstanceUpsert(registry.get(server.settingsValueAtom(environmentId)), { ...input, instanceId });
        if (instance === null) return { changed: false };
        yield* request(WS_METHODS.serverUpdateSettings, {
          patch: {},
          providerInstanceMutation: { operation: "upsert", instanceId: ProviderInstanceId.make(instanceId), instance: toT3ProviderInstance(instance) },
        });
        return { changed: true };
      }),
  });

  /**
   * codex-bots (codexBots.ts): registers or repairs the hardened Codex instance. The launcher's
   * `POST /v1/codex-bots/ensure` must have written CODEX_HOME's config.toml first (the caller's
   * order: a virgin home could get a wrapper's auto_review and MCP server seeds).
   * Anything but the exact entry (an empty or shadow home, a binaryPath, other launch args) is
   * replaced whole; the instance's own variables stay.
   */
  type EnsureCodexInput = { readonly codexHome: string; readonly environment: ReadonlyArray<InstanceEnvironmentEntry>; readonly enabled?: boolean; readonly waits?: boolean };
  const ensureCodexInstance = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:ensure-codex-instance",
    scheduler,
    concurrency: {
      mode: "serial",
      key: ({ environmentId }: { readonly environmentId: EnvironmentId; readonly input: EnsureCodexInput }) => environmentId,
    },
    execute: Effect.fn("execute")(function* (input: EnsureCodexInput, registry, environmentId) {
        const refused = launcherEnvironmentRefusal(input.environment);
        if (refused !== null) return yield* new BotWorkspaceError({ message: refused });
        const upsert = codexInstanceUpsert(registry.get(server.settingsValueAtom(environmentId)), input);
        if (upsert === null) return { changed: false, problem: null as string | null };
        yield* request(WS_METHODS.serverUpdateSettings, {
          patch: {},
          providerInstanceMutation: { operation: "upsert", instanceId: ProviderInstanceId.make(CODEX_BOTS_INSTANCE_ID), instance: toT3ProviderInstance(upsert.instance) },
        });
        return { changed: true, problem: upsert.problem as string | null };
      }),
  });

  /**
   * Restarts one thread's provider session if the thread is quiet (sessionRestart.ts): reads its
   * projection, then detaches every live session, so the next turn starts a new one that loads the
   * Bot folder's instruction and memory files again. A busy thread is left alone ("busy"): the
   * caller tries again once it is quiet. Serial per thread.
   */
  const restartIdleSession = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:restart-idle-session",
    scheduler,
    concurrency: { mode: "serial", key: ({ input }: { readonly environmentId: EnvironmentId; readonly input: { readonly threadId: string } }) => input.threadId },
    execute: Effect.fn("execute")(function* (input: { readonly threadId: string }) {
        const threadId = ThreadId.make(input.threadId);
        const projection = yield* request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, { threadId });
        const plan = sessionRestartPlan(projection);
        if (plan.kind === "none") return { outcome: "none", busy: null } satisfies SessionRestartResult;
        if (plan.kind === "busy") return { outcome: "busy", busy: plan.reason } satisfies SessionRestartResult;
        for (const sessionId of plan.sessionIds) {
          yield* request(ORCHESTRATION_V2_WS_METHODS.dispatchCommand, {
            type: "provider-session.detach",
            commandId: CommandId.make(newId()),
            threadId,
            providerSessionId: ProviderSessionId.make(sessionId),
            reason: SESSION_RESTART_REASON,
          });
        }
        return { outcome: "restarted", busy: null } satisfies SessionRestartResult;
      }),
  });

  /**
   * Side chats (docs/hld/side-chats.md): another thread in the Bot's project, made like the home
   * thread (Supervised, the Bot's model, the root workspace: the Bot folder), never pinned and
   * left to settle on its own. No titleSeed (it would spend a provider call on a title). The caller
   * may pick the thread id, so it can record it before the thread exists (BotState `chatThreadIds`).
   */
  const createChat = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:create-chat",
    scheduler,
    concurrency: { mode: "serial", key: ({ input }: { readonly environmentId: EnvironmentId; readonly input: { readonly projectId: string } }) => input.projectId },
    execute: Effect.fn("execute")(function* (input: { readonly projectId: string; readonly title: string; readonly model: ModelRef; readonly threadId?: string }) {
        const refused = refusal(input.model.instanceId);
        if (refused !== null) return yield* new BotWorkspaceError({ message: refused });
        const threadId = ThreadId.make(input.threadId ?? newId());
        yield* createThreadOnce({
          commandId: CommandId.make(newId()),
          threadId,
          projectId: ProjectId.make(input.projectId),
          title: input.title,
          modelSelection: toModelSelection(input.model),
          runtimeMode: toT3RuntimeMode(BOT_RUNTIME_MODE),
          interactionMode: "default",
          branch: null,
          worktreePath: null,
        });
        return { threadId: threadId as string };
      }),
  });
  /**
   * Which routine started a thread (its first run's message: T3 tags a routine's prompt with the
   * task and names the message after it), for the Chats list (docs/hld/side-chats.md). `known`:
   * false while the thread has no run yet.
   */
  const threadRoutine = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:thread-routine",
    execute: (input: { readonly threadId: string }) =>
      request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, { threadId: ThreadId.make(input.threadId) }).pipe(
        Effect.map((projection): { readonly known: boolean; readonly routineId: string | null } => {
          const runs = [...projection.runs].toSorted((a, b) => (isoOrNull(a.requestedAt) ?? "").localeCompare(isoOrNull(b.requestedAt) ?? ""));
          const first = runs[0];
          if (first === undefined) return { known: false, routineId: null };
          const tagged = projection.messages.find((message) => message.id === first.userMessageId)?.scheduledTaskId ?? null;
          return { known: true, routineId: tagged ?? scheduledTaskIdOfMessageId(first.userMessageId) };
        }),
      ),
  });
  /**
   * A chat's replies, oldest first, from ONE read of the server's bounded newest window (the
   * compatibility projection: about the same items a chat's first page holds), no subscription:
   * the Library's "Open in chat" across side chats (docs/hld/files.md).
   */
  const threadReplies = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:thread-replies",
    execute: (input: { readonly threadId: string }) =>
      request(ORCHESTRATION_V2_WS_METHODS.getThreadProjection, { threadId: ThreadId.make(input.threadId) }).pipe(
        Effect.map((projection): ReadonlyArray<ChatReplyText> =>
          toThreadChatView(projection)
            .items.flatMap((item) => (item.kind === "assistant" ? [{ id: item.messageId as string, text: item.text, streaming: item.streaming, position: item.position, at: item.completedAt ?? item.updatedAt ?? item.startedAt }] : []))
            .toSorted((a, b) => a.position - b.position),
        ),
      ),
  });
  /** A project's archived threads (T3 lists them apart from the shell), for a model move that takes every chat along. */
  const archivedThreads = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:archived-threads",
    execute: (input: { readonly projectId: string }) =>
      request(ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot, {}).pipe(
        Effect.map((snapshot) => snapshot.threads.filter((thread) => thread.projectId === input.projectId && !thread.deletedAt).map((thread) => thread.id as string)),
      ),
  });
  const renameChat = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:rename-chat",
    execute: (input: { readonly threadId: string; readonly title: string }) =>
      updateThreadMetadata({ commandId: CommandId.make(newId()), threadId: ThreadId.make(input.threadId), title: input.title }).pipe(Effect.asVoid),
  });
  const archiveChat = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:archive-chat",
    execute: (input: { readonly threadId: string; readonly archived: boolean }) =>
      (input.archived ? archiveThread : unarchiveThread)({ commandId: CommandId.make(newId()), threadId: ThreadId.make(input.threadId) }).pipe(Effect.asVoid),
  });

  const supervise = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:supervise",
    execute: (input: { readonly threadId: ThreadId }) =>
      setThreadRuntimeMode({ commandId: CommandId.make(newId()), threadId: input.threadId, runtimeMode: toT3RuntimeMode(BOT_RUNTIME_MODE) }),
  });

  const update = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:update",
    scheduler,
    concurrency: { mode: "serial", key: ({ input }: { readonly environmentId: EnvironmentId; readonly input: UpdateBotInput }) => input.projectId },
    execute: Effect.fn("execute")(function* (input: UpdateBotInput) {
        const refused = input.model ? refusal(input.model.instanceId) : null;
        if (refused !== null) return yield* new BotWorkspaceError({ message: refused });
        // The owner writes the persona here (the agent can't: those files are write-denied to it).
        for (const [relativePath, contents] of Object.entries(input.files ?? {})) {
          yield* request(WS_METHODS.projectsWriteFile, { cwd: input.workspaceRoot, relativePath, contents });
        }
        const modelSelection = input.model ? toModelSelection(input.model) : undefined;
        if (input.title !== undefined || modelSelection !== undefined) {
          yield* updateProject({
            commandId: CommandId.make(newId()),
            projectId: ProjectId.make(input.projectId),
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(modelSelection === undefined ? {} : { defaultModelSelection: modelSelection }),
          });
        }
        // Side chats follow the Bot's model (a chat on the old provider would run outside what its
        // grants and rules expect). One deleted meanwhile (its id still recorded) never stops the move.
        if (modelSelection !== undefined) {
          for (const threadId of input.chatThreadIds ?? []) {
            yield* updateThreadMetadata({ commandId: CommandId.make(newId()), threadId: ThreadId.make(threadId), modelSelection }).pipe(Effect.ignore);
          }
        }
        if (input.homeThreadId !== null && (input.title !== undefined || modelSelection !== undefined)) {
          // Model changes go through the thread's metadata (research 14), never a new thread.
          yield* updateThreadMetadata({
            commandId: CommandId.make(newId()),
            threadId: ThreadId.make(input.homeThreadId),
            ...(input.title === undefined ? {} : { title: input.title }),
            ...(modelSelection === undefined ? {} : { modelSelection }),
          });
        }
      }),
  });

  /** One stored task by id (scheduled-task writes are guarded, so reading happens apart). */
  const storedTask = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:stored-task",
    execute: (input: { readonly id: string }) =>
      scheduledTasksOnce.pipe(
        Effect.flatMap(({ tasks }) => {
          const task = tasks.find((candidate) => candidate.id === input.id);
          return task ? Effect.succeed(task) : Effect.fail(new BotWorkspaceError({ message: `The routine ${input.id} no longer exists.` }));
        }),
      ),
  });

  // Removing a Bot is three guarded steps, composed in `removeBot` below.
  const projectRoutineIds = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:project-routines",
    execute: (input: { readonly projectId: string }) =>
      scheduledTasksOnce.pipe(
        Effect.map(({ tasks }) => tasks.filter((task) => task.projectId === input.projectId).map((task) => task.id as string)),
      ),
  });
  const deleteBotProject = createEnvironmentCommand(atomRuntime, {
    label: "t3-adapter:bots:delete-project",
    scheduler,
    concurrency: {
      mode: "serial",
      key: ({ environmentId }: { readonly environmentId: EnvironmentId; readonly input: { readonly projectId: string } }) => environmentId,
    },
    // force: the home thread (and any other thread of the Bot) goes with it.
    execute: (input: { readonly projectId: string }) =>
      deleteProject({ commandId: CommandId.make(newId()), projectId: ProjectId.make(input.projectId), force: true }).pipe(Effect.asVoid),
  });

  /** One atom command as a step: its value, or a failed CommandResult to return as is. */
  async function step<W, A>(registry: AtomRegistry.AtomRegistry, command: AtomCommand<W, A, unknown>, input: W): Promise<CommandResult<A>> {
    const result = await runAtomCommand(registry, command, input);
    return result._tag === "Success" ? { ok: true, value: result.value } : failure(squashAtomCommandFailure(result));
  }

  /** The flow's steps over this client's guarded atom commands, for one registry and environment. */
  const stepsFor = (registry: AtomRegistry.AtomRegistry, environmentId: EnvironmentId): BotFlowSteps => ({
    createWorkspace: (input) => step(registry, createWorkspace, { environmentId, input }),
    upsertRoutine: async (input) => {
      const saved = await step(registry, server.upsertScheduledTask, { environmentId, input: toUpsertInput(input) });
      return saved.ok ? { ok: true, value: { id: saved.value.task.id } } : saved;
    },
    deleteRoutine: (id) => step(registry, server.deleteScheduledTask, { environmentId, input: { id: ScheduledTaskId.make(id) } }),
    deleteProject: (projectId) => step(registry, deleteBotProject, { environmentId, input: { projectId } }),
    listRoutineIds: (projectId) => step(registry, projectRoutineIds, { environmentId, input: { projectId } }),
    updateWorkspace: (input) => step(registry, update, { environmentId, input }),
    setRoutineModel: async (id, model) => {
      const task = await step(registry, storedTask, { environmentId, input: { id } });
      return task.ok ? step(registry, server.upsertScheduledTask, { environmentId, input: withModel(task.value, model) }) : task;
    },
    setRoutinePrompt: async (id, prompt) => {
      const task = await step(registry, storedTask, { environmentId, input: { id } });
      return task.ok ? step(registry, server.upsertScheduledTask, { environmentId, input: withPrompt(task.value, prompt) }) : task;
    },
  });

  /** A disallowed instance is refused first, before any environment or T3 request (and again inside). */
  const refuseModel = (model: { readonly instanceId: string } | undefined) => {
    const refused = model === undefined ? null : refusal(model.instanceId);
    return refused === null ? null : failure(new BotWorkspaceError({ message: refused }));
  };

  const updateBot: T3Command<UpdateBotInput & { readonly environmentId: EnvironmentId }, { readonly routinesUpdated: number }> = {
    label: "t3-adapter:bots:update",
    run: async (registry, input) => refuseModel(input.model) ?? updateBotFlow(stepsFor(registry, input.environmentId), input),
  };

  const createBot: T3Command<CreateBotWorkspaceInput, BotWorkspace> = {
    label: "t3-adapter:bots:create",
    run: async (registry, input) => refuseModel(input.model) ?? createBotFlow(stepsFor(registry, input.environmentId), input),
  };

  const removeBot: T3Command<{ readonly environmentId: EnvironmentId; readonly projectId: string }, { readonly routinesDeleted: number }> = {
    label: "t3-adapter:bots:remove",
    run: (registry, input) => removeBotFlow(stepsFor(registry, input.environmentId), input.projectId),
  };

  const statusFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => botsProviderStatus(get(servers.infoAtom(environmentId)), botsInstanceId)),
  );
  const noStatus = Atom.make(botsProviderStatus(null, botsInstanceId));
  const codexStatusFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get) => botsProviderStatus(get(servers.infoAtom(environmentId)), CODEX_BOTS_INSTANCE_ID)),
  );
  const noCodexStatus = Atom.make(botsProviderStatus(null, CODEX_BOTS_INSTANCE_ID));
  // codex-bots as T3's settings hold it (null: no entry; undefined: settings not loaded yet), for
  // codexBotsInstanceProblem against the launcher's CODEX_HOME and managed environment.
  const codexSettingsFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): CodexInstanceSettings | null | undefined => {
      const settings = get(server.settingsValueAtom(environmentId));
      if (settings === null || settings === undefined) return undefined;
      const existing = settings.providerInstances[ProviderInstanceId.make(CODEX_BOTS_INSTANCE_ID)];
      return existing ? { ...existing, environment: instanceEnvironment(settings, CODEX_BOTS_INSTANCE_ID) } : null;
    }),
  );
  const noCodexSettings = Atom.make((): CodexInstanceSettings | null | undefined => undefined);

  return {
    /**
     * Creates the Bot's project (folder created if missing), writes its files, creates the home
     * thread (Supervised, no titleSeed), pins it, turns auto-settle off and adds its starter
     * routines paused in that thread. Any failure removes what was made.
     */
    createWorkspace: createBot,
    /**
     * Saves an edit: writes files (bot.json, generated persona) through `projects.writeFile` (the
     * owner is writing, not the agent), renames the project and home thread, and moves both,
     * and every routine of the Bot, to a new model.
     */
    update: updateBot,
    /** Deletes a Bot from T3: its routines, then its project with every thread (force). The folder stays (control API). */
    remove: removeBot,
    /**
     * Registers (or repairs) the bots provider instance; `configDir` and `environment` (its
     * `providerEnvironment`: the Bots' built PATH) come from the control API. The
     * instance's other variables stay. `enabled: false` registers it off (a dev launcher without
     * `--with-claude`, control API `devWithClaude: false`): never turns real Claude on. `waits`
     * (the ensure's `instanceWaits`): an environment the launcher is holding is left to it.
     */
    ensureProviderInstance: wrapCommand(
      ensureInstance,
      (input: {
        readonly environmentId: EnvironmentId;
        readonly configDir: string;
        readonly instanceId?: string;
        readonly environment?: ReadonlyArray<InstanceEnvironmentEntry>;
        readonly enabled?: boolean;
        readonly waits?: boolean;
      }) => ({
        environmentId: input.environmentId,
        input: {
          configDir: input.configDir,
          ...(input.instanceId === undefined ? {} : { instanceId: input.instanceId }),
          ...(input.environment === undefined ? {} : { environment: input.environment }),
          ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
          ...(input.waits === undefined ? {} : { waits: input.waits }),
        },
      }),
      (result) => result,
    ),
    /**
     * Registers (or repairs) the codex-bots instance; `codexHome` and `environment` come from the
     * launcher's `POST /v1/codex-bots/ensure` (run that first). `problem`: what was wrong, if anything.
     * `enabled: false` registers it off (a dev launcher without `--with-codex`, `devWithCodex: false`).
     * `waits`: as ensureProviderInstance's.
     */
    ensureCodexProviderInstance: wrapCommand(
      ensureCodexInstance,
      (input: { readonly environmentId: EnvironmentId; readonly codexHome: string; readonly environment: ReadonlyArray<InstanceEnvironmentEntry>; readonly enabled?: boolean; readonly waits?: boolean }) => ({
        environmentId: input.environmentId,
        input: { codexHome: input.codexHome, environment: input.environment, ...(input.enabled === undefined ? {} : { enabled: input.enabled }), ...(input.waits === undefined ? {} : { waits: input.waits }) },
      }),
      (result) => result,
    ),
    /** codex-bots as T3 reports it (configured, enabled, login), like `providerStatusAtom`. */
    codexProviderStatusAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? noCodexStatus : codexStatusFamily(environmentId)),
    /** codex-bots' entry in T3's settings (null: none; undefined: not loaded), for `codexBotsInstanceProblem`. */
    codexInstanceSettingsAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? noCodexSettings : codexSettingsFamily(environmentId)),
    /**
     * Restarts a Bot thread's provider session when it is quiet, so its next turn reads the Bot
     * folder's CLAUDE.md, AGENTS.md, SOUL.md, IDENTITY.md, USER.md and MEMORY.md again (they load
     * when a session starts). `outcome` "busy" (`busy`: a run, a queued run, background work):
     * nothing changed, try again later; "none": no live session, the next turn starts one anyway.
     */
    restartIdleSession: wrapCommand(
      restartIdleSession,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId },
      }),
      (result): SessionRestartResult => result,
    ),
    /** A side chat with the Bot (docs/hld/side-chats.md): `{ threadId }`. */
    createChat: wrapCommand(
      createChat,
      (input: { readonly environmentId: EnvironmentId; readonly projectId: string; readonly title: string; readonly model: ModelRef; readonly threadId?: string }) => ({
        environmentId: input.environmentId,
        input: { projectId: input.projectId, title: input.title, model: input.model, ...(input.threadId === undefined ? {} : { threadId: input.threadId }) },
      }),
      (result) => result,
    ),
    /** Which routine started a thread (its first run), or null; `known: false` before any run. */
    threadRoutine: wrapCommand(
      threadRoutine,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string }) => ({ environmentId: input.environmentId, input: { threadId: input.threadId } }),
      (result) => result,
    ),
    /** A chat's replies (its newest window, one read), oldest first: id, text, streaming, position, time. */
    threadReplies: wrapCommand(
      threadReplies,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string }) => ({ environmentId: input.environmentId, input: { threadId: input.threadId } }),
      (result): ReadonlyArray<ChatReplyText> => result,
    ),
    /** The ids of a project's archived threads. */
    archivedThreadIds: wrapCommand(
      archivedThreads,
      (input: { readonly environmentId: EnvironmentId; readonly projectId: string }) => ({ environmentId: input.environmentId, input: { projectId: input.projectId } }),
      (result): ReadonlyArray<string> => result,
    ),
    /** Renames a side chat. */
    renameChat: wrapCommand(
      renameChat,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string; readonly title: string }) => ({ environmentId: input.environmentId, input: { threadId: input.threadId, title: input.title } }),
      () => undefined,
    ),
    /** Archives (or unarchives) a side chat. */
    archiveChat: wrapCommand(
      archiveChat,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: string; readonly archived: boolean }) => ({ environmentId: input.environmentId, input: { threadId: input.threadId, archived: input.archived } }),
      () => undefined,
    ),
    /** Puts a Bot thread back to Supervised (approval-required). */
    supervise: wrapCommand(
      supervise,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId },
      }),
      () => undefined,
    ),
    /** Pin / unpin and auto-settle for an existing home thread. */
    pinHomeThread: wrapCommand(
      threads.pin,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    setAutoSettle: wrapCommand(
      threads.setAutoSettle,
      (input: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId; readonly enabled: boolean }) => ({
        environmentId: input.environmentId,
        input: { threadId: input.threadId, enabled: input.enabled, commandId: CommandId.make(newId()) },
      }),
      () => undefined,
    ),
    /** Whether the server has the bots instance and a login for it. */
    providerStatusAtom: (environmentId: EnvironmentId | null) =>
      environmentId === null ? noStatus : statusFamily(environmentId),
  };
}

export type Bots = ReturnType<typeof makeBots>;
