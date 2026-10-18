/**
 * The launcher control API as the UI sees it: one shared probe
 * (`GET /v1/health` + `GET /v1/bots-provider`) for readiness, settings and
 * the account sheet, refreshed while anything shows it (every 30 s, on focus,
 * after each write). It follows the active server: a launcher token is only
 * used for the server it was paired with. Writes: `setUpBots` (ensure the bots
 * dir + register the instance with T3) and `setBotsOptions` (sandbox opt-out,
 * MCP opt-ins). `recheck` re-probes T3's provider status too.
 */
import type { BotsModels, BotsProviderInfo, BotsProviderOptions, ControlResult } from "@open-bots/bot-kit/control";
import { controlFailure, type ControlProbe } from "@open-bots/bot-kit/readiness";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect, useSyncExternalStore } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, migrateLegacyLauncherControl, readLauncherControl, useLauncherControl, type LauncherControl } from "../../connection/control";
import { useActiveEnvironment, useSavedEnvironments } from "../../connection/hooks";
import { refreshCodexBots } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";

const REFRESH_MS = 30_000;
const listeners = new Set<() => void>();
// With a saved token the first answer is pending, not "no token".
const initialControl = typeof window === "undefined" ? null : readLauncherControl();
let probe: ControlProbe = initialControl === null ? { state: "missing" } : { state: "checking", url: initialControl.url };
let probedFor: string | null = null;
let inflight: { readonly key: string | null; readonly promise: Promise<void> } | null = null;
let timer: ReturnType<typeof setInterval> | null = null;
/** The active server the probe follows (set by `useLauncher`). */
let boundEnvironment: string | null = null;

const keyOf = (control: LauncherControl | null) => (control === null ? null : `${control.environmentId} ${control.url} ${control.token}`);

/** The bots provider info the launcher last gave, per launcher (`key`): what stays true while it doesn't answer. */
let lastInfo: { readonly key: string | null; readonly info: BotsProviderInfo } | null = null;

function publish(next: ControlProbe) {
  probe = next;
  if (next.state === "ok" && next.info !== null) lastInfo = { key: probedFor, info: next.info };
  for (const listener of listeners) listener();
}

/**
 * The bots provider info the launcher gave last for this server, also while it doesn't answer
 * (the details pane keeps saying what it said, never a default: QA pass 2, shot 39). Null when it
 * never answered here.
 */
export function lastLauncherInfo(): BotsProviderInfo | null {
  return lastInfo !== null && lastInfo.key === probedFor ? lastInfo.info : null;
}

/**
 * Re-reads health and the bots provider info (one request pair in flight at a time). `fresh`: a
 * read that starts now, after the one in flight (which may predate a write the caller just made).
 */
export function refreshLauncher(options: { readonly fresh?: boolean } = {}): Promise<void> {
  const control = readLauncherControl(boundEnvironment);
  const key = keyOf(control);
  // One request pair per server at a time; a probe for the previous server is not reused.
  if (inflight !== null && inflight.key === key) return options.fresh ? inflight.promise.then(() => refreshLauncher()) : inflight.promise;
  const client = launcherControlClient(control);
  if (client === null || control === null) {
    probedFor = null;
    publish({ state: "missing" });
    return Promise.resolve();
  }
  if (key !== probedFor) {
    probedFor = key;
    publish({ state: "checking", url: control.url });
  }
  // Answers for a server that is no longer the current one are dropped.
  const current = () => keyOf(readLauncherControl(boundEnvironment)) === key;
  const promise = (async () => {
    const health = await client.health();
    if (!current()) return;
    if (!health.ok) {
      publish(controlFailure(control.url, health));
      return;
    }
    const info = await client.botsProvider();
    if (!current()) return;
    publish({
      state: "ok",
      url: control.url,
      launcher: health.value.launcher ?? null,
      t3Version: health.value.t3Version ?? null,
      t3StartedAt: health.value.t3StartedAt ?? null,
      info: info.ok ? info.value : null,
      infoError: info.ok ? null : info.error,
    });
  })().finally(() => {
    if (inflight?.promise === promise) inflight = null;
  });
  inflight = { key, promise };
  return promise;
}

function onVisible() {
  if (document.visibilityState === "visible") void refreshLauncher();
}

/** Back online: probe now, not at the next 30 s tick (QA pass 2, B6). */
function onOnline() {
  void refreshLauncher();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  if (listeners.size === 1) {
    timer = setInterval(() => void refreshLauncher(), REFRESH_MS);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    window.addEventListener("online", onOnline);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) {
      if (timer !== null) clearInterval(timer);
      timer = null;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
      window.removeEventListener("online", onOnline);
    }
  };
}

/** The shared launcher probe for the active server; refreshes on a new pairing, Forget or a server switch. */
export function useLauncher(): ControlProbe {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const saved = useSavedEnvironments();
  const savedKey = saved.isReady ? saved.environments.map((environment) => environment.environmentId).join(" ") : null;
  useEffect(() => {
    if (savedKey !== null) migrateLegacyLauncherControl(savedKey ? savedKey.split(" ") : [], environmentId);
  }, [savedKey, environmentId]);
  const control = useLauncherControl(environmentId);
  const key = `${environmentId} ${keyOf(control)}`;
  const current = useSyncExternalStore(subscribe, () => probe, () => probe);
  useEffect(() => {
    boundEnvironment = environmentId;
    void refreshLauncher();
  }, [key, environmentId]);
  return current;
}

/** The bots provider info when the launcher answered, else null. */
export function launcherInfo(current: ControlProbe): BotsProviderInfo | null {
  return current.state === "ok" ? current.info : null;
}

/**
 * Whether Bots get the server's browser (the launcher's `agentBrowser.allowed`; false in this
 * version: its tabs could share your signed-in sites). An older launcher that says nothing: true.
 * While it doesn't answer, what it said last; null when it never did; undefined without a launcher
 * token (the server's own view then). The chat header, the computer page and the details pane all
 * read this, so they say the same.
 */
export function useBotBrowser(): { readonly allowed: boolean | null | undefined; readonly checking: boolean } {
  const probe = useLauncher();
  if (probe.state === "missing") return { allowed: undefined, checking: false };
  const last = probe.state === "ok" ? launcherInfo(probe) : lastLauncherInfo();
  return { allowed: probe.state === "ok" || last !== null ? (last?.agentBrowser?.allowed ?? true) : null, checking: probe.state === "checking" };
}

/** The models that resolve for Bots on this host (`GET /v1/bots-provider` `models`), null until the launcher answers. */
export function useHostModels(): BotsModels | null {
  return launcherInfo(useLauncher())?.models ?? null;
}

function accept(result: ControlResult<BotsProviderInfo>, url: string) {
  if (result.ok && probe.state === "ok") publish({ ...probe, info: result.value });
  else if (result.ok) void refreshLauncher();
  // A refused write (400, 409…) is the caller's error to show; only a lost launcher changes the probe.
  else if (result.status === 0 || result.status === 401) publish(controlFailure(url, result));
}

export type ActionResult = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * "Set up": creates the bots CLAUDE_CONFIG_DIR and its settings through the launcher
 * (idempotent), registers the instance with T3 (no-op when it is already there) and asks T3
 * to probe its login. Never touches ~/.claude. A dev launcher without `--with-claude`
 * (`devWithClaude: false`) keeps real Claude off: the instance is registered off and not probed
 * (real-Claude QA RC2-03).
 */
export async function setUpBots(environmentId: EnvironmentId): Promise<ActionResult> {
  const control = readLauncherControl(environmentId);
  const client = launcherControlClient(control);
  if (client === null || control === null) return { ok: false, error: "This browser has no launcher token. Pair with a link from the pair command." };
  const ensured = await client.ensureBotsProvider();
  accept(ensured, control.url);
  if (!ensured.ok) return { ok: false, error: ensured.error };
  const enabled = ensured.value.devWithClaude !== false;
  // `providerEnvironment`: the Bots' built PATH (tools/bin, system dirs, node's and claude's dirs), their temp root.
  const registered = await runCommand(t3.bots.ensureProviderInstance, {
    environmentId,
    configDir: ensured.value.configDir,
    environment: ensured.value.providerEnvironment,
    enabled,
  });
  if (!registered.ok) return { ok: false, error: registered.error };
  if (enabled) await runCommand(t3.servers.refreshProviders, { environmentId, instanceId: BOTS_PROVIDER_INSTANCE_ID });
  // The ensure's report was read before T3 had the instance: read it again now, or readiness
  // keeps "T3's text generation instance is not set up yet" until the next Re-check (FI-09).
  await refreshLauncher({ fresh: true });
  return { ok: true };
}

/**
 * Re-check: asks T3 to probe the bots instance again (install, login, models; no model turn) and
 * re-reads the launcher (its bots provider and codex-bots reports). T3 pushes the new provider
 * status through the config stream.
 */
export async function recheck(environmentId: EnvironmentId | null): Promise<ActionResult> {
  const [result] = await Promise.all([
    environmentId === null
      ? Promise.resolve({ ok: true as const, value: undefined })
      : runCommand(t3.servers.refreshProviders, { environmentId, instanceId: BOTS_PROVIDER_INSTANCE_ID }),
    // Reads that start now: one already in flight may predate what the user just fixed.
    refreshLauncher({ fresh: true }),
    // The codex-bots report too: the Codex approvals row says to Re-check once the offline suite
    // passed, and its stamp is read on every GET (fresh-install NEW-2); a failed sandbox trial
    // runs again (RC3-04).
    refreshCodexBots({ fresh: true, retrySandbox: true }),
  ]);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/** @deprecated use `recheck` */
export const recheckBotsLogin = (environmentId: EnvironmentId) => recheck(environmentId);

/** `PUT /v1/bots-provider/options`: the sandbox opt-out and the MCP opt-ins (super users). */
export async function setBotsOptions(patch: Partial<Pick<BotsProviderOptions, "sandbox" | "userMcpServers">>): Promise<ActionResult> {
  const control = readLauncherControl(boundEnvironment);
  const client = launcherControlClient(control);
  if (client === null || control === null) return { ok: false, error: "This browser has no launcher token." };
  const result = await client.setBotsProviderOptions(patch);
  accept(result, control.url);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
