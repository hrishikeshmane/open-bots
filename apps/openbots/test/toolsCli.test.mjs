import assert from "node:assert/strict";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { checkToolsBin, TOOLS_MANIFEST } from "../src/control/sandbox.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { recordTools, systemToolsWork, toolsCommand, toolsReport, toolVersion } from "../src/toolsCli.mjs";
import { BWRAP_PRINTING_STAND_IN, BWRAP_UNSHARE_STAND_IN, SOCAT_STAND_IN, unshareWorks, writeExecutable } from "./sandboxStandIns.mjs";

const script = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\n${text}\n`, { mode: 0o755 });
  return file;
};
const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

describe("openbots tools record (no-root sandbox tools, fresh-install QA FI-07)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-tools-"));
  after(() => {
    for (const dir of [path.join(root, "state", "tools", "bin")]) if (fs.existsSync(dir)) fs.chmodSync(dir, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });
  const toolsDir = path.join(root, "state", "tools");
  const bwrap = script(path.join(root, "built", "bwrap"), 'echo "bubblewrap 0.12.0"');
  const socat = script(path.join(root, "rpm", "usr", "bin", "socat"), 'echo "socat by Gerhard Rieger and contributors - see www.dest-unreach.org"; echo "socat version 1.7.3.2 on Jun 8 2019"');

  it("copies the binaries, writes the manifest the checks read, with the modes they want, and passes them", () => {
    const manifest = recordTools(toolsDir, { bwrap, socat }, { now: new Date("2026-10-16T00:00:00Z") });
    const bin = path.join(toolsDir, "bin");
    assert.equal(manifest.bin.bwrap.sha256, sha256(bwrap));
    assert.equal(manifest.bin.socat.sha256, sha256(socat));
    assert.equal(manifest.bin.bwrap.version, "bubblewrap 0.12.0");
    assert.equal(manifest.bin.socat.version, "socat version 1.7.3.2 on Jun 8 2019");
    assert.equal(manifest.bin.socat.source, socat);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(toolsDir, TOOLS_MANIFEST), "utf8")), manifest);
    assert.equal(fs.statSync(bin).mode & 0o777, 0o555);
    for (const name of ["bwrap", "socat"]) assert.equal(fs.statSync(path.join(bin, name)).mode & 0o777, 0o555, name);
    assert.equal(fs.statSync(path.join(toolsDir, TOOLS_MANIFEST)).mode & 0o777, 0o444);
    assert.deepEqual(checkToolsBin(bin), { dir: path.resolve(bin), problems: [] });
  });

  it("records one again (a rebuilt bwrap), keeping the other, and refuses what is not a binary", () => {
    const rebuilt = script(path.join(root, "built2", "bwrap"), 'echo "bubblewrap 0.12.1"');
    const manifest = recordTools(toolsDir, { bwrap: rebuilt });
    assert.equal(manifest.bin.bwrap.version, "bubblewrap 0.12.1");
    assert.equal(manifest.bin.socat.source, "kept");
    assert.equal(manifest.bin.socat.sha256, sha256(socat));
    assert.deepEqual(checkToolsBin(path.join(toolsDir, "bin")).problems, []);
    assert.throws(() => recordTools(toolsDir, { bwrap: path.join(root, "missing") }), /ENOENT/);
    assert.throws(() => recordTools(toolsDir, { bwrap: root }), /not a regular file/);
    assert.throws(() => recordTools(toolsDir, { curl: bwrap }), /not a sandbox tool/);
    assert.equal(toolVersion("bwrap", path.join(root, "missing")), null);
  });
});

/** The bwrap trial compares namespaces in /proc/<pid>/ns: Linux only. */
const PROC_NS = fs.existsSync("/proc/self/ns") ? false : "Linux only: the bwrap trial reads /proc/<pid>/ns";

describe("openbots tools on macOS: nothing to install, the Seatbelt trial says how it stands", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-tools-mac-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  /**
   * Laid out as on a Mac for `uid` (the process's when undefined): the state's temp root is too long
   * for Claude's sandbox, so paths.mjs botTmpRoot picks the short one in /private/tmp, as an install
   * has it (not the test run's scratch folder, which is longer). Only named here, never made.
   */
  const macLayout = (uid) => {
    const scratch = process.env.OPEN_BOTS_SHORT_TMP_DIR;
    delete process.env.OPEN_BOTS_SHORT_TMP_DIR;
    try {
      return resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") }, platform: "darwin", ...(uid === undefined ? {} : { uid }) });
    } finally {
      if (scratch !== undefined) process.env.OPEN_BOTS_SHORT_TMP_DIR = scratch;
    }
  };
  const command = (layout, sub, macTrial) => {
    const lines = [];
    const before = process.exitCode;
    process.exitCode = undefined;
    toolsCommand(sub, {}, layout, { say: (line) => lines.push(line), die: (message) => assert.fail(message), platform: "darwin", macTrial });
    const code = process.exitCode;
    process.exitCode = before;
    return { text: lines.join("\n"), code };
  };

  it("refuses an unknown subcommand on a Mac too, before any trial (the CLI's `tools go`)", () => {
    const refused = [];
    let trials = 0;
    toolsCommand("go", {}, macLayout(), { say: () => assert.fail("nothing is said"), die: (message, word) => refused.push([message, word]), platform: "darwin", macTrial: () => { trials += 1; return null; } });
    assert.deepEqual(refused, [['unknown tools command "go": tools status | tools install [--from <dir | URL>] [--force] | tools record --bwrap <file> --socat <file>', "USAGE"]]);
    assert.equal(trials, 0);
  });

  for (const [label, uid] of [["this user's uid", undefined], ["a 4-digit uid", 1234], ["an 8-digit uid", 12345678], ["a 10-digit uid", 4294967295]]) {
    it(`says no tools are needed when Seatbelt passes, and why not with exit 1 when it fails, for every subcommand (${label})`, () => {
      const layout = macLayout(uid);
      assert.match(layout.botTmpDir, /^\/private\/tmp\/o[0-9a-f]{10}$/);
      for (const sub of ["status", "install", "record"]) {
        assert.deepEqual(command(layout, sub, () => null), { text: "macOS's own sandbox (Seatbelt) passed its trial: Bots need no other sandbox tools on a Mac", code: undefined });
        const failed = command(layout, sub, () => "sandbox_apply: Operation not permitted");
        assert.equal(failed.code, 1);
        assert.match(failed.text, /^macOS's own sandbox fails its trial: sandbox-exec \(fails the sandbox trial: sandbox_apply: Operation not permitted\)/);
        assert.doesNotMatch(failed.text, /bubblewrap|apt|Linux/);
      }
    });
  }
});

describe("openbots tools status and record run the trials (a bwrap that sandboxes, a socat that relays)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-tools-trial-"));
  const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
  const bin = path.join(root, "state", "tools", "bin");
  after(() => {
    if (fs.existsSync(bin)) fs.chmodSync(bin, 0o755);
    fs.rmSync(root, { recursive: true, force: true });
  });
  /** toolsCommand's lines and exit code (it sets process.exitCode on a failed record; restored here). */
  const command = (sub, values, host) => {
    const lines = [];
    const before = process.exitCode;
    process.exitCode = undefined;
    toolsCommand(sub, values, layout, { say: (line) => lines.push(line), die: (message) => assert.fail(message), platform: "linux", ...(host ? { host } : {}) });
    const code = process.exitCode;
    process.exitCode = before;
    return { text: lines.join("\n"), code };
  };

  it("refuses /bin/true recorded as bwrap and as socat, saying why, and exits 1", { skip: PROC_NS }, () => {
    const { text, code } = command("record", { bwrap: "/bin/true", socat: "/bin/true" });
    assert.equal(code, 1);
    assert.match(text, new RegExp(`sandbox trial with ${bin}/bwrap: FAILS: ${bin}/bwrap exited 0 but nothing ran inside it \\(the trial command printed nothing\\): not a working bubblewrap`));
    assert.match(text, new RegExp(`relay trial with ${bin}/socat: FAILS: ${bin}/socat did not pass the trial's bytes through a unix-socket relay \\(nothing arrived\\): not a working socat`));
    assert.match(text, /recorded, but Bots can't run commands in a sandbox that fails its trial/);
    assert.doesNotMatch(text, /puts this dir first on the Bots' PATH/);
  });

  it("refuses a bwrap that only prints the right answers (the host sees it in the launcher's namespaces)", { skip: PROC_NS }, () => {
    const bwrap = writeExecutable(path.join(root, "stand-ins", "printing-bwrap"), BWRAP_PRINTING_STAND_IN);
    const socat = writeExecutable(path.join(root, "stand-ins", "socat"), SOCAT_STAND_IN);
    const { text, code } = command("record", { bwrap, socat });
    assert.equal(code, 1);
    assert.match(text, /sandbox trial with .*\/bwrap: FAILS: the process that answered \(pid \d+\) is in the launcher's own pid, mnt, net and user namespaces, seen from the host/);
    assert.match(text, /relay trial with .*\/socat: works/);
  });

  it("passes tools that work (a bwrap stand-in that really unshares, a socat that relays) and says the next start uses them", { skip: unshareWorks() ? false : "no unprivileged user namespaces for unshare here" }, () => {
    const bwrap = writeExecutable(path.join(root, "stand-ins", "bwrap"), BWRAP_UNSHARE_STAND_IN);
    const socat = writeExecutable(path.join(root, "stand-ins", "socat"), SOCAT_STAND_IN);
    const { text, code } = command("record", { bwrap, socat });
    assert.equal(code, undefined, text);
    assert.match(text, /tools dir .*: usable \(sha256 as recorded\)/);
    assert.match(text, /sandbox trial with .*\/bwrap: works \(a command ran in pid, mnt, net and user namespaces of its own, seen from the host; a hidden path stayed hidden; the read-only root refused a write\)/);
    assert.match(text, /relay trial with .*\/socat: works \(bytes passed through a Unix socket relay\)/);
    assert.match(text, /puts this dir first on the Bots' PATH by itself: within 30 seconds if it is running \(no restart needed\)/);
    assert.match(command("status", {}).text, /sandbox trial with .*: works/);
  });

  it("status exits 1 when the sandbox fails its trial, and names `tools install` alone", () => {
    const fresh = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "never-recorded") } });
    const lines = [];
    const before = process.exitCode;
    process.exitCode = undefined;
    toolsCommand("status", {}, fresh, { say: (line) => lines.push(line), die: (message) => assert.fail(message), platform: "linux", trials: { bwrap: () => "a stand-in that fails", socat: () => null } });
    const code = process.exitCode;
    process.exitCode = before;
    const text = lines.join("\n");
    assert.equal(code, 1, text);
    assert.match(text, /sandbox trial with .*: FAILS: /);
    assert.match(text, /no working sandbox tools here: `openbots tools install` installs OpenBots' prebuilt ones/);
    assert.doesNotMatch(text, /`openbots tools install --from/);
  });

  it("never tries a recorded binary whose sha256 changed", () => {
    // Its own recorded pair, not an earlier test's (those are Linux only).
    recordTools(path.join(root, "state", "tools"), { bwrap: writeExecutable(path.join(root, "stand-ins", "own-bwrap"), BWRAP_PRINTING_STAND_IN), socat: writeExecutable(path.join(root, "stand-ins", "own-socat"), SOCAT_STAND_IN) });
    fs.chmodSync(bin, 0o755);
    fs.chmodSync(path.join(bin, "bwrap"), 0o755);
    fs.writeFileSync(path.join(bin, "bwrap"), `${BWRAP_PRINTING_STAND_IN}# swapped\n`);
    fs.chmodSync(path.join(bin, "bwrap"), 0o555);
    fs.chmodSync(bin, 0o555);
    const tried = [];
    const report = toolsReport(layout, { trials: { bwrap: (file) => (tried.push(file), null), socat: (file) => (tried.push(file), null) } });
    assert.equal(report.own.dir, null);
    assert.match(report.own.problems.join(), /bwrap sha256 .* is not .* \(sandbox-tools\.json\)/);
    assert.ok(!tried.includes(path.join(bin, "bwrap")), `tried: ${tried.join(", ")}`);
  });

  it("tries the system's bwrap that Claude Code runs ahead of OpenBots' own, and says what it found", () => {
    const own = path.join(root, "own-tools");
    const system = path.join(root, "system-bin");
    for (const name of ["bwrap", "socat"]) {
      writeExecutable(path.join(own, name), "#!/bin/sh\nexit 0\n");
      writeExecutable(path.join(system, name), "#!/bin/sh\nexit 0\n");
    }
    const stub = crypto.createHash("sha256").update("#!/bin/sh\nexit 0\n").digest("hex");
    const tried = [];
    const trials = { bwrap: (file) => (tried.push(file), file.startsWith(system) ? "the commands it starts can't make a user namespace of their own with capabilities" : null), socat: () => null };
    const report = toolsReport(layout, { trials, rootTools: { dir: own, owner: "user", pins: { [process.arch]: { tools: { bwrap: { sha256: stub }, socat: { sha256: stub } } } } }, systemPath: system, versionOf: () => "bubblewrap 0.11.1" });
    assert.equal(report.bwrap, path.join(own, "bwrap"));
    assert.equal(report.claudeBwrap, null, "the AppArmor step's folder comes first for Claude too: nothing else is tried");
    // OpenBots' recorded tools in the person's folder, and a root-owned one: Claude Code runs the latter.
    recordTools(path.join(root, "state", "tools"), { bwrap: path.join(own, "bwrap"), socat: path.join(own, "socat") });
    const plain = toolsReport(layout, { trials, rootTools: null, systemPath: system, versionOf: () => "bubblewrap 0.11.1" });
    assert.equal(plain.bwrap, path.join(bin, "bwrap"));
    assert.deepEqual([plain.claudeBwrap, plain.claudeTrial], [path.join(system, "bwrap"), "the commands it starts can't make a user namespace of their own with capabilities"]);
    assert.ok(tried.includes(path.join(system, "bwrap")));
  });


  it("status: Ubuntu 26.04 with the restriction off (an old bwrap whose own profile refuses the stage too) ends on the old one and its step, exit 1; the refused stage alone is no such step", { skip: process.platform === "linux" && process.arch === "x64" ? false : "OpenBots' pinned tools are Linux x64 builds" }, () => {
    const system = path.join(root, "system-old");
    for (const name of ["bwrap", "socat"]) writeExecutable(path.join(system, name), "#!/bin/sh\nexit 0\n");
    recordTools(path.join(root, "state", "tools"), { bwrap: script(path.join(root, "new", "bwrap"), 'echo "bubblewrap 0.13.1"') });
    const nested = "the commands it starts can't make a user namespace of their own with capabilities";
    const run = (says, restricted = false) => {
      const said = [];
      const before = process.exitCode;
      process.exitCode = undefined;
      toolsCommand("status", {}, layout, { say: (line) => said.push(line), die: assert.fail, trials: { bwrap: (file) => (file.startsWith(system) ? nested : null), socat: () => null }, versionOf: () => says, host: { systemPath: system, rootTools: null, restricted } });
      const code = process.exitCode;
      process.exitCode = before;
      return { said, code };
    };
    const old = run("bubblewrap 0.11.1");
    assert.equal(old.code, 1);
    assert.match(old.said.at(-2), /^Bots can't run commands: .*system-old\/bwrap is 0\.11\.1, older than 0\.12\.0/);
    assert.match(old.said.at(-1), /Run this once yourself \(OpenBots never runs sudo\): `sudo sh .*apparmor-setup\.sh --copy-only`, then `openbots setup`\. It puts OpenBots' own pinned copy ahead of it and changes nothing else; undo: `sudo sh .*apparmor-setup\.sh --remove`$/);
    const unread = run(null);
    assert.equal(unread.code, 1);
    assert.match(unread.said.at(-2), /system-old\/bwrap doesn't say its version/);
    const newer = run("bubblewrap 0.12.0");
    assert.ok(!newer.said.join("\n").includes("--copy-only"));
    assert.match(newer.said.join("\n"), /Claude Code runs .*system-old\/bwrap ahead of it; its sandbox trial: FAILS: the commands it starts can't make/);
  });

  it("the system's own tools don't count when its bwrap is old or doesn't say its version", () => {
    const report = (systemBwrapVersion) => ({ system: { bwrap: "/x/bwrap", socat: "/x/socat" }, systemBwrapVersion });
    const works = { bwrap: () => null, socat: () => null };
    assert.deepEqual(["bubblewrap 0.12.0", "bubblewrap 0.11.1", null].map((says) => systemToolsWork(report(says), works)), [true, false, false]);
  });

  // Real tools only where the run names them (never found under $HOME): OPEN_BOTS_TEST_TOOLS_BIN or $OPEN_BOTS_DEV_DIR/tools/bin.
  const devTools = process.env.OPEN_BOTS_TEST_TOOLS_BIN || (process.env.OPEN_BOTS_DEV_DIR ? path.join(process.env.OPEN_BOTS_DEV_DIR, "tools", "bin") : "");
  it("passes the real tools, when this machine has them", { skip: devTools && fs.existsSync(path.join(devTools, "bwrap")) && fs.existsSync(path.join(devTools, "socat")) ? false : "no bwrap and socat in OPEN_BOTS_TEST_TOOLS_BIN or $OPEN_BOTS_DEV_DIR/tools/bin" }, () => {
    const { text, code } = command("record", { bwrap: path.join(devTools, "bwrap"), socat: path.join(devTools, "socat") });
    assert.equal(code, undefined, text);
    assert.match(text, /bwrap: bubblewrap \d/);
    assert.match(text, /sandbox trial with .*: works/);
    assert.match(text, /relay trial with .*: works/);
  });

  it("says a recorded bwrap older than 0.12.0 has a known flaw, what that means here, and exits 1", () => {
    const old = script(path.join(root, "old", "bwrap"), 'echo "bubblewrap 0.11.0"');
    // The system's own folder given: this computer's may have a bubblewrap (a runner's does) or not.
    const empty = path.join(root, "no-system-tools");
    fs.mkdirSync(empty);
    const { text, code } = command("record", { bwrap: old }, { systemPath: empty, rootTools: null });
    assert.equal(code, 1);
    assert.match(text, /tools dir .*: NOT usable: Your sandbox tool has a known flaw; run `openbots tools install` \(bwrap 0\.11\.0 is older than 0\.12\.0, which fixed CVE-2026-87766\)/);
    assert.match(text, /Your sandbox tool has a known flaw; run `openbots tools install`: the recorded bwrap is older than 0\.12\.0 \(CVE-2026-87766\), so OpenBots leaves it off the Bots' PATH; there is no other bubblewrap here, so Bots can't start\n/);
    assert.match(text, /recorded, but OpenBots doesn't use a bwrap older than 0\.12\.0: `openbots tools install`/);
    assert.match(command("status", {}).text, /Your sandbox tool has a known flaw/);
    // Beside another one Claude Code does start: only what is so here is said.
    const other = path.join(root, "a-system-tool");
    script(path.join(other, "bwrap"), 'echo "bubblewrap 0.11.1"');
    const beside = command("status", {}, { systemPath: other, rootTools: null }).text;
    assert.match(beside, /so OpenBots leaves it off the Bots' PATH\n/);
    assert.match(beside, /Bots can't run commands: .*a-system-tool\/bwrap is 0\.11\.1/);
    assert.doesNotMatch(beside, /Bots can't start/);
  });
});
