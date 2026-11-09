// `openbots setup` (docs/design/install-v04.md §3.2, §3.4): one command and a few Y/n questions,
// with no browser needed. Each step checks before it changes anything, so running it again repairs
// instead of duplicating; `--check` only reports. `--yes` answers every question with its default;
// without a terminal it never runs sudo and never signs in (those become "next" lines).
//
// Reused from T3 as they are: the pinned server, its CLI for the setup's short session, its provider
// probe (through the adapter's script client: `providers`, `refreshProvider`, and the instance
// upsert T3 validates), Claude's own installer command (T3's NATIVE_INSTALL_COMMANDS in
// providerReadiness.logic.ts) and `claude auth login`.
//
//   1. This computer, the installed copy (install.mjs) and the command, the chat server (the
//      pinned release archive: downloaded once or --server-archive, runtime.mjs installServerRuntime), the ports
//   2. Sandbox: the existing bwrap/socat trial; the distro's packages after a yes (sudo). macOS:
//      the Seatbelt trial only (nothing to install)
//   3. Claude for your Bots: Claude Code, the provider variables the service keeps (service.env),
//      the server started, the Bots' config dir and instance set up, the sign-in
//  3b. Connected apps: Executor set up and started after a yes (executorCli.mjs `turnOnExecutor`)
//   4. Always on: the service (serviceCli.mjs)
//   5. Your phone: remoteCli.mjs `phoneUrl` (`openbots url`: the one-origin URL, a terminal QR, the code)
//   6. A first Bot: no question (setup can't make one yet: M6's `openbots bots create`); the last
//      lines say where the web app makes it in one tap (QA v0.4 bug 12: a "Y" that made nothing)
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { controlPaths, controlUrl, credentialHint, credentialLookingDirs } from "./control/config.mjs";
import { compatLine, executorCompat, executorHostProblem, readExecutorConfig } from "./control/executor.mjs";
import { botsSandboxSupport, botTmpTooLong, findOnPath } from "./control/sandbox.mjs";
import { readControlToken } from "./control/token.mjs";
import { appPaths, currentVersion, defaultBinDir, installVersion, onPath, pruneVersions, readInstall, switchCurrent, writeInstall, writeShim } from "./install.mjs";
import { importKit, PACKAGED } from "./kit.mjs";
import { loadScriptClient } from "./limits/kit.mjs";
import { APP_DIR, REPO_ROOT, canonicalPath } from "./paths.mjs";
import { installServerRuntime, serverRuntimeStatus } from "./runtime.mjs";
import { offlineArchive } from "./serverFetch.mjs";
import { parseIssuedSession } from "./scriptToken.mjs";
import { readRemote, remoteState, remoteUrls } from "./remote/config.mjs";
import { ensureSandboxTools, UNSUPPORTED } from "./toolsCli.mjs";
import { turnOnExecutor } from "./executorCli.mjs";
import { detectKind, serviceWords } from "./service.mjs";
import { hostEnvFile, mergeServiceEnv, readServiceEnv, serviceEnvChanges, serviceEnvFile, servicePath, writeServiceEnv } from "./serviceEnv.mjs";
import { serverBotsAuth } from "./statusBlockers.mjs";
import { readT3Settings } from "./t3Settings.mjs";

/** Claude's own installer, the command T3's onboarding offers (providerReadiness.logic.ts NATIVE_INSTALL_COMMANDS.claudeAgent.posix). */
export const CLAUDE_INSTALL_COMMAND = "curl -fsSL https://claude.ai/install.sh | bash";
/** The scopes of setup's short server session: register the Bots' instance and read its probe. */
export const SETUP_SCOPES = Object.freeze(["orchestration:read", "orchestration:operate", "providers:manage"]);
export const SETUP_LABEL = "openbots-setup";
/** The Node the launcher needs (apps/openbots/package.json engines; the one version the docs state). */
export const MIN_NODE = "24.13.1";
/** The template setup offers for a first Bot. */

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

/** a is newer than b (numeric parts compare as numbers; a release is newer than its prerelease, 0.4.0 > 0.4.0-rc.1). */
/** Setup's last line. "All set up already" only when nothing is left under Next (a stranger read it as done while the sandbox was red). */
export function setupSummary({ seconds, check, changes, nexts }) {
  const took = seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
  const left = nexts.length === 0 ? "" : ` ${nexts.length === 1 ? "One thing still needs" : `${nexts.length} things still need`} you (Next, below).`;
  if (check) return `Done in ${took}. Checked only: nothing changed.${left}`;
  if (changes.length > 0) return `Done in ${took}. Changed: ${changes.join(", ")}.${left}`;
  return nexts.length === 0 ? `Done in ${took}. Nothing changed: it was all set up already.` : `Done in ${took}. Nothing changed.${left}`;
}

export function newerVersion(a, b) {
  const parts = (value) => String(value).split(/[.-]/).map((part) => (/^\d+$/.test(part) ? Number(part) : part));
  const [x, y] = [parts(a), parts(b)];
  for (let index = 0; index < Math.max(x.length, y.length); index += 1) {
    if (x[index] === y[index]) continue;
    if (x[index] === undefined) return typeof y[index] === "string";
    if (y[index] === undefined) return typeof x[index] !== "string";
    return typeof x[index] === "number" && typeof y[index] === "number" ? x[index] > y[index] : String(x[index]) > String(y[index]);
  }
  return false;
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
  out("Claude for your Bots. They sign in on their own, apart from your Claude Code.");
  let claude = findOnPath("claude", process.env.PATH ?? "");
  if (claude === null) {
    if (await decide(`Claude Code isn't installed. Install it with Claude's own installer?\n    ${CLAUDE_INSTALL_COMMAND}\n `, true, { tty: true })) {
      spawnSync("sh", ["-c", CLAUDE_INSTALL_COMMAND], { stdio: "inherit" });
      claude = findOnPath("claude", `${process.env.PATH ?? ""}${path.delimiter}${path.join(home, ".local", "bin")}`);
      if (claude) changes.push("Claude Code");
    }
    if (claude === null) {
      warn("Claude Code", "not found on your PATH");
      nexts.push(`Claude Code: ${CLAUDE_INSTALL_COMMAND}`);
    }
  }
  if (claude !== null) {
    const probed = spawnSync(claude, ["--version"], { encoding: "utf8", timeout: 15_000 });
    const claudeVersion = probed.status === 0 ? /\d+\.\d+\.\d+/.exec(probed.stdout)?.[0] : null;
    ok("Claude Code", `${claudeVersion ? `${claudeVersion} at ` : ""}${short(claude)}`);
  }

  // What the service keeps from this shell (it doesn't inherit one): names only on screen. What is
  // saved stays (another shell may lack AWS_PROFILE or the API key); a new or changed value is
  // asked about; only `--forget-env NAME` removes one. PATH is rebuilt every time.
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
    const loginCommand = `CLAUDE_CONFIG_DIR=${bots.configDir} claude auth login`;
    if (values["no-sign-in"] || claude === null) {
      skip("Signed in", "not yet");
      nexts.push(`sign the Bots in: ${loginCommand}`);
    } else if (await decide("Bots aren't signed in yet. Sign in now? This opens Claude's sign-in.", true, { tty: true })) {
      out("    (Claude's own sign-in runs here; finish it in your browser, or follow the link it prints)");
      spawnSync(claude, ["auth", "login"], { stdio: "inherit", env: { ...process.env, CLAUDE_CONFIG_DIR: bots.configDir } });
      const again = await setUpBots(ctx, paths, { changes, refresh: true });
      if (again.authenticated) {
        changes.push("signed in");
        ok("Signed in", again.authLabel ?? "yes");
      } else {
        warn("Signed in", "not yet");
        nexts.push(`sign the Bots in: ${loginCommand}`);
      }
    } else {
      skip("Signed in", "not yet");
      nexts.push(`sign the Bots in: ${loginCommand}`);
    }
  } else if (check) skip("Signed in", "not yet, as far as the server last checked");

  // 3b. Connected apps (v0.4 M10): Executor, the vault Bots reach apps through, set up and started
  // the way `openbots executor setup` and `start` do (turnOnExecutor). The web app's Connect apps
  // page offers the same "Turn on apps" later.
  out();
  const apps = readExecutorConfig(paths, { dev: ctx.layout.dev });
  // Executor's app runtime needs glibc 2.35: on an older Linux it runs with OpenBots' own system
  // libraries (executorCompat.mjs), said in one line; only where those can't stand in are apps
  // not offered (QA v0.4 bug 4).
  const appsHostProblem = executorHostProblem();
  const appsCompat = appsHostProblem ? null : executorCompat();
  const managedApps = apps.config === null || apps.config.mode === "managed";
  if (appsCompat && managedApps && !values["no-apps"]) out(`    ${compatLine(appsCompat.glibc)}`);
  if (appsHostProblem && (apps.config === null || apps.config.mode === "managed")) {
    if (apps.config === null) skip("Apps", `${appsHostProblem}; skipped`);
    else {
      warn("Apps", `${appsHostProblem}, so Executor can't run here`);
      nexts.push("apps: `openbots executor off` turns them off on this machine");
    }
  } else if (apps.config !== null) ok("Apps", apps.config.mode === "managed" ? `on (Executor at ${apps.config.url}${appsCompat ? ", with OpenBots' own system libraries" : ""})` : `on (${apps.config.mode} Executor)`);
  else if (values["no-apps"]) skip("Apps", "off (--no-apps); Connect apps in the web app turns them on");
  else if (check) skip("Apps", "off (Connect apps in the web app, or `openbots setup`, turns them on)");
  else if (await decide("Turn on connected apps? Bots can then use apps you add (any app with an MCP server), only as you allow.\n  It runs Executor, a vault for your sign-ins, on this computer (the first start downloads it).", true)) {
    out("    (starting Executor; the first time takes a minute)");
    try {
      const turned = await turnOnExecutor(paths, { dev: ctx.layout.dev, port: values["executor-port"] });
      changes.push("apps on");
      if (turned.reachable) ok("Apps", "on: connect an account on Connect apps");
      else {
        warn("Apps", `Executor isn't answering yet (${turned.error ?? "starting"})`);
        nexts.push("apps: `openbots executor status` says when Executor answers");
      }
    } catch (error) {
      warn("Apps", `didn't turn on: ${error?.message ?? error}`);
      nexts.push("apps: Connect apps in the web app has Turn on apps");
    }
  } else skip("Apps", "off; Connect apps in the web app turns them on");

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

  // 5. Your phone: `openbots url` (remoteCli.mjs phoneUrl, M4) at the end, after a yes. It changes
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
    out("Then: the first visit opens OpenBot, your first Bot. Say hello; it asks before anything that sends or changes something.");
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

/**
 * A first Bot (install-v04 §3.4 step 7): while there is none, the template setup names at the end.
 * No question: setup can't create a Bot yet, and a "Y" that made nothing misled (QA v0.4 bug 12).
 * TODO(M6): create it here with `openbots bots create --template <id>` (the adapter's script client,
 * routines paused, no intro) after a yes.
 */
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
async function controlPost(ctx, paths, route) {
  const token = readControlToken(paths.controlDir);
  if (!token) throw new Error("the launcher API has no token yet");
  const response = await fetch(`${controlUrl(ctx.ports.control)}${route}`, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
    body: "{}",
    signal: AbortSignal.timeout(60_000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new Error(`${route} answered ${response.status}${body?.error ? `: ${body.error}` : ""}`);
  return body;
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
    const environment = Array.isArray(info.providerEnvironment) ? info.providerEnvironment : [];
    const configured =
      instance?.driver === "claudeAgent" && instance?.enabled !== false && instance?.config?.homePath === info.configDir && kit.botsEnvironmentMatches(Array.isArray(instance.environment) ? instance.environment : [], environment);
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
export async function installSelf({ layout, version, binDir, decide }) {
  const changes = [];
  const result = installVersion(layout, { sourceDir: APP_DIR, version });
  if (result.changed) changes.push(`installed ${version}`);
  const before = currentVersion(layout);
  let active = before ?? version;
  if (before !== version && (before === null || newerVersion(version, before) || (await decide(`OpenBots ${before} is installed. Switch it to this ${version}?`, false)))) {
    switchCurrent(layout, version);
    writeInstall(layout, { version, previous: before, installedAt: new Date().toISOString(), nodePath: process.execPath });
    changes.push(before === null ? "current version" : `switched ${before} -> ${version}`);
    active = version;
  }
  const record = readInstall(layout) ?? {};
  const removed = pruneVersions(layout, [active, record.previous].filter(Boolean));
  if (removed.length > 0) changes.push(`removed old version${removed.length === 1 ? "" : "s"} ${removed.join(", ")}`);
  const shim = writeShim(binDir, { nodePath: process.execPath, launcher: appPaths(layout).launcher, root: layout.root }, { force: false });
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
