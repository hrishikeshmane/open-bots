import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

import { setAsideWords } from "../chatsWords.mjs";
import { findOnPath } from "../control/sandbox.mjs";
import { stopManagedExecutor } from "../executorCli.mjs";
import { appPaths, currentVersion, defaultBinDir, installVersion } from "../install.mjs";
import { DEFAULT_WEB_ROOT, PACKAGED } from "../kit.mjs";
import { stillLeft } from "../leftBehind.mjs";
import { isRecorded, lookAt } from "../ownProcess.mjs";
import { ourProcess } from "../pidFile.mjs";
import { busyPorts, busyPortsMessage } from "../ports.mjs";
import { phoneUrl } from "../remoteCli.mjs";
import { installServerRuntime } from "../runtime.mjs";
import { offlineArchive } from "../serverFetch.mjs";
import { markStopped, serviceProblemText, serviceWords } from "../service.mjs";
import { installSelf, nodeRefusal, runningFromInstall, runSetup } from "../setup.mjs";
import { installAndHandOver } from "../setupInterrupt.mjs";
import { StatusError, wordOf } from "../statusWords.mjs";
import { runUninstall, uninstallPlan } from "../uninstall.mjs";
import { fetchRelease, nothingToUpdateWords, releaseSource, resolveRelease, runUpdate, supervisorVersion, versionLauncher, versionSpec } from "../update.mjs";
import { wslInfo, wslRefusal } from "../wsl.mjs";
import { askYes, chooseFirstStartPorts, locked, managedService, ownEnvironmentId, readPid, refuseConflictingPorts, remoteCli, runningNow, serviceRecord, sleep, supervisorAlive, t3Cli, t3Connection } from "./context.mjs";
import { dieNotStopped, orphanedT3, refuseChats, serviceCli, startUnlocked, stopThrough, VAULT, waitingFor } from "./lifecycle.mjs";
import { setupPairing, verifyPairTargets } from "./pairing.mjs";

/** The installed version that runs, a server left by a supervisor that died included (its files are never pruned from under it), or null. */
export function runningVersion(cli) {
  const pid = readPid(cli);
  const leader = supervisorAlive(cli, pid) ? pid : (orphanedT3(cli)?.leader ?? null);
  return leader === null ? null : supervisorVersion(cli.layout, leader);
}

/**
 * Runs `restart()`; the pid of something that ran before and still runs after it, else null. Before:
 * the supervisor, its server and what an earlier stop left on record, each by its pid and start; and
 * the rest of the group that supervisor led, which the restart may leave on record. Anything else on
 * record after it is what the restart itself started: with nothing running before (a rollback from a
 * version that stopped all its own), all of it is.
 */
export async function stillRunsAfter(cli, restart) {
  const { runDir } = cli.layout;
  const supervisor = ourProcess(readPid(cli), path.join(runDir, "supervisor.json"));
  const server = orphanedT3(cli);
  const before = [supervisor, server, ...stillLeft(runDir)].filter((seen) => seen !== null);
  const leader = supervisor?.pid ?? server?.leader ?? null;
  await restart();
  const group = leader === null ? [] : [orphanedT3(cli), ...stillLeft(runDir)].filter((seen) => seen?.pgid === leader);
  return [...before, ...group].find((seen) => isRecorded(lookAt(seen.pid), seen.start))?.pid ?? null;
}

/**
 * Whether going back may lose what came since (`words` says what): asked at a terminal, "no" by
 * default. `--yes` is no answer to it, so an old script can't lose chats; `--restore-chats` is.
 */
export async function mayRestore(cli, words, { interactive, ask = askYes }) {
  if (cli.values["restore-chats"]) return true;
  if (!interactive || cli.values.yes) throw new StatusError("NOT_CONFIRMED", `${words} Nothing was changed. To go back all the same, run it again with \`--restore-chats\``);
  cli.say(words);
  return ask("  Go back, and lose what came since? [y/N] ", false);
}

export async function runInstall(cli, command) {
  switch (command) {
    case "setup": {
      if (cli.layout.dev) cli.die("setup is for an install; contributors use `npm run setup` and `npm run dev`", "WRONG_INSTALL");
      // Before the copy installs itself: WSL 1, or a state folder on a Windows drive (wsl.mjs).
      const wslProblem = wslRefusal(wslInfo(), { stateDir: cli.layout.root });
      if (wslProblem !== null) cli.die(wslProblem.message, wslProblem.word);
      // A Node too old to run it: before the copy installs itself and a command that can't run.
      const oldNode = nodeRefusal();
      if (oldNode !== null) cli.die(oldNode, "NODE_TOO_OLD");
      refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
      const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
      const binDir = path.resolve(cli.values["bin-dir"] ?? defaultBinDir());
      // Setup says in its own rows what started; the launcher's start lines (pids, folders) are for `--verbose`.
      const calm = !cli.values.verbose;
      // npx's (or npm's) copy installs itself, then the installed one runs the rest: what runs from
      // here on (the server, the service) is the install's, never a cache that can go away. An older
      // copy never replaces a newer install by itself (`openbots update` moves versions).
      if (PACKAGED && !cli.values.check && !runningFromInstall(cli.layout)) {
        const code = await installAndHandOver({
          install: () => installSelf({ layout: cli.layout, version: cli.version, binDir, decide: async () => false }),
          // One plain line, never a stack: what is wrong and what to do (QA v0.5 bug 4).
          failed: (error) => cli.die(error.message, wordOf(error, "SETUP_FAILED")),
          handOver: (installed) =>
            spawnSync(process.execPath, [appPaths(cli.layout).launcher, ...cli.handedArgs], {
              stdio: "inherit",
              env: { ...process.env, OPEN_BOTS_SETUP_CHANGES: JSON.stringify(installed.changes) },
            }),
        });
        process.exit(code);
      }
      let inheritedChanges = [];
      try {
        inheritedChanges = JSON.parse(process.env.OPEN_BOTS_SETUP_CHANGES ?? "[]");
      } catch {
        // none
      }
      const result = await runSetup({
        layout: cli.layout,
        beforeDie: cli.beforeDie,
        // A checkout's start serves apps/bot-web/dist: setup says it's missing before it fetches anything.
        webBuilt: () => cli.values["no-web"] === true || fs.existsSync(path.join(path.resolve(cli.values["web-root"] ?? DEFAULT_WEB_ROOT), "index.html")),
        version: cli.version,
        values: cli.values,
        interactive,
        askYes,
        inheritedChanges: Array.isArray(inheritedChanges) ? inheritedChanges : [],
        // Getters: a first start may move the ports (portsProblem, chooseFirstStartPorts).
        get ports() {
          return { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort };
        },
        get webUrl() {
          return cli.webUrl;
        },
        get t3Url() {
          return cli.t3Url;
        },
        running: (...args) => runningNow(cli, ...args),
        // At a Ctrl-C (synchronous: setup's handler exits next): whether this install's OpenBots is up.
        openBotsUp: () => supervisorAlive(cli, readPid(cli)),
        portsProblem: async () => {
          if (supervisorAlive(cli, readPid(cli))) return null;
          await chooseFirstStartPorts(cli);
          // A server of this install whose supervisor died holds its own port: the start stops it first.
          const left = orphanedT3(cli);
          const busy = (await busyPorts(cli.ports, ["t3", "web", "control"])).filter((entry) => left === null || entry.key !== "t3" || !entry.holder?.startsWith(`pid ${left.pid},`));
          return busy.length > 0 ? busyPortsMessage(busy) : null;
        },
        startServer: async () => {
          refuseChats(cli, { unlessRunning: true });
          cli.hushed = calm;
          try {
            if (managedService(cli)) return void (await serviceCli(cli).through("start"));
            markStopped(cli.layout.runDir, false);
            // null: another setup or start had it up already (startUnlocked waited for it): nothing started here.
            return (await locked(cli, () => startUnlocked(cli))) !== null;
          } finally {
            cli.hushed = false;
          }
        },
        verifyTargets: (...args) => verifyPairTargets(cli, ...args),
        // Setup's own progress line while its new launcher doesn't answer yet, not the one other commands print.
        onLauncherWait: (say) => {
          cli.saysWait = say;
        },
        t3Cli: (...args) => t3Cli(cli, ...args),
        serverConnection: () => t3Connection(cli),
        pairing: (...args) => setupPairing(cli, ...args),
        wsl: wslInfo(),
        service: {
          status: () => serviceCli(cli).status(),
          install: async (options) => {
            cli.hushed = calm;
            try {
              return await serviceCli(cli, { throwing: options?.adopt === true }).install(options);
            } finally {
              cli.hushed = false;
            }
          },
        },
        tailscaleFound: () => findOnPath("tailscale", process.env.PATH ?? "") !== null || Boolean(process.env.OPEN_BOTS_TAILSCALE),
        // `openbots url` as one function (remoteCli.mjs): the URL, a terminal QR code and the code.
        // Its errors come back to setup (which says them and goes on) instead of ending the process.
        phoneUrl: (options) =>
          phoneUrl(
            {
              layout: cli.layout,
              ports: { t3: cli.t3Port, web: cli.webPort, control: cli.ctlPort },
              say: cli.say,
              die: (message) => {
                throw new Error(message);
              },
              running: () => supervisorAlive(cli, readPid(cli)),
              ownEnvironmentId: (...args) => ownEnvironmentId(cli, ...args),
            },
            options,
          ),
      });
      // What stopped it, as every failure: one sentence, then its status word and the one next step.
      if (result.failure) cli.die(result.failure.message, result.failure.word);
      if (!result.ok) process.exitCode = 1;
      break;
    }
    case "update": {
      if (cli.layout.dev || !PACKAGED) cli.die("update is for an installed release; a checkout updates with `git pull && npm run setup && npm run build`, then `openbots restart`", "WRONG_INSTALL");
      const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
      const launcherOf = (version) => versionLauncher(cli.layout, version);
      for (const line of setAsideWords(cli.layout)) cli.say(line);
      try {
        // No argument: the newest release; a version (not a path that exists): that release. Both
        // come from GitHub with the tarball's sha256 from the release's SHA256SUMS.
        const spec = cli.positionals[1] ?? null;
        const wanted = spec === null || (versionSpec(spec) !== null && !fs.existsSync(spec)) ? spec : undefined;
        let release = null;
        if (wanted !== undefined) {
          if (cli.values.sha256 !== undefined) cli.die("--sha256 goes with a release file, folder or URL: a release found by version is checked against its own SHA256SUMS", "USAGE");
          const installed = currentVersion(cli.layout) ?? cli.version;
          release = await resolveRelease({ spec: wanted, installed });
          if (release.version === null) {
            cli.say(nothingToUpdateWords(installed, release.newest, releaseSource().web));
            break;
          }
        }
        const result = await runUpdate({
          layout: cli.layout,
          say: cli.say,
          running: () => supervisorAlive(cli, readPid(cli)),
          // What runs, whatever `current` says: its version and runtime are never pruned from under it.
          runningVersion: () => runningVersion(cli),
          // Checked (sha256, links, version, SHA256SUMS) before any of it or npm runs.
          fetch: () =>
            release === null
              ? fetchRelease(spec, { sha256: cli.values.sha256 })
              : fetchRelease(release.url, { sha256: release.sha256, loopbackBase: release.loopbackBase, expectedFrom: "the one the release's SHA256SUMS lists" }),
          // The release's pinned server first (downloaded, or --server-archive, and checked by its
          // sha256; a failure leaves nothing installed), then the release beside the current one.
          install: async (release) => {
            await installServerRuntime(cli.layout, { pin: release.serverPin, offline: offlineArchive(cli.values["server-archive"]), log: cli.say });
            installVersion(cli.layout, { sourceDir: release.dir, version: release.version, log: cli.say });
          },
          check: (version) => spawnSync(process.execPath, [launcherOf(version), "setup", "--check"], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_HOME: cli.layout.root } }).status === 0,
          mayRestore: (words) => mayRestore(cli, words, { interactive }),
          confirm: async () => {
            if (cli.values.yes) return true;
            if (!interactive) {
              cli.say("Not a terminal, so OpenBots keeps running its current version. Rerun with --yes to restart now, or run `openbots restart` later.");
              return false;
            }
            return askYes("  Restart now? [Y/n] ", true);
          },
          // The new launcher restarts it: its supervisor, its web app (through the service when there is one).
          restart: (version) => stillRunsAfter(cli, () => spawnSync(process.execPath, [launcherOf(version), "restart", "--quiet"], { stdio: "inherit", env: process.env })),
          // Up, and the supervisor is that very version's (a supervisor of unknown version is not).
          // Ctrl-C while waiting counts as "didn't come up": the update rolls back instead of leaving it half-switched.
          healthy: async (version, timeoutMs) => {
            let interrupted = false;
            const onInterrupt = () => {
              interrupted = true;
              cli.say("interrupted: going back to the version before");
            };
            process.on("SIGINT", onInterrupt);
            try {
              const goOn = waitingFor(cli, timeoutMs);
              while ((await goOn()) && !interrupted) {
                if ((await runningNow(cli)) && supervisorVersion(cli.layout, readPid(cli)) === version) return true;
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
        cli.die(error.message, wordOf(error, "UPDATE_FAILED"));
      }
      break;
    }
    case "uninstall": {
      if (cli.layout.dev) cli.die("uninstall is for an install; a checkout is removed by deleting it", "WRONG_INSTALL");
      const plan = uninstallPlan(cli.layout, { purge: cli.values.purge, binFile: path.join(path.resolve(cli.values["bin-dir"] ?? defaultBinDir()), "openbots") });
      const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY);
      await runUninstall({
        layout: cli.layout,
        plan,
        say: cli.say,
        confirm: async () => {
          if (cli.values.yes) return true;
          if (!interactive) {
            cli.say("Not a terminal, so nothing was removed. Rerun with --yes to confirm from a script.");
            return false;
          }
          return askYes(`  Remove OpenBots${cli.values.purge ? " and its data" : ""} from this computer? [y/N] `, false);
        },
        // A second question, "no" by default, at a terminal only: once the command is gone there is no OpenBots left to purge with.
        askPurge: interactive && !cli.values.yes ? (question) => askYes(question, false) : null,
        stop: async () => {
          // Stopped by hand first, so the cron watchdog can't start it again before its lines go.
          markStopped(cli.layout.runDir, true);
          // The Tailscale Serve mapping this install made goes too (as at a stop): nothing would answer it.
          const phone = await remoteCli(cli).releaseForStop();
          // Nothing is removed while anything of ours runs: it has these files open, and the command and the record are what finds it again.
          const until = `until \`openbots start\`${serviceRecord(cli) === null ? "" : " or the next boot"}`;
          const refuse = (stopped, who) => dieNotStopped(cli, stopped, "nothing was removed", { who, done: `Already done: OpenBots is marked as stopped, so nothing starts it again ${until}${phone === null ? "" : `; its phone URL is off${phone.back ? " until then" : ""}`}` });
          // The manager's own trouble is no reason to stay: its unit goes next.
          const server = await stopThrough(cli);
          if (!server.gone) refuse(server);
          const apps = await stopManagedExecutor(cli.layout, cli.verbose ? cli.say : () => {});
          if (!apps.gone) refuse(apps, VAULT);
        },
        removeService: () => serviceCli(cli).uninstall(),
      });
      break;
    }
    case "service": {
      if (cli.layout.dev) cli.die("the service is for an install; the dev stack uses `npm run dev`", "WRONG_INSTALL");
      const sub = cli.positionals[1] ?? "status";
      const manager = serviceCli(cli);
      if (sub === "install") {
        refuseConflictingPorts(cli, { keys: ["t3", "web", "control"] });
        const interactive = process.stdin.isTTY && process.stdout.isTTY && !cli.values.yes;
        await manager.install({ interactive, ask: (question, yes) => askYes(question, yes) });
      } else if (sub === "uninstall") await manager.uninstall();
      else if (sub === "show") manager.show();
      else if (sub === "restart") {
        if (!(await manager.through("restart"))) cli.die("no service manager runs this install (`openbots restart` restarts it)", "NO_SERVICE_MANAGER");
      } else if (sub === "status") {
        const status = manager.status();
        if (cli.values.json) process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        else {
          cli.say(`always on: ${status.kind === null || status.problems.includes("boot-off") ? serviceWords(null) : `${serviceWords(status.kind)} (${status.name}${status.active ? ", running" : ", not running"})`}`);
          for (const problem of status.problems) cli.say(`  ! ${serviceProblemText(problem, { name: status.name })}`);
        }
      } else cli.die(`service takes install, show, status, restart or uninstall, not ${JSON.stringify(sub)}`, "USAGE");
      break;
    }
  }
}
