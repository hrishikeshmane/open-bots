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

import { CODEX_BOTS_INSTANCE_ID, UNSANDBOXED_CONNECTORS_WARNING, type BotsProviderInfo } from "../control/index.ts";
import { SAFETY_CHECK_IDS } from "./safetyChecks.ts";
import { NTFY_HONEST_COPY } from "../notify/config.ts";
import { modelUnavailableHere } from "../prefs/index.ts";
import { check, type ReadinessCheck, type ReadinessInput, type ReadinessReport, type ReadinessWarning } from "./reportTypes.ts";
import { mcpWarnings, planWarning, plural, settingsWarnings } from "./warnings.ts";
import { serverLinksCheck } from "./serverLinks.ts";
import { setAsideCheck } from "./setAside.ts";
import { mcpServerLabel } from "./mcpOptIns.ts";
import { NESTED_USERNS_GUIDE, NESTED_USERNS_MARK, OLD_BWRAP_MARK, SANDBOX_APPARMOR_SUMMARY, SANDBOX_FOLDER_TOO_LONG_SUMMARY, SANDBOX_NESTED_USERNS_SUMMARY, SANDBOX_OLD_BWRAP_SUMMARY, SANDBOX_TIMED_OUT_SUMMARY, SANDBOX_UNREAD_BWRAP_SUMMARY, UNREAD_BWRAP_MARK } from "./runBlocker.ts";
import { LOCKED_DOWN_HINT, LOCKED_DOWN_SUMMARY } from "../bots/capacity.ts";

// ---------------------------------------------------------------- checklist

/** Something is still loading: the only time a check may show a spinner. */
const connecting = (input: ReadinessInput) => input.connection.state === "connecting" || input.connection.state === "syncing";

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
        // Start first, as the hint and the app's notice say (`status` says why when it's running).
        commands: [`${input.cli} start`, `${input.cli} status`],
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

/**
 * The answer about the Bots' Claude would be a guess: the server hasn't said its providers yet (the
 * Bots' status is then the empty default), or the Bots aren't set up and on while the launcher's own
 * report, which can say that is on purpose (a dev launcher without --with-claude), is still coming.
 * A guess that "needs you" opens Settings' Claude row for good and flashes "Not set up", so it waits.
 */
const botsNotKnownYet = (input: ReadinessInput, info: BotsProviderInfo | null): boolean =>
  input.providers === null || (info === null && input.control.state === "checking" && (!input.bots.configured || !input.bots.enabled));

function botsInstanceCheck(input: ReadinessInput, info: BotsProviderInfo | null): ReadinessCheck {
  const { bots } = input;
  const base = { id: "bots-instance", group: "bots" as const, title: "Bots setup", blocking: true };
  if (input.connection.state !== "connected") return check({ ...base, status: connecting(input) ? "pending" : "off", summary: "Known once connected." });
  if (botsNotKnownYet(input, info)) return check({ ...base, status: "pending", summary: "Checking…" });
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
      // A person's words: no instance id and no folder path in what Settings shows.
      summary: `Their Claude settings: ${dropped > 0 ? `${plural(dropped, "key")} dropped permanently` : plural(issues.length, "problem")}`,
      hint: "The launcher keeps the policy valid; a dropped key stays dropped until you restore a valid value by hand.",
    });
  }
  return check({ ...base, status: "ok", summary: "Ready, with Claude settings of their own." });
}

/** The Bots login check's words while Claude refuses the sign-in it still has (`BotsProviderInfo.signInRefused`). */
export const SIGN_IN_REFUSED_SUMMARY = "Claude refused your Bots' sign-in.";
export const SIGN_IN_REFUSED_HINT = "Sign in again: Settings › Models and usage › Claude.";

function botsLoginCheck(input: ReadinessInput, info: BotsProviderInfo | null): ReadinessCheck {
  const { bots } = input;
  const base = { id: "bots-login", group: "bots" as const, title: "Bots login", blocking: true };
  const login = info?.loginCommand ? [info.loginCommand, "/login"] : [];
  if (input.connection.state !== "connected") return check({ ...base, status: connecting(input) ? "pending" : "off", summary: "Known once connected." });
  if (botsNotKnownYet(input, info)) return check({ ...base, status: "pending", summary: "Checking…" });
  if (info?.devWithClaude === false && (!bots.configured || !bots.enabled)) return check({ ...base, status: "off", summary: "Checked once the launcher runs with --with-claude (real Claude is off in this dev launcher)." });
  if (!bots.configured) return check({ ...base, status: "off", summary: "Checked once the Bots are set up." });
  // A turn ended with Claude refusing the sign-in since it was made (the launcher remembers it,
  // signInRefusal.mjs): T3's probe still reads the login file and says signed in. Settings' Claude
  // row signs in again.
  if (bots.authenticated && info?.signInRefused) return check({ ...base, status: "error", summary: SIGN_IN_REFUSED_SUMMARY, hint: SIGN_IN_REFUSED_HINT, action: "sign-in-again" });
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
      // Connect Claude first (it installs Claude Code too); the terminal way names the command the
      // launcher found (`commands`), never a bare `claude` that may not be on PATH.
      hint: `Use Connect Claude, or sign in to your own Claude Code once in a terminal: run the command below, then type /login. ${info?.bedrock === true ? "An API key or inherited Amazon Bedrock count too." : "An API key counts too."}`,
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
  // The Bots' safety settings would be larger than Claude reads: the launcher wrote the lock-down (no tools).
  if (info?.settingsLimit?.locked === true) {
    return check({ ...base, status: "error", action: null, blocking: true, summary: LOCKED_DOWN_SUMMARY, hint: LOCKED_DOWN_HINT });
  }
  const missing = info?.sandbox.missing.join(", ") ?? "";
  const warnings = info?.sandbox.warnings ?? [];
  // The launcher says this (sandbox.mjs BWRAP_FLAW_MESSAGE) for a recorded bwrap older than 0.12.0.
  const flawed = (info?.sandbox.missing ?? []).some((entry) => /known flaw/i.test(entry));
  const seatbelt = seatbeltFailed(info);
  // The launcher's botTmpTooLong line (sandbox.mjs): the folder's path is too long for the sandbox's
  // sockets (Linux) or Claude's temp folder (macOS), and it names the setting to change.
  const nested = [...(info?.sandbox.missing ?? []), ...warnings].some((entry) => entry.includes(NESTED_USERNS_MARK));
  const onlyNested = nested && (info?.sandbox.missing ?? []).every((entry) => entry.includes(NESTED_USERNS_MARK));
  // The launcher's oldClaudeBwrapProblem: the bwrap Claude Code would run is one OpenBots does not take.
  const oldBwrap = (info?.sandbox.missing ?? []).find((entry) => entry.includes(OLD_BWRAP_MARK)) ?? null;
  const nestedHint = `Claude Code runs each command through a stage of its own inside the sandbox that needs a user namespace with capabilities, and this computer's AppArmor withholds them, so every command fails. Nothing runs unsandboxed. What works and what doesn't: ${NESTED_USERNS_GUIDE}.`;
  const tooLong = (info?.sandbox.missing ?? []).find((entry) => /\bis too long for (?:the sandbox's sockets|Claude's sandbox)\b/u.test(entry)) ?? null;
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
      if (nested) {
        // Claude Code refuses every command itself here: said, without stopping Bots that still answer and use their apps.
        return check({ ...base, status: "warning", action: null, summary: SANDBOX_NESTED_USERNS_SUMMARY, hint: `${nestedHint} ${warnings.join(" ")}` });
      }
      if (warnings.length > 0) {
        // The recorded bwrap is older than 0.12.0 and left out; this computer's own, new enough, runs the commands: said, nothing is stopped.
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
      if (tooLong !== null) {
        // No tool fixes a path: installing them again can't help (the page used to offer `tools install`).
        const setting = /\((OPEN_BOTS_[A-Z_]+)\)\s*$/u.exec(tooLong)?.[1] ?? "OPEN_BOTS_HOME";
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: SANDBOX_FOLDER_TOO_LONG_SUMMARY,
          hint: `Set ${setting} to a shorter folder in your home, then run \`${cli} setup\` again. ${tooLong}`,
        });
      }
      // What blocks first, each with its step; the refused stage only when it is all that is left
      // (the same order as setup, status and `tools status`: sandbox.mjs nestedUsernsRefused).
      if (oldBwrap !== null && info?.sandbox.fix?.id !== "apparmor") {
        const step = info?.sandbox.fix ?? null;
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: oldBwrap.includes(UNREAD_BWRAP_MARK) ? SANDBOX_UNREAD_BWRAP_SUMMARY : SANDBOX_OLD_BWRAP_SUMMARY,
          hint:
            step === null
              ? `Update this computer's bubblewrap package to 0.12.0 or newer, or remove it so OpenBots' own build runs, then run \`${cli} setup\`. ${missing}`
              : `Run this once on the computer your Bots live on. It puts OpenBots' own pinned sandbox tool ahead of that one and changes nothing else. This moves on by itself after \`${cli} setup\`. To undo it: ${step.undo}`,
          commands: step === null ? [] : [step.command, `${cli} setup`],
        });
      }
      if (flawed) {
        // The launcher's recorded bwrap is older than 0.12.0, so it is off the Bots' PATH. With no other
        // one Claude Code refuses to start; with one that is no better it starts and may run no command.
        const none = (info?.sandbox.missing ?? []).includes("bwrap");
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: missing.includes(UNREAD_BWRAP_MARK) ? "Bots can't run commands: your sandbox tool doesn't say its version, so it may have a known flaw (CVE-2026-87766)." : `Bots can't ${none ? "start" : "run commands"}: your sandbox tool has a known flaw (bubblewrap older than 0.12.0, CVE-2026-87766).`,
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
      if (info?.sandbox.timedOut === true) {
        // Not a missing tool: the check didn't finish. Setup checks again (and puts the tools in place).
        return check({ ...base, status: "error", blocking: true, summary: SANDBOX_TIMED_OUT_SUMMARY, hint: "This computer may be busy; nothing is known to be missing. Run this on the computer your Bots live on; this moves on by itself once the check passes.", commands: [`${cli} setup`] });
      }
      if (onlyNested) {
        // Claude Code's seccomp stage is refused inside the sandbox: no tool or step of OpenBots' fixes it.
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: SANDBOX_NESTED_USERNS_SUMMARY,
          hint: `${nestedHint} ${missing}`,
          commands: [],
        });
      }
      if (seatbelt) {
        return check({
          ...base,
          status: "error",
          blocking: true,
          summary: `Bots can't run commands: macOS's sandbox failed its check (${missing}).`,
          hint: "OpenBots may be running inside another sandbox. Start it from a plain Terminal or its service; this moves on by itself once the check passes.",
        });
      }
      return check({
        ...base,
        status: "error",
        blocking: true,
        // Under 25 words with the command to copy (QA v0.4 design note: it was 70); the guide has the rest.
        // Claude Code refuses to start only where a tool is absent; with one that doesn't work it starts and each command fails.
        summary: (info?.sandbox.missing ?? []).some((entry) => entry === "bwrap" || entry === "socat") ? `Bots can't start: the sandbox needs ${missing}.` : `Bots can't run commands: the sandbox isn't ready (${missing}).`,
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
        } ${seatbelt ? "Start OpenBots outside any other sandbox to sandbox again." : info?.sandbox.timedOut === true ? `The check took too long: run \`${cli} setup\` to check again.` : "Install the missing tools to sandbox again."}`,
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
  // A start gets apps ready in the background: not answering yet is no fault to look at.
  if (!status.reachable && status.turnOn?.state === "starting") return check({ ...base, status: "pending", summary: "Getting ready…" });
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
    const reason = escapes.length > 0 ? "the sandbox has exceptions" : optionalOnly ? "the sandbox is not required" : info.sandbox.required ? "the sandbox isn't ready" : "Bash runs without the sandbox";
    const remedy =
      escapes.length > 0
        ? `Remove ${escapes.join(", ")} from the bots settings.json (they run commands outside the sandbox)`
        : optionalOnly
          ? "Set the sandbox back to required (Settings › Computer › Sandbox and tools)"
          : seatbeltFailed(info)
            ? "Start OpenBots from a plain Terminal or its service, where macOS's sandbox passes its check"
            : info.sandbox.missing.every((entry) => entry === "bwrap" || entry === "socat")
              ? `Install ${info.sandbox.missing.join(" and ") || "bubblewrap and socat"} on the computer your Bots live on`
              : "Do what the Sandbox row says (Settings › Computer › Sandbox and tools)";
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

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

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

export { connectionHealth, controlFailure, humanizeConnectionError, humanizePairingError, type ConnectionHealth, type ConnectionHealthState, type ControlProbe } from "./connection.ts";
export type { CheckStatus, ExecutorProbe, PushProbe, ReadinessAction, ReadinessCheck, ReadinessInput, ReadinessReport, ReadinessWarning } from "./reportTypes.ts";
export { mcpWarnings, planWarning, settingsWarnings } from "./warnings.ts";
export { serverLinksHomeNotice, SERVER_LINKS_HOME_AFTER, SERVER_LINKS_PIN_FAILING_HOME_MS } from "./serverLinks.ts";
export { ALWAYS_ALLOWED_MCP_SERVERS, mcpServerLabel, parseMcpServerNames, reviewOptIns, type OptInReview } from "./mcpOptIns.ts";
export { botRunBlocker, firstSentence, isRefusedBwrapSummary, SANDBOX_APPARMOR_SUMMARY, SANDBOX_FOLDER_TOO_LONG_SUMMARY, SANDBOX_NESTED_USERNS_SUMMARY, SANDBOX_OLD_BWRAP_SUMMARY, SANDBOX_TIMED_OUT_SUMMARY, SANDBOX_TOOLS_STATUS, SANDBOX_UNREAD_BWRAP_SUMMARY } from "./runBlocker.ts";
export { SAFETY_CHECK_IDS } from "./safetyChecks.ts";
export { explainRunFailure, matchesBlocker, trackBlockerSince, type RunBlocker } from "./runFailure.ts";
export { CODEX_VERIFY_COMMAND, CODEX_WRAPPER_GUIDE, codexBotBlocker, codexReadinessChecks, codexReadinessWarnings, codexRunBlocker, codexWarningsOf, type CodexReadinessInput } from "./codex.ts";
export { builtinProviderChecks, claudeLoginLabel, codexLoginLabel, isProviderCheck, providerRows, providersLine, USAGE_NOT_REPORTED, type ProviderDot, type ProviderRow, type ProviderRowAction, type ProviderRowId } from "./providers.ts";
export { botsClaudeNeed, openBotStartBlock, OPENBOT_START_LINES, type BotsClaudeNeed, type OpenBotStartBlock, type OpenBotStartInput } from "./openBotStart.ts";
export { setupWizard, wizardTitle, SETUP_STEP_LINES, SETUP_STEP_TITLES, type SetupStep, type SetupStepId, type SetupStepState, type SetupWizard } from "./wizard.ts";
export { connectClaudeStep, downloadLine, setupScreen, type ConnectClaudeStep, type SetupScreen } from "./setupScreen.ts";
