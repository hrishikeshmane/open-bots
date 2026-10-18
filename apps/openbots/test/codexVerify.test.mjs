import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { codexVerifyStatus, nativeCodexBinary, readCodexVerifyStamp, writeCodexVerifyStamp } from "../src/control/codexVerify.mjs";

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
});
