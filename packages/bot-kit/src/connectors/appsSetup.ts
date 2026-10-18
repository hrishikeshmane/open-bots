/**
 * Apps from nothing, in the web app (v0.4 M10): the three steps the Connect apps page shows
 * (turn on, connect an account, give a Bot access), where Executor is in turning on, a custom
 * app's URL checked as you type, and the launcher's refusals in words. Pure; the launcher checks
 * every one of these again (executorApps.mjs) and decides alone.
 */
import type { CatalogApp, ConnectorsOverview, ExecutorStatus } from "../control/index.ts";

/** The safety model in one line, wherever apps are introduced. */
export const APPS_SAFETY_LINE = "Reads run. Writes, sends and deletes ask you first. Move money is off.";
/** What apps are, in one sentence. */
export const APPS_INTRO = "Apps let a Bot use your accounts, like Notion, Linear or Jira, through Executor: a vault on this computer that keeps your sign-ins, so neither OpenBots nor your Bots ever see a password or token.";
/** What Add a custom app takes, said as it is (Executor ships no catalog of its own). */
export const CUSTOM_APPS_LINE = "Add any app with an MCP server; a few are one tap.";
/** Apps with no vendor MCP server one can just add: Executor's own dashboard sets them up. */
export const NO_PRESET_LINE = "Gmail, Google Calendar, Slack or GitHub: set them up in Executor (Open Executor), since each needs an app registered with the vendor.";

/**
 * One-tap custom apps (review r-m10 finding 2): remote MCP servers the vendor itself runs, signed
 * in with OAuth that registers its client by itself, so Executor's MCP import and its OAuth do the
 * rest. Each URL is from the vendor's own documentation (checked 2026-10-18). Tapping one only
 * fills the form; adding it grants nothing. Left out on purpose: Slack (https://mcp.slack.com/mcp
 * needs a Slack app registered by the client, no dynamic registration: docs.slack.dev/ai/mcp-server),
 * GitHub (https://api.githubcopilot.com/mcp/ needs a GitHub App or OAuth App per host:
 * github.com/github/github-mcp-server), Gmail and Google Calendar (developer preview servers that
 * need your own Google Cloud OAuth client: developers.google.com/workspace/guides/configure-mcp-servers).
 */
export const MCP_PRESETS: ReadonlyArray<{ readonly id: string; readonly name: string; readonly url: string; readonly source: string }> = [
  // "Streamable HTTP (recommended): https://mcp.notion.com/mcp"; dynamic client registration per developers.notion.com/guides/mcp/build-mcp-client.
  { id: "notion", name: "Notion", url: "https://mcp.notion.com/mcp", source: "https://developers.notion.com/guides/mcp/get-started-with-mcp" },
  // "use the primary Streamable HTTP endpoint at https://mcp.linear.app/mcp"; "OAuth 2.1 with dynamic client registration".
  { id: "linear", name: "Linear", url: "https://mcp.linear.app/mcp", source: "https://linear.app/docs/mcp" },
  // "Other MCP-compatible clients: https://mcp.atlassian.com/v2/mcp"; "powered by secure OAuth 2.1 authorization".
  { id: "atlassian", name: "Atlassian (Jira, Confluence)", url: "https://mcp.atlassian.com/v2/mcp", source: "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/" },
];
/** Codex Bots and apps, said plainly. */
export const CODEX_NO_APPS = "Apps work with Claude Bots. Codex Bots can't use apps yet.";

/**
 * Executor as Turn on apps sees it: `off` (not set up), `starting` (Turn on running), `down` (set
 * up, not answering: Turn on starts it again), `failed` (the last Turn on failed), `on`.
 */
export type AppsPower = "off" | "starting" | "down" | "failed" | "on";

export function appsPower(status: ExecutorStatus | null): AppsPower {
  if (status === null) return "off";
  if (status.turnOn?.state === "starting") return "starting";
  if (status.configured && status.reachable) return "on";
  if (status.turnOn?.state === "failed") return "failed";
  return status.configured ? "down" : "off";
}

/**
 * Why Turn on apps can't work on this computer (the launcher's words), or null. Only for an
 * Executor the launcher would run: not set up, or managed.
 */
export function appsHostProblem(status: ExecutorStatus | null): string | null {
  if (status === null || !status.hostProblem) return null;
  return !status.configured || status.mode === "managed" ? status.hostProblem : null;
}

/** Turn on apps can fix it from the web app: not set up, or a managed Executor that isn't answering. */
export function canTurnOn(status: ExecutorStatus | null): boolean {
  if (appsHostProblem(status) !== null) return false;
  const power = appsPower(status);
  if (power === "off") return true;
  if (power === "failed") return status?.configured !== true || status.mode === "managed";
  return power === "down" && status?.mode === "managed";
}

export interface AppsStep {
  readonly id: "turn-on" | "connect" | "grant";
  readonly title: string;
  readonly detail: string;
  readonly done: boolean;
}

/**
 * The three steps, each done from facts: Executor answers; an app has a signed-in account; a
 * Bot's saved grant names an app. `current` is the first step not done (null: all done).
 */
export function appsSetupSteps(input: {
  readonly status: ExecutorStatus | null;
  readonly apps: ReadonlyArray<CatalogApp> | null;
  readonly overview: ConnectorsOverview | null;
}): { readonly steps: ReadonlyArray<AppsStep>; readonly current: AppsStep["id"] | null } {
  const on = appsPower(input.status) === "on";
  const connected = on && (input.apps ?? []).some((app) => app.state === "connected");
  const granted = (input.overview?.bots ?? []).some((bot) => (bot.allowlist?.apps.length ?? 0) > 0);
  const steps: ReadonlyArray<AppsStep> = [
    { id: "turn-on", title: "Turn on apps", detail: "Runs Executor on this computer. Nothing is connected yet.", done: on },
    { id: "connect", title: "Connect an account", detail: "Sign in on Executor's own page. OpenBots never sees the password.", done: connected },
    { id: "grant", title: "Give a Bot access", detail: "On the Bot's Apps page, or when it asks in a chat. Read only to start.", done: granted },
  ];
  return { steps, current: steps.find((step) => !step.done)?.id ?? null };
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]"]);

/**
 * What's wrong with a custom app's MCP server URL as typed (null: it can be sent; the launcher
 * checks it again, resolves it and refuses its own ports). Executor takes MCP servers only.
 */
export function customAppUrlProblem(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return "Paste the MCP server's URL.";
  if (value.length > 2048) return "That URL is too long.";
  if (/\s|[{}]/.test(value) || /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/u.test(value)) return "That URL has spaces, hidden characters or placeholders.";
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return "That isn't a URL. It starts with https://.";
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return "Use an https:// address.";
  if (url.protocol === "http:" && !LOOPBACK.has(url.hostname)) return "Use https://. Plain http:// works only for a server on this computer.";
  if (url.protocol === "https:" && LOOPBACK.has(url.hostname)) return "For a server on this computer use http://127.0.0.1:<port>.";
  if (url.username || url.password) return "Leave the user name and password out of the URL. Executor asks for a sign-in if the server needs one.";
  if (url.search || url.hash) return "Leave the query and fragment (after ? or #) out of the URL.";
  return null;
}

/** What adding a local app lets Executor do, said once it is added. */
export function localOriginLine(origin: string): string {
  return `Executor may now reach ${origin} on this computer, and no other address here.`;
}

/** The launcher's refusal of an added app, in the page's words (by its `code`; else its message). */
export function addAppErrorText(error: { readonly code?: string | undefined; readonly error: string }): string {
  switch (error.code) {
    case "name_taken":
      return "Executor has an app with this name already. Choose another name.";
    case "https_required":
      return "Use https://. Plain http:// works only for a server on this computer.";
    case "blocked_address":
      return "That address isn't allowed (link-local or a cloud metadata service).";
    case "launcher_port":
      return "That port on this computer belongs to OpenBots, Executor or another app server, not an app.";
    case "bad_url":
      return "That URL can't be used. Check it and try again.";
    case "entry_missing":
      return "That app isn't in Executor's catalog any more. Refresh the list.";
    case "executor_off":
      return "Turn on apps first.";
    case "local_only":
      return "Add apps from your computer.";
    default:
      return error.error;
  }
}
