// No script starts the launcher, Claude Code or Codex with the caller's own home (scripts/lib/ownHome.mjs):
// a wrapper `codex` may keep state in the home it is run with, `--version` included. Here a stand-in
// "real" home holds wrappers that do. Nothing in this file runs a real Claude Code or Codex.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import fsDefault, * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

import { findNativeCodex } from "../lib/codexOffline.mjs";
import { nativeCandidates } from "../lib/nativeClaude.mjs";
import { ownFolder, ownProcesses, reapOwnProcesses, stillRuns } from "../lib/ownProcesses.mjs";
import { devRoot, makeOwnHome, OWN_HOME, REAL_HOME, realHome, realHomeProblem, REAL_PATH } from "../lib/ownHome.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const scratch = ownFolder(path.join(os.tmpdir(), "own-home-"));
const children = [];
/** A child of this file, looked for at its end. */
const start = (args, options) => {
  const child = spawn(process.execPath, args, options);
  children.push(child);
  return child;
};
// A process this file leaves running is a failure of its own, and is stopped: a test that failed before its stop once left two.
after(async () => {
  const left = ownProcesses(scratch).filter(stillRuns).map((seen) => `pid ${seen.pid} (${seen.name})`);
  for (const child of children.filter((each) => each.exitCode === null && each.signalCode === null)) {
    if (left.length === 0) left.push(`pid ${child.pid}`);
    child.kill("SIGTERM");
  }
  reapOwnProcesses(scratch);
  fs.rmSync(scratch, { recursive: true, force: true });
  assert.deepEqual(left, [], "processes left running");
});
let made = 0;

/** A stand-in person: a home with `codex` and `claude` wrappers that write into the home they run with, and another program beside them. */
function person() {
  const root = path.join(scratch, String((made += 1)));
  const home = path.join(root, "home");
  const bin = path.join(home, "tools", "bin");
  const tmp = path.join(root, "tmp");
  for (const dir of [bin, tmp, path.join(home, ".codex"), path.join(home, ".claude"), path.join(home, ".cache", "ms-playwright", "chromium-1")]) fs.mkdirSync(dir, { recursive: true });
  for (const [name, folder] of [["codex", ".codex"], ["claude", ".claude"]]) {
    fs.writeFileSync(path.join(bin, name), `#!/bin/sh\nmkdir -p "$HOME/${folder}/tmp" && echo started >> "$HOME/${folder}/tmp/log"\necho 'codex-cli 0.200.0'\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(bin, "other-tool"), "#!/bin/sh\necho other\n", { mode: 0o755 });
  const env = { HOME: home, PATH: [bin, "/usr/bin", "/bin"].join(path.delimiter), TMPDIR: tmp };
  return { root, home, bin, tmp, env };
}
/** Every entry of the person's agent folders with its size and times. */
const listing = (home) =>
  [".codex", ".claude"].flatMap((folder) => [folder, ...fs.readdirSync(path.join(home, folder), { recursive: true }).map((name) => path.join(folder, String(name)))]).map((name) => {
    const stat = fs.lstatSync(path.join(home, name), { bigint: true });
    return `${name} ${stat.size} ${stat.mtimeNs} ${stat.ctimeNs}`;
  });

/** Every file `act` opens or lists, resolved. */
function opensDuring(act) {
  const opened = [];
  const reads = ["openSync", "readFileSync", "readdirSync"];
  const kept = reads.map((name) => fsDefault[name]);
  reads.forEach((name, index) => (fsDefault[name] = (file, ...rest) => (opened.push(fs.existsSync(file) ? fs.realpathSync(file) : String(file)), kept[index](file, ...rest))));
  syncBuiltinESMExports();
  try {
    act();
  } finally {
    reads.forEach((name, index) => (fsDefault[name] = kept[index]));
    syncBuiltinESMExports();
  }
  return opened;
}

describe("a home of its own for a run", () => {
  it("points HOME, CODEX_HOME and CLAUDE_CONFIG_DIR at a new folder, passes the caches on by path, and removes only itself", () => {
    const { home, tmp, env } = person();
    const base = { ...env, CODEX_HOME: path.join(home, ".codex"), CLAUDE_CONFIG_DIR: path.join(home, ".claude"), XDG_CONFIG_HOME: path.join(home, ".config") };
    const own = makeOwnHome(base, { tmpdir: tmp });
    assert.equal(path.dirname(own.home), tmp);
    assert.equal(fs.statSync(own.home).mode & 0o777, 0o700);
    assert.deepEqual([own.env.HOME, own.env.CODEX_HOME, own.env.CLAUDE_CONFIG_DIR], [own.home, path.join(own.home, ".codex"), path.join(own.home, ".claude")]);
    assert.equal(own.env.XDG_CONFIG_HOME, undefined);
    assert.equal(own.env.OPEN_BOTS_CACHE_DIR, path.join(home, ".cache", "openbots"));
    assert.equal(own.env.COREPACK_HOME, path.join(home, ".cache", "node", "corepack"));
    assert.deepEqual(fs.readdirSync(path.join(own.home, ".cache", "ms-playwright")), ["chromium-1"]);
    assert.deepEqual([realHome(own.env), devRoot(own.env)], [home, path.join(home, "opne-bots-dev")]);
    // A second one, made by what the first started, still knows the person's.
    const inner = makeOwnHome(own.env, { tmpdir: tmp });
    assert.deepEqual([inner.env[REAL_HOME], inner.env[REAL_PATH]], [home, base.PATH]);
    inner.remove();
    own.remove();
    assert.deepEqual(fs.readdirSync(tmp), []);
    assert.deepEqual(fs.readdirSync(path.join(home, ".cache", "ms-playwright")), ["chromium-1"]);
  });

  it("leaves the person's wrappers, and a binary kept in their .codex, off PATH, and everything beside them on it", () => {
    const { home, tmp, env } = person();
    const kept = path.join(home, ".codex", "bin");
    const linked = path.join(home, "linked");
    for (const dir of [kept, linked]) fs.mkdirSync(dir);
    fs.writeFileSync(path.join(kept, "codex"), "\x7fELF stand-in", { mode: 0o755 });
    fs.symlinkSync(path.join(kept, "codex"), path.join(linked, "codex"));
    const own = makeOwnHome({ ...env, PATH: `${env.PATH}${path.delimiter}${linked}` }, { tmpdir: tmp });
    const found = (name) => spawnSync("/bin/sh", ["-c", `command -v ${name}`], { encoding: "utf8", env: own.env }).stdout.trim();
    for (const name of ["codex", "claude"]) assert.ok(!found(name).startsWith(home) && !found(name).startsWith(own.home), `${name}: ${found(name)}`);
    assert.equal(spawnSync("/bin/sh", ["-c", "other-tool"], { encoding: "utf8", env: own.env }).stdout, "other\n");
    own.remove();
  });

  it("opens nothing in the person's agent folders", () => {
    const { home, tmp, env } = person();
    const linked = path.join(home, "linked");
    fs.mkdirSync(linked);
    fs.writeFileSync(path.join(home, ".codex", "codex"), "\x7fELF stand-in", { mode: 0o755 });
    fs.symlinkSync(path.join(home, ".codex", "codex"), path.join(linked, "codex"));
    const opened = opensDuring(() => makeOwnHome({ ...env, PATH: `${linked}${path.delimiter}${env.PATH}` }, { tmpdir: tmp }).remove());
    assert.ok(opened.includes(path.join(home, "tools", "bin", "codex")), "the wrapper elsewhere was looked at");
    assert.deepEqual(opened.filter((file) => /\/\.(?:codex|claude)(?:\/|$)/.test(file)), []);
  });

  it("still finds the native binaries the person has", () => {
    const { home, tmp, env } = person();
    const claude = path.join(home, ".local", "share", "claude", "versions", "2.1.300");
    const codex = path.join(home, "native", "codex");
    for (const file of [claude, codex]) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, "\x7fELF stand-in", { mode: 0o755 });
    }
    const own = makeOwnHome({ ...env, PATH: `${path.dirname(codex)}${path.delimiter}${env.PATH}` }, { tmpdir: tmp });
    assert.deepEqual(nativeCandidates({ env: own.env, say: () => {} }), [claude]);
    assert.equal(findNativeCodex({ env: own.env, pathValue: own.env[REAL_PATH], version: () => "0.200.0", say: () => {} })?.bin, codex);
    own.remove();
  });

  it("looks at no codex on PATH when a usable one is named", () => {
    const { home, env } = person();
    const named = path.join(home, "native", "codex");
    fs.mkdirSync(path.dirname(named));
    fs.writeFileSync(named, "\x7fELF stand-in", { mode: 0o755 });
    const asked = [];
    const found = findNativeCodex({ env: { ...env, OPEN_BOTS_CODEX_NATIVE: named }, pathValue: env.PATH, version: (bin) => (asked.push(bin), "0.200.0"), say: () => {} });
    assert.equal(found?.bin, named);
    const opened = opensDuring(() => findNativeCodex({ env: { ...env, OPEN_BOTS_CODEX_NATIVE: named }, pathValue: env.PATH, version: () => "0.200.0", say: () => {} }));
    assert.deepEqual(asked, [named]);
    assert.ok(!opened.includes(path.join(home, "tools", "bin", "codex")), opened.join(" "));
  });

  it("says why an environment may start nothing", () => {
    const { home, root, env } = person();
    const own = path.join(root, "own");
    fs.mkdirSync(own);
    fs.symlinkSync(home, path.join(root, "link"));
    const base = { HOME: home };
    assert.equal(realHomeProblem({ HOME: own }, base), null);
    assert.equal(realHomeProblem({ HOME: own, CODEX_HOME: path.join(own, ".codex"), CLAUDE_CONFIG_DIR: path.join(own, ".claude") }, base), null);
    assert.match(realHomeProblem({ PATH: env.PATH }, base), /no HOME/);
    assert.match(realHomeProblem({ HOME: home }, base), /HOME is the person's own/);
    assert.match(realHomeProblem({ HOME: path.join(root, "link") }, base), /HOME is the person's own/);
    assert.match(realHomeProblem({ HOME: path.join(home, ".codex", "x") }, base), /HOME is the person's own/);
    assert.match(realHomeProblem({ HOME: own, CODEX_HOME: path.join(home, ".codex") }, base), /CODEX_HOME is the person's own/);
    assert.match(realHomeProblem({ HOME: own, CLAUDE_CONFIG_DIR: path.join(home, ".claude", "x") }, base), /CLAUDE_CONFIG_DIR is the person's own/);
    // The account's home, whatever HOME says it was.
    assert.match(realHomeProblem({ HOME: os.userInfo().homedir }, { HOME: own }), /HOME is the person's own/);
  });
});

/** Runs a script that imports privateHome.mjs and then `body`. */
function script(body, { env, args = [] }) {
  const file = path.join(scratch, `script-${(made += 1)}.mjs`);
  fs.writeFileSync(file, `import ${JSON.stringify(pathToFileURL(path.join(REPO, "scripts/lib/privateHome.mjs")).href)};\nimport { spawnSync } from "node:child_process";\nimport * as os from "node:os";\n${body}\n`);
  return [file, ...args, { env }];
}
const runScript = (body, options) => {
  const [file, ...rest] = script(body, options);
  return spawnSync(process.execPath, [file, ...rest.slice(0, -1)], { encoding: "utf8", env: options.env, timeout: 30_000 });
};
const START = 'const tools = process.env.OPEN_BOTS_QA_REAL_PATH.split(":")[0];\nfor (const name of ["codex", "claude"]) spawnSync(`${tools}/${name}`, ["--version"]);\nconsole.log(os.homedir());';

describe("a script started by hand", () => {
  it("writes nothing in the person's agent folders, though the wrapper it starts writes in its home, and its own home goes with it", () => {
    const { home, bin, tmp, env } = person();
    const before = listing(home);
    const run = runScript(START, { env });
    assert.equal(run.status, 0, run.stderr);
    assert.notEqual(run.stdout.trim(), home);
    assert.deepEqual(listing(home), before);
    assert.deepEqual(fs.readdirSync(tmp), []);
    // The stand-in does write there when it is run with that home.
    spawnSync(path.join(bin, "codex"), ["--version"], { env });
    assert.notDeepEqual(listing(home), before);
  });

  it("keeps the home its runner gave it, makes one with --keep that stays, and leaves a --real run alone", () => {
    const { home, tmp, env } = person();
    const own = makeOwnHome(env, { tmpdir: tmp });
    assert.equal(runScript("console.log(os.homedir());", { env: own.env }).stdout.trim(), own.home);
    assert.ok(fs.existsSync(own.home));
    // A marker with another HOME is not a home of its own.
    assert.notEqual(runScript("console.log(os.homedir());", { env: { ...own.env, HOME: home } }).stdout.trim(), home);
    own.remove();
    const kept = runScript("console.log(os.homedir());", { env, args: ["--keep"] });
    assert.ok(fs.existsSync(kept.stdout.trim()) && kept.stderr.includes(`kept ${kept.stdout.trim()}`));
    assert.equal(runScript("console.log(os.homedir());", { env, args: ["--real"] }).stdout.trim(), home);
  });

  it("stopped by a signal, removes its home too", async () => {
    const { tmp, env } = person();
    const [file] = script("console.log(os.homedir());\nsetTimeout(() => {}, 20_000);", { env });
    const child = start([file], { env, stdio: ["ignore", "pipe", "inherit"] });
    const ended = new Promise((resolve) => child.once("exit", resolve));
    await new Promise((resolve) => child.stdout.once("data", resolve));
    const during = fs.readdirSync(tmp).length;
    child.kill("SIGTERM");
    assert.equal(await ended, 143);
    assert.equal(during, 1);
    assert.deepEqual(fs.readdirSync(tmp), []);
  });
});

describe("e2e-all", () => {
  it("starts no script whose home would be the person's own", async () => {
    const { home, root, env } = person();
    // The temp folder in the person's .codex: any home made there is in it.
    const inside = path.join(home, ".codex", "tmp");
    fs.mkdirSync(inside);
    fs.mkdirSync(path.join(root, "dev"));
    const out = path.join(root, "out");
    const child = start([path.join(REPO, "scripts/qa/e2e-all.mjs"), "--out", out, "--lane", `${path.join(root, "dev")}:1,2,3,4,5,6`, "--only", "settings-links"], { env: { ...env, TMPDIR: inside, OPEN_BOTS_DEV_DIR: path.join(root, "dev") }, stdio: ["ignore", "pipe", "pipe"] });
    let said = "";
    for (const stream of [child.stdout, child.stderr]) stream.on("data", (chunk) => (said += chunk));
    const code = await new Promise((resolve) => child.once("close", resolve));
    assert.match(said, /FAIL\s+settings-links-e2e\.ts .*not started: HOME is the person's own/);
    assert.equal(code, 1, said);
    assert.equal(fs.existsSync(path.join(out, "settings-links-e2e.log")), false, "the script never ran");
    assert.deepEqual(fs.readdirSync(inside), []);
  });
});

// ---- every script ---------------------------------------------------------------------------------

const SIGN_IN = "a real model turn on the person's own sign-in, by hand only";
/** The scripts that start one of them and have no home of their own, each with why. One more, or one that no longer needs it, fails. */
const ALLOWED = {
  "scripts/dev.mjs": "the developer's own dev stack, as the product starts",
  "scripts/install-cli.mjs": "asks the person's own install for its status, which runs neither CLI",
  "scripts/pack.mjs": "only names the launcher in the package it writes",
  "scripts/verify-bot-command.mjs": "every session has the scratch host's HOME (lib/botsOffline/host.mjs)",
  "scripts/verify-bots-permissions.mjs": SIGN_IN,
  "scripts/verify-bots-offline.mjs": "every session has the scratch host's HOME (lib/botsOffline/host.mjs)",
  "scripts/verify-rooms-offline.mjs": "every session has the scratch host's HOME",
  "scripts/verify-computer-offline.mjs": "every session has the scratch host's HOME",
  "scripts/verify-codex-bots-offline.mjs": "every session has the scratch host's HOME",
  "scripts/verify-mcp-pins.mjs": "every session has the scratch host's HOME",
  "scripts/qa/control-sidecar.mjs": "serves the state of a stack that is already up, whose settings name the person's home",
  "scripts/qa/restart-mid-reply-e2e.ts": "restarts a stack that is already up and stays up: a home removed at the script's end would be gone under it",
  "scripts/qa/t3-dedicated-home-e2e.ts": "checks the person's own home and sign-ins: runs only with e2e-all's --with-real-home",
  "scripts/qa/changelog-wave1-real.ts": SIGN_IN,
  "scripts/qa/codex-bots-live-cards.ts": SIGN_IN,
  "scripts/qa/codex-bots-real.ts": SIGN_IN,
  "scripts/qa/codex-parity-real.ts": SIGN_IN,
  "scripts/qa/connectors-real-turn.ts": SIGN_IN,
  "scripts/qa/describe-real.ts": SIGN_IN,
  "scripts/qa/handoff-real.ts": SIGN_IN,
  "scripts/qa/handoff-session-allow-real.ts": SIGN_IN,
  "scripts/qa/proactive-real.ts": SIGN_IN,
  "scripts/qa/prompt-eval.ts": SIGN_IN,
  "scripts/qa/rooms-isolation-real.ts": SIGN_IN,
  "scripts/qa/wave3-real.ts": SIGN_IN,
  "scripts/qa/wave4-real.ts": SIGN_IN,
};
/** The code of a file: its comment lines blank. */
const code = (text) => text.split("\n").map((line) => (/^\s*(\/\/|\/\*|\*|#)/.test(line) ? "" : line)).join("\n");
/** Starts the launcher, Claude Code or Codex, itself or through a helper of these folders. */
const STARTS = /\bopenbots\.mjs\b|\bfindNative(?:Claude|Codex)\(|\bstartStubStack\(|\bmakePairing\(|\bpairingLink\(|\bstartControlServer\(|roster-lib\.mjs|botsOffline\/|\b(?:spawn|spawnSync|execFile|execFileSync)\(\s*["'`](?:claude|codex)["'`]/;
/** What is wrong with `text` as the script `file`. */
function problems(file, text) {
  const own = code(text);
  const first = /^import\b[^;]*?["']([^"']+)["'];?/m.exec(own)?.[1] ?? null;
  const has = first !== null && first.endsWith("/lib/privateHome.mjs");
  if (/lib\/privateHome\.mjs/.test(own) && !has) return [`${file}: lib/privateHome.mjs must be its first import, or a module before it reads the caller's home`];
  // Every *-e2e script has one, whatever it starts today.
  if (!/-e2e\.(?:ts|mjs)$/.test(file) && !STARTS.test(own)) return ALLOWED[file] ? [`${file} starts none of them any more: take it off ALLOWED`] : [];
  if (has) return ALLOWED[file] ? [`${file} has a home of its own: take it off ALLOWED`] : [];
  return ALLOWED[file] ? [] : [`${file} starts the launcher, Claude Code or Codex with the caller's own home: make \`import "…/lib/privateHome.mjs";\` its first import`];
}
/** Modules a script imports, never run by themselves. */
const MODULES = new Set(["roster-lib.mjs", "pairing.mjs", "e2e-all.mjs", "calm-shots-artifacts.mjs"]);
const listed = () =>
  ["scripts", "scripts/qa"].flatMap((dir) =>
    fs.readdirSync(path.join(REPO, dir)).filter((name) => /\.(?:ts|mjs)$/.test(name) && !MODULES.has(name)).map((name) => `${dir}/${name}`),
  );

describe("every script that starts the launcher, Claude Code or Codex", () => {
  it("has a home of its own, or is named here with why not", () => {
    const files = listed();
    assert.ok(files.filter((file) => /-e2e\./.test(file)).length > 100, `${files.length} files read`);
    assert.deepEqual(files.flatMap((file) => problems(file, fs.readFileSync(path.join(REPO, file), "utf8"))), []);
    assert.deepEqual(Object.keys(ALLOWED).filter((file) => !files.includes(file)), [], "each named script is still there");
  });

  it("fails on each way to start one without it, and on it anywhere but first", () => {
    const has = 'import "../lib/privateHome.mjs";\n';
    for (const text of [
      'import * as os from "node:os";\nexecFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", "start"]);',
      'import * as fs from "node:fs";\nspawnSync("codex", ["--version"]);',
      'import * as fs from "node:fs";\nconst native = findNativeClaude(values.claude);',
      'import { makePairing } from "./pairing.mjs";\nmakePairing({ webPort });',
      `import * as os from "node:os";\n${has}spawnSync("claude", []);`,
    ]) assert.equal(problems("scripts/qa/new.ts", text).length, 1, text);
    assert.equal(problems("scripts/qa/new-e2e.ts", 'import * as os from "node:os";').length, 1);
    assert.deepEqual(problems("scripts/qa/new-e2e.ts", `#!/usr/bin/env node\n// words\n${has}\nimport * as os from "node:os";\nspawnSync("codex", []);`), []);
    assert.deepEqual(problems("scripts/qa/new.mjs", 'import * as os from "node:os";\n// openbots.mjs in a comment'), []);
    assert.equal(problems("scripts/qa/wave4-real.ts", `${has}findNativeClaude();`).length, 1, "off the list once it has one");
  });

  it("the marker is the one e2e-all and the scripts agree on", () => assert.equal(OWN_HOME, "OPEN_BOTS_QA_OWN_HOME"));
});
