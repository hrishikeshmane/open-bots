import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import {
  BOT_TMP_MAX_BYTES,
  botsPath,
  botsSandboxSupport,
  botTmpTooLong,
  bwrapVersionText,
  isPinnedBwrap,
  refusedBwrap,
  UNREAD_BWRAP_MESSAGE,
  bwrapBelowFloor,
  BWRAP_FLAW_MESSAGE,
  BWRAP_MIN_VERSION,
  bwrapVersion,
  botsPathReadAllowed,
  botsPathWriteDenied,
  botsProviderEnvironment,
  homePointers,
  BWRAP_TRIAL_SCRIPT,
  claudeBwrap,
  NESTED_USERNS_REFUSED,
  oldClaudeBwrapProblem,
  bwrapTrial,
  runBwrapTrial,
  checkToolsBin,
  cliSearchPath,
  OWNER_LOGIN_ENV,
  ownerLoginStore,
  SEATBELT_BINARY,
  SEATBELT_TRIAL_SCRIPT,
  seatbeltTrial,
  seatbeltTrialProfile,
  findOnPath,
  ownershipProblem,
  sandboxFix,
  sandboxSupport,
  sandboxToolsBin,
  SOCAT_TRIAL_SCRIPT,
  socatTrial,
  TRIAL_RETRY,
  usableToolsBin,
} from "../src/control/sandbox.mjs";
import { bundledToolsDir } from "../src/prebuiltTools.mjs";
import { evaluateSandboxProbe, SANDBOX_PROBE_COMMAND } from "../src/control/sandboxProbe.mjs";
import { MANAGED_BOTS_ENVIRONMENT } from "../src/control/sandboxProviderEnv.mjs";
import { childrenOf, compareNamespaces, fdLink, namespaceLinks, pickAnswering, processTree, TRIAL_HOLD, TRIAL_READY, trialPipeHolders } from "../src/control/bwrapTrialRunner.mjs";
import { BWRAP_PRINTING_STAND_IN, BWRAP_UNSHARE_STAND_IN, SOCAT_STAND_IN, unshareWorks } from "./sandboxStandIns.mjs";
import { scratchDir } from "./scratch.mjs";

/** The bwrap trial compares namespaces in /proc/<pid>/ns: Linux only (macOS has Seatbelt, tried below). */
/** `true` where this OS keeps it (macOS has no /bin/true). */
const TRUE = fs.existsSync("/bin/true") ? "/bin/true" : "/usr/bin/true";
const PROC_NS = fs.existsSync("/proc/self/ns") ? false : "Linux only: the bwrap trial reads /proc/<pid>/ns";

const SCRIPT = "#!/bin/sh\nexit 0\n";
function executable(file, text = SCRIPT) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o755);
}
const sha256 = (text) => crypto.createHash("sha256").update(text).digest("hex");

/** A real bwrap and socat to try: OPEN_BOTS_TEST_TOOLS_BIN, the system's, or $OPEN_BOTS_DEV_DIR/tools/bin (named, never found under $HOME). */
function realTools() {
  for (const dir of [process.env.OPEN_BOTS_TEST_TOOLS_BIN, "/usr/bin", process.env.OPEN_BOTS_DEV_DIR && path.join(process.env.OPEN_BOTS_DEV_DIR, "tools", "bin")]) {
    if (!dir) continue;
    const bwrap = findOnPath("bwrap", dir);
    const socat = findOnPath("socat", dir);
    if (bwrap && socat) return { bwrap, socat };
  }
  return null;
}

describe("sandbox tools on the bots PATH", () => {
  let root;
  let tools;
  let manifest;
  let nodeBin;
  let claudeDir;
  let planted;
  // A system dir root owns on every Linux host this runs on.
  const SYSTEM = ["/usr/bin"];
  before(() => {
    root = fs.realpathSync(scratchDir("openbots-sandbox-"));
    tools = path.join(root, "state", "tools", "bin");
    manifest = path.join(root, "state", "tools", "sandbox-tools.json");
    nodeBin = path.join(root, "node", "bin");
    claudeDir = path.join(root, "wrapper", "bin");
    planted = path.join(root, "home", "node_modules", ".bin");
    executable(path.join(nodeBin, "node"));
    executable(path.join(claudeDir, "claude"));
    executable(path.join(planted, "git"));
    executable(path.join(planted, "claude"));
    executable(path.join(root, "home", ".local", "bin", "git"));
  });
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const install = (names = ["bwrap", "socat"], hashes = {}) => {
    fs.rmSync(tools, { recursive: true, force: true });
    for (const name of names) executable(path.join(tools, name));
    fs.writeFileSync(manifest, JSON.stringify({ bin: Object.fromEntries(names.map((name) => [name, { sha256: hashes[name] ?? sha256(SCRIPT) }])) }));
  };
  const serverPath = () => [planted, path.join(root, "home", ".local", "bin"), claudeDir, "/usr/bin"].join(":");

  it("is <state>/tools/bin", () => {
    assert.equal(sandboxToolsBin({ toolsDir: "/s/tools" }), "/s/tools/bin");
    assert.equal(sandboxToolsBin({}), null);
  });

  it("uses tools/bin only when every binary in it matches sandbox-tools.json (fail closed)", () => {
    assert.deepEqual(checkToolsBin(null), { dir: null, problems: [] });
    assert.deepEqual(checkToolsBin(path.join(root, "nowhere")), { dir: null, problems: [] });
    install();
    assert.deepEqual(checkToolsBin(tools), { dir: tools, problems: [] });
    assert.equal(usableToolsBin(tools), tools);
    // A swapped bwrap.
    fs.writeFileSync(path.join(tools, "bwrap"), "#!/bin/sh\necho evil\n");
    assert.match(checkToolsBin(tools).problems.join(), /bwrap sha256 .* is not .* \(sandbox-tools\.json\)/);
    assert.equal(usableToolsBin(tools), null);
    install(["bwrap", "socat"]);
    fs.rmSync(manifest);
    assert.deepEqual(checkToolsBin(tools).problems, ["no sandbox-tools.json to check them against"]);
    install(["bwrap"]);
    executable(path.join(tools, "socat"));
    assert.deepEqual(checkToolsBin(tools).problems, ["socat is not in sandbox-tools.json"]);
    install();
    fs.chmodSync(path.join(tools, "socat"), 0o775);
    assert.match(checkToolsBin(tools).problems.join(), /socat: writable by group or others/);
    install();
    fs.chmodSync(tools, 0o777);
    assert.match(checkToolsBin(tools).problems.join(), /writable by group or others \(mode 777\)/);
    fs.chmodSync(tools, 0o755);
    const link = path.join(root, "link-bin");
    fs.symlinkSync(tools, link);
    assert.deepEqual(checkToolsBin(link).problems, [`${link} is a symlink`]);
  });

  it("checks owners and write bits (root for system dirs, this user for the rest)", () => {
    const stat = (mode, uid) => () => ({ isDirectory: () => true, isFile: () => false, mode, uid });
    assert.equal(ownershipProblem("/x", { owner: "root", stat: stat(0o40755, 0) }), null);
    assert.match(ownershipProblem("/x", { owner: "root", stat: stat(0o40755, 1000) }), /owned by uid 1000, not root/);
    assert.match(ownershipProblem("/x", { owner: "root", stat: stat(0o41777, 0) }), /writable by group or others/);
    assert.equal(ownershipProblem("/x", { owner: "user", uid: 1000, stat: stat(0o40755, 1000) }), null);
    assert.match(ownershipProblem("/x", { owner: "user", uid: 1000, stat: stat(0o40755, 1001) }), /not this user/);
    assert.match(ownershipProblem(path.join(root, "nowhere"), { owner: "user" }), /missing/);
  });

  it("builds the Bots' PATH: tools, root-owned system dirs, node's bin, claude's dir; nothing else from the server's PATH", () => {
    install();
    const built = botsPath({ env: { PATH: serverPath() }, toolsBin: tools, nodeBin, systemDirs: SYSTEM, installDirs: [] });
    assert.deepEqual(built.entries, [
      { dir: tools, kind: "tools" },
      { dir: "/usr/bin", kind: "system" },
      { dir: nodeBin, kind: "node" },
      { dir: claudeDir, kind: "claude" },
    ]);
    assert.equal(built.value, [tools, "/usr/bin", nodeBin, claudeDir].join(":"));
    assert.ok(!built.value.includes(planted) && !built.value.includes(".local"), "npm's node_modules/.bin and user tool dirs are dropped");
    assert.equal(findOnPath("git", built.value), "/usr/bin/git", "a planted git never wins");
    assert.deepEqual(built.problems, []);
    // Without a dedicated $HOME: the PATH, no home pointers; then where the owner's Claude Code login is.
    const owner = { home: "/home/owner", platform: "linux", installDirs: [] };
    const login = { name: "CLAUDE_SECURESTORAGE_CONFIG_DIR", value: "/home/owner/.claude" };
    assert.deepEqual(botsProviderEnvironment({ env: { PATH: serverPath() }, toolsBin: tools, nodeBin, systemDirs: SYSTEM, ...owner }), [{ name: "PATH", value: built.value }, login]);
    // The host's extra environment ($OPEN_BOTS_PROVIDER_ENV), never one of the launcher's own names, nor a loader's or shell startup's (review L2).
    assert.deepEqual(botsProviderEnvironment({ env: { PATH: serverPath(), OPEN_BOTS_PROVIDER_ENV: "WRAPPER_SKIP_SETUP=1, PATH=/evil,HOME=/x,bad name=1,=2,EMPTY=,LD_PRELOAD=/x.so,LD_LIBRARY_PATH=/x,DYLD_INSERT_LIBRARIES=/x,NODE_OPTIONS=--require=/x,BASH_ENV=/x,ENV=/x,CLAUDE_SECURESTORAGE_CONFIG_DIR=/elsewhere" }, toolsBin: tools, nodeBin, systemDirs: SYSTEM, ...owner }), [
      { name: "PATH", value: built.value },
      { name: "WRAPPER_SKIP_SETUP", value: "1" },
      login,
    ]);
    // Write-denied: every non-system dir, and the install prefix above node's and claude's.
    assert.deepEqual(botsPathWriteDenied(built), [tools, nodeBin, path.dirname(nodeBin), claudeDir, path.dirname(claudeDir)]);
    // Read-allowed in the hidden home (RC2-08): node's install prefix only, never claude's (a wrapper's install).
    assert.deepEqual(botsPathReadAllowed(built), [path.dirname(nodeBin)]);
    // The Bots' temp root (RC2-06): TMPDIR and CLAUDE_CODE_TMPDIR, both managed names.
    const withTmp = botsProviderEnvironment({ env: { PATH: serverPath() }, toolsBin: tools, nodeBin, systemDirs: SYSTEM, botTmp: "/state/bot-tmp", ...owner });
    assert.deepEqual(withTmp.filter((entry) => entry.name.endsWith("TMPDIR")), [
      { name: "TMPDIR", value: "/state/bot-tmp" },
      { name: "CLAUDE_CODE_TMPDIR", value: "/state/bot-tmp" },
    ]);
    for (const entry of withTmp) assert.ok(MANAGED_BOTS_ENVIRONMENT.includes(entry.name), entry.name);
    // Resolved, never through a symlinked spelling (a sandboxed command's cwd file could not be made there: verify:bots-offline (a)).
    const realTmp = scratchDir("openbots-tmp-real-");
    const linkTmp = `${realTmp}-link`;
    fs.symlinkSync(realTmp, linkTmp);
    try {
      const viaLink = botsProviderEnvironment({ env: { PATH: "" }, botTmp: path.join(linkTmp, "bot-tmp") });
      assert.deepEqual(viaLink.filter((entry) => entry.name.endsWith("TMPDIR")), [
        { name: "TMPDIR", value: path.join(fs.realpathSync(realTmp), "bot-tmp") },
        { name: "CLAUDE_CODE_TMPDIR", value: path.join(fs.realpathSync(realTmp), "bot-tmp") },
      ]);
    } finally {
      fs.rmSync(linkTmp, { force: true });
      fs.rmSync(realTmp, { recursive: true, force: true });
    }
  });

  it("leaves off a user dir others can write, and reports a missing claude", () => {
    fs.chmodSync(claudeDir, 0o777);
    const loose = botsPath({ env: { PATH: serverPath() }, toolsBin: null, nodeBin, systemDirs: SYSTEM, installDirs: [] });
    assert.deepEqual(loose.entries.map((entry) => entry.kind), ["system", "node"]);
    assert.match(loose.problems.join(), /claude dir .* left off the Bots' PATH: writable by group or others/);
    fs.chmodSync(claudeDir, 0o755);
    const none = botsPath({ env: { PATH: planted }, toolsBin: null, nodeBin, systemDirs: SYSTEM, installDirs: [] });
    assert.match(none.problems.join(), /no `claude` on the server's PATH/, "a claude only in node_modules/.bin does not count");
  });

  it("finds a claude installed after the server's PATH was read in the installers' dirs, and write-denies that dir alone", () => {
    const home = path.join(root, "later");
    const installed = path.join(home, ".local", "bin");
    const before = botsPath({ env: { PATH: "/usr/bin" }, toolsBin: null, nodeBin, systemDirs: SYSTEM, home, installDirs: [".local/bin"] });
    assert.deepEqual(before.entries.map((entry) => entry.kind), ["system", "node"]);
    assert.match(before.problems.join(), /no `claude` on the server's PATH or in the usual install dirs/);
    executable(path.join(installed, "claude"));
    executable(path.join(installed, "other-tool"));
    const after = botsPath({ env: { PATH: "/usr/bin" }, toolsBin: null, nodeBin, systemDirs: SYSTEM, home, installDirs: [".local/bin"] });
    assert.deepEqual(after.entries.at(-1), { dir: installed, kind: "claude" });
    assert.deepEqual(after.problems, []);
    assert.deepEqual(botsPathWriteDenied(after).slice(-2), [installed, path.dirname(installed)]);
    // The server's own PATH still comes first: its claude wins over an installer's.
    assert.deepEqual(botsPath({ env: { PATH: claudeDir }, toolsBin: null, nodeBin, systemDirs: SYSTEM, home, installDirs: [".local/bin"] }).entries.at(-1), { dir: claudeDir, kind: "claude" });
    assert.equal(cliSearchPath("/a:/b", "/h", [".local/bin", "/opt/homebrew/bin"]), "/a:/b:/h/.local/bin:/opt/homebrew/bin");
  });

  it("finds the binaries Claude would find, requires a bwrap that sandboxes and a socat that relays, and fails closed on changed tools", () => {
    install();
    const env = { PATH: serverPath() };
    const asked = [];
    const record = (answer) => (file, options) => (asked.push([path.basename(file), options.sha256]), answer);
    // No real system dir here: a /usr/bin/bwrap of this host would be tried too (the next test).
    const versionOf = () => "bubblewrap 0.13.1";
    const ok = sandboxSupport({ platform: "linux", env, toolsBin: tools, nodeBin, systemDirs: [], versionOf, trial: record(null), relayTrial: record(null) });
    assert.deepEqual(ok, { available: true, missing: [], binaries: { bwrap: path.join(tools, "bwrap"), socat: path.join(tools, "socat") }, toolsBin: tools, warnings: [] });
    assert.deepEqual(asked, [["bwrap", sha256(SCRIPT)], ["socat", sha256(SCRIPT)]], "each trial gets the hash sandbox-tools.json records");
    const broken = sandboxSupport({ platform: "linux", env, toolsBin: tools, nodeBin, systemDirs: [], versionOf, trial: () => "setting up uid map: Permission denied", relayTrial: () => null });
    assert.deepEqual(broken.missing, ["bwrap (fails the sandbox trial: setting up uid map: Permission denied)"]);
    const noRelay = sandboxSupport({ platform: "linux", env, toolsBin: tools, nodeBin, systemDirs: [], versionOf, trial: () => null, relayTrial: () => "nothing arrived" });
    assert.deepEqual(noRelay.missing, ["socat (fails the relay trial: nothing arrived)"]);
    install(["bwrap", "socat"], { bwrap: "0".repeat(64) });
    const changed = sandboxSupport({ platform: "linux", env, toolsBin: tools, nodeBin, systemDirs: [], versionOf, trial: () => null, relayTrial: () => null });
    assert.equal(changed.available, false);
    assert.match(changed.missing[0], /^sandbox tools changed: bwrap sha256/);
    const none = sandboxSupport({ platform: "linux", env: { PATH: "/nonexistent" }, toolsBin: null, nodeBin: null, systemDirs: [], versionOf, trial: () => null, relayTrial: () => null });
    assert.deepEqual(none.missing, ["bwrap", "socat"]);
    assert.deepEqual(sandboxSupport({ platform: "darwin", env, macTrial: () => null }), { available: true, missing: [], warnings: [], binaries: { "sandbox-exec": SEATBELT_BINARY }, toolsBin: null });
    assert.deepEqual(sandboxSupport({ platform: "darwin", env, macTrial: () => "sandbox_apply: Operation not permitted" }).missing, ["sandbox-exec (fails the sandbox trial: sandbox_apply: Operation not permitted)"]);
    assert.equal(sandboxSupport({ platform: "win32", env }).available, false);
  });

  it("also tries the bwrap in a root-owned folder that Claude Code runs ahead of OpenBots' own, and fails closed when it can't sandbox a Bot's commands", () => {
    install();
    // A folder taken as root's (as /usr/bin is), after the tools dir on the Bots' PATH.
    const sys = path.join(root, "sys-bin");
    for (const name of ["bwrap", "socat"]) executable(path.join(sys, name));
    const ownership = (dir, options) => (dir === sys && options.owner === "root" ? null : ownershipProblem(dir, options));
    const env = { PATH: serverPath() };
    const asked = [];
    const trial = (answers) => (file, options) => (asked.push([file, options.sha256]), answers[file] ?? null);
    const base = { platform: "linux", env, toolsBin: tools, nodeBin, systemDirs: [sys], ownership, relayTrial: () => null, versionOf: () => "bubblewrap 0.11.1" };
    const current = { ...base, versionOf: () => "bubblewrap 0.13.1" };
    const built = botsPath({ env, toolsBin: tools, nodeBin, systemDirs: [sys], ownership });
    assert.deepEqual(built.entries.slice(0, 2), [{ dir: tools, kind: "tools" }, { dir: sys, kind: "system" }]);
    assert.equal(claudeBwrap(built), path.join(sys, "bwrap"), "the first bwrap in a root-owned folder");
    assert.equal(claudeBwrap(botsPath({ env, toolsBin: tools, nodeBin, systemDirs: [] })), null, "none: Claude runs the first one on the PATH");

    const works = sandboxSupport({ ...base, trial: trial({}) });
    assert.deepEqual([works.binaries.bwrap, works.claudeBwrap], [path.join(tools, "bwrap"), path.join(sys, "bwrap")]);
    assert.deepEqual(asked, [[path.join(tools, "bwrap"), sha256(SCRIPT)], [path.join(sys, "bwrap"), null]], "both are tried, the system's with no recorded hash");

    // Ubuntu 26.04: /usr/bin/bwrap under its own AppArmor profile, whose commands get no capabilities.
    // Claude refuses every command itself there, so it is a warning: the Bots still answer and use their apps.
    const refused = sandboxSupport({ ...current, trial: trial({ [path.join(sys, "bwrap")]: NESTED_USERNS_REFUSED }) });
    assert.deepEqual([refused.available, refused.missing], [true, []]);
    assert.ok(refused.warnings.includes(`bwrap (fails the sandbox trial: ${path.join(sys, "bwrap")}, which Claude Code runs ahead of OpenBots' own: ${NESTED_USERNS_REFUSED})`), refused.warnings.join("\n"));
    // Any other failure of that bwrap still makes the sandbox unavailable.
    const broken = sandboxSupport({ ...current, trial: trial({ [path.join(sys, "bwrap")]: "a write under the read-only root succeeded from inside it: no mount isolation" }) });
    assert.deepEqual([broken.available, broken.missing], [false, [`bwrap (fails the sandbox trial: ${path.join(sys, "bwrap")}, which Claude Code runs ahead of OpenBots' own: a write under the read-only root succeeded from inside it: no mount isolation)`]]);
    assert.equal(sandboxFix(refused, { platform: "linux", arch: "x64", restricted: true, pins: { x64: {} }, exists: () => true, rootTools: { dir: null, problems: [] } }), null, "the AppArmor step does not fix it: not offered");

    // Older than the floor: Claude Code would run it for the Bots' commands, so the sandbox is not offered.
    assert.equal(works.available, false);
    assert.deepEqual(works.missing, [oldClaudeBwrapProblem(path.join(sys, "bwrap"), "bubblewrap 0.11.1")]);
    assert.match(works.missing[0], /sys-bin\/bwrap is 0\.11\.1, older than 0\.12\.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0\.12\.0 or newer, or remove it\)$/);
    const newer = sandboxSupport({ ...base, trial: () => null, versionOf: () => "bubblewrap 0.13.1" });
    assert.deepEqual([newer.available, newer.warnings], [true, []]);

    // The same binary first and in a root-owned folder (the AppArmor step's, or no tools of OpenBots'): tried once.
    asked.length = 0;
    const alone = sandboxSupport({ ...current, toolsBin: null, trial: trial({}) });
    assert.deepEqual([alone.available, alone.binaries.bwrap, "claudeBwrap" in alone, asked.length], [true, path.join(sys, "bwrap"), false, 1]);
    fs.rmSync(sys, { recursive: true, force: true });
  });

  it("reads bubblewrap's version, and puts the floor at 0.12.0 (CVE-2026-87766)", () => {
    assert.deepEqual(bwrapVersion("bubblewrap 0.11.0"), [0, 11, 0]);
    assert.deepEqual(bwrapVersion("bubblewrap 0.13"), [0, 13, 0]);
    assert.equal(bwrapVersion("socat version 1.8"), null);
    assert.deepEqual(BWRAP_MIN_VERSION, [0, 12, 0]);
    for (const [text, below] of [["bubblewrap 0.11.2", true], ["bubblewrap 0.8.0", true], ["bubblewrap 0.12.0", false], ["bubblewrap 0.13.1", false], ["bubblewrap 1.0.0", false], [null, null], ["?", null]]) assert.equal(bwrapBelowFloor(text), below, String(text));
  });

  it("keeps a recorded bwrap older than 0.12.0 off the Bots' PATH: Bots don't start on it, unless this computer's own bwrap is new enough", () => {
    const writeTools = (version) => {
      fs.rmSync(tools, { recursive: true, force: true });
      for (const name of ["bwrap", "socat"]) executable(path.join(tools, name));
      fs.writeFileSync(manifest, JSON.stringify({ bin: { bwrap: { sha256: sha256(SCRIPT), version }, socat: { sha256: sha256(SCRIPT), version: "socat version 1.8.1.3" } } }));
    };
    writeTools("bubblewrap 0.11.0");
    const checked = checkToolsBin(tools);
    assert.equal(checked.dir, null);
    assert.equal(checked.outdated, `${BWRAP_FLAW_MESSAGE} (bwrap 0.11.0 is older than 0.12.0, which fixed CVE-2026-87766)`);
    assert.deepEqual(checked.problems, [checked.outdated]);
    assert.equal(botsPath({ env: { PATH: claudeDir }, toolsBin: tools, nodeBin, systemDirs: [] }).entries.some((entry) => entry.kind === "tools"), false);

    // Nothing else on the PATH: refused, saying so.
    const pass = () => null;
    const alone = sandboxSupport({ platform: "linux", env: { PATH: claudeDir }, toolsBin: tools, nodeBin, systemDirs: [], trial: pass, relayTrial: pass, versionOf: () => null });
    assert.equal(alone.available, false);
    assert.equal(alone.missing[0], checked.outdated);

    // A bwrap and socat of this computer's own (here beside claude) that are 0.12.0 or newer: used, with a warning.
    const own = path.join(root, "host-bin");
    for (const name of ["claude", "bwrap", "socat"]) executable(path.join(own, name));
    const newer = sandboxSupport({ platform: "linux", env: { PATH: own }, toolsBin: tools, nodeBin, systemDirs: [], trial: pass, relayTrial: pass, versionOf: () => "bubblewrap 0.13.1" });
    assert.equal(newer.available, true, newer.missing.join("; "));
    assert.equal(newer.binaries.bwrap, path.join(own, "bwrap"));
    assert.equal(newer.toolsBin, null);
    assert.match(newer.warnings[0], /^Your sandbox tool has a known flaw; run `openbots tools install` .*; meanwhile the Bots use this computer's own .*bwrap \(bubblewrap 0\.13\.1\)$/);
    // ... but not one that is old too.
    const older = sandboxSupport({ platform: "linux", env: { PATH: own }, toolsBin: tools, nodeBin, systemDirs: [], trial: pass, relayTrial: pass, versionOf: () => "bubblewrap 0.9.0" });
    assert.equal(older.available, false);
    assert.equal(older.missing[0], checked.outdated);

    // No recorded tools and an old bwrap of this computer's: Claude Code would run it, so the sandbox is not offered.
    fs.rmSync(tools, { recursive: true, force: true });
    const distro = sandboxSupport({ platform: "linux", env: { PATH: own }, toolsBin: tools, nodeBin, systemDirs: [], trial: pass, relayTrial: pass, versionOf: () => "bubblewrap 0.9.0" });
    assert.equal(distro.available, false);
    assert.deepEqual(distro.missing, [oldClaudeBwrapProblem(path.join(own, "bwrap"), "bubblewrap 0.9.0")]);

    // 0.12.0 or newer recorded: used as before, no warning.
    writeTools("bubblewrap 0.13.1");
    assert.deepEqual(checkToolsBin(tools), { dir: tools, problems: [] });
    const recorded = sandboxSupport({ platform: "linux", env: { PATH: own }, toolsBin: tools, nodeBin, systemDirs: [], trial: pass, relayTrial: pass, versionOf: () => assert.fail("a recorded bwrap is judged by its recorded version") });
    assert.deepEqual([recorded.available, recorded.warnings, recorded.binaries.bwrap], [true, [], path.join(tools, "bwrap")]);
    install();
  });

  it("refuses a bwrap that doesn't say its version, wherever Claude Code would run it from, and knows OpenBots' own pinned build by its hash alone", () => {
    install();
    const pass = () => null;
    const sys = path.join(root, "unread-bin");
    for (const name of ["bwrap", "socat"]) executable(path.join(sys, name));
    const ownership = (dir, options) => (dir === sys && options.owner === "root" ? null : ownershipProblem(dir, options));
    const env = { PATH: serverPath() };
    const base = { platform: "linux", env, nodeBin, trial: pass, relayTrial: pass, versionOf: () => null, ownership };
    // The distribution's, ahead of OpenBots' own (Claude Code 2.1.352): it passes its trial, and still.
    const distro = sandboxSupport({ ...base, toolsBin: null, systemDirs: [sys] });
    assert.equal(distro.available, false);
    assert.deepEqual(distro.refusedBwrap, { file: path.join(sys, "bwrap"), version: null, recorded: false });
    assert.deepEqual(distro.missing, [`bwrap (${path.join(sys, "bwrap")} doesn't say its version, so it can't be told from one older than 0.12.0, which fixed CVE-2026-87766, and Claude Code runs it for the Bots' commands ahead of OpenBots' own build: update this computer's bubblewrap package to 0.12.0 or newer, or remove it)`]);
    // One the person recorded, with no version kept beside its hash: `tools install` replaces it.
    const recorded = sandboxSupport({ ...base, toolsBin: tools, systemDirs: [] });
    assert.deepEqual([recorded.available, recorded.missing, recorded.refusedBwrap.recorded], [false, [UNREAD_BWRAP_MESSAGE], true]);
    // OpenBots' own pinned bytes, in the tools dir and in the root-owned folder: never asked, never refused.
    const pins = { [process.arch]: { tools: { bwrap: { sha256: sha256(SCRIPT) }, socat: { sha256: sha256(SCRIPT) } } } };
    const never = () => assert.fail("the pinned build is known by its hash");
    const inTools = sandboxSupport({ ...base, toolsBin: tools, systemDirs: [], pins, versionOf: never });
    assert.deepEqual([inTools.available, inTools.missing, "refusedBwrap" in inTools], [true, [], false]);
    const inRoot = sandboxSupport({ ...base, toolsBin: null, systemDirs: [], pins, rootTools: { dir: sys, owner: "user", pins }, versionOf: never });
    assert.deepEqual([inRoot.available, inRoot.missing, inRoot.binaries.bwrap], [true, [], path.join(sys, "bwrap")]);
    // Other bytes are not it, though they sit in the same place.
    assert.equal(isPinnedBwrap(path.join(sys, "bwrap"), { pins }), true);
    fs.appendFileSync(path.join(sys, "bwrap"), "# changed\n");
    assert.equal(isPinnedBwrap(path.join(sys, "bwrap"), { pins }), false);
    assert.equal(isPinnedBwrap(path.join(sys, "absent"), { pins }), false);
    fs.rmSync(sys, { recursive: true, force: true });
  });

  it("knows the pinned bwrap this package carries by its real pin", { skip: process.platform === "linux" && process.arch === "x64" ? false : "OpenBots' pinned tools are Linux x64 builds" }, () => {
    const carried = path.join(bundledToolsDir(), "bwrap");
    assert.equal(isPinnedBwrap(carried), true);
    assert.equal(refusedBwrap(carried, { versionOf: () => assert.fail("never asked") }), null);
  });

  it("asks a bwrap for its version again a minute after it said none", () => {
    const file = path.join(root, "shy", "bwrap");
    executable(file);
    let at = 0;
    let says = "";
    const run = () => ({ stdout: says, stderr: "" });
    const ask = () => bwrapVersionText(file, { run, now: () => at });
    assert.equal(ask(), null);
    says = "bubblewrap 0.13.1\n";
    assert.equal(ask(), null, "not on every look");
    at = TRIAL_RETRY.failureTtlMs;
    assert.equal(ask(), "bubblewrap 0.13.1");
    says = "";
    at *= 10;
    assert.equal(ask(), "bubblewrap 0.13.1", "a version that was read stays");
  });

  it("skips empty PATH entries and non-files when looking up a binary", () => {
    fs.mkdirSync(path.join(root, "dirs", "socat"), { recursive: true });
    assert.equal(findOnPath("socat", `::${path.join(root, "dirs")}`), null);
  });
  it("tries bwrap once per binary, with --ro-bind / / under the other mounts, and reports why it fails", { skip: PROC_NS }, () => {
    const file = path.join(root, "trial", "bwrap");
    executable(file);
    let calls = 0;
    const runTrial = ({ file: command, args, own }) => {
      calls += 1;
      assert.equal(command, file);
      assert.deepEqual(Object.keys(own), ["pid", "mnt", "net", "user"], "the launcher's own namespace links go to the runner");
      assert.ok(Object.values(own).every((link) => /^[a-z]+:\[\d+\]$/.test(link)), JSON.stringify(own));
      // The root first: --dev, --proc and --tmpfs sit on top of it (after it, / would cover them).
      assert.deepEqual(args.slice(0, 10), ["--unshare-all", "--die-with-parent", "--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs"]);
      assert.deepEqual(args.slice(11, 16), ["--", "/bin/sh", "-c", BWRAP_TRIAL_SCRIPT, "sh"]);
      assert.doesNotMatch(BWRAP_TRIAL_SCRIPT, /\/dev\/null/, "no answer can come from a /dev the sandbox did not mount");
      assert.match(BWRAP_TRIAL_SCRIPT, /openbots-sandbox-ready[\s\S]*read -r _/, "it waits after its answers, for the host's look");
      return { status: 1, stderr: "bwrap: No permissions to creating new namespace\n", ns: null };
    };
    let clock = 1_000_000;
    const waits = [];
    const timing = { now: () => clock, sleep: (ms) => waits.push(ms) };
    assert.equal(bwrapTrial(file, { runTrial, ...timing }), "bwrap: No permissions to creating new namespace");
    assert.ok(TRIAL_RETRY.attempts > 1 && TRIAL_RETRY.backoffMs.length === TRIAL_RETRY.attempts - 1, "a wait before each try again");
    assert.deepEqual([calls, waits], [TRIAL_RETRY.attempts, [...TRIAL_RETRY.backoffMs]], "a failed run is tried again, after short waits");
    assert.equal(bwrapTrial(file, { runTrial, ...timing }), "bwrap: No permissions to creating new namespace");
    assert.equal(calls, TRIAL_RETRY.attempts, "a failure is cached briefly");
    clock += TRIAL_RETRY.failureTtlMs;
    assert.equal(bwrapTrial(file, { runTrial, ...timing }), "bwrap: No permissions to creating new namespace");
    assert.equal(calls, 2 * TRIAL_RETRY.attempts, "and tried again once it is that old");
    fs.writeFileSync(file, "#!/bin/sh\nexit 0\n# changed\n", { mode: 0o755 });
    assert.match(bwrapTrial(file, { runTrial: () => ({ status: 0, stdout: "", stderr: "", ns: null }), ...timing }), /nothing ran inside it/, "a replaced binary is tried again");
    assert.match(bwrapTrial(path.join(root, "missing"), { runTrial }), /cannot stat/);
  });

  it("a transient bwrap failure (Can't bind mount) passes on a retry, and the success is cached", { skip: PROC_NS }, () => {
    const file = path.join(root, "trial-flaky", "bwrap");
    executable(file);
    let calls = 0;
    // The first run fails the way bwrap bursts do; the next one answers as a working sandbox would.
    const runTrial = ({ args }) => {
      calls += 1;
      if (calls === 1) return { status: 1, stdout: "", stderr: "bwrap: Can't bind mount / on /: Unable to mount source on destination: Operation not permitted\n", ns: null };
      const [nonce] = args.slice(args.indexOf("--") + 5);
      return {
        status: 0,
        stderr: "",
        ns: { pipes: { stdin: "socket:[11]", stdout: "socket:[12]" }, walked: 3, holders: 2, pid: 4242, depth: 2, same: [], unreadable: [] },
        stdout: `openbots-sandbox-trial ${nonce}\npid 2\nhidden-path-hidden\nbound-path-visible\noutside-write-refused\ntmpfs-write-allowed\nopenbots-sandbox-ready\n`,
      };
    };
    const waits = [];
    assert.equal(bwrapTrial(file, { runTrial, tmpdir: scratchDir("/tmp/obt-"), sleep: (ms) => waits.push(ms) }), null);
    assert.deepEqual([calls, waits], [2, [TRIAL_RETRY.backoffMs[0]]], "one retry, after a short wait");
    assert.equal(bwrapTrial(file, { runTrial }), null);
    assert.equal(calls, 2, "the success is cached");
  });

  it("passes only a bwrap whose command printed the nonce from a PID namespace, hid the tmpfs path, kept the bound one, and wrote only in its tmpfs", { skip: PROC_NS }, () => {
    /**
     * A runner that answers as a sandbox would: `change` applied to the printed lines, `effect` on the
     * host, `ns` as the host's look at the process (default: namespaces of its own).
     */
    const answering = (change = (lines) => lines, effect = () => {}, ns = { pipes: { stdin: "socket:[11]", stdout: "socket:[12]" }, walked: 3, holders: 2, pid: 4242, depth: 2, same: [], unreadable: [] }) => ({ args }) => {
      const [nonce, marker, outside, visible, tmpfsFile] = args.slice(args.indexOf("--") + 5);
      assert.ok(fs.existsSync(marker) && fs.existsSync(visible) && fs.existsSync(path.dirname(outside)), "the trial's files exist on the host");
      effect({ outside, tmpfsFile });
      return { status: 0, stderr: "", ns, stdout: `${change([`openbots-sandbox-trial ${nonce}`, "pid 2", "hidden-path-hidden", "bound-path-visible", "outside-write-refused", "tmpfs-write-allowed", "openbots-sandbox-ready"]).join("\n")}\n` };
    };
    const tmpdir = scratchDir("/tmp/obt-");
    let n = 0;
    const fresh = () => {
      const file = path.join(root, "judge", `bwrap-${(n += 1)}`);
      executable(file);
      return file;
    };
    const swap = (from, to) => (lines) => lines.map((line) => (line === from ? to : line));
    assert.equal(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering() }), null);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(() => []) }), /exited 0 but nothing ran inside it \(the trial command printed nothing\): not a working bubblewrap/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering((lines) => ["openbots-sandbox-trial 0000", ...lines.slice(1)]) }), /printed something else/, "an old or fixed nonce");
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(swap("pid 2", "pid 4242")) }), /ran as pid 4242: no PID namespace/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(swap("hidden-path-hidden", "hidden-path-visible")) }), /readable inside it: no mount isolation/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(swap("bound-path-visible", "bound-path-missing")) }), /could not see a file the sandbox binds/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(swap("outside-write-refused", "outside-write-allowed")) }), /under the read-only root succeeded/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(swap("tmpfs-write-allowed", "tmpfs-write-refused")) }), /could not write in its own tmpfs/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, ({ outside }) => fs.writeFileSync(outside, "x")) }), /under the read-only root succeeded/, "what reached the host counts, whatever it printed");
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, ({ tmpfsFile }) => fs.writeFileSync(tmpfsFile, "x")) }), /tmpfs reached the host/);
    // Claude Code's sandbox makes a capable user namespace inside bwrap for every command: refused there, every command fails.
    const withNested = (answer) => (lines) => [...lines.slice(0, -1), answer, lines.at(-1)];
    let tries = 0;
    const counted = (inner) => (input) => ((tries += 1), inner(input));
    const slept = [];
    assert.equal(bwrapTrial(fresh(), { tmpdir, sleep: (ms) => slept.push(ms), runTrial: counted(answering(withNested("nested-userns-refused"))) }), NESTED_USERNS_REFUSED);
    assert.deepEqual([tries, slept], [1, []], "a lasting answer: not tried again in a row (each try holds the launcher's thread)");
    assert.equal(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(withNested("nested-userns-works")) }), null);
    assert.equal(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(withNested("nested-userns-unknown")) }), null, "no unshare to ask with: not judged");
    assert.equal(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(withNested("nested-userns-unavailable")) }), null, "no user namespace can be made at all: Claude's stage goes on without one");
    assert.doesNotMatch(NESTED_USERNS_REFUSED, /uid map: Permission denied|RTM_NEWADDR|Operation not permitted|Permission denied|user namespaces are unavailable/i, "never read as the AppArmor step's case");
    // What the host saw, whatever was printed: the process that answered must be in namespaces of its own.
    const all = ["pid", "mnt", "net", "user"];
    const seen = (over) => ({ ...{ pipes: { stdin: "socket:[11]", stdout: "socket:[12]" }, walked: 3, holders: 2, pid: 4242, depth: 2, same: [], unreadable: [] }, ...over });
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ pid: 77, depth: 0, same: all })) }), /^the process that answered \(pid 77\) is in the launcher's own pid, mnt, net and user namespaces, seen from the host \(it ran unsandboxed, or only printed the answers\): not sandboxed$/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ pid: 78, same: ["net"] })) }), /is in the launcher's own net namespace, seen from the host: not sandboxed/, "one shared namespace is enough to fail");
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ pid: 79, unreadable: ["pid", "user"] })) }), /could not read the pid and user namespaces of the process that answered \(pid 79/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, null) }), /never got to the host's check \(no ready line/);
    // Only the user namespace shared (a setuid bwrap): said as what it is.
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ pid: 80, same: ["user"] })) }), /^the process that answered \(pid 80\) has pid, mount and network namespaces of its own but not a user namespace: user namespaces are unavailable on this computer, and the Bots' sandbox needs them$/);
    // The process judged must hold the trial's own stdin and stdout.
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ holders: 0, pid: null, walked: 4 })) }), /no process under it held the trial's stdin and stdout when the host looked \(4 looked at; a child with other stdio does not count\)/);
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: answering(undefined, undefined, seen({ pipes: { stdin: null, stdout: "socket:[12]" } })) }), /could not see the trial's stdin and stdout/);
    // Too much output, and a runner whose answer is not JSON.
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: () => ({ overflow: true, status: null, signal: "SIGKILL", stdout: "y\n".repeat(10), stderr: "", ns: null }) }), /printed more than 64 KiB, and was stopped/);
    const garbled = (input) => runBwrapTrial(input, { run: () => ({ status: 1, stdout: "not json", stderr: "SyntaxError: boom\n" }) });
    assert.match(bwrapTrial(fresh(), { tmpdir, sleep: () => {}, runTrial: garbled }), /^the trial runner failed: SyntaxError: boom$/);
    // Without its own namespace links the launcher has nothing to compare with: said so, nothing run.
    let ranWithout = false;
    assert.match(
      bwrapTrial(fresh(), { tmpdir, sleep: () => {}, ownNamespaces: () => ({ pid: null, mnt: "mnt:[1]", net: null, user: "user:[2]" }), runTrial: () => ((ranWithout = true), { status: 0 }) }),
      /^the launcher can't read its own pid and net namespaces \(\/proc\/self\/ns\), so it can't check the sandbox from outside$/,
    );
    assert.equal(ranWithout, false);
    // A recorded binary whose bytes changed is never run.
    let ran = false;
    assert.match(bwrapTrial(fresh(), { tmpdir, sha256: "0".repeat(64), runTrial: () => ((ran = true), { status: 0 }) }), /is not 000000000000… \(sandbox-tools\.json\): not running it/);
    assert.equal(ran, false);
    assert.deepEqual(fs.readdirSync(tmpdir), [], "every trial dir is removed");
    fs.rmdirSync(tmpdir);
  });

  it("the trial's command asks for a user namespace, then for its capabilities, as Claude Code's seccomp stage needs", () => {
    // Its four answers, from an `unshare` that makes namespaces (-U) and grants their capabilities (-Ur) or not.
    const answer = (fake) => {
      const bin = path.join(root, "unshare-fakes", String((n += 1)));
      if (fake !== null) executable(path.join(bin, "unshare"), fake);
      const out = spawnSync("/bin/sh", ["-c", BWRAP_TRIAL_SCRIPT, "sh", "nonce", "/nonexistent/a", "/nonexistent/b", "/nonexistent/c", "/nonexistent/d"], { env: { PATH: fake === null ? bin : `${bin}:/usr/bin:/bin` }, input: "", encoding: "utf8" });
      return out.stdout.split("\n").filter((line) => line.startsWith("nested-userns-"));
    };
    let n = 0;
    assert.deepEqual(answer('#!/bin/sh\nexit 0\n'), ["nested-userns-works"]);
    assert.deepEqual(answer('#!/bin/sh\n[ "$1" = -U ] && exit 0\nexit 1\n'), ["nested-userns-refused"], "made, but its capabilities refused (AppArmor)");
    assert.deepEqual(answer('#!/bin/sh\nexit 1\n'), ["nested-userns-unavailable"], "none made at all");
    assert.deepEqual(answer(null), ["nested-userns-unknown"], "no unshare");
  });

  it("refuses /bin/true, a bwrap that runs the command without namespaces, and one that only prints the right answers (seen from the host)", { skip: PROC_NS }, () => {
    assert.match(bwrapTrial("/bin/true", { sleep: () => {} }), /^\/bin\/true exited 0 but nothing ran inside it \(the trial command printed nothing\): not a working bubblewrap$/);
    const passthrough = path.join(root, "fakes", "passthrough-bwrap");
    executable(passthrough, '#!/bin/sh\nwhile [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done\nshift\nexec "$@"\n');
    assert.match(bwrapTrial(passthrough, { sleep: () => {} }), /is in the launcher's own pid, mnt, net and user namespaces, seen from the host/);
    const printing = path.join(root, "fakes", "printing-bwrap");
    executable(printing, BWRAP_PRINTING_STAND_IN);
    const tries = [];
    const timed = (input) => {
      const started = Date.now();
      const result = runBwrapTrial(input);
      tries.push(Date.now() - started);
      return result;
    };
    assert.match(bwrapTrial(printing, { runTrial: timed, sleep: () => {} }), /^the process that answered \(pid \d+\) is in the launcher's own pid, mnt, net and user namespaces, seen from the host \(it ran unsandboxed, or only printed the answers\): not sandboxed$/, "every printed answer was right");
    assert.equal(tries.length, 3, "a failure is tried three times");
    assert.ok(tries.every((ms) => ms < 1500), `each try is quick (${tries.join(", ")} ms)`);
  });

  it("passes a stand-in that really unshares (new user, mount, net and pid namespaces)", { skip: unshareWorks() ? false : "no unprivileged user namespaces for unshare here" }, () => {
    const standIn = path.join(root, "fakes", "unshare-bwrap");
    executable(standIn, BWRAP_UNSHARE_STAND_IN);
    assert.equal(bwrapTrial(standIn), null);
  });

  it("judges by a process holding the trial's own stdin and stdout: a namespaced decoy child doesn't count, a later child that holds them does", { skip: unshareWorks() ? false : "no unprivileged user namespaces for unshare here" }, () => {
    const once = { sleep: () => {}, policy: { attempts: 1, backoffMs: [], failureTtlMs: 0 } };
    const skipOptions = 'while [ "$#" -gt 0 ] && [ "$1" != "--" ]; do shift; done; shift';
    const answers = 'printf "openbots-sandbox-trial %s\\npid 2\\nhidden-path-hidden\\nbound-path-visible\\noutside-write-refused\\ntmpfs-write-allowed\\nopenbots-sandbox-ready\\n" "$5"; read -r _ || :';
    // The review's fake: a decoy in four new namespaces (its own stdio), every answer printed from the launcher's.
    const decoy = path.join(root, "fakes", "decoy-bwrap");
    executable(decoy, `#!/bin/sh\n${skipOptions}\nunshare -Urmnpf --mount-proc sleep 3 </dev/null >/dev/null 2>&1 &\n${answers}\n`);
    assert.match(bwrapTrial(decoy, once), /^the process that answered \(pid \d+\) is in the launcher's own pid, mnt, net and user namespaces, seen from the host \(it ran unsandboxed, or only printed the answers\): not sandboxed$/);
    // The same decoy first, then the trial for real in a second child: the walk finds the one with the pipes.
    const later = path.join(root, "fakes", "later-child-bwrap");
    executable(later, `#!/bin/sh\nunshare -Urmnpf --mount-proc sleep 3 </dev/null >/dev/null 2>&1 &\n${BWRAP_UNSHARE_STAND_IN.split("\n").slice(1).join("\n").replace("exec unshare", "unshare")}\n`);
    assert.equal(bwrapTrial(later, once), null);
    assert.equal(spawnSync("pgrep", ["-f", "^sleep 3$", "-P", String(process.pid)]).status, 1, "no decoy left as this process's child");
  });

  it("the runner finds the process that answered and reads its namespaces, and stops a trial that hangs", { skip: PROC_NS }, () => {
    const own = namespaceLinks("self");
    // /bin/sh as the "bwrap": it answers in this process's namespaces, and the runner sees that.
    const shared = runBwrapTrial({ file: "/bin/sh", args: ["-c", `printf "%s\\n" ${TRIAL_READY}; read -r _; echo released`], env: { PATH: "/usr/bin:/bin" }, timeoutMs: 5000, own });
    assert.equal(shared.status, 0, JSON.stringify(shared));
    assert.match(shared.stdout, /released/, "it was let go after the look");
    assert.deepEqual(shared.ns.same, ["pid", "mnt", "net", "user"]);
    assert.deepEqual(shared.ns.unreadable, []);
    assert.deepEqual(compareNamespaces(own, { ...own, net: "net:[1]" }), { same: ["pid", "mnt", "user"], unreadable: [] });
    assert.deepEqual(compareNamespaces(own, { ...own, pid: null }), { same: ["mnt", "net", "user"], unreadable: ["pid"] });
    assert.equal(shared.ns.holders, 1, "the shell itself holds the pipes");
    assert.match(shared.ns.pipes.stdin, /^(socket|pipe):\[\d+\]$/);
    // A "bwrap" that moves the trial's stdin and stdout off fd 0 and 1 the moment it starts (and
    // answers from there): the pipes the walk looks for are still the trial's own, read before it
    // ran, so the process that took them doesn't count, and nothing it put on fd 0 and 1 does either.
    const swapper = path.join(root, "fakes", "swap-stdio");
    executable(swapper, `#!/bin/sh\nexec 4<&0 5>&1 </dev/null >/dev/null\nprintf "%s\\n" ${TRIAL_READY} >&5\nread -r _ <&4\n`);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const swapped = runBwrapTrial({ file: swapper, args: [], env: { PATH: "/usr/bin:/bin" }, timeoutMs: 5000, own });
      assert.equal(swapped.status, 0, JSON.stringify(swapped));
      assert.match(swapped.ns.pipes.stdin, /^(socket|pipe):\[\d+\]$/, "the trial's own stdin, not what the binary put on fd 0");
      assert.match(swapped.ns.pipes.stdout, /^(socket|pipe):\[\d+\]$/);
      assert.equal(swapped.ns.holders, 0, "nothing holds the trial's pipes on fd 0 and 1");
    }
    assert.match(TRIAL_HOLD, /^IFS= read -r _ \|\| exit 125; exec "\$0" "\$@"$/, "bwrap starts only after the look at its stdio (the go on stdin: a `read <&3` would put fd 3 on fd 0 while it waits)");
    // A trial that hangs, with a child of its own: both are killed with its process group, in time.
    const marker = String(process.pid % 100000).padStart(5, "0"); // unique sleep durations to look for afterwards
    const started = Date.now();
    const hung = runBwrapTrial({ file: "/bin/sh", args: ["-c", `sleep 23.${marker} & sleep 31.${marker}`], env: { PATH: "/usr/bin:/bin" }, timeoutMs: 300, own });
    assert.equal(hung.timedOut, true);
    assert.ok(Date.now() - started < 2000, `stopped (${Date.now() - started} ms)`);
    const judged = path.join(root, "fakes", "hang-judged");
    executable(judged);
    assert.equal(bwrapTrial(judged, { sleep: () => {}, runTrial: () => hung }), "timed out after 5 s", "said as a timeout, not ETIMEDOUT");
    assert.equal(spawnSync("pgrep", ["-f", `sleep (23|31)\\.${marker}$`]).status, 1, "nothing of the trial is left running");
    // Output without end: stopped at the cap.
    const flood = runBwrapTrial({ file: "/bin/sh", args: ["-c", "exec yes"], env: { PATH: "/usr/bin:/bin" }, timeoutMs: 5000, own });
    assert.equal(flood.overflow, true);
    assert.ok(flood.stdout.length <= 64 * 1024);
    assert.match(runBwrapTrial({ file: path.join(root, "nowhere"), args: [], env: {}, timeoutMs: 1000, own }).error, /ENOENT/);
    assert.match(runBwrapTrial({}, { run: () => ({ status: null, stdout: "", stderr: "", error: new Error("spawnSync node ETIMEDOUT") }) }).error, /^the trial runner failed: spawnSync node ETIMEDOUT$/);
  });

  it("walks every process under bwrap, from /proc/<pid>/task/*/children or else every process's ppid", () => {
    const proc = scratchDir("openbots-proc-");
    const stat = (pid, ppid) => {
      fs.mkdirSync(path.join(proc, String(pid), "task", String(pid)), { recursive: true });
      fs.writeFileSync(path.join(proc, String(pid), "stat"), `${pid} (sh) S ${ppid} ${pid} ${pid} 0 -1 0`);
    };
    // No children files (a kernel without CONFIG_PROC_CHILDREN): the ppid scan.
    for (const [pid, ppid] of [[100, 1], [101, 100], [102, 100], [103, 1], [104, 101]]) stat(pid, ppid);
    assert.deepEqual(childrenOf(100, { procRoot: proc }).toSorted(), [101, 102]);
    assert.deepEqual(processTree(100, { procRoot: proc }).map((entry) => [entry.pid, entry.depth]).toSorted(), [[100, 0], [101, 1], [102, 1], [104, 2]]);
    // With children files they are what counts.
    fs.writeFileSync(path.join(proc, "100", "task", "100", "children"), "102 ");
    assert.deepEqual(childrenOf(100, { procRoot: proc }), [102]);
    // Pipe holders: only processes whose fd 0 and 1 are the trial's; a namespaced decoy with other stdio is left out.
    const fds = (pid, stdin, stdout, ns) => {
      fs.mkdirSync(path.join(proc, String(pid), "fd"), { recursive: true });
      fs.symlinkSync(stdin, path.join(proc, String(pid), "fd", "0"));
      fs.symlinkSync(stdout, path.join(proc, String(pid), "fd", "1"));
      fs.mkdirSync(path.join(proc, String(pid), "ns"), { recursive: true });
      for (const [name, link] of Object.entries(ns)) fs.symlinkSync(link, path.join(proc, String(pid), "ns", name));
    };
    const host = { pid: "pid:[1]", mnt: "mnt:[2]", net: "net:[3]", user: "user:[4]" };
    const fresh = { pid: "pid:[9]", mnt: "mnt:[8]", net: "net:[7]", user: "user:[6]" };
    fs.writeFileSync(path.join(proc, "100", "task", "100", "children"), "101 102");
    fds(100, "pipe:[50]", "pipe:[51]", host);
    fds(101, "/dev/null", "/dev/null", fresh); // the decoy
    fds(102, "pipe:[50]", "pipe:[51]", host);
    const { walked, holders } = trialPipeHolders(100, { stdin: "pipe:[50]", stdout: "pipe:[51]" }, host, { procRoot: proc });
    assert.equal(walked, 4, "100, its children 101 and 102, and 101's child 104 (found by ppid: 101 has no children file)");
    assert.deepEqual(holders.map((holder) => holder.pid), [100, 102]);
    assert.deepEqual(pickAnswering(holders).same, ["pid", "mnt", "net", "user"]);
    assert.equal(pickAnswering([]), null);
    assert.equal(pickAnswering([{ pid: 1, depth: 0, same: ["pid", "mnt", "net", "user"], unreadable: [] }, { pid: 2, depth: 2, same: [], unreadable: [] }]).pid, 2, "one holder in namespaces of its own is enough");
    assert.equal(pickAnswering([{ pid: 1, depth: 0, same: ["pid", "user"], unreadable: [] }, { pid: 2, depth: 1, same: ["user"], unreadable: [] }]).pid, 2, "else the one sharing the fewest");
    assert.equal(fdLink(100, 0, { procRoot: proc }), "pipe:[50]");
    assert.equal(fdLink(999, 0, { procRoot: proc }), null);
    fs.rmSync(proc, { recursive: true, force: true });
  });

  it("passes only a socat that relays the nonce through a Unix socket, quickly either way", () => {
    const tmpdir = scratchDir("/tmp/obt-");
    const standIn = path.join(root, "fakes", "socat");
    executable(standIn, SOCAT_STAND_IN);
    assert.equal(socatTrial(standIn, { tmpdir }), null, "a relay that works");
    // What must be quick is each try, not the whole call: a failed trial is tried TRIAL_RETRY.attempts
    // times with its backoff (1.3 s) between, which left a fixed 1.5 s bound 200 ms for three runs of
    // the script and failed under load. A try that waited for a listener that never came (the
    // script's 40 × 50 ms loop) takes 2 s or more every time, so the fastest of the tries must stay
    // under half of that; "(nothing arrived)" also says no try ran into the 5 s timeout (that answers
    // ETIMEDOUT instead).
    const listenerWaitMs = Number(/-lt (\d+) \]; do sleep 0\.05/.exec(SOCAT_TRIAL_SCRIPT)?.[1]) * 50;
    assert.equal(listenerWaitMs, 2000, "the script's listener wait this bound is half of");
    const tries = [];
    const timed = (...args) => {
      const started = performance.now();
      try {
        return spawnSync(...args);
      } finally {
        tries.push(performance.now() - started);
      }
    };
    assert.match(socatTrial(TRUE, { tmpdir, run: timed }), new RegExp(`^${TRUE.replaceAll("/", "\\/")} did not pass the trial's bytes through a unix-socket relay \\(nothing arrived\\): not a working socat$`));
    assert.equal(tries.length, TRIAL_RETRY.attempts, "a failed trial is tried again");
    const fastest = Math.min(...tries);
    assert.ok(fastest < listenerWaitMs / 2, `a socat that never listens is told apart without waiting for it (fastest try ${Math.round(fastest)} ms of ${tries.map(Math.round).join(", ")})`);
    const wrong = path.join(root, "fakes", "socat-wrong");
    executable(wrong, SOCAT_STAND_IN.replace('socket.pipe(fs.createWriteStream(args[1].slice("CREATE:".length)))', '(socket.resume(), fs.createWriteStream(args[1].slice("CREATE:".length))).end("other")'));
    assert.match(socatTrial(wrong, { tmpdir }), /5 other byte\(s\) arrived/);
    let ran = false;
    assert.match(socatTrial(standIn, { sha256: "f".repeat(64), run: () => ((ran = true), { status: 0 }) }), /not running it/);
    assert.equal(ran, false);
    assert.deepEqual(fs.readdirSync(tmpdir), [], "every trial dir is removed");
    fs.rmdirSync(tmpdir);
  });

  it("passes the real tools, when this machine has them", { skip: realTools() === null ? "no bwrap and socat here (OPEN_BOTS_TEST_TOOLS_BIN, /usr/bin or $OPEN_BOTS_DEV_DIR/tools/bin)" : false }, () => {
    const { bwrap, socat } = realTools();
    assert.equal(bwrapTrial(bwrap), null, bwrap);
    assert.equal(socatTrial(socat), null, socat);
  });
});

describe("the Seatbelt trial (macOS: what Claude Code runs every sandboxed command through)", () => {
  const once = { attempts: 1, backoffMs: [], failureTtlMs: 0 };
  // Any root-owned file passes the owner check; the fakes below stand in for what it runs.
  const rootFile = "/bin/sh";
  const unsandboxed = (_file, args) => spawnSync("/bin/sh", args.slice(3), { encoding: "utf8" });

  it("hides one folder and makes another read-only, in a profile with real paths", () => {
    assert.equal(seatbeltTrialProfile({ hidden: "/private/x/h", readOnly: "/private/x/r" }), '(version 1)\n(allow default)\n(deny file-read* (subpath "/private/x/h"))\n(deny file-write* (subpath "/private/x/r"))');
    assert.match(seatbeltTrialProfile({ hidden: 'a"b', readOnly: "c\\d" }), /\(subpath "a\\"b"\).*\(subpath "c\\\\d"\)/s);
    assert.match(SEATBELT_TRIAL_SCRIPT, /openbots-sandbox-trial/);
  });

  it("refuses a command that ran unsandboxed, one that only printed the answers, a leak through the writable folder, and a nested sandbox", () => {
    assert.match(seatbeltTrial(rootFile, { run: unsandboxed, policy: once }), /a file the profile hides was readable inside it/);
    const printing = (_file, args) => ({ status: 0, stdout: [`openbots-sandbox-trial ${args[6]}`, "hidden-path-hidden", "bound-path-visible", "outside-write-refused", "inside-write-allowed"].join("\n"), stderr: "" });
    assert.match(seatbeltTrial(rootFile, { run: printing, policy: once }), /the host did not find it/);
    const leaking = (file, args) => {
      const result = printing(file, args);
      fs.writeFileSync(args[10], `${args[6]}\n${fs.readFileSync(args[7], "utf8")}`);
      return result;
    };
    assert.match(seatbeltTrial(rootFile, { run: leaking, policy: once }), /reached the host through a write/);
    const writesOutside = (file, args) => {
      const result = printing(file, args);
      fs.writeFileSync(args[10], `${args[6]}\n`);
      fs.writeFileSync(args[8], "");
      return result;
    };
    assert.match(seatbeltTrial(rootFile, { run: writesOutside, policy: once }), /a write the profile refuses succeeded/);
    const nested = () => ({ status: 65, stdout: "", stderr: "sandbox-exec: sandbox_apply: Operation not permitted\n" });
    assert.match(seatbeltTrial(rootFile, { run: nested, policy: once }), /^Seatbelt can't apply a profile here \(sandbox-exec: sandbox_apply: Operation not permitted\): is OpenBots itself running inside another sandbox\?$/);
    assert.match(seatbeltTrial(rootFile, { run: () => ({ status: 0, stdout: "", stderr: "" }), policy: once }), /nothing ran inside it/);
  });

  it("never runs a sandbox-exec that is not root's", () => {
    const own = path.join(scratchDir("openbots-seatbelt-"), "sandbox-exec");
    fs.writeFileSync(own, "#!/bin/sh\n", { mode: 0o755 });
    let ran = false;
    assert.match(seatbeltTrial(own, { run: () => ((ran = true), { status: 0 }), policy: once }), /owned by uid \d+, not root/);
    assert.equal(ran, false);
  });

  it("on this Mac: passes the system's sandbox-exec, and fails from inside another sandbox", { skip: process.platform !== "darwin" && "macOS only: /usr/bin/sandbox-exec" }, () => {
    assert.equal(seatbeltTrial(SEATBELT_BINARY, { policy: once }), null);
    const script = `import(${JSON.stringify(new URL("../src/control/sandbox.mjs", import.meta.url).href)}).then((m) => console.log(m.seatbeltTrial(m.SEATBELT_BINARY, { policy: { attempts: 1, backoffMs: [], failureTtlMs: 0 } })))`;
    const inside = spawnSync(SEATBELT_BINARY, ["-p", "(version 1)(allow default)", process.execPath, "-e", script], { encoding: "utf8" });
    assert.match(inside.stdout, /is OpenBots itself running inside another sandbox/, inside.stderr);
  });
});

describe("the Bots temp root fits the sandbox's sockets (QA v0.5 bug 12)", () => {
  it("is fine up to 72 bytes, too long past it, in one line that says what to do", () => {
    assert.equal(BOT_TMP_MAX_BYTES, 72);
    const base = fs.realpathSync(os.tmpdir());
    const fits = path.join(base, "x".repeat(BOT_TMP_MAX_BYTES - base.length - 1));
    const linux = { platform: "linux" };
    assert.equal(botTmpTooLong(fits, linux), null);
    const long = `${fits}y`;
    const problem = botTmpTooLong(long, linux);
    assert.match(problem, /is too long for the sandbox's sockets \(73 bytes, at most 72\): give OpenBots a shorter folder \(OPEN_BOTS_HOME\)$/);
    assert.match(botTmpTooLong(long, { dev: true, ...linux }), /\(OPEN_BOTS_DEV_DIR\)$/);
    // Bytes, not characters: two 2-byte letters in a 70-character name fit; three in 70 don't.
    const pad = BOT_TMP_MAX_BYTES - base.length - 1;
    assert.equal(botTmpTooLong(path.join(base, `éé${"x".repeat(pad - 4)}`), linux), null);
    assert.match(botTmpTooLong(path.join(base, `ééé${"x".repeat(pad - 5)}`), linux), /\(73 bytes, at most 72\)/);
    assert.doesNotMatch(problem, /\n/);
    assert.equal(botTmpTooLong("", linux), null);
  });

  it("on macOS, fits Claude's 44 bytes for <temp>/claude-<uid>, else says what to do", () => {
    const mac = { platform: "darwin", uid: 501 };
    assert.equal(botTmpTooLong("/private/tmp/o0123456789", mac), null);
    assert.equal(botTmpTooLong(`/private/tmp/${"x".repeat(44 - "/private/tmp//claude-501".length)}`, mac), null);
    const problem = botTmpTooLong("/Users/hrishikeshmane/.openbots/bot-tmp", mac);
    assert.match(problem, /too long for Claude's sandbox \(50 bytes with claude-501, at most 44\): give OpenBots a shorter folder \(OPEN_BOTS_HOME\)$/);
    assert.equal(botTmpTooLong("/whatever/is/long/enough/for/linux/but/not/for/macOS/really", { platform: "win32" }), null);
  });

  it("makes the Bots' sandbox unavailable on Linux, whatever the tools say", () => {
    const tools = scratchDir("openbots-tmp-len-");
    const paths = { toolsDir: tools, botTmpDir: path.join(tools, "z".repeat(80)), sandboxTrials: { trial: () => null, relayTrial: () => null } };
    const support = botsSandboxSupport(paths, { platform: "linux" });
    assert.equal(support.available, false);
    assert.match(support.missing.at(-1), /too long for the sandbox's sockets/);
    const mac = botsSandboxSupport({ ...paths, sandboxTrials: { macTrial: () => null } }, { platform: "darwin" });
    assert.equal(mac.available, false, "macOS: Claude's own limit");
    assert.match(mac.missing.at(-1), /too long for Claude's sandbox/);
    assert.equal(botsSandboxSupport({ ...paths, botTmpDir: "/private/tmp/o1", sandboxTrials: { macTrial: () => null } }, { platform: "darwin" }).available, true);
    // The layout's own uid is the one measured (paths.mjs resolveLayout): 29 bytes fit a 4-digit uid's claude-<uid>, not a 10-digit one's.
    const tight = { ...paths, botTmpDir: `/private/tmp/${"x".repeat(16)}`, sandboxTrials: { macTrial: () => null } };
    assert.equal(botsSandboxSupport({ ...tight, uid: 1234 }, { platform: "darwin" }).available, true);
    assert.match(botsSandboxSupport({ ...tight, uid: 4294967295 }, { platform: "darwin" }).missing.at(-1), /\(47 bytes with claude-4294967295, at most 44\)/);
    fs.rmSync(tools, { recursive: true, force: true });
  });
});

describe("verify check (e): the probe ran in bwrap", () => {
  let dir;
  before(() => {
    dir = fs.realpathSync(scratchDir("openbots-probe-"));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const transcript = (name, output, { isError = false, command = SANDBOX_PROBE_COMMAND } = {}) => {
    const file = path.join(dir, `${name}.jsonl`);
    const lines = [
      { type: "attachment", attachment: { type: "sandbox_instructions" } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "toolu_1", name: "Bash", input: { command, description: "PID 1" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_1", content: output, ...(isError ? { is_error: true } : {}) }] } },
    ];
    fs.writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    return [{ file, size: fs.statSync(file).size }];
  };

  // What Claude 2.1.296's sandbox printed here (offline, local stub API), and the host's own table.
  const SANDBOXED = "  PID COMMAND\n    1 3\n    2 bash\n    3 ps";
  const HOST = `  PID COMMAND\n    1 systemd\n    2 kthreadd\n${Array.from({ length: 40 }, (_, i) => `  ${100 + i} worker`).join("\n")}`;

  it("passes when the command saw a PID namespace of its own", () => {
    const result = evaluateSandboxProbe(transcript("in", SANDBOXED));
    assert.equal(result.ok, true, result.detail);
    assert.match(result.detail, /own PID namespace \(1 3, 2 bash, 3 ps\)/);
    assert.match(result.detail, /sandbox instructions/);
    assert.equal(evaluateSandboxProbe(transcript("blocks", [{ type: "text", text: SANDBOXED }])).ok, true);
    // bubblewrap run by hand (no seccomp stage): PID 1 is bwrap itself.
    assert.equal(evaluateSandboxProbe(transcript("bwrap", "PID COMMAND\n1 bwrap\n2 ps")).ok, true);
  });

  it("probes with the command the verify turn asks for", () => {
    const evaluate = fs.readFileSync(new URL("../../../packages/t3-adapter/src/verify/evaluate.ts", import.meta.url), "utf8");
    assert.ok(evaluate.includes(`export const SANDBOX_PROBE_COMMAND = ${JSON.stringify(SANDBOX_PROBE_COMMAND)};`));
  });

  it("fails outside the sandbox, when declined, or without the call", () => {
    assert.match(evaluateSandboxProbe(transcript("out", HOST)).detail, /saw 42 processes, PID 1 systemd: it ran outside the sandbox/);
    assert.equal(evaluateSandboxProbe(transcript("few-host", "PID COMMAND\n1 systemd\n2 ps")).ok, false, "PID 1 is the host init");
    assert.match(evaluateSandboxProbe(transcript("junk", "bwrap")).detail, /not a process table/);
    assert.match(evaluateSandboxProbe(transcript("declined", "User declined tool execution.", { isError: true })).detail, /did not run/);
    assert.match(evaluateSandboxProbe(transcript("other", SANDBOXED, { command: "ps -e -o pid,comm; id" })).detail, /inconclusive/);
    assert.equal(evaluateSandboxProbe([]).ok, false);
  });
});

describe("the bots instance's home pointers (dedicated $HOME, FOUNDATION §11h)", () => {
  const root = scratchDir("openbots-pointers-");
  after(() => fs.rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, "user");
  const serverHome = path.join(root, "state", "home");
  fs.mkdirSync(path.join(home, ".wrapper", "bin"), { recursive: true });
  fs.mkdirSync(path.join(home, ".aws"), { recursive: true });
  fs.writeFileSync(path.join(home, ".aws", "config"), "[default]\n");
  fs.mkdirSync(serverHome, { recursive: true });

  // The host's own pointers: a wrapper's install (relative to $HOME), one that does not exist, an absolute one.
  const POINTERS = { OPEN_BOTS_HOME_POINTERS: `WRAPPER_HOME=.wrapper, MISSING_HOME=.missing, ABS_HOME=${path.join(home, ".aws")}, TMPDIR=.wrapper` };

  it("point at the user's AWS files and the host's own pointers by env only, and only those that exist", () => {
    assert.deepEqual(homePointers({ env: {}, home, serverHome }), [{ name: "AWS_CONFIG_FILE", value: path.join(home, ".aws", "config") }]);
    fs.writeFileSync(path.join(home, ".aws", "credentials"), "");
    assert.deepEqual(homePointers({ env: {}, home, serverHome }).map((entry) => entry.name), ["AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE"]);
    assert.deepEqual(homePointers({ env: POINTERS, home, serverHome }).slice(2), [
      { name: "WRAPPER_HOME", value: path.join(home, ".wrapper") },
      { name: "ABS_HOME", value: path.join(home, ".aws") },
    ]);
    // The server's own values win; a relative one is ignored.
    assert.deepEqual(homePointers({ env: { ...POINTERS, AWS_CONFIG_FILE: "/etc/aws/config", WRAPPER_HOME: "rel" }, home, serverHome }).filter((entry) => entry.name !== "AWS_SHARED_CREDENTIALS_FILE").slice(0, 2), [
      { name: "AWS_CONFIG_FILE", value: "/etc/aws/config" },
      { name: "WRAPPER_HOME", value: path.join(home, ".wrapper") },
    ]);
    // Nothing lands in the dedicated home itself: no copies, no links.
    assert.deepEqual(fs.readdirSync(serverHome), []);
  });

  it("are not sent when T3 runs with the user's own home", () => {
    assert.deepEqual(homePointers({ env: {}, home, serverHome: home }), []);
    assert.deepEqual(homePointers({ env: {}, home }), []);
    const names = (entries) => entries.map((entry) => entry.name);
    assert.deepEqual(names(botsProviderEnvironment({ env: { PATH: "", ...POINTERS }, home, serverHome: `${home}/`, platform: "linux" })), ["PATH", "CLAUDE_SECURESTORAGE_CONFIG_DIR"]);
    const dedicated = botsProviderEnvironment({ env: { PATH: "" }, home, serverHome, platform: "linux" });
    assert.deepEqual(names(dedicated), ["PATH", "AWS_CONFIG_FILE", "AWS_SHARED_CREDENTIALS_FILE", "CLAUDE_SECURESTORAGE_CONFIG_DIR"]);
    for (const entry of dedicated) assert.ok(MANAGED_BOTS_ENVIRONMENT.includes(entry.name), entry.name);
  });

  it("signs the Bots in with the owner's own Claude Code login store, never a config dir of theirs", () => {
    // macOS: the empty value names Claude Code's unsuffixed keychain item, the one plain `claude` uses.
    assert.equal(ownerLoginStore({ env: {}, home, platform: "darwin" }), "");
    // Elsewhere the login is a file: the user's own ~/.claude, spelled out (T3 may run with the dedicated $HOME).
    assert.equal(ownerLoginStore({ env: {}, home, platform: "linux" }), path.join(home, ".claude"));
    // The owner's own CLAUDE_CONFIG_DIR when the launcher has one (absolute only).
    assert.equal(ownerLoginStore({ env: { CLAUDE_CONFIG_DIR: "/srv/owner-claude" }, home, platform: "darwin" }), "/srv/owner-claude");
    assert.equal(ownerLoginStore({ env: { CLAUDE_CONFIG_DIR: "relative" }, home, platform: "linux" }), path.join(home, ".claude"));
    const entry = botsProviderEnvironment({ env: { PATH: "", CLAUDE_CONFIG_DIR: "/srv/owner-claude" }, home, serverHome, platform: "linux" }).at(-1);
    assert.deepEqual(entry, { name: OWNER_LOGIN_ENV, value: "/srv/owner-claude" });
    assert.ok(MANAGED_BOTS_ENVIRONMENT.includes(OWNER_LOGIN_ENV));
  });

  it("names the same managed variables as the adapter", () => {
    const adapter = fs.readFileSync(path.join(import.meta.dirname, "..", "..", "..", "packages", "t3-adapter", "src", "botsInstance.ts"), "utf8");
    const listed = /export const MANAGED_BOTS_ENVIRONMENT: ReadonlyArray<string> = \[([^\]]*)\]/.exec(adapter)?.[1];
    assert.ok(listed, "the adapter's MANAGED_BOTS_ENVIRONMENT");
    assert.deepEqual(JSON.parse(`[${listed}]`), [...MANAGED_BOTS_ENVIRONMENT]);
  });
});
