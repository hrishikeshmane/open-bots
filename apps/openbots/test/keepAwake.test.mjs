// Whether the server's keep-awake can work here (keepAwake.mjs): asked once per start the way the
// server would ask, so a host where logind refuses the sleep inhibitor gets the setting off instead
// of a warning on every turn (qa-2). Every answer comes from a stand-in `run`: nothing here depends
// on this host's systemd-inhibit or session bus.
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { INHIBIT_PROBE, keepAwakeWorks } from "../src/keepAwake.mjs";

/** A spawnSync stand-in answering `result`, recording what it was asked to run. */
function runs(result) {
  const calls = [];
  const run = (command, args, options) => {
    calls.push({ command, args, options });
    if (result instanceof Error) throw result;
    return result;
  };
  return { calls, run };
}

describe("keepAwakeWorks", () => {
  it("Linux: the inhibitor the server takes, held for no time, with a time limit; it works when it exits 0", () => {
    const ok = runs({ status: 0, signal: null });
    assert.equal(keepAwakeWorks({ platform: "linux", wsl: false, run: ok.run, env: { PATH: "/usr/bin" } }), true);
    assert.equal(ok.calls.length, 1);
    assert.equal(ok.calls[0].command, "systemd-inhibit");
    assert.deepEqual(ok.calls[0].args, [...INHIBIT_PROBE.args]);
    assert.ok(ok.calls[0].args.includes("--what=sleep") && ok.calls[0].args.includes("--mode=block") && ok.calls[0].args.at(-1) === "true", ok.calls[0].args.join(" "));
    assert.ok(ok.calls[0].options.timeout > 0 && ok.calls[0].options.timeout <= 5_000);
    assert.deepEqual(ok.calls[0].options.env, { PATH: "/usr/bin" });
  });

  it("Linux where it can't work: refused (no session: Access denied, exit 1), not installed, no answer in time, or the spawn throwing", () => {
    const refused = { status: 1, signal: null };
    const missing = { status: null, error: Object.assign(new Error("spawnSync systemd-inhibit ENOENT"), { code: "ENOENT" }) };
    const slow = { status: null, signal: "SIGTERM", error: Object.assign(new Error("spawnSync systemd-inhibit ETIMEDOUT"), { code: "ETIMEDOUT" }) };
    for (const result of [refused, missing, slow, new Error("EAGAIN")]) assert.equal(keepAwakeWorks({ platform: "linux", wsl: false, run: runs(result).run }), false, JSON.stringify(result));
  });

  it("macOS, Windows and WSL are left as they are, and nothing is run", () => {
    for (const where of [{ platform: "darwin" }, { platform: "win32" }, { platform: "linux", wsl: true }]) {
      const probe = runs({ status: 1 });
      assert.equal(keepAwakeWorks({ ...where, run: probe.run }), null, JSON.stringify(where));
      assert.equal(probe.calls.length, 0);
    }
  });
});
