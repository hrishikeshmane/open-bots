/**
 * The launcher control API as the UI sees it: health (`/v1/health`) and the bots provider info
 * (`/v1/bots-provider`) for readiness, settings and the account sheet, both watched on the
 * launcher's stream (connection/launcherEvents.ts), so a change shows without polling. It follows
 * the active server: a launcher token is only used for the server it was paired with. Writes:
 * `setUpBots` (ensure the bots dir + register the instance with T3) and `setBotsOptions` (sandbox
 * opt-out, MCP opt-ins). `recheck` re-probes T3's provider status too.
 */
import type { BotsModels, BotsProviderInfo, BotsProviderOptions, ControlResult } from "@open-bots/bot-kit/control";
import { controlFailure, type ControlProbe } from "@open-bots/bot-kit/readiness";
import { BOTS_PROVIDER_INSTANCE_ID, type EnvironmentId } from "@open-bots/t3-adapter";
import { useEffect } from "react";

import { t3 } from "../../connection/client";
import { launcherControlClient, migrateLegacyLauncherControl, readLauncherControl, useLauncherControl } from "../../connection/control";
import { applyTopic, refreshTopic, useLauncherTopic, type Resource } from "../../connection/launcherEvents";
import { botsProviderTopic, healthTopic } from "../../connection/launcherTopics";
import { useActiveEnvironment, useSavedEnvironments } from "../../connection/hooks";
import { refreshCodexBots } from "../../lib/codexBots";
import { runCommand } from "../../lib/commands";

/** The active server the probe follows (set by `useLauncher`). */
let boundEnvironment: string | null = null;

/** Reads health and the bots provider info again now (after a change the launcher can't see, e.g. in T3). */
export function refreshLauncher(): Promise<void> {
  const control = readLauncherControl(boundEnvironment);
  return Promise.all([refreshTopic(healthTopic, true, control), refreshTopic(botsProviderTopic, true, control)]).then(() => undefined);
}

/** The probe from the two topics: checking until both answered once; health decides reachability. */
function probeOf(url: string, health: Resource<{ readonly launcher?: string; readonly t3Version?: string | null; readonly t3StartedAt?: string | null }>, info: Resource<BotsProviderInfo>): ControlProbe {
  if (health.status === "error") return controlFailure(url, { ok: false, status: health.httpStatus, error: health.error });
  if (health.status === "no-control" || health.status === "loading" || info.status === "loading") return { state: "checking", url };
  return {
    state: "ok",
    url,
    launcher: health.value.launcher ?? null,
    t3Version: health.value.t3Version ?? null,
    t3StartedAt: health.value.t3StartedAt ?? null,
    info: info.status === "ready" ? info.value : null,
    infoError: info.status === "error" ? info.error : null,
  };
}

/** The launcher probe for the active server and the bots provider info it last gave (also while it doesn't answer). */
function useLauncherState(): { readonly probe: ControlProbe; readonly last: BotsProviderInfo | null } {
  const environmentId = useActiveEnvironment()?.environmentId ?? null;
  const saved = useSavedEnvironments();
  const savedKey = saved.isReady ? saved.environments.map((environment) => environment.environmentId).join(" ") : null;
  useEffect(() => {
    if (savedKey !== null) migrateLegacyLauncherControl(savedKey ? savedKey.split(" ") : [], environmentId);
  }, [savedKey, environmentId]);
  useEffect(() => {
    boundEnvironment = environmentId;
  }, [environmentId]);
  const control = useLauncherControl(environmentId);
  const health = useLauncherTopic(healthTopic, true, control);
  const info = useLauncherTopic(botsProviderTopic, true, control);
  if (control === null) return { probe: { state: "missing" }, last: null };
  return { probe: probeOf(control.url, health, info), last: info.status === "ready" || info.status === "error" ? info.value : null };
}

/** The shared launcher probe for the active server; follows a new pairing, Forget or a server switch. */
export function useLauncher(): ControlProbe {
  return useLauncherState().probe;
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
  const { probe, last } = useLauncherState();
  if (probe.state === "missing") return { allowed: undefined, checking: false };
  return { allowed: probe.state === "ok" || last !== null ? (last?.agentBrowser?.allowed ?? true) : null, checking: probe.state === "checking" };
}

/** The models that resolve for Bots on this host (`GET /v1/bots-provider` `models`), null until the launcher answers. */
export function useHostModels(): BotsModels | null {
  return launcherInfo(useLauncher())?.models ?? null;
}

/** A write's answer is the new bots provider info; a refused write (400, 409…) is the caller's error to show. */
function accept(result: ControlResult<BotsProviderInfo>, control: ReturnType<typeof readLauncherControl>) {
  if (result.ok) applyTopic(botsProviderTopic, true, result.value, control);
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
  accept(ensured, control);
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
  await refreshLauncher();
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
    refreshLauncher(),
    // The codex-bots report too: the Codex approvals row says to Re-check once the offline suite
    // passed, and its stamp is read on every GET (fresh-install NEW-2); a failed sandbox trial
    // runs again (RC3-04).
    refreshCodexBots({ fresh: true, retrySandbox: true }),
  ]);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}

/** `PUT /v1/bots-provider/options`: the sandbox opt-out and the MCP opt-ins (super users). */
export async function setBotsOptions(patch: Partial<Pick<BotsProviderOptions, "sandbox" | "userMcpServers">>): Promise<ActionResult> {
  const control = readLauncherControl(boundEnvironment);
  const client = launcherControlClient(control);
  if (client === null || control === null) return { ok: false, error: "This browser has no launcher token." };
  const result = await client.setBotsProviderOptions(patch);
  accept(result, control);
  return result.ok ? { ok: true } : { ok: false, error: result.error };
}
