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
import { canRunBots, pickNewBotModel, restrictBotsModels, unavailableModelNote } from "@open-bots/bot-kit/prefs";
import { botProviderRefusal, BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type BotsProviderStatus, type EnvironmentId, type ModelRef, type ProviderView } from "@open-bots/t3-adapter";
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
  readonly models: ReadonlyArray<{ readonly slug: string; readonly name: string; readonly isDefault: boolean }>;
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

function choiceOf(provider: ProviderView): ProviderChoice {
  const models = provider.models.length > 0 ? provider.models : [{ slug: "default", name: "Default", isDefault: true }];
  let note: string | null = null;
  if (!provider.enabled) note = "Disabled on this server.";
  else if (provider.authStatus !== "authenticated" && provider.instanceId !== FAKE_INSTANCE_ID) note = "Not logged in yet.";
  else if (provider.status === "error") note = provider.message ?? "Reports an error.";
  return {
    instanceId: provider.instanceId,
    label: provider.displayName ?? provider.instanceId,
    driver: provider.driver,
    // The fake agent needs no login.
    ready: canRunBots(provider, FAKE_INSTANCE_ID),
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
      proven,
      loaded: info !== null,
    };
  }, [info, status, prefs, hostModels, proven]);
}
