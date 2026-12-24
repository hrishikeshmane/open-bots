/**
 * Servers (T3 environments): the saved list, live connection state, pairing,
 * retry/remove/enable, server info (version, providers) and version skew.
 */
import { ConnectionBlockedError, ConnectionOnboarding, type ConnectionCatalogEntry, type SupervisorConnectionState, connectionProjectionPhase } from "@t3tools/client-runtime/connection";
import { Persistence } from "@t3tools/client-runtime/platform";
import { createAtomCommandScheduler, createRuntimeCommand } from "@t3tools/client-runtime/state/runtime";
import { ProviderInstanceId, type EnvironmentId } from "@t3tools/contracts";
import { resolveRemotePairingTarget, stripPairingTokenFromUrl } from "@t3tools/shared/remote";
import { compareSemverVersions, parseSemver } from "@t3tools/shared/semver";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";

import { wrapCommand } from "./commands.ts";
import { toServerInfo } from "./providers.ts";
import { pairingRefusal, reservedServerReason } from "./reservedHosts.ts";
import type { T3Runtime } from "./runtime.ts";
import type {
  PairInput,
  ServerConnectionView,
  ServerInfo,
  ServersState,
  ServerView,
  VersionSkew,
} from "./types.ts";

export { pairingRefusal, pairingTargetAddresses, RESERVED_LOCAL_PORTS, reservedServerReason } from "./reservedHosts.ts";
export { toProviderView, toServerInfo } from "./providers.ts";

function toServerView(environmentId: EnvironmentId, entry: ConnectionCatalogEntry): ServerView {
  const profile = Option.getOrNull(entry.profile);
  return {
    environmentId,
    label: entry.target.label,
    httpBaseUrl: profile && "httpBaseUrl" in profile ? String(profile.httpBaseUrl) : null,
    enabled: entry.enabled,
  };
}

const PHASES: Record<string, ServerConnectionView["phase"]> = {
  available: "idle",
  connecting: "connecting",
  connected: "connected",
  offline: "offline",
  backoff: "retrying",
  blocked: "blocked",
};

export function toConnectionView(state: SupervisorConnectionState): ServerConnectionView {
  return {
    phase: PHASES[state.phase] ?? "unknown",
    ready: connectionProjectionPhase(state) === "ready",
    error: state.lastFailure ? state.lastFailure.detail : null,
    errorReason: state.lastFailure ? state.lastFailure.reason : null,
    retryAt: state.retryAt,
  };
}

/** Belt and braces: the base URL T3's own resolver would connect to (an invalid input is T3's error to report). */
function resolvedTargetRefusal(input: ConnectionOnboarding.PairingConnectionInput): string | null {
  try {
    return reservedServerReason(resolveRemotePairingTarget(input).httpBaseUrl);
  } catch {
    return null;
  }
}

const NO_CONNECTION = Atom.make<ServerConnectionView | null>(null);
const NO_INFO = Atom.make<ServerInfo | null>(null);

export function makeServers(rt: T3Runtime) {
  const { atomRuntime, catalog, firstConnection, server } = rt.core;

  const listAtom = Atom.make((get): ServersState => {
    const value = get(catalog.catalogValueAtom);
    return {
      isReady: value.isReady,
      servers: [...value.entries].map(([id, entry]) => toServerView(id, entry)),
    };
  }).pipe(Atom.withLabel("t3-adapter:servers:list"));

  const connectionFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ServerConnectionView | null => {
      const state = Option.getOrNull(AsyncResult.value(get(catalog.stateAtom(environmentId))));
      return state === null ? null : toConnectionView(state);
    }),
  );

  const infoFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): ServerInfo | null => {
      const config = get(server.configValueAtom(environmentId));
      return config === null ? null : toServerInfo(config);
    }),
  );

  const scheduler = createAtomCommandScheduler();
  /**
   * Fetches the server's descriptor, checks protocol compatibility, exchanges
   * the one-time pairing code for a bearer token (POST /oauth/token) and
   * saves the connection. Refuses the user's own T3 servers (3773/3774).
   */
  const pairCommand = createRuntimeCommand(atomRuntime, {
    label: "t3-adapter:servers:pair",
    scheduler,
    concurrency: { mode: "singleFlight", key: (input: ConnectionOnboarding.PairingConnectionInput) => JSON.stringify(input) },
    execute: (input: ConnectionOnboarding.PairingConnectionInput) => {
      const refusal = pairingRefusal(input) ?? resolvedTargetRefusal(input);
      if (refusal !== null) return Effect.fail(new ConnectionBlockedError({ reason: "configuration", detail: refusal }));
      return ConnectionOnboarding.ConnectionOnboarding.pipe(Effect.flatMap((onboarding) => onboarding.registerPairing(input)));
    },
  });

  /** Deletes the chats, shell and server config this browser keeps of a server; the saved server stays. */
  const dropCacheCommand = createRuntimeCommand(atomRuntime, {
    label: "t3-adapter:servers:dropCache",
    scheduler,
    execute: (environmentId: EnvironmentId) => Persistence.EnvironmentCacheStore.pipe(Effect.flatMap((cache) => cache.clear(environmentId))),
  });

  return {
    /** Saved servers. */
    listAtom,
    /** Live connection state of one server (null until known, or for `null`). */
    connectionAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_CONNECTION : connectionFamily(environmentId)),
    /** Server version and providers, from the server config stream. */
    infoAtom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_INFO : infoFamily(environmentId)),
    pair: wrapCommand(
      pairCommand,
      (input: PairInput): ConnectionOnboarding.PairingConnectionInput =>
        "pairingUrl" in input ? { pairingUrl: input.pairingUrl } : { host: input.host, pairingCode: input.pairingCode },
      (environmentId) => environmentId as EnvironmentId,
    ),
    remove: wrapCommand(catalog.remove, (environmentId: EnvironmentId) => environmentId, () => undefined),
    /** Deletes what this browser keeps of a server's chats (a browser that learns it is signed out); `remove` does it too. */
    dropCache: wrapCommand(dropCacheCommand, (environmentId: EnvironmentId) => environmentId, () => undefined),
    retry: wrapCommand(catalog.retryNow, (environmentId: EnvironmentId) => environmentId, () => undefined),
    /**
     * Re-probes one provider instance (install, login, models), or every instance without
     * `instanceId`. No model turn; the new status arrives through `infoAtom`.
     */
    refreshProviders: wrapCommand(
      server.refreshProviders,
      (input: { readonly environmentId: EnvironmentId; readonly instanceId?: string }) => ({
        environmentId: input.environmentId,
        input: input.instanceId === undefined ? {} : { instanceId: ProviderInstanceId.make(input.instanceId) },
      }),
      () => undefined,
    ),
    /** Waits for the first connection, as every command does: for a check of the app's own that must be fresh when the command goes. */
    firstConnection: wrapCommand(firstConnection, (environmentId: EnvironmentId) => ({ environmentId, input: null }), () => undefined),
    setEnabled: wrapCommand(
      catalog.setEnabled,
      (input: { readonly environmentId: EnvironmentId; readonly enabled: boolean }) => input,
      () => undefined,
    ),
  };
}

export type Servers = ReturnType<typeof makeServers>;

/** Fragment/query parameters our pairing links carry next to T3's `token` (see the launcher's `pair`). */
/**
 * `ticket`: the launcher's one-time, 60-second ticket the web app swaps for its token (what the
 * launcher's links carry). `token`: the token itself, which older links and QA sidecars carried.
 * `away`: OpenBots runs on another computer, behind a tunnel (`openbots connect`).
 */
export const CONTROL_LINK_PARAMS = { url: "control", token: "controlToken", ticket: "controlTicket", away: "away" } as const;

/**
 * Removes every secret from a pairing link before it goes back into the
 * address bar or history: T3's one-time `token` and our launcher control
 * ticket or token. Non-secret parameters (`host`, `control`) stay.
 */
export function stripPairingSecretsFromUrl(url: URL): URL {
  const next = stripPairingTokenFromUrl(url);
  const hash = new URLSearchParams(next.hash.startsWith("#") ? next.hash.slice(1) : next.hash);
  const secrets = [CONTROL_LINK_PARAMS.token, CONTROL_LINK_PARAMS.ticket];
  if (secrets.some((key) => hash.has(key))) {
    for (const key of secrets) hash.delete(key);
    next.hash = hash.toString();
  }
  for (const key of secrets) next.searchParams.delete(key);
  return next;
}

const core = (version: string) => version.replace(/[-+].*$/, "");

/**
 * Warns when the connected T3 server is not the release open-bots was built
 * against (t3-pin.json). Any skew can break things; "server-older" is the
 * riskiest. Adapted from T3's apps/web/src/versionSkew.ts
 * (resolveVersionMismatch): nightly vs nightly compares the full version,
 * otherwise major.minor.patch.
 */
export function resolveVersionSkew(serverVersion: string | null | undefined, expectedVersion: string): VersionSkew | null {
  const server = serverVersion?.trim().replace(/^v/, "") ?? "";
  const expected = expectedVersion.trim().replace(/^v/, "");
  if (!server || !expected || server === expected) return null;
  const bothNightly =
    parseSemver(server)?.prerelease[0] === "nightly" && parseSemver(expected)?.prerelease[0] === "nightly";
  const left = bothNightly ? server : core(server);
  const right = bothNightly ? expected : core(expected);
  const different: VersionSkew = {
    kind: "different",
    serverVersion: server,
    expectedVersion: expected,
    message: `This server runs ${server}; OpenBots expects ${expected}.`,
  };
  if (!parseSemver(left) || !parseSemver(right)) return different;
  const order = compareSemverVersions(left, right);
  if (order === 0) return different;
  return order < 0
    ? {
        kind: "server-older",
        serverVersion: server,
        expectedVersion: expected,
        message: `This server runs an older release (${server}) than OpenBots expects (${expected}). Some features may fail.`,
      }
    : {
        kind: "server-newer",
        serverVersion: server,
        expectedVersion: expected,
        message: `This server runs a newer release (${server}) than OpenBots was built for (${expected}).`,
      };
}
