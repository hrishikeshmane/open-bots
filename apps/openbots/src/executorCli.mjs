// `openbots executor <setup|start|stop|status|off>`: the Executor lifecycle for a self-hoster.
//
//   openbots executor setup [--port N] [--data-dir D] managed (default): the launcher mints Executor's
//                                                   keys in <state>/executor/secrets and supervises
//                                                   `executor serve` (pinned) next to T3
//   openbots executor setup --external --url U --key-file F [--data-dir D]
//                                                   you run Executor yourself (e.g. as its own Unix user)
//   openbots executor setup --fake [--fixture F]    dev only: the connectors-mcp fake backend (QA)
//   openbots executor start | stop | status [--json] | off
//
// `openbots start`/`stop` start and stop a managed Executor too. Setup rewrites the bots
// settings so the key file and data dir are read- and write-denied to Bots before any Bot uses
// connectors.
import * as fs from "node:fs";
import * as path from "node:path";

import { ensureBotsSettings } from "./control/botsSettings.mjs";
import { assertManagedRoots, controlPaths } from "./control/config.mjs";
import {
  checkKeyFile,
  DEFAULT_EXECUTOR_PORT,
  ensureManagedKeys,
  executorStatus,
  holdFakeExecutor,
  installFakeFixture,
  probeExecutor,
  readExecutorConfig,
  removeExecutorConfig,
  writeExecutorConfig,
} from "./control/executor.mjs";
import { sidecarStatus, startSidecar, stopSidecar } from "./control/executorSidecar.mjs";
import { REPO_ROOT } from "./paths.mjs";

const DEFAULT_FIXTURE = path.join(REPO_ROOT, "packages", "connectors-mcp", "integration", "fake-executor.json");

/** Re-applies the bots settings when the bots dir exists (so the Executor paths are denied now). */
function reapply(paths) {
  if (!fs.existsSync(paths.claudeBotsDir)) return false;
  ensureBotsSettings(paths);
  return true;
}

/** The managed Executor, if configured: start it (used by `openbots start`). Never fatal. */
export async function startManagedExecutor(layout, say) {
  const paths = controlPaths(layout);
  const { config } = readExecutorConfig(paths, { dev: layout.dev });
  if (config?.mode !== "managed") return;
  try {
    const result = await startSidecar(paths, config, { probe: () => probeExecutor(config), timeoutMs: 90_000 });
    say(result.started ? `Executor ${config.executorVersion} starting at ${config.url} (sidecar pid ${result.pid})` : `Executor already running (sidecar pid ${result.pid})`);
    if (result.keys?.problem) say(`warning: ${result.keys.problem}`);
  } catch (error) {
    say(`could not start Executor: ${error.message}`);
  }
}

export async function stopManagedExecutor(layout, say) {
  const paths = controlPaths(layout);
  const result = await stopSidecar(paths);
  if (result.stopped) say(`stopped Executor (sidecar pid ${result.pid})`);
}

export async function executorCommand(sub, values, layout, { say, die }) {
  const paths = assertManagedRoots(controlPaths(layout));
  const dev = layout.dev;
  switch (sub) {
    case "setup": {
      let config;
      if (values.fake) {
        if (!dev) die("the fake Executor is for --dev only");
        // Not over a QA run that is using the shared fake Executor now (holdFakeExecutor).
        const release = await holdFakeExecutor(layout, { say });
        try {
          const fixture = installFakeFixture(paths, path.resolve(values.fixture ?? DEFAULT_FIXTURE));
          config = writeExecutorConfig(paths, { version: 1, mode: "fake", fixture }, { dev });
        } finally {
          release();
        }
      } else if (values.external) {
        if (!values.url || !values["key-file"]) die("--external needs --url and --key-file");
        const keyFile = path.resolve(values["key-file"]);
        const check = checkKeyFile(keyFile);
        if (!check.ok) die(`the key file ${check.problem}`);
        config = writeExecutorConfig(paths, { version: 1, mode: "external", url: values.url, keyFile, ...(values["data-dir"] ? { dataDir: path.resolve(values["data-dir"]) } : {}) }, { dev });
      } else {
        const port = Number(values["executor-port"] ?? (dev ? DEFAULT_EXECUTOR_PORT.dev : DEFAULT_EXECUTOR_PORT.prod));
        const keys = ensureManagedKeys(paths);
        config = writeExecutorConfig(paths, { version: 1, mode: "managed", port, keyFile: keys.keyFile, ...(values["data-dir"] ? { dataDir: path.resolve(values["data-dir"]) } : {}) }, { dev });
        say(keys.minted ? `minted Executor keys in ${path.dirname(keys.keyFile)} (0600)` : `reusing Executor keys in ${path.dirname(keys.keyFile)}`);
      }
      say(`Executor: ${config.mode}${config.url ? ` at ${config.url}` : ""}`);
      if (reapply(paths)) say("bots settings rewritten: Executor's key file and data dir are denied to Bots");
      if (config.mode === "managed") say("start it with `openbots executor start` (or `openbots start`)");
      return;
    }
    case "start": {
      const { config, problem } = readExecutorConfig(paths, { dev });
      if (config === null) die(problem ?? "Executor is not set up: `openbots executor setup`");
      if (config.mode !== "managed") die(`Executor is ${config.mode}: the launcher does not run it`);
      const result = await startSidecar(paths, config, { probe: () => probeExecutor(config) });
      const probe = await probeExecutor(config);
      say(`${result.started ? "started" : "already running"}: Executor ${config.executorVersion} at ${config.url} (sidecar pid ${result.pid}); ${probe.reachable ? "answering" : `not answering yet (${probe.error}); log ${result.log}`}`);
      if (result.keys?.problem) say(`warning: ${result.keys.problem}`);
      return;
    }
    case "stop": {
      const result = await stopSidecar(paths);
      say(result.stopped ? `stopped (sidecar pid ${result.pid})` : "not running");
      return;
    }
    case "status": {
      const status = await executorStatus(paths, { dev, sidecar: (config) => sidecarStatus(paths, config) });
      if (values.json) {
        process.stdout.write(`${JSON.stringify(status, null, 2)}\n`);
        return;
      }
      if (!status.configured) {
        say(`not set up${status.problems.length ? ` (${status.problems.join("; ")})` : ""}: \`openbots executor setup\``);
        return;
      }
      say(`${status.mode}${status.url ? ` at ${status.url}` : ""}: ${status.reachable ? "answering" : `not answering (${status.error})`}`);
      if (status.keyFile && !status.keyFile.ok) say(`key file ${status.keyFile.path}: ${status.keyFile.problem}`);
      if (status.protection && !status.protection.ok) say(`not denied to Bots yet: ${status.protection.uncovered.join(", ") || status.protection.settings}`);
      if (status.sidecar) say(`sidecar: ${status.sidecar.running ? `pid ${status.sidecar.pid}, ${status.sidecar.restarts} restarts` : "stopped"}; log ${status.sidecar.log}`);
      for (const finding of status.findings) say(`${finding.level}: ${finding.message}`);
      for (const problem of status.problems) say(`warning: ${problem}`);
      return;
    }
    case "off": {
      await stopSidecar(paths);
      const fake = readExecutorConfig(paths, { dev }).config?.mode === "fake";
      const release = fake ? await holdFakeExecutor(layout, { say }) : () => {};
      let removed;
      try {
        removed = removeExecutorConfig(paths);
      } finally {
        release();
      }
      reapply(paths);
      say(removed ? "Executor config removed (its data and keys stay in place); Bots keep their grants but their adapters can't reach it" : "Executor was not set up");
      return;
    }
    default:
      die("usage: openbots executor setup [--external --url U --key-file F | --fake] | start | stop | status [--json] | off");
  }
}
