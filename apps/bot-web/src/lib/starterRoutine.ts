/**
 * `~/lib/starterRoutine`: Turn on for a template Bot's paused starter routine (bot-kit
 * `bots/starter.ts`, features/chat/StarterOffer.tsx). It saves the existing routine through the
 * dialog's own path (`saveRoutine`: written paused, its record on the owner's clock, then resumed)
 * at the template's time on the owner's clock, after the form's own check; then the offer is marked
 * in the Bot's ledger so it never comes back, even if the routine is paused again later.
 */
import { starterOfferId, type StarterOffer } from "@open-bots/bot-kit/bots";
import { checkDraft, draftFromWhen, isTimeZone, type RoutineTarget } from "@open-bots/bot-kit/routines";
import type { RoutineView } from "@open-bots/t3-adapter";

import { markOffer } from "./bots";
import { saveRoutine, type SaveRoutineResult } from "./routineClock";

export async function turnOnStarter(input: {
  readonly slug: string;
  readonly target: RoutineTarget;
  readonly offer: StarterOffer;
  /** The routine as T3 lists it now (its words may have been edited since the template). */
  readonly task: Pick<RoutineView, "title" | "prompt" | "threadId">;
  /** The install's zone (`installZone`); the template's own zone wins when it names one. */
  readonly zone: string;
}): Promise<SaveRoutineResult> {
  const { offer, task } = input;
  const zone = offer.zone !== null && isTimeZone(offer.zone) ? offer.zone : input.zone;
  const draft = { ...draftFromWhen({ title: task.title, prompt: task.prompt, enabled: true }, offer.when), ...(task.threadId === null ? { runsIn: "fresh-chat" as const } : {}) };
  const check = checkDraft(draft, { timeZone: zone, nowMs: Date.now() });
  if (!check.ok) return { ok: false, error: Object.values(check.errors)[0] ?? "It can't be saved as it is." };
  const saved = await saveRoutine({ slug: input.slug, target: input.target, draft, when: check.when, zone, id: offer.taskId, source: null });
  if (saved.ok) void markOffer(input.slug, starterOfferId(offer.routineId), "dismissed");
  return saved;
}
