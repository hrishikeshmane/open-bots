/**
 * A pick on a Bot's panel (its model with its effort, its fallback) that shows before it is saved.
 * Saving one takes several steps on the server and the launcher; until they end the Bot's record
 * still says the old value. A hold is what the pill shows meanwhile. The way is T3's `BranchHold`
 * (its branch picker): what was picked stays on screen until the source reports a change.
 *
 *   - One hold per Bot and field, outside React: leaving the chat keeps it, and another Bot never
 *     shows it.
 *   - One save at a time per Bot (the model's and the fallback's both write its stored state). A
 *     later pick takes the earlier one's place: only the last is shown, saved and reported on.
 *   - A failed save drops its hold: the record is what shows again.
 *   - Whatever sends a message to the Bot waits for the model's hold first (`modelPickLanded`), so
 *     it runs on the model the pill names.
 *
 * No server or launcher code here: `./picks` has the saves.
 */
import type { ModelRef } from "@open-bots/t3-adapter";

import { failedSentence } from "../errorSentence";
import type { ActionResult } from "./lifecycleCore";

export type PickField = "model" | "fallback";

/** Where the record keeps a value, one string per place (a Bot's model is in the server's project and in its stored state). */
export type PickSources = ReadonlyArray<string>;

export interface PickHold<A = unknown> {
  readonly value: A;
  /** `value` as each place will read once it holds it. */
  readonly wanted: PickSources;
  /** What each place read before the save; null until it is saved. */
  readonly before: PickSources | null;
  /** What the picks this one took the place of wanted: a late update may still bring one of them. */
  readonly passing: ReadonlyArray<PickSources>;
  /** Saves it now (once), after what this Bot is saving already. */
  readonly run: () => Promise<ActionResult>;
}

/** A saved pick shows at most this long while the record hasn't caught up (the server's update comes on its own socket). */
export const SAVED_HOLD_MS = 5_000;

const DONE: ActionResult = { ok: true, value: undefined };
/** Never changed in place: a new map per change, so React sees each one. */
let holds: ReadonlyMap<string, PickHold> = new Map();
/** Per Bot: the end of its last save. */
const saving = new Map<string, Promise<unknown>>();
const listeners = new Set<() => void>();
const botKey = (environmentId: string, slug: string) => `${environmentId}\u0000${slug}`;
const holdKey = (environmentId: string, slug: string, field: PickField) => `${botKey(environmentId, slug)}\u0000${field}`;

function write(key: string, hold: PickHold | null): void {
  const next = new Map(holds);
  if (hold === null) next.delete(key);
  else next.set(key, hold);
  holds = next;
  for (const listener of [...listeners]) listener();
}

export const subscribePicks = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Every hold now (one object until something changes). */
export const allPicks = (): ReadonlyMap<string, PickHold> => holds;

export const pickHold = (environmentId: string, slug: string, field: PickField, among: ReadonlyMap<string, PickHold> = holds): PickHold | null => among.get(holdKey(environmentId, slug, field)) ?? null;

/**
 * Whether a hold still speaks for the record: always while it is being saved; once saved, until
 * every place has it, or one reads something else again (changed in another tab or on another device).
 */
export function holdStands(hold: PickHold, now: PickSources): boolean {
  const { before, wanted, passing } = hold;
  if (before === null) return true;
  // After quick picks the record can read this one and then an earlier one: kept to the end of SAVED_HOLD_MS.
  if (passing.length === 0 && now.every((source, index) => source === wanted[index])) return false;
  return now.every((source, index) => [wanted, before, ...passing].some((read) => read[index] === source));
}

/** Forgets a hold the record has caught up with (only that one: a later pick stays). */
export function dropPick(environmentId: string, slug: string, field: PickField, hold: PickHold): void {
  const key = holdKey(environmentId, slug, field);
  if (holds.get(key) === hold) write(key, null);
}

/**
 * Shows a pick now. It is saved when `run` is called, here or by a message that waits for it.
 * `save` answers with what each place read before it. The result is this pick's own: ok when a
 * later pick took its place, so nothing is reported about a pick nobody sees any more.
 */
export function holdPick<A>(input: {
  readonly environmentId: string;
  readonly slug: string;
  readonly field: PickField;
  readonly value: A;
  readonly wanted: PickSources;
  readonly save: () => Promise<ActionResult<PickSources>>;
  /** Reads the record again, when it hasn't caught up by the end of SAVED_HOLD_MS. */
  readonly refresh: () => Promise<void>;
}): PickHold<A> {
  const bot = botKey(input.environmentId, input.slug);
  const key = holdKey(input.environmentId, input.slug, input.field);
  let started: Promise<ActionResult> | null = null;
  const isShown = () => holds.get(key)?.run === run;
  const saveInTurn = async (): Promise<ActionResult> => {
    if (!isShown()) return DONE;
    const saved = await input.save().catch((cause: unknown) => ({ ok: false as const, error: failedSentence("Couldn't save it", cause) }));
    if (!isShown()) return DONE;
    if (!saved.ok) {
      write(key, null);
      return saved;
    }
    const kept = { ...hold, before: saved.value };
    write(key, kept);
    setTimeout(() => {
      if (holds.get(key) !== kept) return;
      void input.refresh().finally(() => dropPick(input.environmentId, input.slug, input.field, kept));
    }, SAVED_HOLD_MS);
    return DONE;
  };
  const run = (): Promise<ActionResult> => {
    if (started === null) {
      started = (saving.get(bot) ?? Promise.resolve()).then(saveInTurn);
      const mine = started;
      saving.set(bot, mine);
      void mine.finally(() => {
        if (saving.get(bot) === mine) saving.delete(bot);
      });
    }
    return started;
  };
  const replaced = holds.get(key);
  const hold: PickHold<A> = { value: input.value, wanted: input.wanted, before: null, passing: replaced === undefined ? [] : [...replaced.passing, replaced.wanted], run };
  write(key, hold);
  return hold;
}

/**
 * Null when the Bot has no model pick on its way. Else resolves once it is saved (or failed), a
 * later pick's too, with the model it moved to: the chat's own copy can still name the old one.
 * Null then: the save failed, or the chat's copy is right.
 */
export function modelPickLanded(environmentId: string, slug: string): Promise<ModelRef | null> | null {
  if (pickHold(environmentId, slug, "model") === null) return null;
  return (async () => {
    let hold = pickHold(environmentId, slug, "model");
    while (hold !== null && hold.before === null) {
      await hold.run();
      hold = pickHold(environmentId, slug, "model");
    }
    return (hold?.value as ModelRef | undefined) ?? null;
  })();
}

/** Tests only: what a reload does. */
export function forgetPicks(): void {
  holds = new Map();
  saving.clear();
}
