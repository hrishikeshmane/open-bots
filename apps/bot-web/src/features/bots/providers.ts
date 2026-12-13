/**
 * Which provider instances a Bot may run on, and the default for a new one.
 *
 * Bots run ONLY on the two locked-down instances: `claude-bots` (its own CLAUDE_CONFIG_DIR, deny
 * and ask rules) and `codex-bots` (its own CODEX_HOME, ChatGPT apps off, Codex's sandbox and the
 * escalation gate; docs/hld/codex-bots.md). The adapter and the launcher refuse anything else
 * (`botProviderRefusal`). Dev builds, and a dev-mode launcher's bundle, may also pick the `fake`
 * agent for QA. The user's own Codex instances are listed but disabled (they would inherit the
 * user's ChatGPT apps, GHSA-gqqj-85qm-8qhf), and so is codex-bots until the launcher sets it up (once Codex is installed). The default is the one
 * Settings shows when it can run Bots now, else `fake` in dev (bot-kit `pickNewBotModel`), and
 * `defaultNote` says so when they differ.
 */
import { useAtomValue } from "@effect/atom-react";
import { canRunBots, modelCostHints, pickNewBotModel, restrictBotsModels, unavailableModelNote, withDefaultEffort } from "@open-bots/bot-kit/prefs";
import type { ModelPickerGroup, ModelPickerScope } from "@open-bots/bot-ui/chat/ModelPicker";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, isFakeAgentInstance, CODEX_BOTS_INSTANCE_ID, type BotsProviderStatus, type EnvironmentId, type ModelEffortView, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
import { useMemo } from "react";

import { t3 } from "../../connection/client";
import { useServerInfo } from "../../connection/hooks";
import { devBotProvider } from "../../lib/bots";
import { usePrefs } from "../../lib/prefs";
import { useProvenModels } from "../account/usePlan";
import { launcherInfo, useLauncher } from "../connection/launcher";

export interface ProviderChoice {
  readonly instanceId: string;
  readonly label: string;
  readonly driver: string;
  /** Logged in and not erroring: a Bot can run here now. */
  readonly ready: boolean;
  readonly note: string | null;
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly isDefault: boolean; readonly effort?: ModelEffortView | null }>;
}

export const FAKE_INSTANCE_ID = "fake";

export const sameModel = (a: ModelRef | null, b: ModelRef | null): boolean =>
  a !== null && b !== null && a.instanceId === b.instanceId && a.model === b.model;

/** Dev builds and dev-mode launchers may also run Bots on the fake agent (QA); never another instance. */
export const anyBotProviderAllowed = devBotProvider;

/** Why one of the user's own Codex instances can't run Bots (the provider select shows it disabled). */
export const CODEX_LATER = "Not for Bots: only Bots (Codex), with its own locked-down Codex home, runs Bots";
/** Why Bots (Codex) can't be picked yet: Codex isn't installed, so OpenBots hasn't set it up by itself (launcher providerPickup.mjs). */
export const CODEX_SET_UP = "Install Codex on the computer your Bots live on: OpenBots sets up Bots (Codex) by itself";

const NOT_LOGGED_IN = "Not logged in yet.";

function choiceOf(provider: ProviderView): ProviderChoice {
  const models = provider.models.length > 0 ? provider.models : [{ slug: "default", name: "Default", isDefault: true }];
  let note: string | null = null;
  if (!provider.enabled) note = "Disabled on this server.";
  else if (provider.authStatus !== "authenticated" && !isFakeAgentInstance(provider.instanceId)) note = NOT_LOGGED_IN;
  else if (provider.status === "error") note = provider.message ?? "Reports an error.";
  return {
    instanceId: provider.instanceId,
    label: provider.displayName ?? provider.instanceId,
    driver: provider.driver,
    // The fake agent (a worktree's own too) needs no login.
    ready: canRunBots(provider, isFakeAgentInstance(provider.instanceId) ? provider.instanceId : FAKE_INSTANCE_ID),
    note,
    models,
  };
}

export interface BotProviderChoices {
  /** The instances a Bot may run on here (claude-bots; the fake agent in dev). */
  readonly choices: ReadonlyArray<ProviderChoice>;
  /** Shown but disabled in the provider select: the user's own Codex instances, and Bots (Codex) before it is set up. */
  readonly comingLater: ReadonlyArray<ProviderChoice>;
  /** The model a new Bot starts with, or null when no instance can run one. */
  readonly defaultModel: ModelRef | null;
  /** Why `defaultModel` isn't the default Settings shows (e.g. the bots login isn't verified), or null. */
  readonly defaultNote: string | null;
  /** The bots instance as T3 reports it (configured, logged in). */
  readonly botsReady: boolean;
  /** T3's status of the bots instance, for why a new Bot has no model (bot-kit `botsClaudeNeed`). */
  readonly bots: BotsProviderStatus;
  readonly driverOf: (instanceId: string) => string | null;
  /** The model does not resolve on this host (the launcher's `models`): the sentence to show, else null. */
  readonly unavailableNote: (model: ModelRef) => string | null;
  /** A picked model with the effort a Bot starts on (bot-kit prefs `withDefaultEffort`: the owner's level, else medium where it takes one). */
  readonly withStartingEffort: (model: ModelRef) => ModelRef;
  /**
   * The models that completed a turn for Bots here (T3's usage summary, `useProvenModels`), or null
   * while unknown: the pickers' hints say "on your plan" only for these (fresh-install QA FI-02).
   */
  readonly proven: ReadonlySet<string> | null;
  /** The server has said which providers it has (false while that is still loading). */
  readonly loaded: boolean;
}

export function useBotProviderChoices(environmentId: EnvironmentId | null): BotProviderChoices {
  const info = useServerInfo(environmentId);
  const status = useAtomValue(t3.bots.providerStatusAtom(environmentId));
  const prefs = usePrefs();
  // The models that resolve on this host (the launcher's `models`): any other would silently run Opus (RC-03).
  const hostModels = launcherInfo(useLauncher())?.models ?? null;
  const proven = useProvenModels(environmentId);
  return useMemo(() => {
    const anyAllowed = anyBotProviderAllowed();
    const installed = (info?.providers ?? []).filter((provider) => provider.installed !== false);
    const providers = restrictBotsModels(
      installed.filter((provider) => botProviderRefusal(provider.instanceId, { dev: anyAllowed }) === null),
      BOTS_PROVIDER_INSTANCE_ID,
      hostModels,
    );
    // The user's own Codex instances are listed (disabled), so the owner knows why they aren't
    // offered; Bots (Codex) too until it is set up.
    const codexOthers = installed
      .filter((provider) => provider.driver === "codex" && provider.instanceId !== CODEX_BOTS_INSTANCE_ID)
      .map((provider) => ({ ...choiceOf(provider), ready: false, note: CODEX_LATER }));
    const codexBotsMissing = !providers.some((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID);
    const comingLater: ReadonlyArray<ProviderChoice> = [
      ...(codexBotsMissing ? [{ instanceId: CODEX_BOTS_INSTANCE_ID, label: "Bots (Codex)", driver: "codex", ready: false, note: CODEX_SET_UP, models: [] }] : []),
      ...codexOthers,
    ];
    const rank = (instanceId: string) => (instanceId === BOTS_PROVIDER_INSTANCE_ID ? 0 : instanceId === CODEX_BOTS_INSTANCE_ID ? 1 : 2);
    const choices = providers.map(choiceOf).toSorted((a, b) => rank(a.instanceId) - rank(b.instanceId));
    const bots = choices.find((choice) => choice.instanceId === BOTS_PROVIDER_INSTANCE_ID);
    const botsVerified = status.authenticated && status.enabled;
    // The owner's default model for new Bots (Settings, F4) when its instance can run Bots now;
    // then the bots instance, then (dev) the fake agent. Never silently: see `note`.
    const pick = pickNewBotModel(prefs, providers, { botsInstanceId: BOTS_PROVIDER_INSTANCE_ID, extraInstanceIds: [CODEX_BOTS_INSTANCE_ID], allowAnyProvider: anyAllowed, botsVerified, fallbackInstanceId: FAKE_INSTANCE_ID });
    return {
      choices,
      comingLater,
      defaultModel: pick.model,
      defaultNote: pick.note,
      botsReady: botsVerified && bots?.ready === true,
      bots: status,
      driverOf: (instanceId: string) => choices.find((choice) => choice.instanceId === instanceId)?.driver ?? null,
      unavailableNote: (model: ModelRef) => unavailableModelNote(model, BOTS_PROVIDER_INSTANCE_ID, hostModels),
      withStartingEffort: (model: ModelRef) => withDefaultEffort(model, choices.find((choice) => choice.instanceId === model.instanceId)?.models ?? []),
      proven,
      loaded: info !== null,
    };
  }, [info, status, prefs, hostModels, proven]);
}

// ---------------------------------------------------------------- the model picker (shell §5)

/** A picker group's provider name: "Claude", "Codex", the server's own name for anything else. */
export function providerName(driver: string, label: string): string {
  if (driver === "claudeAgent") return "Claude";
  if (driver === "codex") return "Codex";
  return label;
}

/**
 * What the model picker lists (bot-ui `ModelPickerGroup`), from the same choices the form's selects
 * used: a provider that can run Bots now with its models (only those that resolve here) and their
 * cost hints; one found here but not signed in as a Sign in row; one that is off, erroring or not
 * set up (Bots (Codex) before Codex is installed) as a Set up row. The owner's own Codex instances
 * stay out: they never run Bots. Ready groups keep `choices`' order (Claude, Codex, then dev's fake).
 */
export function pickerGroups(providers: Pick<BotProviderChoices, "choices" | "comingLater" | "proven">): ReadonlyArray<ModelPickerGroup> {
  const groups: Array<ModelPickerGroup> = [];
  const setUp: Array<ModelPickerGroup> = [];
  for (const choice of providers.choices) {
    const label = providerName(choice.driver, choice.label);
    if (choice.ready) {
      const hints = modelCostHints(choice.models, { proven: providers.proven });
      groups.push({
        kind: "ready",
        key: choice.instanceId,
        instanceId: choice.instanceId,
        driver: choice.driver,
        label,
        state: isFakeAgentInstance(choice.instanceId) ? "for testing" : "signed in",
        models: choice.models.map((model) => ({ slug: model.slug, name: model.name, hint: hints.get(model.slug) ?? null })),
      });
    } else if (choice.note === NOT_LOGGED_IN) {
      groups.push({ kind: "sign-in", key: choice.instanceId, driver: choice.driver, label, state: "found on this computer", line: "Sign in to use its models", detail: `Opens ${label}'s own sign-in` });
    } else {
      setUp.push({ kind: "set-up", key: choice.instanceId, driver: choice.driver, label, detail: choice.note ?? "Not ready on this computer" });
    }
  }
  // No Claude for Bots here yet (Claude Code not installed, or the Bots not set up): its row starts
  // setup's Connect Claude, which does both. This is the picker's "nothing connected" state too.
  if (!providers.choices.some((choice) => choice.instanceId === BOTS_PROVIDER_INSTANCE_ID)) {
    setUp.push({ kind: "set-up", key: BOTS_PROVIDER_INSTANCE_ID, driver: "claudeAgent", label: "Claude", detail: "Not connected yet" });
  }
  for (const later of providers.comingLater) {
    if (later.instanceId !== CODEX_BOTS_INSTANCE_ID) continue;
    setUp.push({ kind: "set-up", key: later.instanceId, driver: later.driver, label: providerName(later.driver, later.label), detail: "Not on this computer" });
  }
  return [...groups, ...setUp];
}

/** What a pick writes. */
export interface ModelChoicePlan {
  /** This Bot's new model (both scopes). */
  readonly bot: ModelRef;
  /** Every Bot: the starting model for new Bots (Settings › Starting model), else null. */
  readonly startingModel: ModelRef | null;
  /** Every Bot: the other Bots on the old starting model, which move with it. */
  readonly followers: ReadonlyArray<string>;
}

const sameIdentity = (a: ModelRef | null, b: ModelRef | null): boolean => a !== null && b !== null && a.instanceId === b.instanceId && a.model === b.model;

/**
 * This Bot writes this Bot's model. Every Bot also makes it the starting model and moves every
 * other Bot that follows the starting model now (its model is the current starting model), so a
 * Bot the owner set on purpose keeps its own. The choice carries its effort (the picker gives a
 * new model the default effort, bot-kit prefs `withDefaultEffort`); the starting model stores
 * none, so new Bots start on the default effort too.
 */
export function planModelChoice(input: {
  readonly scope: ModelPickerScope;
  readonly choice: ModelRef;
  readonly slug: string | null;
  /** The starting model in effect now (`defaultModel`). */
  readonly startingModel: ModelRef | null;
  readonly bots: ReadonlyArray<{ readonly slug: string; readonly model: ModelRef | null }>;
}): ModelChoicePlan {
  const bot: ModelRef = { instanceId: input.choice.instanceId, model: input.choice.model, ...(input.choice.options?.length ? { options: input.choice.options } : {}) };
  if (input.scope === "bot") return { bot, startingModel: null, followers: [] };
  const followers = sameIdentity(input.startingModel, bot)
    ? []
    : input.bots.filter((entry) => entry.slug !== input.slug && sameIdentity(entry.model, input.startingModel)).map((entry) => entry.slug);
  return { bot, startingModel: { instanceId: bot.instanceId, model: bot.model }, followers };
}

/** More than this many other Bots moving asks first (§5: confirm before changing many Bots). */
export const CONFIRM_FOLLOWERS = 1;

/**
 * Every Bot's writes after the owner said yes: the starting model, then each follower in turn
 * (one at a time: each is a bot.json, BotState, project and routines save). Returns the Bots that
 * didn't move, with why.
 */
export async function applyEveryBot(
  plan: ModelChoicePlan,
  deps: { readonly writeStartingModel: (model: ModelRef) => void; readonly moveBot: (slug: string, model: ModelRef) => Promise<{ readonly ok: true } | { readonly ok: false; readonly error: string }> },
): Promise<ReadonlyArray<{ readonly slug: string; readonly error: string }>> {
  if (plan.startingModel !== null) deps.writeStartingModel(plan.startingModel);
  const failed: Array<{ slug: string; error: string }> = [];
  for (const slug of plan.followers) {
    const moved = await deps.moveBot(slug, plan.bot);
    if (!moved.ok) failed.push({ slug, error: moved.error });
  }
  return failed;
}

/**
 * Where a picker's Sign in or Set up goes: today's flow, never a new one. Claude: setup's Connect
 * Claude card (`/welcome`), which sets the Bots up, installs Claude Code if it is missing and signs
 * in, all from one card. Codex: the desktop app's Terminal on Codex's own login
 * (`providerSignIn`) for a sign-in, else Settings' Codex row, which says how.
 */
export function signInTarget(driver: string, terminal: boolean): { readonly kind: "terminal"; readonly provider: "codex" } | { readonly kind: "link"; readonly to: "/welcome" } | { readonly kind: "settings"; readonly row: "codex" } {
  if (driver !== "codex") return { kind: "link", to: "/welcome" };
  return terminal ? { kind: "terminal", provider: "codex" } : { kind: "settings", row: "codex" };
}
