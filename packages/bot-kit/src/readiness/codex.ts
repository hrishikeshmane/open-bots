/**
 * Readiness for Codex Bots (docs/hld/codex-bots.md): the codex-bots instance, its login and Codex's
 * own sandbox, plus what the launcher reports about CODEX_HOME. Codex is optional, so none of
 * these blocks the report as a whole; `codexRunBlocker` says what stops a Codex Bot's sessions,
 * and `codexBotBlocker` what stops one Bot (a Bot folder holding config Codex would load).
 */
import type { BotsProviderStatus } from "@open-bots/t3-adapter/types";

import { codexApprovalLookupProblem, type CodexBotsInfo } from "../control/codexBots.ts";
import type { CheckStatus, ReadinessCheck, ReadinessWarning } from "./reportTypes.ts";
import { blockerWords, type RunBlocker } from "./runFailure.ts";

/** What bot-web knows about codex-bots: T3's status for the instance and the launcher's answer. */
export interface CodexReadinessInput {
  readonly connected: boolean;
  readonly status: BotsProviderStatus;
  /**
   * Why T3's codex-bots entry is not exactly the managed one (t3-adapter codexBotsInstanceProblem
   * against the launcher's CODEX_HOME and environment: a shadow home, a binaryPath, other launch
   * args…), or null. Omitted while unknown.
   */
  readonly instanceProblem?: string | null;
  readonly probe:
    | { readonly state: "missing" }
    | { readonly state: "checking" }
    | { readonly state: "ok"; readonly info: CodexBotsInfo }
    | { readonly state: "error"; readonly error: string };
}

/** The offline Codex suite: it stamps the installed binary, which turns "Allow this session" on for commands. */
export const CODEX_VERIFY_COMMAND = "npm run verify:codex-bots-offline";
/** The guide's section for a `codex` that is a wrapper and finds its files through the person's home. */
export const CODEX_WRAPPER_GUIDE = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/install.md#a-codex-that-looks-for-its-files-in-your-home";
/** The sandbox check's title when the `codex` is a wrapper that doesn't start for Bots: the whole of it, wherever there is room for one line. */
export const CODEX_CANT_START = "Codex can't start";
/** The launcher's own command for this computer (an install's names its folder), else the plain one. */
const verifyCommand = (info: CodexBotsInfo): string => info.verified.command ?? CODEX_VERIFY_COMMAND;

/** The readiness warnings about Codex Bots (codexReadinessWarnings), shown with the Codex approvals row and in Settings. */
const CODEX_WARNING_IDS = new Set(["codex-config-in-folder", "codex-native", "codex-verify", "codex-approval-lookup", "codex-bots-problems"]);
export const codexWarningsOf = (warnings: ReadonlyArray<ReadinessWarning>): ReadonlyArray<ReadinessWarning> => warnings.filter((warning) => CODEX_WARNING_IDS.has(warning.id));

const check = (fields: { id: string; title: string; status: CheckStatus; summary: string } & Partial<ReadinessCheck>): ReadinessCheck => ({
  group: "bots",
  hint: null,
  commands: [],
  action: null,
  blocking: false,
  ...fields,
});

function describe(status: BotsProviderStatus): string {
  if (status.authType === "amazonBedrock" || /bedrock/i.test(status.authLabel ?? "")) return "Amazon Bedrock";
  if (status.authType === "apiKey") return "OpenAI API key";
  return status.authLabel ?? "Logged in";
}

/** The sign-in Codex Bots have, and whose it is: another provider's (Bedrock) is never the person's Codex sign-in. */
const signedInWords = (status: BotsProviderStatus, info: CodexBotsInfo | null): string => {
  const words = describe(status);
  return info?.sharedSignIn === true && words !== "Amazon Bedrock" ? `${words}. Your own Codex sign-in, shared with your Bots.` : words;
};

/** The codex-bots checks, in order: instance, login, sandbox, approvals. */
export function codexReadinessChecks(input: CodexReadinessInput): ReadonlyArray<ReadinessCheck> {
  const { status, probe } = input;
  const info = probe.state === "ok" ? probe.info : null;
  const instance = { id: "codex-bots-instance", title: "Codex Bots setup" };
  const login = { id: "codex-bots-login", title: "Codex Bots login" };
  const sandbox = { id: "codex-sandbox", title: "Codex sandbox" };
  const approvals = { id: "codex-approvals", title: "Codex approvals" };
  if (!input.connected) return [instance, login, sandbox, approvals].map((base) => check({ ...base, status: "off", summary: "Known once connected." }));
  if (probe.state === "missing") {
    return [
      check({ ...instance, status: "off", summary: "Codex Bots need this browser to be connected again." }),
      check({ ...login, status: "off", summary: "Checked once Codex Bots are set up." }),
      check({ ...sandbox, status: "off", summary: "Checked by OpenBots." }),
      check({ ...approvals, status: "off", summary: "Checked by OpenBots." }),
    ];
  }
  if (probe.state === "checking") return [instance, login, sandbox, approvals].map((base) => check({ ...base, status: "pending", summary: "Checking…" }));
  if (probe.state === "error") {
    return [
      check({ ...instance, status: "error", summary: probe.error }),
      ...[login, sandbox, approvals].map((base) => check({ ...base, status: "off", summary: "Checked once your computer answers." })),
    ];
  }

  const out: ReadinessCheck[] = [];
  const tooOld = info?.tooOld ?? null;
  if (info !== null && !info.configPresent) {
    out.push(check({ ...instance, status: "todo", summary: "Codex Bots need Codex settings of their own: what they may read, approvals, no apps.", hint: "Set up makes them and tells the chat server about them. Your own Codex settings are never touched.", action: "ensure-codex-bots" }));
  } else if (!status.configured) {
    out.push(check({ ...instance, status: "todo", summary: "Codex Bots aren't set up yet.", hint: "Set up gives them Codex settings of their own. Yours are never touched.", action: "ensure-codex-bots" }));
  } else if (!status.enabled && info?.devWithCodex === false) {
    // A dev launcher without --with-codex keeps real Codex off on purpose: Set up keeps it off too.
    out.push(check({ ...instance, status: "off", summary: `"${status.instanceId}" is off: this dev launcher runs without real Codex.`, hint: "Restart the launcher with --with-codex to run Codex Bots (then restart without it). Set up keeps it off." }));
  } else if (!status.enabled) {
    out.push(check({ ...instance, status: "error", summary: `"${status.instanceId}" is disabled on the server.`, hint: "Set up re-enables it.", action: "ensure-codex-bots" }));
  } else if (info !== null && status.homePath !== null && status.homePath !== info.codexHome) {
    out.push(check({ ...instance, status: "error", summary: `The server runs codex-bots with CODEX_HOME ${status.homePath}, not ${info.codexHome}.`, hint: "Set up puts the managed entry back.", action: "ensure-codex-bots" }));
  } else if (typeof input.instanceProblem === "string" && input.instanceProblem !== "not registered") {
    out.push(check({ ...instance, status: "error", summary: `The server's "${status.instanceId}" entry is not the managed one: ${input.instanceProblem}.`, hint: "Set up puts the managed entry back (Codex Bots don't run until then).", action: "ensure-codex-bots" }));
  } else if (tooOld !== null) {
    // An older Codex refuses the config.toml OpenBots writes for Codex Bots: every turn would fail
    // with a generic error, so this is not "ready" (codexRunBlocker stops their sessions with it).
    out.push(
      check({
        ...instance,
        status: "error",
        summary: `Codex ${tooOld.version} is too old for Bots: they need Codex ${tooOld.floor} or newer.`,
        hint: "Update Codex (npm install -g @openai/codex, or the way you installed it), then Re-check. Claude Bots are not affected.",
        action: "ensure-codex-bots",
      }),
    );
  } else {
    out.push(check({ ...instance, status: "ok", summary: "Ready, with Codex settings of their own." }));
  }

  if (!status.configured) out.push(check({ ...login, status: "off", summary: "Checked once Codex Bots are set up." }));
  else if (!status.enabled && info?.devWithCodex === false) out.push(check({ ...login, status: "off", summary: "Checked once the launcher runs with --with-codex (real Codex is off in this dev launcher)." }));
  else if (status.authenticated) out.push(check({ ...login, status: "ok", summary: signedInWords(status, info) }));
  else if (status.authStatus === "unauthenticated" && info?.sharedSignIn === true) {
    out.push(check({ ...login, status: "error", summary: "Your own Codex sign-in, which your Bots use, isn't accepted.", hint: "Sign in to Codex again, in a terminal on this computer.", commands: info.loginCommand ? [info.loginCommand] : [], action: "refresh-codex-bots" }));
  } else if (status.authStatus === "unauthenticated") {
    out.push(check({ ...login, status: "error", summary: "Codex isn't signed in for your Bots.", hint: `Sign in once, in a terminal on this computer: a ChatGPT login or an API key. ${info?.signInUnshareable === true ? "Your own Codex sign-in can't be used: OpenBots can't keep Bots out of the folder it is in, for example when Codex itself is installed there." : "Once your own Codex is signed in here, your Bots use that sign-in instead (one your Codex keeps in the system keyring can't be used)."}`, commands: info?.loginCommand ? [info.loginCommand] : [], action: "refresh-codex-bots" }));
  } else {
    out.push(check({ ...login, status: "unknown", summary: `Unverified: ${status.message ?? "The server could not check the login."}`, hint: "Re-check asks the server to probe codex-bots again (no model call).", commands: info?.loginCommand ? [info.loginCommand] : [], action: "refresh-codex-bots" }));
  }

  if (info === null || info.sandbox.available === null) out.push(check({ ...sandbox, status: "unknown", summary: "Not tried yet: Set up runs `codex sandbox` once (no model call)." , action: "ensure-codex-bots" }));
  else if (info.sandbox.available) out.push(check({ ...sandbox, status: "ok", summary: "Codex runs Bot commands in bubblewrap: host secrets unreadable, no network." }));
  else if (info.sandbox.refused === true) {
    // The launcher's words name the file, its version and what fixes it (sandbox.mjs refusedCodexBwrapProblem).
    out.push(
      check({
        ...sandbox,
        status: "error",
        summary: `Codex Bots are stopped: ${info.sandbox.problem ?? "the sandbox tool Codex would run has a known flaw"}.`,
        hint: "Until then no Codex Bot runs a command or changes a file, in the app, routines, handoffs or channels. OpenBots looks again every 30 seconds and lets them go by itself. Claude Bots are checked on their own.",
        action: "refresh-codex-bots",
      }),
    );
  } else if (info.sandbox.wrapperStuck === true) {
    // Not the sandbox: the wrapper never got that far. The setting's name and its own words are for whoever opens the row.
    out.push(
      check({
        ...sandbox,
        title: CODEX_CANT_START,
        status: "error",
        summary: "Your Codex needs one more setting before Bots can use it.",
        hint: `The codex on this computer is a wrapper that looks for its files in your home folder, and Bots have one of their own. Name the folder it needs in OPEN_BOTS_HOME_POINTERS in config/host.env, restart OpenBots, then Re-check. Claude Bots are not affected. The wrapper said: ${info.sandbox.problem ?? "nothing"}`,
        guide: CODEX_WRAPPER_GUIDE,
        action: "refresh-codex-bots",
      }),
    );
  } else {
    out.push(
      check({
        ...sandbox,
        status: "error",
        summary: `Codex sandbox unavailable: ${info.sandbox.problem ?? "unknown reason"}.`,
        // A one-off bwrap failure ("Can't bind mount / on /") clears on a retry (RC3-04).
        hint: "Re-check tries it again (bwrap fails now and then for no lasting reason). If it keeps failing: Codex Bots need unprivileged user namespaces (bubblewrap); there is no unsandboxed mode for them.",
        action: "refresh-codex-bots",
      }),
    );
  }

  out.push(approvalsCheck(approvals, info));
  return out;
}

/**
 * How OpenBots answers a Codex Bot's approval cards (FI-04): "Allow this session" for commands
 * only on the Codex binary the offline suite passed on, and whether the gate could read the calls
 * it was asked about. Never blocks: a card can always be denied, and Allow once still works.
 */
function approvalsCheck(base: { id: string; title: string }, info: CodexBotsInfo | null): ReadinessCheck {
  if (info === null || !info.configPresent) return check({ ...base, status: "off", summary: "Checked once the instance is set up." });
  const lookup = codexApprovalLookupProblem(info);
  const native = info.native ?? null;
  if (native !== null) {
    // The host's native Codex setting is stale: a warning while OpenBots found one itself, an
    // error naming the setting when it found none.
    const verified = info.verified.state === "verified";
    return check({
      ...base,
      status: native.found ? "warning" : "error",
      summary: native.found ? `${native.note}${verified ? "." : ": Allow once only until its offline checks pass."}` : `${native.note}. Allow once only until then.`,
      hint: native.found
        ? `OpenBots found it by itself and never edits your settings: point ${native.setting} in config/host.env at it when you can.${verified ? "" : " Then run this in your OpenBots folder (about a minute, offline), then Re-check."}`
        : `Set ${native.setting} in config/host.env to the Codex binary installed now (OpenBots never edits that file), then Re-check.`,
      commands: native.found && !verified ? [verifyCommand(info)] : [],
    });
  }
  if (info.verified.state !== "verified") {
    return check({
      ...base,
      status: "warning",
      summary:
        info.verified.state === "changed"
          ? "Allow once only: Codex changed since its offline checks passed."
          : "Allow once only: Codex's offline checks haven't passed on this computer yet.",
      hint: "Run this in your OpenBots folder (about a minute, offline: no model calls), then Re-check. Command cards then offer Allow this session too.",
      commands: [verifyCommand(info)],
    });
  }
  if (lookup !== null) return check({ ...base, status: "warning", summary: "Some Codex approvals could only be denied: OpenBots couldn't read the call." });
  return check({ ...base, status: "ok", summary: "Each card is checked before you can allow it: commands in the sandbox, file changes outside the persona." });
}

/** Warnings from the launcher's codex-bots report: planted Bot folders, failed lookups, other problems. */
export function codexReadinessWarnings(input: CodexReadinessInput): ReadonlyArray<ReadinessWarning> {
  if (input.probe.state !== "ok") return [];
  const info = input.probe.info;
  const out: ReadinessWarning[] = [];
  if (info.codexConfigInFolder.length > 0) {
    out.push({
      id: "codex-config-in-folder",
      severity: "error",
      title: `${info.codexConfigInFolder.length === 1 ? "A Bot folder holds" : `${info.codexConfigInFolder.length} Bot folders hold`} files Codex would load`,
      detail: "Codex loads a Bot folder's .codex/ (config, rules that run commands outside the sandbox, hooks), .agents/ and AGENTS.override.md by itself. Those Bots can't run on Codex until the files are removed.",
      items: info.codexConfigInFolder.map((entry) => `${entry.folder}: ${entry.names.join(", ")}`),
      permanent: false,
    });
  }
  const native = info.native ?? null;
  if (info.configPresent && native !== null) {
    out.push({
      id: "codex-native",
      severity: native.found ? "warning" : "error",
      title: native.note,
      detail: native.found
        ? `OpenBots uses the newest Codex it found, since the one ${native.setting} names is gone; it never edits config/host.env.${info.verified.state === "verified" ? "" : ` Until ${verifyCommand(info)} passes on it, Codex Bots' command cards offer Allow once only.`}`
        : `No Codex binary was found in its place, so Codex Bots' command cards offer Allow once only. Set ${native.setting} in config/host.env to the Codex installed now.`,
      items: [],
      permanent: false,
    });
  } else if (info.configPresent && info.verified.state !== "verified") {
    out.push({
      id: "codex-verify",
      severity: "warning",
      title: info.verified.state === "changed" ? "Codex changed since its offline checks passed" : "Codex's offline checks haven't passed here yet",
      detail: `${info.verified.reason ?? "The installed Codex is not the one the offline checks last passed on."} Until ${verifyCommand(info)} passes on it, Codex Bots' command cards offer Allow once only (no Allow this session).`,
      items: [],
      permanent: false,
    });
  }
  // The raw server UI can answer a Codex Bot's approvals past OpenBots' gate (docs/hld/codex-bots.md
  // R1). The product has no way into it (the server is an internal abstraction, PLAN.md), so no
  // notice here: the FAQ (docs/guide/faq.md) says it exists and what approving there skips.
  const lookup = codexApprovalLookupProblem(info);
  if (lookup !== null) out.push({ id: "codex-approval-lookup", severity: "warning", title: "Codex approvals could only be denied", detail: lookup, items: [], permanent: false });
  const other = info.problems.filter((problem) => !/codex_config_in_folder/.test(problem));
  if (other.length > 0) out.push({ id: "codex-bots-problems", severity: "info", title: "codex-bots notes from the launcher", detail: "What the last ensure of CODEX_HOME reported.", items: other, permanent: false });
  return out;
}

const CODEX_RUN_BLOCKERS = ["codex-sandbox", "codex-bots-instance", "codex-bots-login"];

/** What stops every Codex Bot's sessions right now (sandbox first), or null. */
export function codexRunBlocker(checks: ReadonlyArray<ReadinessCheck>): RunBlocker | null {
  const blocked = CODEX_RUN_BLOCKERS.map((id) => checks.find((item) => item.id === id && (item.status === "error" || item.status === "todo"))).find((item) => item !== undefined);
  if (!blocked) return null;
  const see = `See Settings › ${blocked.id === "codex-sandbox" ? "Models and usage › Codex" : "Models and usage"}.`;
  const words = blockerWords(blocked, see);
  return { checkId: blocked.id, title: blocked.title, ...words, ...(blocked.title === CODEX_CANT_START ? { alone: `${CODEX_CANT_START}. ${see}` } : {}), action: blocked.action, since: null };
}

/** Why one Codex Bot (by its folder) cannot run, or null: its folder holds config Codex would load. */
export function codexBotBlocker(info: Pick<CodexBotsInfo, "codexConfigInFolder"> | null, folder: string | null): RunBlocker | null {
  if (info === null || folder === null) return null;
  const entry = info.codexConfigInFolder.find((candidate) => candidate.folder === folder);
  if (!entry) return null;
  return {
    checkId: "codex-config-in-folder",
    title: "Codex config in this Bot's folder",
    message: `This Bot's folder holds ${entry.names.join(", ")}, which Codex would load (config, rules, hooks or instructions). Remove ${entry.names.length === 1 ? "it" : "them"} to run this Bot on Codex.`,
    action: null,
    since: null,
  };
}
