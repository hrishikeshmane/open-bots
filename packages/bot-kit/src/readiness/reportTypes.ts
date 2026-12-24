/**
 * The readiness report's shapes (a check, a warning, the report, its input and the launcher probes
 * it reads) and the one constructor every check uses. Types and `check` only; no check logic.
 */
import type { CodexReadinessInput } from "./codex.ts";
import type { BotsProviderStatus, ModelRef, ProviderView, VersionSkew } from "@open-bots/t3-adapter/types";

import type { ExecutorStatus } from "../control/index.ts";
import type { ReadinessAction } from "./runFailure.ts";
import type { NotificationsInfo } from "../notify/config.ts";
import type { PlanNotice } from "../limits/index.ts";
import type { ConnectionHealth, ControlProbe } from "./connection.ts";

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
  /** The guide's section with the steps, when the hint isn't all of them. */
  readonly guide?: string;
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

export const check = (fields: Omit<ReadinessCheck, "hint" | "commands" | "action" | "blocking"> & Partial<ReadinessCheck>): ReadinessCheck => ({
  hint: null,
  commands: [],
  action: null,
  blocking: false,
  ...fields,
});
