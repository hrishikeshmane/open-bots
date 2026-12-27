// `openbots setup` (docs/design/install-v04.md §3.2, §3.4; the takeover's install-ux unit): one
// command, no question on a healthy computer, a few calm lines. Each step checks before it changes
// anything, so running it again repairs instead of duplicating, and a second run that changes
// nothing says so in one line. `--check` only reports, every row; `--verbose` prints every row too.
// It never runs sudo and never installs a phone URL or a provider CLI by itself. The always-on
// service is installed by default on a real install (`serviceChoice`, `defaultServiceRefusal`),
// with no question and nothing stopped; `--no-service` opts out and Settings turns it off.
//
// Reused from T3 as they are: the pinned server, its CLI for the setup's short session, and its provider
// probe (through the adapter's script client: `providers`, `refreshProvider`, and the instance
// upsert T3 validates). The owner's Claude Code and Codex are found, never installed here: the web
// app's first screen installs Claude Code into OpenBots' own folder and signs the Bots in
// (providerInstall.mjs, control/claudeSignIn.mjs), and the launcher picks both up while it runs
// (control/providerPickup.mjs).
//
//   1. This computer, the ports (first: a taken one stops setup before any download), the installed
//      copy (install.mjs) and the command, the server (the pinned release archive: downloaded once
//      with a live line, or --server-archive; runtime.mjs installServerRuntime)
//   2. The sandbox: the existing bwrap/socat trial, else OpenBots' own pinned copies from the
//      package (no question, no sudo). macOS: the Seatbelt trial only (nothing to install)
//   3. Claude Code and Codex found, the provider variables a service keeps (service.env), the server
//      started, the Bots' config dir and instance set up, whether the sign-in already reaches them
//  3b. Connected apps: on by default (`appsStep`): the launcher gets Executor ready in the
//      background as it starts; `--no-apps` records "apps off" first
//   4. Always on: by default on a real install, quietly (`serviceChoice`); with `--service` or
//      `--cron` it asks what it may keep and hands over as `openbots service install` does
//      (serviceCli.mjs); `--no-service`, Settings' off, a dev stack or a test install: off;
//      `--service-later` (the desktop app): off for now, nothing recorded
//   5. Your phone: only with `--url tailscale` (remoteCli.mjs `phoneUrl`)
//   6. The ending: OpenBots opened in this computer's browser, signed in, on the first Bot
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { NO_DESKTOP, SSH_SESSION } from "./browser.mjs";
import { goingBack } from "./chatsCopy.mjs";
import { chatsReport } from "./chatsWords.mjs";
import { controlPaths, controlUrl, credentialHint, credentialLookingDirs } from "./control/config.mjs";
import { launcherConnection } from "./control/door.mjs";
import { compatLine, envExecutorPort, executorCompat, executorHostProblem, readAppsOff, readExecutorConfig, writeAppsOff } from "./control/executor.mjs";
import { freshFetch } from "./control/freshFetch.mjs";
import { botsSandboxSupport, botTmpTooLong, findOnPath, NESTED_USERNS_LINE, nestedUsernsRefused, noteSandboxCheck, oldClaudeBwrap, ownerProviderEnvironment, ranOutOfTime } from "./control/sandbox.mjs";
import { readControlToken } from "./control/token.mjs";
import { appPaths, currentVersion, defaultBinDir, installVersion, linkRuntime, newerVersion, onPath, pruneVersions, readInstall, runtimeNode, switchCurrent, writeInstall, writeShim } from "./install.mjs";
import { importKit, PACKAGED } from "./kit.mjs";
import { loadScriptClient } from "./limits/kit.mjs";
import { fitWidth, liveLine } from "./liveLine.mjs";
import { APP_DIR, REPO_ROOT, canonicalPath, isShebangScript, wrappedNativeBinary } from "./paths.mjs";
import { installServerRuntime, serverRuntimeStatus } from "./runtime.mjs";
import { offlineArchive } from "./serverFetch.mjs";
import { letSignalsIn, releaseSetupInterrupt, SETUP_STOPPED, setupStoppedLine } from "./setupInterrupt.mjs";
import { pathAdvice } from "./pathAdvice.mjs";
import { parseIssuedSession } from "./scriptToken.mjs";
import { readRemote, remoteState, remoteUrls } from "./remote/config.mjs";
import { ensureSandboxTools, UNSUPPORTED } from "./toolsCli.mjs";
import { findHeadlessShell, computerRunsHere } from "./computer/box.mjs";
import { BROWSER_FAILURES, browserDownloadSize, browserRelease, installBrowser } from "./computer/browserInstall.mjs";
import { anyComputerOn } from "./computer/enable.mjs";
import { CODEX_UPDATE_HINT, codexTooOld, codexTooOldWords } from "./control/codexFloor.mjs";
import { codexNativeNamed } from "./control/codexVerify.mjs";
import { nodeCommand } from "./env.mjs";
import { findProviderCliIn } from "./providerInstall.mjs";
import { wordOf } from "./statusWords.mjs";
import { setUpExecutor } from "./executorCli.mjs";
import { defaultServiceRefusal, detectKind, serviceWords } from "./service.mjs";
import { wslAlwaysOnWords, wslFoundText, wslRefusal } from "./wsl.mjs";
import { hostEnvFile, mergeServiceEnv, readServiceEnv, serviceEnvChanges, serviceEnvFile, servicePath, writeServiceEnv } from "./serviceEnv.mjs";
import { readOwnerProviderNames, withoutStaleProviderEnvironment } from "./control/sandboxProviderEnv.mjs";
import { MAC_DEV_TOOLS_MISSING, macDeveloperTools } from "./macDevTools.mjs";
import { serverBotsAuth } from "./statusBlockers.mjs";
import { readT3Settings } from "./t3Settings.mjs";

/** The CLIs the Bots run on, by command: what setup and `status` call them. */
export const PROVIDER_CLIS = Object.freeze({ claude: "Claude Code", codex: "Codex" });

/**
 * A provider CLI as setup looks for it: PATH, then the installers' dirs, then (with `root`, the
 * state dir) the folder the app's Connect Claude installs Claude Code into: the way the launcher
 * picks it up later (providerInstall.mjs findProviderCliIn).
 */
export const findProviderCli = (command, { pathValue = process.env.PATH ?? "", home = os.homedir(), root = null, installDirs } = {}) => findProviderCliIn(command, { root, pathValue, home, ...(installDirs ? { installDirs } : {}) });

/** The scopes of setup's short server session: register the Bots' instance and read its probe. */
export const SETUP_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate", "providers:manage"]);
export const SETUP_LABEL = "openbots-setup";
/** The Node the launcher needs (apps/openbots/package.json engines; the one version the docs state). */
export const MIN_NODE = "24.13.1";

/** Why this Node can't run OpenBots (too old), or null. Asked before anything is installed. */
export const nodeRefusal = (version = process.versions.node) => (newerVersion(MIN_NODE, version) ? `OpenBots needs Node ${MIN_NODE} or newer, and this is Node ${version}.` : null);

/** `/etc/os-release` as a record (`{}` when there is none). */
export function osRelease(text = (() => {
  try {
    return fs.readFileSync("/etc/os-release", "utf8");
  } catch {
    return "";
  }
})()) {
  const record = {};
  for (const line of text.split("\n")) {
    const match = /^([A-Z_]+)=("?)(.*)\2$/.exec(line.trim());
    if (match) record[match[1]] = match[3];
  }
  return record;
}

/**
 * The distro's packages for the sandbox, as one sudo command, or null where there are none
 * (Amazon Linux 2 has no bubblewrap package; docs/guide/sandbox-without-root.md covers it).
 */
export function sandboxPackagesCommand(release, has = (tool) => findOnPath(tool, process.env.PATH ?? "") !== null) {
  const ids = `${release.ID ?? ""} ${release.ID_LIKE ?? ""}`;
  if (release.ID === "amzn" && release.VERSION_ID === "2") return null;
  if (/\b(debian|ubuntu)\b/.test(ids) && has("apt-get")) return ["sudo", "apt-get", "install", "-y", "bubblewrap", "socat"];
  if (has("dnf")) return ["sudo", "dnf", "install", "-y", "bubblewrap", "socat"];
  if (/\b(suse|opensuse)\b/.test(ids) && has("zypper")) return ["sudo", "zypper", "--non-interactive", "install", "bubblewrap", "socat"];
  if (/\barch\b/.test(ids) && has("pacman")) return ["sudo", "pacman", "-S", "--noconfirm", "bubblewrap", "socat"];
  if (has("yum")) return ["sudo", "yum", "install", "-y", "bubblewrap", "socat"];
  return null;
}

export { newerVersion };

/**
 * Setup's "Bots' commands" line when the sandbox doesn't work after setup tried OpenBots' own
 * tools: the one step with sudo when that fixes it (sandbox.mjs sandboxFix; under AppArmor the distro's
 * packages don't help there: Ubuntu 24.04's bwrap is refused too, and lacks the CVE-2026-87766
 * fix), else the distro's packages, else OpenBots' own copies again (they say what fails), then the guide;
 * `prebuilt` false: there are none for this computer, so the guide alone. `full`: the reasons too (`--verbose`).
 */
export function sandboxSetupLine({ support, why = null, release = {}, full = false, has, prebuilt = true }) {
  // Nothing else blocks and Claude Code's own stage is refused inside the sandbox: no package or step of OpenBots' fixes it.
  if (nestedUsernsRefused(support)) return `can't run here: ${NESTED_USERNS_LINE}${full ? ` (${[...support.missing, ...(support.warnings ?? [])].join(", ")})` : ""}`;
  const detail = why ?? support.missing.join(", ");
  const old = oldClaudeBwrap(support);
  if (support.fix?.id === "root-copy") {
    return `can't run here yet: ${support.fix.why}. Run \`${support.fix.command}\` once (it puts OpenBots' own copy ahead of it and changes nothing else), then \`openbots setup\` again${full ? ` (undo: \`${support.fix.undo}\`; or ${old})` : ""}`;
  }
  if (support.fix) {
    return `can't run safely here yet: this computer's AppArmor blocks their sandbox. Run \`${support.fix.command}\` once (it lets only OpenBots' own sandbox tool through), then \`openbots setup\` again${full ? ` (${support.fix.why}; undo: \`${support.fix.undo}\`; ${detail})` : ""}`;
  }
  // The bwrap Claude Code runs is a distribution's OpenBots does not take, and no step is offered here:
  // only updating or removing it helps (after the AppArmor step above, the step's own copy runs instead).
  if (old) return `can't run safely here yet: ${old}, then \`openbots setup\` again`;
  if (support.timedOut === true || ranOutOfTime(why)) return `weren't checked in time (this computer may be busy): run \`openbots setup\` again${full ? ` (${detail})` : ""}`;
  const command = sandboxPackagesCommand(release, ...(has ? [has] : []));
  return `can't run safely here yet: ${command !== null ? `run \`${command.join(" ")}\`` : prebuilt ? `run \`openbots tools install\` (if it says they can't run here, see ${SANDBOX_GUIDE_URL})` : `see ${SANDBOX_GUIDE_URL}`}, then \`openbots setup\` again${full ? ` (${detail})` : ""}`;
}

/** The no-root sandbox guide, as an address a person can open (a repo path means nothing outside a checkout). */
export const SANDBOX_GUIDE_URL = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/sandbox-without-root.md";

/** Megabytes, as the download line says them. */
const megabytes = (bytes) => `${Math.max(1, Math.round(bytes / 1_048_576))} MB`;

/** The download line: "92 of 183 MB", or "92 MB" while the size isn't known. */
export const downloadWords = ({ received, total }) => (total ? `${megabytes(received).replace(" MB", "")} of ${megabytes(total)}` : megabytes(received));

/**
 * The one line about the CLIs the Bots run on: `{ mark, text }`. Found: its version, whether it is
 * signed in when the server already said so, and Codex beside it. Not found: that the first screen
 * installs it (the app's Connect Claude), never a command to go and find. `sandboxReady` false: the
 * server's "not signed in" is the sandbox talking (Claude won't start a session without it, and the
 * server reports that as a sign-in failure), so nothing is said about signing in.
 */
export function providerLine({ claudeVersion = null, claude = false, codex = false, signedIn: probed = null, sandboxReady = true }) {
  const signedIn = probed === false && !sandboxReady ? null : probed;
  if (!claude) return { mark: "-", text: `not on this computer yet${codex ? " (Codex is)" : ""}: the first screen installs it for you` };
  const found = `${claudeVersion ? `${claudeVersion} ` : ""}found${codex ? ", and Codex" : ""}`;
  if (signedIn === true) return { mark: "✓", text: `${found}, signed in` };
  if (signedIn === false) return { mark: "-", text: `${found}, not signed in yet: the first screen signs you in` };
  return { mark: "✓", text: found };
}

/**
 * Setup's Codex line when the Codex found is too old for Codex Bots (codexFloor.mjs): it refuses
 * the config OpenBots writes for them and every Codex Bot's turn would fail, so setup says so and
 * how to update it instead of counting it as found. Null when it is new enough or unknown.
 */
export function codexSetupNote(versionLine) {
  const old = codexTooOld(versionLine);
  return old === null ? null : `${codexTooOldWords(old)}: ${CODEX_UPDATE_HINT}, then run setup again. Claude Bots are not affected`;
}

/** Each CLI's own npm package, and the names its makers give its native binary (a version: its installer's, or a tool manager's file). */
const OWN_CLI = Object.freeze({
  codex: { npm: "@openai/codex", binary: /^(?:codex(?:-(?:x86_64|aarch64)-[a-z0-9_-]+)?|\d+(?:\.\d+)+)$/ },
  claude: { npm: "@anthropic-ai/claude-code", binary: /^(?:claude(?:\.exe)?|\d+(?:\.\d+)+)$/ },
});

/**
 * The script (links resolved) when `file` is the launcher the CLI's own npm package installs, else
 * null: a node script inside a package of that name whose package.json gives this very file as the
 * command. Told by the package, never by the file's or a folder's name: anything else in it, or a
 * script that only looks the same, is a wrapper.
 */
export function npmLauncher(command, file) {
  try {
    const script = fs.realpathSync(file);
    if (!/^#!\s*(?:\/usr\/bin\/env\s+)?(?:\S*\/)?node\s*$/u.test(fs.readFileSync(script, "utf8").slice(0, 200).split("\n")[0])) return null;
    for (let dir = path.dirname(script); dir !== path.dirname(dir); dir = path.dirname(dir)) {
      const manifest = path.join(dir, "package.json");
      if (!fs.existsSync(manifest)) continue;
      const { name, bin } = JSON.parse(fs.readFileSync(manifest, "utf8"));
      const target = typeof bin === "string" ? bin : bin?.[command];
      return name === OWN_CLI[command].npm && typeof target === "string" && fs.realpathSync(path.resolve(dir, target)) === script ? script : null;
    }
  } catch {
    // not to be read: a wrapper
  }
  return null;
}

/** Whether `file` may find what it runs through the person's home: a script, a tool manager's shim (a binary not named as the CLI's own), or a `codex` whose real binary the person named. */
function mayNeedTheirHome(command, file, env) {
  if (isShebangScript(file) || wrappedNativeBinary(file, command) !== null || (command === "codex" && codexNativeNamed(env))) return true;
  try {
    return !OWN_CLI[command].binary.test(path.basename(fs.realpathSync(file)));
  } catch {
    return true;
  }
}

/**
 * The first line `<cli> --version` prints, or null (`command`: "claude" or "codex"). The CLI itself,
 * native or as its npm package starts it, needs nothing of the person's to say its version, so it
 * gets an empty home that goes again: Codex writes in its home even for that. A wrapper keeps
 * theirs (mayNeedTheirHome), and OpenBots' own home isn't there yet.
 */
export function cliVersionLine(command, file, { env = process.env, run = spawnSync } = {}) {
  const script = command === "codex" && codexNativeNamed(env) ? null : npmLauncher(command, file);
  const theirs = script === null && mayNeedTheirHome(command, file, env);
  const scratch = theirs ? null : fs.mkdtempSync(path.join(os.tmpdir(), "openbots-version-"));
  try {
    const own = scratch === null ? env : { PATH: [path.dirname(file), "/usr/bin", "/bin"].join(path.delimiter), HOME: scratch, CODEX_HOME: scratch, CLAUDE_CONFIG_DIR: scratch, DISABLE_AUTOUPDATER: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" };
    // The npm launcher on this node: the empty environment's PATH may have none.
    const [program, args] = script === null ? [file, ["--version"]] : [nodeCommand(env), [script, "--version"]];
    const probed = run(program, args, { encoding: "utf8", timeout: 15_000, env: { ...own, ...(script !== null && process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {}) } });
    return probed.status === 0 ? (String(probed.stdout ?? "").trim().split("\n")[0] ?? null) : null;
  } finally {
    if (scratch !== null) fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** A busy port as one sentence (ports.mjs busyPortsMessage without its second sentence: the status word's line is the next step). */
export const busyPortSentence = (message) => String(message).replace(/\s*Pick free ports with .*$/su, "").trim();

/** Setup's closing line when it changed nothing (a second run, or `--check`). */
export function setupSummary({ check, changes, problems }) {
  if (check) return `Checked only: nothing changed.${problems > 0 ? ` ${problems === 1 ? "One thing needs" : `${problems} things need`} you (above).` : ""}`;
  if (changes.length > 0) return null;
  return problems === 0 ? "Already set up and running: nothing changed." : `Nothing changed. ${problems === 1 ? "One thing still needs" : `${problems} things still need`} you (above).`;
}

/** The first line of the `openbots` shim `npm run install-cli` writes (scripts/install-cli.mjs SHIM_MARKER; a test keeps them equal). */
export const INSTALL_CLI_SHIM_MARKER = "# openbots shim, written by `npm run install-cli`";

/**
 * Whether `binDir/openbots` is the shim `npm run install-cli` wrote for this checkout's launcher
 * (its marker, and the line naming `launcher`). Read guarded: a plain file of a few KB, never a link.
 */
export function checkoutShimInstalled(binDir, launcher = path.join(REPO_ROOT, "apps", "openbots", "bin", "openbots.mjs")) {
  const file = path.join(binDir, "openbots");
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.size > 16 * 1024) return false;
    const text = fs.readFileSync(file, "utf8");
    return text.includes(INSTALL_CLI_SHIM_MARKER) && text.includes(`# runs ${launcher};`);
  } catch {
    return false;
  }
}

/** The login user's name for the lingering command; a uid with no password entry (a container) has none, and setup must not fail on it. */
function loginUser() {
  try {
    return os.userInfo().username || "$(id -un)";
  } catch {
    return "$(id -un)";
  }
}

/**
 * Whether setup installs the always-on service, and how: `{ want, explicit, why }`. `--no-service`
 * never; `--service-later` (the desktop app's first run) not now, and touches nothing; `--service`/
 * `--cron` always, with their questions (`explicit`); the owner's earlier "no" (`off`: Settings'
 * switch, `setup --no-service`) is kept; an installed one is repaired; else on by default, unless
 * `refusal` (defaultServiceRefusal: a dev stack, a checkout, CI, a test's HOME or state dir) says
 * this isn't a real install. Nothing here asks a question.
 */
export function serviceChoice({ values = {}, service = { kind: null, installed: false }, off = false, refusal = null }) {
  if (values["no-service"]) return { want: false, explicit: false, why: "no-service" };
  if (values["service-later"]) return { want: false, explicit: false, why: "later" };
  if (values.service === true || values.cron === true) return { want: true, explicit: true, why: "asked" };
  if (off) return { want: false, explicit: false, why: "off" };
  if (service.kind !== null && service.installed) return { want: true, explicit: false, why: "repair" };
  if (refusal !== null) return { want: false, explicit: false, why: "not-real-install" };
  return { want: true, explicit: false, why: "default" };
}

/**
 * The owner's "no" that setup keeps in install.json (`serviceOff`), or null. Only a typed
 * `--no-service` with nothing installed is one: a later setup keeps it (Settings, or `--service`,
 * turns it on). `--service-later` (the desktop app's first run, which never decided anything for
 * the person) records nothing, so a later `openbots setup` installs the service by default.
 */
export function refusalToRecord({ choice, service, installRecord = {}, at = new Date().toISOString() }) {
  if (choice.why !== "no-service" || service.kind !== null || installRecord.serviceOff) return null;
  return { by: "setup --no-service", at };
}

/**
 * Setup's always-on rows and its Running line's ending, the truth for each case: `{ rows: [{ mark,
 * label, text }], running }`. `outcome`: `{ kind, linger }` (installed: `linger` what lingering still
 * needs), `{ none: true }` (no service manager), `{ failed: message }`, or null (not asked for).
 * `secrets`: keys in this terminal the service doesn't keep. `user`: for the lingering command.
 */
export function alwaysOnReport({ outcome, secrets = [], user = "$(id -un)", cli = "openbots", wsl = null }) {
  const rows = [];
  // Inside WSL the truth is WSL's: systemd off means no service; with one, it lives as long as WSL (wsl.mjs).
  const inWsl = wslAlwaysOnWords(wsl);
  if (outcome === null) return { rows, running: "", on: false };
  if (outcome.none) {
    rows.push({ mark: "-", text: inWsl && !wsl.systemd ? inWsl.none.replace("`openbots start`", `\`${cli} start\``) : "this computer has no service manager OpenBots can use, so it runs until the computer restarts" });
    return { rows, running: "", on: false };
  }
  if (outcome.failed) {
    rows.push({ mark: "!", text: `couldn't be turned on (${outcome.failed}), so it runs until this computer restarts: \`${cli} service install\` tries again` });
    return { rows, running: "", on: false };
  }
  const lingerOff = outcome.kind === "systemd-user" && (outcome.linger ?? []).includes("linger-disabled");
  if (lingerOff) rows.push({ mark: "-", text: `to start at boot before you log in, run once: sudo loginctl enable-linger ${user}` });
  if (secrets.length > 0) rows.push({ mark: "-", text: `${secrets.join(" and ")} in this terminal ${secrets.length === 1 ? "isn't" : "aren't"} kept for after a restart: \`${cli} setup --service\` asks to keep ${secrets.length === 1 ? "it" : "them"}` });
  if (inWsl) rows.push({ mark: "-", text: inWsl.row });
  const running = inWsl ? inWsl.running : outcome.kind === "launchd" ? ", and it starts by itself when you log in" : lingerOff ? ", and it starts by itself when you log in after a restart" : ", and it starts by itself after a restart";
  return { rows, running, on: true };
}

/**
 * `ctx` (from the launcher's CLI): `layout`, `version`, `values` (the flags), `interactive` (stdin
 * and stdout are a terminal), `askYes(question, yes)`, `ports`, `webUrl`, `t3Url`, `running()`,
 * `openBotsUp()` (synchronous, for a Ctrl-C's line: this install's supervisor is alive), `portsProblem()`, `startServer()`, `verifyTargets()` (before the launcher's token goes anywhere),
 * `t3Cli(args)`, `pairing()` (`{ opened: true }` or `{ opened: false, link, reason }`), `service` (serviceCli),
 * `out(line)`. Returns `{ ok, changes }`, or `{ ok: false, failure: { message, word } }` for what
 * stops it: the CLI says that as every failure (statusWords.mjs: one sentence, one next step).
 *
 * What it prints at a terminal: a row per thing it did or that needs the owner, nothing for what
 * was fine already. `--check`, `--verbose` and a run without a terminal print every row. No question
 * on a healthy computer: the two that survive are asked only with `--service` (or an installed
 * service) at a terminal (a secret kept for the service; `sudo` for lingering).
 */
/**
 * How a person runs the next command: `openbots` for an install, a release's package and a checkout
 * run through the `openbots` shim alike; `npm run openbots --` only on the dev stack. By the layout,
 * never by PACKAGED: a clone's shim runs an unpackaged launcher on the real install's layout.
 */
export const cliSpelling = (layout) => (layout.dev ? "npm run openbots --" : "openbots");

export { fitWidth, liveLine, SETUP_STOPPED };

export async function runSetup(ctx) {
  const out = ctx.out ?? ((line = "") => process.stdout.write(`${line}\n`));
  // One line redrawn in place while something takes time (a terminal only): the next row replaces it.
  const liveRow = ctx.liveRow ?? (ctx.out === undefined && process.stdout.isTTY ? liveLine((text) => process.stdout.write(text)) : null);
  // Ctrl-C: the live row goes and one line says how to carry on, instead of a half-drawn row and nothing.
  // Read from the computer at that moment (`ctx.openBotsUp`: this install's supervisor is alive): once
  // setup has started OpenBots, the Ctrl-C stops setup only, and the line says OpenBots keeps running.
  const interrupted = () => {
    liveRow?.clear();
    let running = false;
    try {
      running = ctx.openBotsUp?.() === true;
    } catch {
      // Unknown: the plain line, which is true either way.
    }
    out(setupStoppedLine({ running, cli: cliSpelling(ctx.layout) }));
    (ctx.exit ?? process.exit)(130);
  };
  process.on("SIGINT", interrupted);
  // The launcher's first handler (setupInterrupt.mjs) held Ctrl-C until now: this one says the same line.
  releaseSetupInterrupt();
  // A step that ends the process with its own failure (the CLI's die: a start that finds no web app)
  // clears the live row first, so the error starts on a line of its own (`ctx.beforeDie`: the CLI's hooks).
  const clearBeforeDie = () => void liveRow?.clear();
  ctx.beforeDie?.push(clearBeforeDie);
  try {
    return await setupSteps(ctx, { out, liveRow });
  } finally {
    // A Ctrl-C that also stopped a step's child (tar, a trial) ends here as a stop, not as that step's failure.
    await letSignalsIn();
    process.off("SIGINT", interrupted);
    if (ctx.beforeDie?.includes(clearBeforeDie)) ctx.beforeDie.splice(ctx.beforeDie.indexOf(clearBeforeDie), 1);
  }
}


async function setupSteps(ctx, { out, liveRow }) {
  const { layout, values, version } = ctx;
  const devTools = ctx.devTools ?? macDeveloperTools;
  const sandboxSupport = ctx.sandboxSupport ?? botsSandboxSupport;
  const check = values.check === true;
  // Every row where nobody is waiting on it (a script, CI, the desktop app's progress screen reads
  // them) or it was asked for; a person at a terminal reads only what changed or needs them.
  const full = check || values.verbose === true || ctx.interactive !== true;
  const startedAt = Date.now();
  const changes = [];
  const nexts = [];
  let problems = 0;
  let printed = 0;
  const home = os.homedir();
  const short = (target) => (target && (target === home || target.startsWith(`${home}${path.sep}`)) ? `~${target.slice(home.length)}` : target);
  let step = "Running";
  const live = (label, text) => {
    step = label;
    liveRow?.show(`  … ${label.padEnd(15)} ${text}`);
  };
  const clearLive = () => liveRow?.clear();
  const print = (line = "") => {
    clearLive();
    out(line);
  };
  const row = (mark, label, text) => {
    printed += 1;
    print(`  ${mark} ${label.padEnd(15)} ${text}`);
  };
  /** Done or fine: shown when it is news (`news`), else only in the full report. */
  const ok = (label, text, news = true) => void ((news || full) && row("✓", label, text));
  /** Needs the owner: always shown, with its one next step. */
  const warn = (label, text) => {
    problems += 1;
    row("!", label, text);
  };
  const note = (label, text, news = true) => void ((news || full) && row("-", label, text));
  const stop = (message, word = "SETUP_FAILED") => {
    clearLive();
    return { changes, ok: false, failure: { message, word } };
  };
  /** A question, only at a terminal and never with `--yes` or `--check`: else `fallback`. */
  const ask = async (question, defaultYes, fallback) => {
    if (check || !ctx.interactive || values.yes) return fallback;
    clearLive();
    return ctx.askYes(`  ${question} ${defaultYes ? "[Y/n]" : "[y/N]"} `, defaultYes);
  };

  // A launcher just started can take a moment to answer: the step under way says so, in place where a
  // line can be redrawn, else as one plain line.
  const STILL_STARTING = "OpenBots is still getting ready";
  ctx.onLauncherWait?.(() => (liveRow ? live(step, STILL_STARTING) : print(`    ${STILL_STARTING} …`)));

  print(`OpenBots ${version}${check ? " (checking only: nothing changes)" : ""}`);

  // 1. This computer, the ports, the install, the server.
  const release = (ctx.osRelease ?? osRelease)();
  if (!["linux", "darwin"].includes(process.platform)) return stop(`OpenBots runs on Linux and macOS, not ${process.platform}.`);
  // The chat server brings its own runtime; the launcher itself is tested on Node 24.
  const oldNode = nodeRefusal();
  if (oldNode !== null) return stop(oldNode, "NODE_TOO_OLD");
  ok("This computer", `${release.PRETTY_NAME ?? `${os.type()} ${os.release()}`} ${process.arch}, Node ${process.versions.node}`, false);
  // Windows through WSL (wsl.mjs): WSL 1 or a state folder on a Windows drive stops here; WSL 2 is said once.
  const wsl = ctx.wsl ?? null;
  const wslProblem = wslRefusal(wsl, { stateDir: layout.root });
  if (wslProblem !== null) return stop(`${wslProblem.message}.`, wslProblem.word);
  if (wsl !== null) ok("Windows", wslFoundText(wsl), false);

  // The ports first: a taken one stops setup before anything is downloaded.
  const portsProblem = await ctx.portsProblem();
  if (portsProblem) return stop(busyPortSentence(portsProblem), "PORT_BUSY");
  ok("Ports", `server ${ctx.ports.t3}, web app ${ctx.ports.web}, launcher ${ctx.ports.control} (this computer only)`, false);

  const binDir = path.resolve(values["bin-dir"] ?? defaultBinDir());
  if (!PACKAGED) {
    // A clone set up before `npm run build` stops here, before the server is fetched and started for nothing.
    if (!check && ctx.webBuilt && !ctx.webBuilt()) return stop("the web app isn't built in this checkout yet", "WEB_APP_MISSING");
    // A person who already ran `npm run install-cli` is not told to run it again.
    ok("Installed", checkoutShimInstalled(binDir) ? `runs from this checkout (${short(REPO_ROOT)}), as \`openbots\` in ${short(binDir)}` : `runs from this checkout (${short(REPO_ROOT)}); \`npm run install-cli\` puts openbots on your PATH`, false);
  } else if (check) {
    const installed = currentVersion(layout);
    if (installed === null) warn("Installed", "not yet (`openbots setup` installs this copy)");
    else ok("Installed", `${short(path.join(appPaths(layout).versionsDir, installed))}`);
  } else {
    // npx's copy installed itself and handed over to the installed one (the launcher's CLI): its changes come along.
    const inherited = ctx.inheritedChanges ?? [];
    changes.push(...inherited);
    const { changes: installed, active, shim } = await (ctx.installSelf ?? installSelf)({ layout, version, binDir, decide: async () => false });
    changes.push(...installed);
    const news = inherited.length + installed.length > 0;
    if (shim.conflict) note("Command", `${short(shim.file)} is ${shim.conflict === "checkout" ? "a checkout's" : "not OpenBots'"} and stays: \`${process.execPath} ${appPaths(layout).launcher}\` runs this install`);
    if (active !== version) note("Installed", `OpenBots ${active} is newer than this ${version} and stays`);
    else ok("Installed", `the openbots command is in ${short(binDir)}`, news);
    if (!onPath(binDir)) nexts.push(`${pathAdvice(binDir, { home })}.`);
  }

  // The server: what start runs, so nothing below (and no later start) downloads it.
  if (check) {
    const server = serverRuntimeStatus(layout);
    if (server.installed) ok("Server", `${server.version}, ${short(server.dir)}`);
    else warn("Server", `${server.version} isn't installed yet (\`openbots setup\` downloads it once)`);
    // An update asks this of the new version before it switches to it (an older updater too).
    // Going back is the update's own question, when there is a copy it would put back.
    const chats = chatsReport(layout, { server: server.version, version });
    if (chats.refusal !== null && goingBack(layout, server.version).copy === null) return stop(chats.refusal.message, chats.refusal.word);
    const said = chats.refusal?.message ?? chats.note;
    if (said !== null) note("Chats", said);
  } else {
    let downloaded = null;
    try {
      const server = await (ctx.installServer ?? ((options) => installServerRuntime(layout, options)))({
        offline: offlineArchive(values["server-archive"]),
        quiet: !full,
        log: (line) => (full ? print(`    ${line}`) : live("Server", "getting it ready")),
        onProgress: (progress) => {
          downloaded = progress;
          live("Server", `downloading ${downloadWords(progress)}`);
        },
      });
      if (server.installed) changes.push(`server ${server.version}`);
      ok("Server", `${downloaded ? `downloaded (${megabytes(downloaded.received)})` : "ready"}${full ? `, ${server.version} in ${short(server.dir)}` : ""}`, server.installed);
    } catch (error) {
      // No answer from the download's host is the network's (UPSTREAM_FAILED: check it, then try again), not a setup to fix.
      return stop(`The server couldn't be installed: ${String(error?.message ?? error).split("\n")[0]}`, error?.unreachable === true ? "UPSTREAM_FAILED" : wordOf(error, "SETUP_FAILED"));
    }
  }

  // 2. The sandbox Bots' commands run in. Nothing is asked: OpenBots' own pinned copies of the two
  // tools come inside the package and are tried here before they are used; setup never runs sudo.
  const paths = controlPaths(layout);
  const tooLong = botTmpTooLong(paths.botTmpDir, { dev: paths.dev === true, uid: paths.uid });
  const SAFETY = "Bots' commands";
  // Whether Bots' commands can run here: without it, the server's sign-in check can't say anything true.
  let sandboxReady = tooLong === null;
  if (tooLong !== null) {
    // No tool fixes a path that is too long.
    warn(SAFETY, `can't run safely from a folder this deep: set OPEN_BOTS_HOME to a shorter one, then run \`openbots setup\` again${full ? ` (${tooLong})` : ""}`);
  } else if (process.platform === "darwin") {
    // Part of macOS: nothing to install, only the trial (sandbox.mjs seatbeltTrial).
    const support = sandboxSupport(paths);
    if (support.available) ok("Sandbox", "macOS's sandbox passed its check", false);
    else {
      sandboxReady = false;
      if (support.timedOut === true) warn(SAFETY, sandboxSetupLine({ support, full }));
      else warn(SAFETY, `can't run safely here: start OpenBots from a plain Terminal, not from inside another app's sandbox, then run \`openbots setup\` again${full ? ` (${support.missing.join(", ")})` : ""}`);
    }
    // Apple's git and python3 are stand-ins until its command line tools are installed (macDevTools.mjs).
    if (devTools({ platform: process.platform }).state === "missing") warn("Mac tools", MAC_DEV_TOOLS_MISSING);
  } else {
    let support = sandboxSupport(paths);
    let why = null;
    let prebuilt = true;
    // A check that didn't finish earlier is over once one has passed.
    if (support.available && !check) noteSandboxCheck(paths.toolsDir, false);
    if (!support.available && !check) {
      live(SAFETY, "getting the tools they run with");
      try {
        const result = await (ctx.sandboxTools ?? ensureSandboxTools)(layout, { from: values["tools-from"] ?? null });
        if (result.action === "installed") changes.push("sandbox tools");
        if (result.action === "trial-failed") why = result.problem;
        if (result.action === "unsupported") {
          why = UNSUPPORTED();
          prebuilt = false;
        }
      } catch (error) {
        why = String(error?.message ?? error);
      }
      support = sandboxSupport(paths);
    }
    if (support.available && nestedUsernsRefused(support)) warn(SAFETY, sandboxSetupLine({ support, why, release, full }));
    else if (support.available) ok("Sandbox", `bubblewrap and socat passed the sandbox check${support.binaries?.bwrap ? ` (${short(path.dirname(support.binaries.bwrap))})` : ""}`, false);
    else {
      sandboxReady = false;
      warn(SAFETY, sandboxSetupLine({ support, why, release, full, prebuilt }));
    }
  }

  // The browser a Bot's computer runs: fetched only when a Bot's computer is on (setupBrowser).
  if (tooLong === null) {
    const row = await setupBrowser(paths, { check, live, ...pick(ctx, ["runsHere", "hasBrowser", "computerOn", "installBrowser", "release"]) });
    if (row?.changed) changes.push("browser");
    if (row?.mark === "✓") ok("Browser", row.text);
    else if (row?.mark === "!") warn("Browser", `${row.text}${full && row.detail ? ` (${row.detail})` : ""}`);
    else if (row) note("Browser", row.text, false);
  }

  // Credential-looking folders Bots may still read: a hint (`openbots status` lists each one).
  const credentialDirs = credentialLookingDirs({ home, skip: [layout.root] });
  if (full) for (const found of credentialDirs) note("Secrets", credentialHint(found, { short, hostEnv: hostEnvFile(layout) }));
  else if (credentialDirs.length > 0 && changes.length > 0) note("Secrets", `${credentialDirs.length === 1 ? "a folder in your home looks" : `${credentialDirs.length} folders in your home look`} like sign-ins Bots could read: \`openbots status --verbose\` says which`);

  // 3. Claude Code and Codex: found, never asked about; the app's first screen installs Claude Code.
  const claude = findProviderCli("claude", { home, root: layout.root });
  const codex = findProviderCli("codex", { home, root: layout.root });
  const codexNote = codex === null ? null : codexSetupNote((ctx.codexVersionLine ?? ((file) => cliVersionLine("codex", file)))(codex));
  const claudeVersion = claude === null ? null : (/\d+\.\d+\.\d+/.exec(cliVersionLine("claude", claude) ?? "")?.[0] ?? null);

  // What an always-on service runs with (it inherits no shell): this shell's provider variables by
  // name, never a secret unless the owner says so, and that is asked only where a service is.
  const service = ctx.service.status();
  const installRecord = readInstall(layout) ?? {};
  const choice = serviceChoice({
    values,
    service,
    off: Boolean(installRecord.serviceOff),
    refusal: ctx.serviceRefusal !== undefined ? ctx.serviceRefusal : defaultServiceRefusal({ dev: layout.dev, packaged: PACKAGED, root: layout.root }),
  });
  const wantService = choice.want;
  const refusal = check ? null : refusalToRecord({ choice, service, installRecord });
  if (refusal !== null) writeInstall(layout, { serviceOff: refusal });
  const saved = readServiceEnv(layout) ?? {};
  const forget = values["forget-env"] ?? [];
  for (const name of forget) note("Service", `${name} ${name in saved ? "is no longer kept" : "wasn't kept"} for it`);
  const asked = serviceEnvChanges(saved);
  const set = {};
  for (const name of asked.provider) set[name] = process.env[name];
  // A key is asked about only with `--service`/`--cron`: by default it is never kept unasked (said below).
  if (choice.explicit) {
    for (const name of asked.secrets) {
      if (await ask(`${name} is set in this terminal. Keep it for the always-on service too? It stays in a file only you can read, and Bots can't.`, false, false)) set[name] = process.env[name];
    }
  }
  if (!check && writeServiceEnv(layout, { PATH: servicePath({ binDir }), ...mergeServiceEnv(saved, { set, forget }) })) changes.push("service environment");

  // `--no-apps` before the server starts: a launcher that starts gets apps ready unless they're off.
  appsBeforeStart(paths, { dev: ctx.layout.dev, check, noApps: values["no-apps"] === true, port: values["executor-port"] ?? envExecutorPort() });

  // The server, started: the rest needs it (the launcher's own API and the server's CLI, no browser).
  let started = false;
  let foundRunning = false;
  if (!(await ctx.running())) {
    if (check) warn("Running", "not running (`openbots start`)");
    else {
      live("Running", "starting");
      // A Ctrl-C during the steps above (they run synchronously) stops setup here, before anything starts.
      await letSignalsIn();
      let fresh;
      try {
        fresh = await ctx.startServer();
      } catch (error) {
        return stop(`OpenBots didn't start: ${String(error?.message ?? error).split("\n")[0]}`, "SERVER_UNHEALTHY");
      }
      // false: another setup or start had brought it up meanwhile, so it is running, not started here.
      started = fresh !== false;
      foundRunning = !started;
      if (started) changes.push("started");
    }
  }
  if (claude !== null) live("Claude Code", "checking");
  const bots = check ? botsReport(ctx, paths) : await setUpBots(ctx, paths, { changes, probe: claude !== null });
  if (bots.configDir) ok("Bots set up", short(bots.configDir), false);
  else if (check) note("Bots set up", bots.problem ?? "not yet");
  else warn("Bots set up", `not yet: the first screen does it${full && bots.problem ? ` (${bots.problem})` : ""}`);
  const provider = providerLine({ claude: claude !== null, claudeVersion, codex: codex !== null && codexNote === null, signedIn: claude === null ? null : (bots.signedIn ?? null), sandboxReady });
  if (provider.mark === "✓") ok("Claude Code", `${provider.text}${full && bots.authLabel ? ` (${bots.authLabel})` : ""}`, changes.length > 0);
  else note("Claude Code", provider.text);
  if (codexNote !== null) note("Codex", codexNote);

  // Connected apps: on, with no question (`appsStep`). The launcher began getting them ready as it
  // started; only what went wrong is said.
  const apps = await appsStep(paths, {
    dev: ctx.layout.dev,
    check,
    noApps: values["no-apps"] === true,
    kick: async () => {
      live("Apps", "getting them ready");
      await ctx.verifyTargets();
      return controlPost(ctx, paths, "/v1/executor/turn-on");
    },
    read: async () => (await controlGet(ctx, paths, "/v1/executor")).turnOn ?? null,
  });
  const printApps = (rows) => {
    for (const each of rows) {
      if (each.mark === "warn") note("Apps", full && each.detail ? `${each.text} (${each.detail})` : each.text);
      else if (full) (each.mark === "note" ? print(`    ${each.text}`) : { ok, skip: note }[each.mark]("Apps", each.text));
    }
  };
  printApps(apps.rows);
  changes.push(...apps.changes);
  const appNexts = [...apps.nexts];

  // 4. Always on: on by default on a real install, with no question and nothing stopped (the
  // service's `openbots run` watches the OpenBots started above); `--service`/`--cron` as before.
  let serviceKind = null;
  let alwaysOn = { rows: [], running: "", on: false };
  if (check) {
    if (service.kind) ok("Always on", `${serviceWords(service.kind)}${service.problems.length ? ` (${service.problems.join(", ")})` : ""}`);
    else note("Always on", "off (`openbots service install`)");
  } else if (wantService) {
    const kind = service.kind ?? (values.cron ? "cron" : (ctx.detectKind ?? detectKind)());
    let outcome;
    if (kind === null) outcome = { none: true };
    else {
      live("Always on", "setting it up");
      try {
        const installed = await ctx.service.install(choice.explicit ? { interactive: ctx.interactive && !values.yes, ask: ctx.askYes, quietIfCurrent: true } : { interactive: false, adopt: true, quietIfCurrent: true });
        if (installed.changed) changes.push(service.installed ? "service repaired" : "always on");
        serviceKind = installed.kind;
        outcome = { kind: installed.kind, linger: installed.linger ?? [] };
      } catch (error) {
        if (choice.explicit) throw error;
        outcome = { failed: String(error?.message ?? error).split("\n")[0] };
      }
    }
    const kept = readServiceEnv(layout) ?? {};
    alwaysOn = alwaysOnReport({ outcome, secrets: choice.explicit ? [] : asked.secrets.filter((name) => !(name in kept)), user: loginUser(), cli: cliSpelling(layout), wsl });
    for (const each of alwaysOn.rows) (each.mark === "!" ? warn : note)("Always on", each.text);
  }

  // 5. Your phone: on only when asked for (`--url tailscale`): it changes how this computer is reached.
  const remote = readRemote(paths.controlDir);
  const phoneOn = remoteState(remote) === "on";
  const wantPhone = !check && values.url === "tailscale";
  if (check) phoneOn ? ok("Phone URL", remoteUrls(remote).web) : note("Phone URL", "off (`openbots url` turns it on)");

  // Where getting apps ready got to while the rest ran (a slow download never held setup up).
  const settled = await apps.settle();
  printApps(settled.rows);
  appNexts.push(...settled.nexts);
  if (full) nexts.push(...appNexts);

  const up = !check && (await ctx.running());
  if (up) ok("Running", `${ctx.webUrl}, on this computer only${alwaysOn.running}`, started || foundRunning || serviceKind !== null);

  const cli = cliSpelling(layout);
  const summary = setupSummary({ check, changes, problems });
  if (summary !== null) print(`  ${problems === 0 && !check ? "✓" : "-"} ${summary}`);
  if (full && changes.length > 0) print(`  Changed: ${changes.join(", ")} (${Math.round((Date.now() - startedAt) / 1000)} s).`);
  for (const line of nexts) print(line);
  if (check) return { changes, ok: true };

  // The ending: a first setup opens OpenBots in this computer's browser, signed in. A second run
  // that changed nothing opens nothing and says how. `--quiet` (the desktop app pairs itself): neither.
  if (up && !values.quiet) {
    if (changes.length === 0) print(`Open it: ${cli} open`);
    else {
      live("Sign-in", "getting your link ready");
      const pairing = await ctx.pairing();
      print("");
      if (pairing.opened) print(`OpenBots is open in your browser, signed in.${problems === 0 && provider.mark === "✓" ? " Say hello to your first Bot." : " It shows what's left."}`);
      else {
        for (const line of pairingLinkLines(pairing, cli)) print(line);
      }
      // Off (asked, Settings' "no", or not a real install): how to keep it on. No manager or a failure: its row said it.
      const offLine = serviceKind === null && service.kind === null && alwaysOn.rows.length === 0;
      if (offLine) print(`It runs until this computer restarts. To keep it on: ${cli} service install`);
      print(`Next time: ${cli} open`);
    }
  }
  // `--url tailscale`: the flow ends on the phone's URL, a terminal QR code and the pairing code.
  if (wantPhone && up) {
    print("");
    try {
      const shown = await ctx.phoneUrl({ label: "setup" });
      if (shown === null) note("Phone URL", `not on yet: \`${cli} url\` turns it on`);
    } catch (error) {
      note("Phone URL", `not on: ${String(error?.message ?? error).split("\n")[0]} (\`${cli} url\` tries again)`);
    }
  }
  return { changes, ok: true };
}

/**
 * Setup's ending when no browser opened here: the one-time link, and when the person's browser is
 * on another computer (an SSH session, or no desktop session at all: a server's console, `su` into
 * a service user) how to open it from there.
 */
export function pairingLinkLines(pairing, cli = "openbots") {
  const lines = ["Open this link in a browser on this computer within a minute to sign in (it works once):", `  ${pairing.link}`];
  if (pairing.reason === SSH_SESSION || pairing.reason === NO_DESKTOP) lines.push(`From your own computer instead: ${cli} connect <this computer> (it opens the link there).`);
  return lines;
}

/** --check: what the server's settings say about the Bots' instance, without starting or writing anything. */
function botsReport(ctx, paths) {
  const instance = readT3Settings(paths.t3SettingsFile ?? path.join(ctx.layout.t3Home, "userdata", "settings.json"))?.providerInstances?.["claude-bots"];
  if (!instance?.config?.homePath) return { configDir: null, problem: "not yet (setup does it)" };
  // Set up only while the server has them on (QA v0.5): off, nothing runs.
  if (instance.enabled === false) return { configDir: null, problem: "turned off on the server; `openbots setup` turns them on" };
  // The server's own last probe, read from its cache (no session in a check).
  const auth = serverBotsAuth(ctx.layout);
  return { configDir: instance.config.homePath, signedIn: auth === null ? null : auth === "authenticated", authLabel: null };
}

/** A POST to this install's launcher API with its token (verifyTargets ran first). */
const controlPost = (ctx, paths, route) => controlCall(ctx, paths, "POST", route);
/** A GET from it, the same way. */
const controlGet = (ctx, paths, route) => controlCall(ctx, paths, "GET", route);

export async function controlCall(ctx, paths, method, route) {
  const token = readControlToken(paths.controlDir);
  if (!token) throw new Error("the launcher API has no token yet");
  const response = await freshFetch(`${controlUrl(ctx.ports.control)}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
    signal: AbortSignal.timeout(60_000),
    createConnection: launcherConnection({ controlDir: paths.controlDir, port: ctx.ports.control }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${route} answered ${response.status}${body?.error ? `: ${body.error}` : ""}`);
  return body;
}

/**
 * Apps before the server starts (a launcher that starts gets them ready unless they're off), only
 * while none are set up: `--no-apps` (scripts, CI) records the owner's "apps off"; `--executor-port`
 * (or `OPEN_BOTS_EXECUTOR_PORT`, so a service started without it keeps the port) sets a managed Executor up on that port for the start to download and run. `off` | `set up` | null.
 */
export function appsBeforeStart(paths, { dev = false, check = false, noApps = false, port, hostProblem = executorHostProblem() } = {}) {
  if (check || readExecutorConfig(paths, { dev }).config !== null) return null;
  if (noApps) {
    if (readAppsOff(paths) === null) writeAppsOff(paths, "openbots setup --no-apps");
    return "off";
  }
  if (port === undefined || hostProblem) return null;
  setUpExecutor(paths, { dev, port });
  return "set up";
}

/** Setup's line when getting apps ready didn't finish: what starts them, and the retry. */
const APPS_LATER = "apps will start the next time OpenBots starts, or now with `openbots executor start`";

/**
 * Setup's connected apps (3b), with no question: apps are on by default. Off (`readAppsOff`,
 * `--no-apps` included): said, with the way back. A computer that can't run a managed Executor:
 * skipped (the glibc-compat path counts as can, and `compatLine` says so). Otherwise `kick()` asks
 * the launcher to get them ready (POST /v1/executor/turn-on: its start began that already, so this
 * joins the same run) and setup goes on; `settle()`, once the rest is done, reads `read()` (GET
 * /v1/executor's `turnOn`) once and says on, the failure and APPS_LATER, or that they are still
 * getting ready: one row either way. A slow download never
 * holds setup up. Rows: `{ mark: ok | warn | skip | note, text }`.
 */
const pick = (object, keys) => Object.fromEntries(keys.filter((key) => object[key] !== undefined).map((key) => [key, object[key]]));
const foundBrowser = (paths) => {
  try {
    return Boolean(findHeadlessShell(paths));
  } catch {
    return false;
  }
};

/**
 * Setup's browser row (computer/browserInstall.mjs): null where there is nothing to say (no
 * computer on this OS, or a browser already here). Fetched only when a Bot already has its computer
 * on: computer use is off until the owner turns it on, and the Computer tab then installs it on one
 * tap, so a fresh setup stays as short as it was. Otherwise a note (`-`) for the full report.
 * `{ mark: "✓" | "!" | "-", text, detail?, changed? }`.
 */
export async function setupBrowser(paths, { check = false, live = () => {}, runsHere = computerRunsHere(), hasBrowser = foundBrowser, computerOn = anyComputerOn, installBrowser: install = installBrowser, release = browserRelease() } = {}) {
  if (!runsHere || hasBrowser(paths)) return null;
  if (release === null) return { mark: "-", text: "there is no browser for Bots for this kind of computer" };
  const size = browserDownloadSize(release);
  if (check || !computerOn(paths)) return { mark: "-", text: `not on this computer yet: the Computer tab installs it when a Bot needs one (a ${size} download)` };
  live("Browser", `downloading ${size}`);
  try {
    await install({ paths, release, onProgress: (progress) => live("Browser", progress.phase === "downloading" ? `downloading ${Math.round(progress.receivedBytes / 1_000_000)} of ${size}` : "getting it ready") });
    return { mark: "✓", text: `downloaded (${size}) for the Bots' computers`, changed: true };
  } catch (error) {
    const failure = BROWSER_FAILURES[error?.reason] ?? BROWSER_FAILURES.disk;
    return { mark: "!", text: `${failure.message} ${failure.next}`, detail: String(error?.message ?? error) };
  }
}

export async function appsStep(paths, { dev = false, check = false, noApps = false, hostProblem = executorHostProblem(), compat = hostProblem ? null : executorCompat(), kick, read }) {
  const rows = [];
  const nexts = [];
  const changes = [];
  const done = { settle: async () => ({ rows: [], nexts: [] }) };
  const { config } = readExecutorConfig(paths, { dev });
  const managed = config === null || config.mode === "managed";
  const off = config === null && readAppsOff(paths) !== null;
  if (compat && managed && !off) rows.push({ mark: "note", text: compatLine(compat.glibc) });
  if (hostProblem && managed) {
    if (config === null) rows.push({ mark: "skip", text: `${hostProblem}; skipped` });
    else {
      rows.push({ mark: "warn", text: `${hostProblem}, so Executor can't run here` });
      nexts.push("apps: `openbots executor off` turns them off on this machine");
    }
    return { rows, nexts, changes, ...done };
  }
  if (off) {
    rows.push({ mark: "skip", text: `off (${noApps ? "--no-apps" : "you turned them off"}); Connect apps in the web app, or \`openbots executor setup\`, turns them on` });
    return { rows, nexts, changes, ...done };
  }
  const where = config === null ? "" : config.mode === "managed" ? ` (Executor at ${config.url}${compat ? ", with OpenBots' own system libraries" : ""})` : ` (${config.mode} Executor)`;
  if (check) {
    rows.push(config === null ? { mark: "skip", text: "not set up yet; OpenBots gets them ready when it starts" } : { mark: "ok", text: `on${where}` });
    return { rows, nexts, changes, ...done };
  }
  let state;
  try {
    state = await kick();
  } catch (error) {
    // The next step in the row itself: a person at a terminal reads rows, not the full report's Next list.
    rows.push({ mark: "warn", text: "not on yet: they start the next time OpenBots starts (`openbots restart`)", detail: String(error?.message ?? error) });
    return { rows, nexts, changes, ...done };
  }
  if (config === null) changes.push("apps on");
  const said = (turnOn) => {
    if (turnOn?.state === "on") return { rows: [{ mark: "ok", text: `on${where}: connect an account on Connect apps` }], nexts: [] };
    if (turnOn?.state === "failed") return { rows: [{ mark: "warn", text: `didn't turn on: ${APPS_LATER}`, detail: turnOn.error ?? "no reason given" }], nexts: [] };
    return null;
  };
  const now = said(state);
  if (now !== null) return { rows: [...rows, ...now.rows], nexts: [...nexts, ...now.nexts], changes, ...done };
  // Said once, when the rest is done: on, failed, or still getting ready; never "getting ready" and then "on".
  const pending = { mark: "ok", text: `getting ready in the background${config === null ? " (the first start downloads them)" : where}` };
  return { rows, nexts, changes, settle: async () => said(await read().catch(() => null)) ?? { rows: [pending], nexts: [] } };
}

/**
 * "Set up" without a browser (install-v04 §3.4 step 4), what the web app's Set up does: the launcher
 * writes the Bots' config dir and settings (`POST /v1/bots-provider/ensure`), then the `claude-bots`
 * instance is registered with the server through the adapter's script client (T3 validates it;
 * skipped when the server's settings already hold exactly it), then the server's own probe says
 * whether the Bots are signed in. The server ends every reply of an instance it rewrites, so an
 * update the launcher holds until the Bots' replies are done (the ensure's `instanceWaits`:
 * providerPickup.mjs `waits`, the one rule) is left to the launcher. Anything else is written now. The
 * owner's own variables on the instance stay. `{ configDir, signedIn, authLabel, problem }`.
 */
export async function setUpBots(ctx, paths, { changes, refresh = false, probe = true, waitMs = ctx.probeWaitMs ?? PROBE_WAIT_MS }) {
  try {
    await ctx.verifyTargets();
    const info = await controlPost(ctx, paths, "/v1/bots-provider/ensure");
    const kit = await importKit("t3-adapter/botsInstance");
    const settings = readT3Settings(path.join(ctx.layout.t3Home, "userdata", "settings.json"));
    const instance = settings?.providerInstances?.[kit.BOTS_PROVIDER_INSTANCE_ID];
    // The control API's list, then the owner's Claude Code provider variables, which only the launcher reads (sandbox.mjs ownerProviderEnvironment).
    const listed = Array.isArray(info.providerEnvironment) ? info.providerEnvironment : [];
    const owner = ownerProviderEnvironment({ home: ctx.layout.userHome });
    const environment = [...listed, ...(owner ?? []).filter((entry) => !listed.some((each) => each.name === entry.name))];
    // The server keeps a credential's value apart (its entry here is empty), so a credential is compared by name; a changed one is the launcher's next look to write.
    const stored = Array.isArray(instance?.environment) ? instance.environment : [];
    // Less what the owner's Claude Code settings dropped (nothing is judged dropped while those can't be read).
    const kept = withoutStaleProviderEnvironment(stored, environment, owner === null ? new Set() : readOwnerProviderNames(paths.controlDir));
    const inPlace = instance?.driver === "claudeAgent" && instance?.enabled !== false && instance?.config?.homePath === info.configDir && instance?.config?.launchArgs === kit.botsLaunchArgs(info.configDir);
    const configured =
      inPlace &&
      kept.length === stored.length &&
      kit.botsEnvironmentMatches(stored, environment.filter((entry) => entry.sensitive !== true)) &&
      environment.every((entry) => entry.sensitive !== true || stored.some((each) => each?.name === entry.name && each.sensitive === true));
    const session = issueSession(ctx);
    try {
      const { withT3Script } = await (ctx.loadScriptClient ?? loadScriptClient)();
      const options = { url: ctx.t3Url, token: session.token, connection: ctx.serverConnection?.() };
      const wanted = kit.botsInstanceEnvironment(kept, environment);
      const held = !configured && inPlace && info.instanceWaits === true;
      if (!configured && !held) {
        await withT3Script(options, (t3) => t3.upsertProviderInstance(kit.BOTS_PROVIDER_INSTANCE_ID, kit.botsProviderInstanceConfig(info.configDir, wanted, true)));
        changes.push("Bots' instance");
      }
      // A server that just started answers with its cached last probe first (QA MVP: "not yet" for a
      // Bedrock login that worked): signed in settles it; anything else waits for a probe that
      // finished after this asked (or 45 s).
      // An install that was set up before and whose last probe said signed in: nothing to wait for.
      if ((configured || held) && !refresh && serverBotsAuth(ctx.layout) === "authenticated") return { configDir: info.configDir, signedIn: true, authLabel: null, problem: null };
      // No CLI to probe: the app's first screen installs it, and says so.
      if (!probe) return { configDir: info.configDir, signedIn: null, authLabel: null, problem: null };
      const asked = Date.now();
      let probing = refresh || !(configured || held);
      if (probing) await withT3Script(options, (t3) => t3.refreshProvider(kit.BOTS_PROVIDER_INSTANCE_ID)).catch(() => {});
      let status = null;
      let settled = false;
      const deadline = asked + waitMs;
      for (;;) {
        const providers = await withT3Script(options, (t3) => t3.providers);
        status = kit.botsProviderStatus({ providers }, kit.BOTS_PROVIDER_INSTANCE_ID);
        if (probeSettled(status, providers.find((provider) => provider.instanceId === kit.BOTS_PROVIDER_INSTANCE_ID)?.checkedAt, asked)) {
          settled = true;
          break;
        }
        // After the look: a refresh ends with its probe, which may have taken all that time.
        if (Date.now() >= deadline) break;
        if (!probing && status.configured) {
          probing = true;
          await withT3Script(options, (t3) => t3.refreshProvider(kit.BOTS_PROVIDER_INSTANCE_ID)).catch(() => {});
        }
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
      // Signed in is said at once; "not signed in" only from a probe that finished after this asked
      // (else nothing is said: the app shows it live, and setup doesn't wait on a slow check).
      const signedIn = status?.authenticated === true ? true : settled ? false : null;
      return { configDir: info.configDir, signedIn, authLabel: status?.authLabel ?? status?.authType ?? null, problem: null };
    } finally {
      try {
        ctx.t3Cli(["auth", "session", "revoke", session.sessionId]);
      } catch {
        // it lapses in 10 minutes anyway
      }
    }
  } catch (error) {
    return { configDir: null, signedIn: null, problem: String(error?.message ?? error).split("\n")[0] };
  }
}

/** How long setup waits for the server's sign-in check: the app shows the answer live, so a slow check isn't waited out. */
export const PROBE_WAIT_MS = 8_000;

/**
 * Setup's wait on the server's sign-in probe is over: it says signed in, or it answered from a probe
 * that finished at or after `asked` (ms), so a cached old answer isn't taken.
 */
export function probeSettled(status, checkedAt, asked) {
  if (!status?.configured) return false;
  if (status.authenticated) return true;
  const checked = Date.parse(checkedAt ?? "");
  return status.authStatus !== null && Number.isFinite(checked) && checked >= asked;
}

/** A 10-minute session with SETUP_SCOPES from the server's own CLI (`openbots token` does the same), revoked after. */
const issueSession = (ctx) => parseIssuedSession(ctx.t3Cli(["auth", "session", "issue", "--json", "--ttl", "10m", "--label", SETUP_LABEL, ...SETUP_SCOPES.flatMap((scope) => ["--scope", scope])]));

/**
 * Step 1's install (install.mjs): this package as `<root>/app/versions/<v>`, `current` pointed at
 * it (a newer one is switched to; an older one only after a yes), old versions pruned to two, and
 * the command. `decide(question, yes)` asks. `{ changes, active, shim, binDir }`.
 */
export async function installSelf({ layout, version, binDir, decide, runtime = runtimeNode(layout) }) {
  const changes = [];
  const result = installVersion(layout, { sourceDir: APP_DIR, version });
  if (result.changed) changes.push(`installed ${version}`);
  if (runtime.electron && linkRuntime(layout)) changes.push("the app's runtime link");
  const before = currentVersion(layout);
  let active = before ?? version;
  if (before !== version && (before === null || newerVersion(version, before) || (await decide(`OpenBots ${before} is installed. Switch it to this ${version}?`, false)))) {
    switchCurrent(layout, version);
    writeInstall(layout, { version, previous: before, installedAt: new Date().toISOString(), nodePath: runtime.nodePath });
    changes.push(before === null ? "current version" : `switched ${before} -> ${version}`);
    active = version;
  }
  const record = readInstall(layout) ?? {};
  const removed = pruneVersions(layout, [active, record.previous].filter(Boolean));
  if (removed.length > 0) changes.push(`removed old version${removed.length === 1 ? "" : "s"} ${removed.join(", ")}`);
  const shim = writeCommand(binDir, { ...runtime, launcher: appPaths(layout).launcher, root: layout.root });
  if (shim.changed) {
    changes.push("command");
    writeInstall(layout, { binFile: shim.file });
  }
  return { changes, active, shim, binDir };
}

/**
 * The `openbots` command in `binDir` (install.mjs writeShim, never over another program's). A folder
 * it can't write is said as that, with the way round it, never as a raw EACCES on a temp file
 * (a read-only ~/.local/bin).
 */
export function writeCommand(binDir, options, write = writeShim) {
  try {
    return write(binDir, options, { force: false });
  } catch (error) {
    if (!["EACCES", "EPERM", "EROFS"].includes(error?.code)) throw error;
    throw new Error(`can't put the openbots command in ${binDir}: that folder isn't writable here. Make it writable, or pick another folder with --bin-dir <folder> (or OPEN_BOTS_BIN_DIR)`, { cause: error });
  }
}

/** This launcher runs from an installed version (not npx's cache, an `npm i -g`, or a checkout). */
/**
 * The arguments that hand a command to another copy of the launcher (the install, from npx's):
 * this copy's own, with the command it chose first when none was typed. A bare `npx openbots` is
 * `setup` only while nothing is installed, and the copy it hands to runs once it is, so it would
 * read the same empty argv as `status` (QA v0.5 bug 3).
 */
export const handOffArgs = (argv, command, typed) => (typed === undefined ? [command, ...argv] : [...argv]);

export function runningFromInstall(layout) {
  const versions = canonicalPath(appPaths(layout).versionsDir);
  const here = canonicalPath(APP_DIR);
  return here.startsWith(`${versions}${path.sep}`);
}
