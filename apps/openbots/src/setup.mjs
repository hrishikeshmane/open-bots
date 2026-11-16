// `openbots setup` (docs/design/install-v04.md §3.2, §3.4): one command and a few Y/n questions,
// with no browser needed. Each step checks before it changes anything, so running it again repairs
// instead of duplicating; `--check` only reports. `--yes` answers every question with its default;
// without a terminal it never runs sudo (that becomes a "next" line).
//
// Reused from T3 as they are: the pinned server, its CLI for the setup's short session, and its provider
// probe (through the adapter's script client: `providers`, `refreshProvider`, and the instance
// upsert T3 validates). OpenBots never installs Claude Code or Codex and has no sign-in of its own:
// the owner installs the CLIs and signs in to Claude Code as for T3, and the launcher picks both up
// while it runs (control/providerPickup.mjs).
//
//   1. This computer, the installed copy (install.mjs) and the command, the chat server (the
//      pinned release archive: downloaded once or --server-archive, runtime.mjs installServerRuntime), the ports
//   2. Sandbox: the existing bwrap/socat trial; the distro's packages after a yes (sudo). macOS:
//      the Seatbelt trial only (nothing to install)
//   3. Claude for your Bots: Claude Code and Codex found (never installed), the provider variables
//      the service keeps (service.env), the server started, the Bots' config dir and instance set
//      up, whether the owner's Claude Code sign-in reaches them
//  3b. Connected apps: no question, on by default (`appsStep`): the launcher gets Executor ready in
//      the background as it starts; `--no-apps` records "apps off" first
//   4. Always on: the service (serviceCli.mjs)
//   5. Your phone: remoteCli.mjs `phoneUrl` (`openbots url`: the one-origin URL, a terminal QR, the code)
//   6. A first Bot: no question (QA v0.4 bug 12: a "Y" that made nothing); the web app's first
//      visit makes OpenBot (bot-web OpenBotStarter.tsx), and the last lines say so
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { controlPaths, controlUrl, credentialHint, credentialLookingDirs } from "./control/config.mjs";
import { compatLine, executorCompat, executorHostProblem, readAppsOff, readExecutorConfig, writeAppsOff } from "./control/executor.mjs";
import { botsSandboxSupport, botTmpTooLong, cliSearchPath, findOnPath, ownerProviderEnvironment } from "./control/sandbox.mjs";
import { readControlToken } from "./control/token.mjs";
import { appPaths, currentVersion, defaultBinDir, installVersion, linkRuntime, newerVersion, onPath, pruneVersions, readInstall, runtimeNode, switchCurrent, writeInstall, writeShim } from "./install.mjs";
import { importKit, PACKAGED } from "./kit.mjs";
import { loadScriptClient } from "./limits/kit.mjs";
import { APP_DIR, REPO_ROOT, canonicalPath } from "./paths.mjs";
import { installServerRuntime, serverRuntimeStatus } from "./runtime.mjs";
import { offlineArchive } from "./serverFetch.mjs";
import { parseIssuedSession } from "./scriptToken.mjs";
import { readRemote, remoteState, remoteUrls } from "./remote/config.mjs";
import { ensureSandboxTools, UNSUPPORTED } from "./toolsCli.mjs";
import { setUpExecutor } from "./executorCli.mjs";
import { detectKind, serviceWords } from "./service.mjs";
import { hostEnvFile, mergeServiceEnv, readServiceEnv, serviceEnvChanges, serviceEnvFile, servicePath, writeServiceEnv } from "./serviceEnv.mjs";
import { serverBotsAuth } from "./statusBlockers.mjs";
import { readT3Settings } from "./t3Settings.mjs";

/** The CLIs the Bots run on, by command: what setup and `status` call them. */
export const PROVIDER_CLIS = Object.freeze({ claude: "Claude Code", codex: "Codex" });

/** A provider CLI as setup looks for it: PATH, then the installers' dirs (sandbox.mjs cliSearchPath), the way the launcher picks it up later. */
export const findProviderCli = (command, { pathValue = process.env.PATH ?? "", home = os.homedir() } = {}) => findOnPath(command, cliSearchPath(pathValue, home));

/** The "next" line for a CLI that isn't installed: OpenBots never installs one, and picks it up once it is. */
export const installNext = (command) => `${PROVIDER_CLIS[command]}: install it, then OpenBots picks it up by itself (no setup again)`;

/** The "next" line while the Bots aren't signed in: they use the owner's own Claude Code sign-in. */
export const SIGN_IN_NEXT = "sign in to Claude Code once (run `claude` and type /login): your Bots use that sign-in";
/** The scopes of setup's short server session: register the Bots' instance and read its probe. */
export const SETUP_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate", "providers:manage"]);
export const SETUP_LABEL = "openbots-setup";
/** The Node the launcher needs (apps/openbots/package.json engines; the one version the docs state). */
export const MIN_NODE = "24.13.1";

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

/** Setup's last line. "All set up already" only when nothing is left under Next (a stranger read it as done while the sandbox was red). */
export function setupSummary({ seconds, check, changes, nexts }) {
  const took = seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
  const left = nexts.length === 0 ? "" : ` ${nexts.length === 1 ? "One thing still needs" : `${nexts.length} things still need`} you (Next, below).`;
  if (check) return `Done in ${took}. Checked only: nothing changed.${left}`;
  if (changes.length > 0) return `Done in ${took}. Changed: ${changes.join(", ")}.${left}`;
  return nexts.length === 0 ? `Done in ${took}. Nothing changed: it was all set up already.` : `Done in ${took}. Nothing changed.${left}`;
}


/**
 * `ctx` (from the launcher's CLI): `layout`, `version`, `pin` (the server package), `values` (the
 * flags), `interactive` (stdin and stdout are a terminal), `askYes(question, yes)`, `ports`,
 * `webUrl`, `t3Url`, `running()`, `portsProblem()`, `startServer()`, `verifyTargets()` (before the
 * launcher's token goes anywhere), `t3Cli(args)`, `printPairing()`, `service` (serviceCli),
 * `out(line)`.
 */
export async function runSetup(ctx) {
  const { layout, values, version } = ctx;
  const out = ctx.out ?? ((line = "") => process.stdout.write(`${line}\n`));
  const check = values.check === true;
  const startedAt = Date.now();
  const changes = [];
  const nexts = [];
  const home = os.homedir();
  const short = (target) => (target && (target === home || target.startsWith(`${home}${path.sep}`)) ? `~${target.slice(home.length)}` : target);
  const ok = (label, text) => out(`  ✓ ${label.padEnd(15)} ${text}`);
  const warn = (label, text) => out(`  ! ${label.padEnd(15)} ${text}`);
  const skip = (label, text) => out(`  - ${label.padEnd(15)} ${text}`);
  /**
   * A question: asked on a terminal (`--yes`: its default); without one its default, except a
   * `tty` question (sudo, a sign-in), which needs a terminal and is a "no" there. Never in --check.
   */
  const decide = async (question, defaultYes, { tty = false } = {}) => {
    if (check) return false;
    if (ctx.interactive) return values.yes ? defaultYes : ctx.askYes(`  ${question} ${defaultYes ? "[Y/n]" : "[y/N]"} `, defaultYes);
    return tty ? false : defaultYes;
  };

  out(`OpenBots ${version} setup. It asks before anything that needs sudo or signs in.${check ? " (--check: it only reports.)" : ""}`);
  out();

  // 1. This computer, the install, the ports.
  const release = osRelease();
  let free = "";
  try {
    let probe = layout.root;
    while (!fs.existsSync(probe)) probe = path.dirname(probe);
    const stat = fs.statfsSync(probe);
    free = `, ${Math.floor((stat.bavail * stat.bsize) / 1e9)} GB free`;
  } catch {
    // no statfs: say nothing
  }
  if (!["linux", "darwin"].includes(process.platform)) {
    warn("This computer", `${process.platform} isn't supported (Linux x64 and macOS on Apple silicon are)`);
    return { changes, ok: false };
  }
  // The chat server brings its own runtime; the launcher itself is tested on Node 24.
  if (newerVersion(MIN_NODE, process.versions.node)) {
    warn("This computer", `Node ${process.versions.node} is too old: OpenBots needs Node ${MIN_NODE} or newer`);
    return { changes, ok: false };
  }
  ok("This computer", `${release.PRETTY_NAME ?? `${os.type()} ${os.release()}`} ${process.arch}, Node ${process.versions.node}${free}`);

  const binDir = path.resolve(values["bin-dir"] ?? defaultBinDir());
  if (!PACKAGED) {
    ok("Installed", `runs from this checkout (${short(REPO_ROOT)}); \`npm run install-cli\` puts openbots on your PATH`);
  } else if (check) {
    const installed = currentVersion(layout);
    if (installed === null) warn("Installed", "not yet (`openbots setup` installs this copy)");
    else ok("Installed", `${short(path.join(appPaths(layout).versionsDir, installed))}`);
  } else {
    // npx's copy installed itself and handed over to the installed one (the launcher's CLI): its changes come along.
    changes.push(...(ctx.inheritedChanges ?? []));
    const { changes: installed, active, shim } = await installSelf({ layout, version, binDir, decide });
    changes.push(...installed);
    if (shim.conflict) warn("Command", `${short(shim.file)} is ${shim.conflict === "checkout" ? "a checkout's (npm run install-cli)" : "not OpenBots'"}: left as it is. \`${process.execPath} ${appPaths(layout).launcher}\` runs this install.`);
    ok("Installed", `${short(path.join(appPaths(layout).versionsDir, active))}, command: ${short(shim.file)}`);
    if (!onPath(binDir)) nexts.push(`add ${short(binDir)} to your PATH: export PATH="${binDir}:$PATH" (in ~/.bashrc or ~/.zshrc), then open a new shell`);
  }
  // The chat server: what start runs, so the steps below (and every start) never download it.
  if (check) {
    const server = serverRuntimeStatus(layout);
    if (server.installed) ok("Chat server", `${server.version}, ${short(server.dir)}`);
    else warn("Chat server", `${server.version} isn't installed yet (\`openbots setup\` downloads it once)`);
  } else {
    try {
      const server = await (ctx.installServer ?? ((options) => installServerRuntime(layout, options)))({ offline: offlineArchive(values["server-archive"]), log: (line) => out(`    ${line}`) });
      if (server.installed) changes.push(`chat server ${server.version}`);
      ok("Chat server", `${server.version}, ${short(server.dir)}`);
    } catch (error) {
      warn("Chat server", `not installed: ${error.message}`);
      out("  Offline: openbots setup --server-archive <the release archive> (it is checked against this release's sha256).");
      return { changes, ok: false };
    }
  }
  const portsProblem = await ctx.portsProblem();
  if (portsProblem) {
    warn("Ports", portsProblem);
    out("  Pick free ones: openbots setup --port N --web-port N --control-port N (they're remembered).");
    return { changes, ok: false };
  }
  ok("Ports", `server ${ctx.ports.t3}, web app ${ctx.ports.web}, launcher ${ctx.ports.control} (this computer only)`);

  // 2. Sandbox.
  out();
  out(`Sandbox: Bots run their commands inside ${process.platform === "darwin" ? "macOS's own sandbox (Seatbelt)" : "bubblewrap"}.`);
  const paths = controlPaths(layout);
  const tooLong = botTmpTooLong(paths.botTmpDir, { dev: paths.dev === true });
  if (process.platform === "darwin") {
    // Part of macOS: nothing to install or ask, only the trial (sandbox.mjs seatbeltTrial).
    const support = botsSandboxSupport(paths);
    if (support.available) ok("Sandbox", "macOS's sandbox passed the sandbox check");
    else {
      warn("Sandbox", `not ready: ${support.missing.join(", ")}`);
      nexts.push(tooLong !== null ? "the sandbox: set OPEN_BOTS_HOME to a shorter folder, then run `openbots setup` again" : "the sandbox: run OpenBots from a plain Terminal or its service, not from inside another sandbox, then `openbots setup` again");
    }
  } else if (tooLong !== null) {
    // No tool fixes a path that is too long: say so first, offer nothing.
    warn("Sandbox", `not ready: ${tooLong}`);
    nexts.push("the sandbox: set OPEN_BOTS_HOME to a shorter folder, then run `openbots setup` again");
  } else {
    let support = botsSandboxSupport(paths);
    if (support.available) ok("Sandbox", `bubblewrap and socat passed the sandbox check (${short(path.dirname(support.binaries.bwrap ?? ""))})`);
    else {
      const command = sandboxPackagesCommand(release);
      const missing = support.missing.join(", ");
      // The distro's packages first (sudo, asked first)…
      if (command !== null && (await decide(`${missing.includes("fails") ? missing : "bubblewrap and socat aren't installed"}. Install them now?\n    ${command.join(" ")}\n `, true, { tty: true }))) {
        spawnSync(command[0], command.slice(1), { stdio: "inherit" });
        support = botsSandboxSupport(paths);
        if (support.available) changes.push("sandbox packages");
      }
      // …else OpenBots' prebuilt ones (no sudo): pinned by sha256 in this release and tried here
      // before they are used (toolsCli.mjs ensureSandboxTools, the same as `openbots tools install`).
      let toolsNext = null;
      if (!support.available && (await decide("Use OpenBots' prebuilt bubblewrap and socat? They're checked against this release's sha256 and tried here first; no sudo.", true))) {
        try {
          const result = await ensureSandboxTools(layout, { from: values["tools-from"] ?? null });
          if (result.action === "installed") changes.push("sandbox tools");
          if (result.action === "needs-source") toolsNext = "the sandbox: this copy doesn't carry the prebuilt tools; `openbots setup --tools-from <dir or https URL>` (or `openbots tools install --from …`) installs them from a copy you have";
          if (result.action === "unsupported") toolsNext = `the sandbox: ${UNSUPPORTED()}`;
          if (result.action === "trial-failed") toolsNext = `the sandbox: OpenBots' prebuilt tools don't run here (${result.problem}); see docs/guide/sandbox-without-root.md`;
        } catch (error) {
          toolsNext = `the sandbox: the prebuilt tools weren't installed (${error?.message ?? error})`;
        }
        support = botsSandboxSupport(paths);
      }
      if (support.available) ok("Sandbox", "bubblewrap and socat passed the sandbox check");
      else {
        warn("Sandbox", `not ready: ${support.missing.join(", ")}`);
        nexts.push(toolsNext ?? (command === null ? "the sandbox: `openbots tools install` (OpenBots' prebuilt tools, no sudo), or build them once (docs/guide/sandbox-without-root.md)" : `the sandbox: ${command.join(" ")} (or \`openbots tools install\`: OpenBots' prebuilt tools, no sudo)`));
      }
    }
  }

  // Credential-looking folders Bots may still read: a hint, OPEN_BOTS_SECRET_DIRS denies them.
  const credentialDirs = credentialLookingDirs({ home, skip: [layout.root] });
  if (credentialDirs.length === 0) ok("Secrets", "no other credential-looking folders in your home");
  for (const found of credentialDirs) warn("Secrets", credentialHint(found, { short, hostEnv: hostEnvFile(layout) }));

  // 3. Claude for your Bots.
  out();
  out("Claude for your Bots. They use your Claude Code sign-in and provider, never its hooks, tools or other settings.");
  const claude = findProviderCli("claude", { home });
  if (claude === null) {
    warn("Claude Code", "not installed");
    nexts.push(installNext("claude"));
  } else {
    const probed = spawnSync(claude, ["--version"], { encoding: "utf8", timeout: 15_000 });
    const claudeVersion = probed.status === 0 ? /\d+\.\d+\.\d+/.exec(probed.stdout)?.[0] : null;
    ok("Claude Code", `${claudeVersion ? `${claudeVersion} at ` : ""}${short(claude)}`);
  }
  const codex = findProviderCli("codex", { home });
  if (codex === null) skip("Codex", "not installed (optional: install it any time and Bots (Codex) sets itself up)");
  else ok("Codex", `${short(codex)}: Bots (Codex) sets itself up`);

  // What the service keeps from this shell (it doesn't inherit one): names only on screen. What is
  // saved stays (another shell may lack AWS_PROFILE or the API key); a new or changed value is
  // asked about; only `--forget-env NAME` removes one. PATH is rebuilt every time. The owner's Claude
  // Code settings' provider variables are not kept here: the launcher reads them live (sandbox.mjs
  // ownerProviderEnvironment), so a rotated token keeps working.
  const saved = readServiceEnv(layout) ?? {};
  const forget = values["forget-env"] ?? [];
  for (const name of forget) out(`  - ${name} ${name in saved ? "is no longer kept" : "wasn't kept"} for the service`);
  const asked = serviceEnvChanges(saved);
  const set = {};
  if (asked.provider.length > 0 && (await decide(`The service will use this shell's ${asked.provider.join(", ")} (saved in ${short(serviceEnvFile(layout))}; no secrets). Save ${asked.provider.length === 1 ? "it" : "them"}?`, true))) {
    for (const name of asked.provider) set[name] = process.env[name];
  }
  for (const name of asked.secrets) {
    if (await decide(`${name} is set here. Save it for the service too? It stays in a file only you can read, and Bots can't.`, false)) set[name] = process.env[name];
  }
  if (!check) {
    if (writeServiceEnv(layout, { PATH: servicePath({ binDir }), ...mergeServiceEnv(saved, { set, forget }) })) changes.push("service environment");
  }

  // `--no-apps` before the server starts: a launcher that starts gets apps ready unless they're off.
  appsBeforeStart(paths, { dev: ctx.layout.dev, check, noApps: values["no-apps"] === true, port: values["executor-port"] });

  // The server: Set up needs it (no browser: the launcher's own API and the server's CLI).
  if (!(await ctx.running())) {
    if (check) warn("Server", "not running (setup starts it)");
    else {
      out("  Starting OpenBots (the first start prepares the server; it can take a minute) …");
      try {
        await ctx.startServer();
      } catch (error) {
        warn("Server", `didn't start: ${error?.message ?? error}`);
        out("  Run `openbots setup` again once that's fixed (`openbots logs` has the details).");
        return { changes, ok: false };
      }
      changes.push("started");
    }
  }
  const bots = check ? botsReport(ctx, paths) : await setUpBots(ctx, paths, { changes });
  if (bots.configDir) ok("Bots set up", short(bots.configDir));
  else warn("Bots set up", bots.problem ?? "not yet");
  if (bots.authenticated) ok("Signed in", bots.authLabel ?? "yes");
  else if (!check && bots.configDir) {
    skip("Signed in", "not yet");
    nexts.push(SIGN_IN_NEXT);
  } else if (check) skip("Signed in", "not yet, as far as the server last checked");

  // 3b. Connected apps: no question (`appsStep`). The launcher began getting them ready as it
  // started; setup goes on and says at the end whether that worked.
  out();
  const apps = await appsStep(paths, {
    dev: ctx.layout.dev,
    check,
    noApps: values["no-apps"] === true,
    kick: async () => {
      await ctx.verifyTargets();
      return controlPost(ctx, paths, "/v1/executor/turn-on");
    },
    read: async () => (await controlGet(ctx, paths, "/v1/executor")).turnOn ?? null,
  });
  const printApps = (rows) => {
    for (const row of rows) (row.mark === "note" ? out(`    ${row.text}`) : { ok, warn, skip }[row.mark]("Apps", row.text));
  };
  printApps(apps.rows);
  changes.push(...apps.changes);
  nexts.push(...apps.nexts);

  // 4. Always on.
  out();
  const service = ctx.service.status();
  if (values["no-service"]) skip("Always on", service.kind ? serviceWords(service.kind) : "skipped (--no-service); `openbots service install` later");
  else if (service.kind && service.installed && !check) {
    const repaired = await ctx.service.install({ interactive: ctx.interactive && !values.yes, ask: ctx.askYes, quietIfCurrent: true });
    if (repaired.changed) changes.push("service repaired");
    ok("Always on", serviceWords(service.kind));
  } else if (check) {
    if (service.kind) ok("Always on", `${serviceWords(service.kind)}${service.problems.length ? ` (${service.problems.join(", ")})` : ""}`);
    else skip("Always on", "off");
  } else {
    const kind = values.cron ? "cron" : detectKind();
    const question =
      kind === "systemd-user"
        ? "Keep OpenBots running when you log out and after a restart?\n  It installs a user service (systemd) and turns on lingering for your user."
        : kind === "launchd"
          ? "Keep OpenBots running while you're logged in at this Mac, and after a restart?\n  It installs a login item (launchd) that keeps the Mac from idle sleep."
          : kind === "cron"
            ? "Keep OpenBots running after a restart?\n  This computer has no per-user services, so it adds two lines to your crontab: one at boot, one that starts OpenBots again if it stops."
            : null;
    if (question === null) skip("Always on", "this computer has no service manager OpenBots knows; `openbots start` after each restart");
    else if (await decide(question, true)) {
      const installed = await ctx.service.install({ interactive: ctx.interactive && !values.yes, ask: ctx.askYes, quietIfCurrent: true });
      if (installed.changed) changes.push("always on");
      ok("Always on", serviceWords(installed.kind));
    } else skip("Always on", "off; `openbots service install` later");
  }

  // 5. Your phone: `openbots url` (remoteCli.mjs phoneUrl) at the end, after a yes. It changes
  // how this computer is reached, so without a terminal it needs `--url tailscale` to say yes.
  out();
  const remote = readRemote(paths.controlDir);
  const phoneOn = remoteState(remote) === "on";
  let wantPhone = false;
  if (values.url === "none") skip("Phone URL", "skipped (--url none); `openbots url` turns it on later");
  else if (check) phoneOn ? ok("Phone URL", remoteUrls(remote).web) : skip("Phone URL", "off (`openbots url` turns it on)");
  else if (!phoneOn && !ctx.tailscaleFound()) {
    skip("Phone URL", "Tailscale isn't on this computer");
    nexts.push("your phone: install Tailscale on this computer and your phone (https://tailscale.com/download), then `openbots url`");
  } else {
    const question = phoneOn ? `Your phone URL is ${remoteUrls(remote).web}. Show a QR code that pairs a phone, at the end?` : "Turn on your phone URL? It's private to your tailnet (one Tailscale Serve mapping, no Funnel).";
    wantPhone = values.url === "tailscale" || (await decide(question, true, { tty: true }));
    if (!wantPhone) {
      skip("Phone URL", phoneOn ? remoteUrls(remote).web : "off");
      nexts.push("your phone: `openbots url` prints the URL, a QR code and a pairing code");
    }
  }

  // Where getting apps ready got to while the rest ran (a slow download never held setup up).
  const settled = await apps.settle();
  if (settled.rows.length > 0) {
    out();
    printApps(settled.rows);
  }
  nexts.push(...settled.nexts);

  out();
  const seconds = Math.round((Date.now() - startedAt) / 1000);
  out(setupSummary({ seconds, check, changes, nexts }));
  if (nexts.length > 0) {
    out("");
    out("Next:");
    for (const line of nexts) out(`  - ${line}`);
  }
  const up = !check && (await ctx.running());
  if (up && !values.quiet) {
    out("");
    // Opened in this computer's browser when there is one (a desktop, a person at the terminal), else printed.
    out("On this computer:");
    await ctx.printPairing();
    out("Then: the first visit opens OpenBot, your first Bot. Say hello; it asks before it sends, deletes or pays.");
  }
  out("");
  out("Later: openbots status · openbots url (a new phone code) · openbots open (a new link in your browser) · openbots help");
  // The flow ends on the phone: its URL, a terminal QR code and the pairing code.
  if (wantPhone && up) {
    out("");
    try {
      const shown = await ctx.phoneUrl({ label: "setup" });
      if (shown === null) out("  The Tailscale line above wasn't run; `openbots url` runs it and pairs a phone.");
    } catch (error) {
      warn("Phone URL", `not on: ${error?.message ?? error}`);
      out("  `openbots url` tries again once that's fixed.");
    }
  }
  return { changes, ok: true };
}

/** --check: what the server's settings say about the Bots' instance, without starting or writing anything. */
function botsReport(ctx, paths) {
  const instance = readT3Settings(paths.t3SettingsFile ?? path.join(ctx.layout.t3Home, "userdata", "settings.json"))?.providerInstances?.["claude-bots"];
  if (!instance?.config?.homePath) return { configDir: null, problem: "not yet (setup does it)" };
  // Set up only while the server has them on (QA v0.5): off, nothing runs.
  if (instance.enabled === false) return { configDir: null, problem: "turned off on the server; `openbots setup` turns them on" };
  // The server's own last probe, read from its cache (no session in a check).
  return { configDir: instance.config.homePath, authenticated: serverBotsAuth(ctx.layout) === "authenticated", authLabel: null };
}

/** A POST to this install's launcher API with its token (verifyTargets ran first). */
const controlPost = (ctx, paths, route) => controlCall(ctx, paths, "POST", route);
/** A GET from it, the same way. */
const controlGet = (ctx, paths, route) => controlCall(ctx, paths, "GET", route);

async function controlCall(ctx, paths, method, route) {
  const token = readControlToken(paths.controlDir);
  if (!token) throw new Error("the launcher API has no token yet");
  const response = await fetch(`${controlUrl(ctx.ports.control)}${route}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(method === "POST" ? { "content-type": "application/json" } : {}) },
    ...(method === "POST" ? { body: "{}" } : {}),
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${route} answered ${response.status}${body?.error ? `: ${body.error}` : ""}`);
  return body;
}

/**
 * Apps before the server starts (a launcher that starts gets them ready unless they're off), only
 * while none are set up: `--no-apps` (scripts, CI) records the owner's "apps off"; `--executor-port`
 * sets a managed Executor up on that port for the start to download and run. `off` | `set up` | null.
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
 * /v1/executor's `turnOn`) once and says on, or the failure and APPS_LATER. A slow download never
 * holds setup up. Rows: `{ mark: ok | warn | skip | note, text }`.
 */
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
    rows.push({ mark: "warn", text: `not on yet (${error?.message ?? error})` });
    nexts.push("apps will start the next time OpenBots starts (`openbots restart`)");
    return { rows, nexts, changes, ...done };
  }
  if (config === null) changes.push("apps on");
  const said = (turnOn) => {
    if (turnOn?.state === "on") return { rows: [{ mark: "ok", text: `on${where}: connect an account on Connect apps` }], nexts: [] };
    if (turnOn?.state === "failed") return { rows: [{ mark: "warn", text: `didn't turn on (${turnOn.error ?? "no reason given"})` }], nexts: [APPS_LATER] };
    return null;
  };
  const now = said(state);
  if (now !== null) return { rows: [...rows, ...now.rows], nexts: [...nexts, ...now.nexts], changes, ...done };
  rows.push({ mark: "ok", text: `getting ready in the background${config === null ? " (the first start downloads them)" : where}` });
  return { rows, nexts, changes, settle: async () => said(await read().catch(() => null)) ?? { rows: [], nexts: [] } };
}

/**
 * "Set up" without a browser (install-v04 §3.4 step 4), what the web app's Set up does: the launcher
 * writes the Bots' config dir and settings (`POST /v1/bots-provider/ensure`), then the `claude-bots`
 * instance is registered with the server through the adapter's script client (T3 validates it;
 * skipped when the server's settings already hold exactly it), then the server's own probe says
 * whether the Bots are signed in. `{ configDir, authenticated, authLabel, problem }`.
 */
async function setUpBots(ctx, paths, { changes, refresh = false }) {
  try {
    await ctx.verifyTargets();
    const info = await controlPost(ctx, paths, "/v1/bots-provider/ensure");
    const kit = await importKit("t3-adapter/botsInstance");
    const settings = readT3Settings(path.join(ctx.layout.t3Home, "userdata", "settings.json"));
    const instance = settings?.providerInstances?.[kit.BOTS_PROVIDER_INSTANCE_ID];
    // The control API's list, then the owner's Claude Code provider variables, which only the launcher reads (sandbox.mjs ownerProviderEnvironment).
    const listed = Array.isArray(info.providerEnvironment) ? info.providerEnvironment : [];
    const environment = [...listed, ...(ownerProviderEnvironment({ home: ctx.layout.userHome }) ?? []).filter((entry) => !listed.some((each) => each.name === entry.name))];
    // The server keeps a credential's value apart (its entry here is empty), so a credential is compared by name; a changed one is the launcher's next look to write.
    const stored = Array.isArray(instance?.environment) ? instance.environment : [];
    const configured =
      instance?.driver === "claudeAgent" &&
      instance?.enabled !== false &&
      instance?.config?.homePath === info.configDir &&
      kit.botsEnvironmentMatches(stored, environment.filter((entry) => entry.sensitive !== true)) &&
      environment.every((entry) => entry.sensitive !== true || stored.some((each) => each?.name === entry.name && each.sensitive === true));
    const session = issueSession(ctx);
    try {
      const { withT3Script } = await loadScriptClient();
      const options = { url: ctx.t3Url, token: session.token };
      if (!configured) {
        await withT3Script(options, (t3) => t3.upsertProviderInstance(kit.BOTS_PROVIDER_INSTANCE_ID, kit.botsProviderInstanceConfig(info.configDir, environment, true)));
        changes.push("Bots' instance");
      }
      // A server that just started answers with its cached last probe first (QA MVP: "not yet" for a
      // Bedrock login that worked): signed in settles it; anything else waits for a probe that
      // finished after this asked (or 45 s).
      const asked = Date.now();
      let probing = refresh || !configured;
      if (probing) await withT3Script(options, (t3) => t3.refreshProvider(kit.BOTS_PROVIDER_INSTANCE_ID)).catch(() => {});
      let status = null;
      const deadline = asked + 45_000;
      while (Date.now() < deadline) {
        const providers = await withT3Script(options, (t3) => t3.providers);
        status = kit.botsProviderStatus({ providers }, kit.BOTS_PROVIDER_INSTANCE_ID);
        if (probeSettled(status, providers.find((provider) => provider.instanceId === kit.BOTS_PROVIDER_INSTANCE_ID)?.checkedAt, asked)) break;
        if (!probing && status.configured) {
          probing = true;
          await withT3Script(options, (t3) => t3.refreshProvider(kit.BOTS_PROVIDER_INSTANCE_ID)).catch(() => {});
        }
        await new Promise((resolve) => setTimeout(resolve, 1_500));
      }
      return { configDir: info.configDir, authenticated: status?.authenticated === true, authLabel: status?.authLabel ?? status?.authType ?? null, problem: null };
    } finally {
      try {
        ctx.t3Cli(["auth", "session", "revoke", session.sessionId]);
      } catch {
        // it lapses in 10 minutes anyway
      }
    }
  } catch (error) {
    return { configDir: null, authenticated: false, problem: `couldn't set them up (${error?.message ?? error}); Set up in the web app's setup wizard (or Settings › Advanced › Diagnostics) does the same` };
  }
}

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
  const shim = writeShim(binDir, { ...runtime, launcher: appPaths(layout).launcher, root: layout.root }, { force: false });
  if (shim.changed) {
    changes.push("command");
    writeInstall(layout, { binFile: shim.file });
  }
  return { changes, active, shim, binDir };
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
