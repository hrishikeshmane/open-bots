// Stock Ubuntu 23.10+ (kernel.apparmor_restrict_unprivileged_userns = 1): AppArmor refuses every
// bwrap it has no profile for, so the Bots' sandbox needs one step the person runs with sudo
// (src/control/apparmor/apparmor-setup.sh). Every input is injected: nothing here depends on this
// host's AppArmor, its bwrap or its root-owned folders. The runner proof is .github/workflows/ubuntu-stock.yml.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import {
  APPARMOR_SETUP_SCRIPT,
  APPARMOR_USERNS_SYSCTL,
  appArmorRestrictsUserns,
  appArmorScriptPath,
  bwrapTrial,
  botsPath,
  checkRootToolsDir,
  ROOT_TOOLS_DIR,
  runBwrapTrial,
  sandboxFix,
  sandboxSupport,
  socatTrial,
  NESTED_USERNS_LINE,
  NESTED_USERNS_REFUSED,
  OLD_CLAUDE_BWRAP_MARK,
  oldClaudeBwrapProblem,
} from "../src/control/sandbox.mjs";
import { PREBUILT_SANDBOX_TOOLS } from "../src/prebuiltTools.mjs";
import { sandboxSetupLine } from "../src/setup.mjs";
import { statusBlockers } from "../src/statusBlockers.mjs";
import { resolveLayout } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");
const REFUSED = "bwrap (fails the sandbox trial: bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted)";
const UID_MAP = "bwrap (fails the sandbox trial: bwrap: setting up uid map: Permission denied)";
const blocked = (missing) => ({ available: false, missing, warnings: [], binaries: {}, toolsBin: null });
const script = "/opt/openbots/src/control/apparmor/apparmor-setup.sh";
const fixFor = (support, options = {}) => sandboxFix(support, { platform: "linux", arch: "x64", restricted: true, script, exists: () => true, ...options });

describe("AppArmor's user-namespace rule: detection", () => {
  it("reads the sysctl, and anything but 1 (or no file) is no restriction", () => {
    const at = [];
    assert.equal(appArmorRestrictsUserns({ read: (file) => (at.push(file), "1\n") }), true);
    assert.deepEqual(at, [APPARMOR_USERNS_SYSCTL]);
    assert.equal(appArmorRestrictsUserns({ read: () => "0\n" }), false);
    assert.equal(appArmorRestrictsUserns({ read: () => { throw Object.assign(new Error("no"), { code: "ENOENT" }); } }), false);
  });

  it("offers the one step for exactly the refusals the rule causes, on Linux x64 with the rule on", () => {
    for (const missing of [[REFUSED], [UID_MAP, "socat"], ["bwrap", "socat"]]) {
      const fix = fixFor(blocked(missing));
      assert.deepEqual(fix, {
        id: "apparmor",
        command: `sudo sh ${script}`,
        undo: `sudo sh ${script} --remove`,
        why: "this computer's AppArmor stops programs it has no profile for from setting up a sandbox: kernel.apparmor_restrict_unprivileged_userns is 1",
      }, missing.join());
    }
    // Not the rule's doing, or nothing to do: no step.
    assert.equal(fixFor(blocked(["socat"])), null, "only socat missing: the rule is not in the way");
    assert.equal(fixFor(blocked(["bwrap (fails the sandbox trial: /x/bwrap exited 0 but nothing ran inside it: not a working bubblewrap)"])), null);
    assert.equal(fixFor({ available: true, missing: [] }), null);
    assert.equal(fixFor(blocked([REFUSED]), { restricted: false }), null, "the rule off: the distro's packages or the guide");
    assert.equal(fixFor(blocked([REFUSED]), { platform: "darwin" }), null);
    assert.equal(fixFor(blocked([REFUSED]), { arch: "arm64" }), null, "no pinned tools for arm64: the build guide");
    assert.equal(fixFor(blocked([REFUSED]), { exists: () => false }), null, "a copy without the script offers nothing it can't run");
    // The command may spell the script `~/…` (appArmorScriptPath): it is the real file that must exist.
    const checked = [];
    const tilde = sandboxFix(blocked(["bwrap", "socat"]), { platform: "linux", arch: "x64", restricted: true, script: "~/.openbots/app/current/x.sh", file: "/real/x.sh", exists: (file) => (checked.push(file), file === "/real/x.sh") });
    assert.equal(tilde?.command, "sudo sh ~/.openbots/app/current/x.sh");
    assert.deepEqual(checked, ["/real/x.sh"]);
  });

  it("offers nothing when the sandbox works, or when nothing is known about it", () => {
    assert.equal(fixFor({ available: true, missing: [], warnings: [], binaries: {}, toolsBin: null }), null);
    assert.equal(fixFor({ available: true, missing: [REFUSED], warnings: [], binaries: {}, toolsBin: null }), null, "a working sandbox is never told to take the step");
    assert.equal(fixFor(null), null);
    assert.equal(fixFor(undefined), null);
  });

  it("says when the step's folder holds another version's tools, and quotes a path with a space", () => {
    const stale = fixFor(blocked([REFUSED]), { rootTools: { dir: null, problems: [`${ROOT_TOOLS_DIR}/bwrap is not this release's pinned bwrap (from another version of OpenBots?)`] } });
    assert.match(stale.why, /the copy in \/usr\/local\/libexec\/openbots is not this version's/);
    const spaced = fixFor(blocked([REFUSED]), { script: "/home/a b/it's/apparmor-setup.sh" });
    assert.equal(spaced.command, "sudo sh '/home/a b/it'\\''s/apparmor-setup.sh'");
    assert.equal(spaced.undo, `${spaced.command} --remove`);
  });
});

describe("AppArmor step's folder: what the Bots may run from it", () => {
  const root = scratchDir("openbots-apparmor-");
  const pins = { x64: { tools: { bwrap: { sha256: sha256("bwrap stand-in\n") }, socat: { sha256: sha256("socat stand-in\n") } } } };
  const put = (dir, name, text = `${name} stand-in\n`, mode = 0o755) => {
    fs.mkdirSync(dir, { recursive: true, mode: 0o755 });
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, name), text);
    fs.chmodSync(path.join(dir, name), mode);
  };
  // This user stands in for root: the ownership rule is the same one, with the owner injected.
  const check = (dir) => checkRootToolsDir(dir, { owner: "user", arch: "x64", pins });

  it("takes a folder of the pinned bwrap and socat only, owned and writable by its owner alone", () => {
    const good = path.join(root, "good");
    put(good, "bwrap");
    put(good, "socat");
    assert.deepEqual(check(good), { dir: good, problems: [] });
    assert.deepEqual(check(path.join(root, "absent")), { dir: null, problems: [] }, "no folder: nothing to say");
    const other = path.join(root, "other");
    put(other, "bwrap", "an older release's bwrap\n");
    put(other, "socat");
    assert.match(check(other).problems.join(), /bwrap is not this release's pinned bwrap/);
    const loose = path.join(root, "loose");
    put(loose, "bwrap", "bwrap stand-in\n", 0o775);
    put(loose, "socat");
    assert.match(check(loose).problems.join(), /bwrap: writable by group or others/);
    const linked = path.join(root, "linked");
    put(linked, "socat");
    fs.symlinkSync(path.join(good, "bwrap"), path.join(linked, "bwrap"));
    assert.match(check(linked).problems.join(), /bwrap: a symlink/);
    const half = path.join(root, "half");
    put(half, "bwrap");
    assert.match(check(half).problems.join(), /no socat in/);
    assert.equal(checkRootToolsDir(good, { owner: "root", arch: "x64", pins }).dir, process.getuid?.() === 0 ? good : null, "the real rule wants root's");
  });

  // Each of these is one comparison of the trust decision: with it removed, a folder anyone can
  // change, or binaries nobody pinned, would go first on the Bots' PATH.
  it("refuses a folder others can write, or that its owner does not own, though its files are right", () => {
    const open = path.join(root, "open");
    put(open, "bwrap");
    put(open, "socat");
    fs.chmodSync(open, 0o775);
    assert.deepEqual(check(open).dir, null);
    assert.match(check(open).problems.join(), /open: writable by group or others \(mode 775\)/);
    fs.chmodSync(open, 0o755);
    assert.equal(check(open).dir, open, "the same folder, closed again, is taken");
    const someoneElse = (process.getuid?.() ?? 0) + 1;
    const stat = (target) => (target === open ? Object.assign(Object.create(Object.getPrototypeOf(fs.statSync(target))), fs.statSync(target), { uid: someoneElse }) : fs.statSync(target));
    const foreign = checkRootToolsDir(open, { owner: "user", arch: "x64", pins, stat });
    assert.equal(foreign.dir, null);
    assert.match(foreign.problems.join(), new RegExp(`open: owned by uid ${someoneElse}, not this user`));
  });

  it("refuses the folder on a computer OpenBots has no pinned tools for: nothing there was checked", () => {
    const good = path.join(root, "good");
    const unpinned = checkRootToolsDir(good, { owner: "user", arch: "riscv64", pins });
    assert.equal(unpinned.dir, null);
    assert.match(unpinned.problems.join(), /OpenBots has no pinned sandbox tools for riscv64/);
    const built = botsPath({ env: { PATH: "/nonexistent" }, toolsBin: null, nodeBin: null, systemDirs: [], rootTools: { dir: good, owner: "user", arch: "riscv64", pins }, installDirs: [] });
    assert.deepEqual(built.entries, [], "unchecked binaries are never on the Bots' PATH");
  });

  it("refuses a file where the folder should be", () => {
    const file = path.join(root, "a-file");
    fs.writeFileSync(file, "not a folder\n");
    assert.equal(check(file).dir, null);
    assert.match(check(file).problems.join(), /is not a directory/);
  });

  it("goes first on the Bots' PATH when it passes, so its bwrap is the one AppArmor lets through", () => {
    const good = path.join(root, "good");
    const tools = path.join(root, "state", "tools", "bin");
    const built = botsPath({ env: { PATH: "/nonexistent" }, toolsBin: tools, nodeBin: null, systemDirs: [], rootTools: { dir: good, owner: "user", arch: "x64", pins }, installDirs: [] });
    assert.deepEqual(built.entries[0], { dir: good, kind: "system" });
    const none = botsPath({ env: { PATH: "/nonexistent" }, toolsBin: null, nodeBin: null, systemDirs: [], rootTools: { dir: path.join(root, "other"), owner: "user", arch: "x64", pins }, installDirs: [] });
    assert.deepEqual(none.entries, [], "another release's copies are never on it");
    const support = sandboxSupport({ platform: "linux", env: { PATH: "/nonexistent" }, toolsBin: null, nodeBin: null, systemDirs: [], rootTools: { dir: good, owner: "user", arch: "x64", pins }, trial: () => null, relayTrial: () => null, versionOf: () => "bubblewrap 0.13.1" });
    assert.deepEqual(support, { available: true, missing: [], warnings: [], binaries: { bwrap: path.join(good, "bwrap"), socat: path.join(good, "socat") }, toolsBin: null });
  });
});

describe("the AppArmor step's script", () => {
  const text = fs.readFileSync(APPARMOR_SETUP_SCRIPT, "utf8");

  it("checks the copies against this release's pins, the same ones the launcher checks", () => {
    assert.equal(/^BWRAP_SHA256=([0-9a-f]{64})$/m.exec(text)?.[1], PREBUILT_SANDBOX_TOOLS.x64.tools.bwrap.sha256);
    assert.equal(/^SOCAT_SHA256=([0-9a-f]{64})$/m.exec(text)?.[1], PREBUILT_SANDBOX_TOOLS.x64.tools.socat.sha256);
    assert.equal(/^DIR=(.+)$/m.exec(text)?.[1], ROOT_TOOLS_DIR);
    assert.ok(fs.existsSync(path.join(path.dirname(APPARMOR_SETUP_SCRIPT), "../../../sandbox-tools/linux-x64/bwrap")), "the tools sit where the script looks for them");
  });

  it("profiles that one root-owned bwrap only, and holds what it starts to no capabilities", () => {
    const profile = text.slice(text.indexOf("<<'PROFILE_END'"), text.indexOf("\nPROFILE_END"));
    const heads = profile.split("\n").filter((line) => /^\s*profile\s/.test(line));
    assert.deepEqual(heads, [
      `profile openbots-bwrap ${ROOT_TOOLS_DIR}/bwrap flags=(attach_disconnected,mediate_deleted) {`,
      // No path: nothing attaches to it; only bwrap's children get it, stacked.
      "profile openbots-sandboxed flags=(attach_disconnected,mediate_deleted) {",
    ]);
    const sandboxed = profile.slice(profile.indexOf("profile openbots-sandboxed"));
    const bwrap = profile.slice(profile.indexOf("profile openbots-bwrap"), profile.indexOf("profile openbots-sandboxed"));
    assert.match(bwrap, /^\s*allow pix \/\*\* -> &openbots-sandboxed,$/m, "bwrap's children are stacked (allowed under no_new_privs), never moved to a wider profile");
    assert.match(sandboxed, /^\s*audit deny capability,$/m, "as Ubuntu's unprivileged_userns: no capabilities, nested namespaces included");
    assert.match(sandboxed, /^\s*audit deny change_profile,$/m);
    assert.match(sandboxed, /^\s*allow pix \/\*\* -> &openbots-sandboxed,$/m, "and so is everything they start");
    assert.doesNotMatch(sandboxed, /allow capability|allow mount|pivot_root|io_uring/);
    // Line for line Ubuntu 24.04's /etc/apparmor.d/unprivileged_userns (read on the runner), its own
    // name in the self-stack: only the flags differ (attach_disconnected, for a socket bound in).
    const rules = (body) => body.split("\n").map((line) => line.trim()).filter((line) => line.endsWith(",") && !line.startsWith("profile") && !line.startsWith("include"));
    assert.deepEqual(rules(sandboxed.slice(0, sandboxed.indexOf("}"))), [
      "audit deny capability,",
      "audit deny change_profile,",
      "allow network,",
      "allow signal,",
      "allow dbus,",
      "allow file rwlkm /**,",
      "allow unix,",
      "allow mqueue,",
      "allow ptrace,",
      "allow userns,",
      "allow pix /** -> &openbots-sandboxed,",
    ]);
    assert.doesNotMatch(profile, /unconfined/, "an unconfined profile ignores the stacking (runner: nested user namespaces then work)");
  });

  it("--copy-only puts the same checked copies in place, writes no profile and takes out an earlier one; anything else is refused", () => {
    // Run for real, in a folder of the test's own: only the two absolute paths, the root check and the owner are rewritten.
    const at = scratchDir("openbots-copy-only-");
    const [dir, profile, tools] = [path.join(at, "libexec"), path.join(at, "openbots-bwrap"), path.join(at, "pkg", "sandbox-tools", "linux-x64")];
    fs.mkdirSync(tools, { recursive: true });
    const here = path.join(at, "pkg", "src", "control", "apparmor");
    fs.mkdirSync(here, { recursive: true });
    for (const name of ["bwrap", "socat"]) fs.writeFileSync(path.join(tools, name), `${name}\n`);
    const calls = path.join(at, "parser-calls");
    fs.mkdirSync(path.join(at, "fake"));
    fs.writeFileSync(path.join(at, "fake", "apparmor_parser"), `#!/bin/sh\necho "$1" >> ${calls}\n`, { mode: 0o755 });
    const mine = path.join(here, "apparmor-setup.sh");
    const local = text
      .replace(/^DIR=.*$/m, `DIR=${dir}`)
      .replace(/^PROFILE=.*$/m, `PROFILE=${profile}`)
      .replace(/^BWRAP_SHA256=.*$/m, `BWRAP_SHA256=${sha256("bwrap\n")}`)
      .replace(/^SOCAT_SHA256=.*$/m, `SOCAT_SHA256=${sha256("socat\n")}`)
      .replace('[ "$(id -u)" -eq 0 ]', "true")
      .replace('[ "$(uname -s) $(uname -m)" = "Linux x86_64" ]', "true")
      .replaceAll("-o root -g root ", "");
    fs.writeFileSync(mine, local);
    const run = (...args) => spawnSync("sh", [mine, ...args], { encoding: "utf8", env: { PATH: `${path.join(at, "fake")}:/usr/bin:/bin` } });
    fs.writeFileSync(profile, "an earlier step's\n");
    const done = run("--copy-only");
    assert.equal(done.status, 0, done.stderr);
    assert.deepEqual(fs.readdirSync(dir).sort(), ["bwrap", "socat"]);
    assert.equal(fs.readFileSync(path.join(dir, "bwrap"), "utf8"), "bwrap\n");
    assert.equal(fs.statSync(path.join(dir, "bwrap")).mode & 0o777, 0o755);
    assert.equal(fs.existsSync(profile), false, "a profile would hold the copy's commands back");
    assert.equal(fs.readFileSync(calls, "utf8"), "-R\n", "unloaded, and nothing loaded");
    // Other bytes in the package: refused, and what is in place stays.
    fs.writeFileSync(path.join(tools, "bwrap"), "swapped\n");
    const swapped = run("--copy-only");
    assert.equal(swapped.status, 1);
    assert.match(swapped.stderr, /is not OpenBots' pinned bwrap .*: nothing changed/);
    assert.equal(fs.readFileSync(path.join(dir, "bwrap"), "utf8"), "bwrap\n");
    for (const args of [["--copy-only", "--remove"], ["--other"], ["--copy-only", "x"]]) assert.match(run(...args).stderr, /usage: /, args.join(" "));
    assert.equal(run("--remove").status, 0);
    assert.equal(fs.existsSync(dir), false);
    fs.rmSync(at, { recursive: true, force: true });
  });

  it("never turns the restriction off, and refuses to run without root", () => {
    assert.doesNotMatch(text, /sysctl|apparmor_restrict_unprivileged_userns\s*=\s*0|\/proc\/sys/);
    assert.match(text, /\[ "\$\(id -u\)" -eq 0 \] \|\| die/);
    assert.match(text, /--remove/);
  });
});

describe("what setup, status and the tools command say", () => {
  const fix = fixFor(blocked([REFUSED]));
  const support = { ...blocked([REFUSED]), fix };

  it("setup names the one step instead of the distro's packages", () => {
    const line = sandboxSetupLine({ support, release: { ID: "ubuntu" }, has: () => true });
    assert.equal(line, `can't run safely here yet: this computer's AppArmor blocks their sandbox. Run \`sudo sh ${script}\` once (it lets only OpenBots' own sandbox tool through), then \`openbots setup\` again`);
    assert.match(sandboxSetupLine({ support, release: { ID: "ubuntu" }, has: () => true, full: true }), /kernel\.apparmor_restrict_unprivileged_userns is 1; undo: `sudo sh .* --remove`; bwrap \(fails the sandbox trial/);
    // No package of the distro's (Amazon Linux 2): the command that tries again and says what fails, then the guide.
    const guide = "https://github.com/hrishikeshmane/open-bots/blob/main/docs/guide/sandbox-without-root.md";
    const amazon = { support: { ...support, fix: null }, release: { ID: "amzn", VERSION_ID: "2" }, has: () => true };
    assert.equal(sandboxSetupLine(amazon), `can't run safely here yet: run \`openbots tools install\` (if it says they can't run here, see ${guide}), then \`openbots setup\` again`);
    // None for this computer (arm64): only the guide.
    assert.equal(sandboxSetupLine({ ...amazon, prebuilt: false }), `can't run safely here yet: see ${guide}, then \`openbots setup\` again`);
    // Without the rule (Debian, a 22.04): the distro's packages, as before.
    assert.equal(sandboxSetupLine({ support: { ...support, fix: null }, release: { ID: "ubuntu" }, has: () => true }), "can't run safely here yet: run `sudo apt-get install -y bubblewrap socat`, then `openbots setup` again");
  });

  it("a check that ran out of time says so, and that setup again is the step: nothing is missing", () => {
    const slow = { available: false, missing: ["bwrap", "socat"], warnings: [], binaries: {}, toolsBin: null, fix: null };
    const said = "weren't checked in time (this computer may be busy): run `openbots setup` again";
    // The words each trial itself gives when its process runs out of time.
    const once = { attempts: 1, backoffMs: [], failureTtlMs: 0 };
    const late = (command) => ({ status: null, stdout: "", stderr: "", error: Object.assign(new Error(`spawnSync ${command} ETIMEDOUT`), { code: "ETIMEDOUT" }) });
    const dir = scratchDir("openbots-late-trial-");
    const [first, second, third] = ["a", "b", "c"].map((name) => (fs.writeFileSync(path.join(dir, name), name), path.join(dir, name)));
    const bwrap = bwrapTrial(first, { policy: once, runTrial: () => ({ status: null, timedOut: true, stdout: "", stderr: "" }) });
    const runner = bwrapTrial(second, { policy: once, runTrial: (options) => runBwrapTrial(options, { run: () => late("node") }) });
    const socat = socatTrial(third, { run: () => late("/bin/sh") });
    fs.rmSync(dir, { recursive: true, force: true });
    for (const why of [`bwrap: ${bwrap}`, `bwrap: ${runner}`, `socat: ${socat}`, `bwrap: ${bwrap}; socat: ${socat}`]) {
      assert.equal(sandboxSetupLine({ support: slow, why, release: { ID: "ubuntu" }, has: () => true }), said);
      assert.equal(sandboxSetupLine({ support: slow, why, release: { ID: "ubuntu" }, has: () => true, full: true }), `${said} (${why})`);
    }
    // Any other failure keeps its own step.
    assert.match(sandboxSetupLine({ support: slow, why: "bwrap: exit 1", release: { ID: "ubuntu" }, has: () => true }), /apt-get install/);
    assert.match(sandboxSetupLine({ support: slow, why: `bwrap: exit 1; socat: ${socat}`, release: { ID: "ubuntu" }, has: () => true }), /apt-get install/);
    assert.match(sandboxSetupLine({ support: { ...slow, fix }, why: "bwrap: timed out after 5 s" }), /AppArmor blocks their sandbox/);
  });

  it("status leads with the same step", () => {
    const root = scratchDir("openbots-apparmor-status-");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
    const [first] = statusBlockers(layout, { env: {}, platform: "linux", sandbox: support, executorTrouble: () => null, serviceEnv: {} });
    assert.deepEqual(first, { id: "sandbox", text: `the sandbox isn't ready: this computer's AppArmor blocks it. Run \`sudo sh ${script}\` once (it lets only OpenBots' own sandbox tool through), then \`openbots setup\`` });
  });

  it("when Claude Code's own stage is refused inside the sandbox: setup and status say every command would fail and where to read why, never a package or the step", () => {
    const nested = { available: false, missing: [`bwrap (fails the sandbox trial: ${NESTED_USERNS_REFUSED})`], warnings: [], binaries: {}, toolsBin: null, fix: null };
    const line = sandboxSetupLine({ support: nested, why: "bwrap: loopback: Failed RTM_NEWADDR: Operation not permitted", release: { ID: "ubuntu" }, has: () => true });
    assert.equal(line, `can't run here: ${NESTED_USERNS_LINE}`);
    assert.doesNotMatch(line, /apt-get|apparmor-setup|tools install|RTM_NEWADDR/);
    assert.match(NESTED_USERNS_LINE, /troubleshooting\.md#every-command-a-bot-runs-fails$/);
    const root = scratchDir("openbots-nested-status-");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
    const [first] = statusBlockers(layout, { env: {}, platform: "linux", sandbox: nested, executorTrouble: () => null, serviceEnv: {} });
    assert.deepEqual(first, { id: "sandbox", text: `the sandbox isn't ready: every command a Bot runs would fail here. ${NESTED_USERNS_LINE}` });
    // As sandboxSupport sends it: the sandbox on (Claude refuses each command itself), the line a warning.
    const warned = { available: true, missing: [], warnings: [`bwrap (fails the sandbox trial: ${NESTED_USERNS_REFUSED})`], binaries: {}, toolsBin: null, fix: null };
    assert.equal(sandboxSetupLine({ support: warned, release: { ID: "ubuntu" }, has: () => true }), `can't run here: ${NESTED_USERNS_LINE}`);
    assert.deepEqual(statusBlockers(layout, { env: {}, platform: "linux", sandbox: warned, executorTrouble: () => null, serviceEnv: {} })[0], first);
    // bot-kit's readiness reads the launcher's line by these words (readiness/runBlocker.ts NESTED_USERNS_MARK).
    assert.ok(NESTED_USERNS_REFUSED.includes("can't make a user namespace of their own with capabilities"));
    fs.rmSync(root, { recursive: true, force: true });
  });

  const OLD = oldClaudeBwrapProblem("/usr/bin/bwrap", "bubblewrap 0.11.1");
  const NESTED = `bwrap (fails the sandbox trial: /usr/bin/bwrap, which Claude Code runs ahead of OpenBots' own: ${NESTED_USERNS_REFUSED})`;
  const oldSupport = { available: false, missing: [OLD], warnings: [], binaries: {}, toolsBin: null, refusedBwrap: { file: "/usr/bin/bwrap", version: "bubblewrap 0.11.1", recorded: false } };
  const lines = (sandbox) => {
    const root = scratchDir("openbots-old-bwrap-status-");
    const layout = resolveLayout({ dev: false, env: { OPEN_BOTS_HOME: path.join(root, "state") } });
    try {
      return { setup: sandboxSetupLine({ support: sandbox, release: { ID: "ubuntu" }, has: () => true }), status: statusBlockers(layout, { env: {}, platform: "linux", sandbox, executorTrouble: () => null, serviceEnv: {} })[0].text };
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  };

  it("when the bwrap Claude Code runs is a distribution's older than the floor and no step is offered (arm64): setup and status say to update or remove it", () => {
    const { setup, status } = lines({ ...oldSupport, fix: null });
    assert.equal(setup, "can't run safely here yet: /usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0.12.0 or newer, or remove it, then `openbots setup` again");
    assert.equal(status, "Bots can't run commands yet: /usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0.12.0 or newer, or remove it");
    assert.ok(OLD_CLAUDE_BWRAP_MARK === "and Claude Code runs it for the Bots' commands", "bot-kit's readiness reads it by these words");
    // With the AppArmor step to offer (the restriction on), that step comes first, in its own words: after it, its copy runs ahead of the old one.
    const both = lines({ ...oldSupport, missing: [REFUSED, OLD], fix });
    assert.match(both.setup, /this computer's AppArmor blocks their sandbox\. Run `sudo sh /);
    assert.match(both.status, /this computer's AppArmor blocks it\. Run `sudo sh /);
  });

  it("Ubuntu 26.04 with the restriction off (an old bwrap, and its AppArmor profile refuses the stage): setup and status both name the old bwrap and its step, never the refused stage", () => {
    const both = { ...oldSupport, warnings: [NESTED] };
    const step = fixFor(both, { restricted: false });
    for (const offered of [step, null]) {
      const { setup, status } = lines({ ...both, fix: offered });
      for (const text of [setup, status]) {
        assert.match(text, /\/usr\/bin\/bwrap is 0\.11\.1, older than 0\.12\.0/);
        assert.ok(!text.includes(NESTED_USERNS_LINE), text);
        assert.equal(text.includes(`sudo sh ${script} --copy-only`), offered !== null, text);
      }
    }
    // The refused stage is said when it is what is left.
    const left = lines({ ...both, available: true, missing: [], fix: null });
    assert.ok(left.setup.includes(NESTED_USERNS_LINE) && left.status.includes(NESTED_USERNS_LINE));
  });

  it("offers the copy without a profile exactly when an old or unread bwrap is all that is wrong and nothing restricts OpenBots' own", () => {
    const off = { restricted: false };
    assert.deepEqual(fixFor(oldSupport, off), {
      id: "root-copy",
      command: `sudo sh ${script} --copy-only`,
      undo: `sudo sh ${script} --remove`,
      why: "/usr/bin/bwrap is 0.11.1, older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands",
    });
    const unread = { ...oldSupport, missing: [oldClaudeBwrapProblem("/usr/bin/bwrap", null)], refusedBwrap: { file: "/usr/bin/bwrap", version: null, recorded: false } };
    assert.match(fixFor(unread, off).why, /^\/usr\/bin\/bwrap doesn't say its version/);
    // What the copies replace may be wrong too: a missing socat, that bwrap's own trial.
    assert.equal(fixFor({ ...oldSupport, missing: ["socat", OLD, "bwrap (fails the sandbox trial: /usr/bin/bwrap, which Claude Code runs ahead of OpenBots' own: exit 1)"] }, off)?.id, "root-copy");
    // OpenBots' own fails too: a copy of it would as well.
    assert.equal(fixFor({ ...oldSupport, missing: ["bwrap (fails the sandbox trial: user namespaces are unavailable on this computer)", OLD] }, off), null);
    assert.equal(fixFor(oldSupport), null, "the restriction on: never a copy with no profile, AppArmor would refuse it");
    assert.equal(fixFor({ ...oldSupport, missing: [REFUSED, OLD] }).id, "apparmor", "and its own step as before");
    assert.equal(fixFor({ ...oldSupport, refusedBwrap: { ...oldSupport.refusedBwrap, recorded: true } }, off), null, "one the person recorded: `tools install`, without sudo");
    assert.equal(fixFor(oldSupport, { ...off, arch: "arm64" }), null);
    assert.equal(fixFor(oldSupport, { ...off, exists: () => false }), null);
    assert.equal(fixFor({ ...oldSupport, available: true }, off), null);
    assert.match(fixFor(oldSupport, { ...off, rootTools: { dir: null, problems: ["/x/bwrap is not this release's pinned bwrap"] } }).why, /is not this version's: \/x\/bwrap is not this release's pinned bwrap/);
  });

  it("names the script through the install's `current` link, with ~ for the home", () => {
    const home = scratchDir("openbots-apparmor-home-");
    const version = path.join(home, ".openbots", "app", "versions", "1.0.0", "src", "control", "apparmor");
    fs.mkdirSync(version, { recursive: true });
    const real = path.join(version, "apparmor-setup.sh");
    fs.writeFileSync(real, "#!/bin/sh\n");
    fs.symlinkSync(path.join("versions", "1.0.0"), path.join(home, ".openbots", "app", "current"));
    const paths = { toolsDir: path.join(home, ".openbots", "tools") };
    assert.equal(appArmorScriptPath(paths, { script: real, home }), "~/.openbots/app/current/src/control/apparmor/apparmor-setup.sh");
    assert.equal(appArmorScriptPath({ toolsDir: path.join(os.tmpdir(), "elsewhere", "tools") }, { script: real, home: "/nonexistent-home" }), real, "a checkout: its own path");
  });

  it("names the state folder through its variable wherever `status`'s cleaning would rewrite the path, so the command still types", async () => {
    const { redactShared } = await import("../src/logRedact.mjs");
    // Made-up paths: nothing is read from them (no install there, so the script is its own path).
    const state = "/home/openbots-svc-test/openbots";
    const script = `${state}/app/current/src/control/apparmor/apparmor-setup.sh`;
    const paths = { toolsDir: `${state}/tools` };
    const home = "/home/ana-test";
    const shown = appArmorScriptPath(paths, { script, home, env: { OPEN_BOTS_HOME: state } });
    assert.equal(shown, "$OPEN_BOTS_HOME/app/current/src/control/apparmor/apparmor-setup.sh");
    const fix = fixFor(blocked(["bwrap", "socat"]), { script: shown });
    assert.equal(fix.command, 'sudo sh "$OPEN_BOTS_HOME"/app/current/src/control/apparmor/apparmor-setup.sh');
    assert.equal(fix.undo, 'sudo sh "$OPEN_BOTS_HOME"/app/current/src/control/apparmor/apparmor-setup.sh --remove');
    const shared = { homes: [home], hostnames: [] };
    assert.equal(redactShared(fix.command, shared), fix.command, "what status prints is what to type, and names no account");
    // Spelled as the path, the cleaner (never loosened) would hide the account and leave a command nobody can type.
    assert.equal(redactShared(`sudo sh ${script}`, shared), "sudo sh /home/<user>/openbots/app/current/src/control/apparmor/apparmor-setup.sh");
    assert.equal(appArmorScriptPath(paths, { script, home, env: { OPEN_BOTS_DEV_DIR: `${state}/` } }), "$OPEN_BOTS_DEV_DIR/app/current/src/control/apparmor/apparmor-setup.sh", "the dev folder's variable too");
    // Only then: no variable naming that folder, a folder in no home, or the person's own home: as before.
    assert.equal(appArmorScriptPath(paths, { script, home, env: {} }), script);
    assert.equal(appArmorScriptPath(paths, { script, home, env: { OPEN_BOTS_HOME: "/home/openbots-svc-test/other" } }), script);
    // D106: a state folder named `home` inside another path. The cleaning hides `home/app` (it never
    // narrows); the variable spelling survives it whole.
    const d106 = appArmorScriptPath({ toolsDir: "/srv/state/home/tools" }, { script: "/srv/state/home/app/current/src/control/apparmor/apparmor-setup.sh", home, env: { OPEN_BOTS_HOME: "/srv/state/home" } });
    assert.equal(d106, "$OPEN_BOTS_HOME/app/current/src/control/apparmor/apparmor-setup.sh");
    const d106Command = fixFor(blocked(["bwrap"]), { script: d106 }).command;
    assert.equal(redactShared(d106Command, shared), d106Command);
    // The same inside the person's own home (the ubuntu-sandbox proof's shape: ~/work/x/home).
    const inOwn = appArmorScriptPath({ toolsDir: `${home}/work/x/home/tools` }, { script: `${home}/work/x/home/app/current/x.sh`, home, env: { OPEN_BOTS_HOME: `${home}/work/x/home` } });
    assert.equal(inOwn, "$OPEN_BOTS_HOME/app/current/x.sh");
    // No variable names it: the path as it is (status then shows it cleaned: `~/work/x/home/<user>/current/x.sh`).
    assert.equal(appArmorScriptPath({ toolsDir: `${home}/work/x/home/tools` }, { script: `${home}/work/x/home/app/current/x.sh`, home, env: {} }), "~/work/x/home/app/current/x.sh");
    // The person's own home, nothing the cleaning touches: ~ as before, never the variable.
    assert.equal(appArmorScriptPath({ toolsDir: `${home}/.openbots/tools` }, { script: `${home}/.openbots/app/current/x.sh`, home, env: { OPEN_BOTS_HOME: `${home}/.openbots` } }), "~/.openbots/app/current/x.sh");
    assert.equal(appArmorScriptPath({ toolsDir: "/opt/openbots/tools" }, { script: "/opt/openbots/app/current/x.sh", home, env: { OPEN_BOTS_HOME: "/opt/openbots" } }), "/opt/openbots/app/current/x.sh", "a path the cleaning leaves alone");
    // The rest of a variable spelling is quoted when a shell would read it differently; the variable still expands.
    assert.equal(fixFor(blocked(["bwrap"]), { script: "$OPEN_BOTS_HOME/a b's.sh" }).command, `sudo sh "$OPEN_BOTS_HOME"'/a b'\\''s.sh'`);
    assert.equal(fixFor(blocked(["bwrap"]), { script: "/opt/a b.sh" }).command, "sudo sh '/opt/a b.sh'", "a plain path: quoted whole, as before");
  });
});
