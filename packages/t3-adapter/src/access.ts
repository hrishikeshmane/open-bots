/**
 * Who is signed in to this server: T3's own access stream and revoke commands (client-runtime
 * `createAuthEnvironmentAtoms`, the same ones T3's Settings › Access uses), as our plain views.
 *
 *   t3.access.atom(env)          AccessView: every signed-in device, live (`subscribeAuthAccess`)
 *   t3.access.signedIn           who is signed in now, as one answer: read from the server's own store
 *                                after the call, never from the live view (which may not have come yet)
 *   t3.access.revokeClient       signs one session out (T3 closes its socket at once)
 *   t3.access.revokeLink         voids a pairing link nobody used yet
 *
 * T3 records each session's device type, OS and browser from its user agent; the label a pairing
 * carried ("bot-web" for `openbots pair`) says nothing to a person, so a browser is named by its
 * device. The sessions the computer issued to itself with the server's CLI (`openbots-*`: the notifier,
 * the limits worker, scripts, setup) are its plumbing: they are left out. They are known by their
 * subject, which only that CLI sets: a label or a device type is the client's own word, so a paired
 * client that called itself `openbots-…` is still listed and signed out. A phone paired
 * through remote access (`openbots-device:<id>`) carries its launcher device id, so the app can
 * sign it out through the launcher (which also stops its pushes) instead. A browser paired with a
 * link (`bot-web:<id>`) carries its launcher token's id, so its Sign out ends that token too.
 *
 * Needs the `access:read` scope (the computer's own pairing has it; a phone's narrowed one doesn't:
 * its view is "unavailable").
 */
import { subscribe } from "@t3tools/client-runtime/rpc";
import { createAuthEnvironmentAtoms } from "@t3tools/client-runtime/state/auth";
import { createEnvironmentCommand } from "@t3tools/client-runtime/state/runtime";
import type { AuthAccessStreamEvent, AuthClientSession } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { AuthSessionId } from "@t3tools/contracts/baseSchemas";
import { WS_METHODS } from "@t3tools/contracts/rpc";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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

/** A pairing link nobody used yet, and the launcher's phone or browser it was made for (null: anyone's). */
export interface OpenLinkView {
  readonly id: string;
  readonly launcherDeviceId: string | null;
  readonly launcherBrowserId: string | null;
}

/** One answer to "who is signed in now?" (`signedIn`). */
export interface SignedInNow {
  readonly clients: ReadonlyArray<AccessClientView>;
  /** Pairing links nobody used yet: each would sign one more device in. */
  readonly openLinks: ReadonlyArray<OpenLinkView>;
}

/**
 * The subjects of sessions made with the server's CLI on the computer itself: one it issued (T3's
 * EnvironmentAuth `issueSession`), and the one a CLI command holds while it runs (cli/runningServer.ts).
 */
const CLI_SUBJECTS: ReadonlySet<string> = new Set(["cli-issued-session", "cli"]);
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

/** One T3 client session → our view, or null for the computer's own (pure, tested). */
export function toAccessClient(session: AuthClientSession): AccessClientView | null {
  // A machine linked here names itself "T3 Code · <its name>" (PeerLinks.ts): its name is what a person knows.
  const label = (session.client.label ?? "").replace(/^T3 Code · (?=\S)/, ""); // t3-copy-ok: removed, never shown
  if (CLI_SUBJECTS.has(session.subject)) return null;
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

/** The snapshot a fresh subscription opens with → `SignedInNow` (pure, tested); null for any other event. */
export function toSignedInNow(event: AuthAccessStreamEvent): SignedInNow | null {
  if (event.type !== "snapshot") return null;
  return {
    clients: sortAccessClients(event.payload.clientSessions.flatMap((session: AuthClientSession) => toAccessClient(session) ?? [])),
    openLinks: event.payload.pairingLinks.map((link) => ({ id: link.id, launcherDeviceId: DEVICE_LABEL.exec(link.label ?? "")?.[1] ?? null, launcherBrowserId: BROWSER_LABEL.exec(link.label ?? "")?.[1] ?? null })),
  };
}

export class SignedInUnreadError extends Schema.TaggedError<SignedInUnreadError>()("SignedInUnreadError", { message: Schema.String }) {}

/**
 * Who is signed in, once: T3 has no call that lists sessions, but every `subscribeAuthAccess` opens
 * with a snapshot it reads from its store then, so a new subscription's first value is the answer.
 */
const signedInOnce = subscribe(WS_METHODS.subscribeAuthAccess, {}).pipe(
  Stream.runHead,
  Effect.timeoutOption("15 seconds"),
  Effect.flatMap((head) => {
    const now = Option.match(Option.flatten(head), { onNone: () => null, onSome: toSignedInNow });
    return now === null ? Effect.fail(new SignedInUnreadError({ message: "OpenBots didn't answer in time." })) : Effect.succeed(now);
  }),
);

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

  const signedIn = createEnvironmentCommand(atomRuntime, { label: "t3-adapter:access:signed-in", execute: (_input: null) => signedInOnce });

  return {
    /** Who is signed in now, and the unused pairing links: the server's answer to this call. */
    signedIn: wrapCommand(
      signedIn,
      (input: { readonly environmentId: EnvironmentId }) => ({ environmentId: input.environmentId, input: null }),
      (now) => now,
    ),
    /** Voids a pairing link nobody used yet. */
    revokeLink: wrapCommand(
      auth.revokePairingLink,
      (input: { readonly environmentId: EnvironmentId; readonly linkId: string }) => ({ environmentId: input.environmentId, input: { id: input.linkId } }),
      () => undefined,
    ),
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
