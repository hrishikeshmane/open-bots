/**
 * The Bot lifecycle actions with the app's real dependencies (see lifecycleCore.ts): the
 * adapter's `t3.bots.*` commands and the Bot directory's cache. No React here; pages and the
 * roster call these and render the result.
 */
import { placementIssue, type BotRecord } from "@open-bots/bot-kit/bots";
import type { BotsModels } from "@open-bots/bot-kit/control";
import type { RosterPlacement } from "@open-bots/bot-kit/domain";
import { movedBotModel } from "@open-bots/bot-kit/prefs";
import { visitWatermark } from "@open-bots/bot-kit/roster";
import { randomUUID } from "@open-bots/bot-ui/lib/utils";

import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, type ProviderView } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { runtimeConfig } from "../../connection/runtimeConfig";
import { launcherControlClient } from "../../connection/control";
import { appAtomRegistry } from "../atomRegistry";
import { runCommand } from "../commands";
import { failedSentence } from "../errorSentence";
import { invalidateBotJson, lastBotRecord, MISSING_FILE, primeBotJson, refreshBotDirectory } from "./directory";
import { botName } from "./knownNames";
import { botModelProblem, makeLifecycle, modelOf, type ActionResult } from "./lifecycleCore";
import { beginCreate } from "./cutCreates";
import { restartBotSessions } from "./sessions";

export { botModelProblem, modelOf, type ActionResult, type DeleteReport, type SaveReport, type SessionRestartReport } from "./lifecycleCore";

export const { createBot, duplicateBot, saveBot, switchBotModel, moveBotProvider, placeBot, setPlacementBySlug, setHiddenBySlug, setPrimaryBySlug, markOfferBySlug, setFallbackBySlug, deleteBot, rememberDestinationsBySlug, restartIntro, storeFirstRun } = makeLifecycle({
  createWorkspace: (input) => runCommand(t3.bots.createWorkspace, input),
  updateBot: (input) => runCommand(t3.bots.update, input),
  removeBot: (input) => runCommand(t3.bots.remove, input),
  sendMessage: (input) => runCommand(t3.thread.send, input),
  refresh: refreshBotDirectory,
  primeBotJson,
  invalidateBotJson,
  readBotJson: async (environmentId, workspaceRoot) => {
    const read = await runCommand(t3.files.read, { environmentId, workspaceRoot, path: "bot.json" });
    // No bot.json there reads as none, as the directory reads it.
    return read.ok ? { ok: true, value: read.value.contents } : MISSING_FILE.test(read.error) ? { ok: true, value: null } : read;
  },
  restartSessions: restartBotSessions,
  projectThreadIds: async ({ environmentId, projectId }) => {
    const shell = appAtomRegistry.get(t3.shell.atom(environmentId));
    const archived = await runCommand(t3.bots.archivedThreadIds, { environmentId, projectId });
    return [...shell.threads.filter((thread) => thread.projectId === projectId).map((thread) => thread.id as string), ...(archived.ok ? archived.value : [])];
  },
  beginCreate,
  newId: () => randomUUID(),
  now: () => new Date().toISOString(),
});

/** Dev builds and dev-mode launchers may also run Bots on the fake agent (never another instance). */
export const devBotProvider = (): boolean => import.meta.env.DEV || runtimeConfig().allowAnyBotProvider === true;

/**
 * Why a Bot may not run on `instanceId`, or null (only claude-bots and codex-bots, plus the fake
 * agent in dev; t3-adapter `botProviderRefusal`). null for no instance at all.
 */
export const botProviderProblem = (instanceId: string | null | undefined): string | null =>
  instanceId ? botProviderRefusal(instanceId, { dev: devBotProvider() }) : null;


/** What stops anything being sent into a Bot's home chat: its instance, else its model (the thread's, else the stored one). */
export const botSendProblem = (record: BotRecord, models: BotsModels | null | undefined): string | null =>
  botProviderProblem(record.homeThread?.providerInstanceId ?? record.state?.providerInstanceId) ?? botModelProblem(record.homeThread?.model ?? modelOf(record), models);

/**
 * Where a Bot on a disallowed instance moves: the bots instance's lightest model (`movedBotModel`,
 * CP-04), with `proven` (`useProvenModels`) as Edit's provider select passes it, so both pick alike.
 */
export function botsInstanceModel(providers: ReadonlyArray<ProviderView>, proven: ReadonlySet<string> | null): { readonly instanceId: string; readonly model: string } {
  const bots = providers.find((provider) => provider.instanceId === BOTS_PROVIDER_INSTANCE_ID);
  const model = movedBotModel(bots?.models ?? [], { proven });
  return { instanceId: BOTS_PROVIDER_INSTANCE_ID, model };
}

/** A roster placement change: pin, hide, section, tag (the chip by the name). */
export interface BotPlacementPatch {
  readonly pinned?: boolean;
  readonly hidden?: boolean;
  /** null or "" for none. */
  readonly section?: string | null;
  /** The Tag chip; null or "" for none. */
  readonly tag?: string | null;
}

const PATCH_KEYS = new Set(["pinned", "hidden", "section", "tag"]);
/** A Bot as a person names it (its spec's name; the slug only for one never seen). */
const nameOf = (slug: string) => botName(lastBotRecord(slug)?.record ?? null, slug);
const trimmedOrNull = (value: string | null) => (value === null || value.trim() === "" ? null : value.trim());

/** The stored placement fields for a patch, or why the patch is not one (never throws). */
function placementOf(patch: unknown): { readonly ok: true; readonly value: Partial<RosterPlacement> } | { readonly ok: false; readonly error: string } {
  if (patch === null || typeof patch !== "object" || Array.isArray(patch)) return { ok: false, error: "A placement change must be an object." };
  const value = patch as Record<string, unknown>;
  const unknown = Object.keys(value).find((key) => !PATCH_KEYS.has(key));
  if (unknown !== undefined) return { ok: false, error: `“${unknown.slice(0, 40)}” is not a placement field (pinned, hidden, section, tag).` };
  for (const key of ["section", "tag"] as const) {
    if (value[key] !== undefined && value[key] !== null && typeof value[key] !== "string") return { ok: false, error: `${key} must be text or null.` };
  }
  const placement = {
    ...(value["pinned"] === undefined ? {} : { pinned: value["pinned"] }),
    ...(value["hidden"] === undefined ? {} : { hidden: value["hidden"] }),
    ...(value["section"] === undefined ? {} : { section: trimmedOrNull(value["section"] as string | null) }),
    ...(value["tag"] === undefined ? {} : { label: trimmedOrNull(value["tag"] as string | null) }),
  };
  const issue = placementIssue(placement);
  return issue === null ? { ok: true, value: placement as Partial<RosterPlacement> } : { ok: false, error: issue };
}

/**
 * Pins, hides, sections or tags a Bot by slug (BotState only, written over the revision it was
 * read at; T3 is untouched). A Bot without a stored state yet gets one adopted from its record.
 * For the roster's row actions (F1). Never throws: bad input (a section or tag with a line break
 * or a bidi control, a non-boolean pin) is `{ ok: false, error }`.
 */
export async function updateBotState(slug: string, patch: BotPlacementPatch): Promise<ActionResult> {
  try {
    const placement = placementOf(patch);
    if (!placement.ok) return placement;
    const control = launcherControlClient();
    if (control === null) return { ok: false, error: "Connect this browser again to change Bots." };
    const result = await setPlacementBySlug(control, slug, placement.value);
    if (result.ok || result.error !== "missing") return result;
    const known = lastBotRecord(slug);
    if (known === null) return { ok: false, error: `${nameOf(slug)} isn't in your Bots any more. Reload the page, then try again.` };
    return await placeBot({ environmentId: known.environmentId, control, record: known.record, placement: placement.value });
  } catch (cause) {
    return { ok: false, error: failedSentence(`Couldn't change ${nameOf(slug)}`, cause) };
  }
}

/**
 * Remembers where a draft just went (the chat's `DestinationView.keys`, after Send succeeded), so
 * the Bot's next draft there doesn't flag a first send. BotState only, as hashes. Never throws;
 * a Bot without a stored state keeps no history (`{ ok: false }`).
 */
export async function rememberSentDestinations(slug: string, keys: ReadonlyArray<string>, salt: string | null): Promise<ActionResult> {
  try {
    // A launcher without a salt keeps no history (every destination stays a first send).
    if (salt === null) return { ok: false, error: "This version of OpenBots keeps no known destinations." };
    const control = launcherControlClient();
    if (control === null) return { ok: false, error: "Connect this browser again." };
    const result = await rememberDestinationsBySlug(control, slug, keys, salt);
    return result.ok || result.error !== "missing" ? result : { ok: false, error: `“${slug}” has no stored state to remember destinations in.` };
  } catch (cause) {
    return { ok: false, error: failedSentence(`Couldn't remember where ${nameOf(slug)} sent`, cause) };
  }
}

/** Marks a Bot's home chat read (now), for the roster's "mark read". Never throws. */
export async function markBotRead(slug: string): Promise<ActionResult> {
  try {
    const known = lastBotRecord(slug);
    const thread = known?.record.homeThread;
    if (!known || !thread) return { ok: false, error: "This Bot has no home chat yet." };
    // The shell row's own time, as T3 web does: a client clock behind the server's would leave it unread.
    const visitedAt = visitWatermark(thread) ?? new Date().toISOString();
    const result = await runCommand(t3.thread.markVisited, { environmentId: known.environmentId, threadId: thread.id, visitedAt });
    return result.ok ? { ok: true, value: undefined } : { ok: false, error: result.error };
  } catch (cause) {
    return { ok: false, error: failedSentence(`Couldn't mark ${nameOf(slug)} read`, cause) };
  }
}
