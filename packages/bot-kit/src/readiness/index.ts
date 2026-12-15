/**
 * First-run readiness: what stands between this browser and a working Bot,
 * as a checklist with fix-it hints, plus the launcher's MCP and settings
 * warnings. Pure: bot-web feeds it the adapter's server, provider and bots
 * status and the control API's `BotsProviderInfo`, and renders the result
 * (/welcome and Settings use the same report).
 *
 *   const report = readinessReport({ connection, providers, bots, control, … });
 *   report.checks     // server, version, providers, launcher, bots instance, login, sandbox, MCP, first Bot
 *   report.warnings   // MCP servers that got through, widening files, dropped settings, …
 *   report.ready      // no blocking check is failing
 */
import { codexReadinessChecks, codexReadinessWarnings, type CodexReadinessInput } from "./codex.ts";
import type { BotsProviderStatus, ModelRef, ProviderView, ServerConnectionView, VersionSkew } from "@open-bots/t3-adapter/types";

import { CODEX_BOTS_INSTANCE_ID, MCP_SERVER_NAME, UNSANDBOXED_CONNECTORS_WARNING, type BotsProviderInfo, type ControlResult, type ExecutorStatus } from "../control/index.ts";
import { SAFETY_CHECK_IDS } from "./safetyChecks.ts";
import type { ReadinessAction, RunBlocker } from "./runFailure.ts";
import { NTFY_HONEST_COPY, type NotificationsInfo } from "../notify/config.ts";
import type { PlanNotice } from "../limits/index.ts";
import { modelUnavailableHere } from "../prefs/index.ts";

// ---------------------------------------------------------------- connection

export type ConnectionHealthState = "none" | "connecting" | "syncing" | "connected" | "server-down" | "unauthorized" | "blocked" | "offline";

export interface ConnectionHealth {
  readonly state: ConnectionHealthState;
  /** Short label for badges ("Connected", "Server unreachable"…). */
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
      return input.online === false ? make("offline", "You're offline") : make("server-down", "Server unreachable");
    case "retrying":
      return reason !== null && AUTH_REASONS.has(reason) ? make("unauthorized", "Not authorized") : make("server-down", "Server unreachable");
    case "idle":
      return connection.error ? make("server-down", "Server unreachable") : make("connecting", "Connecting…", null);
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

// ---------------------------------------------------------------- checklist

/** "unknown": checked, but the answer is not known (an unverified login, an unreported sandbox); never counts as ready. */
export type CheckStatus = "ok" | "warning" | "error" | "todo" | "pending" | "unknown" | "off";

/** What the UI's fix-it button does (defined in runFailure.ts, which may import nothing). */
export type { ReadinessAction } from "./runFailure.ts";

export interface ReadinessCheck {
  readonly id: string;
  readonly group: "server" | "providers" | "bots" | "next";
  readonly title: string;
  readonly status: CheckStatus;
  /** One line under the title. */
  readonly summary: string;
  /** How to fix it, when it needs fixing. */
  readonly hint: string | null;
  /** Copyable commands for the hint, in order. */
  readonly commands: ReadonlyArray<string>;
  readonly action: ReadinessAction | null;
  /** Bots cannot run until this one is ok. */
  readonly blocking: boolean;
}

export interface ReadinessWarning {
  readonly id: string;
  readonly severity: "error" | "warning" | "info";
  readonly title: string;
  readonly detail: string;
  readonly items: ReadonlyArray<string>;
  /** Nothing will undo it on its own (a dropped settings key). */
  readonly permanent: boolean;
}

export interface ReadinessReport {
  readonly checks: ReadonlyArray<ReadinessCheck>;
  readonly warnings: ReadonlyArray<ReadinessWarning>;
  /** Every blocking check is ok (or only warns): Bots can run. */
  readonly ready: boolean;
  /** Blocking checks that fail (error or todo): why Bots cannot run. */
  readonly blocked: ReadonlyArray<ReadinessCheck>;
  /** Blocking checks that cannot be verified (pending or unknown), e.g. an unverified login or the sandbox without the launcher. */
  readonly unverified: ReadonlyArray<ReadinessCheck>;
  readonly done: number;
  /** Checks that count (not "off"). */
  readonly total: number;
  /** Checks that want the user: error, warning or todo. */
  readonly attention: number;
}

export interface ReadinessInput {
  readonly connection: ConnectionHealth;
  /** "home-vm · 127.0.0.1:4773" or similar. */
  readonly serverLabel: string | null;
  readonly serverVersion: string | null;
  readonly versionSkew: VersionSkew | null;
  /** The server's providers, null until known. */
  readonly providers: ReadonlyArray<ProviderView> | null;
  readonly bots: BotsProviderStatus;
  readonly control: ControlProbe;
  /** Bots on this server, null when unknown. */
  readonly botCount: number | null;
  /**
   * Each Bot's name and a model it runs on (its stored one, its home chat's, and each of its
   * routines' own, with `routine` its title: one entry each), when known: "Your Bots" flags a Bot or
   * routine whose model can't run here (QA-2 B3).
   */
  readonly botModels?: ReadonlyArray<{ readonly name: string; readonly model: ModelRef | null; readonly routine?: string | null }> | undefined;
  /** The launcher CLI for hints: "npm run openbots --" in a dev checkout, else "openbots". */
  readonly cli: string;
  /** The pairing command for this page, e.g. "npm run openbots -- pair --web-port 5177". */
  readonly pairCommand: string;
  /** Executor as the launcher reports it (`GET /v1/executor`); omitted or "missing" without a launcher token. */
  readonly executor?: ExecutorProbe | undefined;
  /** Push notifications as the launcher reports them (`GET /v1/notifications`); omitted or "missing" without a token. */
  readonly push?: PushProbe | undefined;
  /** The Bots' plan window (bot-kit limits `planNotice`): at 80% it is a warning. */
  readonly plan?: PlanNotice | undefined;
  /** codex-bots (readiness/codex.ts): omitted where bot-web does not ask. Never blocks the report. */
  readonly codexBots?: CodexReadinessInput | undefined;
  /** An ISO time in words for a summary ("today at 7:30 AM"); the ISO itself when omitted. */
  readonly formatTime?: ((iso: string) => string) | undefined;
}

/** What bot-web knows about push notifications: nothing yet, the launcher's answer, or why it failed. */
export type PushProbe =
  | { readonly state: "missing" }
  | { readonly state: "checking" }
  | { readonly state: "ok"; readonly info: NotificationsInfo }
  | { readonly state: "error"; readonly status: number; readonly error: string };

/** What bot-web knows about Executor: nothing yet, the launcher's answer, or why it failed. */
export type ExecutorProbe =
  | { readonly state: "missing" }
  | { readonly state: "checking" }
  | { readonly state: "ok"; readonly status: ExecutorStatus }
  | { readonly state: "error"; readonly status: number; readonly error: string };

/** Something is still loading: the only time a check may show a spinner. */
const connecting = (input: ReadinessInput) => input.connection.state === "connecting" || input.connection.state === "syncing";

const check = (fields: Omit<ReadinessCheck, "hint" | "commands" | "action" | "blocking"> & Partial<ReadinessCheck>): ReadinessCheck => ({
  hint: null,
  commands: [],
  action: null,
  blocking: false,
  ...fields,
});

function serverCheck(input: ReadinessInput): ReadinessCheck {
  const { connection } = input;
  const base = { id: "server", group: "server" as const, title: "Server", blocking: true };
  switch (connection.state) {
    case "connected":
      return check({ ...base, status: "ok", summary: input.serverLabel ? `Connected to ${input.serverLabel}` : "Connected" });
    case "connecting":
    case "syncing":
      return check({ ...base, status: "pending", summary: connection.label });
    case "none":
      return check({
        ...base,
        status: "todo",
        summary: "This browser isn't connected to OpenBots yet.",
        hint: "Open the link the pair command prints, or enter the server URL and a code.",
        commands: [input.pairCommand],
        action: "connect",
      });
    case "server-down":
      return check({
        ...base,
        status: "error",
        summary: `No answer from ${input.serverLabel ?? "the server"}.`,
        hint: "Start it (or check it is running); OpenBots reconnects on its own.",
        commands: [`${input.cli} status`, `${input.cli} start`],
      });
    case "unauthorized":
      return check({
        ...base,
        status: "error",
        summary: "The server no longer accepts this browser (session revoked or expired).",
        hint: "Connect again with a new link.",
        commands: [input.pairCommand],
        action: "connect",
      });
    case "offline":
      return check({ ...base, status: "error", summary: "This device is offline." });
    case "blocked":
      return check({ ...base, status: "error", summary: connection.detail ?? "The server refused the connection.", action: "connect" });
  }
}

function versionCheck(input: ReadinessInput): ReadinessCheck {
  const base = { id: "version", group: "server" as const, title: "Server version" };
  if (input.versionSkew) {
    return check({
      ...base,
      status: "warning",
      summary: input.versionSkew.message,
      hint: "Run the server release this build pins (t3-pin.json), or move the pin with the bump script and rebuild.",
      commands: ["npm run t3:bump"],
    });
  }
  if (input.serverVersion) return check({ ...base, status: "ok", summary: `${input.serverVersion}, the pinned release` });
  return check({ ...base, status: input.connection.state === "connected" ? "pending" : "off", summary: "Known once connected." });
}

const PROVIDER_DRIVERS: ReadonlyArray<{ readonly driver: string; readonly name: string; readonly home: string; readonly login: ReadonlyArray<string>; readonly install: string }> = [
  { driver: "claudeAgent", name: "Claude", home: "~/.claude", login: ["claude", "/login"], install: "npm install -g @anthropic-ai/claude-code" },
  { driver: "codex", name: "Codex", home: "~/.codex", login: ["codex login"], install: "npm install -g @openai/codex" },
];

/** "Amazon Bedrock (inherited)", "me@example.com", "Claude Max Subscription", or a fallback. */
export function describeLogin(provider: { readonly authType?: string | null; readonly authLabel?: string | null }, fallback = "Logged in"): string {
  if (provider.authType === "bedrock") return "Inherited Amazon Bedrock";
  if (provider.authType === "apiKey") return provider.authLabel ? `API key · ${provider.authLabel}` : "API key";
  return provider.authLabel ?? fallback;
}

function providerChecks(input: ReadinessInput): ReadonlyArray<ReadinessCheck> {
  if (input.providers === null) {
    return [check({ id: "providers", group: "providers", title: "Claude and Codex", status: input.connection.state === "connected" ? "pending" : "off", summary: "Known once connected." })];
  }
  const out: Array<ReadinessCheck> = [];
  // The Bots' own instances (claude-bots, codex-bots) are under "Bots runtime", never the user's providers.
  const botsInstances = new Set([input.bots.instanceId, CODEX_BOTS_INSTANCE_ID, ...(input.codexBots ? [input.codexBots.status.instanceId] : [])]);
  for (const known of PROVIDER_DRIVERS) {
    const instances = input.providers.filter((provider) => provider.driver === known.driver && !botsInstances.has(provider.instanceId));
    if (instances.length === 0) {
      out.push(check({ id: `provider:${known.driver}`, group: "providers", title: known.name, status: "off", summary: "Not configured on this server." }));
      continue;
    }
    for (const provider of instances) {
      const title = provider.displayName ?? known.name;
      const base = { id: `provider:${provider.instanceId}`, group: "providers" as const, title };
      // T3's built-in default instance (id = driver) has no home of its own: on, T3 probes it with the
      // user's own ~/.claude or ~/.codex. The launcher keeps it off in OpenBots' T3; Bots never use it.
      if (provider.instanceId === known.driver) {
        out.push(
          provider.enabled
            ? check({
                ...base,
                status: "error",
                summary: `On in OpenBots' server: it runs its checks with ${provider.homePath ?? `your own ${known.home}`}, and the CLI may write there.`,
                hint: "Bots never use the server's built-in instance. Restart the launcher: it turns it off again, on an empty home of its own.",
                commands: [`${input.cli} restart`],
              })
            : check({ ...base, status: "off", summary: `Off, so nothing here runs on your own ${known.home}.`, hint: "Bots run on their own instance below." }),
        );
        continue;
      }
      if (!provider.enabled) {
        out.push(check({ ...base, status: "off", summary: "Disabled on this server.", hint: "Bots don't use it." }));
      } else if (!provider.installed) {
        out.push(check({ ...base, status: "warning", summary: provider.message ?? `${known.name} is not installed on the computer your Bots live on.`, commands: [known.install] }));
      } else if (provider.authStatus === "authenticated") {
        out.push(check({ ...base, status: "ok", summary: describeLogin(provider) }));
      } else if (provider.authStatus === "unauthenticated") {
        out.push(check({ ...base, status: "warning", summary: "Not logged in.", hint: "Log in on the computer your Bots live on.", commands: known.login }));
      } else {
        out.push(
          check({
            ...base,
            status: "warning",
            summary: provider.message ?? "The server could not verify the login.",
            hint: "If chats on it work, ignore this. Otherwise log in on the computer your Bots live on.",
            commands: known.login,
          }),
        );
      }
    }
  }
  return out;
}

function controlCheck(input: ReadinessInput): ReadinessCheck {
  const { control } = input;
  const base = { id: "control", group: "bots" as const, title: "OpenBots on your computer" };
  switch (control.state) {
    case "ok":
      if (control.info === null) {
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: `The launcher answers at ${control.url}, but reading the bots provider failed${control.infoError ? `: ${control.infoError}` : "."}`,
          hint: "Check the launcher log; restarting it from a current checkout updates the control API.",
          commands: [`${input.cli} logs`],
        });
      }
      return check({ ...base, status: "ok", summary: `${control.launcher ? `openbots ${control.launcher}` : "Launcher"} at ${control.url}` });
    case "checking":
      return check({ ...base, status: "pending", summary: `Checking ${control.url}…` });
    case "missing":
      return check({
        ...base,
        status: "warning",
        summary: "This browser isn't connected, so it can't manage the Bots' Claude, the sandbox or their tool servers.",
        hint: "Connect again with a link from the pair command.",
        commands: [input.pairCommand],
        action: "pair-control",
      });
    case "unauthorized":
      return check({
        ...base,
        status: "error",
        blocking: true,
        summary: "OpenBots on your computer no longer accepts this browser's sign-in.",
        hint: "Connect again with a new link.",
        commands: [input.pairCommand],
        action: "pair-control",
      });
    case "unreachable":
      return check({
        ...base,
        status: "error",
        blocking: true,
        summary: `Not answering at ${control.url}.`,
        hint: "Check the launcher runs; if it does, this page's origin is not registered with it: pair with --web-port for this port.",
        commands: [`${input.cli} status`, input.pairCommand],
      });
    case "error":
      return check({ ...base, status: "error", blocking: true, summary: control.error });
  }
}

function botsInstanceCheck(input: ReadinessInput, info: BotsProviderInfo | null): ReadinessCheck {
  const { bots } = input;
  const base = { id: "bots-instance", group: "bots" as const, title: "Bots setup", blocking: true };
  if (input.connection.state !== "connected") return check({ ...base, status: connecting(input) ? "pending" : "off", summary: "Known once connected." });
  const where = info?.configDir ? ` · ${info.configDir}` : "";
  if (info !== null && !info.settingsPresent) {
    return check({
      ...base,
      status: "todo",
      summary: "Your Bots need Claude settings of their own: what they may do and which apps they reach.",
      hint: "Set up makes them. Your own Claude settings are never touched.",
      action: "ensure-bots",
    });
  }
  // A dev launcher without --with-claude keeps real Claude off on purpose (RC2-03): Bots run on the
  // fake agent, so set up or not, nothing here blocks them (and Set up would not turn Claude on).
  if (info?.devWithClaude === false && (!bots.configured || !bots.enabled)) {
    return check({
      ...base,
      status: "off",
      blocking: false,
      summary: `"${bots.instanceId}" is off: this dev launcher runs Bots on the fake agent, and chat titles go nowhere (no real Claude).`,
      hint: "Restart the launcher with --with-claude to run Bots and titles on real Claude (a tiny, cheap model; then restart without it). Set up keeps it off.",
      commands: [`${input.cli} restart --with-claude`],
    });
  }
  if (!bots.configured) {
    return check({
      ...base,
      status: "todo",
      summary: "Your Bots aren't set up yet.",
      hint: info === null ? "Set up needs this browser to be connected (see above)." : "Set up gives them Claude settings of their own. Yours are never touched.",
      action: info === null ? null : "ensure-bots",
    });
  }
  if (!bots.enabled) {
    return check({ ...base, status: "error", summary: "Bots are turned off, so none of them can run.", hint: "Set up turns them back on.", action: info === null ? null : "ensure-bots" });
  }
  const issues = info === null ? [] : settingsWarnings(info).filter((warning) => warning.severity !== "info");
  if (issues.length > 0) {
    const dropped = issues.filter((warning) => warning.permanent).length;
    return check({
      ...base,
      status: "warning",
      summary: `${bots.instanceId}${where} · settings.json: ${dropped > 0 ? `${plural(dropped, "key")} dropped permanently` : plural(issues.length, "problem")}`,
      hint: "The launcher keeps the policy valid; a dropped key stays dropped until you restore a valid value by hand.",
    });
  }
  return check({ ...base, status: "ok", summary: `${bots.instanceId}${where}` });
}

function botsLoginCheck(input: ReadinessInput, info: BotsProviderInfo | null): ReadinessCheck {
  const { bots } = input;
  const base = { id: "bots-login", group: "bots" as const, title: "Bots login", blocking: true };
  const login = info?.loginCommand ? [info.loginCommand, "/login"] : [];
  if (input.connection.state !== "connected") return check({ ...base, status: connecting(input) ? "pending" : "off", summary: "Known once connected." });
  if (info?.devWithClaude === false && (!bots.configured || !bots.enabled)) return check({ ...base, status: "off", summary: "Checked once the launcher runs with --with-claude (real Claude is off in this dev launcher)." });
  if (!bots.configured) return check({ ...base, status: "off", summary: "Checked once the Bots are set up." });
  if (bots.authenticated) return check({ ...base, status: "ok", summary: describeLogin(bots) });
  if (bots.installed === false) {
    return check({
      ...base,
      status: "error",
      summary: "Claude Code isn't installed on the computer your Bots live on.",
      hint: "Install Claude Code there. OpenBots picks it up by itself within a minute: no restart, no setup again.",
      action: "refresh-bots",
    });
  }
  if (bots.authStatus === "unauthenticated") {
    return check({
      ...base,
      status: "error",
      summary: "Your Bots aren't signed in to Claude.",
      hint: `Sign in to your own Claude Code once: run \`claude\`, then type /login. ${info?.bedrock === true ? "An API key or inherited Amazon Bedrock count too." : "An API key counts too."}`,
      commands: login,
      action: "refresh-bots",
    });
  }
  // T3 says "unknown" only when its probe failed or timed out; a finished probe reports
  // "authenticated" (type "bedrock" for inherited Bedrock) or "unauthenticated". So unknown is unverified, never ready.
  return check({
    ...base,
    status: "unknown",
    summary: `Unverified: ${bots.message ?? "The server could not check the login."}`,
    hint: info?.bedrock === true
      ? "OpenBots asks the server again by itself; this moves on once it answers. Inherited Amazon Bedrock shows up as signed in once the check finishes."
      : "OpenBots asks the server again by itself; this moves on once it answers. If it stays unverified, sign in to Claude Code once: your Bots use that sign-in.",
    commands: login,
    action: "refresh-bots",
  });
}

/** The sandbox row's summary when AppArmor blocks it (the launcher sent a SandboxFix). */
export const SANDBOX_APPARMOR_SUMMARY = "Bots can't start: this computer's AppArmor blocks their sandbox.";

export type SandboxState = "sandboxed" | "sandboxed-optional" | "blocked" | "unsandboxed" | "unknown";

/** Where Claude's Bash sandbox stands for Bots. */
export function sandboxState(info: BotsProviderInfo | null): SandboxState {
  if (info === null || !info.sandbox.reported) return "unknown";
  if (info.sandbox.available) return info.sandbox.required ? "sandboxed" : "sandboxed-optional";
  return info.sandbox.required ? "blocked" : "unsandboxed";
}

/** macOS: the launcher names sandbox-exec when Seatbelt fails its trial (sandbox.mjs seatbeltTrial); nothing there to install. */
const seatbeltFailed = (info: BotsProviderInfo | null): boolean => (info?.sandbox.missing ?? []).some((entry) => /^sandbox-exec\b/.test(entry));

function sandboxCheck(info: BotsProviderInfo | null, cli = "openbots"): ReadinessCheck {
  const base = { id: "sandbox", group: "bots" as const, title: "Sandbox", action: "sandbox" as const };
  const missing = info?.sandbox.missing.join(", ") ?? "";
  const warnings = info?.sandbox.warnings ?? [];
  // The launcher says this (sandbox.mjs BWRAP_FLAW_MESSAGE) for a recorded bwrap older than 0.12.0.
  const flawed = (info?.sandbox.missing ?? []).some((entry) => /known flaw/i.test(entry));
  const seatbelt = seatbeltFailed(info);
  switch (sandboxState(info)) {
    case "unknown":
      // Unknown is not ok: with the requirement on and no sandbox, Bot sessions would not start.
      return check({
        ...base,
        status: "unknown",
        action: null,
        blocking: true,
        summary: info === null ? "Unknown until this browser is connected again." : "Unknown: this version of OpenBots doesn't report the sandbox.",
        ...(info === null ? {} : { hint: "Update OpenBots on your computer." }),
      });
    case "sandboxed":
      if (warnings.length > 0) {
        // A bwrap older than 0.12.0 (CVE-2026-87766) that still runs: say so, never block.
        return check({ ...base, status: "warning", action: null, summary: "On and required. Bots' commands run in the sandbox.", hint: warnings.join(" ") });
      }
      return check({ ...base, status: "ok", action: null, summary: "On and required. Bots' commands run in the sandbox." });
    case "sandboxed-optional":
      return check({
        ...base,
        status: warnings.length > 0 ? "warning" : "ok",
        summary: "On, but not required (you turned that off earlier).",
        hint: [...warnings, "Apps that send, change or delete need it required: until then they stay read-only, unless you allow them anyway."].join(" "),
      });
    case "blocked":
      if (flawed) {
        // The launcher's recorded bwrap is older than 0.12.0 and nothing newer is on the server.
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: "Bots can't start: your sandbox tool has a known flaw (bubblewrap older than 0.12.0, CVE-2026-87766).",
          hint: `Run this on the computer your Bots live on: it puts OpenBots' prebuilt bubblewrap (0.12 or newer) and socat in place, checked against their pinned sha256, no root needed. This moves on by itself once they work. ${missing}`,
          commands: [`${cli} tools install`],
        });
      }
      if (info?.sandbox.fix) {
        // AppArmor's user-namespace rule (Ubuntu 23.10+): the one step, run by the person with sudo.
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: SANDBOX_APPARMOR_SUMMARY,
          hint: `Run this once on the computer your Bots live on. It lets only OpenBots' own sandbox tool through; every other program stays as restricted as before. This moves on by itself after \`${cli} setup\`. To undo it: ${info.sandbox.fix.undo}`,
          commands: [info.sandbox.fix.command, `${cli} setup`],
        });
      }
      if (seatbelt) {
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: `Bots can't start: macOS's sandbox failed its check (${missing}).`,
          hint: "OpenBots may be running inside another sandbox. Start it from a plain Terminal or its service; this moves on by itself once the check passes.",
        });
      }
      return check({
        ...base,
        status: "error",
        blocking: true,
        // Under 25 words with the command to copy (QA v0.4 design note: it was 70); the guide has the rest.
        summary: `Bots can't start: the sandbox needs ${missing}.`,
        hint: "Run this on the server (no root), or install them from your distro. Guide: docs/guide/sandbox-without-root.md.",
        commands: [`${cli} tools install`, "sudo apt install bubblewrap socat"],
      });
    case "unsandboxed":
      // Deny rules limit Claude's own file tools, not a shell command you approve: that runs as
      // you and can read the app keys. So connected apps stay read-only unless opted in.
      return check({
        ...base,
        status: "warning",
        summary: `Opted out: Bash runs unsandboxed (missing ${missing}).`,
        hint: `${info?.connectors.warning ?? UNSANDBOXED_CONNECTORS_WARNING} Shell commands that change anything still ask first (read-only ones run without a card), but none of them is confined. ${
          info?.connectors.unsandboxedOptIn ? "You allowed apps that send, change or delete anyway." : "So apps stay read-only until the sandbox is back."
        } ${seatbelt ? "Start OpenBots outside any other sandbox to sandbox again." : "Install the missing tools to sandbox again."}`,
      });
  }
}

function mcpCheck(info: BotsProviderInfo | null, warnings: ReadonlyArray<ReadinessWarning>): ReadinessCheck {
  const base = { id: "mcp", group: "bots" as const, title: "Tool servers", action: "mcp" as const };
  if (info === null) return check({ ...base, action: null, status: "unknown", summary: "Unknown until this browser is connected again." });
  const allowed = info.mcpServers.allowed.map(mcpServerLabel).join(", ") || "none";
  const unexpected = new Set(info.mcpServers.unexpected.map((event) => event.name));
  if (unexpected.size > 0) {
    const open = [...unexpected].filter((name) => !info.mcpServers.denied.includes(name));
    return check({
      ...base,
      status: open.length > 0 ? "error" : "warning",
      // A server that got through and is not denied yet would reach the next session too.
      blocking: open.length > 0,
      summary: `${unexpected.size === 1 ? "1 server" : `${unexpected.size} servers`} reached a Bot session despite the policy: ${[...unexpected].join(", ")}.`,
      hint:
        open.length > 0
          ? `${open.join(", ")} ${open.length === 1 ? "is" : "are"} not denied yet. Run Set up (an ensure), then restart those Bot sessions.`
          : "All of them are denied now. A Bot session that started before keeps what it connected until it restarts.",
    });
  }
  const serious = warnings.filter((warning) => warning.severity !== "info").length;
  const summary = `Allowed: ${allowed}${info.mcpServers.denied.length > 0 ? ` · ${info.mcpServers.denied.length} denied` : ""}`;
  return serious > 0 ? check({ ...base, status: "warning", summary: `${summary} · ${serious === 1 ? "1 warning" : `${serious} warnings`}` }) : check({ ...base, status: "ok", summary });
}

/**
 * Executor, the connector vault (CONNECTORS.md). Never blocking: Bots run without apps. "off"
 * until it is set up (not counted, but it says how); an error when it is set up and down, or
 * when Bots could read its key or vault; a warning for host findings (Codex next to the vault).
 */
export function executorCheck(input: Pick<ReadinessInput, "executor" | "cli">, info: BotsProviderInfo | null = null): ReadinessCheck {
  const base = { id: "executor", group: "bots" as const, title: "Apps" };
  const probe = input.executor ?? { state: "missing" as const };
  switch (probe.state) {
    case "missing":
      return check({ ...base, status: "off", summary: "Shown once this browser is connected again." });
    case "checking":
      return check({ ...base, status: "pending", summary: "Checking…" });
    case "error":
      // A launcher from before connectors has no /v1/executor.
      return probe.status === 404
        ? check({ ...base, status: "off", summary: "This version of OpenBots is too old for apps.", hint: "Restart it from a current checkout.", commands: [`${input.cli} restart`] })
        : check({ ...base, status: "error", summary: probe.error });
  }
  const status = probe.status;
  if (!status.configured) {
    return check({
      ...base,
      status: "off",
      summary: "Not set up: Bots work without apps.",
      hint: "The first Connect on Connect apps sets them up on this computer, with keys kept out of Bots' reach.",
      action: "connect-apps",
    });
  }
  const where = status.mode === "fake" ? "fake (dev)" : `${status.mode} · ${status.url?.replace(/^https?:\/\//, "") ?? ""}${status.version ? ` · executor ${status.version}` : ""}`;
  if (status.keyFile !== null && !status.keyFile.ok) {
    return check({ ...base, status: "error", summary: `${where} · key file ${status.keyFile.problem}`, hint: `The launcher reads Executor's key only from ${status.keyFile.path}.`, commands: [`chmod 600 ${status.keyFile.path}`] });
  }
  if (status.protection !== null && !status.protection.ok) {
    return check({
      ...base,
      status: "error",
      summary: `Bots could read Executor's secrets: ${status.protection.uncovered.join(", ") || `bots settings ${status.protection.settings ?? "missing"}`}`,
      hint: "Set up rewrites the bots settings so the key file and data dir are denied to Bots.",
      action: "ensure-bots",
    });
  }
  if (!status.reachable) {
    return check({
      ...base,
      status: "error",
      summary: `${where} · not answering${status.error ? ` (${status.error})` : ""}`,
      hint:
        status.mode === "managed"
          ? `Opening Connect apps starts it again.${status.sidecar?.log ? ` Log: ${status.sidecar.log}` : ""}`
          : "Start your Executor, or check the URL and key file the launcher was given.",
      ...(status.mode === "managed" ? { action: "connect-apps" as const } : { commands: [`${input.cli} executor status`] }),
    });
  }
  // A keys.json the owner's user can read is how Executor keeps its keys: with Bots denied it, nothing to fix.
  const keysReadable = status.findings.find((finding) => finding.id === KEYS_READABLE) ?? null;
  const warnings = status.findings.filter((finding) => finding.level === "warn" && !(finding === keysReadable && status.protection?.ok === true));
  if (warnings.length > 0) {
    return check({ ...base, status: "warning", summary: `${where} · ${warnings.map((finding) => finding.message).join(" ")}`, hint: "Codex Bots can read Executor's vault (its sandbox does not restrict reads): keep Codex off on this server, or run Executor as its own Unix user.", action: "connect-apps" });
  }
  if (info !== null && !info.connectors.sandboxed) {
    // The remedy that fits: settings that escape the sandbox, a sandbox installed but optional, or missing tools.
    const escapes = info.connectors.escapes ?? [];
    const optionalOnly = info.sandbox.available && !info.sandbox.required;
    const reason = escapes.length > 0 ? "the sandbox has exceptions" : optionalOnly ? "the sandbox is not required" : "Bash runs without the sandbox";
    const remedy =
      escapes.length > 0
        ? `Remove ${escapes.join(", ")} from the bots settings.json (they run commands outside the sandbox)`
        : optionalOnly
          ? "Set the sandbox back to required (Settings › Computer › Sandbox and tools)"
          : seatbeltFailed(info)
            ? "Start OpenBots from a plain Terminal or its service, where macOS's sandbox passes its check"
            : `Install ${info.sandbox.missing.join(" and ") || "bubblewrap and socat"} on the computer your Bots live on`;
    return check({
      ...base,
      status: "warning",
      summary: info.connectors.unsandboxedOptIn ? `${where} · apps may send, change or delete without the sandbox` : `${where} · apps are read-only: ${reason}`,
      hint: `${info.connectors.warning} ${info.connectors.unsandboxedOptIn ? `You allowed it anyway; turn that off in Settings once the sandbox is ${optionalOnly ? "required again" : "back"}.` : `${remedy}, or allow it anyway when you grant an app.`}`,
      action: "connect-apps",
    });
  }
  return check({
    ...base,
    status: "ok",
    summary: where,
    ...(keysReadable ? { hint: `${keysReadable.message} Bots are denied it, so this is expected. To keep your other agents out too, run Executor as its own Unix user.` } : {}),
    action: "connect-apps",
  });
}

/** connectors-mcp check-host's finding for a keys.json this user can read. */
const KEYS_READABLE = "executor_keys_readable";

/**
 * Where Executor keeps its keys, only when that is a problem: a data dir an earlier OpenBots made
 * with its keys in the environment, or a keys.json the launcher can't use. Its fix is a terminal
 * one and no new install has it, so it is no safety cue (not in SAFETY_CHECK_IDS): Diagnostics
 * shows it, setup and the account menu don't.
 */
export function executorKeysCheck(input: Pick<ReadinessInput, "executor">): ReadinessCheck | null {
  const probe = input.executor;
  if (probe?.state !== "ok" || !probe.status.configured || probe.status.problems.length === 0) return null;
  return check({ id: "executor-keys", group: "bots", title: "Apps' keys", status: "warning", summary: probe.status.problems.join(" ") });
}

function firstBotCheck(input: ReadinessInput, info: BotsProviderInfo | null): ReadinessCheck {
  const base = { id: "first-bot", group: "next" as const, title: "Create your first Bot", action: "create-bot" as const };
  if (input.botCount !== null && input.botCount > 0) {
    // A Bot, or a routine of its own, whose model can't run on this host: Claude would quietly run its own default instead.
    const unavailable = (input.botModels ?? []).filter((entry) => modelUnavailableHere(entry.model, input.bots.instanceId, info?.models));
    const stuck = [...new Set(unavailable.filter((entry) => !entry.routine).map((entry) => entry.name))];
    // A stuck Bot's routines are its own problem's (switching the Bot moves them): only the others' are listed apart.
    const routines = [...new Set(unavailable.filter((entry) => entry.routine && !stuck.includes(entry.name)).map((entry) => `“${entry.routine}” (${entry.name})`))];
    if (stuck.length > 0 || routines.length > 0) {
      const botsHint =
        stuck.length === 0
          ? ""
          : stuck.length === 1
            ? `${stuck[0]}'s chats send nothing until it's on a model that works here, and its routines would quietly use Claude's default (Opus, the priciest). Open it and switch models.`
            : `Their chats send nothing until each is on a model that works here, and their routines would quietly use Claude's default (Opus, the priciest). Open each one (${stuck.join(", ")}) and switch models.`;
      const routinesHint =
        routines.length === 0
          ? ""
          : `${routines.length === 1 ? `The routine ${routines[0]} would` : `The routines ${routines.join(", ")} would`} quietly use Claude's default (Opus, the priciest), so OpenBots keeps ${routines.length === 1 ? "it" : "them"} paused: open ${routines.length === 1 ? "it" : "each"} in its Bot's Routines and save it again, which puts it on the Bot's model, then resume it.`;
      return check({
        ...base,
        status: "warning",
        action: null,
        title: "Your Bots",
        summary:
          routines.length === 0
            ? stuck.length === 1
              ? `${stuck[0]}'s model isn't available on this computer.`
              : `${stuck.length} Bots' models aren't available on this computer.`
            : stuck.length === 0
              ? routines.length === 1
                ? `A routine's model isn't available on this computer: ${routines[0]}.`
                : `${routines.length} routines' models aren't available on this computer.`
              : `${stuck.length + routines.length} Bots and routines are on models this computer doesn't have.`,
        hint: [botsHint, routinesHint].filter((part) => part !== "").join(" "),
      });
    }
    return check({ ...base, status: "ok", action: null, title: "Your Bots", summary: input.botCount === 1 ? "1 Bot on this server." : `${input.botCount} Bots on this server.` });
  }
  return check({ ...base, status: "todo", summary: "Start from a template (Chief of Staff, Inbox Triage…) or from scratch." });
}

/**
 * Push to the phone (ntfy, sent by the launcher). Never blocking and "off" until set up (not
 * counted). An error when Bots could read its config or token, or the worker can't run; a warning
 * when the last push failed or the worker is reconnecting.
 */
export function pushCheck(input: Pick<ReadinessInput, "push" | "cli">): ReadinessCheck {
  const base = { id: "push", group: "next" as const, title: "Push to your phone", action: "notifications" as const };
  const probe = input.push ?? { state: "missing" as const };
  switch (probe.state) {
    case "missing":
      return check({ ...base, action: null, status: "off", summary: "Shown once this browser is connected again." });
    case "checking":
      return check({ ...base, action: null, status: "pending", summary: "Checking…" });
    case "error":
      return probe.status === 404
        ? check({ ...base, action: null, status: "off", summary: "This version of OpenBots is too old for push notifications.", hint: "Restart it from a current checkout.", commands: [`${input.cli} restart`] })
        : check({ ...base, status: "error", summary: probe.error });
  }
  const info = probe.info;
  const devices = info.webPush?.subscriptions ?? [];
  if (!info.configured && devices.length === 0) {
    return check({ ...base, status: "off", summary: "Off: needs-you, routine and failure pushes to a browser (This device) or through ntfy, even with the app closed.", hint: NTFY_HONEST_COPY });
  }
  if (!info.protection.ok) {
    const missing = info.protection.uncovered.length;
    return check({
      ...base,
      status: "error",
      summary:
        missing > 0
          ? `Bots could read the push config or token: the bots settings lack ${missing} deny rule${missing === 1 ? "" : "s"} for it.`
          : `Bots could read the push config or token: the bots settings are ${info.protection.settings ?? "missing"}.`,
      hint: `Set up rewrites the bots settings so the notifications folder is denied to Bots.${missing > 0 ? ` Not denied now: ${info.protection.uncovered.join(", ")}.` : ""}`,
      action: "ensure-bots",
    });
  }
  const deviceText = devices.length === 0 ? null : `${devices.length} ${devices.length === 1 ? "device" : "devices"}`;
  const where = [info.configured ? `ntfy · ${info.server?.host ?? "?"}` : null, deviceText, info.config.privacy === "title-only" ? "titles only" : null].filter(Boolean).join(" · ");
  const failing = devices.filter((device) => device.lastError !== null);
  if (info.worker.state === "unavailable") return check({ ...base, status: "error", summary: `${where} · not sending: ${info.worker.detail ?? "the notifier can't run"}` });
  if (info.lastSent !== null && !info.lastSent.ok) return check({ ...base, status: "warning", summary: `${where} · the last push failed: ${info.lastSent.error ?? "unknown error"}` });
  if (info.problems.length > 0) return check({ ...base, status: "warning", summary: `${where} · ${info.problems.join("; ")}` });
  if (failing.length > 0) return check({ ...base, status: "warning", summary: `${where} · the last push to ${failing.map((device) => device.label).join(", ")} failed: ${failing[0]!.lastError}` });
  if (info.worker.state === "reconnecting") return check({ ...base, status: "warning", summary: `${where} · reconnecting to the server${info.worker.detail ? ` (${info.worker.detail})` : ""}` });
  return check({ ...base, status: "ok", summary: info.worker.state === "not-managed" ? `${where} · sent by the launcher's own control API` : where });
}

// ---------------------------------------------------------------- warnings

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

/** MCP policy warnings from `GET /v1/bots-provider`, most serious first. */
export function mcpWarnings(info: BotsProviderInfo): ReadonlyArray<ReadinessWarning> {
  const out: Array<ReadinessWarning> = [];
  const byName = new Map<string, Array<(typeof info.mcpServers.unexpected)[number]>>();
  for (const event of info.mcpServers.unexpected) byName.set(event.name, [...(byName.get(event.name) ?? []), event]);
  const denied = new Set(info.mcpServers.denied);
  for (const [name, events] of byName) {
    const signals = [...new Set(events.flatMap((event) => event.signals))].join(", ");
    // The launcher denies every name it catches; once denied, only sessions that started before stay exposed.
    const nowDenied = denied.has(name);
    out.push({
      id: `mcp-unexpected:${name}`,
      severity: nowDenied ? "warning" : "error",
      title: `${name} reached a Bot session`,
      detail: `${plural(events.length, "session")} got it despite the allowlist (${signals || "seen"}). ${
        nowDenied ? "It is denied now; a session that started before keeps it until it restarts." : "It is not denied yet: run Set up (an ensure), then restart those Bot sessions."
      }`,
      items: events.map((event) => (event.at ? `${event.at.slice(0, 16).replace("T", " ")} UTC · ${event.session}` : event.session)),
      permanent: false,
    });
  }
  for (const entry of info.mcpServers.widening) {
    const names = entry.names ?? [];
    if (entry.keys.includes("shadowsAllowed")) {
      out.push({
        id: `mcp-shadow:${entry.file}`,
        severity: "warning",
        title: `${entry.file} defines ${names.join(", ") || "an allowed name"}`,
        detail:
          info.mcpServers.pinned.length > 0
            ? "A parent folder's .mcp.json uses a name Bots are allowed. While Bots have connectors, only the exact connectors command lines the launcher installed may start, so a stdio one there is refused; a remote (http) one is not. Remove it from that file."
            : "A parent folder's .mcp.json uses a name Bots are allowed, so Claude would start it in every Bot folder without its own .mcp.json, and a name deny cannot stop it. Remove it from that file (once a Bot has connectors, the launcher pins them by command line and a stdio impostor cannot start).",
        items: names,
        permanent: false,
      });
    }
    const others = entry.keys.filter((key) => key !== "shadowsAllowed");
    if (others.length > 0) {
      out.push({
        id: `mcp-widening:${entry.file}`,
        severity: "warning",
        title: `${entry.file} lets Bots use more tool servers`,
        detail: `${others.join(", ")}: names it adds are denied for Bots, but command or URL entries cannot be. Remove them from the Bot folder's settings.`,
        items: names,
        permanent: false,
      });
    }
  }
  if (info.mcpServers.unsafeNames.length > 0) {
    out.push({
      id: "mcp-unsafe-names",
      severity: "warning",
      title: "Denied by name only",
      detail: "These names contain __, so they cannot be mcp__ permission rules (they would match an allowed server's tools). Claude's server deny lists still cover them.",
      items: info.mcpServers.unsafeNames,
      permanent: false,
    });
  }
  const elsewhere = info.mcpServers.configuredElsewhere.flatMap((source) => {
    const allowedNames = new Set(source.allowedNames ?? []);
    const denied = source.servers.filter((server) => !allowedNames.has(server) && !info.mcpServers.allowed.includes(server));
    return denied.length > 0 ? [`${denied.join(", ")} in ${source.file}`] : [];
  });
  if (elsewhere.length > 0) {
    out.push({
      id: "mcp-elsewhere",
      severity: "info",
      title: "Configured elsewhere, denied for Bots",
      detail: "Bot sessions would inherit these from the host (Claude reads .mcp.json in every parent folder); the policy denies them by name.",
      items: elsewhere,
      permanent: false,
    });
  }
  if (info.mcpServers.removedLastEnsure.length > 0) {
    out.push({
      id: "mcp-removed",
      severity: "info",
      title: "Removed from the bots .claude.json",
      detail: "The last ensure stripped these user-scope servers (a wrapper may seed them again; they stay denied).",
      items: info.mcpServers.removedLastEnsure,
      permanent: false,
    });
  }
  return out;
}

/**
 * The text-generation warning's title, by what it is about (fresh-install QA FI-09: "may run
 * outside" over a body that says titles fail until the instance is set up). An older launcher
 * gives no reason: the general title.
 */
function textGenerationTitle(reason: NonNullable<BotsProviderInfo["textGeneration"]>["reason"] | null): string {
  switch (reason) {
    case "missing":
      return "Chat titles wait until your Bots are set up";
    case "disabled":
      return "Chat titles still run on your Bots' Claude, which is off";
    case "unresolved":
      return "Chat titles run on a model this computer doesn't have";
    default:
      return "Chat titles may run outside your Bots' Claude";
  }
}

/** The bots settings.json: permanent drops, unverifiable keys and what the last ensure could not do. */
export function settingsWarnings(info: BotsProviderInfo): ReadonlyArray<ReadinessWarning> {
  const out: Array<ReadinessWarning> = info.droppedSettings.map((drop) => ({
    id: `dropped:${drop.key}:${drop.at}`,
    severity: "error",
    title: `settings.json ${drop.key} dropped permanently`,
    detail: `It was not ${drop.expected || "valid"}, and Claude ignores the whole file over one invalid value. Nothing re-adds it: restore a valid value by hand if you need it.`,
    items: drop.at ? [drop.at] : [],
    permanent: true,
  }));
  const dropped = new Set(info.droppedSettings.map((drop) => drop.key));
  // Over the per-Bot cap some Bots' temp dirs stay open to other Bots' shells: said plainly, as an error.
  const temp = info.tempIsolation ?? { cap: 0, notDenied: 0 };
  if (temp.notDenied > 0) {
    out.push({
      id: "temp-isolation",
      severity: "error",
      title: "Some Bots' temp dirs aren't isolated",
      detail: `There are more Bots' temp dirs (task outputs, shell homes, leftovers of deleted Bots) than the ${temp.cap} each Bot is denied by name, so up to ${temp.notDenied} of them stay readable and writable to other Bots' shells. Delete Bots you no longer use to bring the count under ${temp.cap}.`,
      items: [],
      permanent: false,
    });
  }
  // A Bot whose saved rules answer nothing (its store or audit failed a check): said, with why.
  for (const entry of info.savedRules?.broken ?? []) {
    out.push({
      id: `saved-rules:${entry.botId}`,
      severity: "warning",
      title: `${entry.botId}'s saved rules answer nothing`,
      detail: `Its "Always allow" rules are off until this is fixed, so every card asks: ${entry.reason}. Revoke and save them again from the Bot's Rules section, or restore the files.`,
      items: [],
      permanent: false,
    });
  }
  for (const [index, problem] of info.problems.entries()) {
    // Drops are listed above with their history; the sentence would repeat them.
    const key = /^settings\.json (\S+) dropped permanently/.exec(problem)?.[1];
    if (key !== undefined && dropped.has(key)) continue;
    // So is the temp isolation (its own warning above).
    if (temp.notDenied > 0 && problem.startsWith("Some Bots' temp dirs aren't isolated")) continue;
    out.push({ id: `problem:${index}`, severity: "warning", title: "The last ensure reported a problem", detail: problem, items: [], permanent: false });
  }
  const textWarning = info.textGeneration?.warning ?? null;
  if (textWarning !== null) {
    out.push({
      id: "text-generation",
      severity: "warning",
      title: textGenerationTitle(info.textGeneration?.reason ?? null),
      // Before setup the plain consequence; the launcher's wording (names, fallbacks) otherwise.
      detail: info.textGeneration?.reason === "missing" ? "Set up fixes this too." : textWarning,
      items: [...new Set([info.textGeneration?.instanceId ?? "", ...(info.textGeneration?.projectOverrides ?? []).map((entry) => entry.instanceId)].filter((name) => name !== ""))],
      permanent: false,
    });
  }
  if (info.serverHome?.dedicated === false) {
    out.push({
      id: "server-home",
      severity: "info",
      title: "OpenBots' server runs with your own HOME",
      detail:
        "Bot sessions and the tools they start (their state, caches and first-run setup) use your home folder. That is the default on macOS, where Claude keeps its login in the keychain under your home. With a login that does not live there (an API key, Bedrock), OPEN_BOTS_DEDICATED_HOME=1 and a launcher restart give them a home of their own.",
      items: info.serverHome.path ? [info.serverHome.path] : [],
      permanent: false,
    });
  }
  const builtIns = info.builtInInstances;
  if (builtIns?.warning) {
    const exposed = builtIns.instances.some((entry) => entry.enabled && !entry.isolated) || builtIns.projectOverrides.length > 0;
    const on = builtIns.instances.some((entry) => entry.enabled);
    out.push({
      id: "builtin-instances",
      severity: exposed ? "error" : on ? "warning" : "info",
      title: exposed || on ? "The server's built-in Claude or Codex is on" : "The server's built-in Claude or Codex still points at your home",
      detail: builtIns.warning,
      items: [
        ...builtIns.instances.filter((entry) => entry.enabled || !entry.isolated).map((entry) => entry.instanceId),
        ...builtIns.projectOverrides.map((entry) => `${entry.instanceId} in project ${entry.projectId}`),
      ],
      permanent: false,
    });
  }
  const browserWarning = info.agentBrowser?.warning ?? null;
  if (browserWarning !== null) {
    out.push({
      id: "agent-browser",
      severity: "info",
      title: "The server still lets agents use its browser",
      detail: browserWarning,
      items: info.agentBrowser?.projectOverrides ?? [],
      permanent: false,
    });
  }
  if (info.unvalidatedSettingsKeys.length > 0) {
    out.push({
      id: "unvalidated",
      severity: "info",
      title: "Settings OpenBots can't check",
      detail: "An invalid value in one of these would make Claude ignore the whole bots settings.json, every Bot rule with it.",
      items: info.unvalidatedSettingsKeys,
      permanent: false,
    });
  }
  return out;
}

const LINKED = "linkedEnvironmentsEnabled";
const GUESTS = "guestSharingEnabled";

/**
 * The words for the pinned settings `keys` names (none known: links), agreeing in number like the
 * launcher's (t3Settings.mjs `pinnedNumber`): "links … are"/"them", "guest sharing is"/"it", both "them".
 */
const serverLinksWords = (keys: ReadonlyArray<string>) => {
  const links = keys.includes(LINKED) || !keys.includes(GUESTS);
  const guests = keys.includes(GUESTS);
  const both = links && guests;
  return {
    what: both
      ? "Another computer could reach your Bots' tools and someone outside could watch your chats"
      : links
        ? "Another computer could reach your Bots' tools"
        : "Someone outside could watch your chats",
    name: both ? "links to your other machines and guest sharing" : links ? "links to your other machines" : "guest sharing",
    setting: both ? "Links to other machines and guest sharing" : links ? "Links to other machines" : "Guest sharing",
    it: links ? "them" : "it",
    is: links ? "are" : "is",
    keeps: links ? "keep" : "keeps",
  };
};

/**
 * T3's links to other machines and guest sharing, which the launcher keeps off (QA alpha.12 P2): an
 * error while one is on, and for a day after the launcher last turned one back off, on every install
 * (it is the chat server's, not Claude's). Never blocks: Bots still run. Absent otherwise.
 */
/**
 * The server's settings a start found cut off (a full disk, a crash mid-write): kept aside as
 * `settings.json.cut-<time>`, and the server started on its defaults. Said until the file is
 * deleted: under the always-on service the start's own notice reached only the log (#195).
 */
function setAsideCheck(info: BotsProviderInfo | null, formatTime: (iso: string) => string): ReadinessCheck | null {
  const aside = info?.setAside ?? [];
  if (aside.length === 0) return null;
  const last = aside.at(-1)!;
  return check({
    id: "set-aside",
    group: "server",
    title: "Server settings",
    status: "warning",
    summary: `They were cut off${last.at ? ` ${formatTime(last.at)}` : ""}, so OpenBots kept them aside and started on its defaults.`,
    hint: `Set your Bots up again, copy back anything else you need from ${aside.length === 1 ? "that file" : "those files"}, then delete ${aside.length === 1 ? "it" : "them"}: ${aside.map((entry) => entry.file).join(", ")}`,
  });
}

function serverLinksCheck(info: BotsProviderInfo | null, formatTime: (iso: string) => string): ReadinessCheck | null {
  const pinned = info?.pinnedOff;
  if (!pinned || (pinned.on.length === 0 && pinned.lastTurnedOffAt === null)) return null;
  const words = serverLinksWords(pinned.on.length > 0 ? pinned.on : pinned.lastKeys);
  // The pin itself fails (review S3): the setting stays on until the launcher restarts.
  const failing = pinned.on.length > 0 && pinned.pinFailingSince !== null;
  const summary = failing
    ? `${words.what}: OpenBots couldn't turn ${words.it} off. Restart OpenBots.`
    : pinned.on.length > 0
      ? `${words.what}: OpenBots turns ${words.it} off within a minute.`
      : `${words.what}: OpenBots turned ${words.it} off again ${formatTime(pinned.lastTurnedOffAt!)}.`;
  const times = pinned.turnedOffLastHour > 1 ? ` It came back ${pinned.turnedOffLastHour} times in the last hour.` : "";
  return check({
    id: "server-links",
    group: "server",
    title: words.setting,
    status: "error",
    summary,
    hint: failing
      ? `Something turned ${words.name} on in the server's own settings, and OpenBots could not write ${words.it} back off. Restart OpenBots (it writes ${words.it} off as it starts), and turn ${words.it} off there.`
      : `Something turned ${words.name} on in the server's own settings.${times} Leave ${words.it} off there; OpenBots keeps ${words.it} off either way.`,
  });
}

/** From this many turn-offs in an hour, where you land says so too (it keeps coming back). */
export const SERVER_LINKS_HOME_AFTER = 3;

/** A pin failing this long (the setting on all along) reaches where you land too (review S3). */
export const SERVER_LINKS_PIN_FAILING_HOME_MS = 2 * 60_000;

/**
 * The one line where you land (bot-web's ServerLinksBanner: above every page on a computer, atop a
 * phone's roster) when the server's links keep turning back on (3 times in an hour), or stay on
 * because the pin fails (about 2 minutes), else null.
 */
export function serverLinksHomeNotice(info: BotsProviderInfo | null, nowMs: number): string | null {
  const pinned = info?.pinnedOff;
  if (!pinned) return null;
  if (pinned.on.length > 0 && pinned.pinFailingSince !== null && nowMs - Date.parse(pinned.pinFailingSince) >= SERVER_LINKS_PIN_FAILING_HOME_MS) {
    const on = serverLinksWords(pinned.on);
    return `${on.setting} ${on.is} on and OpenBots couldn't turn ${on.it} off: restart OpenBots.`;
  }
  if (pinned.turnedOffLastHour < SERVER_LINKS_HOME_AFTER) return null;
  const words = serverLinksWords(pinned.on.length > 0 ? pinned.on : pinned.lastKeys);
  return `${words.setting} ${words.keeps} turning back on: OpenBots turned ${words.it} off ${pinned.turnedOffLastHour} times in the last hour.`;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

/** The plan window at 80% or more, as a readiness warning (Bots and routines stop at the limit). */
export function planWarning(plan: PlanNotice | null | undefined): ReadinessWarning | null {
  if (!plan || plan.state !== "warn") return null;
  return {
    id: "plan-window",
    severity: "warning",
    title: `${plan.label ? `${plan.label}: ` : ""}${plan.text}`,
    detail: plan.detail ?? "At the limit, routines stop with a plan-limit notice.",
    items: [],
    permanent: false,
  };
}

/**
 * The first safety check that warns or fails, or null (design review of M1): while one does, the
 * account menu keeps its Readiness row even when Bots can run, so "Bash runs unsandboxed" never
 * hides only in Settings (simplify-v04 §6 row 12).
 */
export function safetyCheckNeedingLook(report: Pick<ReadinessReport, "checks">): ReadinessCheck | null {
  return report.checks.find((item) => SAFETY_CHECK_IDS.has(item.id) && (item.status === "warning" || item.status === "error")) ?? null;
}

export function readinessReport(input: ReadinessInput): ReadinessReport {
  const info = input.control.state === "ok" ? input.control.info : null;
  const plan = planWarning(input.plan);
  const warnings = [...(info === null ? [] : [...mcpWarnings(info), ...settingsWarnings(info)]), ...(plan ? [plan] : []), ...(input.codexBots === undefined ? [] : codexReadinessWarnings(input.codexBots))].toSorted((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);
  const checks = [
    serverCheck(input),
    versionCheck(input),
    ...[serverLinksCheck(info, input.formatTime ?? ((iso) => iso)), setAsideCheck(info, input.formatTime ?? ((iso) => iso))].filter((item) => item !== null),
    ...providerChecks(input),
    controlCheck(input),
    botsInstanceCheck(input, info),
    botsLoginCheck(input, info),
    sandboxCheck(info, input.cli),
    mcpCheck(info, mcpWarnings(info ?? EMPTY_INFO)),
    executorCheck(input, info),
    ...[executorKeysCheck(input)].filter((item) => item !== null),
    ...(input.codexBots === undefined ? [] : codexReadinessChecks(input.codexBots)),
    firstBotCheck(input, info),
    pushCheck(input),
  ];
  const counted = checks.filter((item) => item.status !== "off");
  const blocked = checks.filter((item) => item.blocking && (item.status === "error" || item.status === "todo"));
  const unverified = checks.filter((item) => item.blocking && (item.status === "pending" || item.status === "unknown"));
  return {
    checks,
    warnings,
    ready: blocked.length === 0 && unverified.length === 0,
    blocked,
    unverified,
    done: counted.filter((item) => item.status === "ok").length,
    total: counted.length,
    attention: counted.filter((item) => item.status === "error" || item.status === "warning" || item.status === "todo" || item.status === "unknown").length,
  };
}

const EMPTY_INFO: BotsProviderInfo = {
  instanceId: "",
  configDir: "",
  settingsPath: "",
  settingsPresent: false,
  credentialsFile: false,
  loginCommand: "",
  managedAskRules: [],
  connectorRules: { bots: [], ask: [], allow: [], suspended: [], mismatched: [], aboveCap: [] },
  connectors: { nonReadAllowed: false, sandboxed: false, unsandboxedOptIn: false, warning: UNSANDBOXED_CONNECTORS_WARNING, confirm: "" },
  options: { version: 1, sandbox: "required", userMcpServers: [], unsandboxedConnectors: false },
  sandbox: { available: false, missing: [], required: true, reported: false },
  providerEnvironment: [],
  mcpServers: { allowed: [], denied: [], removedLastEnsure: [], configuredElsewhere: [], widening: [], unexpected: [], unsafeNames: [], pinned: [], pinnedUrls: [], auditedAt: null },
  unmanagedSettingsKeys: [],
  unvalidatedSettingsKeys: [],
  problems: [],
  droppedSettings: [],
};

// ---------------------------------------------------------------- MCP opt-ins

/** Always allowed for Bots; opting them in is a no-op. */
export const ALWAYS_ALLOWED_MCP_SERVERS: ReadonlyArray<string> = ["t3-code", "connectors"];

/** An MCP server as a person reads it: the two built in by what they are, an opt-in by its name. */
export function mcpServerLabel(name: string): string {
  return name === "t3-code" ? "OpenBots tools" : name === "connectors" ? "Apps" : name;
}

export interface OptInReview {
  /** Names the change opts in, each with why it deserves a second look. */
  readonly added: ReadonlyArray<{ readonly name: string; readonly flags: ReadonlyArray<string> }>;
  /** Names the change opts out (they are denied again). */
  readonly removed: ReadonlyArray<string>;
}

/**
 * What saving `next` as the opt-in list changes, for the confirm dialog: a name the policy denies
 * today (learned from the host, injected by a wrapper, or seen in a Bot session) or one a host file
 * configures (e.g. a server in ~/.mcp.json, which then reaches every Bot) is flagged.
 */
export function reviewOptIns(info: BotsProviderInfo, next: ReadonlyArray<string>): OptInReview {
  const current = new Set(info.options.userMcpServers);
  const leaked = new Set(info.mcpServers.unexpected.map((event) => event.name));
  const added = next
    .filter((name) => !current.has(name))
    .map((name) => {
      const flags: Array<string> = [];
      if (leaked.has(name)) flags.push("reached a Bot session before the policy caught it");
      if (info.mcpServers.denied.includes(name)) flags.push("denied today");
      for (const source of info.mcpServers.configuredElsewhere) {
        if (source.servers.includes(name)) flags.push(`configured in ${source.file}${source.scope === "ancestor" ? " (every Bot folder inherits it)" : ""}`);
      }
      return { name, flags };
    });
  return { added, removed: [...current].filter((name) => !next.includes(name)) };
}

/**
 * A super user's opt-in list as typed (commas, spaces or new lines) → the names to send to
 * `PUT /v1/bots-provider/options {userMcpServers}`, the ones the launcher would refuse, and the
 * always-allowed ones that need no opt-in.
 */
export function parseMcpServerNames(text: string): { readonly names: ReadonlyArray<string>; readonly invalid: ReadonlyArray<string>; readonly implicit: ReadonlyArray<string> } {
  const tokens = text.split(/[\s,]+/).map((token) => token.trim()).filter(Boolean);
  const names: Array<string> = [];
  const invalid: Array<string> = [];
  const implicit: Array<string> = [];
  for (const token of tokens) {
    if (ALWAYS_ALLOWED_MCP_SERVERS.includes(token)) {
      if (!implicit.includes(token)) implicit.push(token);
    } else if (!MCP_SERVER_NAME.test(token)) {
      if (!invalid.includes(token)) invalid.push(token);
    } else if (!names.includes(token)) {
      names.push(token);
    }
  }
  return { names, invalid, implicit };
}

// ---- run failures a readiness blocker explains (QA-045) ---------------------------------------
// RunBlocker and explainRunFailure live in runFailure.ts (no imports), so the chat feed and the
// roster can use them without pulling in the control client.

/** Blockers of Bot sessions themselves (the server and launcher checks stop everything, not a run). */
const RUN_BLOCKERS = ["sandbox", "bots-instance", "bots-login", "mcp"];

/**
 * The launcher's status word and next step for missing sandbox tools, as `openbots` prints them
 * (`[openbots] TOOLS_MISSING: …`, apps/openbots/src/statusWords.mjs; docs/guide/troubleshooting.md
 * "Status words"): the chat says the same thing as the launcher (H7). A test holds it to the launcher's.
 */
export const SANDBOX_TOOLS_STATUS = "TOOLS_MISSING: Install bubblewrap and socat, or run `openbots tools install` (docs/guide/sandbox-without-root.md).";

/**
 * The readiness blocker that stops Bot sessions on the bots instance, if any; the sandbox first:
 * with it required and missing, Claude refuses to start a session, and T3 reports that as a
 * login failure ("Claude could not authenticate… run claude auth login"), or since 0.1.15 as its
 * own "The provider could not start this turn…" (runFailure.ts). The sandbox's words are the
 * launcher's: `openbots status` says "the sandbox isn't ready", and missing tools are TOOLS_MISSING.
 */
export function botRunBlocker(report: Pick<ReadinessReport, "blocked"> | null, since: Readonly<Record<string, string>> = {}): RunBlocker | null {
  if (report === null) return null;
  const blocked = RUN_BLOCKERS.map((id) => report.blocked.find((item) => item.id === id)).find((item) => item !== undefined);
  if (!blocked) return null;
  // When readiness first reported it (`trackBlockerSince`): only failures from then on are its (R3-013).
  const from = since[blocked.id] ?? null;
  if (blocked.id === "sandbox") {
    // Missing or flawed tools: the command the sandbox check offers (`openbots tools install`, or the
    // dev checkout's). Anything else (macOS's sandbox failing its check) points at the check itself.
    const install = blocked.commands.find((command) => /\btools install$/u.test(command)) ?? null;
    const appArmorStep = blocked.summary === SANDBOX_APPARMOR_SUMMARY ? (blocked.commands[0] ?? null) : null;
    if (appArmorStep !== null) {
      return {
        checkId: "sandbox",
        title: "The sandbox isn't ready",
        message: `Bots can't start until the sandbox is ready: this computer's AppArmor blocks it. Run ${appArmorStep} once on the computer your Bots run on, then try again.`,
        details: null,
        action: blocked.action,
        since: from,
      };
    }
    return {
      checkId: "sandbox",
      title: "The sandbox isn't ready",
      message:
        install !== null
          ? `Bots can't start until the sandbox is ready. Install bubblewrap and socat, or run ${install} on the computer your Bots run on, then try again.`
          : "Bots can't start until the sandbox is ready. See Settings › Computer › Sandbox and tools.",
      details: install !== null ? SANDBOX_TOOLS_STATUS : null,
      action: blocked.action,
      since: from,
    };
  }
  const summary = blocked.summary.trim().replace(/[.\s]+$/u, "");
  return { checkId: blocked.id, title: blocked.title, message: `${blocked.title}: ${summary}. See Settings › ${blocked.id === "mcp" ? "Computer › Sandbox and tools" : "Models and usage"}.`, action: blocked.action, since: from };
}

export { SAFETY_CHECK_IDS } from "./safetyChecks.ts";
export { explainRunFailure, matchesBlocker, trackBlockerSince, type RunBlocker } from "./runFailure.ts";
export { CODEX_VERIFY_COMMAND, codexBotBlocker, codexReadinessChecks, codexReadinessWarnings, codexRunBlocker, codexWarningsOf, type CodexReadinessInput } from "./codex.ts";
export { builtinProviderChecks, claudeLoginLabel, codexLoginLabel, isProviderCheck, providerRows, providersLine, USAGE_NOT_REPORTED, type ProviderDot, type ProviderRow, type ProviderRowAction, type ProviderRowId } from "./providers.ts";
export { botsClaudeNeed, openBotStartBlock, OPENBOT_START_LINES, type BotsClaudeNeed, type OpenBotStartBlock, type OpenBotStartInput } from "./openBotStart.ts";
export { setupWizard, wizardTitle, SETUP_STEP_LINES, SETUP_STEP_TITLES, type SetupStep, type SetupStepId, type SetupStepState, type SetupWizard } from "./wizard.ts";
export { connectClaudeStep, downloadLine, setupScreen, type ConnectClaudeStep, type SetupScreen } from "./setupScreen.ts";
