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

/** A search that finds no app (apps-v2 Appendix B): the way on is its address. */
export const NO_PRESET_LINE = "Add it from its URL.";
export const noAppLine = (query: string) => `No app called “${query.trim()}”. ${NO_PRESET_LINE}`;
/** Apps aren't set up and answering yet, so the catalog's apps aren't listed (only the one-tap ones are). */
export const APPS_GETTING_READY_LINE = "Apps are getting ready. Results show up here when they are.";

/**
 * A search that finds no app (QA Q-12): with apps answering, the way on is its address; before
 * they are, the catalog isn't listed yet, so it says that instead of "No app called …" (the app
 * may well be there), or that they are off, or that this computer can't run them.
 */
export function searchEmptyLine(query: string, status: ExecutorStatus | null): string {
  if (status !== null && status.configured && status.reachable) return noAppLine(query);
  if (appsOffLine(status) !== null) return "Apps are off. Turn them on to find more.";
  if (appsElsewhere(status)?.kind === "host") return "Apps can't run on this computer yet.";
  return APPS_GETTING_READY_LINE;
}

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
 * 32 vs 35); else, while apps aren't set up, what the row's title ("Connect apps") doesn't say
 * already (qa-4 e-09: "Connect apps / Connect apps first" said it twice); null once they are.
 */
export const APPS_NOT_SET_UP = "None set up on this computer yet.";
export function connectAppsRowLine(status: ExecutorStatus | null): string | null {
  const elsewhere = appsElsewhere(status);
  if (elsewhere !== null) return elsewhere.line;
  return status !== null && !status.configured ? APPS_NOT_SET_UP : null;
}

/**
 * The Bot's Apps row with no app given yet: the apps it says it works best with (its template's
 * suggestions, `requiredConnectors`, as their names), at most three, else one plain line.
 */
export function noAppsYetLine(suggested: ReadonlyArray<string>): string {
  if (suggested.length === 0) return "Give it the apps it needs";
  return `Give it ${suggested.slice(0, 3).join(", ")}${suggested.length > 3 ? "…" : ""}`;
}

/** `user@host` as typed in "Use another computer" (null: it can be sent; the launcher checks it again). */
export function remoteHostProblem(raw: string): string | null {
  const value = raw.trim();
  if (value.length === 0) return "Type the computer as user@host.";
  if (!/^(?:[a-z_][a-z0-9_.-]{0,31}@)?[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?$/i.test(value) || value.includes("..")) return "Type it as user@host, like me@desktop.local.";
  return null;
}

/** Apps couldn't start because another program on this computer holds their port. */
export const APPS_PORT_LINE = "Apps can't start: another program on this computer is using their port.";

/**
 * Apps couldn't start because another program on this computer uses their port: the line Connect
 * apps shows with Try again, and as `detail` the launcher's sentence naming that program ("port
 * 4312 on this computer is in use by another program (pid 4242, python3)"). Else null.
 */
export function appsPortProblem(status: ExecutorStatus | null): { readonly line: string; readonly detail: string } | null {
  if (status === null || appsPower(status) !== "failed" || status.turnOn?.reason !== "port") return null;
  return { line: APPS_PORT_LINE, detail: status.turnOn.error ?? "" };
}

/** What adding a local app lets Executor do, said once it is added. */
export function localOriginLine(origin: string): string {
  return `Apps may now reach ${origin} on this computer, and no other address here.`;
}

/** An address on this computer (`loopback`) or its private network (`private`), refused unless the owner turned local apps on. */
function privateAddressLine(reason: string | undefined): string {
  if (reason === "loopback") return "An address on this computer isn't allowed here.";
  if (reason === "private") return "An address on your private network isn't allowed here.";
  return "An address on this computer or your private network isn't allowed here.";
}

/** The launcher's refusal of an added app, in the page's words (by its `code`; else its message). */
export function addAppErrorText(error: { readonly code?: string | undefined; readonly error: string; readonly reason?: string | undefined }): string {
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
      return "Apps aren't running yet. Try again in a moment.";
    case "apps_down":
      return "Apps aren't running. Try again in a moment.";
    case "local_only":
      return "Add apps from your computer.";
    case "private_address":
      return privateAddressLine(error.reason);
    case "dns_failed":
      return "Couldn't find that address. Check its spelling.";
    case "spec_unreachable":
      return "Couldn't download the spec from that address.";
    case "spec_too_large":
      return "That spec is too large to add.";
    case "spec_not_json":
      return "That spec isn't JSON. Use the spec's JSON address.";
    case "spec_unsupported":
      return "That isn't an OpenAPI 3 spec.";
    case "no_operations":
      return "That spec has no operations a Bot could use.";
    case "no_tools":
      return "That address has no tools a Bot could use.";
    case "kind_unsupported":
      return "OpenBots can't add this kind of API yet.";
    case "build_failed":
      return "OpenBots couldn't add it. Try again.";
    case "key_required":
    case "needs_key":
      return "This app needs a key.";
    case "key_invalid":
      return "That key can't be used. Paste the key alone, with no spaces.";
    case "key_rejected":
      return "The service didn't accept this key.";
    case "url_unreachable":
    case "not_an_app":
    case "timeout":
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
      // The web app's own words for apps that didn't start (`setup_port`, `setup_install`, …): said as they are.
      if (error.code?.startsWith("setup_")) return error.error;
      // Executor's own words never reach the page (apps-v2 §4); Diagnostics has them.
      return error.code === undefined ? error.error : "Something went wrong.";
  }
}
