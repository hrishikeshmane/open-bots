// The Bots' safety settings (claude-bots/settings.json, written by botsSettings.mjs through
// fsguard's writeManaged) are never left half-written by a full disk: the new bytes go to a temp
// file that is renamed over the old one only once they are all down, so a write the disk cuts
// leaves the old file whole and no temp file behind. The cut is forced as a full disk does it:
// fs.writeFileSync puts down half of its bytes, then fails with ENOSPC (syncBuiltinESMExports
// makes the launcher's `import * as fs` see the patch).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { describe, it } from "node:test";

import { writeManaged } from "../src/control/fsguard.mjs";
import { scratchDir } from "./scratch.mjs";

const realFs = fs.default ?? (await import("node:fs")).default;

/** Runs `fn` while every fs.writeFileSync writes half of its bytes, then fails as a full disk does. */
function withFullDisk(fn) {
  const original = realFs.writeFileSync;
  let cuts = 0;
  realFs.writeFileSync = (target, data, options) => {
    const bytes = Buffer.isBuffer(data) ? data : Buffer.from(String(data));
    original(target, bytes.subarray(0, Math.floor(bytes.length / 2)), options);
    cuts += 1;
    throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC", errno: -28, syscall: "write" });
  };
  syncBuiltinESMExports();
  try {
    assert.throws(fn, (error) => error?.code === "ENOSPC");
  } finally {
    realFs.writeFileSync = original;
    syncBuiltinESMExports();
  }
  return cuts;
}

describe("the Bots' settings file on a full disk", () => {
  it("stays whole, with no temp file beside it, when the disk fills mid-write; with room the same write lands", () => {
    const dir = scratchDir("openbots-settings-full-");
    try {
      const configDir = path.join(dir, "claude-bots");
      fs.mkdirSync(configDir, { mode: 0o700 });
      const old = `${JSON.stringify({ sandbox: { enabled: true }, permissions: { deny: ["Read(~/.ssh/**)"] } }, null, 2)}\n`;
      fs.writeFileSync(path.join(configDir, "settings.json"), old, { mode: 0o600 });
      const next = `${JSON.stringify({ sandbox: { enabled: true }, permissions: { deny: ["Read(~/.ssh/**)", "Read(~/.aws/**)"] }, pad: "x".repeat(64 * 1024) }, null, 2)}\n`;
      const cuts = withFullDisk(() => writeManaged(configDir, ["settings.json"], next, { mode: 0o600 }));
      assert.equal(cuts, 1, "the write was cut once");
      assert.equal(fs.readFileSync(path.join(configDir, "settings.json"), "utf8"), old, "the old file, byte for byte");
      assert.deepEqual(fs.readdirSync(configDir), ["settings.json"], "no temp file left");
      // Control: the same write with room lands whole.
      writeManaged(configDir, ["settings.json"], next, { mode: 0o600 });
      assert.equal(fs.readFileSync(path.join(configDir, "settings.json"), "utf8"), next);
      assert.deepEqual(fs.readdirSync(configDir), ["settings.json"]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
