/**
 * How a Bot is created and removed on T3, as plain async steps (no client-runtime imports), so
 * the order and the rollback are unit-tested and the same flow can run over any client.
 * bots.ts supplies the steps (guarded atom commands); scheduled-task writes are guarded RPCs,
 * so each is its own command rather than one Effect.
 */
import type { BotWorkspace, CommandResult, CreateBotWorkspaceInput, ModelRef, ProjectId, RoutineInput, ThreadId, UpdateBotInput } from "./types.ts";

/**
 * The only files bot-web writes into a Bot folder through T3: the spec, the generated persona
 * and the memory seeds. Anything else (`.claude/settings.json`, `.mcp.json`, a path with a
 * folder in it) is refused before T3 sees it.
 */
export const BOT_FOLDER_FILES = ["bot.json", "CLAUDE.md", "AGENTS.md", "SOUL.md", "IDENTITY.md", "BOOTSTRAP.md", "USER.md", "MEMORY.md"] as const;

/**
 * Names the CLIs load by themselves at any depth (bot-kit files.ts HARNESS_NAMES without the
 * dot-names, which the pattern below already refuses), compared case-insensitively.
 */
const LOADED_NAMES = new Set(["claude.md", "claude.local.md", "agents.md", "agents.override.md", "agent.md", "gemini.md"]);
/** knowledge/<segments>: letters, digits, `.`, `_`, `-`; no segment starts with a dot. */
const KNOWLEDGE_FILE = /^knowledge(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+$/;

/**
 * A knowledge file an import installs (bot-kit bundle.ts): a plain path under knowledge/, at most
 * 200 characters, no hidden segment, no name a CLI would load as instructions, no trailing dot.
 */
export function isKnowledgeFile(path: string): boolean {
  if (path.length > 200 || !KNOWLEDGE_FILE.test(path)) return false;
  return path.split("/").every((segment) => !segment.endsWith(".") && !LOADED_NAMES.has(segment.toLowerCase()));
}

/**
 * The first file a write may not touch, or null. `knowledge`: a create may also write knowledge
 * files (an import's reference notes); edits never do.
 */
export function disallowedBotFile(files: Readonly<Record<string, string>> | undefined, options: { readonly knowledge?: boolean } = {}): string | null {
  return Object.keys(files ?? {}).find((path) => !(BOT_FOLDER_FILES as ReadonlyArray<string>).includes(path) && !(options.knowledge === true && isKnowledgeFile(path))) ?? null;
}

const refused = (path: string): CommandResult<never> => {
  const error = `"${path.slice(0, 80)}" is not a file OpenBots writes into a Bot folder (only ${BOT_FOLDER_FILES.join(", ")})`;
  return { ok: false, error, cause: error };
};

export interface BotFlowSteps {
  /** Project (folder created if missing) + files + pinned, Supervised home thread with auto-settle off. */
  readonly createWorkspace: (input: CreateBotWorkspaceInput) => Promise<CommandResult<{ readonly projectId: ProjectId; readonly homeThreadId: ThreadId }>>;
  readonly upsertRoutine: (input: RoutineInput) => Promise<CommandResult<{ readonly id: string }>>;
  readonly deleteRoutine: (id: string) => Promise<CommandResult<unknown>>;
  /** Deletes the project with every thread (force). */
  readonly deleteProject: (projectId: string) => Promise<CommandResult<unknown>>;
  /** Ids of every scheduled task of a project. */
  readonly listRoutineIds: (projectId: string) => Promise<CommandResult<ReadonlyArray<string>>>;
  /** Files, project title and home thread title/model (`bots.update`'s T3 part). */
  readonly updateWorkspace: (input: UpdateBotInput) => Promise<CommandResult<unknown>>;
  /** Re-saves one scheduled task with another model, keeping everything else. */
  readonly setRoutineModel: (id: string, model: ModelRef) => Promise<CommandResult<unknown>>;
  /** Re-saves one scheduled task with another prompt, keeping everything else. */
  readonly setRoutinePrompt: (id: string, prompt: string) => Promise<CommandResult<unknown>>;
}

/**
 * Creates a Bot: the workspace, then its starter routines PAUSED in the home thread (Supervised,
 * the Bot's model). If a routine fails, the routines made so far and the project are removed: a
 * half-made Bot is worse than none.
 */
export async function createBotFlow(steps: BotFlowSteps, input: CreateBotWorkspaceInput): Promise<CommandResult<BotWorkspace>> {
  const bad = disallowedBotFile(input.files, { knowledge: true });
  if (bad !== null) return refused(bad);
  const made = await steps.createWorkspace(input);
  if (!made.ok) return made;
  const { projectId, homeThreadId } = made.value;
  const routines: Record<string, string> = {};
  for (const routine of input.routines ?? []) {
    const saved = await steps.upsertRoutine({
      environmentId: input.environmentId,
      title: routine.title,
      prompt: routine.prompt,
      enabled: false,
      schedule: routine.schedule,
      projectId,
      threadId: homeThreadId,
      model: input.model,
    });
    if (!saved.ok) {
      for (const id of Object.values(routines)) await steps.deleteRoutine(id);
      await steps.deleteProject(projectId);
      return saved;
    }
    routines[routine.key] = saved.value.id;
  }
  return { ok: true, value: { projectId, homeThreadId, routines } };
}

/**
 * Removes a Bot from T3: its scheduled tasks first (T3 keeps a deleted project's tasks), then
 * the project with every thread. Stops at the first failure; running it again finishes the job.
 * The folder and BotState are the control API's (they outlive T3's records).
 */
export async function removeBotFlow(steps: BotFlowSteps, projectId: string): Promise<CommandResult<{ readonly routinesDeleted: number }>> {
  const ids = await steps.listRoutineIds(projectId);
  if (!ids.ok) return ids;
  for (const id of ids.value) {
    const deleted = await steps.deleteRoutine(id);
    if (!deleted.ok) return deleted;
  }
  const gone = await steps.deleteProject(projectId);
  return gone.ok ? { ok: true, value: { routinesDeleted: ids.value.length } } : gone;
}

/**
 * Saves an edit on T3: the files, the titles and the model. T3 runs every routine with the model
 * saved on it (not the thread's), so on a model change each of the Bot's routines is re-saved
 * with the new one, or the next run would put the old model back into the home thread.
 */
export async function updateBotFlow(steps: BotFlowSteps, input: UpdateBotInput): Promise<CommandResult<{ readonly routinesUpdated: number }>> {
  const bad = disallowedBotFile(input.files);
  if (bad !== null) return refused(bad);
  const prompts = Object.entries(input.routinePrompts ?? {});
  // A new prompt only for this Bot's own routines (a template update names them by task id),
  // checked before anything is written.
  const own = prompts.length === 0 ? null : await steps.listRoutineIds(input.projectId);
  if (own !== null && !own.ok) return own;
  const foreign = prompts.find(([id]) => own !== null && !own.value.includes(id));
  if (foreign !== undefined) {
    const error = `The routine ${foreign[0].slice(0, 80)} isn't this Bot's.`;
    return { ok: false, error, cause: error };
  }
  const updated = await steps.updateWorkspace(input);
  if (!updated.ok) return updated;
  if (input.model === undefined && prompts.length === 0) return { ok: true, value: { routinesUpdated: 0 } };
  const ids = own ?? (await steps.listRoutineIds(input.projectId));
  if (!ids.ok) return ids;
  for (const [id, prompt] of prompts) {
    const saved = await steps.setRoutinePrompt(id, prompt);
    if (!saved.ok) return saved;
  }
  if (input.model === undefined) return { ok: true, value: { routinesUpdated: prompts.length } };
  for (const id of ids.value) {
    const saved = await steps.setRoutineModel(id, input.model);
    if (!saved.ok) return saved;
  }
  return { ok: true, value: { routinesUpdated: ids.value.length } };
}
