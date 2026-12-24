import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { nativeBinaryProblem } from "../src/paths.mjs";
import { codexNativeNote, codexNativeOverride, codexNativeResolution, codexVerifyStatus, nativeCodexBinary, readCodexVerifyStamp, seedCodexVerifyStamp, versionNumber, writeCodexVerifyStamp, wrapperRunsVersion, codexVerifyCommand } from "../src/control/codexVerify.mjs";

const roots = [];
after(() => {
  for (const root of roots) fs.rmSync(root, { recursive: true, force: true });
});
function scratch() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-verify-")));
  roots.push(root);
  const control = path.join(root, "control");
  fs.mkdirSync(control);
  const bin = path.join(root, "bin", "codex");
  fs.mkdirSync(path.dirname(bin));
  fs.writeFileSync(bin, "#!/bin/sh\necho codex-cli 0.162.1\n", { mode: 0o755 });
  return { root, control, bin };
}

/** What a wrapper runs with: an environment of its own (codexBotsConfig.mjs codexEnvironment). */
const own = (home) => ({ PATH: "/usr/bin:/bin", HOME: home, CODEX_HOME: home });

describe("codexVerifyStatus (Fable round 2, change 2)", () => {
  it("is unverified until the suite stamps the binary, then verified", () => {
    const { control, bin } = scratch();
    const codex = { path: bin, realpath: bin, wrapper: false };
    assert.equal(codexVerifyStatus(control, codex).state, "unverified");
    const stamp = writeCodexVerifyStamp(control, { binary: bin, codexVersion: "0.162.1", checks: 45 });
    assert.equal(stamp.version, 1);
    assert.equal((fs.statSync(path.join(control, "codex-verified.json")).mode & 0o777).toString(8), "600");
    assert.deepEqual(readCodexVerifyStamp(control)?.sha256, stamp.sha256);
    const status = codexVerifyStatus(control, codex);
    assert.equal(status.state, "verified");
    assert.equal(status.stamp?.codexVersion, "0.162.1");
  });

  it("stays verified for the same bytes under a new mtime, and turns changed for other bytes", () => {
    const { control, bin } = scratch();
    const codex = { path: bin, realpath: bin, wrapper: false };
    writeCodexVerifyStamp(control, { binary: bin, codexVersion: "0.162.1", checks: 45 });
    const later = new Date(Date.now() + 60_000);
    fs.utimesSync(bin, later, later);
    assert.equal(codexVerifyStatus(control, codex).state, "verified");
    // A different binary (other bytes, another size: an in-place rewrite within one mtime tick would look the same).
    fs.writeFileSync(bin, "#!/bin/sh\necho codex-cli 0.163.10\n");
    const changed = codexVerifyStatus(control, codex);
    assert.equal(changed.state, "changed");
    assert.match(changed.reason, /Codex changed since .*0\.162\.1/);
  });

  it("is unverified for a missing binary or an odd stamp", () => {
    const { control, bin } = scratch();
    assert.equal(codexVerifyStatus(control, null).state, "unverified");
    fs.writeFileSync(path.join(control, "codex-verified.json"), JSON.stringify({ version: 2, sha256: "x", path: bin }));
    assert.equal(readCodexVerifyStamp(control), null);
    assert.equal(codexVerifyStatus(control, { path: bin, realpath: bin, wrapper: false }).state, "unverified");
  });

  it("looks behind a wrapper at the native binary $OPEN_BOTS_CODEX_NATIVE names", () => {
    const { root } = scratch();
    const native = path.join(root, ".wrapper", "tools", "codex", "0.162.1", "codex");
    fs.mkdirSync(path.dirname(native), { recursive: true });
    fs.writeFileSync(native, "native\n", { mode: 0o755 });
    const wrapper = { path: path.join(root, ".wrapper", "bin", "codex"), realpath: path.join(root, "wrapper-exec"), wrapper: true };
    assert.equal(nativeCodexBinary(wrapper, { env: { OPEN_BOTS_CODEX_NATIVE: native } }), native);
    assert.equal(nativeCodexBinary(wrapper, { env: {} }), null, "a wrapper with no native binary named can't be told");
    assert.equal(nativeCodexBinary(wrapper, { env: { OPEN_BOTS_CODEX_NATIVE: "relative/codex" } }), null);
    assert.equal(nativeCodexBinary({ ...wrapper, wrapper: false }, { env: { OPEN_BOTS_CODEX_NATIVE: native } }), wrapper.realpath);
  });

  it("through a wrapper, compares what the wrapper runs with the named binary and the stamp (review H1)", () => {
    const { root, control } = scratch();
    const native = path.join(root, "tools", "codex", "0.162.1.656", "codex");
    fs.mkdirSync(path.dirname(native), { recursive: true });
    fs.writeFileSync(native, "#!/bin/sh\necho codex-cli 0.162.1\n", { mode: 0o755 });
    const front = path.join(root, "wrapper-bin", "codex");
    fs.mkdirSync(path.dirname(front));
    const wrapperPrints = (line, status = 0) => fs.writeFileSync(front, `#!/bin/sh\necho '${line}'\nexit ${status}\n`, { mode: 0o755 });
    wrapperPrints("0.162.1.656 (stable)");
    const codex = { path: front, realpath: front, wrapper: true };
    const env = { OPEN_BOTS_CODEX_NATIVE: native };
    let now = 0;
    const status = () => codexVerifyStatus(control, codex, { env, environment: own(root), now: (now += 60_000) });
    writeCodexVerifyStamp(control, { binary: native, codexVersion: "0.162.1", checks: 57, wrapperVersion: "0.162.1.656 (stable)" });
    assert.equal(status().state, "verified");
    // The wrapper updated Codex: the named binary still matches its stamp, the gate must not.
    wrapperPrints("0.163.0.700 (stable)");
    const updated = status();
    assert.equal(updated.state, "changed");
    assert.match(updated.reason, /wrapper runs Codex 0\.163\.0\.700, not .*0\.162\.1/);
    // A build-only update (same Codex number) is caught by the wrapper version the suite recorded.
    wrapperPrints("0.162.1.660 (stable)");
    assert.equal(status().state, "changed");
    // A stamp without the wrapper's version: the number alone decides.
    writeCodexVerifyStamp(control, { binary: native, codexVersion: "0.162.1", checks: 57 });
    assert.equal(status().state, "verified");
    // The suite passed on another Codex than the one the named binary is now.
    writeCodexVerifyStamp(control, { binary: native, codexVersion: "0.161.0", checks: 57 });
    assert.equal(status().state, "changed");
    // Unreadable: the wrapper fails, or the named binary prints nothing.
    writeCodexVerifyStamp(control, { binary: native, codexVersion: "0.162.1", checks: 57 });
    wrapperPrints("", 1);
    assert.equal(status().state, "unverified");
    wrapperPrints("0.162.1.656 (stable)");
    fs.writeFileSync(native, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
    assert.equal(status().state, "unverified");
  });

  it("reads version numbers from both spellings", () => {
    assert.equal(versionNumber("codex-cli 0.162.1"), "0.162.1");
    assert.equal(versionNumber("0.162.1.656 (stable)"), "0.162.1.656");
    assert.equal(wrapperRunsVersion("0.162.1.656 (stable)", "codex-cli 0.162.1"), true);
    assert.equal(wrapperRunsVersion("codex-cli 0.162.1", "codex-cli 0.162.1"), true);
    assert.equal(wrapperRunsVersion("0.162.10 (stable)", "codex-cli 0.162.1"), false);
    assert.equal(wrapperRunsVersion(null, "codex-cli 0.162.1"), false);
  });

  it("trusts a named native binary only as a regular file of the user's or root's that no one else can write (review L3)", () => {
    const { root, control } = scratch();
    const native = path.join(root, "native-codex");
    fs.writeFileSync(native, "#!/bin/sh\necho codex-cli 0.162.1\n", { mode: 0o755 });
    assert.equal(nativeBinaryProblem(native), null);
    assert.equal(nativeBinaryProblem("relative/codex"), "not an absolute path");
    assert.equal(nativeBinaryProblem(root), "not a regular file");
    assert.equal(nativeBinaryProblem(native, { uid: fs.statSync(native).uid + 1 }), fs.statSync(native).uid === 0 ? null : "owned by another user");
    fs.chmodSync(native, 0o775);
    assert.equal(nativeBinaryProblem(native), "writable by others");
    assert.equal(codexNativeOverride({ OPEN_BOTS_CODEX_NATIVE: native }), null);
    // Named but refused: still a wrapper with no native binary, so the gate stays closed.
    writeCodexVerifyStamp(control, { binary: native, codexVersion: "0.162.1", checks: 57 });
    const front = path.join(root, "front-codex");
    fs.writeFileSync(front, "#!/bin/sh\necho 0.162.1\n", { mode: 0o755 });
    assert.equal(codexVerifyStatus(control, { path: front, realpath: front, wrapper: true }, { env: { OPEN_BOTS_CODEX_NATIVE: native }, environment: own(root) }).state, "unverified");
    // A Codex update removed the version folder the variable names: the reason says which, and why.
    const gone = path.join(root, "tools", "codex", "0.163.0.739", "codex");
    const status = codexVerifyStatus(control, { path: front, realpath: front, wrapper: true }, { env: { OPEN_BOTS_CODEX_NATIVE: gone }, environment: own(root) });
    assert.equal(status.state, "unverified");
    assert.equal(status.reason, `Codex: OPEN_BOTS_CODEX_NATIVE names ${gone}, which is gone, and no other Codex binary was found: point OPEN_BOTS_CODEX_NATIVE at the one installed now`);
  });
});

describe("a stale $OPEN_BOTS_CODEX_NATIVE (a version manager removed its dir)", () => {
  it("uses the newest sibling version, says so, and stamps follow the binary used: not verified yet until its suite passes", () => {
    const { root, control } = scratch();
    const tools = path.join(root, ".tools", "tools", "codex");
    const at = (v) => path.join(tools, v, "codex");
    const elf = (file) => {
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o755 });
      fs.writeFileSync(file, `\x7fELF stand-in ${file}`, { mode: 0o755 });
      return file;
    };
    elf(at("0.165.0"));
    writeCodexVerifyStamp(control, { binary: at("0.165.0"), codexVersion: "0.165.0", checks: 60 });
    const front = elf(path.join(root, ".tools", "bin", "codex"));
    const codex = { path: front, realpath: front, wrapper: true };
    const env = { OPEN_BOTS_CODEX_NATIVE: at("0.165.0") };
    let printed = "0.165.0 (stable)";
    const run = (file) => ({ status: 0, stdout: file === front ? printed : `codex-cli ${versionNumber(printed)}\n` });
    let now = 0;
    const status = () => codexVerifyStatus(control, codex, { env, environment: own(root), run, now: (now += 60_000) });
    assert.equal(status().state, "verified", "the hint runs: as before");
    // The update: 0.166.0 in, 0.165.0's dir gone, host.env untouched.
    elf(at("0.166.0"));
    fs.rmSync(path.dirname(at("0.165.0")), { recursive: true });
    printed = "0.166.0 (stable)";
    const resolution = codexNativeResolution(env, { pathFile: front });
    assert.deepEqual([resolution.path, resolution.source], [at("0.166.0"), "sibling"]);
    assert.equal(codexNativeNote(resolution), "Codex: using 0.166.0 (the configured 0.165.0 is gone)");
    assert.equal(nativeCodexBinary(codex, { env }), at("0.166.0"));
    const fresh = status();
    assert.equal(fresh.state, "unverified", "a new version is not verified yet, as on a first install");
    assert.equal(fresh.binary, at("0.166.0"));
    assert.equal(fresh.reason, "Codex: using 0.166.0 (the configured 0.165.0 is gone); that Codex is not verified yet: npm run verify:codex-bots-offline last passed on 0.165.0");
    // Its suite passes (the suite resolves the same binary): verified, with the setting still stale.
    writeCodexVerifyStamp(control, { binary: at("0.166.0"), codexVersion: "0.166.0", checks: 60 });
    assert.equal(status().state, "verified");
    // The wrapper runs yet another Codex than the one found: changed, never verified.
    printed = "0.167.0 (stable)";
    assert.equal(status().state, "changed");
    // Nothing usable left: unverified, naming the setting.
    fs.rmSync(tools, { recursive: true });
    const none = status();
    assert.equal(none.state, "unverified");
    assert.equal(none.reason, `Codex: OPEN_BOTS_CODEX_NATIVE names ${at("0.165.0")}, which is gone, and no other Codex binary was found: point OPEN_BOTS_CODEX_NATIVE at the one installed now`);
  });
});

describe("seedCodexVerifyStamp (a private QA stack's state, from the dev root's stamp)", () => {
  const stack = () => {
    const dev = scratch();
    const control = path.join(fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-seed-"))), "control");
    roots.push(path.dirname(control));
    return { ...dev, target: control, codex: { path: dev.bin, realpath: dev.bin, wrapper: false } };
  };

  it("copies a stamp that names the binary exactly (0600), and the private stack's own check then passes", () => {
    const { control, bin, target, codex } = stack();
    const stamp = writeCodexVerifyStamp(control, { binary: bin, codexVersion: "0.162.1", checks: 58 });
    assert.equal(codexVerifyStatus(target, codex).state, "unverified");
    assert.deepEqual(seedCodexVerifyStamp(control, target, bin), { seeded: true, reason: null });
    assert.equal((fs.statSync(path.join(target, "codex-verified.json")).mode & 0o777).toString(8), "600");
    assert.deepEqual(readCodexVerifyStamp(target), stamp);
    assert.equal(codexVerifyStatus(target, codex).state, "verified");
  });

  it("copies nothing without a stamp, for another binary, or for the same file with other bytes", () => {
    const { root, control, bin, target, codex } = stack();
    assert.match(seedCodexVerifyStamp(control, target, bin).reason, /no stamp/);
    writeCodexVerifyStamp(control, { binary: bin, codexVersion: "0.162.1", checks: 58 });
    const other = path.join(root, "bin", "codex-other");
    fs.copyFileSync(bin, other);
    assert.match(seedCodexVerifyStamp(control, target, other).reason, /names .*codex \(Codex 0\.162\.1\), not .*codex-other/);
    assert.match(seedCodexVerifyStamp(control, target, path.join(root, "missing")).reason, /not there/);
    // An in-place rewrite of the same length: path, inode and size match, the bytes don't.
    fs.writeFileSync(bin, fs.readFileSync(bin, "utf8").replace("0.162.1", "0.162.9"));
    assert.match(seedCodexVerifyStamp(control, target, bin).reason, /other bytes/);
    assert.equal(fs.existsSync(path.join(target, "codex-verified.json")), false);
    assert.equal(codexVerifyStatus(target, codex).state, "unverified");
  });

  it("follows a link to the binary the stamp names", () => {
    const { root, control, bin, target } = stack();
    writeCodexVerifyStamp(control, { binary: bin, codexVersion: "0.162.1", checks: 58 });
    const link = path.join(root, "codex-link");
    fs.symlinkSync(bin, link);
    assert.equal(seedCodexVerifyStamp(control, target, link).seeded, true);
  });
});

describe("codexVerifyCommand: what Settings offers to stamp this computer's Codex", () => {
  it("is the plain command on a dev stack, and names an install's folder (the suite stamps an install only when named)", () => {
    assert.equal(codexVerifyCommand({ root: "/home/u/opne-bots-dev", dev: true, home: "/home/u" }), "npm run verify:codex-bots-offline");
    assert.equal(codexVerifyCommand({ root: "/home/u/.openbots", dev: false, home: "/home/u" }), "npm run verify:codex-bots-offline -- --stamp-root ~/.openbots");
    assert.equal(codexVerifyCommand({ root: "/srv/open bots", dev: false, home: "/home/u" }), "npm run verify:codex-bots-offline -- --stamp-root '/srv/open bots'");
    assert.equal(codexVerifyCommand({ root: "/srv/it's", dev: false, home: "/home/u" }), "npm run verify:codex-bots-offline -- --stamp-root '/srv/it'\\''s'");
  });
});

