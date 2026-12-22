/**
 * One server's connection as a person reads it (connectionHealth, the pairing and transport errors in
 * words) and what a failed control call means. Pure; readiness/index.ts builds its first checks on it.
 */
import type { ServerConnectionView } from "@open-bots/t3-adapter/types";

import type { BotsProviderInfo, ControlResult } from "../control/index.ts";

// ---------------------------------------------------------------- connection

export type ConnectionHealthState = "none" | "connecting" | "syncing" | "connected" | "server-down" | "unauthorized" | "blocked" | "offline";

export interface ConnectionHealth {
  readonly state: ConnectionHealthState;
  /** Short label for badges ("Connected", "OpenBots' server isn't answering"…: the last as the web app's notice says it, lib/reach.ts reachCause). */
  readonly label: string;
  /** What went wrong, in words (never a raw transport error). */
  readonly detail: string | null;
  /** T3's own message, for a tooltip or a bug report. */
  readonly rawDetail: string | null;
  readonly retryAt: number | null;
}

/**
 * T3's failure text → a sentence. Transport errors arrive as
 * "Failed to fetch remote environment endpoint … (HttpClientError: Transport error (GET …))".
 */
export function humanizeConnectionError(raw: string | null | undefined): string | null {
  const text = raw?.trim() ?? "";
  if (!text) return null;
  if (/transport error|failed to fetch|econnrefused|networkerror|fetch failed|socket|ehostunreach|enotfound/i.test(text)) {
    return "The server did not answer: it is down, or not reachable from this browser.";
  }
  if (/timed? ?out|timeout/i.test(text)) return "The server did not answer in time.";
  if (CREDENTIAL_REJECTED.test(text)) return "The server no longer accepts this browser's session (revoked or expired). Connect again with a new link.";
  if (/credential does not grant/i.test(text)) return "This browser's session doesn't have the access OpenBots needs. Connect again with a new link.";
  const cleaned = text.replace(/\s*\([^()]*(?:\([^()]*\)[^()]*)*Error[^()]*(?:\([^()]*\)[^()]*)*\)/g, "").trim();
  return cleaned.length > 160 ? `${cleaned.slice(0, 157)}…` : cleaned || null;
}

/** T3's "credential is invalid" family: a wrong or used pairing code, a revoked or expired session. */
const CREDENTIAL_REJECTED = /\b401\b|unauthori[sz]ed|invalid_credential|invalid_grant|credential is invalid|revoked|expired/i;

/**
 * A failed pairing → what to do. T3 answers a wrong, expired or already used one-time code with
 * its generic "The environment credential is invalid."; say that plainly and how to get a new
 * one (`pairCommand`, e.g. "npm run openbots -- pair"). Other failures read as connection errors.
 */
export function humanizePairingError(raw: string | null | undefined, options: { readonly pairCommand: string; readonly kind?: "code" | "link" }): string {
  const text = raw?.trim() ?? "";
  if (CREDENTIAL_REJECTED.test(text)) {
    return `That ${options.kind ?? "code"} is wrong, expired (they last 15 minutes) or already used. Make a new one on your computer with ${options.pairCommand}.`;
  }
  return humanizeConnectionError(text) ?? "Couldn't connect.";
}

const AUTH_REASONS = new Set(["authentication", "permission"]);

/**
 * One server's connection as the user should read it. T3 keeps retrying a down server
 * ("retrying"), so without this a dead server reads as "Connecting…" forever.
 */
export function connectionHealth(input: {
  readonly hasServer: boolean;
  readonly connection: ServerConnectionView | null;
  /** The browser's own network status, when known. */
  readonly online?: boolean;
}): ConnectionHealth {
  const { connection } = input;
  const make = (state: ConnectionHealthState, label: string, raw: string | null = connection?.error ?? null): ConnectionHealth => ({
    state,
    label,
    detail: humanizeConnectionError(raw),
    rawDetail: raw,
    retryAt: connection?.retryAt ?? null,
  });
  if (!input.hasServer) return make("none", "Not connected", null);
  if (connection === null) return make("connecting", "Connecting…", null);
  const reason = connection.errorReason ?? null;
  switch (connection.phase) {
    case "connected":
      return connection.ready ? make("connected", "Connected", null) : make("syncing", "Synchronizing…", null);
    case "blocked":
      return reason !== null && AUTH_REASONS.has(reason) ? make("unauthorized", "Not authorized") : make("blocked", "Connection refused");
    case "offline":
      return input.online === false ? make("offline", "You're offline") : make("server-down", "OpenBots' server isn't answering");
    case "retrying":
      return reason !== null && AUTH_REASONS.has(reason) ? make("unauthorized", "Not authorized") : make("server-down", "OpenBots' server isn't answering");
    case "idle":
      return connection.error ? make("server-down", "OpenBots' server isn't answering") : make("connecting", "Connecting…", null);
    default:
      return make("connecting", "Connecting…");
  }
}

// ---------------------------------------------------------------- control API

export type ControlProbe =
  | { readonly state: "missing" }
  | { readonly state: "checking"; readonly url: string }
  | {
      readonly state: "ok";
      readonly url: string;
      readonly launcher: string | null;
      readonly t3Version: string | null;
      /** When the launcher last started T3 (ISO), when it says. */
      readonly t3StartedAt?: string | null;
      /** Null when `GET /v1/bots-provider` failed (see `infoError`) although health answered. */
      readonly info: BotsProviderInfo | null;
      readonly infoError?: string | null;
    }
  | { readonly state: "unreachable" | "unauthorized" | "error"; readonly url: string; readonly status: number; readonly error: string };

/**
 * A failed control call → why. A browser sees a refused CORS origin as a network error, so
 * "unreachable" also covers "this page's origin is not registered with the launcher".
 */
export function controlFailure(url: string, result: Extract<ControlResult<unknown>, { ok: false }>): ControlProbe {
  const state = result.status === 0 ? "unreachable" : result.status === 401 ? "unauthorized" : "error";
  return { state, url, status: result.status, error: result.error };
}
