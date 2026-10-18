import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { nativeBinaryProblem } from "../src/paths.mjs";
import { codexNativeOverride, codexVerifyStatus, nativeCodexBinary, readCodexVerifyStamp, versionNumber, writeCodexVerifyStamp, wrapperRunsVersion } from "../src/control/codexVerify.mjs";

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
    fs.writeFileSync(native, "native\n");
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
    const status = () => codexVerifyStatus(control, codex, { env, home: root, now: (now += 60_000) });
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
    assert.equal(codexVerifyStatus(control, { path: front, realpath: front, wrapper: true }, { env: { OPEN_BOTS_CODEX_NATIVE: native } }).state, "unverified");
  });
});
