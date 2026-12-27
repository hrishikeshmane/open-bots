// What keeps Bots from working, for the top of `openbots status` (QA v0.4: it buried a red sandbox,
// a missing sign-in and a crashing Executor under ports and paths). From local facts only, so
// status stays fast and needs no server session:
//   sandbox  the same trial the Bots' readiness runs (bwrap sandboxes, socat relays; macOS: Seatbelt
//            sandboxes), unless the owner made the sandbox optional
//   sign-in  the server's own last probe (its status cache, what the web app shows) doesn't say
//            signed in, the owner's Claude Code login store (sandbox.mjs ownerLoginStore: the Bots
//            sign in with it) has no login file and no cloud, API-key or token sign-in
//            is set for the service (Bedrock, Vertex, ANTHROPIC_API_KEY, CLAUDE_CODE_OAUTH_TOKEN) or
//            in the bots settings.json (`apiKeyHelper`, or its `env`). macOS keeps the login in the
//            keychain: not judged there; nor on a dev stack (the fake agent);
//            or a turn of the Bots' ended with Claude refusing the sign-in since they last signed
//            in and since the last turn that worked (signInRefusal.mjs; a dev stack too)
//   bots-off the server's settings have the Bots' instance turned off (`enabled: false`): set up,
//            but nothing runs; `openbots setup` turns it back on; not on a dev stack (off unless
//            --with-claude, by design)
//   apps     a managed Executor this computer can't run, or one that keeps crashing (executorCli.mjs)
//   codex    the Codex that Codex Bots run is too old for them (codexFloor.mjs): every Codex Bot's
//            turn would fail, so it is said here instead of nothing (the version the last ensure read)
//   lock-down every Bot is stopped from using tools: there are more Bots than OpenBots can keep apart
//            (the last ensure wrote the lock-down, botsSettingsState.mjs settingsSize); the app says the same
//   set-aside the server's settings were cut off (a full disk, a crash mid-write), so a start kept
//            them as `settings.json.cut-<time>` and went on with defaults (setAside.mjs): said until
//            the person deletes that file, since under the service the start's notice went only to the log
import * as fs from "node:fs";
import * as path from "node:path";

import { readOptions, readState, SETTINGS_FILE, settingsSizeOf } from "./control/botsSettingsState.mjs";
import { codexBotsStopped, codexBotsTooOld } from "./control/codexBotsConfig.mjs";
import { CODEX_UPDATE_HINT, codexTooOldWords } from "./control/codexFloor.mjs";
import { controlPaths } from "./control/config.mjs";
import { botsSandboxSupport, botTmpTooLong, NESTED_USERNS_LINE, nestedUsernsRefused, oldClaudeBwrap, ownerLoginStore } from "./control/sandbox.mjs";
import { managedExecutorTrouble } from "./executorCli.mjs";
import { MAC_DEV_TOOLS_MISSING, macDeveloperTools } from "./macDevTools.mjs";
import { homeShort } from "./paths.mjs";
import { setAsideFiles } from "./setAside.mjs";
import { currentSignInRefusal } from "./control/signInRefusal.mjs";
import { readServiceEnv } from "./serviceEnv.mjs";
import { readT3Settings } from "./t3Settings.mjs";

/**
 * What `status` says while the Bots aren't signed in: they use the owner's own Claude Code sign-in.
 * The app's first screen does it (it installs Claude Code first when it's missing, which a new
 * install's is: a bare "run `claude`" named a command that isn't there).
 */
export const SIGN_IN_BLOCKER = "the Bots aren't signed in to Claude yet: `openbots open`, and its first screen signs you in (it installs Claude Code first if it's missing)";

/**
 * What `status` says when there is a login file and the server's own probe, newer than it, says not
 * signed in. The file is never read, and it can be there without a Claude sign-in ever (Claude Code
 * keeps its MCP servers' sign-ins in it too): so neither "yet" nor "has ended".
 */
export const NOT_SIGNED_IN_BLOCKER = "the Bots aren't signed in to Claude: `openbots open`, and its first screen signs you in";

/**
 * What `status` says when a turn since the last sign-in ended with Claude refusing it
 * (signInRefusal.mjs; the probe still says signed in then).
 */
export const SIGN_IN_ENDED_BLOCKER = "the Bots' Claude sign-in has ended (Claude no longer accepts it): `openbots open`, and its first screen signs you in again";

/** What `status` says while every Bot is locked down: the app's words (bot-kit capacity.ts LOCKED_DOWN_SUMMARY and HINT). */
export const LOCKED_DOWN_BLOCKER = "the Bots can't use their tools: there are more Bots than OpenBots can keep safely apart on this computer. Delete Bots or group chats you no longer use (in the app); they work again by themselves once there are few enough";

/** A cloud, API-key or token sign-in the Bots inherit: no login file is needed for it. */
const INHERITED_SIGN_IN = Object.freeze(["CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"]);

/** The bots settings.json signs the Bots in itself: an `apiKeyHelper`, or its `env` sets one of the above. */
function settingsSignIn(claudeBotsDir) {
  try {
    const settings = JSON.parse(fs.readFileSync(path.join(claudeBotsDir, SETTINGS_FILE), "utf8"));
    if (typeof settings?.apiKeyHelper === "string" && settings.apiKeyHelper.trim() !== "") return true;
    const env = settings?.env !== null && typeof settings?.env === "object" ? settings.env : {};
    return INHERITED_SIGN_IN.some((name) => typeof env[name] === "string" && env[name] !== "");
  } catch {
    return false;
  }
}

/**
 * The server's own last answer on the Bots' sign-in: "authenticated", "unauthenticated" or null (no
 * probe recorded, or "unknown"). The server keeps each instance's last probe in `<t3Home>/caches/<id>.json`.
 */
export function serverBotsAuth(layout) {
  // The settings files' guarded read (t3Settings.mjs): never follows a link, never blocks on a FIFO, capped.
  const cached = readT3Settings(path.join(layout.t3Home, "caches", "claude-bots.json"));
  if (cached?.instanceId !== "claude-bots" || cached?.driver !== "claudeAgent") return null;
  const status = cached?.auth?.status;
  return status === "authenticated" || status === "unauthenticated" ? status : null;
}

/** The server's last probe of the Bots' sign-in (its cache file) is newer than `file`. */
function probedAfter(layout, file) {
  try {
    return fs.lstatSync(path.join(layout.t3Home, "caches", "claude-bots.json")).mtimeMs > fs.statSync(file).mtimeMs;
  } catch {
    return false;
  }
}

/** The server's settings have the Bots' instance (`claude-bots`, or `id`) and it is turned off. */
export function botsTurnedOff(layout, id = "claude-bots") {
  const instance = readT3Settings(path.join(layout.t3Home, "userdata", "settings.json"))?.providerInstances?.[id];
  return instance !== null && typeof instance === "object" && instance.enabled === false;
}

/**
 * `[{ id: "sandbox" | "sign-in" | "bots-off" | "lock-down" | "apps" | "codex" | "set-aside", text }]`, most basic first; empty when nothing local blocks.
 * `sandbox`, `executorTrouble`, `serviceEnv`, `codexTooOld` and `codexStopped` are for tests.
 */
export function statusBlockers(layout, { env = process.env, platform = process.platform, sandbox, executorTrouble = managedExecutorTrouble, serviceEnv, codexTooOld = codexBotsTooOld, codexStopped = codexBotsStopped, devTools = macDeveloperTools } = {}) {
  const paths = controlPaths(layout);
  const blockers = [];
  const optional = (() => {
    try {
      return readOptions(paths.controlDir).sandbox === "optional";
    } catch {
      return false;
    }
  })();
  if (!optional) {
    const support = sandbox ?? botsSandboxSupport(paths, { env, platform });
    const tooLong = sandbox === undefined ? botTmpTooLong(paths.botTmpDir, { dev: paths.dev === true, platform, uid: paths.uid }) : null;
    const fix = platform === "darwin" ? "`openbots setup` says what to do" : "`openbots tools install` or `openbots setup`";
    if (tooLong !== null) blockers.push({ id: "sandbox", text: `the sandbox isn't ready: ${tooLong}` });
    else if (!support.available && support.fix?.id === "root-copy") blockers.push({ id: "sandbox", text: `Bots can't run commands yet: ${support.fix.why}. Run \`${support.fix.command}\` once (it puts OpenBots' own copy ahead of it and changes nothing else), then \`openbots setup\`` });
    else if (!support.available && !support.fix && oldClaudeBwrap(support)) blockers.push({ id: "sandbox", text: `Bots can't run commands yet: ${oldClaudeBwrap(support)}` });
    else if (nestedUsernsRefused(support)) blockers.push({ id: "sandbox", text: `the sandbox isn't ready: every command a Bot runs would fail here. ${NESTED_USERNS_LINE}` });
    else if (!support.available && support.fix) blockers.push({ id: "sandbox", text: `the sandbox isn't ready: this computer's AppArmor blocks it. Run \`${support.fix.command}\` once (it lets only OpenBots' own sandbox tool through), then \`openbots setup\`` });
    else if (support.timedOut === true) blockers.push({ id: "sandbox", text: "Bots' commands weren't checked in time (this computer may be busy): `openbots setup` checks again" });
    else if (!support.available) blockers.push({ id: "sandbox", text: `the sandbox isn't ready (${support.missing.join(", ")}): ${fix}` });
  }
  // A Mac without Apple's command line tools: a Bot's git and python3 fail (macDevTools.mjs).
  if (platform === "darwin" && devTools({ platform }).state === "missing") blockers.push({ id: "mac-tools", text: MAC_DEV_TOOLS_MISSING });
  // A dev stack runs the fake agent unless asked: no sign-in to need. The server's own probe saying
  // signed in settles it (a Bedrock login through a `claude` wrapper has no file to see, QA MVP).
  const saved = serviceEnv !== undefined ? serviceEnv : (() => {
    try {
      return readServiceEnv(layout) ?? {};
    } catch {
      return {};
    }
  })();
  if (platform !== "darwin" && !layout.dev) {
    const inherited = INHERITED_SIGN_IN.some((name) => Boolean(env[name]) || Boolean(saved[name]));
    const serverAuth = serverBotsAuth(layout);
    const loginFile = path.join(ownerLoginStore({ env: { ...saved, ...env }, home: layout.userHome, platform }), ".credentials.json");
    if (!fs.existsSync(paths.claudeBotsDir)) blockers.push({ id: "sign-in", text: "the Bots aren't set up yet: `openbots setup`" });
    else if (!inherited && serverAuth !== "authenticated" && !settingsSignIn(paths.claudeBotsDir)) {
      if (!fs.existsSync(loginFile)) blockers.push({ id: "sign-in", text: SIGN_IN_BLOCKER });
      // A login file the server's probe refused after it was written: a sign-in since then is newer than the probe.
      else if (serverAuth === "unauthenticated" && probedAfter(layout, loginFile)) blockers.push({ id: "sign-in", text: NOT_SIGNED_IN_BLOCKER });
    }
  }
  // A turn Claude ended because it refused the sign-in (signInRefusal.mjs), newer than the login and
  // than any turn that worked since: the probe above still says signed in. A dev stack too: only a
  // real claude-bots turn records one.
  if (!blockers.some((blocker) => blocker.id === "sign-in") && currentSignInRefusal(paths, { env: { ...saved, ...env }, home: layout.userHome, platform }) !== null) {
    blockers.push({ id: "sign-in", text: SIGN_IN_ENDED_BLOCKER });
  }
  // Set up, but the server has them off: nothing runs (QA v0.5). A dev stack keeps them off unless --with-claude.
  if (!layout.dev && fs.existsSync(paths.claudeBotsDir) && botsTurnedOff(layout)) blockers.push({ id: "bots-off", text: "the Bots are turned off on the server: `openbots setup` turns them on" });
  // Every Bot locked down (no tools): the last ensure wrote the lock-down. Read only; an unreadable state says nothing.
  try {
    if (settingsSizeOf(readState(paths.controlDir))?.locked === true) blockers.push({ id: "lock-down", text: LOCKED_DOWN_BLOCKER });
  } catch {
    // no state to read
  }
  const apps = executorTrouble(layout);
  if (apps) blockers.push({ id: "apps", text: apps });
  const ofCodex = (read) => {
    try {
      return read(paths);
    } catch {
      return null;
    }
  };
  const oldCodex = ofCodex(codexTooOld);
  // Not where codex-bots is turned off (a dev launcher without --with-codex): no Codex Bot runs there.
  if (oldCodex && !botsTurnedOff(layout, "codex-bots")) blockers.push({ id: "codex", text: `${codexTooOldWords(oldCodex)}, so Codex Bots can't reply: ${CODEX_UPDATE_HINT}, then \`openbots setup\`` });
  const stoppedCodex = ofCodex(codexStopped);
  if (stoppedCodex && !botsTurnedOff(layout, "codex-bots")) blockers.push({ id: "codex", text: `Codex Bots are stopped: ${stoppedCodex}` });
  for (const { file } of setAsideFiles([paths.t3SettingsFile])) {
    blockers.push({ id: "set-aside", text: `the server's settings were cut off, so OpenBots kept them as ${homeShort(file, layout.userHome)} and started on its defaults: set your Bots up again in the app, copy back anything else you need from that file, then delete it` });
  }
  return blockers;
}
