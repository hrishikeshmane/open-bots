/**
 * A Bot's Fallback row (docs/design/fallback.md): the one model that answers a message when the
 * Bot's own model can't (a usage limit, a sign-out, an outage), picked by the owner. None until
 * then: the launcher switches only to a model picked here, and only on a provider signed in for Bots.
 *
 * bot-ui's ModelPicker on what this install can run (`pickerGroups`), without the Bot's own model.
 * A pick saves at once (`onChange`), as the Model row does; "No fallback" in the picker turns it off.
 * This Bot only: a fallback is a choice about one Bot's work, so no Every Bot footer.
 */
import { fallbackLabel, type BotFallback } from "@open-bots/bot-kit/fallback";
import { Button } from "@open-bots/bot-ui/components/button";
import { ModelPicker, type ModelPickerGroup } from "@open-bots/bot-ui/chat/ModelPicker";
import { cn } from "@open-bots/bot-ui/lib/utils";
import type { EnvironmentId, ModelRef } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { useMemo, useState } from "react";

import { providerSignIn } from "../../lib/desktop";
import { settingsLink } from "../settings/sections";
import { pickerGroups, providerName, signInTarget, useBotProviderChoices } from "./providers";

export interface BotFallbackPickerProps {
  readonly environmentId: EnvironmentId | null;
  readonly botName: string | null;
  /** The Bot's own model: never offered as its fallback. */
  readonly own: ModelRef | null;
  /** Its fallback now (bot-kit `decodeBotFallback` of BotState.fallback). */
  readonly value: BotFallback;
  /** The new fallback: a one-model list, or None. The host saves it. */
  readonly onChange: (fallback: BotFallback) => void;
  readonly disabled?: boolean;
  readonly className?: string;
}

const PILL =
  "inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-pill px-3 text-[13px] text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64 max-md:h-11";

/** The picker's groups without the Bot's own model (a fallback is another model). */
export function withoutOwnModel(groups: ReadonlyArray<ModelPickerGroup>, own: Pick<ModelRef, "instanceId" | "model"> | null): ReadonlyArray<ModelPickerGroup> {
  if (own === null) return groups;
  return groups.flatMap((group) => {
    if (group.kind !== "ready" || group.instanceId !== own.instanceId) return [group];
    const models = group.models.filter((model) => model.slug !== own.model);
    return models.length === 0 ? [] : [{ ...group, models }];
  });
}

export function BotFallbackPicker(props: BotFallbackPickerProps) {
  const providers = useBotProviderChoices(props.environmentId);
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const groups = useMemo(() => withoutOwnModel(pickerGroups(providers), props.own), [providers, props.own]);
  const first = props.value.kind === "list" ? (props.value.models[0] ?? null) : null;
  const nameOf = (ref: Pick<ModelRef, "instanceId" | "model">) => providers.choices.find((choice) => choice.instanceId === ref.instanceId)?.models.find((model) => model.slug === ref.model)?.name ?? ref.model;
  const choice = first ? providers.choices.find((candidate) => candidate.instanceId === first.instanceId) : undefined;
  const label = fallbackLabel(props.value, nameOf);

  const pick = (picked: { readonly instanceId: string; readonly model: string }) => {
    setOpen(false);
    if (first && first.instanceId === picked.instanceId && first.model === picked.model) return;
    props.onChange({ kind: "list", models: [providers.withStartingEffort(picked)] });
  };

  const action = (group: Extract<ModelPickerGroup, { kind: "sign-in" | "set-up" }>) => {
    const way = providerSignIn("codex");
    const target = signInTarget(group.driver, group.kind === "sign-in" && way.kind === "terminal");
    if (target.kind === "terminal" && way.kind === "terminal") way.open();
    else if (target.kind === "link") void navigate({ to: target.to });
    else void navigate(settingsLink("codex"));
  };

  const notice = first ? (
    <div className="flex items-center justify-between gap-3">
      <span className="text-muted-foreground">Answers only when {props.botName ?? "this Bot"}'s model can't.</span>
      <Button
        className="rounded-full"
        data-testid="fallback-none"
        onClick={() => {
          setOpen(false);
          props.onChange({ kind: "none" });
        }}
        size="xs"
        variant="ghost"
      >
        No fallback
      </Button>
    </div>
  ) : (
    <span className="text-muted-foreground">When {props.botName ?? "this Bot"}'s model can't answer, this one answers that message.</span>
  );

  return (
    <ModelPicker
      current={first && choice ? { name: nameOf(first), driver: choice.driver, providerLabel: providerName(choice.driver, choice.label), caption: props.botName ? `${props.botName}'s fallback` : "Its fallback" } : null}
      effort={null}
      groups={groups}
      notice={notice}
      onAction={action}
      onOpenChange={setOpen}
      onPick={pick}
      open={open}
      scopes={false}
      testId="fallback-picker"
      trigger={
        // Named with its subject: on its own the pill reads "None" or a model's name (the row's
        // "Fallback" label is a sibling, which a focused button doesn't announce).
        <button
          aria-label={`Fallback model: ${label}`}
          className={cn(PILL, props.className)}
          data-instance={first?.instanceId}
          data-model={first?.model}
          data-testid="bot-fallback"
          disabled={props.disabled === true}
          type="button"
        >
          <span className={cn("min-w-0 truncate", first ? null : "text-muted-foreground")} title={label}>
            {label}
          </span>
          <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
      }
      value={first}
    />
  );
}
