// The Codex sandbox trial in the launcher (codexBotsConfig.mjs ensureCodexBotsConfigAsync): a run
// of `codex sandbox … true` gates whether Codex Bots run, so it is never skipped and never cached
// across a change of binary or config; it is awaited without holding the launcher's thread, and
// ensures of one install run one at a time so one config is never judged by another's trial.
import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { codexBotsInfo, codexEnsureSettled, codexSandboxTrialAsync, ensureCodexBotsConfigAsync, SANDBOX_TRIAL } from "../src/control/codexBotsConfig.mjs";
import { botsProviderRoutes } from "../src/control/botsProviderApi.mjs";
import { controlPaths } from "../src/control/config.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-codex-trial-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

let machines = 0;
/**
 * An install with two Bot folders and a stand-in `codex` first on PATH. Its `sandbox` run logs
 * the config.toml it ran under, then waits for a mark this process writes from a timer: a run that
 * holds the launcher's thread never sees it, gives up after 5 s and fails.
 */
function machine({ sandboxExit = 0 } = {}) {
  const base = path.join(root, `m${(machines += 1)}`);
  const home = path.join(base, "home");
  const state = path.join(home, "dev");
  fs.mkdirSync(state, { recursive: true });
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  const paths = { ...controlPaths(layout, { home, env: { PATH: "/usr/bin:/bin" } }), sandboxTrials: { versionOf: () => "bubblewrap 0.13.1" } };
  for (const bot of ["alpha", "beta"]) {
    fs.mkdirSync(path.join(layout.projectsDir, bot), { recursive: true });
    fs.writeFileSync(path.join(layout.projectsDir, bot, "bot.json"), "{}");
  }
  fs.mkdirSync(paths.claudeBotsDir, { recursive: true });
  const bin = path.join(base, "bin");
  fs.mkdirSync(bin, { recursive: true });
  const mark = path.join(base, "mark");
  const runs = path.join(base, "runs");
  fs.writeFileSync(
    path.join(bin, "codex"),
    `#!/bin/sh
[ "$1" = "--version" ] && { echo "codex-cli 0.177.4"; exit 0; }
if [ "$1" = "sandbox" ]; then
  echo "start $(sha256sum "$CODEX_HOME/config.toml" | cut -c1-64)" >> '${runs}'
  i=0
  while [ ! -f '${mark}' ]; do i=$((i+1)); [ $i -gt 500 ] && { echo "no mark: the launcher's thread was held" >&2; exit 1; }; sleep 0.01; done
  echo "end" >> '${runs}'
  [ ${sandboxExit} -ne 0 ] && echo "bwrap: Can't bind mount / on /: Operation not permitted" >&2
  exit ${sandboxExit}
fi
exit 0
`,
    { mode: 0o755 },
  );
  // A bwrap OpenBots takes: on Codex's own bundled one there is no trial (refusedCodexBwrap.test.mjs).
  fs.writeFileSync(path.join(bin, "bwrap"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  let timer = null;
  return {
    paths,
    layout,
    env: { PATH: `${bin}:/usr/bin:/bin` },
    runs: () => (fs.existsSync(runs) ? fs.readFileSync(runs, "utf8").trim().split("\n") : []),
    free() {
      timer = setInterval(() => {
        if (!fs.existsSync(mark)) fs.writeFileSync(mark, "");
      }, 20);
    },
    stop: () => clearInterval(timer),
  };
}

/** Waits for `test()` on timers (the thread stays free), failing by name after 10 s. */
async function until(what, test) {
  const end = Date.now() + 10_000;
  while (!test()) {
    if (Date.now() > end) throw new Error(`never: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

const sha = (text) => crypto.createHash("sha256").update(text).digest("hex");

describe("the Codex sandbox trial in the launcher", () => {
  it("runs `codex sandbox` off the launcher's thread and records its answer for the config it ran under", async () => {
    const m = machine();
    m.free();
    try {
      const info = await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      assert.equal(info.codex?.realpath, path.join(m.env.PATH.split(":")[0], "codex"), "the stand-in was the Codex found");
      assert.equal(info.sandbox.available, true, info.sandbox.problem ?? "");
      const runs = m.runs();
      assert.deepEqual(runs.map((line) => line.split(" ")[0]), ["start", "end"]);
      assert.equal(runs[0].split(" ")[1], sha(fs.readFileSync(info.configPath, "utf8")), "the trial ran under the config.toml the answer is recorded for");
      assert.equal(info.configChanged, false);
    } finally {
      m.stop();
    }
  });

  it("a new Bot's config is tried again: never answered from another config's trial", async () => {
    const m = machine();
    m.free();
    try {
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      fs.mkdirSync(path.join(m.layout.projectsDir, "gamma"), { recursive: true });
      fs.writeFileSync(path.join(m.layout.projectsDir, "gamma", "bot.json"), "{}");
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      const starts = m.runs().filter((line) => line.startsWith("start"));
      assert.equal(starts.length, 2);
      assert.notEqual(starts[0], starts[1], "two configs, two trials");
      // The same config again: the cached success stands (byte-identical config and binary).
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      assert.equal(m.runs().filter((line) => line.startsWith("start")).length, 2);
    } finally {
      m.stop();
    }
  });

  it("ensures run one at a time: a second Bot's ensure waits for the first one's trial, and readers wait for both", async () => {
    const m = machine();
    try {
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial: false });
      fs.mkdirSync(path.join(m.layout.projectsDir, "gamma"), { recursive: true });
      const first = ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      await until("the first trial starts", () => m.runs().length === 1);
      fs.mkdirSync(path.join(m.layout.projectsDir, "delta"), { recursive: true });
      const second = ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      m.free();
      // A reader that asks while both are under way reads after both, as it read after the thread before.
      const reader = codexEnsureSettled(m.paths).then(() => codexBotsInfo(m.paths));
      const [a, b, read] = await Promise.all([first, second, reader]);
      assert.equal(a.sandbox.available, true);
      assert.equal(read.ensuredAt, b.ensuredAt, "the reader saw the last ensure's record");
      assert.equal(read.configChanged, false);
      const lines = m.runs();
      assert.deepEqual(lines.map((line) => line.split(" ")[0]), ["start", "end", "start", "end"], "no trial started while another ran");
      const info = codexBotsInfo(m.paths);
      assert.equal(info.configChanged, false, "the recorded answer is for the config.toml on disk");
      assert.equal(lines[2].split(" ")[1], sha(fs.readFileSync(info.configPath, "utf8")));
    } finally {
      m.stop();
    }
  });

  it("GET /v1/codex-bots asked during an ensure answers for that ensure's config.toml, after its trial", async () => {
    const m = machine();
    try {
      await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trial: false });
      fs.mkdirSync(path.join(m.layout.projectsDir, "gamma"), { recursive: true });
      const ensuring = ensureCodexBotsConfigAsync(m.paths, { env: m.env });
      await until("the trial starts", () => m.runs().length === 1);
      const [, , handler] = botsProviderRoutes({ paths: m.paths, readJson: async () => ({}), ensure: async () => ({}), refreshPersonas: async () => {} }).find(([method, segments]) => method === "GET" && segments.join("/") === "v1/codex-bots");
      const answering = handler();
      m.free();
      const [done, answer] = await Promise.all([ensuring, answering]);
      assert.equal(answer.sandbox.at, done.sandbox.at, "the answer is the trial's, not the one before it");
      assert.equal(answer.sandbox.available, true);
      assert.equal(answer.configChanged, false);
    } finally {
      m.stop();
    }
  });

  it("a failed sandbox is tried again after its waits, on a timer, and the failure is what is recorded", async () => {
    const m = machine({ sandboxExit: 1 });
    m.free();
    const waits = [];
    try {
      const info = await ensureCodexBotsConfigAsync(m.paths, { env: m.env, trialSleep: async (ms) => waits.push(ms) });
      assert.equal(info.sandbox.available, false);
      assert.match(info.sandbox.problem, /Can't bind mount/);
      assert.equal(m.runs().filter((line) => line.startsWith("start")).length, SANDBOX_TRIAL.attempts);
      assert.deepEqual(waits, [...SANDBOX_TRIAL.backoffMs]);
    } finally {
      m.stop();
    }
  });

  it("the async trial gives the sync trial's answers: a timeout, a missing binary, a run that cannot start", async () => {
    const dir = path.join(root, "answers");
    fs.mkdirSync(dir, { recursive: true });
    const bin = path.join(dir, "codex");
    fs.writeFileSync(bin, "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    const codex = { path: bin, realpath: bin, wrapper: false };
    const base = { environment: { PATH: "/usr/bin:/bin", HOME: dir, CODEX_HOME: dir }, sleep: async () => {} };
    assert.equal(await codexSandboxTrialAsync({ ...base, codex: null }), "no `codex` on the server's PATH");
    assert.match(await codexSandboxTrialAsync({ ...base, codex: { ...codex, realpath: path.join(dir, "gone") } }), /^cannot stat .*gone: ENOENT$/);
    assert.match(await codexSandboxTrialAsync({ ...base, codex: { ...codex, path: path.join(dir, "gone") }, configHash: "missing" }), /ENOENT/);
    assert.equal(await codexSandboxTrialAsync({ ...base, codex, configHash: "fine" }), null);
    const answer = await codexSandboxTrialAsync({ ...base, codex, configHash: "stderr", run: async () => ({ status: 3, stderr: "first\nWarning: bubblewrap on PATH is old\nthe reason\n" }) });
    assert.equal(answer, "the reason");
  });
});
