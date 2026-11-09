/**
 * Apps are on by default (2026-11-09): the launcher gets them ready in the background as it starts
 * (and the first Connect or Add, where it hasn't), so this says where that is (getting ready, its
 * progress, off because the owner turned them off, or this computer can't run them), checks a custom app's URL as you type, and
 * puts the launcher's refusals in words. Pure; the launcher checks every one of these again
 * (executorApps.mjs) and decides alone. Words a person reads never say "Executor" (only the
 * sign-in page is named for what it is).
 */
import type { AppIcon, ExecutorStatus } from "../control/index.ts";
import type { AppPreset } from "./appsCatalog.ts";
import { urlErrorLine } from "./appsCopy.ts";

/** The safety model in one line, wherever apps are introduced. */
export const APPS_SAFETY_LINE = "Reads run. Writes, sends and deletes ask you first. Move money is off.";
/** A search that finds no app (apps-v2 Appendix B): the way on is its address. */
export const NO_PRESET_LINE = "Add it from its URL.";
export const noAppLine = (query: string) => `No app called “${query.trim()}”. ${NO_PRESET_LINE}`;
/** Where sign-ins live, said once (the trust line's tooltip). */
export const SIGN_INS_LINE = "Sign-ins stay on your computer; OpenBots and your Bots never see a password or token.";

/** An icon file of Executor's catalog (content-hashed, so it never changes), as the launcher serves it. */
const catalogIcon = (file: string, theme: AppIcon["theme"] = null): AppIcon => ({ url: `/v1/executor/icons/${file}`, theme });

/**
 * One-tap custom apps (review r-m10 finding 2): remote MCP servers the vendor itself runs, signed
 * in with OAuth that registers its client by itself, so Executor's MCP import and its OAuth do the
 * rest. Each URL is from the vendor's own documentation (checked 2026-10-18). Tapping one only
 * fills the form; adding it grants nothing. Left out on purpose: Slack (https://mcp.slack.com/mcp
 * needs a Slack app registered by the client, no dynamic registration: docs.slack.dev/ai/mcp-server),
 * GitHub (https://api.githubcopilot.com/mcp/ needs a GitHub App or OAuth App per host:
 * github.com/github/github-mcp-server), Gmail and Google Calendar (developer preview servers that
 * need your own Google Cloud OAuth client: developers.google.com/workspace/guides/configure-mcp-servers).
 * Their logos and categories are the catalog's own (catalog.executor.sh/index.json, 2026-11-08),
 * so a card looks the same before apps are set up as after. The catalog has no Atlassian mark or
 * entry: its card shows Jira's mark under Work. `formerly`: names its app was added under before.
 */
export const MCP_PRESETS: ReadonlyArray<AppPreset & { readonly source: string }> = [
  // "Streamable HTTP (recommended): https://mcp.notion.com/mcp"; dynamic client registration per developers.notion.com/guides/mcp/build-mcp-client.
  { id: "notion", name: "Notion", line: "Pages and databases", category: "notes", url: "https://mcp.notion.com/mcp", source: "https://developers.notion.com/guides/mcp/get-started-with-mcp", icons: [catalogIcon("4177bc284eafc7d3.svg", "light"), catalogIcon("44dadc391ac58875.svg", "dark")] },
  // "use the primary Streamable HTTP endpoint at https://mcp.linear.app/mcp"; "OAuth 2.1 with dynamic client registration".
  { id: "linear", name: "Linear", line: "Issues and projects", category: "project management", url: "https://mcp.linear.app/mcp", source: "https://linear.app/docs/mcp", icons: [catalogIcon("7ee1395971f3b713.svg", "light"), catalogIcon("7ee1395971f3b713.svg", "dark")] },
  // "Other MCP-compatible clients: https://mcp.atlassian.com/v2/mcp"; "powered by secure OAuth 2.1 authorization".
  {
    id: "atlassian",
    name: "Atlassian",
    line: "Jira and Confluence",
    category: "project management",
    url: "https://mcp.atlassian.com/v2/mcp",
    source: "https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/",
    icons: [catalogIcon("b0786f0a0dd72a52.svg")],
    formerly: ["Atlassian (Jira, Confluence)"],
  },
];
/** Codex Bots and apps, said plainly. */
export const CODEX_NO_APPS = "Apps work with Claude Bots. Codex Bots can't use apps yet.";

/**
 * Apps as the one-tap setup sees them: `off` (not set up), `starting` (setting up now), `down` (set
 * up, not answering: the next Connect starts it again), `failed` (the last setup failed), `on`.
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
 * Why apps can't run on this computer (the launcher's words, for a tooltip), or null. Only for an
 * Executor the launcher would run: not set up, or managed.
 */
export function appsHostProblem(status: ExecutorStatus | null): string | null {
  if (status === null || !status.hostProblem) return null;
  return !status.configured || status.mode === "managed" ? status.hostProblem : null;
}

/** The launcher can set apps up (or start them again) here: not set up, or its own Executor down. */
export function canTurnOn(status: ExecutorStatus | null): boolean {
  if (appsHostProblem(status) !== null) return false;
  const power = appsPower(status);
  if (power === "off") return true;
  if (power === "failed") return status?.configured !== true || status.mode === "managed";
  return power === "down" && status?.mode === "managed";
}

/** "Getting apps ready… 40%" while the launcher gets them ready (as it starts, or after a Connect), else null. */
export function appsSetupLine(status: ExecutorStatus | null): string | null {
  if (status?.turnOn?.state !== "starting") return null;
  const progress = status.turnOn.progress;
  return typeof progress === "number" && progress > 0 ? `Getting apps ready… ${Math.min(99, Math.round(progress))}%` : "Getting apps ready…";
}

/** "Apps are off." when the owner turned them off (apps are on by default), else null. Its way back is Turn on. */
export function appsOffLine(status: ExecutorStatus | null): string | null {
  return status !== null && !status.configured && status.off === true && status.turnOn?.state !== "starting" ? "Apps are off." : null;
}

/**
 * Apps need another computer: this one can't run them (`host`: its system is too old) or setting
 * them up here failed (`install`: the download or its check; `retry` is offered). The one plain
 * line Connect apps shows over the grid, with "Use another computer". `detail`: the launcher's words.
 */
export function appsElsewhere(status: ExecutorStatus | null): { readonly kind: "host" | "install"; readonly line: string; readonly detail: string; readonly retry: boolean } | null {
  if (status === null || appsPower(status) === "starting" || appsPower(status) === "on") return null;
  const hostProblem = appsHostProblem(status);
  if (hostProblem !== null) return { kind: "host", line: "Apps need another computer: this one's system is too old to run them.", detail: hostProblem, retry: false };
  if (status.turnOn?.state === "failed" && (status.turnOn.reason === "install" || status.turnOn.reason === "host")) {
    return { kind: "install", line: "Apps couldn't download yet. OpenBots tries again when it next starts.", detail: status.turnOn.error ?? "", retry: true };
  }
  return null;
}

/**
 * The Bot's Apps row ahead of any app (Bot settings › Apps, the panel): why it has none yet. A
 * computer that can't run apps says so in the same line Connect apps shows (QA alpha.13, shots
 * 32 vs 35); else "Connect apps first" while apps aren't set up, and null once they are.
 */
export function connectAppsRowLine(status: ExecutorStatus | null): string | null {
  const elsewhere = appsElsewhere(status);
  if (elsewhere !== null) return elsewhere.line;
  return status !== null && !status.configured ? "Connect apps first" : null;
}

/** `user@host` as typed in "Use another computer" (null: it can be sent; the launcher checks it again). */
export function remoteHostProblem(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return "Type the computer as user@host.";
  if (!/^(?:[a-z_][a-z0-9_.-]{0,31}@)?[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(value) || value.includes("..")) return "Type it as user@host, like me@desktop.local.";
  return null;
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
  if (url.username || url.password) return "Leave the user name and password out of the URL. You're asked to sign in if the server needs one.";
  if (url.search || url.hash) return "Leave the query and fragment (after ? or #) out of the URL.";
  return null;
}

/** What adding a local app lets Executor do, said once it is added. */
export function localOriginLine(origin: string): string {
  return `Apps may now reach ${origin} on this computer, and no other address here.`;
}

/** The launcher's refusal of an added app, in the page's words (by its `code`; else its message). */
export function addAppErrorText(error: { readonly code?: string | undefined; readonly error: string }): string {
  switch (error.code) {
    case "name_taken":
      return "An app with this name is already added. Choose another name.";
    case "https_required":
      return "Use https://. Plain http:// works only for a server on this computer.";
    case "blocked_address":
      return "That address isn't allowed (link-local or a cloud metadata service).";
    case "launcher_port":
      return "That port on this computer belongs to OpenBots or another app server, not an app.";
    case "bad_url":
      return "That URL can't be used. Check it and try again.";
    case "entry_missing":
      return "That app isn't in the catalog any more. Refresh the list.";
    case "executor_off":
      return "Apps aren't set up yet. Try again in a moment.";
    case "local_only":
      return "Add apps from your computer.";
    case "url_unreachable":
    case "not_an_app":
    case "timeout":
    case "needs_key":
    case "slug_granted":
      return urlErrorLine(error.code, { name: "" });
    // OpenBots' own words (the launcher's): say them as they are.
    case "unreachable":
    case "app_held":
    case "delete_failed":
    case "still_there":
    case "sandbox_required":
      return error.error;
    default:
      // Executor's own words never reach the page (apps-v2 §4); Diagnostics has them.
      return error.code === undefined ? error.error : "Something went wrong.";
  }
}
