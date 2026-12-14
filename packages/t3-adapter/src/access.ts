/**
 * Who is signed in to this server: T3's own access stream and revoke commands (client-runtime
 * `createAuthEnvironmentAtoms`, the same ones T3's Settings › Access uses), as our plain views.
 *
 *   t3.access.atom(env)          AccessView: every signed-in device, live (`subscribeAuthAccess`)
 *   t3.access.revokeClient       signs one session out (T3 closes its socket at once)
 *
 * T3 records each session's device type, OS and browser from its user agent; the label a pairing
 * carried ("bot-web" for `openbots pair`) says nothing to a person, so a browser is named by its
 * device. The launcher's own sessions (`openbots-*`: the notifier, the limits worker, scripts,
 * setup) are its plumbing: they are left out, and nothing here can revoke them. A phone paired
 * through remote access (`openbots-device:<id>`) carries its launcher device id, so the app can
 * sign it out through the launcher (which also stops its pushes) instead. A browser paired with a
 * link (`bot-web:<id>`) carries its launcher token's id, so its Sign out ends that token too.
 *
 * Needs the `access:read` scope (the computer's own pairing has it; a phone's narrowed one doesn't:
 * its view is "unavailable").
 */
import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import type { AuthClientSession, EnvironmentId } from "@t3tools/contracts";
import { AuthSessionId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { AsyncResult, Atom } from "effect/reactivity";

import { describeError, wrapCommand } from "./commands.ts";
import type { T3Runtime } from "./runtime.ts";

export type AccessDeviceKind = "desktop" | "mobile" | "tablet" | "unknown";

export interface AccessClientView {
  readonly sessionId: string;
  /** "Chrome on macOS", "Safari on iOS"; the pairing's label only when it names something. */
  readonly name: string;
  /** Its browser and system ("Chrome on macOS"), whatever the name; null when T3 doesn't know. */
  readonly described: string | null;
  /** The address it signed in from, as T3 saw it (T3's own clients list shows it); null when unknown. */
  readonly ipAddress: string | null;
  readonly kind: AccessDeviceKind;
  /** This browser's own session. */
  readonly current: boolean;
  /** Has a live connection right now. */
  readonly connected: boolean;
  /** When it last connected (ISO), or null if never. */
  readonly lastSeenAt: string | null;
  readonly signedInAt: string;
  readonly expiresAt: string;
  /** A phone paired through remote access: its launcher device id (sign it out there). */
  readonly launcherDeviceId: string | null;
  /** A browser paired with a link: its launcher token's id (its Sign out ends that token too). */
  readonly launcherBrowserId: string | null;
}

export interface AccessView {
  /** unavailable: this session may not read access (a phone's narrowed scopes). */
  readonly status: "loading" | "ready" | "unavailable" | "error";
  readonly error: string | null;
  /** Newest activity first; this device first of all. */
  readonly clients: ReadonlyArray<AccessClientView>;
}

const LAUNCHER_LABEL = /^openbots-(?!device:)/;
const DEVICE_LABEL = /^openbots-device:(dev_[0-9a-f]{16})$/;
/** A browser paired with a link (`bot-web:<id>`): its own launcher token's id (control/browsers.mjs). */
const BROWSER_LABEL = /^bot-web:(brw_[0-9a-f]{16})$/;
/** Labels that only say which tool minted the pairing. */
const TOOL_LABELS: ReadonlySet<string> = new Set(["bot-web"]);

const iso = (value: unknown): string | null => {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  const millis = (value as { epochMilliseconds?: number }).epochMilliseconds;
  return typeof millis === "number" ? new Date(millis).toISOString() : null;
};

const KINDS: ReadonlySet<string> = new Set(["desktop", "mobile", "tablet"]);

/** One T3 client session → our view, or null for the launcher's own sessions (pure, tested). */
export function toAccessClient(session: AuthClientSession): AccessClientView | null {
  const label = session.client.label ?? "";
  // The launcher's plumbing and T3's agent clients (`deviceType: "bot"`) aren't devices a person signed in.
  if (LAUNCHER_LABEL.test(label) || session.client.deviceType === "bot") return null;
  const device = DEVICE_LABEL.exec(label);
  const browserToken = BROWSER_LABEL.exec(label);
  const kind = (KINDS.has(session.client.deviceType) ? session.client.deviceType : "unknown") as AccessDeviceKind;
  const { browser, os, ipAddress } = session.client;
  const described = browser && os ? `${browser} on ${os}` : (browser ?? os ?? null);
  const named = label !== "" && !TOOL_LABELS.has(label) && device === null && browserToken === null ? label : null;
  return {
    sessionId: session.sessionId,
    name: named ?? described ?? (device !== null ? "Phone" : kind === "unknown" ? "Unknown device" : `A ${kind}`),
    described,
    ipAddress: ipAddress ?? null,
    kind: device !== null && kind === "unknown" ? "mobile" : kind,
    current: session.current,
    connected: session.connected,
    lastSeenAt: iso(session.lastConnectedAt),
    signedInAt: iso(session.issuedAt) ?? "",
    expiresAt: iso(session.expiresAt) ?? "",
    launcherDeviceId: device?.[1] ?? null,
    launcherBrowserId: browserToken?.[1] ?? null,
  };
}

/** Sorts this device first, then by the latest activity (pure, tested). */
export function sortAccessClients(clients: ReadonlyArray<AccessClientView>): ReadonlyArray<AccessClientView> {
  const at = (client: AccessClientView) => (client.connected ? Number.MAX_SAFE_INTEGER : Date.parse(client.lastSeenAt ?? client.signedInAt) || 0);
  return [...clients].sort((a, b) => Number(b.current) - Number(a.current) || at(b) - at(a));
}

const isForbidden = (cause: unknown): boolean => {
  const tag = (cause as { _tag?: unknown } | null)?._tag;
  return tag === "EnvironmentAuthorizationError" || /scope|forbidden|not allowed|unauthori[sz]ed/i.test(describeError(cause));
};

const LOADING: AccessView = Object.freeze({ status: "loading", error: null, clients: [] });
const NO_ACCESS = Atom.make<AccessView>(LOADING);

export function makeAccess(rt: T3Runtime) {
  const { atomRuntime } = rt.core;
  const auth = createAuthEnvironmentAtoms(atomRuntime);

  const accessFamily = Atom.family((environmentId: EnvironmentId) =>
    Atom.make((get): AccessView => {
      const result = get(auth.accessChanges({ environmentId, input: null }));
      // The stream is projected to snapshots (client-runtime `projectAuthAccessSnapshot`); typed as any event.
      if (AsyncResult.isSuccess(result) && result.value.type === "snapshot") {
        const clients = result.value.payload.clientSessions.flatMap((session: AuthClientSession) => toAccessClient(session) ?? []);
        return { status: "ready", error: null, clients: sortAccessClients(clients) };
      }
      if (AsyncResult.isFailure(result)) {
        const cause = Cause.squash(result.cause);
        return isForbidden(cause) ? { status: "unavailable", error: null, clients: [] } : { status: "error", error: describeError(cause), clients: [] };
      }
      return LOADING;
    }).pipe(Atom.withLabel(`t3-adapter:access:${environmentId}`)),
  );

  return {
    /** Every signed-in device on this server, live. */
    atom: (environmentId: EnvironmentId | null) => (environmentId === null ? NO_ACCESS : accessFamily(environmentId)),
    /** Signs one session out; the device has to pair again. */
    revokeClient: wrapCommand(
      auth.revokeClient,
      (input: { readonly environmentId: EnvironmentId; readonly sessionId: string }) => ({ environmentId: input.environmentId, input: { sessionId: AuthSessionId.make(input.sessionId) } }),
      () => undefined,
    ),
  };
}
