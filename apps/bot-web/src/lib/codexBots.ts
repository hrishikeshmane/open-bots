/**
 * codex-bots in bot-web (docs/hld/codex-bots.md): the launcher's report on CODEX_HOME, Set up and
 * Re-check. Set up keeps the order the hardening needs (Fable round 1 item 7): the launcher writes
 * CODEX_HOME's config.toml first, then the instance is registered with T3, then T3 probes it.
 */
import type { CodexReadinessInput, RunBlocker } from "@open-bots/bot-kit/readiness";
import type { BotsModels } from "@open-bots/bot-kit/control";
import { modelUnavailableHere } from "@open-bots/bot-kit/prefs";
import { BOTS_PROVIDER_INSTANCE_ID, CODEX_BOTS_INSTANCE_ID, type EnvironmentId, type ModelRef } from "@open-bots/t3-adapter";
import { useEffect, useSyncExternalStore } from "react";

import { launcherControlClient, readLauncherControl } from "../connection/control";
import { onLauncherBack } from "../connection/launcherGate";
import { t3 } from "../connection/client";
import { runCommand } from "./commands";

type Probe = CodexReadinessInput["probe"];

let probe: Probe = { state: "missing" };
const listeners = new Set<() => void>();
const publish = (next: Probe) => {
  probe = next;
  for (const listener of listeners) listener();
};
let inflight: Promise<void> | null = null;

/**
 * Reads `GET /v1/codex-bots` again (never more than one request at a time). `fresh`: a read that
 * starts now (Re-check, after the offline suite stamped the binary), not one already in flight
 * that may have left before (fresh-install NEW-2). `retrySandbox` (Re-check): when the last
 * answer says Codex's sandbox trial failed, the launcher runs it again first (QA round 3 RC3-04:
 * bwrap fails now and then, and that one failure blocked every Codex Bot); when the Bots have no
 * sign-in, it looks for the person's own now, not on its next look.
 */
export function refreshCodexBots(options: { readonly fresh?: boolean; readonly retrySandbox?: boolean } = {}): Promise<void> {
  if (inflight !== null) return options.fresh ? inflight.then(() => refreshCodexBots({ ...options, fresh: false })) : inflight;
  const control = launcherControlClient();
  if (control === null) {
    publish({ state: "missing" });
    return Promise.resolve();
  }
  const retry = options.retrySandbox === true && probe.state === "ok" && probe.info.configPresent && probe.info.sandbox.available === false;
  const signIn = options.retrySandbox === true && probe.state === "ok" && probe.info.configPresent && probe.info.authFilePresent === false;
  if (probe.state !== "ok") publish({ state: "checking" });
  inflight = (async () => {
    if (retry) await control.ensureCodexBots({ retrySandbox: true });
    else if (signIn) await control.ensureCodexBots();
    const result = await control.codexBots();
    publish(result.ok ? { state: "ok", info: result.value } : { state: "error", error: result.error });
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

// A read that failed comes back with the launcher.
onLauncherBack(() => {
  if (listeners.size > 0 && probe.state === "error") void refreshCodexBots();
});

/** The launcher's codex-bots report as last read (outside React). */
export const codexBotsProbe = (): Probe => probe;

/** The launcher's codex-bots report, read once per mount and on refresh (Re-check reads it again). */
export function useCodexBots(): Probe {
  const value = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => probe,
  );
  useEffect(() => {
    void refreshCodexBots();
  }, []);
  return value;
}

export type CodexActionResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * Set up: the launcher creates CODEX_HOME and writes its config.toml (and tries the sandbox),
 * then T3 gets the hardened instance, then T3 probes its login. Nothing in ~/.codex is changed. A dev
 * launcher without `--with-codex` (`devWithCodex: false`) keeps real Codex off: the instance is
 * registered off and not probed. The launcher is `environmentId`'s own (as setUpBots), never the
 * active one's: another install's values must not reach this T3. An update the launcher holds until
 * the Codex Bots' replies are done (`instanceWaits`) is left to it (writing now would end them), and said.
 */
export async function setUpCodexBots(environmentId: EnvironmentId): Promise<CodexActionResult> {
  const client = launcherControlClient(readLauncherControl(environmentId));
  if (client === null) return { ok: false, error: "Connect this browser again with a new link." };
  const ensured = await client.ensureCodexBots();
  if (!ensured.ok) return { ok: false, error: ensured.error };
  publish({ state: "ok", info: ensured.value });
  if (!ensured.value.configPresent) return { ok: false, error: "Couldn't set up Codex Bots: their settings file wasn't written." };
  const enabled = ensured.value.devWithCodex !== false;
  const registered = await runCommand(t3.bots.ensureCodexProviderInstance, {
    environmentId,
    codexHome: ensured.value.codexHome,
    environment: ensured.value.providerEnvironment,
    enabled,
    waits: ensured.value.instanceWaits === true,
  });
  if (!registered.ok) return { ok: false, error: registered.error };
  if (ensured.value.instanceWaits === true && !registered.value.changed) return { ok: false, error: "A Codex Bot is replying. This updates by itself once it's done." };
  if (enabled) await runCommand(t3.servers.refreshProviders, { environmentId, instanceId: CODEX_BOTS_INSTANCE_ID });
  return { ok: true };
}

/** Re-check: T3 probes codex-bots again (login, models; no model turn) and the launcher is read again. */
export async function recheckCodexBots(environmentId: EnvironmentId | null): Promise<CodexActionResult> {
  const [result] = await Promise.all([
    environmentId === null ? Promise.resolve({ ok: true as const, value: undefined }) : runCommand(t3.servers.refreshProviders, { environmentId, instanceId: CODEX_BOTS_INSTANCE_ID }),
    refreshCodexBots({ fresh: true, retrySandbox: true }),
  ]);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/**
 * Why a Codex Bot can't be sent to right now, or null: its folder holds what Codex would load by
 * itself (`GET /v1/codex-bots/folder/:botId`). Without a launcher there is nothing to check here
 * (and no Codex approval can be accepted either).
 */
export async function codexFolderProblem(botSlug: string): Promise<string | null> {
  const control = launcherControlClient();
  if (control === null) return null;
  const result = await control.codexFolderCheck(botSlug);
  if (!result.ok) return `OpenBots couldn't check the Bot's folder (${result.error})`;
  if (result.value.names.length === 0) return null;
  return `its folder holds ${result.value.names.join(", ")}, which Codex would load by itself (config, rules, hooks or instructions). Remove ${result.value.names.length === 1 ? "it" : "them"} first.`;
}

/**
 * Why a Codex Bot's message must not start a turn now, or null: T3's codex-bots entry is not the
 * managed one (another CODEX_HOME, launch args, a shadow home…) or Codex's sandbox does not run.
 * The run blocker alone would only explain the failure; these two would let the turn run outside
 * what OpenBots checked. A missing login is left to T3 (the turn fails, and says why).
 */
export function codexSendRefusal(blocker: RunBlocker | null): string | null {
  if (blocker === null || (blocker.checkId !== "codex-bots-instance" && blocker.checkId !== "codex-sandbox")) return null;
  return `Not sent: ${blocker.alone ?? blocker.message}`;
}

/**
 * Run now for a routine, with a Codex Bot's pre-send folder check first (Fable round 2: a routine
 * run skipped the lstat a chat message gets). Scheduled fires are T3's own and are covered by the
 * launcher's scan after every folder change. Returns what runCommand returns, or the refusal.
 * Pressed again while the first press is on its way, it is that one run.
 */
export function runRoutineNowChecked(input: RunNowInput): Promise<RunNowResult> {
  const key = JSON.stringify([input.environmentId, input.id]);
  const under = starting.get(key);
  if (under !== undefined) return under;
  const run = runNow(input).finally(() => starting.delete(key));
  starting.set(key, run);
  return run;
}
const starting = new Map<string, Promise<RunNowResult>>();
type RunNowResult = { readonly ok: true } | { readonly ok: false; readonly error: string };
interface RunNowInput {
  readonly environmentId: EnvironmentId;
  readonly id: string;
  readonly model: ModelRef | null;
  readonly slug: string | null;
  /** The host's models (the launcher's `models`): a routine on one it lacks doesn't run now (QA-2 B3 review). */
  readonly models?: BotsModels | null;
}

async function runNow(input: RunNowInput): Promise<RunNowResult> {
  if (input.model !== null && modelUnavailableHere(input.model, BOTS_PROVIDER_INSTANCE_ID, input.models)) {
    return { ok: false, error: `Not started: ${input.model.model} isn't available on this computer, so Claude would quietly use its own default. Open the routine and save it again to put it on its Bot's model.` };
  }
  if (input.model?.instanceId === CODEX_BOTS_INSTANCE_ID && input.slug !== null) {
    // First: Run now would wait for the first connection, and the check would be old by then.
    await runCommand(t3.servers.firstConnection, input.environmentId);
    const planted = await codexFolderProblem(input.slug);
    if (planted !== null) return { ok: false, error: `This Bot can't run on Codex right now: ${planted}` };
  }
  const result = await runCommand(t3.routines.runNow, { environmentId: input.environmentId, id: input.id });
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
