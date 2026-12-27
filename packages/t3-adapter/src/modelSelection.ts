/**
 * Our `ModelRef` ↔ T3's `ModelSelection`, the one place a model choice crosses into T3 (a Bot's
 * project default, its threads, its routines). The options ride along as T3 sends them: a Bot on
 * "High" effort sends `options: [{ id: "effort", value: "high" }]`; "Default" sends none, so the
 * provider decides. Every command that writes a model builds it here, so an effort is never lost
 * on one path and kept on another.
 */
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { type ModelSelection } from "@t3tools/contracts/modelSelection";
import { type ServerProviderModel } from "@t3tools/contracts/server";
import { isReasoningSelect } from "@t3tools/client-runtime/model-traits";

import type { ModelEffortView, ModelOptionView, ModelRef } from "./types.ts";

/** The choice of "Default": no level, so T3 sends no option. */
export const DEFAULT_EFFORT_ID = "default";

export function toModelSelection(ref: ModelRef): ModelSelection {
  const options = (ref.options ?? []).map((option) => ({ id: option.id, value: option.value }));
  return {
    instanceId: ProviderInstanceId.make(ref.instanceId),
    model: ref.model,
    ...(options.length > 0 ? { options } : {}),
  };
}

export function modelRefOf(selection: { readonly instanceId: string; readonly model: string; readonly options?: ReadonlyArray<{ readonly id: string; readonly value: string | boolean }> | undefined }): ModelRef {
  const options = (selection.options ?? []).map((option): ModelOptionView => ({ id: option.id, value: option.value }));
  return { instanceId: selection.instanceId, model: selection.model, ...(options.length > 0 ? { options } : {}) };
}

/** A model's reasoning levels from T3's descriptors (the control T3's own effort menu shows), or null. */
export function effortOf(model: Pick<ServerProviderModel, "capabilities">): ModelEffortView | null {
  const descriptor = (model.capabilities?.optionDescriptors ?? []).find(isReasoningSelect);
  if (descriptor === undefined || descriptor.type !== "select") return null;
  const levels = descriptor.options.filter((option) => option.id !== DEFAULT_EFFORT_ID).map((option) => ({ id: option.id, label: option.label }));
  return levels.length > 0 ? { id: descriptor.id, levels } : null;
}

/** The effort level a choice names for that control, or null for Default. */
export function effortValue(ref: ModelRef | null | undefined, effort: ModelEffortView | null | undefined): string | null {
  if (!ref || !effort) return null;
  const value = ref.options?.find((option) => option.id === effort.id)?.value;
  return typeof value === "string" && value !== DEFAULT_EFFORT_ID && effort.levels.some((level) => level.id === value) ? value : null;
}

/**
 * The same model on `level` (null: Default). Other options it carries stay as they are; a level
 * the model doesn't take is never sent.
 */
export function withEffort(ref: ModelRef, effort: ModelEffortView, level: string | null): ModelRef {
  const others = (ref.options ?? []).filter((option) => option.id !== effort.id);
  const valid = level !== null && effort.levels.some((candidate) => candidate.id === level);
  const options = valid ? [...others, { id: effort.id, value: level }] : others;
  const { options: _dropped, ...base } = ref;
  return options.length > 0 ? { ...base, options } : base;
}
