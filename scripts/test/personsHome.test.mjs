// A script may have a home of its own (scripts/lib/ownHome.mjs), so `os.homedir()` is the run's: what
// is read from the person's (their settings' folders, the dev root, an installed CLI) is asked for by
// name, with realHome(), devRoot() and realPath(). Stand-ins only: no real Claude Code or Codex runs.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { botsPath, findOnPath } from "../../apps/openbots/src/control/sandbox.mjs";
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";
import { codexScratchBase, codexStampDirs, findNativeCodex, wrapperHostEnv } from "../lib/codexOffline.mjs";
import { scratchBaseOutsideHome, serverWithClaude } from "../lib/nativeClaude.mjs";
import { makeOwnHome } from "../lib/ownHome.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "persons-home-")));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

let made = 0;
/** A person with a wrapper `codex` on PATH, its install in their home, and a run with a home of its own. */
function person() {
  const root = path.join(scratch, String((made += 1)));
  const [home, tmp] = [path.join(root, "home"), path.join(root, "tmp")];
  const bin = path.join(home, "tools", "bin");
  for (const dir of [bin, tmp, path.join(home, ".corp-tool")]) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(bin, "codex"), '#!/bin/sh\nexec "$CORP_HOME/codex" "$@"\n', { mode: 0o755 });
  const native = path.join(home, "native", "codex");
  fs.mkdirSync(path.dirname(native));
  fs.writeFileSync(native, "\x7fELF stand-in", { mode: 0o755 });
  const env = { HOME: home, PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), OPEN_BOTS_HOME_POINTERS: "CORP_HOME=.corp-tool,GONE=.not-there", OPEN_BOTS_PROVIDER_ENV: "CORP_SWITCH=on" };
  return { root, home, bin, native, env, own: makeOwnHome(env, { tmpdir: tmp }) };
}

describe("under a home of its own, a script still", () => {
  it("points a wrapper at the person's folders, and finds that wrapper on the PATH as it was", () => {
    const { home, bin, native, env, own } = person();
    const wanted = { CORP_HOME: path.join(home, ".corp-tool"), CORP_SWITCH: "on" };
    assert.deepEqual(wrapperHostEnv({ env }), wanted);
    assert.deepEqual(wrapperHostEnv({ env: own.env }), wanted);
    const found = findNativeCodex({ explicit: native, env: own.env, version: () => "0.200.0", say: () => {} });
    assert.deepEqual([found?.bin, found?.wrapper], [native, path.join(bin, "codex")]);
    own.remove();
  });

  it("puts Codex's scratch host and stamps in the person's dev root, and keeps out of their install", () => {
    const { home, own } = person();
    const control = path.join(home, "opne-bots-dev", "control");
    fs.mkdirSync(control, { recursive: true });
    assert.deepEqual(codexScratchBase({ env: own.env, resolveLayout }), { base: path.join(home, "opne-bots-dev", "scratch") });
    assert.deepEqual(codexStampDirs({ env: own.env, resolveLayout, controlPaths: (layout) => ({ controlDir: path.join(layout.root, "control") }) }).dirs, [control]);
    own.remove();
  });

  it("makes no scratch host inside the person's home", () => {
    const { home, own } = person();
    const kept = { ...process.env };
    try {
      for (const [name, value] of Object.entries(own.env)) if (/^(?:HOME|OPEN_BOTS_QA_)/.test(name)) process.env[name] = value;
      assert.equal(scratchBaseOutsideHome({ tmpdir: path.join(home, "tools") }), fs.realpathSync("/tmp"));
    } finally {
      for (const name of Object.keys(process.env)) if (!(name in kept)) delete process.env[name];
      Object.assign(process.env, kept);
      own.remove();
    }
  });
});

describe("the Bots' PATH the offline suite checks", () => {
  const host = () => {
    const root = path.join(scratch, String((made += 1)));
    const native = path.join(root, "versions", "2.1.300");
    fs.mkdirSync(path.dirname(native), { recursive: true });
    fs.mkdirSync(path.join(root, "home"));
    fs.writeFileSync(native, "\x7fELF stand-in", { mode: 0o755 });
    return { root, native, home: path.join(root, "home"), dir: path.join(root, "native", "bin"), env: { PATH: "/usr/bin:/bin" } };
  };
  const built = (env, home) => botsPath({ env, home, toolsBin: null, rootTools: null, installDirs: [".local/bin"] });

  it("names the native Claude Code the run found when the server's PATH has none, and is then whole", () => {
    const { native, home, dir, env } = host();
    assert.match(built(env, home).problems.join(), /no `claude`/, "without it");
    const server = serverWithClaude(env, native, dir, { home });
    assert.equal(server.added, dir);
    const after = built(server.env, home);
    assert.deepEqual(after.problems, []);
    assert.equal(fs.realpathSync(findOnPath("claude", after.value)), native);
    assert.ok(server.env.PATH.startsWith(`${env.PATH}:`), "last, so it hides nothing");
  });

  it("is left as it is where there is one, on PATH or in an install folder of the person's", () => {
    const { root, native, home, dir, env } = host();
    const mine = path.join(root, "mine");
    fs.mkdirSync(mine);
    fs.symlinkSync(native, path.join(mine, "claude"));
    const onPath = { PATH: `${mine}:${env.PATH}` };
    assert.deepEqual(serverWithClaude(onPath, native, dir, { home }), { env: onPath, added: null });
    fs.mkdirSync(path.join(home, ".local", "bin"), { recursive: true });
    fs.symlinkSync(native, path.join(home, ".local", "bin", "claude"));
    assert.deepEqual(serverWithClaude(env, native, dir, { home }), { env, added: null });
    assert.equal(fs.existsSync(dir), false);
  });
});

/** Each `os.homedir()` left in scripts/: how many, whose home it is, and why that is right. */
const HOMEDIR = {
  "scripts/lib/ownHome.mjs": [1, "the person's: realHome() itself, where HOME is not set"],
  "scripts/install-cli.mjs": [2, "the person's: the command they run to put `openbots` in their own ~/.local/bin"],
  "scripts/qa/t3-dedicated-home-e2e.ts": [1, "the person's: it checks their own home stays as it was, and runs only with --with-real-home"],
  "scripts/qa/connect-claude-e2e.ts": [1, "the run's, beside the person's (realHome()): both read as ~ in its pictures"],
  "scripts/qa/codex-bots-stub-e2e.ts": [1, "the run's: the home its stack has, where a stray file of a deny would appear"],
  "scripts/qa/rooms-e2e.ts": [1, "the run's: the home its stack has"],
  "scripts/qa/fake-systemctl.mjs": [3, "the run's: a stand-in for the user's systemd, of the home it is started with"],
  "scripts/qa/package-e2e.mjs": [2, "the run's: the cron line's HOME; and the download cache only where OPEN_BOTS_CACHE_DIR, which names the person's, is not set"],
  "scripts/qa/wsl-e2e.mjs": [1, "the run's: the download cache only where OPEN_BOTS_CACHE_DIR, which names the person's, is not set"],
  "scripts/qa/findChrome.mjs": [1, "the run's: its browsers folder is a link to the person's"],
  "scripts/qa/fullChrome.mjs": [2, "the run's: its browsers folder is a link to the person's"],
};
const count = (text) => text.replace(/^\s*(?:\/\/|\*|\/\*).*$/gmu, "").match(/\bhomedir\(\)/gu)?.length ?? 0;

describe("os.homedir() in a script", () => {
  it("is on the list with whose home it means", () => {
    const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "scripts"], { cwd: REPO, encoding: "utf8" })
      .split("\n")
      .filter((file) => /\.(?:ts|mjs)$/.test(file) && !file.startsWith("scripts/test/") && fs.existsSync(path.join(REPO, file)));
    assert.ok(files.length > 200, `${files.length} files read`);
    const found = Object.fromEntries(files.map((file) => [file, count(fs.readFileSync(path.join(REPO, file), "utf8"))]).filter(([, times]) => times > 0));
    assert.deepEqual(found, Object.fromEntries(Object.entries(HOMEDIR).map(([file, [times]]) => [file, times])), "say whose home it is, or use realHome(), devRoot() or realPath() (scripts/lib/ownHome.mjs)");
    assert.equal(count('// os.homedir() in words\nconst a = os.homedir();\nimport { homedir } from "node:os"; homedir();'), 2);
  });
});
