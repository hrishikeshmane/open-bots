/**
 * Bot lifecycle actions, with their T3 and launcher dependencies passed in (so they are unit
 * tested with fakes; `lifecycle.ts` wires the real ones). A bot-kit plan is run through the
 * adapter (`t3.bots.*`, the T3 side) and the launcher control API (the Bot folder, BotState).
 *
 *   create     POST folder (exclusive) → t3.bots.createWorkspace (files, pinned Supervised home
 *              thread, paused routines) → PUT state (create-only). On any failure everything this
 *              attempt made is removed, and only that: the folder it created, the project, the state.
 *              The tab notes the create before the folder and ends the note after (`beginCreate`):
 *              a reload in between is undone by that tab on its next load (`./cutCreates`, QA h-09).
 *              The project's id is chosen here and noted first, so a project the server makes after
 *              an undo (its answer never came) is still found and removed.
 *   duplicate  create, from a Bot whose bot.json open-bots wrote (specGate "duplicate")
 *   edit       t3.bots.update (persona files via projects.writeFile, titles, model incl. routines
 *              and side chats)
 *              → restart the Bot's sessions when a file a session loads at its start changed (so
 *              the next turn reads it; busy threads once they are quiet) → PUT state (If-Match the
 *              revision it was read at). A bot.json written elsewhere only after the owner's
 *              review (specGate "save").
 *   place      PUT state (pin, hide, section, tag), If-Match
 *   primary    PUT state: the star (bots/primary.ts), cleared on every other Bot first; an offer's
 *              Not now / Dismiss (BotState.offers), If-Match, re-read on a race
 *   remember   PUT state with where a draft went added to knownDestinations (hashes), If-Match
 *   delete     t3.bots.remove (routines, project, threads) → DELETE folder (and, outside it, Claude's
 *              transcripts and T3's logs of the Bot's chats) → connectors → caps → state
 *   intro      a new Bot's one first message (bot-kit intro.ts), when its state says pending and
 *              its home chat hasn't started: t3.thread.send with ids fixed per home thread (T3
 *              replays a repeat) → PUT state "sent" (If-Match, re-read on a race)
 *
 * The specGate checks are here, not only in the pages: every path that makes a bot.json a new
 * baseline (saved as the persona, or copied) goes through them.
 */
import {
  adoptBotState,
  botStateJson,
  changedSessionFiles,
  draftFromBot,
  loadsAtSessionStart,
  editedBotState,
  withVoice,
  introIds,
  introMessage,
  introTemplateOf,
  newBotState,
  normalizeFolder,
  planDuplicate,
  planEdit,
  specGate,
  withIntro,
  createRefusalWords,
  isCreateRefusalCode,
  type CreateRefusalCode,
  withModelState,
  withOfferMark,
  withPlacement,
  withPrimary,
  type BotRecord,
  type EditPlan,
  type IntroAppsHere,
  type IntroGrant,
  type NewBotPlan,
  type PlanContext,
} from "@open-bots/bot-kit/bots";
import { rememberDestinations } from "@open-bots/bot-kit/chat";
import { appsListedHere } from "@open-bots/bot-kit/connectors";
import type { BotsModels, BotTranscriptsRemoval, ControlClient } from "@open-bots/bot-kit/control";
import { BOT_SPEC_FILE, decodeBotState, integrityOf, type BotFallbackSetting, type BotFirstRun, type BotIntro, type BotOfferMark, type BotState } from "@open-bots/bot-kit/domain";
import { modelUnavailableHere } from "@open-bots/bot-kit/prefs";
import { BOTS_PROVIDER_INSTANCE_ID, sendFailure, type BotWorkspace, type ChatSendInput, type CommandResult, type CreateBotWorkspaceInput, type EnvironmentId, type ModelRef, type UpdateBotInput } from "@open-bots/t3-adapter";

import { errorSentence } from "../errorSentence";

/** A Bot just made: its slug, and its home chat (so the page that made it can hand that chat the typing). */
export interface CreatedBot {
  readonly slug: string;
  readonly homeThreadId: string;
}

/** `code`: a create the launcher refused for room (its words then carry the way to delete a Bot). */
export type ActionResult<A = undefined> = { readonly ok: true; readonly value: A } | { readonly ok: false; readonly error: string; readonly code?: CreateRefusalCode };

/** A Bot whose folder is listed but that OpenBots' server no longer knows (it reads as missing elsewhere): no "project", no "server". */
/** A create whose folder call got no answer: what happened, and what to do. */
export const CUT_OFF_CREATE = (name: string) => `Your computer stopped answering while “${name}” was being made. Try again once it's back.`;

export const NOT_ON_COMPUTER = "This Bot can't be found on your computer right now. Reload the page, then try again.";

/** A Bot's saved state that doesn't decode: said plainly (the decode error is no help to a person). */
export const STATE_UNREADABLE = "This Bot's saved settings can't be read, so nothing changed.";

/** A save refused because the Bot changed since it was read (`changedSince`). */
export const CHANGED_ELSEWHERE = "This Bot was changed elsewhere (another tab or device) since it was loaded, so nothing was saved. Try again.";

/** What the actions need from T3 and the app (the real ones in lifecycle.ts, fakes in tests). */
export interface LifecycleDeps {
  readonly createWorkspace: (input: CreateBotWorkspaceInput) => Promise<CommandResult<BotWorkspace>>;
  readonly updateBot: (input: UpdateBotInput & { readonly environmentId: EnvironmentId }) => Promise<CommandResult<unknown>>;
  readonly removeBot: (input: { readonly environmentId: EnvironmentId; readonly projectId: string }) => Promise<CommandResult<{ readonly routinesDeleted: number }>>;
  /** Sends a message into a thread (the chat's `t3.thread.send`). */
  readonly sendMessage: (input: ChatSendInput) => Promise<CommandResult<unknown>>;
  /** Re-reads the Bot directory (after any change). */
  readonly refresh: (control: ControlClient) => Promise<void>;
  /** Seeds / forgets the directory's cached bot.json for a folder. */
  /** `replaces`: the bot.json digest the Bot's state had (this write supersedes it). */
  readonly primeBotJson: (environmentId: string, workspaceRoot: string, contents: string, projectId: string, replaces?: string | null) => void;
  readonly invalidateBotJson: (environmentId: string, workspaceRoot: string) => void;
  /** bot.json as it is on disk now (T3 `files.read`, never the directory's cache); null: none there. */
  readonly readBotJson: (environmentId: EnvironmentId, workspaceRoot: string) => Promise<CommandResult<string | null>>;
  /**
   * Restarts every thread of a Bot so its next turn reads the files just saved (`./sessions`);
   * busy threads restart once they are quiet. Never throws.
   */
  readonly restartSessions: (input: { readonly environmentId: EnvironmentId; readonly projectId: string; readonly slug: string; readonly homeThreadId: string | null }) => Promise<SessionRestartReport>;
  /**
   * Every thread of a project (the shell's and the archived ones): a model move takes all of a
   * Bot's chats along, side chats and routines' fresh-chat runs (docs/hld/side-chats.md).
   */
  readonly projectThreadIds: (input: { readonly environmentId: EnvironmentId; readonly projectId: string }) => Promise<ReadonlyArray<string>>;
  /**
   * Notes in this tab that a create started, before its folder is made; the function it returns
   * ends the note, once the create finished or undid itself (`./cutCreates` beginCreate: a reload
   * in between leaves the note, and the tab finishes the undo on its next load, QA h-09).
   */
  readonly beginCreate: (input: { readonly environmentId: EnvironmentId; readonly slug: string; readonly name: string; readonly projectId: string }) => (outcome?: { readonly projectMayAppear?: boolean; readonly leftBehind?: boolean }) => void;
  /** A fresh id (the new Bot's server project). */
  readonly newId: () => string;
  readonly now: () => string;
}

/** What restarting a Bot's sessions after a save did (`./sessions` restartBotSessions). */
export interface SessionRestartReport {
  /** Threads that start a new session on their next turn (restarted now, or none was live). */
  readonly applied: number;
  /** Busy threads: restarted once they are quiet. */
  readonly waiting: number;
  /** Of those, the ones busy with background work the agent left running (a subagent, a command). */
  readonly background: number;
  /** Threads T3 couldn't restart just now (unreachable, refused): tried again once quiet. */
  readonly failed: number;
}

/** What a save did beyond writing: whether (and when) the Bot's sessions pick the files up. */
export interface SaveReport {
  /** The session-start files the save changed (AGENTS.md, SOUL.md, …); empty: no restart needed. */
  readonly changedFiles: ReadonlyArray<string>;
  /** Null when nothing a session loads changed. */
  readonly sessions: SessionRestartReport | null;
}

const failed = (error: string): ActionResult<never> => ({ ok: false, error });
/** The intro with `attempt` recorded (never lowered: the highest attempt whose ids were used). */
const withAttempt = (intro: BotIntro, attempt: number): BotIntro => ({ ...intro, attempt: Math.max(intro.attempt ?? 0, attempt) });
const changedElsewhere = (status: number, error: string) =>
  status === 412
    ? "This Bot changed in another window or tab since this page loaded it. Reload and try again."
    : status === 428
      ? "This page is out of date. Reload and try again."
      : error;

/** A write to a Bot whose state OpenBots never stored (made elsewhere, never pinned or edited here): what to do, in a person's words. */
export const NOT_SAVED_YET = "OpenBots hasn't saved this Bot yet. Pin or edit it once, then try again.";

export function makeLifecycle(deps: LifecycleDeps) {
  /**
   * Creates a Bot from a plan (new, template, duplicate or import) and stores its state.
   * `intro` (the create forms only): true records the intro as pending (its chat opens on bot-kit
   * `introHello`, OpenBots' own words: nothing is sent), false as skipped; absent records none.
   */
  async function createBot(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly plan: NewBotPlan;
    readonly intro?: boolean;
    /** OpenBot: its scripted first run (bot-kit `bots/firstRun.ts`) instead of an intro turn. */
    readonly firstRun?: boolean;
  }): Promise<ActionResult<CreatedBot>> {
    // Noted before anything is made, ended however it ends: a reload in between is undone later.
    const projectId = deps.newId();
    const end = deps.beginCreate({ environmentId: input.environmentId, slug: input.plan.slug, name: input.plan.spec.name, projectId });
    const outcome = { projectMayAppear: false, leftBehind: false };
    try {
      return await createBotSteps(input, projectId, outcome);
    } finally {
      end(outcome);
    }
  }

  async function createBotSteps(input: Parameters<typeof createBot>[0], projectId: string, outcome: { projectMayAppear: boolean; leftBehind: boolean }): Promise<ActionResult<CreatedBot>> {
    const { environmentId, control, plan } = input;
    const folder = await control.createBotFolder(plan.slug);
    if (!folder.ok) {
      // No answer at all (status 0): the launcher may have made the folder before it stopped, so the
      // note stays for the cut-create cleanup to finish once the computer answers.
      outcome.leftBehind = folder.status === 0;
      await deps.refresh(control);
      // More Bots than OpenBots can keep apart here (the launcher's MAX_BOTS, or the settings' size):
      // what to do, and the code that gives the words their link.
      if (folder.status === 409 && isCreateRefusalCode(folder.code)) return { ok: false, error: createRefusalWords(folder.code) ?? "", code: folder.code };
      return failed(
        folder.status === 409 && folder.code === "transcripts_kept"
          ? `Can't make a Bot named “${plan.slug}”: ${folder.error}`
          : folder.status === 409 && folder.code === "bot_exists"
            ? // Another window or tab made a Bot on this name a moment ago (two devices pressing Create
              // together). The refresh above lists it; a second press would make a twin of the same name.
              `“${plan.spec.name}” was just made in another window or tab: it's in your sidebar.`
            : folder.status === 409
              ? // Something else holds the name (a folder someone made, a deleted Bot's app settings): no
                // Bot by it is in the sidebar, so say what the launcher said, never that one was made.
                `Can't make a Bot named “${plan.slug}”: ${folder.error}`
            : folder.status === 0
              ? CUT_OFF_CREATE(plan.spec.name)
              : `Couldn't create the Bot's folder: ${folder.error}`,
      );
    }
    // From here on, a failure undoes exactly what this attempt made.
    const undo = async (projectId: string | null) => {
      const removed = projectId === null ? true : (await deps.removeBot({ environmentId, projectId })).ok;
      const folderGone = (await control.removeBotFolder(plan.slug)).ok;
      const recordGone = (await control.removeBotState(plan.slug)).ok;
      // An undo the launcher stopped answering in the middle of: the note stays, and the cleanup
      // finishes it once the computer is back.
      outcome.leftBehind = !(removed && folderGone && recordGone);
      await deps.refresh(control);
    };
    const made = await deps.createWorkspace({
      environmentId,
      projectId,
      workspaceRoot: plan.workspaceRoot,
      title: plan.spec.name,
      files: plan.files,
      model: plan.model,
      routines: plan.routines,
    });
    if (!made.ok) {
      // The adapter already removed its project and routines, unless project.create's answer never
      // came (the connection dropped): the server may still make it, so the note watches for it.
      outcome.projectMayAppear = true;
      await undo(null);
      return failed(`Couldn't create the Bot: ${made.error}`);
    }
    let state: BotState;
    try {
      state = newBotState({
        plan,
        environmentId,
        projectId: made.value.projectId,
        homeThreadId: made.value.homeThreadId,
        routineTasks: made.value.routines,
        now: deps.now(),
        ...(input.intro === undefined ? {} : { intro: input.intro }),
        ...(input.firstRun === true ? { firstRun: true } : {}),
      });
    } catch (cause) {
      await undo(made.value.projectId);
      return failed(errorSentence(cause, "Couldn't set up the Bot. Try again."));
    }
    let stored = await control.putBotState(plan.slug, botStateJson(state), { create: true });
    if (!stored.ok && stored.status === 400 && state.intro !== undefined && /\bintro\b/.test(stored.error)) {
      // A launcher from before the intro turn refuses the field (`intro: unknown key`): keep the
      // Bot, without an intro, rather than undo it (a shared dev launcher can lag a bot-web build).
      stored = await control.putBotState(plan.slug, botStateJson(withIntro(state, null, deps.now())), { create: true });
    }
    if (!stored.ok && stored.status === 400 && state.firstRun !== undefined && /\bfirstRun\b/.test(stored.error)) {
      // The same for OpenBot's first run: the Bot without its script (an ordinary empty chat).
      const { firstRun: _dropped, ...without } = state;
      stored = await control.putBotState(plan.slug, botStateJson(without as BotState), { create: true });
    }
    if (!stored.ok) {
      // Without its state the Bot would come back unpinned and unplaced: undo it instead.
      await undo(made.value.projectId);
      return failed(`Couldn't save the Bot's local state (${stored.error}); nothing was kept.`);
    }
    deps.primeBotJson(environmentId, plan.workspaceRoot, plan.files["bot.json"] ?? "", made.value.projectId);
    // OpenBot comes starred (bots/primary.ts): no other Bot keeps a star beside it. Not a stop.
    if (state.primary) await clearOtherStars(control, plan.slug).catch(() => undefined);
    await deps.refresh(control);
    return { ok: true, value: { slug: plan.slug, homeThreadId: made.value.homeThreadId } };
  }

  /**
   * Duplicates a Bot (see planDuplicate): only one whose bot.json open-bots wrote, since the copy
   * records it as its own clean baseline. A changed one must be reviewed and saved first.
   */
  async function duplicateBot(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    readonly name: string;
    readonly model: ModelRef;
    readonly context: PlanContext;
  }): Promise<ActionResult<CreatedBot>> {
    const refused = specGate(input.record, "duplicate");
    if (refused !== null) return failed(refused);
    let plan: NewBotPlan;
    try {
      plan = planDuplicate({ record: input.record, name: input.name, model: input.model, context: input.context });
    } catch (cause) {
      return failed(errorSentence(cause));
    }
    return createBot({ environmentId: input.environmentId, control: input.control, plan });
  }

  /** The record's state, or a first one for a Bot that has none (so it can be placed). */
  function stateOf(record: BotRecord, environmentId: EnvironmentId): BotState | null {
    if (record.state) return record.state;
    if (!record.project) return null;
    return adoptBotState({
      slug: record.slug,
      environmentId,
      projectId: record.project.id,
      workspaceRoot: record.workspaceRoot,
      homeThreadId: record.homeThread?.id ?? null,
      spec: record.spec,
      model: record.project.defaultModel,
      now: deps.now(),
    });
  }

  /** The state with a placement change, or why it can't be stored (a bad section or tag). */
  function placed(state: BotState, placement: Partial<BotState["placement"]>): ActionResult<BotState> {
    try {
      return { ok: true, value: withPlacement(state, placement, deps.now()) };
    } catch (cause) {
      return failed(errorSentence(cause, "Couldn't change where it shows. Try again."));
    }
  }

  /** Writes a record's state, over the revision it was read at (or as a first state). */
  const storeState = (control: ControlClient, record: BotRecord, state: BotState) =>
    control.putBotState(record.slug, botStateJson(state), record.state ? { ifMatch: record.stateRevision } : { create: true });

  /** A revision as either side sends it: the listing's bare one, or an ETag (`"…"`, `W/"…"`). */
  const bareRevision = (value: string | null | undefined) => (typeof value === "string" ? value.trim().replace(/^W\//, "").replace(/^"(.*)"$/, "$1") : null);

  /**
   * Right before a save writes anything (review of fresh-install r2 NEW-3): the Bot's state and
   * its bot.json must still be the ones the caller planned from (`record`, as the directory read
   * them, up to 30 s ago). T3's file and routine writes have no content precondition, and the
   * state's If-Match comes last, after bot.json and the routines changed: an edit saved meanwhile
   * (another tab or device, the edit page while the chat switches the model) would be overwritten
   * by this plan. So both are read again here; when either moved, nothing is written, the
   * directory is read again (the next try plans from what is there) and the caller says so.
   * Null when the save may go on.
   */
  async function changedSince(input: { readonly environmentId: EnvironmentId; readonly control: ControlClient; readonly record: BotRecord; readonly workspaceRoot: string }): Promise<string | null> {
    const { record } = input;
    // bot.json first: its read can wait for the server's connection, and the state read beside it would be old by then.
    const botJson = await deps.readBotJson(input.environmentId, input.workspaceRoot);
    const state = await input.control.botState(record.slug);
    if (!state.ok && state.status !== 404) return `Couldn't check the Bot before saving: ${state.error}`;
    if (!botJson.ok) return `Couldn't read bot.json before saving: ${botJson.error}`;
    const stateMoved = record.state === null ? state.ok : !state.ok || bareRevision(state.etag) !== bareRevision(record.stateRevision);
    const specMoved = (botJson.value === null ? null : integrityOf(botJson.value)) !== record.botJsonIntegrity;
    if (!stateMoved && !specMoved) return null;
    await deps.refresh(input.control);
    return CHANGED_ELSEWHERE;
  }

  /**
   * Saves the edit form: persona files and bot.json through T3, then the state. A bot.json
   * open-bots didn't write is only saved (made the baseline again) with `reviewed`: the owner
   * ticked that they checked every field. When a file a session loads at its start changed
   * (AGENTS.md, SOUL.md, IDENTITY.md, CLAUDE.md), the Bot's sessions restart so its next turn
   * reads them (real-Claude QA RC-02), right after the files are written.
   */
  async function saveBot(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    readonly plan: EditPlan;
    readonly reviewed?: boolean;
    /**
     * Generated files whose contents on disk no longer match what OpenBots recorded (the edit page's
     * folder check): rewriting one changes what a session loads even when the new text equals the
     * recorded digest.
     */
    readonly driftedFiles?: ReadonlyArray<string>;
    /** The Bot's reading voice (BotState `voice`): set it, or null clears it (the default voice); absent keeps it. */
    readonly voice?: BotState["voice"] | null;
    /** A template update or its undo (bot-kit bots/templateUpdate.ts): routine task id → its new prompt. */
    readonly routinePrompts?: Readonly<Record<string, string>>;
    /** A template update or its undo: its change to the stored state, on top of the save's own. */
    readonly withState?: (state: BotState) => BotState;
  }): Promise<ActionResult<SaveReport>> {
    const { environmentId, control, record, plan } = input;
    const refused = specGate(record, "save", { reviewed: input.reviewed === true });
    if (refused !== null) return failed(refused);
    if (!record.project) return failed(NOT_ON_COMPUTER);
    // What it plans over is still what is there (an edit saved meanwhile is never overwritten).
    const moved = await changedSince({ environmentId, control, record, workspaceRoot: record.project.workspaceRoot });
    if (moved !== null) return failed(moved);
    // A state change the launcher would refuse is refused here, before any file is written.
    const before = input.withState === undefined ? null : stateOf(record, environmentId);
    if (before !== null && input.withState !== undefined) {
      try {
        input.withState(editedBotState(before, plan, deps.now()));
      } catch (cause) {
        return failed(errorSentence(cause));
      }
    }
    const chatThreadIds = plan.model === null ? [] : await otherChats(environmentId, record);
    const updated = await deps.updateBot({
      environmentId,
      projectId: record.project.id,
      homeThreadId: record.homeThread?.id ?? null,
      workspaceRoot: record.project.workspaceRoot,
      files: plan.files,
      ...(plan.title === null ? {} : { title: plan.title }),
      ...(plan.model === null ? {} : { model: plan.model, chatThreadIds }),
      ...(input.routinePrompts === undefined || Object.keys(input.routinePrompts).length === 0 ? {} : { routinePrompts: input.routinePrompts }),
    });
    if (!updated.ok) return failed(`Couldn't save: ${updated.error}`);
    deps.primeBotJson(environmentId, record.project.workspaceRoot, plan.files["bot.json"] ?? "", record.project.id, record.state?.generated["bot.json"] ?? null);
    // The files are on disk now: the Bot's next turn should read them, whatever happens next.
    const drifted = (input.driftedFiles ?? []).filter((path) => path in plan.files && loadsAtSessionStart(path));
    const changedFiles = [...new Set([...changedSessionFiles(record.state?.generated ?? null, plan.files), ...drifted])].toSorted();
    const sessions =
      changedFiles.length === 0
        ? null
        : await deps.restartSessions({ environmentId, projectId: record.project.id, slug: record.slug, homeThreadId: record.homeThread?.id ?? null });
    const state = stateOf(record, environmentId);
    if (state) {
      const voiced = input.voice === undefined ? editedBotState(state, plan, deps.now()) : withVoice(editedBotState(state, plan, deps.now()), input.voice, deps.now());
      const stored = await storeState(control, record, input.withState === undefined ? voiced : input.withState(voiced));
      if (!stored.ok) {
        await deps.refresh(control);
        return failed(`The instructions were saved, but not its place in the sidebar: ${changedElsewhere(stored.status, stored.error)}`);
      }
    }
    await deps.refresh(control);
    return { ok: true, value: { changedFiles, sessions } };
  }

  /**
   * Moves a Bot to another model, everywhere it runs: the project default, the home thread and
   * every routine (`t3.bots.update` with a model), then BotState. For a Bot on an instance Bots
   * may no longer use (codex): one click to the bots instance.
   */
  async function moveBotProvider(input: { readonly environmentId: EnvironmentId; readonly control: ControlClient; readonly record: BotRecord; readonly model: ModelRef }): Promise<ActionResult> {
    const { environmentId, control, record, model } = input;
    if (!record.project) return failed(NOT_ON_COMPUTER);
    const updated = await deps.updateBot({
      environmentId,
      projectId: record.project.id,
      homeThreadId: record.homeThread?.id ?? null,
      workspaceRoot: record.project.workspaceRoot,
      model,
      // Every other chat moves with it (docs/hld/side-chats.md).
      chatThreadIds: await otherChats(environmentId, record),
    });
    if (!updated.ok) return failed(`Couldn't move it: ${updated.error}`);
    const state = stateOf(record, environmentId);
    if (state) {
      const stored = await storeState(control, record, withModelState(state, model, deps.now()));
      if (!stored.ok) {
        await deps.refresh(control);
        return failed(`It runs on the new model now, but its state wasn't saved: ${changedElsewhere(stored.status, stored.error)}`);
      }
    }
    await deps.refresh(control);
    return { ok: true, value: undefined };
  }

  /**
   * The chat's model switch after a run failed on a model this account can't use (the
   * model-unavailable card, fresh-install QA FI-02 and r2 NEW-3): the edit page's save with only
   * the model changed (`planEdit` from the Bot as it is, `saveBot`). So bot.json's provider hint
   * names the new model too (an export carries what runs), its digest is recorded in BotState, and
   * the project, the home thread and every routine move with it. Only bot.json is written: the
   * persona files don't name the model, and a hand edit to one stays as it is. A bot.json OpenBots
   * didn't write (or one changed since) is not rewritten here: Edit asks to review it first.
   */
  async function switchBotModel(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    readonly model: ModelRef;
    /** The driver of the model's instance (bot.json's provider hint names it). */
    readonly driver: string | null;
  }): Promise<ActionResult> {
    const { record, model } = input;
    if (record.spec === null) return failed("This Bot's bot.json can't be read: pick its model in Edit.");
    const refused = specGate(record, "save");
    if (refused !== null) return failed(`Not switched here. ${refused.replace(/: check every field.*$/, "")}: pick the model in Edit, where you can review it.`);
    let plan: EditPlan;
    try {
      const full = planEdit({ spec: record.spec, state: record.state, draft: { ...draftFromBot(record.spec, record.state, model), model }, driver: input.driver, current: modelOf(record) });
      // The model always (a partial move before left the routines behind), and bot.json alone.
      plan = { ...full, files: { [BOT_SPEC_FILE]: full.files[BOT_SPEC_FILE]! }, model };
    } catch (cause) {
      return failed(errorSentence(cause));
    }
    const saved = await saveBot({ environmentId: input.environmentId, control: input.control, record, plan });
    return saved.ok ? { ok: true, value: undefined } : saved;
  }

  /** The Bot's chats besides its home chat: every thread of its project, and the side chats it recorded. */
  async function otherChats(environmentId: EnvironmentId, record: BotRecord): Promise<ReadonlyArray<string>> {
    let listed: ReadonlyArray<string> = [];
    if (record.project) {
      try {
        listed = await deps.projectThreadIds({ environmentId, projectId: record.project.id });
      } catch {
        listed = [];
      }
    }
    // The home thread moves on its own (updateBot's homeThreadId).
    const home = new Set<string>([record.homeThread?.id, record.state?.homeThreadId].flatMap((id) => (typeof id === "string" ? [id] : [])));
    return [...new Set<string>([...listed, ...(record.state?.chatThreadIds ?? [])])].filter((id) => !home.has(id));
  }

  /** Pins, hides, sections or tags a Bot (BotState only; T3 is untouched). */
  async function placeBot(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    readonly placement: Partial<BotState["placement"]>;
  }): Promise<ActionResult> {
    const state = stateOf(input.record, input.environmentId);
    if (state === null) return failed(NOT_ON_COMPUTER);
    const next = placed(state, input.placement);
    if (!next.ok) return next;
    const stored = await storeState(input.control, input.record, next.value);
    await deps.refresh(input.control);
    return stored.ok ? { ok: true, value: undefined } : failed(changedElsewhere(stored.status, stored.error));
  }

  /**
   * Changes a Bot's placement by slug, without a record in hand (palette commands, the roster):
   * reads its stored state and writes it back over that revision. "missing" when the Bot has no
   * state yet (the caller can fall back to `placeBot` with a record, which adopts one).
   */
  async function setPlacementBySlug(
    control: ControlClient,
    slug: string,
    placement: Partial<BotState["placement"]>,
  ): Promise<ActionResult | { readonly ok: false; readonly error: "missing" }> {
    const read = await control.botState(slug);
    if (!read.ok) return read.status === 404 ? { ok: false, error: "missing" } : failed(read.error);
    let state: BotState;
    try {
      state = decodeBotState(read.value);
    } catch (cause) {
      return failed(STATE_UNREADABLE);
    }
    const next = placed(state, placement);
    if (!next.ok) return next;
    const written = await control.putBotState(slug, botStateJson(next.value), { ifMatch: read.etag ?? null });
    await deps.refresh(control);
    return written.ok ? { ok: true, value: undefined } : failed(changedElsewhere(written.status, written.error));
  }

  /**
   * Deletes a Bot: its routines, T3 project and threads; its folder (only inside the launcher's
   * Bot root, and never one holding a git checkout) and with it, outside the folder, Claude's
   * transcripts of its sessions and T3's logs of its threads (the launcher reads the threads from
   * the stored state, so this runs before the state goes); its connector state and caps, then its
   * BotState. Stops at the first failure, so the next try can finish (the record stays until the
   * state goes). What the launcher couldn't remove of the transcripts never stops it: it is in the report.
   * A page that reloads or closes midway leaves no row behind (QA a-01): the capture records the
   * delete as started, the launcher's folder delete takes the connectors, caps and state with it
   * (the steps after it here find nothing left), and the directory finishes one cut off between
   * the project and the folder (`finishCutDeletes`).
   */
  async function deleteBot(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    /** Every spelling of the launcher's Bot root. */
    readonly roots: ReadonlyArray<string>;
  }): Promise<ActionResult<DeleteReport>> {
    const { environmentId, control, record } = input;
    let routinesDeleted = 0;
    const managed = input.roots.some((root) => normalizeFolder(record.workspaceRoot) === `${normalizeFolder(root)}/${record.slug}`);
    if (record.project) {
      // The launcher lists every chat of the Bot from the server first (side chats, routines'
      // fresh-chat runs), so the folder delete sweeps their logs too. Not a stop: without it they
      // follow the server's own retention.
      if (managed) await control.captureBotChats(record.slug).catch(() => undefined);
      const removed = await deps.removeBot({ environmentId, projectId: record.project.id });
      if (!removed.ok) return failed(`Couldn't delete the Bot on the server: ${removed.error}`);
      routinesDeleted = removed.value.routinesDeleted;
    }
    let transcripts: BotTranscriptsRemoval | null = null;
    if (managed) {
      const folder = await control.removeBotFolder(record.slug);
      if (!folder.ok) {
        await deps.refresh(control);
        return failed(`The Bot is gone from the server, but its folder stayed: ${folder.error}`);
      }
      transcripts = folder.value.transcripts ?? null;
    }
    const connectors = await control.removeConnectors(record.slug);
    if (!connectors.ok && connectors.status !== 404) {
      await deps.refresh(control);
      return failed(`The Bot is gone, but its connector settings stayed (${connectors.error}). Delete again to finish.`);
    }
    // Its caps and today's counts (R3-015). Not a stop: the launcher keys them by the Bot's
    // identity, so a leftover never applies to a new Bot made on this slug.
    await control.removeBotLimits(record.slug);
    const state = await control.removeBotState(record.slug);
    deps.invalidateBotJson(environmentId, record.workspaceRoot);
    await deps.refresh(control);
    if (!state.ok) return failed(`The Bot is gone, but its local state stayed: ${state.error}`);
    return { ok: true, value: { folderKept: managed ? null : record.workspaceRoot, routinesDeleted, transcripts } };
  }

  const setHiddenBySlug = (control: ControlClient, slug: string, hidden: boolean) => setPlacementBySlug(control, slug, { hidden });

  /**
   * Re-reads a Bot's stored state, applies `update` (null: nothing to change) and writes it over
   * that revision, once more on a race. "missing" when the Bot has no stored state. Never throws.
   */
  async function updateStateBySlug(control: ControlClient, slug: string, update: (state: BotState) => BotState | null): Promise<ActionResult<{ readonly changed: boolean }> | { readonly ok: false; readonly error: "missing" }> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const read = await control.botState(slug);
      if (!read.ok) return read.status === 404 ? { ok: false, error: "missing" } : failed(read.error);
      let state: BotState;
      try {
        state = decodeBotState(read.value);
      } catch (cause) {
        return failed(STATE_UNREADABLE);
      }
      const next = update(state);
      if (next === null) return { ok: true, value: { changed: false } };
      const written = await control.putBotState(slug, botStateJson(next), { ifMatch: read.etag ?? null });
      if (written.ok) return { ok: true, value: { changed: true } };
      if (written.status !== 412 || attempt >= 1) return failed(changedElsewhere(written.status, written.error));
    }
    return failed(CHANGED_ELSEWHERE);
  }

  /** Takes the star off every Bot but `slug` (the launcher's listing says which have one): the slugs it took it from. */
  async function clearOtherStars(control: ControlClient, slug: string): Promise<ActionResult<ReadonlyArray<string>>> {
    const listing = await control.listBots();
    if (!listing.ok) return failed(listing.error);
    const starred = listing.value.bots.filter((entry) => entry.botId !== slug && (entry.state as { primary?: unknown } | null)?.primary === true).map((entry) => entry.botId);
    const cleared: Array<string> = [];
    for (const other of starred) {
      const result = await updateStateBySlug(control, other, (state) => (state.primary ? withPrimary(state, false, deps.now()) : null));
      if (!result.ok && result.error !== "missing") return failed(result.error);
      if (result.ok && result.value.changed) cleared.push(other);
    }
    return { ok: true, value: cleared };
  }

  /**
   * Makes a Bot the primary one, or not (bots/primary.ts). At most one: starring takes the star off
   * every other Bot first, then sets it (a stop half way leaves two, which `primaryBotSlug` reads
   * the same everywhere). `unstarred`: the Bots that lost it (their Look ahead routines turn off).
   */
  async function setPrimaryBySlug(control: ControlClient, slug: string, primary: boolean): Promise<ActionResult<{ readonly unstarred: ReadonlyArray<string> }>> {
    const unstarred: Array<string> = [];
    if (primary) {
      const cleared = await clearOtherStars(control, slug);
      if (!cleared.ok) {
        await deps.refresh(control);
        return failed(cleared.error);
      }
      unstarred.push(...cleared.value);
    }
    const written = await updateStateBySlug(control, slug, (state) => (state.primary === primary ? null : withPrimary(state, primary, deps.now())));
    await deps.refresh(control);
    if (!written.ok) return failed(written.error === "missing" ? NOT_SAVED_YET : written.error);
    if (!primary) unstarred.push(slug);
    return { ok: true, value: { unstarred } };
  }

  /** Records the owner's Not now or Dismiss on an offer (BotState.offers), so it doesn't come back. */
  async function markOfferBySlug(control: ControlClient, slug: string, offer: string, outcome: BotOfferMark["outcome"]): Promise<ActionResult> {
    const written = await updateStateBySlug(control, slug, (state) => (state.offers?.some((mark) => mark.offer === offer && mark.outcome === outcome) ? null : withOfferMark(state, offer, outcome, deps.now())));
    await deps.refresh(control);
    if (!written.ok) return failed(written.error === "missing" ? NOT_SAVED_YET : written.error);
    return { ok: true, value: undefined };
  }

  /**
   * Sets the fallback models the owner picked (BotState.fallback; null: none, the key left out), over
   * the stored state's revision (docs/design/fallback.md). The computer's own write: a phone can't.
   */
  async function setFallbackBySlug(control: ControlClient, slug: string, fallback: BotFallbackSetting | null): Promise<ActionResult> {
    const same = (state: BotState) => JSON.stringify(state.fallback ?? null) === JSON.stringify(fallback);
    const written = await updateStateBySlug(control, slug, (state) => {
      if (same(state)) return null;
      const { fallback: _old, ...rest } = state;
      return fallback === null ? { ...rest, updatedAt: deps.now() } : { ...rest, fallback, updatedAt: deps.now() };
    });
    await deps.refresh(control);
    if (!written.ok) return failed(written.error === "missing" ? NOT_SAVED_YET : written.error);
    return { ok: true, value: undefined };
  }

  /**
   * Adds where a draft just went (chat `DestinationView.keys`) to the Bot's known destinations
   * (BotState, hashes only), so the next draft to the same place doesn't flag a first send. Reads
   * the stored state and writes it back over that revision, once more if something else wrote in
   * between. "missing" when the Bot has no stored state.
   */
  async function rememberDestinationsBySlug(
    control: ControlClient,
    slug: string,
    keys: ReadonlyArray<string>,
    /** This install's salt (the launcher's `destinationSalt`): ids are salted per install. */
    salt: string,
  ): Promise<ActionResult | { readonly ok: false; readonly error: "missing" }> {
    if (keys.length === 0) return { ok: true, value: undefined };
    for (let attempt = 0; ; attempt += 1) {
      const read = await control.botState(slug);
      if (!read.ok) return read.status === 404 ? { ok: false, error: "missing" } : failed(read.error);
      let state: BotState;
      try {
        state = decodeBotState(read.value);
      } catch (cause) {
        return failed(STATE_UNREADABLE);
      }
      const before = state.knownDestinations ?? [];
      const knownDestinations = rememberDestinations(before, keys, salt);
      if (knownDestinations.length === before.length && knownDestinations.every((id, index) => id === before[index])) return { ok: true, value: undefined };
      const written = await control.putBotState(slug, botStateJson({ ...state, knownDestinations, updatedAt: deps.now() }), { ifMatch: read.etag ?? null });
      if (written.ok) {
        await deps.refresh(control);
        return { ok: true, value: undefined };
      }
      if (written.status !== 412 || attempt >= 1) return failed(changedElsewhere(written.status, written.error));
    }
  }

  /**
   * Records the intro's outcome over the stored state: re-read, then If-Match, once more on a
   * race (a placement change, or another tab that got there first). True when it's recorded.
   * Only over a state whose intro is `from` (pending: the first send; sent: a restart's new id).
   */
  async function storeIntro(
    control: ControlClient,
    slug: string,
    intro: BotIntro | ((current: BotIntro) => BotIntro),
    from: BotIntro["status"] = "pending",
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const read = await control.botState(slug);
      if (!read.ok) return false;
      let state: BotState;
      try {
        state = decodeBotState(read.value);
      } catch {
        return false;
      }
      if (state.intro?.status !== from) return true;
      const next = typeof intro === "function" ? intro(state.intro) : intro;
      const written = await control.putBotState(slug, botStateJson(withIntro(state, next, deps.now())), { ifMatch: read.etag ?? null });
      if (written.ok) return true;
      if (written.status !== 412) return false;
    }
    return false;
  }

  /**
   * Records OpenBot's first run (bot-kit `bots/firstRun.ts`) over the stored state: re-read, then
   * If-Match, once more on a race. `update` gets the stored first run and returns the next one, or
   * null to leave it (already past that step). Never throws.
   */
  async function storeFirstRun(control: ControlClient, slug: string, update: (current: BotFirstRun) => BotFirstRun | null): Promise<ActionResult> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const read = await control.botState(slug);
      if (!read.ok) return failed(read.error);
      let state: BotState;
      try {
        state = decodeBotState(read.value);
      } catch (cause) {
        return failed(STATE_UNREADABLE);
      }
      if (state.firstRun === undefined) return { ok: true, value: undefined };
      const next = update(state.firstRun);
      if (next === null) return { ok: true, value: undefined };
      const written = await control.putBotState(slug, botStateJson({ ...state, firstRun: next, updatedAt: deps.now() }), { ifMatch: read.etag ?? null });
      if (written.ok) {
        await deps.refresh(control);
        return { ok: true, value: undefined };
      }
      if (written.status !== 412 || attempt >= 1) return failed(changedElsewhere(written.status, written.error));
    }
    return failed(CHANGED_ELSEWHERE);
  }

  /**
   * What Connect apps can offer here, read from the same launcher answers Connect apps draws
   * (`/v1/executor`, its feed and its apps; bot-kit `appsListedHere`), so the intro names only
   * apps the owner can find there and, where apps can't run, none. Null when unknown.
   */
  async function readAppsHere(control: ControlClient): Promise<IntroAppsHere | null> {
    const status = await control.executor();
    if (!status.ok) return null;
    const on = status.value.configured === true && status.value.reachable;
    const [available, catalog] = on ? await Promise.all([control.availableApps(), control.executorCatalog()]) : [null, null];
    return appsListedHere({ status: status.value, entries: available?.ok ? available.value.entries : null, apps: catalog?.ok ? catalog.value.apps : null });
  }

  /**
   * Starts a Bot's intro again after it was cut off (RC-17; bot-kit `introCutOff`: a server
   * restart or Stop interrupted the intro's turn, or it failed, and nothing came after it). The
   * chat offers it only then; here the state must say the intro was sent (a pending one is the
   * hello, which sends nothing; a skipped one never comes). `attempt` (2, 3…) fixes the new turn's ids,
   * so a second tab restarting it too is replayed by T3, never a second turn. The text says it is
   * a restart and asks no questions. BotState records the new id.
   */
  function restartIntro(input: {
    readonly environmentId: EnvironmentId;
    readonly control: ControlClient;
    readonly record: BotRecord;
    readonly driver: string | null;
    readonly attempt: number;
    readonly providerProblem?: string | null;
  }): Promise<ActionResult> {
    const key = `${input.environmentId}/${input.record.slug}`;
    const running = restartsInFlight.get(key);
    if (running) return running;
    const attempt = restartIntroOnce(input).finally(() => restartsInFlight.delete(key));
    restartsInFlight.set(key, attempt);
    return attempt;
  }
  const restartsInFlight = new Map<string, Promise<ActionResult>>();

  async function restartIntroOnce(input: Parameters<typeof restartIntro>[0]): Promise<ActionResult> {
    const { environmentId, control, record } = input;
    const thread = record.homeThread;
    if (record.state?.intro?.status !== "sent" || thread === null || record.spec === null) return failed("This Bot has no intro to restart.");
    if (input.providerProblem) return failed(input.providerProblem);
    if (!Number.isInteger(input.attempt) || input.attempt < 2) return failed("Only an intro that was cut off can be restarted.");
    const apps = await control.connectors(record.slug);
    const granted: ReadonlyArray<IntroGrant> | null = apps.ok ? (apps.value.allowlist?.apps ?? []) : apps.status === 404 ? [] : null;
    const appsHere = input.driver === "codex" ? null : await readAppsHere(control);
    const ids = introIds(thread.id, input.attempt);
    const sent = await deps.sendMessage({
      environmentId,
      threadId: thread.id,
      text: introMessage({ spec: record.spec, template: introTemplateOf(record.state), driver: input.driver, granted, appsHere }),
      commandId: ids.commandId,
      messageId: ids.messageId,
      dispatchMode: "start",
    });
    if (!sent.ok) {
      // T3 certainly didn't run it (`sendFailure` "refused" or "not-sent"); after a refusal it
      // refuses this command id for good: record the attempt, so the next Restart takes the next
      // one (RC-17 follow-up).
      if (sendFailure(sent) !== "unknown") {
        await storeIntro(control, record.slug, (current) => withAttempt(current, input.attempt), "sent");
        await deps.refresh(control);
      }
      return failed(`Couldn't restart ${record.spec.name}'s intro: ${sent.error}`);
    }
    await storeIntro(control, record.slug, (current) => ({ ...current, status: "sent", at: deps.now(), messageId: ids.messageId }), "sent");
    await deps.refresh(control);
    return { ok: true, value: undefined };
  }

  return { createBot, duplicateBot, saveBot, switchBotModel, moveBotProvider, placeBot, setPlacementBySlug, setHiddenBySlug, setPrimaryBySlug, markOfferBySlug, setFallbackBySlug, deleteBot, rememberDestinationsBySlug, restartIntro, storeFirstRun };
}

export interface DeleteReport {
  /** The folder was outside the launcher's Bot root and was left in place. */
  readonly folderKept: string | null;
  readonly routinesDeleted: number;
  /**
   * What the folder delete removed outside the folder (Claude's transcripts, T3's logs of its
   * chats), `kept` what it couldn't and why; null when the folder wasn't the launcher's to delete
   * (then none of it is touched) or the launcher predates it.
   */
  readonly transcripts: BotTranscriptsRemoval | null;
}

/** The model a record runs on (state, else the project's default). */
export function modelOf(record: BotRecord): ModelRef | null {
  const project = record.project?.defaultModel ?? null;
  if (record.state?.providerInstanceId && record.state.model) {
    // BotState names the model; T3's project default keeps its options (the effort) with it.
    const same = project !== null && project.instanceId === record.state.providerInstanceId && project.model === record.state.model;
    return same ? project : { instanceId: record.state.providerInstanceId, model: record.state.model };
  }
  return project;
}

/**
 * Why nothing may be sent to a Bot on `model` (QA-2 B3): this host's models are restricted (the
 * launcher's `models`) and it isn't one of them, so Claude would quietly run its own default
 * instead (prefs `modelUnavailableHere`); else null. The intro, its restart, a routine proposal and
 * Run now take it as a provider problem; the chat shows the switch.
 */
export function botModelProblem(model: ModelRef | null | undefined, models: BotsModels | null | undefined): string | null {
  return model && modelUnavailableHere(model, BOTS_PROVIDER_INSTANCE_ID, models) ? `${model.model} isn't available on this computer: switch to a model that works here first.` : null;
}
