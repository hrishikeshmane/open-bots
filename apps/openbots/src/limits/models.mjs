// Routines on a model this host can't run (QA-2 B3 review). Where the host's models are restricted
// (the bots settings' `modelOverrides`, as on Bedrock: botsSettings `botsModelsInfo`), Claude
// quietly runs its own default (Opus) for a model outside them, and T3 fires a scheduled routine
// by itself. So the limits worker, at every look, pauses each enabled routine of a Bot whose OWN
// model is on the bots instance and not among the host's models (T3 `setEnabled(false)`, with the
// same fresh read and `updatedAt` check as the cap's pauses), and says so once per routine and
// model (a `model-paused` event: one needs-you push). It never resumes one: the owner does, once the
// routine is on a model that works here (bot-web refuses Resume before that, and the cap's resumes,
// at midnight or Raise and resume, skip it too). A routine the owner paused is never touched.
//
// T3 has no pre-run hook: a routine due within one look of being put on such a model can still
// fire once. The guard is the launcher's, so it holds with every browser closed.
import { BOTS_INSTANCE_ID } from "../control/config.mjs";

/** Whether `model` (a routine's `{ instanceId, model }`) can't run on this host: restricted models, and not one of them. */
export function modelBlocked(model, models) {
  return (
    model !== null &&
    typeof model === "object" &&
    model.instanceId === BOTS_INSTANCE_ID &&
    typeof model.model === "string" &&
    models?.restricted === true &&
    Array.isArray(models.available) &&
    !models.available.includes(model.model)
  );
}

/** The routine's pause reason, as bot-web shows it too. */
export const modelPauseReason = (model) => `Paused: ${model} isn't available on this computer`;

/** The event's dedupe key: one push per routine and model (a routine moved to another unavailable model is new news). */
export const modelPauseKey = (routineId, model) => `model:${routineId}:${model}`;

/**
 * Pauses the enabled routines of `bots` whose own model is blocked here. `t3`: the worker's session
 * (`listRoutines`, `setEnabled`); `routines`: the cycle's list (each read fresh again before its
 * pause). Returns the events, one per routine this call paused: `{ botId, key, type: "model-paused",
 * at, routineId, model, text }` (no title: pushes never carry routine titles). Never throws for one
 * routine (logged; the next look tries again).
 */
export async function pauseBlockedRoutines({ t3, bots, routines, models, now = () => Date.now(), log = () => {} }) {
  if (models?.restricted !== true) return [];
  const events = [];
  const byProject = new Map(bots.map((bot) => [bot.projectId, bot]));
  for (const routine of routines) {
    const bot = byProject.get(routine.projectId);
    if (bot === undefined || routine.enabled !== true || !modelBlocked(routine.model, models)) continue;
    try {
      // Fresh: the owner may have paused it (or moved it to a model that works) since the list.
      const row = (await t3.listRoutines()).find((candidate) => candidate.id === routine.id) ?? null;
      if (row === null || row.enabled !== true || !modelBlocked(row.model, models)) continue;
      const started = now();
      const view = await t3.setEnabled(row.id, false);
      const at = Date.parse(view?.updatedAt ?? "");
      if (view?.enabled !== false || !Number.isFinite(at) || at < started) continue;
      log(`routines: paused ${row.id} of ${bot.botId}: its model ${row.model.model} isn't available on this computer`);
      events.push({
        botId: bot.botId,
        key: modelPauseKey(row.id, row.model.model),
        type: "model-paused",
        at: view.updatedAt,
        routineId: row.id,
        model: row.model.model,
        text: `A routine of ${bot.botId} is paused: ${row.model.model} isn't available on this computer.`,
      });
    } catch (error) {
      log(`routines: could not pause ${routine.id} of ${bot.botId} (its model isn't available here): ${error?.message ?? error}`);
    }
  }
  return events;
}

/** An option id or value T3 keeps with a model ("effort", "reasoningEffort", "thought_level"; "medium"). */
const OPTION_PART = /^[A-Za-z0-9_.:-]{1,64}$/;

/**
 * A model choice to hand T3 again (a new chat, a routine): its instance, its model and the options T3
 * keeps with it (the effort), checked, at most eight. A chat or routine the launcher makes for a Bot
 * runs on what its home chat runs on, effort included: copying only `{ instanceId, model }` dropped
 * the Bot's effort (Medium by default, bot-kit prefs DEFAULT_BOT_EFFORT) so the provider chose one.
 * Null for anything that isn't a model.
 */
export function modelChoiceOf(model) {
  if (model === null || typeof model !== "object" || typeof model.instanceId !== "string" || typeof model.model !== "string") return null;
  const options = (Array.isArray(model.options) ? model.options.slice(0, 8) : [])
    .filter((option) => option !== null && typeof option === "object" && typeof option.id === "string" && OPTION_PART.test(option.id) && (typeof option.value === "boolean" || (typeof option.value === "string" && OPTION_PART.test(option.value))))
    .map((option) => ({ id: option.id, value: option.value }));
  return { instanceId: model.instanceId, model: model.model, ...(options.length > 0 ? { options } : {}) };
}
