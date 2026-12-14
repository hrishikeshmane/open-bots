#!/usr/bin/env node
// openbots: runs the pinned T3 Code server (npm `t3`) in an isolated home and
// serves the bot-web bundle. `openbots --help` lists the commands (USAGE below).
//
// --dev (or OPEN_BOTS_DEV=1) uses ~/opne-bots-dev and the fake agent as the
// default provider, so no turn spends a real Claude/Codex subscription
// (--with-claude turns claude-bots on). Without it, state lives in ~/.openbots.
// Either way T3's built-in codex and claudeAgent stay off, on empty homes of
// their own: OpenBots' T3 never runs anything on ~/.codex or ~/.claude.
// The supervisor also serves the control API (src/control) on --control-port.
// `start` records its ports (run/ports.json); every later command uses them by default.
import { spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { botsModelsInfo } from "../src/control/botsSettings.mjs";
import { codexProviderEnvironment } from "../src/control/codexBotsConfig.mjs";
import { challengeControl } from "../src/control/challenge.mjs";
import { controlPaths, controlUrl, credentialLines, credentialLookingDirs } from "../src/control/config.mjs";
import { channelsStatusText, channelsSummaries } from "../src/channels/statusLine.mjs";
import { forgetPairingOrigins, launcherWebPort, pairingControlParams, prepareControl } from "../src/control/launcher.mjs";
import { readControlToken } from "../src/control/token.mjs";
import { browserSessionLabel, createBrowsers } from "../src/control/browsers.mjs";
import { botsLauncherPlan, findOnPath, readOwnerProviderNames, sandboxToolsBin, writeOwnerProviderNames } from "../src/control/sandbox.mjs";
import { executorCommand, managedAppsLine, stopManagedExecutor } from "../src/executorCli.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";
import { cleanEnv } from "../src/env.mjs";
import { browserLauncher, openInBrowser } from "../src/browser.mjs";
import { DEFAULT_WEB_ROOT, importKit, PACKAGED } from "../src/kit.mjs";
import { appPaths, currentVersion, defaultBinDir, installVersion, linkRuntime, readInstall, writeNodeShim } from "../src/install.mjs";
import { runUninstall, uninstallPlan } from "../src/uninstall.mjs";
import { fetchRelease, nothingToUpdateWords, RELEASE_REPO, releaseSource, resolveRelease, runUpdate, supervisorVersion, versionLauncher, versionSpec } from "../src/update.mjs";
import { handOffArgs, installSelf, runSetup, runningFromInstall } from "../src/setup.mjs";
import { markStopped, serviceProblemText, serviceWords, stopMarked } from "../src/service.mjs";
import { createServiceCli } from "../src/serviceCli.mjs";
import { applyHostEnv, applyServiceEnv, HOST_LAYOUT_VARIABLES, hostEnvFile } from "../src/serviceEnv.mjs";
import { askLine } from "../src/askLine.mjs";
import { nativeSettingNotes } from "../src/nativeHints.mjs";
import { checkListener, processGroup, processInfo } from "../src/listener.mjs";
import { withLock } from "../src/lock.mjs";
import { redactLog, redactShared, serverLogText } from "../src/logRedact.mjs";
import { APP_DIR, REPO_ROOT, assertIsolated, canonicalPath, ensureDirs, hardenStateTree, homeShort, resetRefusal, resolveLayout } from "../src/paths.mjs";
import { ourLivePid, readPidFile, writeWhole } from "../src/pidFile.mjs";
import { busyPorts, busyPortsMessage, describeConflicts, firstStartPorts, listenersSettled, otherInstallPorts, portConflicts, portHolder, readRecordedPorts, resolvePorts, sharedPorts, sharedPortsMessage, startupProblem, writeRecordedPorts } from "../src/ports.mjs";
import { installServerRuntime, pruneRuntimes, resolveT3 } from "../src/runtime.mjs";
import { offlineArchive } from "../src/serverFetch.mjs";
import { createServerGuard } from "../src/serverGuard.mjs";
import { diskFullText, diskProblem } from "../src/diskSpace.mjs";
import { keepAwakeWorks } from "../src/keepAwake.mjs";
import { builtInInstanceHomes, launcherT3Settings, readT3Settings } from "../src/t3Settings.mjs";
import { clearRestartIntent, markRestartIntent } from "../src/restartIntent.mjs";
import { createControlCall } from "../src/controlCall.mjs";
import { failureText, wordOf } from "../src/statusWords.mjs";
import { toolsCommand } from "../src/toolsCli.mjs";
import { installBrowserForCli } from "../src/computer/browserInstall.mjs";
import { createBotsCli } from "../src/botsCli.mjs";
import { createOperateSession } from "../src/operateSession.mjs";
import { forgetTerminalAnswer, markTerminalAnswerSent, recordTerminalAnswer } from "../src/control/closers.mjs";
import { skillsCommand } from "../src/skillsCli.mjs";
import { signCommand } from "../src/signCli.mjs";
import { createRemoteCli, phoneUrl } from "../src/remoteCli.mjs";
import { readRemote, remoteState, remoteUrls } from "../src/remote/config.mjs";
import { terminalQr } from "../src/remote/qr.mjs";
import { tailscaleBin } from "../src/remote/tailscale.mjs";
import {
  clearCachedSession,
  DEFAULT_PAIRING_TTL,
  DEFAULT_SCRIPT_TTL,
  tokenOptionsProblem,
  formatPairedSessions,
  pairedSessions,
  parseIssuedSession,
  readCachedSession,
  SCRIPT_LABEL,
  SCRIPT_SCOPES,
  expandScopes,
  scriptSessionsToPrune,
  writeCachedSession,
} from "../src/scriptToken.mjs";
import { wslInfo, wslRefusal } from "../src/wsl.mjs";

// Everything the launcher and the T3 it starts write is owner-only (fresh-install QA FI-15).
process.umask(0o077);

/** The release (apps/openbots/package.json); the web app's About and Diagnostics show it too. */
const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8")).version;

const USAGE = `openbots: runs OpenBots (its own chat server, the web app and the launcher API) on this machine.

Usage: openbots <command> [options]

Commands:
  setup [--check] [--verbose] [--service | --cron | --no-service] [--url tailscale] [--no-apps] [--yes]
        [--bin-dir DIR] [--tools-from DIR|URL] [--forget-env NAME]... [--server-archive FILE] [--executor-port N]
                        install this copy, set it up and open it in your browser, signed in. It
                        asks nothing: the server is downloaded once (checked against this release's
                        sha256), the sandbox and Claude Code are found, and what is missing is
                        offered on the first screen. Run it again to repair; --check only reports;
                        --verbose says every step. It keeps OpenBots running after a restart (a
                        user service, or your crontab where there is none; --no-service: not;
                        --service also asks to keep an API key for it; --cron: with your crontab).
                        Off unless asked for: --url tailscale turns on your phone URL.
                        --tools-from: another copy of OpenBots' prebuilt sandbox
                        tools than the package's; --forget-env drops a variable the service kept;
                        --server-archive: the server's release archive from a file, not a download
  start                 start the server, the web app and the launcher API, then print a pairing link
                        (through the service when one is installed)
  stop                  stop them (and a managed Executor); with a service, it stays stopped
  restart               restart the server (a managed Executor keeps running)
  status [--json]       what blocks Bots (sandbox, sign-in, Executor), then: is it running, on
                        which ports, where its state is, what keeps it running
  status --bots [--json]
                        each Bot: its last run, what waits on you (cards, held channel messages,
                        handoffs, a reply that asks you), its next routine, today's runs, one word
  run                   OpenBots in the foreground: what a service runs
  service install [--cron] | status [--json] | show | restart | uninstall
                        keep OpenBots running across logouts and restarts (a systemd user service,
                        a macOS login item, or cron where there is neither)
  update [<version>] [--yes] [--server-archive FILE]
                        the newest release from GitHub (stable ones only while this one is stable),
                        or exactly <version> (an older one goes back), checked against the release's
                        SHA256SUMS: installed beside this one with the chat server it pins, switched
                        to, and back to this one if it doesn't come up within 2 minutes
  update <release .tgz, folder or https URL> --sha256 <its sha256> [--yes]
                        the same from a release file you have
  uninstall [--yes] [--purge]
                        remove the service, the command and the installed copies; your Bots, chats
                        and logins stay unless --purge
  open [--print] [--no-browser]
                        open a new one-time pairing link in this computer's browser (prints it, with
                        a QR code, where there is no browser: over SSH, no desktop, --print)
  pair [--json]         print a new one-time pairing link for this install's web app (--json: its
                        parts as one line, for \`openbots connect\`)
  pair --forget-origin <port|origin>...   stop allowing a web app origin (--force for the launcher's own)
  pair --phone [--label L]   a one-time code, link and QR code that pair a phone over remote access
  url [--https-port N] [--label L] [--no-qr] [--no-apply] | --plain | off | check | status
                        your phone's URL over Tailscale Serve (your tailnet only): turns it on if it's
                        off (one origin, one \`tailscale serve\` line run for you), then prints the URL,
                        a QR code and a one-use pairing code; --plain prints only the URL
  remote enable [--https-port N] [--router-port N] [--no-apply] | status [--json] | check | off
                        the same as \`url\` without the pairing code (--ports web=…,server=…,launcher=…:
                        the old three-origin setup)
  devices [--json] | --revoke <id> | --revoke-all
                        the phones paired over remote access; sign one (or all) out
  logs [lines] [--raw] [--service]
                        the last lines of the launcher's and the server's logs (secrets redacted; default 60;
                        --raw: the server's lines as it wrote them, no OpenBots names; --service: the service's too)
  sessions [--json] | --revoke <id>
                        the browsers paired with this install (label, paired, last seen, id); sign one out
  token [--json] [--ttl 15m] [--fresh] [--scope S]... | --revoke <id> | --prune
                        a scoped server bearer for scripts (--scope read, or operate: read and act)
  answer <card> --preview | --decision decline | --decision allow --user-approved --expect <hash> [--bot <name>]
                        answer an approval card from the terminal (its id as status --bots shows it):
                        decline needs nothing; allow only with --user-approved, the owner's yes for
                        that card (else NEEDS_USER_APPROVAL, nothing sent); allow is Allow once
  routines [--bot <name>] [--json] | routines run <id>
                        your Bots' routines and when they run next; run one now
  receipts --bot <name> [--limit N] [--json]
                        what a Bot did through your connected apps, newest first, and whether the
                        record is intact
  skills install --to <dir> [--dry-run] [--force]
                        put the openbots skills (status, waiting, approve, routines, receipts) in an
                        agent's skills folder (~/.claude/skills, ~/.agents/skills); keeps files you
                        edited unless --force (backed up first)
  executor setup [--catalog-url U] [--external --url U --key-file F | --fake] | start | stop | status [--json] | off
                        Executor, the vault for connected apps
  tools status | install [--from <dir | file:// URL | https:// URL>] [--force] | record --bwrap <file> --socat <file>
                        the sandbox's own bwrap and socat for hosts without them (<state>/tools): install
                        takes OpenBots' prebuilt ones (Linux x64, carried in this package, sha256-pinned;
                        --from another copy) when the system has none; record takes your own builds
  connect [user@]host [--remote-home DIR] [--print]
                        from your laptop: reach OpenBots on another computer over SSH (the system
                        ssh, one tunnel on the same port numbers) and open a paired link in your
                        browser; Ctrl-C disconnects (\`openbots connect --help\`)
  sign <file>.openbots.json [--key ~/.ssh/id_ed25519] [--github <user>] [--out <file>]
                        add your SSH signature to an exported Bot (OpenSSH 8.0+); the import preview
                        then says who signed it (checked against your GitHub signing keys)
  reset [--confirm <server data dir>]
                        delete this install's server data (every chat and server setting); asks first
  help                  this text

Options:
  --port N              the server's port (default 4773, or the ports the last start recorded)
  --web-port N          the web app's port (default 5174)
  --control-port N      the launcher API's port (default 4779)
  --no-web              start without serving the web app
  --no-service-worker   serve the web app without its offline service worker (and remove one a
                        browser already installed); --service-worker turns it on for a dev stack
  --dev                 the dev stack: ~/opne-bots-dev, the fake agent (contributors)
  --with-claude, --with-codex   dev: turn the real Bots instances on
  --verbose             say more: every step, a failure's whole text, status's full lists
  -h, --help            this text (\`openbots <command> --help\`: that command's)
  -v, --version         the OpenBots release (${VERSION})

Environment: OPEN_BOTS_HOME (state, default ~/.openbots), OPEN_BOTS_DEV_DIR (dev state),
OPEN_BOTS_SERVER_PORT, OPEN_BOTS_WEB_PORT, OPEN_BOTS_CONTROL_PORT (the ports, as the flags),
OPEN_BOTS_SERVER_HOME (the server's data, default inside the state dir),
OPEN_BOTS_SERVER_ARCHIVE (the chat server's archive file, as --server-archive),
OPEN_BOTS_TAILSCALE (the tailscale command, when it isn't on PATH), OPEN_BOTS_BIN_DIR (where setup
puts the openbots command, default ~/.local/bin); the rest are in the install guide.
After a start, later commands use the ports it recorded; a flag that disagrees with a running
install is refused, and a port variable that disagrees is not used (status says so).
\`openbots <command> --help\` shows one command. Docs: https://github.com/${RELEASE_REPO}/tree/main/docs/guide`;

/** Set once the options are read: a `--json` command keeps stdout for its JSON, so progress lines go to stderr. */
let progressToStderr = false;
/** Set while `setup` runs a start or a service install for a person at a terminal: setup says its own few lines. */
let hushed = false;
/**
 * The dev stack is run as `npm run openbots -- <command>` (no `openbots` on PATH in a checkout): every
 * command a line names is spelled that way there, the status words' next steps too (qa-2 g-21).
 * Known from the arguments until the layout is resolved.
 */
let devCli = process.env.OPEN_BOTS_DEV === "1" || process.argv.slice(2).includes("--dev");
const cliWords = (text) => (devCli ? String(text).replaceAll("`openbots ", "`npm run openbots -- ") : text);
const say = (message) => void (hushed || (progressToStderr ? process.stderr : process.stdout).write(cliWords(`[openbots] ${message}\n`)));
/**
 * Run once before an error exits, newest first: a start puts back the ports it recorded, a restart
 * adds that the install it stopped is stopped. A hook may return the message to print instead.
 */
const beforeDie = [];
/** `run` was told to stop (SIGTERM from a service manager): a start that fails because of it is a clean stop, not an error. */
let stopRequested = false;
/** `--verbose`: a failure shows its whole text and stack (read before the options are parsed). */
const verbose = process.argv.includes("--verbose");
/**
 * Every failure ends here: what happened, then its status word and the one next step
 * (statusWords.mjs, docs/guide/troubleshooting.md), never a stack unless `--verbose`. On stderr
 * only, `--json` too: a failing command's stdout stays empty (a script reads the word's line).
 */
function die(message, word = "INTERNAL") {
  if (stopRequested) {
    process.stdout.write("[openbots] stopped while starting\n");
    process.exit(0);
  }
  let text = message;
  for (const hook of beforeDie.splice(0).reverse()) {
    try {
      text = hook(text) ?? text;
    } catch {
      // never in the way of the error itself
    }
  }
  process.stderr.write(cliWords(failureText(text, word, { verbose }).lines));
  process.exit(1);
}
// An error nothing caught is a bug's, not the owner's: one line and INTERNAL (the stack with --verbose).
process.on("uncaughtException", (error) => die(verbose ? error : (error?.message ?? String(error)), wordOf(error, "INTERNAL")));
process.on("unhandledRejection", (error) => die(verbose ? error : (error?.message ?? String(error)), wordOf(error, "INTERNAL")));

/** The launcher's options (`parseArgs`); unset means the command's own default. */
const OPTIONS = {
  help: { type: "boolean", short: "h", default: false },
  // a failure's whole text and stack (die() reads process.argv itself, before this parse)
  verbose: { type: "boolean", default: false },
  version: { type: "boolean", short: "v", default: false },
  dev: { type: "boolean", default: process.env.OPEN_BOTS_DEV === "1" },
  // No defaults: unset means "the recorded port, else the default" (ports.mjs resolvePorts).
  port: { type: "string" },
  "web-port": { type: "string" },
  "control-port": { type: "string" },
  "no-web": { type: "boolean", default: false },
  // The installable app's service worker: on for `openbots start`, off for a dev stack (the
  // shared dev web app serves a built bundle that QA agents share), OPEN_BOTS_SERVICE_WORKER=0|1.
  "service-worker": { type: "boolean", default: false },
  "no-service-worker": { type: "boolean", default: false },
  // pair: leave the shared origins.json alone (a link to a control-API sidecar that allows its bot-web itself).
  "no-origins": { type: "boolean", default: false },
  // pair: remove leftover bot-web origins (a QA run's `pair --web-port N`) instead of pairing.
  "forget-origin": { type: "string", multiple: true },
  // pair --forget-origin: also the launcher's own bot-web. tools install: even where tools work.
  force: { type: "boolean", default: false },
  "web-root": { type: "string" },
  "with-claude": { type: "boolean", default: false },
  "with-codex": { type: "boolean", default: false },
  scope: { type: "string", multiple: true },
  json: { type: "boolean", default: false },
  // status --bots: each Bot's last run, what waits on you, its next routine, today's runs, one health word
  bots: { type: "boolean", default: false },
  // answer <card> --decision allow|decline [--user-approved]; routines, receipts and answer: --bot <name or slug>; receipts --limit N
  decision: { type: "string" },
  "user-approved": { type: "boolean", default: false },
  // answer <card> --preview: the exact target and its hash, nothing sent; allow sends with --expect <hash>
  preview: { type: "boolean", default: false },
  expect: { type: "string" },
  bot: { type: "string" },
  limit: { type: "string" },
  // skills install --to <dir> [--dry-run] [--force]
  to: { type: "string" },
  "dry-run": { type: "boolean", default: false },
  // open (and start, setup): print the link instead of opening a browser; --no-browser too.
  print: { type: "boolean", default: false },
  "no-browser": { type: "boolean", default: false },
  // logs: the lines as the files hold them (secrets still redacted), no product-name rewrite.
  raw: { type: "boolean", default: false },
  ttl: { type: "string" },
  revoke: { type: "string" },
  prune: { type: "boolean", default: false },
  fresh: { type: "boolean", default: false },
  // reset: the T3 home to delete, typed out.
  confirm: { type: "string" },
  // tools record …
  bwrap: { type: "string" },
  socat: { type: "string" },
  // tools install --from <dir | file:// URL | https:// URL> (OpenBots' prebuilt tools; --force too)
  from: { type: "string" },
  // sign <file> --key <ssh key> --github <user> --out <file>
  key: { type: "string" },
  github: { type: "string" },
  out: { type: "string" },
  // openbots executor setup …
  external: { type: "boolean", default: false },
  fake: { type: "boolean", default: false },
  url: { type: "string" },
  "key-file": { type: "string" },
  "data-dir": { type: "string" },
  fixture: { type: "string" },
  "executor-port": { type: "string" },
  "catalog-url": { type: "string" },
  "no-apps": { type: "boolean", default: false },
  // url …, remote enable …, pair --phone, devices …
  ports: { type: "string" },
  "gate-port": { type: "string" },
  "router-port": { type: "string" },
  "https-port": { type: "string" },
  // url and remote enable run the one `tailscale serve` line themselves; --no-apply only prints it.
  // --apply (phase C's way to run them) is still accepted, and changes nothing.
  apply: { type: "boolean", default: false },
  "no-apply": { type: "boolean", default: false },
  plain: { type: "boolean", default: false },
  "no-qr": { type: "boolean", default: false },
  phone: { type: "boolean", default: false },
  label: { type: "string" },
  "revoke-all": { type: "boolean", default: false },
  // start from a service (cron's lines): --quiet prints no pairing link, --if-stopped starts only
  // an install that is down and wasn't stopped by hand, --from-service applies config/service.env.
  quiet: { type: "boolean", default: false },
  "if-stopped": { type: "boolean", default: false },
  "from-service": { type: "boolean", default: false },
  // setup, service, update, uninstall
  yes: { type: "boolean", short: "y", default: false },
  check: { type: "boolean", default: false },
  "no-service": { type: "boolean", default: false },
  // setup, for the desktop app only (not in the help): no service now, and no "no" kept (setup.mjs serviceChoice)
  "service-later": { type: "boolean", default: false },
  "bin-dir": { type: "string" },
  name: { type: "string" },
  cron: { type: "boolean", default: false },
  purge: { type: "boolean", default: false },
  // update: the release's expected sha256 (a .tgz's, a URL's, or an unpacked folder's SHA256SUMS)
  sha256: { type: "string" },
  // setup: drop a variable from config/service.env (repeatable); nothing else removes one
  "forget-env": { type: "string", multiple: true },
  // setup: where OpenBots' prebuilt sandbox tools come from (a dir or https URL, as `tools install --from`)
  "tools-from": { type: "string" },
  // setup, update: the chat server's release archive from a file (checked against the pin), not downloaded
  "server-archive": { type: "string" },
  // logs --service: the service manager's log too
  service: { type: "boolean", default: false },
};

// `connect` runs on the laptop, usually where no OpenBots is installed (`npx openbots connect`):
// its own options, no state directory, nothing of this launcher's layout (src/connect.mjs).
// Found wherever it sits after the launcher's own options (`npm run openbots -- connect` puts `--dev`
// first); what comes after it is connect's alone, and a `--help` before it asks for connect's help.
const connectAt = firstPositionalIndex(process.argv.slice(2));
if (connectAt >= 0 && process.argv[2 + connectAt] === "connect") {
  const before = process.argv.slice(2, 2 + connectAt);
  const askedHelp = before.includes("--help") || before.includes("-h");
  const { connectMain } = await import("../src/connect.mjs");
  process.exit(await connectMain([...(askedHelp ? ["--help"] : []), ...process.argv.slice(3 + connectAt)], { qr: terminalQr, cli: "openbots connect" }));
}

/** Where the command's name is in `args`: past the options, and a value each string option takes. -1 for none. */
function firstPositionalIndex(args) {
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--") return index + 1 < args.length ? index + 1 : -1;
    if (!arg.startsWith("-") || arg === "-") return index;
    if (arg.startsWith("--") && !arg.includes("=") && OPTIONS[arg.slice(2)]?.type === "string") index += 1;
  }
  return -1;
}

/** The closest of `names` to `typed`: one it starts, or at most two letters off (a swap counts once); null when none is close. */
function nearest(typed, names) {
  const distance = (a, b) => {
    const rows = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
    for (let j = 1; j <= b.length; j += 1) rows[0][j] = j;
    for (let i = 1; i <= a.length; i += 1) {
      for (let j = 1; j <= b.length; j += 1) {
        rows[i][j] = Math.min(rows[i - 1][j] + 1, rows[i][j - 1] + 1, rows[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) rows[i][j] = Math.min(rows[i][j], rows[i - 2][j - 2] + 1);
      }
    }
    return rows[a.length][b.length];
  };
  const word = String(typed).toLowerCase();
  if (word.length < 2) return null;
  const ranked = names.map((name) => ({ name, far: name.startsWith(word) ? 0 : distance(word, name) })).filter((entry) => entry.far <= (word.length <= 5 ? 1 : 2));
  return ranked.sort((a, b) => a.far - b.far)[0]?.name ?? null;
}

/** parseArgs' refusal as a person reads it: the option, and the one it was likely meant to be (qa-2 g-16). */
function optionProblem(error) {
  const option = /'([^' ]+)/.exec(error?.message ?? "")?.[1] ?? "";
  if (error?.code === "ERR_PARSE_ARGS_UNKNOWN_OPTION") {
    if (/^-\d+$/.test(option)) return `unknown option ${option}: a number goes without the dash (\`openbots logs ${option.slice(1)}\`)`;
    const guess = nearest(option.replace(/^-+/, ""), Object.keys(OPTIONS));
    return `unknown option ${option}${guess ? `: did you mean --${guess}?` : ""}`;
  }
  if (error?.code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE") return /does not take/.test(error.message) ? `${option} takes no value` : `${option} needs a value (${option} <value>)`;
  return String(error?.message ?? error).split("\n")[0];
}

let parsed;
try {
  parsed = parseArgs({
    allowPositionals: true,
    options: OPTIONS,
  });
} catch (error) {
  // The USAGE line under it already says to run `openbots --help`.
  die(optionProblem(error), "USAGE");
}
const { values, positionals } = parsed;
progressToStderr = values.json;
if (values.version || positionals[0] === "version") {
  process.stdout.write(`openbots ${VERSION}\n`);
  process.exit(0);
}
const KNOWN_COMMANDS = new Set(["start", "stop", "restart", "status", "pair", "open", "logs", "sessions", "token", "executor", "tools", "reset", "remote", "url", "devices", "run", "service", "setup", "update", "uninstall", "sign", "answer", "routines", "receipts", "skills"]);
/** `unknown command "strat": did you mean `openbots start`?` (the USAGE line under it says `openbots --help`). */
const unknownCommand = (name) => {
  const guess = nearest(name, [...KNOWN_COMMANDS, "connect", "help", "version"]);
  return `unknown command ${JSON.stringify(name)}${guess ? `: did you mean \`openbots ${guess}\`?` : ""}`;
};

/**
 * `openbots <command> --help`, `openbots help <command>`, `openbots <command> help`: that command's
 * own entries of USAGE (every one that starts with its name), not the whole text (qa-2 g-15).
 */
function commandHelp(name) {
  const lines = USAGE.split("\n");
  const from = lines.indexOf("Commands:") + 1;
  const entries = [];
  for (const line of lines.slice(from, lines.indexOf("", from))) {
    if (/^ {2}\S/.test(line)) entries.push([line]);
    else entries.at(-1)?.push(line);
  }
  const own = entries.filter((entry) => entry[0].trim().split(/[\s[]/)[0] === name);
  if (own.length === 0) return null;
  const text = own.flatMap(([first, ...rest]) => [`  openbots ${first.slice(2)}`, ...rest.map((line) => `         ${line}`)]);
  return `${text.join("\n")}\n\nEvery command also takes --port N, --web-port N, --control-port N (this install's own by default), --dev and --verbose.\n\`openbots --help\` lists every command.`;
}

const helpTopic = positionals[0] === "help" ? positionals[1] : positionals[0];
if (values.help || positionals[0] === "help" || (KNOWN_COMMANDS.has(positionals[0]) && positionals[1] === "help")) {
  if (helpTopic !== undefined && helpTopic !== "help" && !KNOWN_COMMANDS.has(helpTopic) && helpTopic !== "connect") die(unknownCommand(helpTopic), "USAGE");
  process.stdout.write(`${(helpTopic === undefined || helpTopic === "help" ? null : commandHelp(helpTopic)) ?? USAGE}\n`);
  process.exit(0);
}
if (positionals[0] !== undefined && !KNOWN_COMMANDS.has(positionals[0])) die(unknownCommand(positionals[0]), "USAGE");
/** How many words each command takes after its name; more is a mistake said, never ignored (`openbots stop now`; qa-2 g-16). */
const COMMAND_WORDS = { logs: 1, sign: 1, answer: 1, update: 1, executor: 1, tools: 1, remote: 1, url: 1, service: 1, skills: 1, routines: 2 };
if (positionals[0] !== undefined && positionals.length - 1 > (COMMAND_WORDS[positionals[0]] ?? 0)) {
  const extra = positionals.slice(1 + (COMMAND_WORDS[positionals[0]] ?? 0));
  die(`\`openbots ${positionals[0]}\` doesn't take ${extra.map((word) => JSON.stringify(word)).join(" ")} (\`openbots ${positionals[0]} --help\` says what it takes)`, "USAGE");
}

let layout;
try {
  layout = resolveLayout({ dev: values.dev });
} catch (error) {
  die(error.message, wordOf(error, "NOT_ISOLATED"));
}
devCli = layout.dev;
// `npx openbots` with nothing installed sets it up (install-v04 §3.1); otherwise a bare command is `status`.
// "Nothing installed" is no installed launcher (an uninstall keeps the data, not the install).
const command = positionals[0] ?? (PACKAGED && !layout.dev && !fs.existsSync(appPaths(layout).launcher) && process.stdin.isTTY && process.stdout.isTTY ? "setup" : "status");
// Another copy this one hands the command to gets it spelled out: it decides nothing again.
const handedArgs = handOffArgs(process.argv.slice(2), command, positionals[0]);
// A service doesn't inherit a shell: `run` and the cron lines' `--from-service` apply the PATH and
// the provider variables setup saved (serviceEnv.mjs), before anything resolves a program.
// This host's own settings (config/host.env) follow, on every command and both layouts, last so they win.
let hostSettings = [];
try {
  if (!layout.dev && (command === "run" || values["from-service"])) applyServiceEnv(layout);
  hostSettings = applyHostEnv(layout);
  // host.env may set what shapes the layout under the root (the dedicated $HOME, the server's data): again with it.
  if (hostSettings.some((name) => HOST_LAYOUT_VARIABLES.includes(name))) layout = resolveLayout({ dev: values.dev });
} catch (error) {
  die(error.message, wordOf(error, "BAD_SETTING"));
}
// Run by the desktop app (its Electron as Node): the install's command follows the app to wherever it is now.
if (PACKAGED && !layout.dev && process.versions.electron && fs.existsSync(appPaths(layout).current)) {
  try {
    linkRuntime(layout);
    // What Claude starts for the Bots runs on Node through this, never the app's GUI (env.mjs nodeCommand).
    process.env.OPEN_BOTS_NODE = writeNodeShim(layout);
  } catch {
    // the command keeps its old link; setup repairs it
  }
}
// The release package run from somewhere else (npx's cache, an `npm i -g`) while an install exists:
// that install's launcher answers, so there is one OpenBots per state dir (install-v04 §3.1).
if (PACKAGED && !layout.dev && !["setup", "update", "uninstall"].includes(command)) {
  const installed = appPaths(layout).launcher;
  if (fs.existsSync(installed) && canonicalPath(installed) !== canonicalPath(path.join(APP_DIR, "bin", "openbots.mjs"))) {
    const delegated = spawnSync(process.execPath, [installed, ...handedArgs], { stdio: "inherit", env: process.env });
    process.exit(delegated.status ?? 1);
  }
}
const pidFile = path.join(layout.runDir, "supervisor.pid");
const statePath = path.join(layout.runDir, "state.json");
const lockFile = path.join(layout.runDir, "start.lock");
// The server's output. It was t3.log before 0.2.0: `start` renames it (migrateServerLog), `logs` reads either.
const serverLog = path.join(layout.logDir, "server.log");
const legacyServerLog = path.join(layout.logDir, "t3.log"); // t3-copy-ok: the log's old file name, read and renamed only
const supervisorLog = path.join(layout.logDir, "supervisor.log");
const settingsFile = path.join(layout.t3Home, "userdata", "settings.json");

// `openbots status | head` must not crash with EPIPE.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw error;
});

// The ports: a flag, else OPEN_BOTS_*_PORT, else what this install's last start recorded, else
// the defaults (ports.mjs). Recorded ports outlive a stop, so a plain `start` comes back on them.
const recordedPorts = readRecordedPorts(layout);
let ports;
try {
  ports = resolvePorts({ flags: values, env: process.env, recorded: recordedPorts });
} catch (error) {
  // A flag's value is this command's mistake (USAGE); a variable's or a file's is a setting (qa-2 g-16).
  die(error.message, error.message.startsWith("--") ? "USAGE" : wordOf(error, "BAD_SETTING"));
}
let t3Port = ports.t3.port;
let webPort = ports.web.port;
let ctlPort = ports.control.port;
let t3Url = `http://127.0.0.1:${t3Port}`;
let webUrl = `http://127.0.0.1:${webPort}`;

// Every command checks isolation before touching files or the network. Then
// make sure the run directory exists: the lock lives there, and a fresh state
// directory (first clone, CI) has none yet.
try {
  assertIsolated(layout, [t3Port, webPort, ctlPort]);
} catch (error) {
  die(error.message, wordOf(error, "NOT_ISOLATED"));
}
fs.mkdirSync(layout.runDir, { recursive: true, mode: 0o700 });

/**
 * An install's first start (nothing recorded, nothing running): default ports another program or
 * another OpenBots install holds move to free ones (ports.mjs firstStartPorts), which the start
 * records for every later command. The dev stack keeps its fixed ports and says when one is busy.
 */
async function chooseFirstStartPorts() {
  if (layout.dev || recordedPorts !== null || supervisorAlive(readPid())) return;
  const roots = [resolveLayout({ dev: false, env: { ...process.env, OPEN_BOTS_HOME: "" } }).root, resolveLayout({ dev: true }).root];
  const chosen = await firstStartPorts(ports, {
    taken: async (port) => (await busyPorts({ t3: { port } }, ["t3"], { holder: () => null })).length > 0,
    reserved: otherInstallPorts(roots, layout.root),
  });
  const moved = Object.keys(chosen).filter((key) => chosen[key].port !== ports[key].port);
  if (moved.length === 0) return;
  try {
    assertIsolated(layout, [chosen.t3.port, chosen.web.port, chosen.control.port]);
  } catch (error) {
    die(error.message, wordOf(error, "NOT_ISOLATED"));
  }
  const label = { t3: "server", web: "web app", control: "launcher API" };
  say(`the usual ports are taken here, so this install uses ${moved.map((key) => `${label[key]} :${chosen[key].port}`).join(", ")} (remembered)`);
  ports = chosen;
  t3Port = ports.t3.port;
  webPort = ports.web.port;
  ctlPort = ports.control.port;
  t3Url = `http://127.0.0.1:${t3Port}`;
  webUrl = `http://127.0.0.1:${webPort}`;
}

/** The OPEN_BOTS_*_PORT values a command set aside for the recorded ports (`status` says so). */
let setAside = [];

/**
 * An OPEN_BOTS_*_PORT variable is the shell's, not this command's: where one disagrees with the
 * ports this install recorded, `keys` use the recorded ones (a flag is the command's own: refused,
 * below). `whileRunning`: only while the install is up (every command); `restart` always keeps
 * them, so a variable never moves an install silently (qa-2 g-02, g-03).
 */
function setAsideVariables({ keys, whileRunning = true }) {
  if (recordedPorts === null || (whileRunning && !supervisorAlive(readPid()))) return;
  const fromVariables = portConflicts(ports, recordedPorts, keys).filter((entry) => !entry.source.startsWith("--"));
  if (fromVariables.length === 0) return;
  for (const entry of fromVariables) ports = { ...ports, [entry.key]: { port: entry.recorded, source: "recorded" } };
  setAside = [...setAside, ...fromVariables];
  t3Port = ports.t3.port;
  webPort = ports.web.port;
  ctlPort = ports.control.port;
  t3Url = `http://127.0.0.1:${t3Port}`;
  webUrl = `http://127.0.0.1:${webPort}`;
  // The recorded ports pass the same isolation check (never the owner's reserved ports).
  try {
    assertIsolated(layout, [t3Port, webPort, ctlPort]);
  } catch (error) {
    die(error.message, wordOf(error, "NOT_ISOLATED"));
  }
}

/**
 * A running install keeps the ports it started on: a port flag that disagrees is refused, so a
 * command never talks to, or links to, another stack on this machine; a variable that disagrees
 * is set aside for the recorded port (setAsideVariables). In dev the web and launcher-API ports
 * may differ (a worktree's own bot-web, a control-API sidecar on the same state), which `pair`
 * then checks (verifyPairTargets).
 */
function refuseConflictingPorts({ keys }) {
  if (recordedPorts === null || !supervisorAlive(readPid())) return;
  setAsideVariables({ keys });
  const conflicts = portConflicts(ports, recordedPorts, keys);
  if (conflicts.length > 0) {
    die(
      `this install (${layout.root}) is running on server :${recordedPorts.t3}, web app :${recordedPorts.web}, launcher API :${recordedPorts.control}: ${describeConflicts(conflicts)}. ` +
        "Drop the flag (commands use the recorded ports), or `openbots restart` with the new ports to move it.",
      "PORT_CONFLICT",
    );
  }
}

/**
 * The dev server is shared by every git worktree of this repo, so point the
 * fake provider at the *main* checkout's copy (worktrees come and go).
 */
function fakeAgentPath() {
  const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: REPO_ROOT,
    encoding: "utf8",
  });
  const mainRoot = common.status === 0 ? path.dirname(common.stdout.trim()) : REPO_ROOT;
  for (const root of [mainRoot, REPO_ROOT]) {
    const candidate = path.join(root, "packages", "fake-agent", "src", "main.ts");
    if (fs.existsSync(candidate) && fs.existsSync(path.join(root, "packages", "fake-agent", "node_modules"))) return candidate;
  }
  return path.join(REPO_ROOT, "packages", "fake-agent", "src", "main.ts");
}

function readPid() {
  return readPidFile(pidFile);
}

/** True for a live process that is our supervisor for this state directory. */
function supervisorAlive(pid) {
  return ourLivePid(pid, path.join(layout.runDir, "supervisor.json")) !== null;
}

async function descriptor() {
  try {
    const response = await fetch(`${t3Url}/.well-known/t3/environment`, { signal: AbortSignal.timeout(2000) });
    return response.ok ? await response.json() : null;
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForHealth(pid, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const env = await descriptor();
    if (env) return env;
    if (!supervisorAlive(pid)) return null;
    await sleep(500);
  }
  return null;
}

const START_TIMEOUT_MS = 120_000;

/** `file`'s bytes from `offset` on (at most the last MB), as text; "" when it has none. */
function readFrom(file, offset) {
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const size = fs.fstatSync(fd).size;
    const from = Math.max(offset, size - 1024 * 1024);
    if (size <= from) return "";
    const buffer = Buffer.alloc(size - from);
    fs.readSync(fd, buffer, 0, buffer.length, from);
    return buffer.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

const fileSize = (file) => fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;

function readState() {
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    return null; // none yet, or caught mid-write
  }
}

/**
 * After `start` spawned the supervisor: the server healthy and the supervisor's own listeners
 * (`keys`: the web app's, the launcher API's) bound, or why not: `{ env }`, or `{ problem }` (a
 * port taken meanwhile, or a listener that failed; ports.mjs startupProblem), `{ died: true }`,
 * `{ timedOut: true }`. `serverLogFrom`: the server log's size when this start began. An answer on
 * the server's port counts only from a socket this supervisor's process group holds
 * (serverGuard.mjs; failing closed on Linux): a program that took the port and answers the
 * server's /.well-known path is a taken port, not a started server.
 */
async function waitForStart(pid, { keys, serverLogFrom }) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  const taken = { ports: [{ key: "t3", label: "server", port: t3Port, code: "EADDRINUSE" }], other: [] };
  const ours = createServerGuard({ port: t3Port, pids: () => processGroup(pid) });
  while (Date.now() < deadline) {
    const state = readState();
    const problem = startupProblem({ serverLog: readFrom(serverLog, serverLogFrom), state, ports, keys });
    if (problem.ports.length > 0 || problem.other.length > 0) return { problem };
    if (!supervisorAlive(pid)) return { died: true };
    const env = await descriptor();
    if (env) {
      const verdict = ours.check();
      if (!verdict.ok && verdict.exposed) return { problem: taken };
      if (verdict.ok && listenersSettled(state, keys)) return { env };
    }
    await sleep(500);
  }
  return { timedOut: true };
}

/** Puts back the ports this install had before a start that failed (none: no ports.json). */
function restoreRecordedPorts() {
  if (recordedPorts !== null) writeRecordedPorts(layout, recordedPorts);
  else fs.rmSync(path.join(layout.runDir, "ports.json"), { force: true });
}

function clearRunFiles() {
  fs.rmSync(pidFile, { force: true });
  fs.rmSync(statePath, { force: true });
}

/**
 * The server's log was logs/t3.log: before a start (no supervisor of this install writes it then),
 * an old one becomes logs/server.log, unless both exist (an older launcher started this install
 * since), when `logs` shows the newer one.
 */
function migrateServerLog() {
  if (!fs.existsSync(legacyServerLog)) return;
  try {
    // Both there (an older launcher started this install since): the old one goes, since server
    // logs hold the server's startup secrets and nothing reads t3.log once server.log exists.
    if (fs.existsSync(serverLog)) fs.rmSync(legacyServerLog, { force: true });
    else fs.renameSync(legacyServerLog, serverLog);
  } catch {
    // left as it is: `logs` reads it there too
  }
}

/**
 * Where this install keeps its state, for start and status. The server's data dir is named only
 * when OPEN_BOTS_SERVER_HOME put it somewhere of the user's own: its default spot inside the state
 * dir keeps the server's own name (it holds the live chat database; `reset` shows it, to be typed back).
 */
function stateLine() {
  const inside = path.resolve(layout.t3Home) === path.join(layout.root, layout.dev ? "t3home" : "t3");
  // `~/…` as `status` says it (mac-pass: `start` printed the full path, `status` the short one).
  return inside ? `state ${homeShort(layout.root)} (the server's data and the Bot folders are in it)` : `state ${homeShort(layout.root)}; server data ${homeShort(layout.t3Home)}`;
}

/** The server's log `logs` shows: logs/server.log, or the older logs/t3.log if that is newer (or the only one). */
function currentServerLog() {
  const mtime = (file) => {
    try {
      return fs.statSync(file).mtimeMs;
    } catch {
      return null;
    }
  };
  const now = mtime(serverLog);
  const old = mtime(legacyServerLog);
  return old !== null && (now === null || old > now) ? legacyServerLog : serverLog;
}

/**
 * Before T3 starts (t3Settings.mjs): T3's built-in `codex` and `claudeAgent` instances off, each on
 * an empty home of its own (never the user's ~/.codex or ~/.claude), in dev and prod; T3's text
 * generation (thread titles, git texts) on the bots instance; in dev also the fake agent as the
 * default provider, with claude-bots off unless asked for (`--with-claude`; codex-bots: `--with-codex`).
 */
function writeT3Settings() {
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true });
  let settings = {};
  try {
    settings = JSON.parse(fs.readFileSync(settingsFile, "utf8"));
  } catch (error) {
    // A file T3 cannot parse either: dev starts over. Prod keeps the user's file, and T3 must not
    // start on it: T3 would use its defaults, which run codex and claudeAgent on ~/.codex and ~/.claude.
    if (error.code !== "ENOENT" && !layout.dev) {
      die(`${settingsFile} is not valid JSON, and the server would start on its defaults (its built-in Codex and Claude on your own ~/.codex and ~/.claude). Fix or remove the file, then start again.`, "BAD_SETTING");
    }
    settings = {};
  }
  const paths = controlPaths(layout);
  const dev = layout.dev ? { withClaude: values["with-claude"] === true, withCodex: values["with-codex"] === true, fakeAgent: { commandPath: process.execPath, commandArgs: [fakeAgentPath()] } } : null;
  // Titles on a model that resolves here (the bots settings' modelOverrides): any other would run Opus.
  const models = botsModelsInfo(readT3Settings(path.join(paths.claudeBotsDir, "settings.json")));
  const builtInHomes = builtInInstanceHomes(paths.builtInHomesDir);
  for (const home of Object.values(builtInHomes)) fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  // The bots instance's managed environment for T3's own environment (the server's PATH, the dedicated $HOME).
  const botsPlan = botsLauncherPlan({ env: process.env, toolsBin: sandboxToolsBin(paths), home: layout.userHome, serverHome: layout.serverHome, botTmp: layout.botTmpDir });
  const botsEnvironment = botsPlan.environment;
  // The owner's Claude settings unreadable just now (null): their variables on the instance stay as they are until the next look.
  const ownerProviderNames = botsPlan.owner === null ? null : readOwnerProviderNames(paths.controlDir);
  // codex-bots' too (its PATH, the same home pointers and the host's extra environment).
  const codexEnvironment = codexProviderEnvironment(paths, { env: process.env });
  // Keep-awake only where the server's sleep inhibitor works here: else it warns on every turn (qa-2).
  const next = launcherT3Settings(settings, { dev, models, builtInHomes, botsEnvironment, ownerProviderNames, codexEnvironment, keepAwake: keepAwakeWorks() });
  fs.writeFileSync(settingsFile, `${JSON.stringify(next, null, 2)}\n`);
  if (botsPlan.owner !== null) writeOwnerProviderNames(paths.controlDir, botsPlan.owner);
  if (models.restricted) say(`chat titles run on ${next.textGenerationModelSelection.instanceId} / ${next.textGenerationModelSelection.model}`);
}

/** The pinned server's command (runtime.mjs resolveT3), or one line saying what to run: never a stack. */
function serverCommand() {
  try {
    return resolveT3(layout, say);
  } catch (error) {
    die(error.message, wordOf(error, "SERVER_MISSING"));
  }
}

/** The server's home is made by the first `start`: before it there is no server data to read or write. */
const neverStarted = () => !fs.existsSync(layout.t3Home);
const NEVER_STARTED = () => `this install (${layout.root}) hasn't started yet; start it first (\`openbots start\`)`;

function t3Cli(args, { throws = false } = {}) {
  // Its CLI runs in the server's home: before a first start there is none (spawn ENOENT), so say so
  // first, before installing the server's runtime for a command that can't work.
  if (neverStarted()) {
    if (throws) throw new Error(NEVER_STARTED());
    die(NEVER_STARTED(), "SERVER_NOT_RUNNING");
  }
  const t3 = serverCommand();
  const result = spawnSync(t3.command, [...args, "--base-dir", layout.t3Home], {
    cwd: layout.t3Home,
    encoding: "utf8",
    env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }),
  });
  if (result.status !== 0) {
    const output = result.stderr || result.stdout || result.error?.message;
    // A full disk is said as one, not as the server's stack (qa-3 h-05): running it again can't help.
    const full = diskFullText(output) ? diskProblem(layout.t3Home, { shown: homeShort(layout.t3Home), failed: true }) : null;
    if (full !== null) {
      const text = `${full.text}, so the server couldn't save anything: free up some space on it, then run this again`;
      if (throws) throw Object.assign(new Error(text), { word: "DISK_FULL" });
      die(text, "DISK_FULL");
    }
    const message = `the server's \`${args.join(" ")}\` failed:\n${output}`;
    // A caller that cleans up after it (operateSession.mjs's revoke) gets an error, not an exit.
    if (throws) throw new Error(message);
    die(message, "SERVER_COMMAND_FAILED");
  }
  return result.stdout.trim();
}

/** `browserId`: the launcher token the link's ticket will make (control/browsers.mjs), named in the server pairing's label. */
function mintPairing(browserId = null) {
  const raw = t3Cli(["auth", "pairing", "create", "--json", "--ttl", values.ttl ?? DEFAULT_PAIRING_TTL, "--label", browserId === null ? "bot-web" : browserSessionLabel(browserId)]);
  const parsed = JSON.parse(raw.slice(raw.indexOf("{")));
  const token = parsed.credential ?? parsed.token ?? parsed.pairingToken;
  if (typeof token !== "string") die(`unexpected pairing output: ${raw}`, "SERVER_COMMAND_FAILED");
  return token;
}

/** This install's T3 environment id (T3 writes it on its first start), or null. */
function ownEnvironmentId() {
  try {
    return fs.readFileSync(path.join(layout.t3Home, "userdata", "environment-id"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

/** This install's running supervisor's pid, or null. */
function liveSupervisor() {
  const pid = readPid();
  return supervisorAlive(pid) ? pid : null;
}

/**
 * Is the T3 on `t3Port` this install's, by who holds the socket (listener.mjs; Linux): a process
 * in the running supervisor's process group (T3 runs in it). `{ supported: false }` elsewhere.
 */
function t3Listener() {
  const pid = liveSupervisor();
  return checkListener(t3Port, { pids: pid === null ? [] : processGroup(pid) });
}

function readSupervisorConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(layout.runDir, "supervisor.json"), "utf8"));
  } catch {
    return null;
  }
}

/** The /openbots.json the web app on `webPort` serves (the launcher's static server and the dev Vite both do), or null. */
async function webIdentity() {
  return fetch(`http://127.0.0.1:${webPort}/openbots.json`, { signal: AbortSignal.timeout(2000), redirect: "error" })
    .then((response) => (response.ok && /json/.test(response.headers.get("content-type") ?? "") ? response.json() : null))
    .catch(() => null);
}

/**
 * Where a dev bot-web Vite of this repository runs (`npm run dev:web` starts it in
 * vendor/t3code/apps/bot-web): apps/bot-web and vendor/t3code/apps/bot-web of every git worktree of
 * it, since the shared dev Vite runs from the main checkout while builders pair from worktrees.
 */
function devBotWebDirs() {
  const roots = new Set([REPO_ROOT]);
  const listed = spawnSync("git", ["-C", REPO_ROOT, "worktree", "list", "--porcelain"], { encoding: "utf8" });
  if (listed.status === 0) {
    for (const line of listed.stdout.split("\n")) if (line.startsWith("worktree ")) roots.add(line.slice("worktree ".length));
  }
  return [...roots].flatMap((root) => [path.join(root, "apps", "bot-web"), path.join(root, "vendor", "t3code", "apps", "bot-web")]).map(canonicalPath);
}

/**
 * Dev only: the web app on the port may be a bot-web Vite (`OPEN_BOTS_WEB_PORT=5174 npm run
 * dev:web`, its own process group) instead of the supervisor, whose own static server then can't
 * bind the port. Accepted when every process holding the port is this user's and runs in a bot-web
 * dir of this repository (its cwd, or a path in its argv), and the page's /openbots.json names this
 * install's T3. Anything else is refused, as in prod (where only the supervisor may hold it).
 */
async function devViteHolds(web) {
  if (!layout.dev || web.holders.length === 0) return { ok: false, why: null };
  const dirs = devBotWebDirs();
  // A process's cwd can be unknown (macOS `ps` doesn't report it): then only its argv can place it.
  const inside = (p) => typeof p === "string" && dirs.some((dir) => p === dir || p.startsWith(`${dir}${path.sep}`));
  const strangers = web.holders.filter((pid) => {
    const info = processInfo(pid);
    return info === null || !(inside(info.cwd) || info.argv.some((arg) => path.isAbsolute(arg) && inside(canonicalPath(arg))));
  });
  if (strangers.length > 0) return { ok: false, why: `pid ${strangers.join(", ")} is not a bot-web dev server of this checkout` };
  const identity = await webIdentity();
  if (identity?.defaultServerUrl !== t3Url) {
    return { ok: false, why: `a bot-web dev server whose /openbots.json names ${typeof identity?.defaultServerUrl === "string" ? identity.defaultServerUrl : "no server"}, not ${t3Url} (start it with OPEN_BOTS_DEFAULT_SERVER_URL=${t3Url})` };
  }
  return { ok: true, why: null };
}

/**
 * Before a link carries this install's pairing code and launcher token (fresh-install QA FI-03 and
 * its security review). Nothing secret is sent to check any of them:
 * - the T3 at its host is this install's: its environment id, and on Linux its socket is held in
 *   this install's supervisor's process group (the id alone is public, so a listener could replay it);
 * - the launcher API at `control=` proves it holds this install's token without receiving it (the
 *   challenge, challenge.mjs), and on Linux this install's supervisor holds the socket (a dev
 *   control-API sidecar on another port: a process of this user);
 * - the web app the link opens (it reads the code and the token from the fragment) is this install's:
 *   in prod its own port only; in dev another port (a worktree's bot-web) unless that port serves
 *   another launcher's bundle; on Linux no other user's process (and, when the supervisor serves the
 *   web app there, the supervisor) listens on it.
 */
async function verifyPairTargets() {
  // Never started (nothing recorded, no supervisor): what answers on the default ports is another install's.
  if (recordedPorts === null && liveSupervisor() === null && ports.t3.source === "default") die(`this install (${layout.root}) hasn't started yet; start it first (\`openbots start\`)`, "SERVER_NOT_RUNNING");
  const env = await descriptor();
  // "drop --port" only when a --port was given; stopped meanwhile (a `stop` after a restart): said as that (qa-2 g-16, g-20).
  const notRunning = () => {
    const asked = ports.t3.source === "--port" && recordedPorts !== null && recordedPorts.t3 !== t3Port ? `, or drop --port (this install runs on :${recordedPorts.t3})` : "";
    const down = recordedPorts === null ? "this install hasn't started yet" : "this install isn't running (it was stopped)";
    die(liveSupervisor() === null ? `${down}; \`openbots start\` starts it${asked}` : `the server does not answer at ${t3Url}${asked}`, "SERVER_NOT_RUNNING");
  };
  if (!env) notRunning();
  const own = ownEnvironmentId();
  if (own !== null && env.environmentId !== own) {
    die(`another server answers at ${t3Url} (environment ${env.environmentId}; this install's is ${own}). This install runs on :${recordedPorts?.t3 ?? "?"}; drop --port.`, "NOT_THIS_INSTALL");
  }
  const supervisorPid = liveSupervisor();
  const t3 = t3Listener();
  // It answered, then nothing listens: stopped just now (a `stop` meanwhile), not another program (qa-2 g-20).
  if (t3.supported && t3.listening === false) notRunning();
  if (t3.supported && !t3.ok) die(`${t3.reason}: not this install's server, and a link would hand it this install's pairing code. ${supervisorPid === null ? "Start this install first (`openbots start`)." : `This install's server runs under supervisor ${supervisorPid}.`}`, "NOT_THIS_INSTALL");
  const controlDir = controlPaths(layout).controlDir;
  const token = fs.existsSync(controlDir) ? readControlToken(controlDir) : null;
  if (token) {
    // The recorded port is the supervisor's own; a dev sidecar (scripts/qa/control-sidecar.mjs) has another.
    const sidecar = recordedPorts !== null && ctlPort !== recordedPorts.control;
    const proof = await challengeControl(ctlPort, token);
    if (proof.answer === "none") die(`no launcher API answers at ${controlUrl(ctlPort)}; start this install first (\`openbots start\`)`, "SERVER_NOT_RUNNING");
    const control = checkListener(ctlPort, { pids: sidecar ? null : supervisorPid === null ? [] : [supervisorPid] });
    if (proof.answer === "other") {
      // A launcher from before the challenge answers it 401 (its bearer gate). On Linux, this
      // install's own supervisor holding the socket proves it as well. Nothing is sent either way.
      const legacy = proof.status === 401 && !sidecar && control.supported && control.ok;
      if (!legacy) {
        die(`the launcher API at ${controlUrl(ctlPort)} did not prove it holds this install's token (HTTP ${proof.status}): another OpenBots install, another program, or this install's launcher from before that check (\`openbots restart\` updates it). A link would hand the token to it. This install's launcher API is on :${recordedPorts?.control ?? "?"}.`, "NOT_THIS_INSTALL");
      }
      say(`this install's launcher API (supervisor ${supervisorPid}) predates the token challenge; checked by the process that holds its port instead. \`openbots restart\` updates it.`);
      controlPredatesTickets = true;
    }
    if (control.supported && !control.ok) die(`${control.reason}: not this install's launcher API, and a link would hand it this install's token.`, "NOT_THIS_INSTALL");
  }
  const served = readSupervisorConfig();
  const web = checkListener(webPort, { pids: supervisorPid !== null && served?.webRoot && served.webPort === webPort ? [supervisorPid] : null });
  if (web.supported && web.listening && !web.ok) {
    const vite = await devViteHolds(web);
    if (!vite.ok) die(`${web.reason}${vite.why ? ` (${vite.why})` : ""}: not this install's web app, and the link would hand it the pairing code and the launcher token.`, "NOT_THIS_INSTALL");
  }
  const ownWeb = recordedPorts?.web ?? launcherWebPort(layout);
  if (ownWeb !== null && webPort !== ownWeb) {
    if (!layout.dev) die(`this install's web app is on :${ownWeb}; a link for :${webPort} would hand this install's token to another page. Drop --web-port.`, "PORT_CONFLICT");
    const other = await fetch(`http://127.0.0.1:${webPort}/openbots.json`, { signal: AbortSignal.timeout(2000) })
      .then((response) => (response.ok && /json/.test(response.headers.get("content-type") ?? "") ? response.json() : null))
      .catch(() => null);
    if (other !== null && typeof other?.defaultServerUrl === "string" && other.defaultServerUrl !== t3Url) {
      die(`:${webPort} serves another OpenBots (its server is ${other.defaultServerUrl}, this install's is ${t3Url}); a link for it would hand this install's token over.`, "NOT_THIS_INSTALL");
    }
  }
  return env;
}

/** Set by verifyPairTargets when the launcher API was proved only by the process holding its port. */
let controlPredatesTickets = false;

/**
 * A fresh one-time pairing (verifyPairTargets ran first): its code, and the link that carries it,
 * the control API's URL and a one-time 60-second ticket for its token (the secrets only in the
 * fragment; never the token itself: a link rides in a browser's argv).
 */
async function mintPairingLink() {
  // A launcher API from before the challenge predates pairing tickets too: asking it for one would
  // send it the token (FI-03: nothing goes to a listener that hasn't proved itself), so stop here.
  if (controlPredatesTickets) die("this install's launcher API predates pairing tickets, so a link can't carry one: `openbots restart` updates it, then pair again", "SERVER_UNHEALTHY");
  const control = await pairingControlParams(layout, { port: ctlPort, webPort, addOrigins: !values["no-origins"] }).catch((error) => die(error.message, "SERVER_UNHEALTHY"));
  const token = mintPairing(control.browserId);
  return { token, link: `${webUrl}/pair?host=${encodeURIComponent(t3Url)}${control.query}#token=${token}${control.fragment}` };
}

async function printPairing({ qr = false } = {}) {
  await verifyPairTargets();
  const { token, link } = await mintPairingLink();
  const ttl = values.ttl ?? DEFAULT_PAIRING_TTL;
  // The link carries a one-minute launcher ticket; the code alone lasts longer: each said as its own (qa-2 g-17).
  if (!link.includes("controlTicket=")) {
    say(`pairing code (one-time, valid ${ttl}): ${token}`);
    say(`open: ${link}`);
  } else {
    say(`open: ${link}`);
    say("open the link within a minute (it works once); `openbots pair` prints a fresh one");
    say(`or type its pairing code: ${token} on the app's Connect page (one-time, valid ${ttl})`);
  }
  if (qr) process.stdout.write(`${await terminalQr(link)}\n`);
}

/**
 * `pair --json`: the pairing as one JSON line for `openbots connect` on another computer, which
 * reads it over SSH and opens the link in its own browser (connect-like-t3 §3). The same checks
 * first: nothing is minted for ports another program holds.
 */
async function printPairingJson() {
  const env = await verifyPairTargets();
  const { link } = await mintPairingLink();
  const line = {
    openbots: VERSION,
    serverVersion: env.serverVersion ?? null,
    environmentId: env.environmentId ?? null,
    home: layout.root,
    ports: { web: webPort, server: t3Port, control: ctlPort },
    expiresIn: values.ttl ?? DEFAULT_PAIRING_TTL,
    link,
  };
  process.stdout.write(`${JSON.stringify(line)}\n`);
}

/**
 * Hands this computer's browser a fresh pairing link (connect-like-t3 §2): opened where there is a
 * desktop browser and a person at the terminal (`start` and `setup`: a TTY; `openbots open`
 * always tries), printed otherwise, with a QR code for `open`. The link never goes into the
 * output when it was opened.
 */
async function deliverPairing({ explicit = false } = {}) {
  const cli = layout.dev ? "npm run openbots --" : "openbots";
  const launcher = values.print || values["no-browser"] ? { command: null, reason: null } : browserLauncher();
  const person = explicit || Boolean(process.stdout.isTTY);
  if (launcher.command === null || !person) {
    if (explicit && launcher.reason) say(`no browser to open here (${launcher.reason}): open this link in a browser that reaches ${webUrl}`);
    return printPairing({ qr: explicit });
  }
  await verifyPairTargets();
  const { link } = await mintPairingLink();
  if (await openInBrowser(link, launcher)) {
    say(`opened a one-time pairing link in your ${launcher.windows ? "Windows " : ""}browser; another browser: \`${cli} pair\` prints one`);
    return;
  }
  say(`could not start ${launcher.command}; open this link in a browser here:`);
  say(`open: ${link}`);
}

/**
 * Setup's ending (setup.mjs): a fresh signed-in link opened in this computer's browser when there
 * is one and a person is at the terminal (`{ opened: true }`), else handed back for setup to print
 * with its own words (`{ opened: false, link, reason }`).
 */
async function setupPairing() {
  const launcher = values.print || values["no-browser"] ? { command: null, reason: null } : browserLauncher();
  await verifyPairTargets();
  const { link } = await mintPairingLink();
  if (launcher.command !== null && process.stdout.isTTY && (await openInBrowser(link, launcher))) return { opened: true };
  return { opened: false, link, reason: launcher.reason ?? null };
}

/**
 * Whether the web app may register its service worker: `--no-service-worker` wins, then
 * `--service-worker`, then OPEN_BOTS_SERVICE_WORKER=0|1; by default on, except for a dev stack.
 */
function serviceWorkerOn() {
  if (values["no-service-worker"]) return false;
  if (values["service-worker"]) return true;
  const env = process.env.OPEN_BOTS_SERVICE_WORKER;
  if (env === "0" || env === "1") return env === "1";
  return !layout.dev;
}

/**
 * Before anything starts: every port this start needs (`keys`) is free, or it dies saying which
 * one another program holds (ports.mjs busyPorts). In dev, a bot-web Vite of this checkout may hold
 * the web app's port (the supervisor then serves nothing there). Returns the keys the
 * start waits on.
 */
async function checkPortsFree(keys, { justStopped, quiet = false }) {
  const shared = sharedPorts(ports, keys);
  if (shared.length > 0) die(sharedPortsMessage(shared), "PORT_CONFLICT");
  // Right after a stop (restart) a socket may take a moment to close.
  const busy = await busyPorts(ports, keys, { settleMs: justStopped ? 3_000 : 0 });
  const web = busy.find((entry) => entry.key === "web");
  if (web && layout.dev) {
    const listener = checkListener(webPort, { pids: [] });
    if (listener.supported && (await devViteHolds(listener)).ok) {
      if (!quiet) say(`the web app's port :${webPort} is this checkout's bot-web dev server; the launcher serves nothing there`);
      busy.splice(busy.indexOf(web), 1);
      keys = keys.filter((key) => key !== "web");
    }
  }
  if (busy.length > 0) die(busyPortsMessage(busy), "PORT_BUSY");
  return keys;
}

/**
 * Starts the supervisor (detached, as `start` always has; `foreground`: still its own process group,
 * but this process keeps it as its child, for `openbots run`). Returns that child, or null when a
 * supervisor of this install was already running.
 */
async function startUnlocked({ justStopped = false, foreground = false } = {}) {
  // WSL 1 (no sandbox for a Bot's commands) or a state folder on a Windows drive: refused before anything is made.
  const wslProblem = wslRefusal(wslInfo(), { stateDir: layout.root });
  if (wslProblem !== null) die(wslProblem.message, wslProblem.word);
  ensureDirs(layout);
  const existing = readPid();
  if (supervisorAlive(existing)) {
    // Running or still booting (e.g. mid-restart in another worktree): wait for
    // it instead of spawning a second supervisor on the same home.
    const env = await waitForHealth(existing);
    if (!env) die(`supervisor ${existing} is running but the server is not healthy; see ${currentServerLog()}`, "SERVER_UNHEALTHY");
    say(`already running: server ${env.serverVersion} at ${t3Url} (supervisor pid ${existing})`);
    return null;
  }
  // A server of this install whose supervisor died still holds its port: stop it (stopUnlocked
  // finds it through state.json, which clearRunFiles would remove).
  if (orphanedT3() !== null) await stopUnlocked();
  clearRunFiles();
  const webRoot = values["no-web"] ? null : path.resolve(values["web-root"] ?? DEFAULT_WEB_ROOT);
  if (webRoot !== null && !fs.existsSync(path.join(webRoot, "index.html"))) {
    die(PACKAGED ? `no web app at ${webRoot}: this install is incomplete; run \`openbots setup\` again` : `no bot-web bundle at ${webRoot}; run \`npm run build\` first, or pass --no-web (dev uses Vite)`, "WEB_APP_MISSING");
  }
  await chooseFirstStartPorts();
  // Fail fast on a port another program holds (fix/cli-polish): before anything is copied, recorded or started.
  const neededKeys = await checkPortsFree(["t3", ...(webRoot === null ? [] : ["web"]), "control"], { justStopped });
  migrateServerLog();
  // Owner-only state (an install made before this had a 0755 root, Bot folders and chat database).
  const tightened = hardenStateTree(layout);
  if (tightened.length > 0) say(`made ${tightened.length} state path(s) owner-only (0700 dirs, 0600 files) under ${layout.root}`);
  const removed = pruneRuntimes(layout);
  if (removed.length > 0) say(`removed ${removed.length} leftover server runtime cop${removed.length === 1 ? "y" : "ies"}`);
  // A first start in a new state dir unpacks (and on an old glibc, patches) the cached server: this can take a while.
  const t3 = serverCommand();
  writeT3Settings();
  // A port another program holds is checked again as late as can be, right before the spawn (copying
  // the runtime above can take a while; the early check spared that copy when a port was already taken).
  const waitKeys = await checkPortsFree(neededKeys, { justStopped: false, quiet: true });
  // Later commands (status, pair, token, logs, a plain start) use these ports by default. Until the
  // start succeeds, any error puts back the ones this install had.
  // A start on other ports than the recorded ones moves the install: said, never silent (open tabs on the old ones stop answering).
  if (recordedPorts !== null) {
    const moved = [["t3", t3Port], ["web", webPort], ["control", ctlPort]].filter(([key, port]) => key !== "web" || webRoot !== null).filter(([key, port]) => port !== recordedPorts[key]);
    const label = { t3: "server", web: "web app", control: "launcher API" };
    if (moved.length > 0) say(`moving this install: ${moved.map(([key, port]) => `${label[key]} :${recordedPorts[key]} -> :${port} (${ports[key].source})`).join(", ")}`);
  }
  writeRecordedPorts(layout, { t3: t3Port, web: webPort, control: ctlPort });
  const restorePorts = () => void restoreRecordedPorts();
  beforeDie.push(restorePorts);
  const configPath = path.join(layout.runDir, "supervisor.json");
  // Only what the supervisor needs; it rebuilds the environment from its own
  // (already scrubbed) environment plus `extraEnv`. No secrets are written here.
  const config = {
    dev: layout.dev,
    runDir: layout.runDir,
    pidFile,
    t3Home: layout.t3Home,
    t3Url,
    t3Version: t3.version,
    command: t3.command,
    args: ["serve", "--host", "127.0.0.1", "--port", String(t3Port), "--base-dir", layout.t3Home],
    extraEnv: { ...t3.env, T3CODE_TELEMETRY_ENABLED: "false", T3CODE_NO_BROWSER: "1" },
    logFile: serverLog,
    webRoot,
    webHost: "127.0.0.1",
    webPort,
    // Dev mode only: the served bundle may create Bots on non-bots instances (the fake agent) for QA.
    webConfig: { defaultServerUrl: t3Url, t3Version: t3.version, ...(layout.dev ? { allowAnyBotProvider: true } : {}) },
    serviceWorker: serviceWorkerOn(),
    // Remote access's re-verification reads Tailscale with this CLI (OPEN_BOTS_TAILSCALE, else PATH).
    remote: { tailscale: tailscaleBin(process.env) },
    control: prepareControl(layout, { port: ctlPort, webPort, t3Version: t3.version, t3Url, withClaude: values["with-claude"] === true, withCodex: values["with-codex"] === true }),
  };
  fs.writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 });
  const out = fs.openSync(supervisorLog, "a", 0o600);
  fs.fchmodSync(out, 0o600);
  // Only what the server logs from here on counts (an earlier run's errors are in the file too).
  const serverLogFrom = fileSize(serverLog);
  const supervisor = spawn(process.execPath, [path.join(APP_DIR, "src", "supervisor.mjs"), configPath], {
    detached: true,
    stdio: ["ignore", out, out],
    env: cleanEnv(),
  });
  if (!foreground) supervisor.unref();
  // The supervisor writes the pidfile itself; write it too so a concurrent
  // `start` sees it immediately.
  writeWhole(pidFile, `${supervisor.pid}\n`);
  const started = await waitForStart(supervisor.pid, { keys: waitKeys, serverLogFrom });
  if (!started.env) {
    // Never leave a half-started install behind (a supervisor on the web and launcher ports, a
    // server restarting on a taken one): stop all of it; die() puts back the ports it had before.
    await stopUnlocked();
    const { problem } = started;
    if (problem?.ports.length > 0) {
      die(busyPortsMessage(problem.ports.map((entry) => ({ ...entry, holder: portHolder(entry.port) })), { during: true }), "PORT_BUSY");
    }
    if (problem?.other.length > 0) {
      die(`the ${problem.other[0].label} did not start (${problem.other[0].message}); everything this start began is stopped. See ${supervisorLog}`, "SERVER_UNHEALTHY");
    }
    const why = started.timedOut ? `did not become healthy in ${START_TIMEOUT_MS / 60_000} minutes` : "stopped while starting";
    die(`the server ${why}; everything this start began is stopped. See ${serverLog} and ${supervisorLog}`, "SERVER_UNHEALTHY");
  }
  beforeDie.splice(beforeDie.indexOf(restorePorts), 1);
  say(`server ${t3.version} is up: ${t3Url} (supervisor pid ${supervisor.pid})`);
  say(`${stateLine()}; logs ${homeShort(layout.logDir)}`);
  if (webRoot) say(`OpenBots web app: ${webUrl}`);
  if (layout.dev) {
    say(`provider: fake agent${values["with-claude"] ? " (+ claude-bots enabled: real Claude)" : " (claude-bots off)"}${values["with-codex"] ? " (+ codex-bots enabled: real Codex)" : "; codex-bots off"}; the server's built-in codex and claudeAgent off`);
  }
  return supervisor;
}

/**
 * `openbots run`: OpenBots in the foreground, for a service manager (install-v04 §3.8 item 2). The
 * same supervisor, pidfile and state.json as `start` (so status, pair and logs don't change), kept
 * as this process's child. SIGTERM, SIGINT and SIGHUP stop it (the supervisor stops the server
 * first), and this process exits 0. When the supervisor exits by itself (its error budget ran out,
 * a crash, a kill) whatever it left is cleaned up and this process exits non-zero, so systemd,
 * launchd or the cron watchdog start a fresh one. A supervisor already running for this install (a
 * start from before) is watched instead of duplicated.
 */
async function runForeground() {
  if (layout.dev) die("`run` is for an install's service; the dev stack uses `npm run dev`", "WRONG_INSTALL");
  let stopping = false;
  let child = null;
  const supervisorGroup = (signal) => {
    const pid = child?.pid ?? readPid();
    if (!pid) return;
    try {
      process.kill(-pid, signal);
    } catch {
      try {
        process.kill(pid, signal);
      } catch {
        // gone
      }
    }
  };
  for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
    process.on(signal, () => {
      if (stopping) return;
      stopping = true;
      stopRequested = true;
      say(`received ${signal}: stopping`);
      supervisorGroup("SIGTERM");
      setTimeout(() => supervisorGroup("SIGKILL"), 25_000).unref();
      void stopManagedExecutor(layout, say);
    });
  }
  markStopped(layout.runDir, false);
  child = await locked(() => startUnlocked({ foreground: true }));
  // A phone URL a stop took away comes back after a boot too (remoteCli.mjs resumeAfterStart).
  if (!stopping) await remoteCli().resumeAfterStart();
  let code;
  if (child === null) {
    const pid = readPid();
    say(`watching the supervisor that was already running (pid ${pid})`);
    while (supervisorAlive(pid)) await sleep(2_000);
    code = stopping ? 0 : 1;
  } else {
    code = await new Promise((resolve) => child.once("exit", (exitCode, signal) => resolve(exitCode ?? (signal ? 1 : 0))));
  }
  if (stopping) {
    say("stopped");
    process.exit(0);
  }
  say(`the supervisor exited (code ${code}); cleaning up for the service manager's restart`);
  await locked(stopUnlocked);
  process.exit(code === 0 ? 1 : code);
}

/**
 * The T3 process recorded in state.json, if it is still alive and provably
 * ours (its argv names our T3 home). Used to clean up after a supervisor that
 * died without stopping T3 (e.g. SIGKILL).
 */
function orphanedT3() {
  let state;
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    return null;
  }
  const pid = Number(state?.t3Pid);
  if (!Number.isInteger(pid) || pid <= 0) return null;
  try {
    const cmdline = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
    if (!cmdline.includes(layout.t3Home)) return null;
    // Field 5 of /proc/<pid>/stat is the process group (the supervisor's pid).
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
    const pgrp = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[2]);
    return { pid, pgrp: Number.isInteger(pgrp) && pgrp > 1 ? pgrp : null };
  } catch {
    return null;
  }
}

/** The supervisor pid the last stop here said "stopped" for (so `stop` says it once, never "not running" after). */
let saidStopped = null;

/** `quietIfStopped`: say nothing when nothing runs (`stop` through a service manager says it itself). */
async function stopUnlocked({ quietIfStopped = false } = {}) {
  const pid = readPid();
  if (!supervisorAlive(pid)) {
    const orphan = orphanedT3();
    if (orphan) {
      // The supervisor is gone but its T3 survived: signal T3's process group.
      const target = orphan.pgrp ?? orphan.pid;
      for (const name of ["SIGTERM", "SIGKILL"]) {
        try {
          process.kill(orphan.pgrp ? -target : target, name);
        } catch {
          break;
        }
        const deadline = Date.now() + 10_000;
        while (Date.now() < deadline && orphanedT3()) await sleep(250);
        if (!orphanedT3()) break;
      }
      say(`stopped an orphaned server (pid ${orphan.pid})`);
    } else if (!quietIfStopped) {
      say("not running");
    }
    clearRunFiles();
    return;
  }
  // The supervisor leads its own process group; signal the whole group.
  const signal = (name) => {
    try {
      process.kill(-pid, name);
    } catch {
      try {
        process.kill(pid, name);
      } catch {
        // already gone
      }
    }
  };
  signal("SIGTERM");
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline && supervisorAlive(pid)) await sleep(250);
  if (supervisorAlive(pid)) {
    signal("SIGKILL");
    await sleep(500);
  }
  // The group signal reaches T3 too; check anyway in case it left the group.
  const orphan = orphanedT3();
  if (orphan) {
    try {
      process.kill(orphan.pid, "SIGKILL");
    } catch {
      // gone
    }
  }
  clearRunFiles();
  say(`stopped (supervisor pid ${pid})`);
  saidStopped = pid;
}

const locked = (fn) =>
  withLock(lockFile, fn, { onWait: (holder) => say(`waiting for another openbots command (pid ${holder}) …`) });

/**
 * `status --bots`: the status and waiting digest (research 28 §5 item 1) from this install's
 * launcher API (control/statusDigest.mjs), never the server's database; `--json` is the digest itself.
 */
async function statusBots() {
  const { api } = createControlCall({ layout, port: ctlPort, die, running: () => supervisorAlive(readPid()) });
  const digest = await api("GET", "/v1/status/bots");
  if (values.json) {
    process.stdout.write(`${JSON.stringify(digest, null, 2)}\n`);
    return;
  }
  const { digestText } = await importKit("bot-kit/status");
  process.stdout.write(`${digestText(digest, digest.timeZone ? { timeZone: digest.timeZone } : {})}\n`);
}

/** One fresh server session per action, revoked at once (operateSession.mjs): `answer`, `routines run`. */
const withOperateSession = (body) =>
  createOperateSession({
    t3Cli: (args) => t3Cli(args, { throws: args[2] === "revoke" }),
    listener: t3Listener,
    url: t3Url,
    // The app's approval gate (t3-adapter approvalGate.ts): a codex-bots accept needs the launcher's verdict.
    connect: async (options, run) => (await importKit("t3-adapter/script")).withRoutinesSession({ ...options, codexApprovalCheck: codexApprovalCheckOverApi }, run),
    die,
  })(body);

/** The launcher's verdict on a codex-bots call (POST /v1/codex-bots/approval-check), for the gate in `answer`'s session. */
const codexApprovalCheckOverApi = (input) => createControlCall({ layout, port: ctlPort, die, running: () => supervisorAlive(readPid()) }).apiTry("POST", "/v1/codex-bots/approval-check", input);

/** `answer`, `routines`, `receipts` (botsCli.mjs): the launcher API for reads, a fresh session for changes. */
const botsCli = () =>
  createBotsCli({
    values,
    positionals,
    say,
    die,
    api: createControlCall({ layout, port: ctlPort, die, running: () => supervisorAlive(readPid()) }).api,
    withSession: withOperateSession,
    recordAnswer: (answer) => recordTerminalAnswer(controlPaths(layout), answer),
    forgetAnswer: (answer) => forgetTerminalAnswer(controlPaths(layout), answer),
    markAnswerSent: (answer) => markTerminalAnswerSent(controlPaths(layout), answer),
    statusKit: () => importKit("bot-kit/status"),
  });

async function status() {
  // What a tester pastes into a bug report: no home path, computer or tailnet name, or secret (redactShared).
  const show = (message) => say(sharedText(message));
  const pid = readPid();
  const alive = supervisorAlive(pid);
  const env = alive ? await descriptor() : null;
  let state = null;
  try {
    state = JSON.parse(fs.readFileSync(statePath, "utf8"));
  } catch {
    state = null;
  }
  // A T3 on that port that is not this install's (its environment id; on Linux, who holds the socket) is not "running".
  const own = ownEnvironmentId();
  const listener = env !== null ? t3Listener() : null;
  const foreignHolder = listener?.supported && !listener.ok ? listener.reason : null;
  const foreign = env !== null && ((own !== null && env.environmentId !== own) || foreignHolder !== null);
  const running = alive && env !== null && !foreign;
  // The recorded ports are this install's; a flag or variable asking for others is said apart from them.
  const asked = portConflicts(ports, recordedPorts);
  const aside = setAside.length > 0 ? `; not using ${setAside.map((entry) => `${entry.source}=${entry.port}`).join(", ")} while it runs on these (unset ${setAside.length === 1 ? "it" : "them"}, or \`${layout.dev ? "npm run openbots --" : "openbots"} restart --port N\` to move it)` : "";
  const portsLine = recordedPorts
    ? `server :${recordedPorts.t3}, web app :${recordedPorts.web}, launcher API :${recordedPorts.control} (as recorded by its last start)${asked.length > 0 ? `; asked for ${asked.map((entry) => `${entry.label} :${entry.port} (${entry.source})`).join(", ")}` : ""}${aside}`
    : `server :${t3Port}, web app :${webPort}, launcher API :${ctlPort}`;
  // Always on (install-v04 §3.6): what keeps it running, from the service manager, not only the pidfile.
  const service = layout.dev ? null : serviceCli().status();
  const install = layout.dev ? null : readInstall(layout);
  // Credential-looking folders Bots may still read (a hint: OPEN_BOTS_SECRET_DIRS denies them).
  const credentialDirs = credentialLookingDirs({ skip: [layout.root] });
  // What keeps Bots from working comes first (QA v0.4): the sandbox, the sign-in, a managed
  // Executor this computer can't run or that keeps crashing (statusBlockers.mjs).
  const blockers = statusBlockers(layout);
  const channels = await channelsSummaries(controlPaths(layout));
  // A native-binary setting gone stale (a version manager's update): what is used instead, or the setting to fix.
  const nativeSettings = nativeSettingNotes(process.env, { serverHome: layout.serverHome ?? os.homedir() });
  if (!values.json && blockers.length > 0) {
    show("needs you:");
    for (const blocker of blockers) show(`  ! ${blocker.id}: ${blocker.text}`);
  }
  if (values.json) {
    process.stdout.write(
      `${JSON.stringify({ running, supervisorPid: alive ? pid : null, root: layout.root, version: VERSION, installed: install?.version ?? null, ports: { t3: t3Port, web: webPort, control: ctlPort, recorded: recordedPorts }, service, hostSettings, nativeSettings, serverHome: { path: layout.serverHome, dedicated: layout.dedicatedHome }, credentialDirs, blockers, channels, state, environment: foreign ? null : env }, null, 2)}\n`,
    );
  } else if (running) {
    // Ids and pids are for --verbose, the dev stack (whose people stop it by pid) and --json (qa-2 g-19).
    show(`running: server ${env.serverVersion} at ${t3Url}${values.verbose ? `, environment ${env.environmentId}` : ""}`);
    if (values.verbose || layout.dev) show(`supervisor pid ${pid}, server pid ${state?.t3Pid ?? "?"}, restarts ${state?.restarts ?? 0}`);
    else if (state?.restarts > 0) show(`the server restarted by itself ${state.restarts === 1 ? "once" : `${state.restarts} times`} since the start (\`openbots logs\` says why)`);
    if (state?.webUrl) show(`OpenBots web app: ${state.webUrl}`);
    show(`ports: ${portsLine}`);
    show(stateLine());
    // A full disk: every message and sign-in fails to save until there is room (qa-3 h-05).
    const disk = diskProblem(layout.t3Home, { shown: homeShort(layout.t3Home) });
    if (disk !== null) show(`! ${disk.text}: Bots' messages and new sign-ins can't be saved until you free up some space on it`);
    const remote = readRemote(controlPaths(layout).controlDir);
    const remoteNow = remoteState(remote);
    show(remote === null ? "remote access: off" : remoteNow === "on" ? `remote access: on, ${remoteUrls(remote).web}` : `remote access: ${remoteNow}${remote.off ? ` (${remote.off.reason})` : ""}`);
  } else if (foreign) {
    show(`not this install: ${foreignHolder ?? `another server (environment ${env.environmentId}) answers at ${t3Url}`}; ${alive ? `this install's supervisor (pid ${pid}) is up` : "this install is not running"}`);
  } else if (alive) {
    // The supervisor is up and the server isn't answering: still starting, or exiting over and over (qa-2 g-09).
    const down = serverKeepsExiting(state);
    if (down === null) show(`starting: the server isn't answering yet (${t3Url}); run \`openbots status\` again in a moment`);
    else show(`not working: the server ${down.restarts === 1 ? "exited" : "keeps exiting"} (${down.restarts} restart${down.restarts === 1 ? "" : "s"}${down.exit})${down.why}`);
    show(`ports: ${portsLine}`);
  } else {
    show(recordedPorts === null ? `not running: this install hasn't started yet (it will use ${portsLine}; state ${layout.root})` : `not running (${portsLine}; state ${layout.root})`);
  }
  // Apps on an old glibc run with OpenBots' own system libraries (executorCompat.mjs): said plainly.
  const appsLine = managedAppsLine(layout);
  if (!values.json) {
    if (appsLine) show(appsLine);
    show(channelsStatusText(channels));
    const home = os.homedir();
    const short = (p) => (p === home || p.startsWith(`${home}${path.sep}`) ? `~${p.slice(home.length)}` : p);
    // Only when there are some: "host settings: 0" was a line nobody could use (release-check).
    // Their names only with --verbose: seven variable names were a line nobody could act on (qa-2 g-19).
    if (hostSettings.length > 0) show(values.verbose ? `settings from ${short(hostEnvFile(layout))}: ${hostSettings.join(", ")}` : `${hostSettings.length === 1 ? "1 setting" : `${hostSettings.length} settings`} from ${short(hostEnvFile(layout))} (\`openbots status --verbose\` names them)`);
    for (const note of nativeSettings) show(note.found ? `  ${note.text}` : `  ! ${note.text}`);
    // One line for many (mac-pass: 15 on a real home made a wall); `--verbose` lists each and the host.env line.
    for (const line of credentialLines(credentialDirs, { short, hostEnv: hostEnvFile(layout), verbose: values.verbose === true, home, existing: process.env.OPEN_BOTS_SECRET_DIRS ?? "" })) show(`  ${line}`);
  }
  if (!values.json && service !== null) {
    show(`always on: ${service.kind === null || service.problems.includes("boot-off") ? serviceWords(null) : `${serviceWords(service.kind)} (${service.name})`}`);
    for (const problem of service.problems) show(`  ! ${serviceProblemText(problem, { name: service.name })}`);
  }
  if (!running) process.exitCode = 1;
}

/**
 * A server the supervisor restarted (state.json's `restarts`) that isn't answering now: how often,
 * its last exit, and what holds its port when another program does (the start's PORT_BUSY check
 * says the same). Null while it has never exited (a first start still coming up).
 */
function serverKeepsExiting(state) {
  const restarts = Number(state?.restarts) || 0;
  if (restarts === 0) return null;
  const last = state?.lastExit;
  const exit = last?.signal ? `; last stopped by ${last.signal}` : Number.isInteger(last?.code) ? `; last exit code ${last.code}` : "";
  // Who holds the port right now (Linux: its socket's owner); elsewhere the server log's listen error says it.
  const listener = t3Listener();
  const held = listener.supported ? listener.listening && !listener.ok : new RegExp(`EADDRINUSE[^\\n]*:${t3Port}\\b`).test(readFrom(currentServerLog(), fileSize(currentServerLog()) - 64 * 1024));
  const why = held
    ? `: its port ${t3Port} is held by ${portHolder(t3Port) ?? "another program"}. Stop that program, or move this install: \`openbots restart --port N\``
    : ". `openbots logs` shows why; `openbots stop` stops it";
  return { restarts, exit, why };
}

/** `status` and `logs` text a tester can paste publicly: the home as ~, no computer or tailnet name, no secret (logRedact.mjs redactShared). */
function sharedText(text) {
  let real = null;
  try {
    real = fs.realpathSync(os.homedir());
  } catch {
    real = null;
  }
  return redactShared(text, { homes: [os.homedir(), real], hostnames: [os.hostname()] });
}

/** The logs' last lines, with T3's start banner secrets (its owner pairing token, link and QR code) redacted (logRedact.mjs). */
function logs() {
  const lines = Number(positionals[1] ?? 60);
  if (!Number.isInteger(lines) || lines <= 0) die(`logs takes a line count, not ${JSON.stringify(positionals[1])}`, "USAGE");
  // Each file under who wrote it; the server's lines say its names the way OpenBots does (logRedact.mjs).
  const files = [["the launcher", supervisorLog, redactLog], ["the server", currentServerLog(), values.raw ? redactLog : serverLogText]];
  // --service: what the service manager (or cron) wrote: `openbots run`'s and the watchdog's lines.
  if (values.service) files.unshift(["the service", path.join(layout.logDir, "service.log"), redactLog]);
  const present = files.filter(([, file]) => fs.existsSync(file));
  // Nothing written yet is said, never a blank (qa-2 g-04).
  if (present.length === 0) {
    say(neverStarted() ? "no logs yet: OpenBots hasn't started here (`openbots start` starts it)" : `no logs yet in ${homeShort(layout.logDir)}`);
    return;
  }
  for (const [who, file, show] of present) {
    const content = fs.readFileSync(file, "utf8").split("\n");
    process.stdout.write(`${sharedText(`==> ${who}: ${file} <==\n${show(content.slice(-lines).join("\n"))}`)}\n`);
  }
}

const scriptTokenFile = path.join(layout.runDir, "script-token.json");

/**
 * A scoped bearer for scripts. Reuses the cached session (one per state root)
 * while it has >2 min left; otherwise issues one with a short TTL (15m by
 * default, --ttl to change) labeled openbots-scripts. --json adds the session
 * id and expiry so callers can revoke it. `--scope S` (repeatable) issues a
 * fresh session with exactly those scopes (e.g. providers:manage for scripts
 * that register provider instances; only TOKEN_SCOPES); such sessions are never cached.
 */
/**
 * False only when this install's T3 says the cached session is not valid (revoked, reset). The
 * bearer goes only to a T3 whose socket this install's supervisor's group holds (listener.mjs, on
 * Linux; security review of FI-03). Where that can't be checked (no /proc/net: macOS), T3's own
 * CLI reads the session list locally instead, and nothing is sent. Not this install's T3, or none:
 * keep the cache; the caller will find out.
 */
async function sessionStillValid(session) {
  const listener = t3Listener();
  if (!listener.supported) return sessionListedLocally(session.sessionId);
  if (!listener.ok) return true;
  try {
    const response = await fetch(`${t3Url}/api/auth/session`, {
      headers: { authorization: `Bearer ${session.token}` },
      signal: AbortSignal.timeout(2000),
      redirect: "error",
    });
    if (!response.ok) return true;
    return (await response.json())?.authenticated !== false;
  } catch {
    return true; // server down: keep the cache; the caller will find out
  }
}

/** `t3 auth session list` (the T3 home's database, no network) still lists the session; true when it can't tell. */
function sessionListedLocally(sessionId) {
  try {
    const t3 = resolveT3(layout, say);
    const result = spawnSync(t3.command, ["auth", "session", "list", "--json", "--base-dir", layout.t3Home], {
      cwd: layout.t3Home,
      encoding: "utf8",
      env: cleanEnv({ ...t3.env, T3CODE_TELEMETRY_ENABLED: "false" }),
    });
    if (result.status !== 0) return true;
    const listed = JSON.parse(result.stdout.slice(result.stdout.search(/[[{]/)));
    const sessions = Array.isArray(listed) ? listed : (listed?.sessions ?? []);
    return sessions.some((entry) => entry?.sessionId === sessionId && !entry?.revokedAt);
  } catch {
    return true;
  }
}

async function token() {
  // A mistake in what to ask for is the person's to fix, said here, never the server's raw refusal.
  const problem = tokenOptionsProblem({ ttl: values.ttl, scope: values.scope });
  if (problem !== null) die(problem, "USAGE");
  const custom = Boolean(values.scope?.length);
  const scopes = custom ? expandScopes(values.scope) : SCRIPT_SCOPES;
  let session = values.fresh || values.ttl || custom ? null : readCachedSession(scriptTokenFile);
  if (session !== null && !(await sessionStillValid(session))) {
    clearCachedSession(scriptTokenFile);
    session = null;
  }
  if (session === null) {
    const raw = t3Cli([
      "auth", "session", "issue", "--json", "--ttl", values.ttl ?? DEFAULT_SCRIPT_TTL, "--label", SCRIPT_LABEL,
      ...scopes.flatMap((scope) => ["--scope", scope]),
    ]);
    session = parseIssuedSession(raw);
    // Only the default-TTL, default-scope session is shared through the cache.
    if (!values.ttl && !custom) writeCachedSession(scriptTokenFile, session);
  }
  if (values.json) {
    process.stdout.write(`${JSON.stringify({ token: session.token, sessionId: session.sessionId, expiresAt: session.expiresAt })}\n`);
  } else {
    process.stdout.write(`${session.token}\n`);
  }
}

function revokeSession(sessionId) {
  if (neverStarted()) die(`no session ${sessionId}: ${NEVER_STARTED()}`, "NO_SUCH_SESSION");
  t3Cli(["auth", "session", "revoke", sessionId]);
  clearCachedSession(scriptTokenFile, sessionId);
}

/**
 * `sessions`: the browsers and devices paired with this install (never the launcher's own
 * sessions); `--revoke <id>` signs one out (the web app's Forget can't: a browser can't end its
 * own server session, so it stays valid up to 30 days). Read from the server's own store, so it
 * works with the server stopped.
 */
function sessions() {
  const listed = () => {
    // A server that never started has paired nothing (and no home to run its CLI in).
    if (neverStarted()) return [];
    const raw = t3Cli(["auth", "session", "list", "--json"]);
    return pairedSessions(JSON.parse(raw.slice(raw.search(/[[{]/))));
  };
  const cli = layout.dev ? "npm run openbots --" : "openbots";
  if (values.revoke) {
    const phone = listed().find((session) => session.sessionId === values.revoke && session.phone);
    if (phone) die(`session ${values.revoke} is phone ${phone.phone}'s: \`${cli} devices --revoke ${phone.phone}\` signs it out of the launcher and the server, and stops its pushes`, "NO_SUCH_SESSION");
    if (!listed().some((session) => session.sessionId === values.revoke)) {
      die(`no paired browser has session ${values.revoke}: \`${cli} sessions\` lists them (the launcher's own sessions are never revoked here)`, "NO_SUCH_SESSION");
    }
    const browser = listed().find((session) => session.sessionId === values.revoke)?.browser ?? null;
    revokeSession(values.revoke);
    // Its own launcher token too (control/browsers.mjs; the running launcher reads the file on every call).
    if (browser !== null) createBrowsers({ controlDir: controlPaths(layout).controlDir }).revoke(browser);
    say(`revoked session ${values.revoke}: that browser is signed out (pair it again to use it)`);
    return;
  }
  const paired = listed();
  process.stdout.write(values.json ? `${JSON.stringify(paired)}\n` : `${formatPairedSessions(paired, { cli })}\n`);
}

/** Revokes every openbots-scripts session except the cached one. Other labels are never touched. */
function pruneScriptSessions() {
  const keep = readCachedSession(scriptTokenFile)?.sessionId ?? null;
  // A server that never started has issued nothing to prune.
  if (neverStarted()) return say(`revoked 0 ${SCRIPT_LABEL} session(s): this install hasn't started yet`);
  const raw = t3Cli(["auth", "session", "list", "--json"]);
  const ids = scriptSessionsToPrune(JSON.parse(raw.slice(raw.search(/[[{]/))), keep);
  for (const id of ids) revokeSession(id);
  say(`revoked ${ids.length} ${SCRIPT_LABEL} session(s)${keep ? `; kept the cached one (${keep})` : ""}`);
}

/**
 * `reset`: deletes this install's T3 home (every chat, T3's settings, paired browsers and T3's
 * routines) after the T3 home's path is typed back, on a terminal or as `--confirm <path>`, in
 * dev and prod alike (fresh-install QA FI-06: `--dev` alone silently acted on the dev stack).
 */
async function confirmReset() {
  say(`reset deletes ${layout.t3Home}: every chat, the server's own settings, the paired browsers and sessions, and the routines (the server runs them).`);
  say(`it keeps the rest of ${layout.root}: the Bot folders (projects/), Bot state, the Bots' Claude and Codex config dirs and logins, connectors, Executor, push settings and logs. The Bots stay as folders without their chats; pair the web app again afterwards.`);
  const typed = values.confirm ?? (process.stdin.isTTY ? await ask(`type ${layout.t3Home} to delete it: `) : null);
  if (typed === null) die(`nothing deleted: pass --confirm ${layout.t3Home} (no terminal to ask on)`, "NOT_CONFIRMED");
  if (path.resolve(typed.trim()) !== path.resolve(layout.t3Home)) die(`nothing deleted: that is not ${layout.t3Home}`, "NOT_CONFIRMED");
}

/** A line typed at the terminal; an end of input answers "" (the default), never a hang (askLine.mjs). */
const ask = (question) => askLine(question);

/** A [Y/n] (or [y/N]) question: Enter takes the default; an end of input (Ctrl-D) is the default too. */
async function askYes(question, defaultYes = true) {
  const answer = (await ask(question)).trim().toLowerCase();
  if (answer === "") return defaultYes;
  return answer === "y" || answer === "yes";
}

const remoteCli = () =>
  createRemoteCli({ layout, ports: { t3: t3Port, web: webPort, control: ctlPort }, values, say, die, running: () => supervisorAlive(readPid()), ownEnvironmentId });

/** This install is up: its supervisor alive and its server answering as this install's. */
async function runningNow() {
  const pid = readPid();
  if (!supervisorAlive(pid)) return false;
  const env = await descriptor();
  const own = ownEnvironmentId();
  return env !== null && (own === null || env.environmentId === own);
}

/**
 * The service commands (serviceCli.mjs), with this CLI's own start, stop and waits. `throwing`:
 * a failure throws instead of ending the process (setup's default install goes on without it).
 */
const serviceCli = ({ throwing = false } = {}) =>
  createServiceCli({
    layout,
    values,
    say,
    die: throwing
      ? (message, word) => {
          throw Object.assign(new Error(message), { word });
        }
      : die,
    ops: {
      running: () => supervisorAlive(readPid()),
      waitRunning: async (timeoutMs) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline) {
          if (await runningNow()) return true;
          await sleep(1_000);
        }
        return false;
      },
      waitStopped: async (timeoutMs) => {
        const deadline = Date.now() + timeoutMs;
        while (Date.now() < deadline && supervisorAlive(readPid())) await sleep(500);
        return !supervisorAlive(readPid());
      },
      startDetached: () => locked(startUnlocked),
      stopDetached: () => locked(stopUnlocked),
    },
  });

/** The service of this install (install.json), or null. */
const serviceRecord = () => {
  const service = readInstall(layout)?.service;
  return service && typeof service === "object" ? service : null;
};
const managedService = () => ["systemd-user", "launchd"].includes(serviceRecord()?.kind);

switch (command) {
  case "remote": {
    refuseConflictingPorts({ keys: ["t3", "web", "control"] });
    const sub = positionals[1] ?? "status";
    const commands = remoteCli();
    if (!["enable", "status", "check", "off"].includes(sub)) die(`remote takes enable, status, check or off, not ${JSON.stringify(sub)}`, "USAGE");
    await commands[sub]();
    break;
  }
  case "url": {
    refuseConflictingPorts({ keys: ["t3", "web", "control"] });
    const sub = positionals[1] ?? "show";
    const commands = remoteCli();
    if (!["show", "status", "check", "off"].includes(sub)) die(`url takes off, check or status (or nothing), not ${JSON.stringify(sub)}`, "USAGE");
    await (sub === "show" ? commands.url() : commands[sub]());
    break;
  }
  case "devices":
    refuseConflictingPorts({ keys: ["t3", "web", "control"] });
    await remoteCli().devices();
    break;
  case "start":
    // Already running on other ports: say so instead of reporting it on these. A dev start that
    // serves no web app (`--no-web`: a worktree's own Vite) has no web port to disagree with.
    refuseConflictingPorts({ keys: layout.dev && values["no-web"] ? ["t3", "control"] : ["t3", "web", "control"] });
    // The cron watchdog: an install that is up, or that was stopped by hand, is left as it is.
    if (values["if-stopped"] && (supervisorAlive(readPid()) || stopMarked(layout.runDir))) break;
    // With systemd or launchd, the service manager starts it (a cron line's own start never routes).
    if (!values["from-service"] && managedService()) await serviceCli().through("start");
    else {
      markStopped(layout.runDir, false);
      await locked(startUnlocked);
    }
    // A phone URL the last stop took away comes back (remoteCli.mjs resumeAfterStart).
    await remoteCli().resumeAfterStart();
    // No pairing link into a service's log. A person at a desktop gets it opened in their browser.
    if (!values.quiet && !values["from-service"]) await deliverPairing();
    break;
  case "run":
    await runForeground();
    break;
  case "setup": {
    if (layout.dev) die("setup is for an install; contributors use `npm run setup` and `npm run dev`", "WRONG_INSTALL");
    // Before the copy installs itself: WSL 1, or a state folder on a Windows drive (wsl.mjs).
    const wslProblem = wslRefusal(wslInfo(), { stateDir: layout.root });
    if (wslProblem !== null) die(wslProblem.message, wslProblem.word);
    refuseConflictingPorts({ keys: ["t3", "web", "control"] });
    const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const binDir = path.resolve(values["bin-dir"] ?? defaultBinDir());
    // Setup says in its own rows what started; the launcher's start lines (pids, folders) are for `--verbose`.
    const calm = !values.verbose;
    // npx's (or npm's) copy installs itself, then the installed one runs the rest: what runs from
    // here on (the server, the service) is the install's, never a cache that can go away. An older
    // copy never replaces a newer install by itself (`openbots update` moves versions).
    if (PACKAGED && !values.check && !runningFromInstall(layout)) {
      let installed;
      try {
        installed = await installSelf({ layout, version: VERSION, binDir, decide: async () => false });
      } catch (error) {
        // One plain line, never a stack: what is wrong and what to do (QA v0.5 bug 4).
        die(error.message, wordOf(error, "SETUP_FAILED"));
      }
      const handed = spawnSync(process.execPath, [appPaths(layout).launcher, ...handedArgs], {
        stdio: "inherit",
        env: { ...process.env, OPEN_BOTS_SETUP_CHANGES: JSON.stringify(installed.changes) },
      });
      process.exit(handed.status ?? 1);
    }
    let inheritedChanges = [];
    try {
      inheritedChanges = JSON.parse(process.env.OPEN_BOTS_SETUP_CHANGES ?? "[]");
    } catch {
      // none
    }
    const result = await runSetup({
      layout,
      version: VERSION,
      values,
      interactive,
      askYes,
      inheritedChanges: Array.isArray(inheritedChanges) ? inheritedChanges : [],
      // Getters: a first start may move the ports (portsProblem, chooseFirstStartPorts).
      get ports() {
        return { t3: t3Port, web: webPort, control: ctlPort };
      },
      get webUrl() {
        return webUrl;
      },
      get t3Url() {
        return t3Url;
      },
      running: runningNow,
      portsProblem: async () => {
        if (supervisorAlive(readPid())) return null;
        await chooseFirstStartPorts();
        const busy = await busyPorts(ports, ["t3", "web", "control"]);
        return busy.length > 0 ? busyPortsMessage(busy) : null;
      },
      startServer: async () => {
        hushed = calm;
        try {
          if (managedService()) return void (await serviceCli().through("start"));
          markStopped(layout.runDir, false);
          await locked(startUnlocked);
        } finally {
          hushed = false;
        }
      },
      verifyTargets: verifyPairTargets,
      t3Cli,
      pairing: setupPairing,
      wsl: wslInfo(),
      service: {
        status: () => serviceCli().status(),
        install: async (options) => {
          hushed = calm;
          try {
            return await serviceCli({ throwing: options?.adopt === true }).install(options);
          } finally {
            hushed = false;
          }
        },
      },
      tailscaleFound: () => findOnPath("tailscale", process.env.PATH ?? "") !== null || Boolean(process.env.OPEN_BOTS_TAILSCALE),
      // `openbots url` as one function (remoteCli.mjs): the URL, a terminal QR code and the code.
      // Its errors come back to setup (which says them and goes on) instead of ending the process.
      phoneUrl: (options) =>
        phoneUrl(
          {
            layout,
            ports: { t3: t3Port, web: webPort, control: ctlPort },
            say,
            die: (message) => {
              throw new Error(message);
            },
            running: () => supervisorAlive(readPid()),
            ownEnvironmentId,
          },
          options,
        ),
    });
    // What stopped it, as every failure: one sentence, then its status word and the one next step.
    if (result.failure) die(result.failure.message, result.failure.word);
    if (!result.ok) process.exitCode = 1;
    break;
  }
  case "stop":
    // The Serve mapping this install made goes first: nothing of ours holds its port while stopped.
    await remoteCli().releaseForStop();
    // Through the service manager when there is one, so the stop sticks (systemd and launchd would
    // restart a supervisor that just exited); with cron, a marker the watchdog obeys until a start.
    if (managedService()) {
      const before = supervisorAlive(readPid()) ? readPid() : null;
      await serviceCli().through("stop");
      // systemd or launchd stopped it: said once, as a stop of our own says it (it used to read "not running").
      const stopped = before !== null && !supervisorAlive(before);
      if (stopped && saidStopped !== before) say(`stopped (supervisor pid ${before})`);
      await locked(() => stopUnlocked({ quietIfStopped: stopped }));
    } else {
      if (serviceRecord()?.kind === "cron") markStopped(layout.runDir, true);
      await locked(stopUnlocked);
    }
    await stopManagedExecutor(layout, say);
    break;
  case "restart":
    // An install that was never started (no recorded ports, nothing running) has nothing to restart,
    // and would come up on the default ports, where a dev stack may be (fresh-install re-check NEW-5).
    if (recordedPorts === null && !supervisorAlive(readPid())) {
      die(`this install (${layout.root}) was never started, so there is nothing to restart: use \`openbots start\` (with --port, --web-port and --control-port to pick its ports).`, "NOTHING_TO_RESTART");
    }
    // It comes back on the ports it had: a port variable in the shell never moves it (a flag does, and says so).
    setAsideVariables({ keys: layout.dev && values["no-web"] ? ["t3", "control"] : ["t3", "web", "control"], whileRunning: false });
    // It says it will come back: the supervisor's last /v1/health says "restart", so open chats
    // say "Restarting…" (restartIntent.mjs). Removed once it started again or failed.
    markRestartIntent(layout.runDir);
    process.on("exit", () => clearRestartIntent(layout.runDir));
    if (managedService()) {
      // The phone URL goes with the stop and comes back after the start, as below.
      await remoteCli().releaseForStop();
      await serviceCli().through("restart");
      await remoteCli().resumeAfterStart();
      if (!values.quiet) await printPairing();
      break;
    }
    markStopped(layout.runDir, false);
    // Restarts T3 only: a managed Executor keeps running (`openbots executor stop|start`). New ports move it.
    // The phone URL goes with the stop and comes back after the start, as for stop and start.
    await remoteCli().releaseForStop();
    await locked(async () => {
      const wasRunning = supervisorAlive(readPid());
      await stopUnlocked();
      // A restart that fails after the stop leaves the install stopped: its error says so.
      // Only for this start: once it is up, a later failure (another command's `stop` meanwhile) isn't the restart's (qa-2 g-20).
      const stoppedByRestart = (message) => `${String(message).replace(/[\s.:;,]*$/, ".")} This install was stopped by the restart and is not running now: \`openbots start\` starts it again on the ports it had.`;
      if (wasRunning) beforeDie.push(stoppedByRestart);
      await startUnlocked({ justStopped: true });
      if (beforeDie.includes(stoppedByRestart)) beforeDie.splice(beforeDie.indexOf(stoppedByRestart), 1);
    });
    await remoteCli().resumeAfterStart();
    if (!values.quiet) await printPairing();
    break;
  case "executor":
    await executorCommand(positionals[1] ?? "status", values, layout, { say, die });
    break;
  case "update": {
    if (layout.dev || !PACKAGED) die("update is for an installed release; a checkout updates with `git pull && npm run setup && npm run build`, then `openbots restart`", "WRONG_INSTALL");
    const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    const launcherOf = (version) => versionLauncher(layout, version);
    try {
      // No argument: the newest release; a version (not a path that exists): that release. Both
      // come from GitHub with the tarball's sha256 from the release's SHA256SUMS.
      const spec = positionals[1] ?? null;
      const wanted = spec === null || (versionSpec(spec) !== null && !fs.existsSync(spec)) ? spec : undefined;
      let release = null;
      if (wanted !== undefined) {
        if (values.sha256 !== undefined) die("--sha256 goes with a release file, folder or URL: a release found by version is checked against its own SHA256SUMS", "USAGE");
        const installed = currentVersion(layout) ?? VERSION;
        release = await resolveRelease({ spec: wanted, installed });
        if (release.version === null) {
          say(nothingToUpdateWords(installed, release.newest, releaseSource().web));
          break;
        }
      }
      const result = await runUpdate({
        layout,
        say,
        running: () => supervisorAlive(readPid()),
        // What runs, whatever `current` says: its version and runtime are never pruned from under it.
        runningVersion: () => {
          const pid = readPid();
          return supervisorAlive(pid) ? supervisorVersion(layout, pid) : null;
        },
        // Checked (sha256, links, version, SHA256SUMS) before any of it or npm runs.
        fetch: () =>
          release === null
            ? fetchRelease(spec, { sha256: values.sha256 })
            : fetchRelease(release.url, { sha256: release.sha256, loopbackBase: release.loopbackBase, expectedFrom: "the one the release's SHA256SUMS lists" }),
        // The release's pinned server first (downloaded, or --server-archive, and checked by its
        // sha256; a failure leaves nothing installed), then the release beside the current one.
        install: async (release) => {
          await installServerRuntime(layout, { pin: release.serverPin, offline: offlineArchive(values["server-archive"]), log: say });
          installVersion(layout, { sourceDir: release.dir, version: release.version, log: say });
        },
        check: (version) => spawnSync(process.execPath, [launcherOf(version), "setup", "--check"], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_HOME: layout.root } }).status === 0,
        confirm: async () => {
          if (values.yes) return true;
          if (!interactive) {
            say("Not a terminal, so OpenBots keeps running its current version. Rerun with --yes to restart now, or run `openbots restart` later.");
            return false;
          }
          return askYes("  Restart now? [Y/n] ", true);
        },
        // The new launcher restarts it: its supervisor, its web app (through the service when there is one).
        restart: (version) => void spawnSync(process.execPath, [launcherOf(version), "restart", "--quiet"], { stdio: "inherit", env: process.env }),
        // Up, and the supervisor is that very version's (a supervisor of unknown version is not).
        // Ctrl-C while waiting counts as "didn't come up": the update rolls back instead of leaving it half-switched.
        healthy: async (version, timeoutMs) => {
          let interrupted = false;
          const onInterrupt = () => {
            interrupted = true;
            say("interrupted: going back to the version before");
          };
          process.on("SIGINT", onInterrupt);
          try {
            const deadline = Date.now() + timeoutMs;
            while (Date.now() < deadline && !interrupted) {
              if ((await runningNow()) && supervisorVersion(layout, readPid()) === version) return true;
              await sleep(2_000);
            }
            return false;
          } finally {
            process.off("SIGINT", onInterrupt);
          }
        },
      });
      if (result.outcome === "rolled-back" || result.outcome === "refused") process.exitCode = 1;
    } catch (error) {
      die(error.message, wordOf(error, "UPDATE_FAILED"));
    }
    break;
  }
  case "uninstall": {
    if (layout.dev) die("uninstall is for an install; a checkout is removed by deleting it", "WRONG_INSTALL");
    const plan = uninstallPlan(layout, { purge: values.purge, binFile: path.join(path.resolve(values["bin-dir"] ?? defaultBinDir()), "openbots") });
    const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
    await runUninstall({
      layout,
      plan,
      say,
      confirm: async () => {
        if (values.yes) return true;
        if (!interactive) {
          say("Not a terminal, so nothing was removed. Rerun with --yes to confirm from a script.");
          return false;
        }
        return askYes(`  Remove OpenBots${values.purge ? " and its data" : ""} from this computer? [y/N] `, false);
      },
      // A second question, "no" by default, at a terminal only: once the command is gone there is no OpenBots left to purge with.
      askPurge: interactive && !values.yes ? (question) => askYes(question, false) : null,
      stop: async () => {
        // Stopped by hand first, so the cron watchdog can't start it again before its lines go.
        markStopped(layout.runDir, true);
        // The Tailscale Serve mapping this install made goes too (as at a stop): nothing would answer it.
        await remoteCli().releaseForStop();
        if (managedService()) await serviceCli().through("stop").catch(() => {});
        await locked(stopUnlocked);
        await stopManagedExecutor(layout, say);
      },
      removeService: () => serviceCli().uninstall(),
    });
    break;
  }
  case "service": {
    if (layout.dev) die("the service is for an install; the dev stack uses `npm run dev`", "WRONG_INSTALL");
    const sub = positionals[1] ?? "status";
    const cli = serviceCli();
    if (sub === "install") {
      refuseConflictingPorts({ keys: ["t3", "web", "control"] });
      const interactive = process.stdin.isTTY && process.stdout.isTTY && !values.yes;
      await cli.install({ interactive, ask: (question, yes) => askYes(question, yes) });
    } else if (sub === "uninstall") await cli.uninstall();
    else if (sub === "show") cli.show();
    else if (sub === "restart") {
      if (!(await cli.through("restart"))) die("no service manager runs this install (`openbots restart` restarts it)", "NO_SERVICE_MANAGER");
    } else if (sub === "status") {
      const status = cli.status();
      if (values.json) process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
      else {
        say(`always on: ${status.kind === null || status.problems.includes("boot-off") ? serviceWords(null) : `${serviceWords(status.kind)} (${status.name}${status.active ? ", running" : ", not running"})`}`);
        for (const problem of status.problems) say(`  ! ${serviceProblemText(problem, { name: status.name })}`);
      }
    } else die(`service takes install, show, status, restart or uninstall, not ${JSON.stringify(sub)}`, "USAGE");
    break;
  }
  case "tools":
    await toolsCommand(positionals[1] ?? "status", values, layout, { say, die, browser: installBrowserForCli });
    break;
  case "sign":
    await signCommand(positionals[1], values, { say, die });
    break;
  case "answer":
    refuseConflictingPorts({ keys: ["t3", "control"] });
    await botsCli().answer();
    break;
  case "routines":
    refuseConflictingPorts({ keys: ["t3", "control"] });
    await botsCli().routines();
    break;
  case "receipts":
    refuseConflictingPorts({ keys: ["control"] });
    await botsCli().receipts();
    break;
  case "skills":
    skillsCommand(positionals[1], values, { say, die, backupRoot: path.join(layout.root, "skills-backup") });
    break;
  case "status":
    refuseConflictingPorts({ keys: layout.dev ? ["t3"] : ["t3", "web", "control"] });
    await (values.bots ? statusBots() : status());
    break;
  case "logs":
    logs();
    break;
  case "pair":
    if (values["forget-origin"]?.length) {
      let result;
      try {
        result = forgetPairingOrigins(layout, values["forget-origin"], { ownWebPort: launcherWebPort(layout) ?? webPort, force: values.force });
      } catch (error) {
        die(error.message, wordOf(error, "USAGE"));
      }
      say(result.removed.length > 0 ? `no longer allowed: ${result.removed.join(", ")}` : "none of those origins were allowed");
      say(`allowed bot-web origins: ${result.remaining.join(", ") || "none"}`);
    } else if (values.phone) {
      refuseConflictingPorts({ keys: ["t3", "web", "control"] });
      await remoteCli().pairPhone();
    } else {
      refuseConflictingPorts({ keys: layout.dev ? ["t3"] : ["t3", "web", "control"] });
      await (values.json ? printPairingJson() : printPairing());
    }
    break;
  case "open":
    refuseConflictingPorts({ keys: layout.dev ? ["t3"] : ["t3", "web", "control"] });
    await deliverPairing({ explicit: true });
    break;
  case "sessions":
    sessions();
    break;
  case "token":
    refuseConflictingPorts({ keys: ["t3"] });
    if (values.revoke) {
      revokeSession(values.revoke);
      say(`revoked session ${values.revoke}`);
    } else if (values.prune) {
      pruneScriptSessions();
    } else {
      await token();
    }
    break;
  case "reset": {
    // Only a T3 home inside this install's state root that holds nothing else (security review of FI-06).
    const refusal = resetRefusal(layout);
    if (refusal !== null) die(`nothing deleted: ${refusal}`, "NOT_CONFIRMED");
    await confirmReset();
    await remoteCli().releaseForStop();
    await locked(async () => {
      await stopUnlocked();
      fs.rmSync(layout.t3Home, { recursive: true, force: true });
      clearCachedSession(scriptTokenFile);
      say(`deleted ${layout.t3Home}`);
    });
    break;
  }
}
