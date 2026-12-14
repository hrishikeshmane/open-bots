/**
 * The primary Bot (bot-kit `bots/primary.ts`): the roster's star, written to BotState through the
 * launcher (`setPrimaryBySlug`), with its Look ahead routine following it. Removing the star (or
 * moving it to another Bot) turns that routine off through T3's `setEnabled(false)`, never a
 * delete. Starring turns nothing on: the Bot's home chat offers Look ahead again
 * (features/chat/PrimaryOffer.tsx), and its Create turns that same routine back on.
 */
import type { BotOfferMark } from "@open-bots/bot-kit/domain";
import type { EnvironmentId } from "@open-bots/t3-adapter";

import { t3 } from "../../connection/client";
import { launcherControlClient } from "../../connection/control";
import { runCommand } from "../commands";
import { refreshRoutineClock } from "../routineClock";
import { failedSentence } from "../errorSentence";
import { lastBotRecord } from "./directory";
import { botName } from "./knownNames";
import { markOfferBySlug, setPrimaryBySlug, type ActionResult } from "./lifecycle";
import { lookAheadToggles } from "./primaryCore";

export { lookAheadRoutineId, lookAheadToggles, primarySlugOf } from "./primaryCore";

/** Stars a Bot (or takes its star away); the Bots that lost it have their Look ahead routines turned off. Never throws. */
export async function setPrimary(slug: string, primary: boolean): Promise<ActionResult> {
  try {
    const control = launcherControlClient();
    if (control === null) return { ok: false, error: "Connect this browser again to change Bots." };
    const environmentId: EnvironmentId | null = lastBotRecord(slug)?.environmentId ?? null;
    const result = await setPrimaryBySlug(control, slug, primary);
    if (!result.ok) return result;
    if (environmentId === null) return { ok: true, value: undefined };
    const clock = await control.routineClock();
    const info = clock.ok ? clock.value : null;
    const problems: Array<string> = [];
    for (const toggle of lookAheadToggles(info, result.value.unstarred)) {
      const turned = await runCommand(t3.routines.setEnabled, { environmentId, id: toggle.id, enabled: toggle.enabled });
      if (!turned.ok) problems.push(turned.error);
    }
    void refreshRoutineClock();
    return problems.length === 0 ? { ok: true, value: undefined } : { ok: false, error: `The star moved, but its Look ahead routine didn't follow (${problems[0]}). Change it in Routines.` };
  } catch (cause) {
    return { ok: false, error: failedSentence(`Couldn't change ${botName(lastBotRecord(slug)?.record ?? null, slug)}`, cause) };
  }
}

/** Not now / Dismiss on an offer in the Bot's chat: kept in its state, so the offer doesn't come back. Never throws. */
export async function markOffer(slug: string, offer: string, outcome: BotOfferMark["outcome"]): Promise<ActionResult> {
  try {
    const control = launcherControlClient();
    if (control === null) return { ok: false, error: "Connect this browser again." };
    return await markOfferBySlug(control, slug, offer, outcome);
  } catch (cause) {
    return { ok: false, error: String(cause) };
  }
}
