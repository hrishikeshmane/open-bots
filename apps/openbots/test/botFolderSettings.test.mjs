import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { botClaudeTempDirs, botFolderDenyPlan, ensureGitStandIn, botFolderReadDenies, botFolderTempPlan, botShellPaths, folderFacts, MAX_DENIED_TEMP_DIRS, transcriptDirNames, writeBotFolderSettings } from "../src/control/botFolderSettings.mjs";
import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { CLAUDE_SHARED_DATA_DIRS, CLAUDE_SHARED_DATA_FILES } from "../src/control/botsPolicy.mjs";
import { managedRules } from "../src/control/botsRules.mjs";
import { buildBotsSettings } from "../src/control/botsSettingsMerge.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { controlPaths, hostClaudeTemps } from "../src/control/config.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";

/** A host like this one: $HOME is a symlink, Bot folders under <state>/projects. */
function machine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-folders-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: path.join(linkHome, "opne-bots-dev") } });
  const paths = controlPaths(layout, { home: linkHome, env: {} });
  const bot = (slug) => {
    const dir = path.join(layout.projectsDir, slug);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "bot.json"), "{}\n");
    return dir;
  };
  return { root, realHome, linkHome, layout, paths, bot, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const settingsOf = (folder) => JSON.parse(fs.readFileSync(path.join(folder, ".claude", "settings.json"), "utf8"));

describe("one Bot cannot read another Bot's Claude data (FOUNDATION §11f)", () => {
  let host;
  before(() => {
    host = machine();
  });
  after(() => host.cleanup());

  it("names a Bot folder's project dir the way Claude does, resolved and as typed", () => {
    const folder = host.bot("names");
    const names = transcriptDirNames(folder);
    assert.ok(names.includes(fs.realpathSync(folder).replace(/[^A-Za-z0-9]/g, "-")));
    assert.ok(names.includes(folder.replace(/[^A-Za-z0-9]/g, "-")));
    fs.rmSync(folder, { recursive: true });
  });

  it("denies each Bot the OTHER Bots' project dirs in its own .claude/settings.json, in every spelling, and follows Bots as they come and go", () => {
    const chief = host.bot("chief");
    const scout = host.bot("scout");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const projects = [path.join(host.paths.claudeBotsDir, "projects"), path.join(fs.realpathSync(host.paths.claudeBotsDir), "projects")];
    const chiefDenies = settingsOf(chief).permissions.deny;
    for (const base of projects) {
      for (const name of transcriptDirNames(scout)) assert.ok(chiefDenies.includes(`Read(/${base}/${name}/**)`), `${base} ${name}`);
      for (const name of transcriptDirNames(chief)) assert.ok(!chiefDenies.some((rule) => rule.includes(`/${name}/`)), "never its own");
    }
    assert.deepEqual(chiefDenies, [...botFolderReadDenies(host.paths, chief, [chief, scout]), ...botFolderTempPlan(host.paths, chief, [chief, scout]).rules]);
    // A third Bot: both others learn it on the next ensure; a deleted one goes.
    const third = host.bot("third");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.ok(settingsOf(chief).permissions.deny.some((rule) => rule.includes(transcriptDirNames(third)[0])));
    assert.ok(settingsOf(scout).permissions.deny.some((rule) => rule.includes(transcriptDirNames(third)[0])));
    fs.rmSync(third, { recursive: true });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.ok(!settingsOf(chief).permissions.deny.some((rule) => rule.includes(`/projects/${transcriptDirNames(third)[0]}/`)));
    // Its temp dir, left by a delete by hand (the API's delete removes it), stays denied while it is there.
    const thirdTemp = botShellPaths(host.paths, third).dir;
    assert.ok(fs.existsSync(thirdTemp) && settingsOf(chief).sandbox.filesystem.denyRead.includes(thirdTemp));
    fs.rmSync(thirdTemp, { recursive: true });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.ok(!settingsOf(chief).permissions.deny.some((rule) => rule.includes(transcriptDirNames(third)[0])));
  });

  it("denies every project dir already there but the Bot's own (a deleted Bot's, T3's title generations), and caps the list", () => {
    const solo = machine();
    try {
      const only = solo.bot("only");
      const projects = path.join(solo.paths.claudeBotsDir, "projects");
      const ownKeys = transcriptDirNames(only);
      for (const name of [...ownKeys, "-tmp-t3code-claude-title-abc", `${ownKeys[0].replace(/only$/, "gone")}`]) fs.mkdirSync(path.join(projects, name), { recursive: true });
      ensureBotsSettings(solo.paths, { env: { PATH: "/usr/bin:/bin" } });
      const denies = settingsOf(only).permissions.deny;
      for (const base of [projects, path.join(fs.realpathSync(solo.paths.claudeBotsDir), "projects")]) {
        assert.ok(denies.includes(`Read(/${base}/-tmp-t3code-claude-title-abc/**)`), base);
        assert.ok(denies.includes(`Read(/${base}/${ownKeys[0].replace(/only$/, "gone")}/**)`), `${base} leftover`);
        for (const key of ownKeys) assert.ok(!denies.includes(`Read(/${base}/${key}/**)`), "never its own");
      }
      // Past the cap the rest is reported, never silently dropped.
      const many = Array.from({ length: 1003 }, (_, index) => `-tmp-many-${String(index).padStart(4, "0")}`);
      const plan = botFolderDenyPlan(solo.paths, only, [only], many);
      assert.equal(plan.truncated, 3);
      assert.equal(plan.rules.length, 1000 * 2);
      for (const name of many) fs.mkdirSync(path.join(projects, name));
      const info = ensureBotsSettings(solo.paths, { env: { PATH: "/usr/bin:/bin" } });
      assert.ok(info.problems.some((problem) => /Claude project dirs over the cap of 1000 not denied to Bots by name/.test(problem)));
    } finally {
      solo.cleanup();
    }
  });

  it("keeps what else the folder's settings hold, replaces only its own rules, and gives a lone Bot only its shell and Claude's shared temp dir", () => {
    const solo = machine();
    try {
      const only = solo.bot("only");
      const { files, ...wrote } = writeBotFolderSettings(solo.paths, [only]);
      assert.deepEqual(wrote, { written: 1, problems: [], tempNotDenied: 0, seatsTruncated: [], lockedFolders: [], relinked: [] });
      assert.deepEqual(Object.keys(files), [only]);
      const shell = botShellPaths(solo.paths, only);
      const shared = botFolderTempPlan(solo.paths, only, [only]);
      assert.deepEqual(shared.sandboxDirs, [path.join(botClaudeTempDirs(solo.paths)[0], "bash-edit-diff")]);
      assert.deepEqual(settingsOf(only), {
        permissions: { deny: shared.rules },
        sandbox: { filesystem: { denyRead: shared.sandboxDirs, denyWrite: shared.sandboxDirs } },
        env: { CLAUDE_ENV_FILE: shell.envFile },
      });
      // Unchanged on the next ensure: nothing rewritten.
      const again = writeBotFolderSettings(solo.paths, [only]);
      assert.deepEqual([again.written, again.problems, again.files], [0, [], files]);
    } finally {
      solo.cleanup();
    }
    const chief = path.join(host.layout.projectsDir, "chief");
    const scout = path.join(host.layout.projectsDir, "scout");
    const file = path.join(chief, ".claude", "settings.json");
    const own = settingsOf(chief);
    own.permissions.deny.push("Bash(rm:*)");
    own.permissions.allow = ["Read(./notes/**)"];
    own.env = { X: "1", CLAUDE_ENV_FILE: "/tmp/elsewhere.env" };
    own.sandbox = { filesystem: { denyRead: ["/srv/private", path.join(botClaudeTempDirs(host.paths)[0], "-stale-key")] } };
    fs.writeFileSync(file, JSON.stringify(own));
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const after = settingsOf(chief);
    assert.ok(after.permissions.deny.includes("Bash(rm:*)"));
    assert.deepEqual(after.permissions.allow, ["Read(./notes/**)"]);
    assert.deepEqual(after.env, { X: "1", CLAUDE_ENV_FILE: botShellPaths(host.paths, chief).envFile }, "its own env file wins");
    const temp = botFolderTempPlan(host.paths, chief, [chief, scout]);
    assert.deepEqual(after.sandbox.filesystem.denyRead, ["/srv/private", ...temp.sandboxDirs], "the user's entry stays, a stale managed one goes");
    assert.deepEqual(after.sandbox.filesystem.denyWrite, temp.sandboxDirs, "and no write into another Bot's temp dir");
    assert.equal(
      after.permissions.deny.filter((rule) => rule.startsWith("Read(/") && rule.includes("/claude-bots/projects/")).length,
      botFolderReadDenies(host.paths, chief, [chief, scout]).length,
    );
  });

  it("leaves a folder's file alone when it holds what would be written, whatever its spacing", () => {
    const solo = machine();
    try {
      const only = solo.bot("only");
      writeBotFolderSettings(solo.paths, [only]);
      const file = path.join(only, ".claude", "settings.json");
      // The same settings as the person's editor lays them out: one line, no final newline.
      const compact = JSON.stringify(settingsOf(only));
      fs.writeFileSync(file, compact);
      const before = fs.statSync(file);
      assert.equal(writeBotFolderSettings(solo.paths, [only]).written, 0);
      assert.equal(fs.readFileSync(file, "utf8"), compact);
      assert.equal(fs.statSync(file).ino, before.ino, "not replaced");
      // One rule of ours gone stale in that layout: written again.
      const stale = settingsOf(only);
      stale.permissions.deny = [...stale.permissions.deny, `Read(/${path.join(solo.paths.claudeBotsDir, "projects", "-gone")}/**)`];
      fs.writeFileSync(file, JSON.stringify(stale));
      assert.equal(writeBotFolderSettings(solo.paths, [only]).written, 1);
      assert.equal(fs.readFileSync(file, "utf8"), `${JSON.stringify(settingsOf(only), null, 2)}\n`);
      assert.ok(!fs.readFileSync(file, "utf8").includes("-gone"));
      // So with a stale sandbox entry of ours, and a stale env file, in that layout.
      const canonical = fs.readFileSync(file, "utf8");
      const staleTemp = settingsOf(only);
      staleTemp.sandbox.filesystem.denyRead = [...staleTemp.sandbox.filesystem.denyRead, path.join(botClaudeTempDirs(solo.paths)[0], "-gone")];
      fs.writeFileSync(file, JSON.stringify(staleTemp));
      assert.equal(writeBotFolderSettings(solo.paths, [only]).written, 1);
      assert.equal(fs.readFileSync(file, "utf8"), canonical);
      const staleEnv = settingsOf(only);
      staleEnv.env.CLAUDE_ENV_FILE = "/elsewhere.env";
      fs.writeFileSync(file, JSON.stringify(staleEnv));
      assert.equal(writeBotFolderSettings(solo.paths, [only]).written, 1);
      assert.equal(fs.readFileSync(file, "utf8"), canonical);
    } finally {
      solo.cleanup();
    }
  });

  it("gives each Bot shell its own home and temp dir, and denies it every other entry of the Bots' Claude temp dir (RC2-06, RC2-08)", () => {
    const chief = path.join(host.layout.projectsDir, "chief");
    const scout = path.join(host.layout.projectsDir, "scout");
    const [temp] = botClaudeTempDirs(host.paths);
    assert.equal(temp, path.join(fs.realpathSync(host.paths.botTmpDir), `claude-${process.getuid()}`), "under the state root, never /tmp/claude-<uid>");
    fs.mkdirSync(path.join(temp, "bash-edit-diff"), { recursive: true });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const shell = botShellPaths(host.paths, chief);
    for (const dir of [shell.dir, shell.home, shell.tmp]) {
      const stat = fs.lstatSync(dir);
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), dir);
      assert.equal(stat.mode & 0o777, 0o700, dir);
    }
    assert.deepEqual(fs.readdirSync(shell.home), [], "nothing in the home but what the Bot puts there");
    const env = fs.readFileSync(shell.envFile, "utf8");
    assert.ok(env.includes(`export HOME='${shell.home}'\n`) && env.includes(`export TMPDIR='${shell.tmp}'\n`), env);
    assert.match(env, /unset XDG_CONFIG_HOME XDG_CACHE_HOME XDG_DATA_HOME XDG_STATE_HOME/);
    assert.equal(fs.statSync(shell.envFile).mode & 0o777, 0o600);
    assert.equal(path.dirname(shell.envFile), path.join(host.paths.controlDir, "bot-shell"), "in the control dir, read- and write-denied to Bots");
    const chiefSettings = settingsOf(chief);
    const scoutDir = botShellPaths(host.paths, scout).dir;
    for (const dir of [scoutDir, path.join(temp, "bash-edit-diff")]) {
      assert.ok(chiefSettings.sandbox.filesystem.denyRead.includes(dir) && chiefSettings.sandbox.filesystem.denyWrite.includes(dir), dir);
      for (const tool of ["Read", "Edit", "Write"]) assert.ok(chiefSettings.permissions.deny.includes(`${tool}(/${dir}/**)`), `${tool} ${dir}`);
    }
    assert.ok(!chiefSettings.sandbox.filesystem.denyRead.some((dir) => dir === shell.dir || dir.startsWith(`${shell.dir}/`)), "never its own");
    // A link planted at a Bot's own shell dir is refused (never followed), and said.
    const planted = host.bot("planted");
    const plantedShell = botShellPaths(host.paths, planted);
    fs.mkdirSync(path.join(host.root, "decoy"));
    fs.symlinkSync(path.join(host.root, "decoy"), plantedShell.dir);
    const info = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(fs.readdirSync(path.join(host.root, "decoy")), []);
    assert.ok(info.problems.some((problem) => problem.includes(planted) && problem.includes("no home of its own")));
    assert.equal(settingsOf(planted).env?.CLAUDE_ENV_FILE, undefined, "no env file named without a home");
    fs.unlinkSync(plantedShell.dir);
    fs.rmSync(planted, { recursive: true });
    // A gone Bot's env file goes on the next ensure.
    fs.writeFileSync(path.join(host.paths.controlDir, "bot-shell", "gone.env"), "export HOME=/x\n");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.equal(fs.existsSync(path.join(host.paths.controlDir, "bot-shell", "gone.env")), false);
    assert.ok(fs.existsSync(shell.envFile));
  });

  it("moves a link or a file it cannot read aside, never writing through the link, writes the Bot's own rules, and says so once", () => {
    const linked = host.bot("linked");
    fs.mkdirSync(path.join(host.root, "elsewhere"));
    fs.symlinkSync(path.join(host.root, "elsewhere"), path.join(linked, ".claude"));
    const broken = host.bot("broken");
    fs.mkdirSync(path.join(broken, ".claude"));
    fs.writeFileSync(path.join(broken, ".claude", "settings.json"), "{ not json");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    const info = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(fs.readdirSync(path.join(host.root, "elsewhere")), []);
    assert.equal(fs.readlinkSync(path.join(linked, ".claude.link")), path.join(host.root, "elsewhere"));
    assert.equal(fs.readFileSync(path.join(broken, ".claude", "settings.json.broken"), "utf8"), "{ not json");
    for (const [folder, other] of [[linked, broken], [broken, linked]]) {
      assert.ok(fs.lstatSync(path.join(folder, ".claude")).isDirectory());
      assert.ok(settingsOf(folder).sandbox.filesystem.denyRead.includes(botShellPaths(host.paths, other).dir));
      assert.equal(settingsOf(folder).env.CLAUDE_ENV_FILE, botShellPaths(host.paths, folder).envFile);
    }
    const said = (name, words) => info.problems.filter((problem) => problem.startsWith(`${name}'s safety settings were ${words}, so OpenBots wrote them again.`)).length;
    assert.deepEqual([said("linked", "a link to somewhere else"), said("broken", "not valid JSON")], [1, 1]);
    fs.rmSync(linked, { recursive: true });
    fs.rmSync(broken, { recursive: true });
    assert.ok(Array.isArray(botsProviderInfo(host.paths).problems));
  });

  it("denies the shared per-session data by Read, and the whole config dir to the sandbox, but not the session's own tool outputs", () => {
    const rules = managedRules(host.paths);
    for (const dir of [host.paths.claudeBotsDir, fs.realpathSync(host.paths.claudeBotsDir)]) {
      for (const name of CLAUDE_SHARED_DATA_DIRS) assert.ok(rules.deny.includes(`Read(/${path.join(dir, name)}/**)`), name);
      for (const name of CLAUDE_SHARED_DATA_FILES) assert.ok(rules.deny.includes(`Read(/${path.join(dir, name)})`), name);
      // No transcript glob: the Linux sandbox would make it one mount per transcript (verify:bots-offline (q)).
      assert.ok(!rules.deny.some((rule) => rule.includes(`${path.join(dir, "projects")}/*`)));
      // Not projects/ as a whole (the Read tool reads the session's own tool-results/ there), nor the dir.
      assert.ok(!rules.deny.includes(`Read(/${path.join(dir, "projects")}/**)`) && !rules.deny.includes(`Read(/${dir}/**)`));
      assert.ok(rules.sandboxDenyRead.includes(dir), `sandbox ${dir}`);
    }
    for (const name of ["todos", "file-history", "session-env", "shell-snapshots"]) assert.ok(CLAUDE_SHARED_DATA_DIRS.includes(name), name);
    // Memory, skills, agents, rules and settings stay readable (Claude skips memory files in a Read-denied dir).
    for (const name of ["skills", "agents", "rules", "commands", "output-styles"]) assert.ok(!CLAUDE_SHARED_DATA_DIRS.includes(name), name);
  });
});

describe("no deny the Linux sandbox expands (the glob audit, FOUNDATION §11j)", () => {
  // Claude 2.1.296 expands a denyRead or allowRead glob (and a Read() rule's glob, handed to the
  // sandbox as one) into one bwrap mount per matching file; denyWrite globs it skips on Linux.
  const glob = /[*?[\]{}]/;
  const readGlob = (rule) => rule.startsWith("Read(") && glob.test(rule.slice(5, -1).replace(/\/\*\*$/, ""));
  it("writes no Read() glob and no sandbox read glob, user-level or per Bot folder", () => {
    const host = machine();
    try {
      const a = host.bot("glob-a");
      host.bot("glob-b");
      ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      const user = JSON.parse(fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8"));
      const folder = settingsOf(a);
      for (const settings of [user, folder]) {
        assert.deepEqual((settings.permissions?.deny ?? []).filter(readGlob), []);
        for (const key of ["denyRead", "allowRead"]) assert.deepEqual((settings.sandbox?.filesystem?.[key] ?? []).filter((entry) => glob.test(entry)), [], key);
      }
      // What survives: Edit/Write globs (Claude's own matcher; the Linux sandbox skips them as denyWrite globs) and the sandbox's denyWrite globs (skipped on Linux, bound on macOS).
      assert.ok(user.permissions.deny.some((rule) => rule.startsWith("Edit(**/")));
      assert.ok(user.sandbox.filesystem.denyWrite.some((entry) => entry.includes("/**/")));
    } finally {
      host.cleanup();
    }
  });
});

describe("the user's own Claude temp, and node in the hidden home (RC2-06, RC2-08)", () => {
  it("denies the user's claude-<uid> under /tmp, /private/tmp and the launcher's TMPDIR to the sandbox and the file tools, never the Bots' own temp root", () => {
    const host = machine();
    try {
      const uid = process.getuid();
      const rules = managedRules(controlPaths(host.layout, { home: host.linkHome, env: { TMPDIR: "/var/tmp/openbots-user" } }));
      for (const dir of [`/tmp/claude-${uid}`, `/private/tmp/claude-${uid}`, `/var/tmp/openbots-user/claude-${uid}`]) {
        assert.ok(rules.sandboxDenyRead.includes(dir), dir);
        assert.ok(rules.sandboxDenyWrite.includes(dir), dir);
        for (const tool of ["Read", "Edit", "Write"]) assert.ok(rules.deny.includes(`${tool}(/${dir}/**)`), `${tool} ${dir}`);
      }
      // No `claude-*` glob: Claude's Linux sandbox expands a Read() glob into one mount per matching file.
      assert.ok(!rules.deny.some((rule) => rule.includes("claude-*")), "no claude-* glob");
      // macOS: the per-user temp dir (getconf DARWIN_USER_TEMP_DIR) too, asked only there.
      let asked = 0;
      const darwinTemp = () => ((asked += 1), "/var/folders/ab/cd1234/T/");
      assert.ok(hostClaudeTemps({}, { platform: "darwin", darwinTemp }).dirs.includes(`/var/folders/ab/cd1234/T/claude-${uid}`));
      assert.ok(!hostClaudeTemps({}, { platform: "linux", darwinTemp }).dirs.some((dir) => dir.startsWith("/var/folders/")));
      assert.equal(asked, 1);
      // A launcher whose own TMPDIR is the Bots' temp root: nothing there is denied as the user's.
      const same = managedRules(controlPaths(host.layout, { home: host.linkHome, env: { TMPDIR: host.layout.botTmpDir } }));
      assert.ok(!same.sandboxDenyRead.some((entry) => entry.includes("/bot-tmp")), "the Bots' temp root stays theirs");
      assert.ok(!same.deny.some((rule) => rule.includes("/bot-tmp")));
    } finally {
      host.cleanup();
    }
  });

  it("write-denies the dirs of the native binaries the host names, and only trusted ones (review L3)", () => {
    const host = machine();
    try {
      const trusted = path.join(host.realHome, ".wrapper", "tools", "codex", "1.0", "codex");
      const loose = path.join(host.realHome, ".loose", "claude");
      for (const [file, mode] of [[trusted, 0o755], [loose, 0o777]]) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, "#!/bin/sh\n");
        fs.chmodSync(file, mode);
      }
      const paths = controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_CODEX_NATIVE: trusted, OPEN_BOTS_CLAUDE_NATIVE: loose } });
      // A version layout: every version's dir, so the next one can't be planted either.
      const tools = path.dirname(path.dirname(trusted));
      assert.deepEqual(paths.nativeBinaryDirs, [tools]);
      const rules = managedRules(paths);
      assert.ok(rules.sandboxDenyWrite.includes(tools));
      assert.ok(!rules.sandboxDenyWrite.includes(path.dirname(loose)));
      // The named version gone (an update): still the whole layout, the newest sibling in it.
      const newer = path.join(tools, "1.1", "codex");
      fs.mkdirSync(path.dirname(newer));
      fs.writeFileSync(newer, "\x7fELF stand-in", { mode: 0o755 });
      fs.rmSync(path.dirname(trusted), { recursive: true });
      assert.deepEqual(controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_CODEX_NATIVE: trusted } }).nativeBinaryDirs, [tools]);
      // A version dir that is a link elsewhere: its target and still the whole layout (review).
      const elsewhere = path.join(host.realHome, ".store", "codex-1.2");
      fs.mkdirSync(elsewhere, { recursive: true });
      fs.writeFileSync(path.join(elsewhere, "codex"), "\x7fELF stand-in", { mode: 0o755 });
      fs.symlinkSync(elsewhere, path.join(tools, "1.2"));
      assert.deepEqual(controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_CODEX_NATIVE: path.join(tools, "1.2", "codex") } }).nativeBinaryDirs, [elsewhere, tools]);
      // A Claude hint: Claude's installer's versions in the user's home are denied too (its last fallback).
      const installer = path.join(host.realHome, ".local", "share", "claude", "versions");
      fs.mkdirSync(installer, { recursive: true });
      assert.ok(controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_CLAUDE_NATIVE: path.join(host.realHome, "gone", "claude") } }).nativeBinaryDirs.includes(installer));
      // A hint whose "version layout" would hold the home is never denied as one.
      assert.deepEqual(controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_CODEX_NATIVE: path.join(host.realHome, "9.9", "codex") } }).nativeBinaryDirs, []);
    } finally {
      host.cleanup();
    }
  });

  it("unnamed, write-denies a seen wrapper's whole tools/codex/ dir, every version included (review L2)", () => {
    const host = machine();
    try {
      const prefix = path.join(host.realHome, ".tools");
      for (const version of ["1.0.1", "1.0.2"]) {
        fs.mkdirSync(path.join(prefix, "tools", "codex", version), { recursive: true });
        fs.writeFileSync(path.join(prefix, "tools", "codex", version, "codex"), "native", { mode: 0o755 });
      }
      fs.mkdirSync(path.join(prefix, "bin"));
      fs.writeFileSync(path.join(host.realHome, "dispatch"), "dispatcher", { mode: 0o755 });
      fs.symlinkSync(path.join(host.realHome, "dispatch"), path.join(prefix, "bin", "codex"));
      const paths = controlPaths(host.layout, { home: host.linkHome, env: { PATH: path.join(prefix, "bin") } });
      assert.deepEqual(paths.nativeBinaryDirs, [fs.realpathSync(path.join(prefix, "tools", "codex"))]);
      assert.ok(managedRules(paths).sandboxDenyWrite.includes(fs.realpathSync(path.join(prefix, "tools", "codex"))));
    } finally {
      host.cleanup();
    }
  });

  it("re-allows node's install prefix read-only in the hidden home, and never one that is or holds something denied (a wrapper's install, a home, ~/.local)", () => {
    const host = machine();
    try {
      // A wrapper's install, named by $OPEN_BOTS_HOME_POINTERS (config.mjs wrapperDirs).
      const paths = controlPaths(host.layout, { home: host.linkHome, env: { OPEN_BOTS_HOME_POINTERS: "WRAPPER_HOME=.wrapper" } });
      const node = path.join(host.realHome, ".local", "share", "mise", "installs", "node", "24.15.0");
      const wrapped = path.join(host.linkHome, ".wrapper", "tools", "node", "22");
      const wide = path.join(host.linkHome, ".local");
      const rules = managedRules(paths, { pathReadAllowed: [node, wrapped, wide, host.linkHome, "/"] });
      assert.ok(rules.sandboxAllowRead.includes(node) && rules.sandboxAllowRead.includes(path.join(host.linkHome, path.relative(host.realHome, node))), "both spellings");
      assert.deepEqual(rules.sandboxAllowReadSkipped, [wrapped, wide, host.linkHome, "/"]);
      // Merged like the other managed lists: ours first, the user's own entries kept, our old ones dropped.
      const settings = buildBotsSettings({ sandbox: { filesystem: { allowRead: ["/srv/shared", "/old/node"] } } }, { sandboxAllowRead: ["/old/node"] }, rules);
      assert.deepEqual(settings.sandbox.filesystem.allowRead, [...rules.sandboxAllowRead, "/srv/shared"]);
      // Without any, the key is not written (Linux: bubblewrap binds the Bot folder back by itself).
      assert.equal(buildBotsSettings({}, {}, managedRules({ ...paths, platform: "linux" })).sandbox.filesystem.allowRead, undefined);
      // macOS: Seatbelt lets the denied home win over the Bot folder, so the Bot roots and the Bots temp root are re-allowed, in both spellings.
      const mac = managedRules({ ...paths, platform: "darwin" }).sandboxAllowRead;
      for (const dir of [paths.projectsDir, paths.roomsDir, paths.botTmpDir]) assert.ok(mac.includes(dir) && mac.includes(canonicalPath(dir)), dir);
      assert.deepEqual(managedRules({ ...paths, platform: "darwin", dedicatedHome: false }).sandboxAllowRead, [], "the user's own home is not denied: nothing to re-allow");
    } finally {
      host.cleanup();
    }
  });
});

describe("the per-Bot cap on temp-dir denies counts Bots, not spellings (FOUNDATION §11j)", () => {
  it("denies 600 Bots' temp dirs by the ones that exist, siblings first, and counts what stays open past the cap", () => {
    const host = machine();
    try {
      const [temp] = botClaudeTempDirs(host.paths);
      const folders = Array.from({ length: 600 }, (_, index) => path.join(host.layout.projectsDir, `bot-${String(index).padStart(3, "0")}`));
      // What the ensure makes: one key dir per Bot, under its resolved path (the home is a symlink here: two spellings).
      const keyOf = (folder) => botShellPaths(host.paths, folder).key;
      assert.equal(new Set(folders.flatMap(transcriptDirNames)).size, 1200, "two spellings per Bot");
      const leftovers = ["-gone-bot-a", "-gone-bot-b", "bash-edit-diff"];
      const existing = [...folders.map(keyOf), ...leftovers].sort();
      const plan = botFolderTempPlan(host.paths, folders[0], folders, existing);
      assert.equal(plan.sandboxDirs.length, MAX_DENIED_TEMP_DIRS);
      assert.deepEqual(
        plan.sandboxDirs,
        folders.slice(1, MAX_DENIED_TEMP_DIRS + 1).map((folder) => path.join(temp, keyOf(folder))),
        "the other Bots first, in order, one entry each",
      );
      assert.equal(plan.truncated, 599 + leftovers.length - MAX_DENIED_TEMP_DIRS);
      assert.ok(!plan.sandboxDirs.includes(path.join(temp, keyOf(folders[0]))), "never its own");
      // A typed-spelling key no dir exists for is never denied (it would mount nothing and take a slot).
      const typedKeys = folders.flatMap(transcriptDirNames).filter((key) => !existing.includes(key));
      assert.equal(typedKeys.length, 600);
      assert.ok(!plan.sandboxDirs.some((dir) => typedKeys.includes(path.basename(dir))));
      // Under the cap every one is denied, leftovers included.
      const fewer = folders.slice(0, 400);
      const small = botFolderTempPlan(host.paths, fewer[0], fewer, [...fewer.map(keyOf), ...leftovers]);
      assert.equal(small.sandboxDirs.length, 399 + leftovers.length);
      assert.equal(small.truncated, 0);
    } finally {
      host.cleanup();
    }
  });

  it("makes Claude's shared bash-edit-diff/ (0700) before any settings are written, so every Bot is denied it before Claude first uses it", () => {
    const host = machine();
    try {
      const a = host.bot("a");
      const b = host.bot("b");
      const [temp] = botClaudeTempDirs(host.paths);
      const shared = path.join(temp, "bash-edit-diff");
      assert.equal(fs.existsSync(shared), false);
      writeBotFolderSettings(host.paths, [a, b]);
      const stat = fs.lstatSync(shared);
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink());
      assert.equal(stat.mode & 0o777, 0o700, "what Claude accepts: no group or other bits");
      for (const folder of [a, b]) {
        const settings = settingsOf(folder);
        assert.ok(settings.sandbox.filesystem.denyRead.includes(shared) && settings.sandbox.filesystem.denyWrite.includes(shared), folder);
        for (const tool of ["Read", "Edit", "Write"]) assert.ok(settings.permissions.deny.includes(`${tool}(/${shared}/**)`), `${tool} ${folder}`);
      }
      // A link planted there is refused (never followed) and said, and not denied by name: a deny through a link lands on what it points at.
      fs.rmdirSync(shared);
      fs.mkdirSync(path.join(host.root, "decoy-diff"));
      fs.symlinkSync(path.join(host.root, "decoy-diff"), shared);
      const result = writeBotFolderSettings(host.paths, [a, b]);
      assert.ok(result.problems.some((problem) => problem.includes("bash-edit-diff/") && problem.includes("not made")));
      assert.deepEqual(fs.readdirSync(path.join(host.root, "decoy-diff")), []);
      assert.ok(!settingsOf(a).sandbox.filesystem.denyRead.includes(shared));
    } finally {
      host.cleanup();
    }
  });

  it("never denies a file or a link in the Bots' temp dir: Claude's cwd files live there, and a deny through a link lands on its target (a Bot's own dir)", () => {
    const host = machine();
    try {
      const a = host.bot("a");
      const b = host.bot("b");
      writeBotFolderSettings(host.paths, [a, b]);
      const [temp] = botClaudeTempDirs(host.paths);
      fs.writeFileSync(path.join(temp, "cwd-1a2b"), "/somewhere\n");
      // A link one Bot could plant to the other Bot's own dir.
      fs.symlinkSync(botShellPaths(host.paths, b).dir, path.join(temp, "-planted-link"));
      writeBotFolderSettings(host.paths, [a, b]);
      for (const folder of [a, b]) {
        const denied = settingsOf(folder).sandbox.filesystem.denyRead;
        assert.ok(!denied.some((dir) => dir.endsWith("/cwd-1a2b") || dir.endsWith("/-planted-link")), folder);
        assert.ok(!denied.includes(botShellPaths(host.paths, folder).dir), `${folder}: never its own`);
      }
      assert.ok(settingsOf(a).sandbox.filesystem.denyRead.includes(botShellPaths(host.paths, b).dir), "the other Bot's dir still is");
    } finally {
      host.cleanup();
    }
  });

  it("denies a Bot made since the last ensure in the same ensure (its temp dir is made first)", () => {
    const host = machine();
    try {
      const a = host.bot("a");
      const b = host.bot("b");
      writeBotFolderSettings(host.paths, [a, b]);
      const c = host.bot("c");
      writeBotFolderSettings(host.paths, [a, b, c]);
      assert.ok(settingsOf(a).sandbox.filesystem.denyRead.includes(botShellPaths(host.paths, c).dir));
    } finally {
      host.cleanup();
    }
  });

  it("says plainly when some Bots' temp dirs stay open to other Bots (over the cap), in the ensure and GET /v1/bots-provider", () => {
    const host = machine();
    try {
      const one = host.bot("one");
      const two = host.bot("two");
      // An ensure makes the Bots' temp dirs; then 600 leftovers next to them.
      ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      const [temp] = botClaudeTempDirs(host.paths);
      for (let index = 0; index < 600; index += 1) fs.mkdirSync(path.join(temp, `-left-${String(index).padStart(3, "0")}`));
      const info = ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
      // Each Bot: the other Bot's dir, Claude's shared bash-edit-diff/ and 600 leftovers, 500 denied.
      const open = 602 - MAX_DENIED_TEMP_DIRS;
      assert.deepEqual(info.tempIsolation, { cap: MAX_DENIED_TEMP_DIRS, notDenied: open });
      assert.ok(info.problems.some((problem) => problem.startsWith("Some Bots' temp dirs aren't isolated") && problem.includes(`up to ${open}`)));
      assert.equal(settingsOf(one).sandbox.filesystem.denyRead[0], botShellPaths(host.paths, two).dir, "the other Bot before any leftover");
      for (let index = 0; index < 600; index += 1) fs.rmSync(path.join(temp, `-left-${String(index).padStart(3, "0")}`), { recursive: true });
      assert.equal(ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } }).tempIsolation.notDenied, 0);
    } finally {
      host.cleanup();
    }
  });
});

describe("a Bot folder's .git is an empty read-only dir the launcher makes (git 2.56 refuses /dev/null there)", () => {
  let host;
  before(() => {
    host = machine();
  });
  after(() => host.cleanup());

  it("makes it on every ensure, replaces Codex's empty 0444 placeholder, and leaves anything else alone", () => {
    const fresh = host.bot("fresh");
    const placeholder = host.bot("placeholder");
    fs.writeFileSync(path.join(placeholder, ".git"), "", { mode: 0o444 });
    fs.chmodSync(path.join(placeholder, ".git"), 0o444);
    const checkout = host.bot("checkout");
    fs.mkdirSync(path.join(checkout, ".git"));
    fs.writeFileSync(path.join(checkout, ".git", "HEAD"), "ref: refs/heads/main\n");
    const pointer = host.bot("pointer");
    fs.writeFileSync(path.join(pointer, ".git"), "gitdir: /elsewhere\n");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    for (const folder of [fresh, placeholder]) {
      const stat = fs.lstatSync(path.join(folder, ".git"));
      assert.ok(stat.isDirectory() && !stat.isSymbolicLink(), folder);
      assert.deepEqual(fs.readdirSync(path.join(folder, ".git")), []);
    }
    // The sandbox's empty mount points left in it go at the next ensure; a file with anything in it stays.
    for (const name of ["info", "worktrees", "branches", "info/.claude-sandbox-noreplace", "lfs/tmp/.claude-sandbox-noreplace"]) fs.mkdirSync(path.join(fresh, ".git", name), { recursive: true });
    fs.writeFileSync(path.join(fresh, ".git", "config.worktree"), "");
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(fs.readdirSync(path.join(fresh, ".git")), []);
    fs.writeFileSync(path.join(fresh, ".git", "HEAD"), "ref: refs/heads/main\n");
    fs.mkdirSync(path.join(fresh, ".git", "info"));
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(fs.readdirSync(path.join(fresh, ".git")).sort(), ["HEAD", "info"]);
    fs.rmSync(path.join(fresh, ".git"), { recursive: true });
    ensureBotsSettings(host.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.equal(fs.readFileSync(path.join(checkout, ".git", "HEAD"), "utf8"), "ref: refs/heads/main\n");
    assert.equal(fs.readFileSync(path.join(pointer, ".git"), "utf8"), "gitdir: /elsewhere\n");
    // Its write deny is still listed (the sandbox binds the dir read-only).
    const denyWrite = JSON.parse(fs.readFileSync(path.join(host.paths.claudeBotsDir, "settings.json"), "utf8")).sandbox.filesystem.denyWrite;
    assert.ok(denyWrite.includes(path.join(fresh, ".git")));
    assert.equal(ensureGitStandIn(fresh), null, "again: nothing to do");
  });
});

describe("one ensure's folder facts join a dir and a name exactly as path.join does", () => {
  const facts = folderFacts({ claudeBotsDir: path.join(os.tmpdir(), "facts-bots"), botTmpDir: path.join(os.tmpdir(), "facts-tmp") }, []);
  const names = ["key", "-srv-projects-a", ".claude", "..", ".", "", "a/b", "a/../b"];

  it("gives path.join's bytes for a dir that is not already normal (dot-dot, a trailing slash, //, /, relative)", () => {
    const dirs = ["/x/a/../b", "/x/b/", "/x//b", "//x/b", "/", "x/b", "./x", "/x/./b", "/x/b/.."];
    for (const dir of dirs) for (const name of names) assert.equal(facts.join(dir, name), path.join(dir, name), `${dir} + ${name}`);
  });

  it("gives the same bytes for the ensure's own dirs, which are normal (the shortcut's case)", () => {
    const own = [...facts.bases, ...facts.temps];
    assert.ok(own.length >= 2, "the projects dir and the temp root, at least one spelling each");
    for (const dir of own) {
      assert.equal(path.normalize(dir), dir);
      for (const name of names) assert.equal(facts.join(dir, name), path.join(dir, name), `${dir} + ${name}`);
      assert.equal(facts.join(dir, "key"), `${dir}/key`);
    }
  });

  it("joins as path.join does when the Bots' Claude temp dir resolves to / (a link to the root): that spelling is not normal", () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "facts-root-")));
    try {
      const botTmpDir = path.join(root, "bot-tmp");
      fs.mkdirSync(botTmpDir);
      fs.symlinkSync("/", path.join(botTmpDir, `claude-${process.getuid()}`));
      const linked = folderFacts({ claudeBotsDir: path.join(root, "bots"), botTmpDir }, []);
      assert.ok(linked.temps.includes("/"), "the link's resolved spelling is the root");
      // A shortcut that trusted every own dir would write "//key", a rule for no path.
      assert.equal(linked.join("/", "key"), "/key");
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
