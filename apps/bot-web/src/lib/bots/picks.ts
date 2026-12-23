/**
 * A Bot's model and fallback picks from its panel: shown at once, saved behind (`./pickHolds`).
 * `useShownModel` and `useShownFallback` are what a pill shows; `pickModel` and `pickFallback` what
 * a press does. The saves are the lifecycle's own (`switchBotModel`, `setFallbackBySlug`).
 */
import type { BotRecord } from "@open-bots/bot-kit/bots";
import type { ControlClient } from "@open-bots/bot-kit/control";
import { decodeBotFallback, encodeBotFallback, type BotFallback } from "@open-bots/bot-kit/fallback";
import type { EnvironmentId, ModelRef } from "@open-bots/t3-adapter";
import { useEffect, useSyncExternalStore } from "react";

import { lastBotRecord, refreshBotDirectory } from "./directory";
import { modelOf, setFallbackBySlug, switchBotModel, type ActionResult } from "./lifecycle";
import { NOT_ON_COMPUTER } from "./lifecycleCore";
import { dropPick, holdPick, holdStands, pickHold, subscribePicks, type PickField, type PickHold, type PickSources } from "./pickHolds";

const modelKey = (model: ModelRef | null) => JSON.stringify(model === null ? null : [model.instanceId, model.model, (model.options ?? []).map((option) => [option.id, option.value])]);
const fallbackKey = (fallback: BotFallback) => JSON.stringify(encodeBotFallback(fallback) ?? null);

/** Where a record keeps each: the model in the server's project (with its effort) and the stored state, the fallback in the state. */
const SOURCES: Readonly<Record<PickField, (record: BotRecord) => PickSources>> = {
  model: (record) => [modelKey(record.project?.defaultModel ?? null), JSON.stringify([record.state?.providerInstanceId ?? null, record.state?.model ?? null])],
  fallback: (record) => [fallbackKey(decodeBotFallback(record.state?.fallback))],
};

/** The Bot as the directory last read it on that computer (another one can have a Bot of the same name). */
function recordOn(environmentId: EnvironmentId, slug: string): BotRecord | null {
  const known = lastBotRecord(slug);
  return known?.environmentId === environmentId ? known.record : null;
}

interface Pick {
  readonly environmentId: EnvironmentId;
  readonly control: ControlClient;
  readonly slug: string;
}

/** Runs a save on the Bot as it is known now, and leaves the directory newer than the save. */
async function saveOver({ environmentId, control, slug }: Pick, field: PickField, write: (record: BotRecord) => Promise<ActionResult>): Promise<ActionResult<PickSources>> {
  // Now, not at the press: a save before this one, or another tab, may have changed it.
  const record = recordOn(environmentId, slug);
  if (record === null) return { ok: false, error: NOT_ON_COMPUTER };
  const before = SOURCES[field](record);
  const written = await write(record);
  if (!written.ok) return written;
  // A listing already on its way when the state was written answers with the old one: read it again.
  if (recordOn(environmentId, slug)?.stateRevision === record.stateRevision) await refreshBotDirectory(control, environmentId);
  return { ok: true, value: before };
}

interface ModelPick extends Pick {
  readonly model: ModelRef;
  /** The driver of the model's instance (`switchBotModel`). */
  readonly driver: string | null;
}

/** Shows a Bot's new model now; `run` saves it (Every Bot shows them all, then saves one Bot at a time). */
export const holdModelPick = (input: ModelPick): PickHold<ModelRef> =>
  holdPick({
    environmentId: input.environmentId,
    slug: input.slug,
    field: "model",
    value: input.model,
    wanted: [modelKey(input.model), JSON.stringify([input.model.instanceId, input.model.model])],
    save: () => saveOver(input, "model", (record) => switchBotModel({ environmentId: input.environmentId, control: input.control, record, model: input.model, driver: input.driver })),
    refresh: () => refreshBotDirectory(input.control, input.environmentId),
  });

export const pickModel = (input: ModelPick): Promise<ActionResult> => holdModelPick(input).run();

export const pickFallback = (input: Pick & { readonly fallback: BotFallback }): Promise<ActionResult> =>
  holdPick({
    environmentId: input.environmentId,
    slug: input.slug,
    field: "fallback",
    value: input.fallback,
    wanted: [fallbackKey(input.fallback)],
    save: () => saveOver(input, "fallback", () => setFallbackBySlug(input.control, input.slug, input.fallback.kind === "list" ? { kind: "list", models: input.fallback.models } : null)),
    refresh: () => refreshBotDirectory(input.control, input.environmentId),
  }).run();

/** The pick to show for a Bot instead of its record's value, or null. */
function useHeld<A>(environmentId: EnvironmentId, slug: string, field: PickField, record: BotRecord | null): PickHold<A> | null {
  const hold = useSyncExternalStore(subscribePicks, () => pickHold(environmentId, slug, field)) as PickHold<A> | null;
  const stands = hold !== null && (record === null || holdStands(hold, SOURCES[field](record)));
  useEffect(() => {
    if (hold !== null && !stands) dropPick(environmentId, slug, field, hold);
  }, [environmentId, slug, field, hold, stands]);
  return stands ? hold : null;
}

/** A Bot's model as its pill shows it: the pick being saved, else the record's (null: the record has none). */
export function useShownModel(environmentId: EnvironmentId, slug: string, record: BotRecord | null): ModelRef | null {
  return useHeld<ModelRef>(environmentId, slug, "model", record)?.value ?? (record === null ? null : modelOf(record));
}

/** A Bot's fallback as its pill shows it. `own`: its model now, never its own fallback. */
export function useShownFallback(environmentId: EnvironmentId, slug: string, record: BotRecord | null, own: ModelRef | null): BotFallback {
  const held = useHeld<BotFallback>(environmentId, slug, "fallback", record);
  return decodeBotFallback(held === null ? record?.state?.fallback : held.value, own);
}

/** Every Bot's model as its own pill would show it (who follows the starting model now). */
export function useShownModels(environmentId: EnvironmentId | null, records: ReadonlyArray<BotRecord>): ReadonlyArray<{ readonly slug: string; readonly model: ModelRef | null }> {
  // One string of the Bots with a pick: a new one only when a pick starts, changes or ends.
  useSyncExternalStore(subscribePicks, () => (environmentId === null ? "" : records.map((record) => modelKey((pickHold(environmentId, record.slug, "model")?.value as ModelRef | undefined) ?? null)).join("\n")));
  return records.map((record) => {
    const hold = environmentId === null ? null : pickHold(environmentId, record.slug, "model");
    return { slug: record.slug, model: hold !== null && holdStands(hold, SOURCES.model(record)) ? (hold.value as ModelRef) : modelOf(record) };
  });
}
