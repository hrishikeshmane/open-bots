/**
 * Settings › Models and usage (T3's Providers settings, calm): one row per provider OpenBots runs Bots on
 * (Claude on claude-bots, Codex on codex-bots), its status in a few words and the one action that
 * moves it on, over the readiness checks it owns. Those checks leave Advanced › Diagnostics.
 */
import type { BotsProviderStatus } from "@open-bots/t3-adapter/types";

import { CODEX_CANT_START } from "./codex.ts";
import type { ReadinessCheck, ReadinessReport } from "./reportTypes.ts";
import type { ReadinessAction } from "./runFailure.ts";

export type ProviderRowId = "claude" | "codex";

/** T3's provider status keys (providerStatus.ts PROVIDER_STATUS_STYLES): the row's dot. */
export type ProviderDot = "ready" | "warning" | "error" | "neutral" | "disabled";

/** What the row's button does: Sign in opens the setup wizard's sign-in step; the rest are readiness actions. */
export type ProviderRowAction = "sign-in" | Extract<ReadinessAction, "ensure-bots" | "ensure-codex-bots" | "refresh-bots" | "refresh-codex-bots">;

export interface ProviderRow {
  readonly id: ProviderRowId;
  readonly title: string;
  readonly dot: ProviderDot;
  /** "Signed in · Amazon Bedrock", "Not signed in", "Not set up"… (T3's headline). */
  readonly headline: string;
  /** One more line while it needs attention (T3 shows "headline · detail" then), else null. */
  readonly detail: string | null;
  readonly action: ProviderRowAction | null;
  /** Its readiness checks, in order: what the row opens to. */
  readonly checks: ReadonlyArray<ReadinessCheck>;
  /** A check of its needs the user (error or to-do): the row opens by itself. */
  readonly needsYou: boolean;
}

const CLAUDE_CHECKS = ["bots-instance", "bots-login"];
const CODEX_CHECKS = ["codex-bots-instance", "codex-bots-login", "codex-sandbox", "codex-approvals"];

/** The checks Settings › Models and usage shows (the server's own providers too): Diagnostics leaves them out. */
export function isProviderCheck(check: Pick<ReadinessCheck, "id" | "group">): boolean {
  return check.group === "providers" || CLAUDE_CHECKS.includes(check.id) || CODEX_CHECKS.includes(check.id);
}

/** "Claude.ai", "Amazon Bedrock", "API key": how the Bots' Claude is signed in. */
export function claudeLoginLabel(status: Pick<BotsProviderStatus, "authType" | "authLabel">): string {
  if (status.authType === "bedrock" || /bedrock/i.test(status.authLabel ?? "")) return "Amazon Bedrock";
  if (status.authType === "apiKey") return "API key";
  if (status.authType === "vertex" || /vertex/i.test(status.authLabel ?? "")) return "Google Vertex AI";
  return "Claude.ai";
}

/** "ChatGPT", "API key", "Amazon Bedrock": how the Codex Bots are signed in. */
export function codexLoginLabel(status: Pick<BotsProviderStatus, "authType" | "authLabel">): string {
  if (status.authType === "amazonBedrock" || /bedrock/i.test(status.authLabel ?? "")) return "Amazon Bedrock";
  if (status.authType === "apiKey") return "API key";
  return "ChatGPT";
}

const needs = (check: ReadinessCheck | undefined) => check !== undefined && (check.status === "error" || check.status === "todo");

function claudeRow(checks: ReadonlyArray<ReadinessCheck>, status: BotsProviderStatus): ProviderRow {
  const instance = checks.find((check) => check.id === "bots-instance");
  const login = checks.find((check) => check.id === "bots-login");
  const base = { id: "claude" as const, title: "Claude", checks, needsYou: needs(instance) || needs(login) };
  if (instance === undefined || login === undefined || instance.status === "pending" || (instance.status === "ok" && login.status === "pending")) {
    return { ...base, dot: "disabled", headline: "Checking…", detail: null, action: null };
  }
  if (instance.status === "todo") return { ...base, dot: "warning", headline: "Not set up", detail: null, action: instance.action === "ensure-bots" ? "ensure-bots" : null };
  // A dev launcher without --with-claude keeps real Claude off on purpose.
  if (instance.status === "off") return { ...base, dot: "disabled", headline: "Off", detail: instance.summary, action: null };
  if (instance.status === "error") return { ...base, dot: "error", headline: "Needs attention", detail: instance.summary, action: instance.action === "ensure-bots" ? "ensure-bots" : null };
  // Claude refused the sign-in T3 still reads as there (the Bots login check's Sign in again): the row's own Sign in again is the way.
  if (login.action === "sign-in-again") return { ...base, dot: "error", headline: "Sign-in refused", detail: null, action: null };
  if (login.status === "ok") {
    const signedIn = `Signed in · ${claudeLoginLabel(status)}`;
    return instance.status === "warning"
      ? { ...base, dot: "warning", headline: signedIn, detail: instance.summary, action: null }
      : { ...base, dot: "ready", headline: signedIn, detail: null, action: null };
  }
  if (login.status === "error") return { ...base, dot: "error", headline: "Not signed in", detail: null, action: "sign-in" };
  if (login.status === "off") return { ...base, dot: "disabled", headline: "Off", detail: login.summary, action: null };
  // Not checked is not wrong (T3's neutral status): a grey dot.
  return { ...base, dot: "neutral", headline: "Sign-in not checked yet", detail: null, action: "refresh-bots" };
}

function codexRow(checks: ReadonlyArray<ReadinessCheck>, status: BotsProviderStatus | null): ProviderRow {
  const instance = checks.find((check) => check.id === "codex-bots-instance");
  const login = checks.find((check) => check.id === "codex-bots-login");
  const sandbox = checks.find((check) => check.id === "codex-sandbox");
  const base = { id: "codex" as const, title: "Codex", checks, needsYou: false };
  if (instance === undefined || instance.status === "pending") return { ...base, dot: "disabled", headline: "Checking…", detail: null, action: null };
  // Codex is optional: nothing here opens by itself, and "Not set up" is a quiet row with its Set up.
  if (instance.status === "todo") return { ...base, dot: "disabled", headline: "Not set up", detail: null, action: instance.action === "ensure-codex-bots" ? "ensure-codex-bots" : null };
  if (instance.status === "off") return { ...base, dot: "disabled", headline: "Off", detail: instance.summary, action: null };
  if (instance.status === "error") return { ...base, dot: "error", headline: "Needs attention", detail: instance.summary, action: instance.action === "ensure-codex-bots" ? "ensure-codex-bots" : null };
  // Closed on a phone the line shares its two lines with Re-check: a wrapper that can't start is said by its title.
  if (sandbox?.status === "error") return { ...base, dot: "error", headline: "Needs attention", detail: sandbox.title === CODEX_CANT_START ? CODEX_CANT_START : sandbox.summary, action: "refresh-codex-bots" };
  if (login?.status === "ok") return { ...base, dot: "ready", headline: `Signed in · ${codexLoginLabel(status ?? {})}`, detail: null, action: null };
  if (login?.status === "error") return { ...base, dot: "warning", headline: "Not signed in", detail: null, action: "refresh-codex-bots" };
  return { ...base, dot: "warning", headline: "Set up", detail: login?.summary ?? null, action: login?.action === "refresh-codex-bots" ? "refresh-codex-bots" : null };
}

/** The Providers section's rows: Claude, then Codex. */
export function providerRows(report: Pick<ReadinessReport, "checks">, status: { readonly claude: BotsProviderStatus; readonly codex: BotsProviderStatus | null }): ReadonlyArray<ProviderRow> {
  const pick = (ids: ReadonlyArray<string>) => ids.flatMap((id) => report.checks.filter((check) => check.id === id));
  return [claudeRow(pick(CLAUDE_CHECKS), status.claude), codexRow(pick(CODEX_CHECKS), status.codex)];
}

/** The account menu's one line: "Claude signed in", "Sign in to Claude", "Claude and Codex signed in"… */
export function providersLine(rows: ReadonlyArray<ProviderRow>): string {
  const claude = rows.find((row) => row.id === "claude");
  const codex = rows.find((row) => row.id === "codex");
  const signedIn = (row: ProviderRow | undefined) => row !== undefined && row.headline.startsWith("Signed in");
  if (claude === undefined) return "Claude and Codex";
  if (signedIn(claude)) return signedIn(codex) ? "Claude and Codex signed in" : "Claude signed in";
  if (claude.action === "sign-in") return "Sign in to Claude";
  if (claude.headline === "Not set up") return "Set up Claude";
  if (claude.headline === "Checking…") return "Checking Claude…";
  return `Claude: ${claude.headline}`;
}

/** The server's own Claude and Codex (always off in OpenBots), for the section's last fold. */
export function builtinProviderChecks(report: Pick<ReadinessReport, "checks">): ReadonlyArray<ReadinessCheck> {
  return report.checks.filter((check) => check.group === "providers");
}

/** T3's line for an account that reports no plan windows (Bedrock, an API key): never the provider's name twice. */
export const USAGE_NOT_REPORTED = "Usage isn't reported for this account";
