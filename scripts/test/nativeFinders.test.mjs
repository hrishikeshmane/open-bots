// The offline verify scripts' native binaries (scripts/lib/nativeClaude.mjs, codexOffline.mjs):
// a host's `$OPEN_BOTS_*_NATIVE` is a hint; stale, the same order the launcher uses
// (nativeHints.mjs), said on stderr. Stand-ins only: nothing here runs a real Claude or Codex.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { findNativeCodex } from "../lib/codexOffline.mjs";
import { launcherClaudePath, nativeCandidates } from "../lib/nativeClaude.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});
const scratch = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-native-finders-")));
  roots.push(root);
  return root;
};
const elf = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
  fs.writeFileSync(file, `\x7fELF stand-in ${path.basename(path.dirname(file))}`, { mode: 0o755 });
  return file;
};
// No host.env of the real dev root is ever read: the roots point into the scratch tree.
const envFor = (root, extra) => ({ OPEN_BOTS_DEV_DIR: path.join(root, "dev"), OPEN_BOTS_HOME: path.join(root, "prod"), PATH: path.join(root, "empty-bin"), ...extra });

describe("nativeCandidates (the Claude the offline scripts run)", () => {
  it("a stale hint: its newest sibling version first, then the installer's, said once", () => {
    const root = scratch();
    const home = path.join(root, "home");
    const tools = path.join(root, ".tools", "tools", "claude-code");
    elf(path.join(tools, "2.1.9", "claude"));
    const newest = elf(path.join(tools, "2.1.10", "claude"));
    const installer = elf(path.join(home, ".local", "share", "claude", "versions", "2.1.300"));
    const said = [];
    const env = envFor(root, { OPEN_BOTS_CLAUDE_NATIVE: path.join(tools, "2.1.8", "claude") });
    const order = nativeCandidates({ env, home, say: (line) => said.push(line) });
    assert.deepEqual(order, [newest, installer]);
    assert.deepEqual(said, ["[openbots] Claude: using 2.1.10 (the configured 2.1.8 is gone)"]);
    // Every version of the layout gone: the installer's newest, said too.
    fs.rmSync(tools, { recursive: true });
    said.length = 0;
    assert.deepEqual(nativeCandidates({ env, home, say: (line) => said.push(line) }), [installer]);
    assert.deepEqual(said, ["[openbots] Claude: using 2.1.300 (the configured 2.1.8 is gone)"]);
    // Nothing at all: the note names the setting, no candidate.
    fs.rmSync(path.join(home, ".local"), { recursive: true });
    said.length = 0;
    assert.deepEqual(nativeCandidates({ env, home, say: (line) => said.push(line) }), []);
    assert.match(said[0], /^\[openbots\] Claude: OPEN_BOTS_CLAUDE_NATIVE names .*2\.1\.8\/claude, which is gone, and no other Claude binary was found: point OPEN_BOTS_CLAUDE_NATIVE at the one installed now$/);
  });

  it("a hint that runs is used as before, with nothing said", () => {
    const root = scratch();
    const hint = elf(path.join(root, "opt", "claude"));
    const said = [];
    assert.deepEqual(nativeCandidates({ env: envFor(root, { OPEN_BOTS_CLAUDE_NATIVE: hint }), home: path.join(root, "home"), say: (line) => said.push(line) }), [hint]);
    assert.deepEqual(said, []);
  });
});

describe("findNativeCodex (the Codex the offline suite runs and stamps)", () => {
  const version = (bin) => /\/(\d+(?:\.\d+)+)\/codex$/.exec(fs.realpathSync(bin))?.[1] ?? null;

  it("a stale hint: the newest sibling version, never the wrapper itself; the wrapper is still the one on PATH", () => {
    const root = scratch();
    const prefix = path.join(root, ".tools");
    const dispatcher = elf(path.join(prefix, "tools", "manager", "1.0", "dispatch"));
    fs.mkdirSync(path.join(prefix, "bin"));
    fs.symlinkSync(dispatcher, path.join(prefix, "bin", "codex"));
    elf(path.join(prefix, "tools", "codex", "0.9.0", "codex"));
    const newest = elf(path.join(prefix, "tools", "codex", "0.10.0", "codex"));
    const said = [];
    const env = envFor(root, { OPEN_BOTS_CODEX_NATIVE: path.join(prefix, "tools", "codex", "0.8.0", "codex") });
    const found = findNativeCodex({ env, pathValue: path.join(prefix, "bin"), version, say: (line) => said.push(line) });
    assert.deepEqual(found, { bin: newest, version: "0.10.0", wrapper: path.join(prefix, "bin", "codex") });
    assert.deepEqual(said, ["[openbots] Codex: using 0.10.0 (the configured 0.8.0 is gone)"]);
    // A hint elsewhere, gone with its whole layout: what the wrapper on PATH is seen to run.
    said.length = 0;
    const elsewhere = envFor(root, { OPEN_BOTS_CODEX_NATIVE: path.join(root, "old", "tools", "codex", "0.1.0", "codex") });
    assert.equal(findNativeCodex({ env: elsewhere, pathValue: path.join(prefix, "bin"), version, say: (line) => said.push(line) }).bin, newest);
    assert.deepEqual(said, ["[openbots] Codex: using 0.10.0 (the configured 0.1.0 is gone)"]);
    // --codex wins and nothing is said about the setting.
    said.length = 0;
    const explicit = elf(path.join(root, "pinned", "0.7.0", "codex"));
    assert.equal(findNativeCodex({ explicit, env, pathValue: path.join(prefix, "bin"), version, say: (line) => said.push(line) }).bin, explicit);
    assert.deepEqual(said, []);
  });

  it("unnamed: an old Codex first on PATH never hides a new enough one, plain or behind a later wrapper", () => {
    const root = scratch();
    const old = path.dirname(elf(path.join(root, "first", "0.144.3", "codex")));
    const prefix = path.join(root, ".tools");
    const dispatcher = elf(path.join(prefix, "tools", "manager", "1.0", "dispatch"));
    fs.mkdirSync(path.join(prefix, "bin"));
    fs.symlinkSync(dispatcher, path.join(prefix, "bin", "codex"));
    const managed = elf(path.join(prefix, "tools", "codex", "0.170.0", "codex"));
    const plain = path.dirname(elf(path.join(root, "last", "0.180.0", "codex")));
    const said = [];
    const find = (dirs, extra = {}) => findNativeCodex({ env: envFor(root, extra), pathValue: dirs.join(path.delimiter), version, say: (line) => said.push(line) });
    assert.deepEqual(find([old, path.join(prefix, "bin"), plain]), { bin: managed, version: "0.170.0", wrapper: path.join(old, "codex") });
    assert.equal(said.length, 1);
    assert.match(said[0], /^\[openbots\] Codex: using 0\.170\.0 \(.*\); 0\.144\.3 comes first on PATH but is older than Codex Bots need \(\d+\.\d+\.\d+\)$/);
    assert.equal(find([old, plain]).version, "0.180.0");
    // PATH's order still decides between new enough ones, with nothing said.
    said.length = 0;
    assert.equal(find([plain, path.join(prefix, "bin")]).version, "0.180.0");
    // Only old ones: the first of them, so the caller can say which Codex is too old.
    const older = path.dirname(elf(path.join(root, "second", "0.150.0", "codex")));
    assert.equal(find([old, older]).version, "0.144.3");
    assert.deepEqual(said, []);
    // The setting is a choice: an old one named there is the one run.
    assert.equal(find([plain], { OPEN_BOTS_CODEX_NATIVE: path.join(old, "codex") }).version, "0.144.3");
  });
});

describe("launcherClaudePath (the launcher's PATH for the Bots, as a script may use it)", () => {
  it("is the PATH unchanged when its first `claude` is the native binary, and refused otherwise", () => {
    const root = scratch();
    const native = elf(path.join(root, "versions", "2.1.300"));
    const linked = path.join(root, "linked");
    fs.mkdirSync(linked);
    fs.symlinkSync(native, path.join(linked, "claude"));
    const wrapper = path.dirname(elf(path.join(root, "wrapper", "claude")));
    const empty = path.join(root, "empty");
    fs.mkdirSync(empty);
    assert.equal(launcherClaudePath(native, `${empty}:${linked}:${wrapper}`), `${empty}:${linked}:${wrapper}`);
    assert.throws(() => launcherClaudePath(native, `${wrapper}:${linked}`), /is .*wrapper\/claude, not the native .*refusing/);
    assert.throws(() => launcherClaudePath(native, empty), /is missing, not the native/);
  });
});
