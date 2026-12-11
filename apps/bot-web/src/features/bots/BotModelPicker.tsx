/**
 * A Bot's model picker (shell design §5): bot-ui's ModelPicker on what this install can run.
 *
 * Offered: `useBotProviderChoices` (only models that resolve here, the launcher's `models`) as
 * `pickerGroups`. A pick with This Bot calls `onChange` (the host writes the Bot: the edit form's
 * draft, the panel's save). Every Bot also makes it the starting model for new Bots and moves every
 * other Bot on the old starting model (`planModelChoice`), after asking when more than one would
 * move. The effort menu changes this Bot only. Sign in and Set up start today's flows
 * (`signInTarget`): Claude's is setup's Connect Claude card; Codex's is Terminal or Settings' Codex row.
 *
 * `role="fallback"` is the Fallback row: its value and the "not active yet" pill only, until the
 * fallback switch exists (docs/design/fallback.md).
 */
import { fallbackLabel, type BotFallback } from "@open-bots/bot-kit/fallback";
import { Button } from "@open-bots/bot-ui/components/button";
import { toastManager } from "@open-bots/bot-ui/components/toast";
import { ModelPicker, type ModelPickerGroup, type ModelPickerScope } from "@open-bots/bot-ui/chat/ModelPicker";
import { cn } from "@open-bots/bot-ui/lib/utils";
import { effortValue, withEffort, type EnvironmentId, type ModelRef } from "@open-bots/t3-adapter";
import { useNavigate } from "@tanstack/react-router";
import { ChevronDownIcon } from "lucide-react";
import { useMemo, useState, type ReactElement } from "react";

import { launcherControlClient } from "../../connection/control";
import { botName as nameOfBot, modelOf, switchBotModel, useBotDirectory } from "../../lib/bots";
import { providerSignIn } from "../../lib/desktop";
import { writePrefs } from "../../lib/prefs";
import { useSignInProbe } from "../onboarding/ClaudeSignIn";
import { settingsLink } from "../settings/sections";
import { applyEveryBot, CONFIRM_FOLLOWERS, pickerGroups, planModelChoice, providerName, signInTarget, useBotProviderChoices, type ModelChoicePlan } from "./providers";

export interface BotModelPickerProps {
  readonly environmentId: EnvironmentId | null;
  /** The Bot's name, for "{Bot}'s model"; null for a Bot not made yet. */
  readonly botName: string | null;
  /** The Bot's slug (Every Bot never moves it twice), or null for a new Bot. */
  readonly slug?: string | null;
  /** Its model now, with its effort (`modelOf(record)`, a form's draft). */
  readonly value: ModelRef | null;
  /** This Bot's new model, with its effort: the host writes it. */
  readonly onChange: (model: ModelRef) => void;
  /** "model" (default): the Model row. "fallback": the Fallback row, not active yet. */
  readonly role?: "model" | "fallback";
  /** Offer This Bot / Every Bot (default: true for an existing Bot's Model row). */
  readonly scopes?: boolean;
  /** Replaces the value pill (the panel's row may render its own). */
  readonly trigger?: ReactElement;
  /** false: no effort pill (Settings › Starting model stores no effort). */
  readonly effort?: false;
  readonly disabled?: boolean;
  readonly className?: string;
}

const AUTOMATIC: BotFallback = { kind: "automatic" };

const PILL =
  "inline-flex h-8 min-w-0 max-w-full items-center gap-1.5 rounded-full bg-pill px-3 text-[13px] text-foreground outline-none transition-colors duration-(--duration-color) hover:bg-pill-hover focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-64 max-md:h-11";

export function BotModelPicker(props: BotModelPickerProps) {
  const providers = useBotProviderChoices(props.environmentId);
  const directory = useBotDirectory();
  const navigate = useNavigate();
  const [confirm, setConfirm] = useState<ModelChoicePlan | null>(null);
  const [open, setOpen] = useState(false);
  const [probing, setProbing] = useState(false);
  useSignInProbe(props.environmentId, probing);

  const groups = useMemo(() => pickerGroups(providers), [providers]);
  const value = props.value;
  const choice = value ? providers.choices.find((candidate) => candidate.instanceId === value.instanceId) : undefined;
  const model = value ? choice?.models.find((candidate) => candidate.slug === value.model) : undefined;
  const modelName = model?.name ?? value?.model ?? null;
  const effort = model?.effort ?? null;

  if (props.role === "fallback") {
    return (
      <span className={cn("inline-flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground", props.className)} data-testid="bot-fallback">
        {/* Every Bot falls back automatically once the switch exists; nothing stores a choice yet. */}
        <span className="truncate">{fallbackLabel(AUTOMATIC, (ref) => ref.model)}</span>
        <span className="shrink-0 rounded-full bg-pill px-2 py-0.5 text-xs text-faint" title="The fallback model is designed but doesn't switch yet.">
          Not active yet
        </span>
      </span>
    );
  }

  const scopes = props.scopes ?? (props.slug != null);
  const bots = directory.records.map((record) => ({ slug: record.slug, model: modelOf(record) }));

  const everyBot = async (plan: ModelChoicePlan) => {
    setConfirm(null);
    setOpen(false);
    props.onChange(plan.bot);
    const control = launcherControlClient();
    const failed = await applyEveryBot(plan, {
      writeStartingModel: (starting) => writePrefs({ defaultModel: starting }),
      moveBot: async (slug, next) => {
        const record = directory.records.find((candidate) => candidate.slug === slug);
        if (!record || directory.environmentId === null || control === null) return { ok: false, error: "Connect this browser again to move it." };
        const moved = await switchBotModel({ environmentId: directory.environmentId, control, record, model: next, driver: providers.driverOf(next.instanceId) });
        return moved.ok ? { ok: true } : moved;
      },
    });
    if (failed.length > 0) {
      const names = failed
        .map((entry) => {
          const record = directory.records.find((candidate) => candidate.slug === entry.slug);
          return record ? nameOfBot(record) : entry.slug;
        })
        .join(", ");
      toastManager.add({ type: "error", title: `${failed.length === 1 ? "One Bot" : `${failed.length} Bots`} kept the old model`, description: `${names}: ${failed[0]!.error}` });
    }
  };

  const pick = (next: { readonly instanceId: string; readonly model: string }, scope: ModelPickerScope) => {
    const plan = planModelChoice({ scope, choice: next, slug: props.slug ?? null, startingModel: providers.defaultModel, bots });
    if (scope === "bot") {
      setOpen(false);
      props.onChange(plan.bot);
      return;
    }
    if (plan.followers.length > CONFIRM_FOLLOWERS) {
      setConfirm(plan);
      return;
    }
    void everyBot(plan);
  };

  const action = (group: Extract<ModelPickerGroup, { kind: "sign-in" | "set-up" }>) => {
    const way = providerSignIn("codex");
    const target = signInTarget(group.driver, group.kind === "sign-in" && way.kind === "terminal");
    if (target.kind === "terminal" && way.kind === "terminal") {
      way.open();
      setProbing(true);
    } else if (target.kind === "link") void navigate({ to: target.to });
    else void navigate(settingsLink("codex"));
  };

  const nextName = confirm ? (providers.choices.flatMap((entry) => entry.models).find((entry) => entry.slug === confirm.bot.model)?.name ?? confirm.bot.model) : null;
  const notice = confirm ? (
    <div className="flex flex-col gap-2" role="status">
      <span>
        {confirm.followers.length} other Bots use the starting model. Move them to {nextName} too?
      </span>
      <div className="flex gap-2">
        <Button className="rounded-full" data-testid="model-picker-confirm-every" onClick={() => void everyBot(confirm)} size="xs">
          Move {confirm.followers.length} Bots
        </Button>
        <Button
          className="rounded-full"
          data-testid="model-picker-confirm-new"
          onClick={() => void everyBot({ ...confirm, followers: [] })}
          size="xs"
          variant="ghost"
        >
          Only new Bots
        </Button>
      </div>
    </div>
  ) : null;

  const trigger =
    props.trigger ??
    (
      <button className={cn(PILL, props.className)} data-instance={value?.instanceId} data-model={value?.model} data-testid="bot-model" disabled={props.disabled === true} type="button">
        {choice ? <span className="sr-only">{providerName(choice.driver, choice.label)} · </span> : null}
        <span className="min-w-0 truncate" title={modelName ?? undefined}>{modelName ?? "Pick a model"}</span>
        {effort && effortValue(value, effort) ? <span className="shrink-0 text-muted-foreground">· {effort.levels.find((level) => level.id === effortValue(value, effort))?.label}</span> : null}
        <ChevronDownIcon aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      </button>
    );

  return (
    <ModelPicker
      current={
        value && choice
          ? { name: modelName ?? value.model, driver: choice.driver, providerLabel: providerName(choice.driver, choice.label), caption: props.botName ? `${props.botName}'s model` : "Its model" }
          : null
      }
      effort={
        value && effort && props.effort !== false
          ? { levels: effort.levels, value: effortValue(value, effort), onChange: (level) => props.onChange(withEffort(value, effort, level)) }
          : null
      }
      groups={groups}
      holdOpen={scopes}
      notice={notice}
      onAction={action}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setConfirm(null);
      }}
      onPick={pick}
      open={open}
      scopes={scopes}
      trigger={trigger}
      value={value}
    />
  );
}

/**
 * Whether the Fallback row shows. Off until the fallback switch exists (docs/design/fallback.md):
 * a row that does nothing is clutter. The unit that builds the switch turns this on.
 */
export const SHOW_FALLBACK_ROW = false;

/**
 * The edit form's "Runs on" rows until the Bot panel (shell S3) mounts the picker itself: Model
 * (the picker, writing the form's draft; Save applies it), and Fallback once `SHOW_FALLBACK_ROW`.
 */
export function BotModelRows(props: Omit<BotModelPickerProps, "role" | "trigger">) {
  return (
    <div className="overflow-hidden rounded-group border border-group-border bg-group" data-testid="bot-model-rows">
      <div className="flex min-h-10 min-w-0 items-center justify-between gap-3 px-3 py-1.5 max-md:min-h-11">
        <span className="shrink-0 text-sm">Model</span>
        <BotModelPicker {...props} />
      </div>
      {SHOW_FALLBACK_ROW ? (
        <div className="flex min-h-10 min-w-0 items-center justify-between gap-3 border-t border-border-soft px-3 py-1.5 max-md:min-h-11">
          <span className="shrink-0 text-sm">Fallback</span>
          <BotModelPicker {...props} role="fallback" />
        </div>
      ) : null}
    </div>
  );
}
