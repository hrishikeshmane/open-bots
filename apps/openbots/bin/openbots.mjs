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
// This file reads the options, prints the help and picks the command; the commands themselves are
// in src/cli/ (context.mjs: the state they share; lifecycle, pairing, install, delegations).

// Ctrl-C from the first moment of a setup (setupInterrupt.mjs): this one is read and run before the
// rest of the launcher, which the lines below load only then (a static import list is all read first).
import { letSignalsIn } from "../src/setupInterrupt.mjs";

const { spawnSync } = await import("node:child_process");
const fs = await import("node:fs");
const path = await import("node:path");
const { parseArgs } = await import("node:util");

const { bareCommand } = await import("../src/cli/bareCommand.mjs");
const { createCliContext, diskFullWords, runFiles } = await import("../src/cli/context.mjs");
const { runDelegations } = await import("../src/cli/delegations.mjs");
const { runInstall } = await import("../src/cli/install.mjs");
const { runLifecycle } = await import("../src/cli/lifecycle.mjs");
const { runPairing } = await import("../src/cli/pairing.mjs");
const { runStatus } = await import("../src/cli/status.mjs");
const { appPaths, linkRuntime, writeNodeShim } = await import("../src/install.mjs");
const { PACKAGED } = await import("../src/kit.mjs");
const { keepLoopbackOffProxy } = await import("../src/loopbackProxy.mjs");
const { APP_DIR, assertIsolated, canonicalPath, resolveLayout } = await import("../src/paths.mjs");
const { readRecordedPorts, resolvePorts } = await import("../src/ports.mjs");
const { terminalQr } = await import("../src/remote/qr.mjs");
const { applyHostEnv, applyServiceEnv, HOST_LAYOUT_VARIABLES } = await import("../src/serviceEnv.mjs");
const { handOffArgs } = await import("../src/setup.mjs");
const { wordOf } = await import("../src/statusWords.mjs");
const { RELEASE_REPO } = await import("../src/update.mjs");
// A Ctrl-C while it loaded ends a setup here, before anything runs (Node runs a handler only from its loop).
await letSignalsIn();

// Everything the launcher and the T3 it starts write is owner-only (fresh-install QA FI-15).
process.umask(0o077);
// Before any request: this launcher's calls to its own server, launcher API and Executor (and those
// of every program it starts) never go through an HTTP(S)_PROXY.
keepLoopbackOffProxy();

/** The release (apps/openbots/package.json); the web app's About and Diagnostics show it too. */
const VERSION = JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8")).version;

const USAGE = `openbots: runs OpenBots on this computer: its own chat server and the web app you open in your browser.

Usage: openbots <command> [options]

Most used:
  openbots setup        set OpenBots up and open it in your browser, signed in (again: it repairs)
  openbots start        start OpenBots and open it in your browser
  openbots open         open OpenBots in your browser again, signed in
  openbots status       whether it's running and where, and anything that keeps your Bots from working
  openbots stop         stop OpenBots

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
  start [--print]       start OpenBots (through the service when one is installed), then open it in
                        this computer's browser, signed in (it prints the link where there is no
                        browser: over SSH, no desktop, --print)
  stop                  stop OpenBots: its chat server, the web app and, when OpenBots runs it, the
                        vault for connected apps; with a service, it stays stopped until you start it
  restart               restart OpenBots' chat server (the vault for connected apps keeps running)
  status [--json]       what keeps Bots from working (the sandbox, the sign-in, connected apps), then:
                        is it running and at which address, where its state is, what keeps it running
                        (--verbose: ports, pids)
  status --bots [--json]
                        each Bot: its last reply, what waits on you (cards, held channel messages,
                        handoffs, a reply that asks you), its next routine, its own starts today, one word
  run                   OpenBots in the foreground: what a service runs
  service install [--cron] | status [--json] | show | restart | uninstall
                        keep OpenBots running across logouts and restarts (a systemd user service,
                        a macOS login item, or cron where there is neither)
  update [<version>] [--yes] [--restore-chats] [--server-archive FILE]
                        the newest release from GitHub (stable ones only while this one is stable),
                        or exactly <version> (an older one goes back), checked against the release's
                        SHA256SUMS: installed beside this one with the chat server it pins, switched
                        to, and back to this one if it doesn't come up. When the new chat server
                        changes your chats' database, it is copied first. Going back to a version
                        that can't open the newer database puts that copy back: messages since then
                        are lost to it, so it asks (a script passes --restore-chats)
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
  executor setup [--executor-port N] [--catalog-url U] [--external --url U --key-file F | --fake] | start | stop | status [--json] | off
                        the vault that keeps your connected apps' sign-ins (Executor)
  tools status | install [--from <dir | file:// URL | https:// URL>] [--force] | record --bwrap <file> --socat <file>
                        the sandbox's own bwrap and socat for hosts without them (<state>/tools): install
                        takes OpenBots' prebuilt ones (Linux x64, carried in this package, sha256-pinned;
                        --from another copy) when the system has none, then the browser a Bot's computer
                        runs (a pinned, sha256-checked download); record takes your own builds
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
  --control-port N      the port the app and these commands use to control OpenBots (default 4779)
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

/**
 * The state every command shares (src/cli/context.mjs): the output switches and `die` from here on;
 * the options, the layout, the ports and the run files once they are read below.
 */
const cli = createCliContext(process.argv, process.env, { version: VERSION });
// An error nothing caught is a bug's, not the owner's: one line and INTERNAL (the stack with --verbose).
// A full disk is nobody's bug: said as one, with what frees it (DISK_FULL), whatever write found it.
const uncaught = (error) => {
  const full = diskFullWords(cli, error, "OpenBots couldn't save what this command needs");
  if (full !== null) return cli.die(cli.verbose ? `${full}\n${error?.stack ?? error}` : full, "DISK_FULL");
  return cli.die(cli.verbose ? error : (error?.message ?? String(error)), wordOf(error, "INTERNAL"));
};
process.on("uncaughtException", uncaught);
process.on("unhandledRejection", uncaught);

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
  // update to an older version that can't open the chats: go back to the copy of them too
  "restore-chats": { type: "boolean", default: false },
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

/** parseArgs' refusal as a person reads it: the option, and the one it was likely meant to be. */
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
  cli.die(optionProblem(error), "USAGE");
}
cli.values = parsed.values;
cli.positionals = parsed.positionals;
cli.progressToStderr = cli.values.json;
if (cli.values.version || cli.positionals[0] === "version") {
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
 * own entries of USAGE (every one that starts with its name), not the whole text.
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

const helpTopic = cli.positionals[0] === "help" ? cli.positionals[1] : cli.positionals[0];
if (cli.values.help || cli.positionals[0] === "help" || (KNOWN_COMMANDS.has(cli.positionals[0]) && cli.positionals[1] === "help")) {
  if (helpTopic !== undefined && helpTopic !== "help" && !KNOWN_COMMANDS.has(helpTopic) && helpTopic !== "connect") cli.die(unknownCommand(helpTopic), "USAGE");
  process.stdout.write(`${(helpTopic === undefined || helpTopic === "help" ? null : commandHelp(helpTopic)) ?? USAGE}\n`);
  process.exit(0);
}
if (cli.positionals[0] !== undefined && !KNOWN_COMMANDS.has(cli.positionals[0])) cli.die(unknownCommand(cli.positionals[0]), "USAGE");
/** How many words each command takes after its name; more is a mistake said, never ignored (`openbots stop now`). */
const COMMAND_WORDS = { logs: 1, sign: 1, answer: 1, update: 1, executor: 1, tools: 1, remote: 1, url: 1, service: 1, skills: 1, routines: 2 };
if (cli.positionals[0] !== undefined && cli.positionals.length - 1 > (COMMAND_WORDS[cli.positionals[0]] ?? 0)) {
  const extra = cli.positionals.slice(1 + (COMMAND_WORDS[cli.positionals[0]] ?? 0));
  cli.die(`\`openbots ${cli.positionals[0]}\` doesn't take ${extra.map((word) => JSON.stringify(word)).join(" ")} (\`openbots ${cli.positionals[0]} --help\` says what it takes)`, "USAGE");
}

try {
  cli.layout = resolveLayout({ dev: cli.values.dev });
} catch (error) {
  cli.die(error.message, wordOf(error, "NOT_ISOLATED"));
}
cli.devCli = cli.layout.dev;
// `npx openbots` with nothing set up sets it up (src/cli/bareCommand.mjs); otherwise a bare command is `status`.
// "Nothing set up" is no installed launcher (an uninstall keeps the data, not the install), or one
// whose setup stopped before the first start recorded its ports.
if (cli.positionals[0] === undefined) {
  const bare = bareCommand({
    packaged: PACKAGED,
    dev: cli.layout.dev,
    installed: fs.existsSync(appPaths(cli.layout).launcher),
    started: readRecordedPorts(cli.layout) !== null,
    terminal: Boolean(process.stdin.isTTY && process.stdout.isTTY),
  });
  if (bare.command === null) {
    cli.say(bare.line);
    process.exit(1);
  }
  cli.command = bare.command;
} else cli.command = cli.positionals[0];
// Another copy this one hands the command to gets it spelled out: it decides nothing again.
cli.handedArgs = handOffArgs(process.argv.slice(2), cli.command, cli.positionals[0]);
// A service doesn't inherit a shell: `run` and the cron lines' `--from-service` apply the PATH and
// the provider variables setup saved (serviceEnv.mjs), before anything resolves a program. So does
// `executor`, whose setup, off and start rewrite the Bots' settings in this process: they are then
// computed from what the service's launcher has (where `claude` runs from, so its folder stays
// write-denied, and any protection kept there), never from whatever shell the command was typed in.
// This host's own settings (config/host.env) follow, on every command and both layouts, last so they win.
try {
  if (!cli.layout.dev && (cli.command === "run" || cli.command === "executor" || cli.values["from-service"])) applyServiceEnv(cli.layout);
  cli.hostSettings = applyHostEnv(cli.layout);
  // host.env may set what shapes the layout under the root (the dedicated $HOME, the server's data): again with it.
  if (cli.hostSettings.some((name) => HOST_LAYOUT_VARIABLES.includes(name))) cli.layout = resolveLayout({ dev: cli.values.dev });
} catch (error) {
  cli.die(error.message, wordOf(error, "BAD_SETTING"));
}
// Run by the desktop app (its Electron as Node): the install's command follows the app to wherever it is now.
if (PACKAGED && !cli.layout.dev && process.versions.electron && fs.existsSync(appPaths(cli.layout).current)) {
  try {
    linkRuntime(cli.layout);
    // What Claude starts for the Bots runs on Node through this, never the app's GUI (env.mjs nodeCommand).
    process.env.OPEN_BOTS_NODE = writeNodeShim(cli.layout);
  } catch {
    // the command keeps its old link; setup repairs it
  }
}
// The release package run from somewhere else (npx's cache, an `npm i -g`) while an install exists:
// that install's launcher answers, so there is one OpenBots per state dir (install-v04 §3.1).
if (PACKAGED && !cli.layout.dev && !["setup", "update", "uninstall"].includes(cli.command)) {
  const installed = appPaths(cli.layout).launcher;
  if (fs.existsSync(installed) && canonicalPath(installed) !== canonicalPath(path.join(APP_DIR, "bin", "openbots.mjs"))) {
    const delegated = spawnSync(process.execPath, [installed, ...cli.handedArgs], { stdio: "inherit", env: process.env });
    process.exit(delegated.status ?? 1);
  }
}
Object.assign(cli, runFiles(cli.layout));

// `openbots status | head` must not crash with EPIPE.
process.stdout.on("error", (error) => {
  if (error.code === "EPIPE") process.exit(process.exitCode ?? 0);
  throw error;
});

// The ports: a flag, else OPEN_BOTS_*_PORT, else what this install's last start recorded, else
// the defaults (ports.mjs). Recorded ports outlive a stop, so a plain `start` comes back on them.
cli.recordedPorts = readRecordedPorts(cli.layout);
try {
  cli.ports = resolvePorts({ flags: cli.values, env: process.env, recorded: cli.recordedPorts });
} catch (error) {
  // A flag's value is this command's mistake (USAGE); a variable's or a file's is a setting.
  cli.die(error.message, error.message.startsWith("--") ? "USAGE" : wordOf(error, "BAD_SETTING"));
}

// Every command checks isolation before touching files or the network. Then
// make sure the run directory exists: the lock lives there, and a fresh state
// directory (first clone, CI) has none yet.
try {
  assertIsolated(cli.layout, [cli.t3Port, cli.webPort, cli.ctlPort]);
} catch (error) {
  cli.die(error.message, wordOf(error, "NOT_ISOLATED"));
}
fs.mkdirSync(cli.layout.runDir, { recursive: true, mode: 0o700 });

/** Which group runs each command (src/cli/<group>.mjs). */
const RUN = {
  start: runLifecycle, run: runLifecycle, stop: runLifecycle, restart: runLifecycle,
  status: runStatus, logs: runStatus,
  pair: runPairing, open: runPairing, url: runPairing, sessions: runPairing, token: runPairing,
  setup: runInstall, update: runInstall, uninstall: runInstall, service: runInstall,
  remote: runDelegations, devices: runDelegations, executor: runDelegations, tools: runDelegations, sign: runDelegations,
  answer: runDelegations, routines: runDelegations, receipts: runDelegations, skills: runDelegations, reset: runDelegations,
};
await RUN[cli.command](cli, cli.command);
