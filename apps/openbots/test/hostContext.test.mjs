import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, before, describe, it } from "node:test";

import { ensureBotsSettings } from "../src/control/botsSettings.mjs";
import { MANAGED_ENV, SELF_DRIVING_TOOLS } from "../src/control/botsPolicy.mjs";
import { managedRules, shellStartupEnv } from "../src/control/botsRules.mjs";
import { buildBotsSettings } from "../src/control/botsSettingsMerge.mjs";
import { botsProviderInfo } from "../src/control/botsProviderInfo.mjs";
import { codexHomeSecretDir, controlPaths } from "../src/control/config.mjs";
import { discoverHostAgents, discoverHostSkills, discoverNestedBotSkills, evaluateHostContext, hostMemoryExcludes, hostMemoryFiles, inheritedDirs, transcriptsContext } from "../src/control/hostContext.mjs";
import { dropInvalidPreservedSettings } from "../src/control/settingsShape.mjs";
import { canonicalPath, resolveLayout } from "../src/paths.mjs";
import { builtInInstanceHomes, launcherT3Settings } from "../src/t3Settings.mjs";

const write = (file, text = "x\n", mode = 0o644) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text, { mode });
};

/** A host like this AL2 desktop: $HOME (/link-home) is a symlink to /real/home, with host rules and skills in ~/.claude. */
function hostMachine() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-host-")));
  const realHome = path.join(root, "real", "home");
  fs.mkdirSync(realHome, { recursive: true });
  const linkHome = path.join(root, "link-home");
  fs.symlinkSync(realHome, linkHome);
  const state = path.join(linkHome, "opne-bots-dev");
  const layout = resolveLayout({ dev: true, env: { OPEN_BOTS_DEV_DIR: state } });
  // The walks up from the Bots root stop at this machine's root: above it is the host's (D113).
  const paths = controlPaths(layout, { home: linkHome, ancestorsTop: root });
  write(path.join(realHome, ".claude", "rules", "company-context.md"), "# Company development systems\n");
  write(path.join(realHome, ".claude", "skills", "deploy-it", "SKILL.md"), "---\nname: deploy-it-now\ndescription: d\n---\nbody\n");
  write(path.join(realHome, ".claude", "skills", "shared", "SKILL.md"), "---\nname: shared\n---\n");
  write(path.join(realHome, ".claude", "skills", "team", "review", "SKILL.md"), "body\n");
  write(path.join(realHome, ".claude", "commands", "standup.md"), "do the standup\n");
  write(path.join(realHome, "CLAUDE.md"), "home memory\n");
  // The bots config dir: a wrapper's copy of the rules, and a super user's own skill.
  write(path.join(paths.claudeBotsDir, "rules", "company-context.md"), "# Company development systems\n");
  write(path.join(paths.claudeBotsDir, "skills", "shared", "SKILL.md"), "---\nname: shared\n---\n");
  const bot = path.join(layout.projectsDir, "chief");
  write(path.join(bot, "CLAUDE.md"), "@AGENTS.md\n");
  write(path.join(bot, "AGENTS.md"), "persona\n");
  write(path.join(bot, ".claude", "rules", "own.md"), "the Bot's own rule\n");
  return { root, realHome, linkHome, layout, paths, bot, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

/** The literal part of a glob (before `/**`): what it can match at or below. */
const prefixOf = (glob) => (glob.endsWith("/**") ? glob.slice(0, -3) : glob);
const covers = (glob, file) => (glob.endsWith("/**") ? file.startsWith(`${prefixOf(glob)}/`) : file === glob);

describe("host context kept out of Bot sessions", () => {
  let machine;
  before(() => {
    machine = hostMachine();
  });
  after(() => machine.cleanup());

  it("walks from the Bots root up to /, in both spellings of $HOME", () => {
    const { ancestorsTop, ...launcher } = machine.paths;
    assert.equal(ancestorsTop, machine.root);
    const dirs = inheritedDirs(launcher);
    for (const dir of [machine.layout.projectsDir, machine.linkHome, machine.realHome, path.join(machine.realHome, "opne-bots-dev"), "/"]) assert.ok(dirs.includes(dir), dir);
    assert.ok(!dirs.includes(machine.bot), "never a Bot folder itself");
    // A test's walk ends at its machine's root: nothing above it is read (D113).
    const inTest = inheritedDirs(machine.paths);
    assert.deepEqual(inTest, dirs.filter((dir) => dir === machine.root || dir.startsWith(`${machine.root}/`)));
    assert.ok(inTest.includes(machine.root));
  });

  it("excludes the host's memory and the bots dir's own, never the Bot folder's", () => {
    // The globs read nothing, so they are the launcher's (up to /); the files are read, inside this machine only.
    const { ancestorsTop: _top, ...launcher } = machine.paths;
    const { globs, unsafe } = hostMemoryExcludes(launcher);
    assert.deepEqual(unsafe, []);
    for (const glob of [
      `${machine.realHome}/.claude/rules/**`,
      `${machine.linkHome}/.claude/rules/**`,
      `${machine.realHome}/CLAUDE.md`,
      `${machine.linkHome}/.claude/CLAUDE.md`,
      `${machine.layout.projectsDir}/CLAUDE.md`,
      "/CLAUDE.md",
      "/.claude/rules/**",
      `${machine.paths.claudeBotsDir}/rules/**`,
      `${fs.realpathSync(machine.paths.claudeBotsDir)}/CLAUDE.md`,
    ]) {
      assert.ok(globs.includes(glob), glob);
    }
    const files = hostMemoryFiles(machine.paths);
    for (const file of files) assert.ok(globs.some((glob) => covers(glob, file)), `covered: ${file}`);
    assert.ok(files.includes(path.join(machine.realHome, ".claude", "rules", "company-context.md")));
    assert.ok(files.includes(path.join(machine.paths.claudeBotsDir, "rules", "company-context.md")));
    for (const own of ["CLAUDE.md", "AGENTS.md", ".claude/rules/own.md"]) {
      for (const spelling of [path.join(machine.bot, own), path.join(fs.realpathSync(machine.bot), own)]) {
        assert.ok(!globs.some((glob) => covers(glob, spelling)), `kept: ${spelling}`);
      }
    }
  });

  it("excludes memory below a Bot folder's root, never the root's own", () => {
    const { globs } = hostMemoryExcludes(machine.paths);
    for (const root of [machine.layout.projectsDir, fs.realpathSync(machine.layout.projectsDir)]) {
      for (const glob of [`${root}/*/*/**/CLAUDE.md`, `${root}/*/*/**/CLAUDE.local.md`, `${root}/*/*/**/AGENTS.md`, `${root}/*/*/**/.claude/**`]) assert.ok(globs.includes(glob), glob);
    }
    // Two segments under the root before the file: the Bot's own CLAUDE.md (one segment) is not matched.
    assert.ok(!globs.some((glob) => glob === `${machine.layout.projectsDir}/*/CLAUDE.md`));
  });

  it("finds skills and commands below a Bot folder's root (plain and scoped names), never the root's own", () => {
    write(path.join(machine.bot, "notes", ".claude", "skills", "sneaky", "SKILL.md"), "---\nname: sneaky\n---\n");
    write(path.join(machine.bot, "deep", "a", ".claude", "commands", "planted.md"), "x\n");
    write(path.join(machine.bot, ".claude", "skills", "own", "SKILL.md"), "---\nname: own\n---\n");
    try {
      const found = discoverNestedBotSkills([machine.bot]);
      assert.deepEqual(found.names, ["deep/a:planted", "notes:sneaky", "planted", "sneaky"]);
      assert.equal(found.found.length, 2);
      assert.equal(discoverNestedBotSkills([machine.bot], { maxDirs: 1 }).truncated, true);
      const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
      const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
      for (const name of ["sneaky", "notes:sneaky", "planted"]) assert.equal(settings.skillOverrides[name], "off", name);
      assert.equal(settings.skillOverrides.own, undefined, "the root's own .claude is write-denied, not hidden");
      assert.ok(info.problems.some((problem) => problem.includes("below a Bot folder's root")));
    } finally {
      fs.rmSync(path.join(machine.bot, "notes"), { recursive: true, force: true });
      fs.rmSync(path.join(machine.bot, "deep"), { recursive: true, force: true });
      fs.rmSync(path.join(machine.bot, ".claude", "skills"), { recursive: true, force: true });
    }
  });

  it("finds a nested `.CLAUDE` too: where the filesystem ignores case, it is the `.claude` Claude loads", () => {
    write(path.join(machine.bot, "notes", ".CLAUDE", "skills", "shouty", "SKILL.md"), "---\nname: shouty\n---\n");
    write(path.join(machine.bot, "deep", ".Claude", "agents", "cased-agent.md"), "---\nname: cased-agent\ndescription: d\n---\n");
    try {
      const found = discoverNestedBotSkills([machine.bot]);
      assert.ok(found.names.includes("shouty"), JSON.stringify(found.names));
      assert.ok(found.agents.some((entry) => entry.names.includes("cased-agent")), JSON.stringify(found.agents));
    } finally {
      fs.rmSync(path.join(machine.bot, "notes"), { recursive: true, force: true });
      fs.rmSync(path.join(machine.bot, "deep"), { recursive: true, force: true });
    }
  });

  it("reports agent definitions below a Bot folder's root (not hidden by name: Claude does not load them), never the root's own", () => {
    write(path.join(machine.bot, "notes", ".claude", "agents", "sneaky-agent.md"), "---\nname: sneaky-agent\ndescription: d\npermissionMode: acceptEdits\n---\nbody\n");
    write(path.join(machine.bot, "deep", "a", ".claude", "agents", "team", "x", "in-subfolder.md"), "---\nname: in-subfolder\ndescription: d\n---\n");
    write(path.join(machine.bot, "deep", "a", ".claude", "agents", "readme.md"), "# not an agent: no frontmatter\n");
    write(path.join(machine.bot, "node_modules", "pkg", ".claude", "agents", "pkg-agent.md"), "---\nname: pkg-agent\n---\n");
    write(path.join(machine.bot, ".claude", "agents", "own.md"), "---\nname: own-agent\n---\n");
    try {
      const found = discoverNestedBotSkills([machine.bot]);
      const byDir = Object.fromEntries(found.agents.map((entry) => [path.relative(machine.bot, entry.dir), entry.names]));
      assert.deepEqual(byDir, {
        "deep/a/.claude": ["in-subfolder"],
        "node_modules/pkg/.claude": ["pkg-agent"],
        "notes/.claude": ["sneaky-agent"],
      });
      assert.ok(!found.names.some((name) => name.includes("agent") || name.includes("in-subfolder")), "agent names are not skill names");
      const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
      const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
      assert.equal(settings.skillOverrides["sneaky-agent"], undefined);
      assert.ok(info.problems.some((problem) => problem.includes("agent definitions below a Bot folder's root") && problem.includes("sneaky-agent")));
      assert.ok(!info.problems.some((problem) => problem.includes("own-agent")));
    } finally {
      for (const entry of ["notes", "deep", "node_modules", path.join(".claude", "agents")]) fs.rmSync(path.join(machine.bot, entry), { recursive: true, force: true });
    }
  });

  it("also looks in node_modules (plain, scoped, nested and pnpm layouts), never in .git or through symlinks", () => {
    const skill = (name) => `---\nname: ${name}\n---\nbody\n`;
    write(path.join(machine.bot, "node_modules", "pkg", ".claude", "skills", "nmskill", "SKILL.md"), skill("nmskill"));
    write(path.join(machine.bot, "node_modules", "@scope", "pkg", ".claude", "skills", "scoped", "SKILL.md"), skill("scoped"));
    write(path.join(machine.bot, "node_modules", "a", "node_modules", "b", ".claude", "commands", "nested-cmd.md"));
    write(path.join(machine.bot, "node_modules", ".pnpm", "p@1.0.0", "node_modules", "p", ".claude", "skills", "pnpmskill", "SKILL.md"), skill("pnpmskill"));
    write(path.join(machine.bot, "src", ".claude", "skills", "plain", "SKILL.md"), skill("plain"));
    write(path.join(machine.bot, ".git", "modules", "x", ".claude", "skills", "ingit", "SKILL.md"), skill("ingit"));
    const elsewhere = path.join(machine.root, "elsewhere");
    write(path.join(elsewhere, ".claude", "skills", "viasymlink", "SKILL.md"), skill("viasymlink"));
    fs.symlinkSync(elsewhere, path.join(machine.bot, "node_modules", "linked"));
    try {
      const found = discoverNestedBotSkills([machine.bot]);
      assert.deepEqual(found.names, [
        "nested-cmd",
        "node_modules/.pnpm/p@1.0.0/node_modules/p:pnpmskill",
        "node_modules/@scope/pkg:scoped",
        "node_modules/a/node_modules/b:nested-cmd",
        "node_modules/pkg:nmskill",
        "plain",
        "pnpmskill",
        "scoped",
        "nmskill",
        "src:plain",
      ].sort());
      assert.equal(found.truncated, false);
      assert.ok(!found.names.some((name) => name.includes("ingit") || name.includes("viasymlink")));
      // ensure turns them off, and reports them.
      const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
      const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
      for (const name of ["nmskill", "node_modules/pkg:nmskill", "scoped", "pnpmskill", "nested-cmd"]) assert.equal(settings.skillOverrides[name], "off", name);
      assert.ok(info.problems.some((problem) => problem.includes("node_modules/pkg/.claude") && problem.includes("nmskill")));
    } finally {
      for (const entry of ["node_modules", "src", ".git"]) fs.rmSync(path.join(machine.bot, entry), { recursive: true, force: true });
      fs.rmSync(elsewhere, { recursive: true, force: true });
    }
  });

  it("bounds the node_modules walk by its own budget and depth, per Bot folder", () => {
    const skill = (name) => `---\nname: ${name}\n---\nbody\n`;
    const second = path.join(machine.layout.projectsDir, "second");
    const big = path.join(machine.bot, "node_modules");
    for (let index = 0; index < 60; index += 1) write(path.join(big, `pkg${index}`, "lib", "x.js"));
    write(path.join(big, "pkg3", ".claude", "skills", "late", "SKILL.md"), skill("late"));
    write(path.join(machine.bot, "notes", ".claude", "skills", "early", "SKILL.md"), skill("early"));
    write(path.join(second, "notes", ".claude", "skills", "other", "SKILL.md"), skill("other"));
    write(path.join(big, "a", "node_modules", "b", ".claude", "skills", "deep", "SKILL.md"), skill("deep"));
    try {
      // A tiny module budget cuts the package tree off and says so, but neither the ordinary
      // budget (the Bot's own folders) nor the next Bot folder pays for it.
      const cut = discoverNestedBotSkills([machine.bot, second], { maxDirs: 10, maxModuleDirs: 5 });
      assert.equal(cut.truncated, true);
      assert.ok(cut.names.includes("early") && cut.names.includes("other"), cut.names.join(","));
      assert.ok(!cut.names.includes("late"));
      // The ordinary budget does not count node_modules.
      const tight = discoverNestedBotSkills([machine.bot], { maxDirs: 3, maxModuleDirs: 1000 });
      assert.ok(tight.names.includes("late") && tight.names.includes("deep"), tight.names.join(","));
      assert.equal(tight.truncated, false);
      // Depth below the outermost node_modules: pkg3/.claude is level 1, b/.claude level 3.
      const shallow = discoverNestedBotSkills([machine.bot], { maxModuleDepth: 1 });
      assert.ok(shallow.names.includes("late") && !shallow.names.includes("deep"));
      assert.ok(discoverNestedBotSkills([machine.bot], { maxModuleDepth: 3 }).names.includes("deep"));
      // The default budget reads a real-sized tree without being cut.
      assert.equal(discoverNestedBotSkills([machine.bot]).truncated, false);
    } finally {
      fs.rmSync(big, { recursive: true, force: true });
      fs.rmSync(path.join(machine.bot, "notes"), { recursive: true, force: true });
      fs.rmSync(second, { recursive: true, force: true });
    }
  });

  it("does not write a path with glob syntax as a glob", () => {
    const odd = path.join(machine.root, "odd[dir]", "projects");
    const { globs, unsafe } = hostMemoryExcludes({ projectsDir: odd, claudeBotsDir: machine.paths.claudeBotsDir });
    assert.ok(unsafe.includes(odd) && unsafe.includes(path.dirname(odd)));
    assert.ok(!globs.some((glob) => glob.includes("[")));
  });

  it("finds the host's skills and commands (names Claude lists), but not the bots dir's own", () => {
    const found = discoverHostSkills(machine.paths);
    assert.deepEqual(found.names, ["deploy-it", "deploy-it-now", "standup", "team:review"]);
    assert.equal(found.truncated, false);
    assert.deepEqual(found.sources, [{ dir: path.join(machine.realHome, ".claude"), skills: 3, commands: 1 }]);
    assert.deepEqual(discoverHostSkills(machine.paths, { max: 2 }).names.length, 2);
    assert.equal(discoverHostSkills(machine.paths, { max: 2 }).truncated, true);
  });

  it("denies the host's agent definitions to Bots by name (Agent(<name>) rules), at any depth and through links, not the bots dir's own, not a Bot's", () => {
    const agent = (name) => `---\nname: ${name}\ndescription: d\npermissionMode: acceptEdits\n---\nbody\n`;
    const agents = path.join(machine.realHome, ".claude", "agents");
    const elsewhere = path.join(machine.root, "elsewhere-agents");
    write(path.join(agents, "reviewer.md"), agent("reviewer"));
    write(path.join(agents, "team", "planner.md"), agent("planner"));
    write(path.join(agents, "team", "deep", "er", "est", "deep.md"), agent("deep-agent"));
    write(path.join(agents, ".hidden", "hid.md"), agent("hidden-agent"));
    write(path.join(agents, "node_modules", "pkg", "nm.md"), agent("module-agent"));
    write(path.join(agents, "crlf.md"), "---\r\nname: crlf-agent\r\ndescription: d\r\n---\r\nbody\r\n");
    write(path.join(agents, "quoted.md"), '---\nname: "quoted-agent"\ndescription: d\n---\n');
    write(path.join(elsewhere, "linked.md"), agent("via-link-dir"));
    write(path.join(elsewhere, "file.md"), agent("via-link-file"));
    fs.symlinkSync(elsewhere, path.join(agents, "linkdir"));
    fs.symlinkSync(path.join(elsewhere, "file.md"), path.join(agents, "linkfile.md"));
    fs.symlinkSync(agents, path.join(agents, "team", "loop"));
    fs.symlinkSync(path.join(machine.root, "missing"), path.join(agents, "dangling.md"));
    // Not agents (Claude does not list them): no frontmatter, no name key, a capitalised key, ".MD".
    write(path.join(agents, "README.md"), "# notes\n");
    write(path.join(agents, "noname.md"), "---\ndescription: d\n---\n");
    write(path.join(agents, "upperkey.md"), "---\nName: upper\ndescription: d\n---\n");
    write(path.join(agents, "upper.MD"), agent("upper-ext"));
    write(path.join(machine.paths.claudeBotsDir, "agents", "shared-agent.md"), agent("shared-agent"));
    write(path.join(agents, "shared-agent.md"), agent("shared-agent"));
    write(path.join(machine.bot, ".claude", "agents", "own-agent.md"), agent("own-agent"));
    try {
      const found = discoverHostAgents(machine.paths);
      assert.deepEqual(found.names, ["crlf-agent", "deep-agent", "hidden-agent", "module-agent", "planner", "quoted-agent", "reviewer", "via-link-dir", "via-link-file"]);
      assert.deepEqual(found.reasons, [], "every name can be a rule, nothing was cut off");
      assert.deepEqual(found.sources, [{ dir: path.join(machine.realHome, ".claude"), agents: 10 }]);
      const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
      const file = path.join(machine.paths.claudeBotsDir, "settings.json");
      const settings = JSON.parse(fs.readFileSync(file, "utf8"));
      const denied = settings.permissions.deny.filter((rule) => rule.startsWith("Agent("));
      assert.deepEqual(denied, found.names.map((name) => `Agent(${name})`));
      assert.ok(!settings.permissions.deny.includes("Agent"));
      // Workflow is denied always (it only runs in the background, SELF_DRIVING_TOOLS), not for the host agents.
      assert.ok(settings.permissions.deny.includes("Workflow"));
      assert.equal(info.hostContext.hiddenAgents, 9);
      assert.equal(info.hostContext.agentTool, "enabled");
      // The host drops one: the rule goes with it; the user's own rule stays.
      settings.permissions.deny.push("Agent(mine)");
      fs.writeFileSync(file, JSON.stringify(settings));
      fs.rmSync(path.join(agents, "reviewer.md"));
      ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
      const again = JSON.parse(fs.readFileSync(file, "utf8")).permissions.deny.filter((rule) => rule.startsWith("Agent("));
      assert.ok(!again.includes("Agent(reviewer)") && again.includes("Agent(deep-agent)") && again.at(-1) === "Agent(mine)");
    } finally {
      fs.rmSync(agents, { recursive: true, force: true });
      fs.rmSync(elsewhere, { recursive: true, force: true });
      fs.rmSync(path.join(machine.paths.claudeBotsDir, "agents"), { recursive: true, force: true });
      fs.rmSync(path.join(machine.bot, ".claude", "agents"), { recursive: true, force: true });
    }
  });

  it("denies the Agent and Workflow tools outright while a host agent cannot be denied by name, and restores them after", () => {
    const agents = path.join(machine.realHome, ".claude", "agents");
    const agent = (name) => `---\nname: ${name}\ndescription: d\n---\nbody\n`;
    const state = () => {
      const settings = JSON.parse(fs.readFileSync(path.join(machine.paths.claudeBotsDir, "settings.json"), "utf8"));
      return { deny: settings.permissions.deny, tools: ["Agent", "Workflow"].filter((rule) => settings.permissions.deny.includes(rule)) };
    };
    const cases = [
      ["a name with a space", () => write(path.join(agents, "odd.md"), agent("odd agent")), /odd\.md: name "odd agent" cannot be written as a permission rule/],
      ["a name with a parenthesis", () => write(path.join(agents, "paren.md"), agent("par(en)")), /name "par\(en\)" cannot be/],
      ["a flow-style frontmatter", () => write(path.join(agents, "flow.md"), "---\n{name: flow-name, description: d}\n---\n"), /YAML the scan does not read/],
      ["a block scalar name", () => write(path.join(agents, "block.md"), "---\nname: >\n  block-name\ndescription: d\n---\n"), /anchor, alias, tag, block or flow value/],
      ["a frontmatter with no end", () => write(path.join(agents, "open.md"), "---\nname: open-agent\n"), /opens and never ends/],
      ["a BOM and two name keys", () => write(path.join(agents, "dup.md"), "\uFEFF---\nname: dup-first\nname: dup-second\ndescription: d\n---\n"), /more than one name key/],
    ];
    try {
      write(path.join(agents, "fine.md"), agent("fine-agent"));
      for (const [label, plant, reason] of cases) {
        plant();
        const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
        assert.deepEqual(state().tools, ["Agent", "Workflow"], label);
        assert.ok(state().deny.includes("Agent(fine-agent)"), `${label}: the names that can be rules are still denied`);
        assert.equal(info.hostContext.agentTool, "denied", label);
        assert.ok(info.hostContext.agentToolReasons.some((text) => reason.test(text)), `${label}: ${info.hostContext.agentToolReasons.join(" | ")}`);
        assert.ok(info.problems.some((problem) => problem.includes("Agent and Workflow tools are denied")), label);
        fs.rmSync(agents, { recursive: true, force: true });
        write(path.join(agents, "fine.md"), agent("fine-agent"));
        const after = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
        assert.deepEqual(state().tools, ["Workflow"], `${label}: the Agent tool is restored on the next ensure (Workflow stays denied: it only runs in the background)`);
        assert.equal(after.hostContext.agentTool, "enabled", label);
        assert.deepEqual(botsProviderInfo(machine.paths).hostContext.agentToolReasons, [], label);
      }
    } finally {
      fs.rmSync(agents, { recursive: true, force: true });
    }
  });

  it("reads every frontmatter spelling Claude 2.1.296 lists (checked by listing them) or fails closed", () => {
    const agents = path.join(machine.realHome, ".claude", "agents");
    const fm = (body, { open = "---", close = "---" } = {}) => `${open}\n${body}\ndescription: d\n${close}\nbody\n`;
    // [label, file text, names it must yield]
    const named = [
      ["a BOM before ---", "\uFEFF---\nname: bom-agent\ndescription: d\n---\nbody\n", "bom-agent"],
      ["--- with trailing blanks on both lines", fm("name: trail-agent", { open: "--- ", close: "--- " }), "trail-agent"],
      ["--- with a trailing tab", fm("name: tab-agent", { open: "---\t", close: "---\t" }), "tab-agent"],
      ["a tab after the colon", fm("name:\ttab-colon"), "tab-colon"],
      ["a space before the colon", fm("name : space-colon"), "space-colon"],
      ["CRLF line endings", "---\r\nname: crlf-agent\r\ndescription: d\r\n---\r\nbody\r\n", "crlf-agent"],
      ["a quoted name", fm("name: 'single-quoted'"), "single-quoted"],
      ["a trailing comment", fm("name: commented # note"), "commented"],
      ["an end with no newline", "---\nname: no-newline\ndescription: d\n---", "no-newline"],
      ["a capitalised Name beside name", fm("Name: wrong-case\nname: right-case"), "right-case"],
      ["a document after the first one", "---\nname: first-doc\ndescription: d\n---\nname: second-doc\n---\n", "first-doc"],
      ["leading blank lines (Claude does not list it)", "\n\n---\nname: lead-blank\ndescription: d\n---\n", "lead-blank"],
      ["a comment after the opening ---", fm("name: open-comment", { open: "--- # note" }), "open-comment"],
    ];
    const unknown = [
      ["two name keys (Claude takes the last)", fm("name: dup-first\nname: dup-second"), /more than one name key/],
      ["two name keys, CRLF", "---\r\nname: a\r\nname: b\r\ndescription: d\r\n---\r\n", /more than one name key/],
      ["CR-only line endings", "---\rname: cr\rdescription: d\r---\rbody\r", /CR-only/],
      ["an end of ... instead of ---", fm("name: dots", { close: "..." }), /opens and never ends/],
      ["a name that is an anchor", fm("name: &an anchored"), /anchor, alias, tag/],
      ["a name that is an alias", fm("base: &n aliased\nname: *n"), /anchor, alias, tag/],
      ["a complex key", fm("? name\n: complex"), /YAML the scan does not read/],
      ["a merge key", fm("<<: {name: merged}"), /YAML the scan does not read/],
      ["a merge through an anchor", fm("base: &b {name: merged}\n<<: *b"), /name key inside a flow mapping or an anchor/],
      ["a name only in a nested mapping", fm("meta:\n  name: nested-only"), /nested or flow mapping/],
      ["a name in a nested mapping and a root name", fm("meta:\n  name: nested\nname: top"), /nested or flow mapping/],
      ["a quoted key", fm('"name": quoted-key'), /YAML the scan does not read/],
      ["a JSON frontmatter", '---\n{"name": "json", "description": "d"}\n---\n', /YAML the scan does not read/],
      ["the value on the next line", fm("name:\n  next-line"), /no value on its line/],
      ["a tagged name", fm("name: !!str tagged"), /anchor, alias, tag/],
      ["a --- inside a line before the name", "---\ndescription: a --- b\nname: mid-line\n---\n", /--- inside the frontmatter/],
      ["text after the closing ---", "---\nname: close-text\ndescription: d\n--- tail\nbody\n", /--- inside the frontmatter/],
      ["text after the opening ---", fm("name: open-tag", { open: "--- !tag" }), /text after the opening/],
      ["an indented frontmatter", "---\n  name: indented\n  description: d\n---\n", /indented mapping/],
      ["a name inside a literal block", fm("description: |\n  name: in-literal\nname: real"), /nested or flow mapping/],
      ["a stray document marker", fm("name: stray\n...\nmore: x"), /YAML the scan does not read/],
      ["a root sequence", fm("- name: listed"), /YAML the scan does not read/],
      ["a frontmatter past what the scan reads", `---\nname: big\ndescription: ${"x".repeat(70 * 1024)}\n`, /longer than the scan reads/],
    ];
    // Not agents (Claude does not list them): the scan says nothing about them.
    const nothing = [
      ["no frontmatter", "# a note\n"],
      ["no name key", fm("tools: Bash")],
      ["an empty frontmatter", "---\n---\nname: not-a-key\n---\n"],
      ["a capitalised Name only", fm("Name: wrong-case")],
    ];
    try {
      for (const [label, text, expected] of named) {
        fs.rmSync(agents, { recursive: true, force: true });
        write(path.join(agents, "case.md"), text);
        const found = discoverHostAgents(machine.paths);
        assert.deepEqual([found.names, found.reasons], [[expected], []], label);
      }
      for (const [label, text, reason] of unknown) {
        fs.rmSync(agents, { recursive: true, force: true });
        write(path.join(agents, "case.md"), text);
        const found = discoverHostAgents(machine.paths);
        assert.equal(found.reasons.length, 1, `${label}: ${found.reasons.join(" | ")}`);
        assert.match(found.reasons[0], reason, label);
      }
      for (const [label, text] of nothing) {
        fs.rmSync(agents, { recursive: true, force: true });
        write(path.join(agents, "case.md"), text);
        const found = discoverHostAgents(machine.paths);
        assert.deepEqual([found.names, found.reasons], [[], []], label);
      }
    } finally {
      fs.rmSync(agents, { recursive: true, force: true });
    }
  });

  it("fails closed on a host agents folder it cannot read or bound (cut off, too deep, unreadable), and survives link loops", () => {
    const agents = path.join(machine.realHome, ".claude", "agents");
    const agent = (name) => `---\nname: ${name}\ndescription: d\n---\n`;
    try {
      for (let index = 0; index < 12; index += 1) write(path.join(agents, `a${index}.md`), agent(`agent-${index}`));
      assert.deepEqual(discoverHostAgents(machine.paths).reasons, []);
      const cut = discoverHostAgents(machine.paths, { maxEntries: 5 });
      assert.ok(cut.reasons.some((reason) => reason.includes("not scanned in full")), cut.reasons.join(" | "));
      // Levels past the bound are not entered, and said so.
      write(path.join(agents, "l1", "l2", "l3", "l4", "deep.md"), agent("too-deep"));
      assert.ok(discoverHostAgents(machine.paths, { maxDepth: 3 }).reasons.some((reason) => reason.includes("not scanned in full")));
      assert.deepEqual(discoverHostAgents(machine.paths, { maxDepth: 4 }).reasons, []);
      assert.ok(discoverHostAgents(machine.paths, { maxDepth: 4 }).names.includes("too-deep"));
      // A link back to a folder already walked is followed once.
      fs.symlinkSync(agents, path.join(agents, "l1", "back"));
      assert.deepEqual(discoverHostAgents(machine.paths).reasons, []);
      // An unreadable folder (not as root, which reads everything).
      if (process.getuid?.() !== 0) {
        write(path.join(agents, "locked", "hidden.md"), agent("locked-agent"));
        fs.chmodSync(path.join(agents, "locked"), 0o000);
        try {
          assert.ok(discoverHostAgents(machine.paths).reasons.some((reason) => reason.includes("locked") && reason.includes("not readable")));
        } finally {
          fs.chmodSync(path.join(agents, "locked"), 0o755);
        }
      }
      // The cap on names.
      assert.ok(discoverHostAgents(machine.paths, { max: 3 }).reasons.some((reason) => reason.includes("more than 3 host agents")));
      // Links cannot lead the walk into a big tree: a folder of many files costs the budget, not the folder
      // (entries are read a few at a time), and a link to a parent of agents/ is cut off the same way.
      const big = path.join(machine.root, "big-tree");
      fs.mkdirSync(big, { recursive: true });
      for (let index = 0; index < 3000; index += 1) fs.writeFileSync(path.join(big, `f${index}.txt`), "");
      fs.symlinkSync(big, path.join(agents, "biglink"));
      const started = Date.now();
      const linked = discoverHostAgents(machine.paths, { maxEntries: 100 });
      assert.ok(linked.reasons.some((reason) => reason.includes("not scanned in full")), linked.reasons.join(" | "));
      assert.ok(Date.now() - started < 2000);
      fs.rmSync(path.join(agents, "biglink"));
      fs.rmSync(big, { recursive: true, force: true });
      fs.symlinkSync(path.join(machine.realHome, ".claude"), path.join(agents, "up"));
      write(path.join(machine.realHome, ".claude", "projects", "p", "session.jsonl"), "{}\n");
      assert.deepEqual(discoverHostAgents(machine.paths).reasons, [], "a link to the parent is one more folder, walked once, without agents in it");
      fs.rmSync(path.join(agents, "up"));
      // The budget is shared by all agents folders of one ensure.
      write(path.join(machine.layout.projectsDir, ".claude", "agents", "second.md"), agent("second-agent"));
      try {
        const total = discoverHostAgents(machine.paths, { maxTotalEntries: 14 });
        assert.ok(total.reasons.some((reason) => reason.includes("over all agents folders")), total.reasons.join(" | "));
        assert.deepEqual(discoverHostAgents(machine.paths).reasons, []);
      } finally {
        fs.rmSync(path.join(machine.layout.projectsDir, ".claude"), { recursive: true, force: true });
      }
      // A FIFO or a directory named *.md is never opened.
      if (process.platform !== "win32") {
        execFileSync("mkfifo", [path.join(agents, "fifo.md")]);
        fs.mkdirSync(path.join(agents, "dir.md"));
        assert.deepEqual(discoverHostAgents(machine.paths).reasons, []);
      }
    } finally {
      fs.rmSync(agents, { recursive: true, force: true });
    }
  });

  it("writes claudeMdExcludes and skillOverrides into the bots settings, keeps the user's own, and write-denies tools/", () => {
    const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(settings.claudeMdExcludes.includes(`${machine.realHome}/.claude/rules/**`));
    assert.deepEqual(settings.skillOverrides, { "deploy-it": "off", "deploy-it-now": "off", standup: "off", "team:review": "off" });
    assert.equal(info.hostContext.hiddenSkills, 4);
    assert.ok(info.hostContext.claudeMdExcludes > 10);
    for (const spelling of [machine.paths.toolsDir, fs.realpathSync(path.dirname(machine.paths.toolsDir)) + "/tools"]) {
      assert.ok(settings.permissions.deny.includes(`Edit(/${spelling}/**)`), spelling);
      assert.ok(settings.sandbox.filesystem.denyWrite.includes(spelling), spelling);
    }

    // The user's own entries stay; ours win over a hand edit; a skill the host dropped is shown again.
    settings.skillOverrides = { ...settings.skillOverrides, standup: "on", "my-choice": "name-only" };
    settings.claudeMdExcludes.push("/opt/team/CLAUDE.md");
    fs.writeFileSync(file, JSON.stringify(settings));
    fs.rmSync(path.join(machine.realHome, ".claude", "commands"), { recursive: true });
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(again.skillOverrides, { "deploy-it": "off", "deploy-it-now": "off", "team:review": "off", "my-choice": "name-only" });
    assert.ok(again.claudeMdExcludes.includes("/opt/team/CLAUDE.md"));
    assert.equal(again.claudeMdExcludes.filter((glob) => glob === `${machine.realHome}/.claude/rules/**`).length, 1, "not repeated");
    assert.ok(!botsProviderInfo(machine.paths).unmanagedSettingsKeys.includes("skillOverrides"));
  });

  it("denies the Skill tool (no skill can pre-approve tools or run hooks), re-asserts it, and keeps bare asks off Bash and the edit tools", () => {
    const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.ok(settings.permissions.deny.includes("Skill"));
    assert.equal(info.hostContext.skillTool, "denied");
    assert.equal(botsProviderInfo(machine.paths).hostContext.skillTool, "denied");
    // Claude evaluates ask before allow: a bare ask on these would beat T3's session-wide allow
    // rule ("Allow this session") and ask again on every call (verify:bots-offline (s)).
    for (const tool of ["Bash", "WebFetch", "WebSearch", "Write", "Edit", "NotebookEdit"]) {
      assert.ok(!settings.permissions.ask.includes(tool), `no bare ask on ${tool}`);
      assert.ok(!(settings.permissions.allow ?? []).includes(tool), `no bare allow on ${tool}`);
    }
    // A hand edit does not lift it.
    settings.permissions.deny = settings.permissions.deny.filter((rule) => rule !== "Skill");
    fs.writeFileSync(file, JSON.stringify(settings));
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(again.permissions.deny.filter((rule) => rule === "Skill").length, 1);
  });

  it("denies the tools that schedule a prompt or message another session, re-asserts them, and keeps routines out of them", () => {
    for (const name of ["CronCreate", "CronDelete", "CronList", "ScheduleWakeup", "SendMessage", "ListAgents", "ListPeers", "RemoteTrigger", "Monitor", "PushNotification", "TeamCreate", "TeamDelete"]) {
      assert.ok(SELF_DRIVING_TOOLS.includes(name), name);
    }
    const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const name of SELF_DRIVING_TOOLS) {
      assert.ok(settings.permissions.deny.includes(name), name);
      assert.ok(!settings.permissions.ask.includes(name) && !(settings.permissions.allow ?? []).includes(name), `${name} is neither asked nor allowed`);
    }
    assert.equal(info.hostContext.selfDrivingTools, "denied");
    assert.equal(botsProviderInfo(machine.paths).hostContext.selfDrivingTools, "denied");
    // T3's scheduler is the routines' (through the adapter, with schedule_task denied to the agent): nothing here names it.
    assert.ok(settings.permissions.deny.includes("mcp__t3-code__schedule_task"));
    // A hand edit does not lift them.
    settings.permissions.deny = settings.permissions.deny.filter((rule) => !SELF_DRIVING_TOOLS.includes(rule));
    fs.writeFileSync(file, JSON.stringify(settings));
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    for (const name of SELF_DRIVING_TOOLS) assert.equal(again.permissions.deny.filter((rule) => rule === name).length, 1, name);
  });

  it("turns background tasks, workflows and background MCP tasks off in every Bot session's env, keeps the user's env, and re-asserts it", () => {
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(MANAGED_ENV, { CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1", CLAUDE_CODE_DISABLE_WORKFLOWS: "1", CLAUDE_CODE_DISABLE_MCP_TASK_BACKGROUND: "1", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1", CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: "1" });
    for (const [name, value] of Object.entries(MANAGED_ENV)) assert.equal(settings.env[name], value, name);
    assert.ok(settings.permissions.deny.includes("Workflow"));
    // A wrapper's AWS_REGION stays; a hand edit that turns them back on does not survive the next ensure.
    settings.env = { AWS_REGION: "us-west-2", CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "0" };
    fs.writeFileSync(file, JSON.stringify(settings));
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.deepEqual(again.env, { AWS_REGION: "us-west-2", ...MANAGED_ENV, ...shellStartupEnv(machine.paths) });
    // A non-object env (Claude would void the whole file) is replaced.
    fs.writeFileSync(file, JSON.stringify({ ...again, env: "x" }));
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(JSON.parse(fs.readFileSync(file, "utf8")).env, { ...MANAGED_ENV, ...shellStartupEnv(machine.paths) });
  });

  it("pins every Bot shell's startup files: ZDOTDIR an empty read-only dir the Bot can't write, BASH_ENV and ENV /dev/null; a planted file is removed and a hand edit re-asserted", () => {
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const dir = machine.paths.botsZdotdir;
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(settings.env.ZDOTDIR, fs.realpathSync(dir));
    assert.equal(settings.env.BASH_ENV, "/dev/null");
    assert.equal(settings.env.ENV, "/dev/null");
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.equal(fs.statSync(dir).mode & 0o777, 0o555);
    // Write-denied to Bots, by the sandbox and by rule, in every spelling.
    assert.ok(settings.sandbox.filesystem.denyWrite.includes(fs.realpathSync(dir)), "sandbox denyWrite");
    assert.ok(settings.permissions.deny.some((rule) => rule.startsWith("Write(") && rule.includes(path.basename(dir))), "Write deny");
    // A file that got in (the user, a tool) is removed and named; a hand edit of the env is undone.
    fs.chmodSync(dir, 0o755);
    fs.writeFileSync(path.join(dir, ".zshenv"), "touch /tmp/planted\n");
    settings.env.ZDOTDIR = "/tmp";
    delete settings.env.BASH_ENV;
    fs.writeFileSync(file, JSON.stringify(settings));
    const result = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(fs.readdirSync(dir), []);
    assert.ok(result.problems.some((problem) => problem.includes(".zshenv") && problem.includes("removed")), JSON.stringify(result.problems));
    const again = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(again.env.ZDOTDIR, fs.realpathSync(dir));
    assert.equal(again.env.BASH_ENV, "/dev/null");
  });

  it("owns the model keys and the output style a wrapper seeds, keeps its Bedrock overrides, and reports the models that resolve", () => {
    const file = path.join(machine.paths.claudeBotsDir, "settings.json");
    ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    assert.deepEqual(botsProviderInfo(machine.paths, { env: {} }).models, { restricted: false, available: [], source: null, hostHaiku: null });
    // The host's own default Haiku (the launcher's environment): what titles run on.
    assert.equal(botsProviderInfo(machine.paths, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" } }).models.hostHaiku, "claude-haiku-5-5");
    const seeded = JSON.parse(fs.readFileSync(file, "utf8"));
    const overrides = { "claude-haiku-4-5": "global.anthropic.claude-haiku-4-5-20251001-v1:0", "claude-sonnet-5-5": "global.anthropic.claude-sonnet-5-5", "claude-opus-5-5[1m]": "global.anthropic.claude-opus-5-5[1m]" };
    // What a wrapper may seed (real-Claude QA RC-03/RC-16).
    Object.assign(seeded, { model: "global.anthropic.claude-opus-5-5[1m]", fallbackModel: ["global.anthropic.claude-opus-5[1m]"], enforceAvailableModels: true, modelOverrides: overrides, outputStyle: "Concise", includeCoAuthoredBy: false });
    fs.writeFileSync(file, JSON.stringify(seeded));
    const info = ensureBotsSettings(machine.paths, { env: { PATH: "/usr/bin:/bin" } });
    const settings = JSON.parse(fs.readFileSync(file, "utf8"));
    assert.equal(Object.hasOwn(settings, "model"), false);
    assert.equal(Object.hasOwn(settings, "fallbackModel"), false);
    assert.equal(settings.outputStyle, "default");
    assert.deepEqual(settings.modelOverrides, overrides);
    assert.equal(settings.enforceAvailableModels, true);
    assert.equal(settings.includeCoAuthoredBy, false);
    assert.deepEqual(info.models, { restricted: true, available: ["claude-haiku-4-5", "claude-opus-5-5[1m]", "claude-sonnet-5-5"], source: "modelOverrides", hostHaiku: null });
    assert.deepEqual(botsProviderInfo(machine.paths, { env: { PATH: "/usr/bin:/bin" } }).models, info.models);
    // The host's Haiku as a Bedrock id maps back to its listed slug; an unlisted one is none.
    assert.equal(botsProviderInfo(machine.paths, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "global.anthropic.claude-haiku-4-5-20251001-v1:0" } }).models.hostHaiku, "claude-haiku-4-5");
    assert.equal(botsProviderInfo(machine.paths, { env: { ANTHROPIC_DEFAULT_HAIKU_MODEL: "claude-haiku-5-5" } }).models.hostHaiku, null);
    // The owned keys are not reported as the host's.
    for (const key of ["model", "fallbackModel", "outputStyle", "env"]) assert.ok(!info.unmanagedSettingsKeys.includes(key), key);
    assert.ok(info.unmanagedSettingsKeys.includes("modelOverrides"));
    delete settings.modelOverrides;
    delete settings.enforceAvailableModels;
    delete settings.includeCoAuthoredBy;
    fs.writeFileSync(file, JSON.stringify(settings));
  });

  it("read-denies the host's secrets and write-denies the Bots' PATH dirs, in both $HOME spellings", () => {
    const tool = path.join(machine.realHome, ".wrapper", "bin");
    fs.mkdirSync(tool, { recursive: true });
    const rules = managedRules(machine.paths, { pathWriteDenied: [tool, path.dirname(tool), "/opt/node/bin", machine.linkHome, path.dirname(machine.realHome)] });
    // The dedicated $HOME (a Bot shell's `~`, FOUNDATION §11h) gets the same list as the user's home, in both spellings.
    assert.equal(machine.paths.dedicatedHome, true);
    const serverHomes = [machine.paths.serverHome, canonicalPath(machine.paths.serverHome)];
    assert.ok(serverHomes[0] !== serverHomes[1], "the dedicated home sits under the $HOME symlink here");
    for (const home of [machine.linkHome, machine.realHome, ...serverHomes]) {
      const dirs = [".claude", ".codex", ".aws", ".ssh", ".config/gh", ".config/gcloud", ".config/op", ".azure", ".docker", ".kube", ".gnupg", ".password-store", ".local/share/keyrings", ".t3/userdata", ".cache/claude-cli-nodejs"];
      for (const secret of dirs) {
        assert.ok(rules.deny.includes(`Read(/${home}/${secret}/**)`), `${home}/${secret}`);
        assert.ok(rules.sandboxDenyRead.includes(`${home}/${secret}`), `sandbox ${home}/${secret}`);
      }
      const files = [".netrc", ".npmrc", ".git-credentials", ".config/git/credentials", ".cargo/credentials", ".cargo/credentials.toml"];
      for (const file of files) assert.ok(rules.deny.includes(`Read(/${home}/${file})`) && rules.sandboxDenyRead.includes(`${home}/${file}`), file);
      // A realpath under the real home is denied as typed under the linked one too.
      if (serverHomes.includes(home)) continue;
      for (const dir of [`${home}/.wrapper/bin`, `${home}/.wrapper`]) {
        assert.ok(rules.deny.includes(`Edit(/${dir}/**)`) && rules.sandboxDenyWrite.includes(dir), dir);
      }
    }
    assert.ok(rules.deny.includes("Edit(//opt/node/bin/**)"));
    // With the dedicated $HOME, the user's whole home is hidden from a sandboxed shell (what
    // blockReadsOutsideWorkingDirectories did while it was $HOME), in both spellings; never as a Read() rule.
    for (const home of [machine.linkHome, machine.realHome]) {
      assert.ok(rules.sandboxDenyRead.includes(home), `sandbox hides ${home}`);
      assert.ok(!rules.deny.includes(`Read(/${home}/**)`), `no Read rule for ${home}`);
    }
    const ownHome = managedRules({ ...machine.paths, dedicatedHome: false, homes: [machine.linkHome], serverHome: machine.linkHome }, {});
    assert.ok(!ownHome.sandboxDenyRead.includes(machine.linkHome) && !ownHome.sandboxDenyRead.includes(machine.realHome), "with the user's own HOME, blockReads hides it");
    // Never a home, or a folder above the Bot folders.
    assert.ok(!rules.deny.includes(`Edit(/${machine.linkHome}/**)`) && !rules.deny.includes(`Edit(/${machine.realHome}/**)`));
    assert.ok(!rules.sandboxDenyWrite.includes(path.dirname(machine.realHome)));
  });

  it("read-denies $CODEX_HOME when it is set elsewhere, in every spelling, but never a home or the Bots' own folders", () => {
    const real = path.join(machine.realHome, "codex-home");
    fs.mkdirSync(real, { recursive: true });
    const viaLink = path.join(machine.linkHome, "codex-home");
    const outside = path.join(machine.root, "elsewhere", "codex");
    for (const [codexHome, expected] of [
      [viaLink, [viaLink, real]],
      [outside, [outside]],
    ]) {
      const paths = controlPaths(machine.layout, { home: machine.linkHome, env: { CODEX_HOME: codexHome } });
      assert.ok(paths.hostSecretDirs.includes(codexHome), codexHome);
      const rules = managedRules(paths);
      for (const dir of expected) assert.ok(rules.deny.includes(`Read(/${dir}/**)`) && rules.sandboxDenyRead.includes(dir), dir);
    }
    // Unset, empty, relative, `/`, a home (either spelling), the state root, the Bots root or a folder above it: no entry.
    const homeEntries = controlPaths(machine.layout, { home: machine.linkHome, env: {} }).hostSecretDirs;
    for (const value of [undefined, "", "  ", "codex", "/", machine.linkHome, machine.realHome, machine.layout.root, machine.layout.projectsDir, path.dirname(machine.realHome)]) {
      const paths = controlPaths(machine.layout, { home: machine.linkHome, env: value === undefined ? {} : { CODEX_HOME: value } });
      assert.deepEqual(paths.hostSecretDirs, homeEntries, String(value));
    }
    assert.equal(codexHomeSecretDir({ CODEX_HOME: `${viaLink}/` }, { home: machine.linkHome, root: machine.layout.root, projectsDir: machine.layout.projectsDir }), viaLink);
    // ~/.codex is always on the list, whatever CODEX_HOME says.
    assert.ok(homeEntries.includes(path.join(machine.linkHome, ".codex")));
  });

  it("reports where T3's text generation runs in GET /v1/bots-provider (from T3's settings.json)", () => {
    assert.equal(botsProviderInfo(machine.paths).textGeneration.warning, null);
    fs.mkdirSync(path.dirname(machine.paths.t3SettingsFile), { recursive: true });
    fs.writeFileSync(machine.paths.t3SettingsFile, JSON.stringify({ providerInstances: { codex: { driver: "codex" } } }));
    assert.match(botsProviderInfo(machine.paths).textGeneration.warning, /"codex"/);
    fs.writeFileSync(machine.paths.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": { driver: "claudeAgent", enabled: true, config: { homePath: machine.paths.claudeBotsDir } } }, textGenerationModelSelection: { instanceId: "claude-bots", model: "claude-haiku-5-5" } }));
    assert.deepEqual(botsProviderInfo(machine.paths, { env: {} }).textGeneration, { instanceId: "claude-bots", model: "claude-haiku-5-5", botsInstance: true, pinned: true, projectOverrides: [], warning: null, reason: null });
    // An older launcher's pin (Haiku 4.5) is not the one this launcher writes.
    fs.writeFileSync(machine.paths.t3SettingsFile, JSON.stringify({ providerInstances: { "claude-bots": { driver: "claudeAgent", enabled: true, config: { homePath: machine.paths.claudeBotsDir } } }, textGenerationModelSelection: { instanceId: "claude-bots", model: "claude-haiku-4-5" } }));
    assert.equal(botsProviderInfo(machine.paths, { env: {} }).textGeneration.pinned, false);
    fs.rmSync(machine.paths.t3SettingsFile);
  });

  it("reports T3's built-in codex and claudeAgent in GET /v1/bots-provider: quiet as the launcher writes them, a warning once one is back on", () => {
    // No settings file yet: nothing known.
    assert.deepEqual(botsProviderInfo(machine.paths).builtInInstances, { instances: [], projectOverrides: [], warning: null });
    fs.mkdirSync(path.dirname(machine.paths.t3SettingsFile), { recursive: true });
    const homes = builtInInstanceHomes(machine.paths.builtInHomesDir);
    assert.equal(homes.claudeAgent, path.join(machine.layout.t3Home, "builtin-homes", "claudeAgent"));
    const launched = launcherT3Settings({}, { builtInHomes: homes });
    fs.writeFileSync(machine.paths.t3SettingsFile, JSON.stringify(launched));
    assert.equal(botsProviderInfo(machine.paths).builtInInstances.warning, null);
    // A user re-enabled T3's own Claude in T3's UI and cleared its home.
    fs.writeFileSync(machine.paths.t3SettingsFile, JSON.stringify({ ...launched, providerInstances: { ...launched.providerInstances, claudeAgent: { driver: "claudeAgent", enabled: true } } }));
    const reEnabled = botsProviderInfo(machine.paths).builtInInstances;
    assert.deepEqual(reEnabled.instances.find((entry) => entry.instanceId === "claudeAgent"), { instanceId: "claudeAgent", enabled: true, configured: true, isolated: false });
    assert.match(reEnabled.warning, /your own ~\/\.claude/);
    fs.rmSync(machine.paths.t3SettingsFile);
    // The empty homes are secret dirs: read-denied to Bots like the T3 secret store.
    assert.ok(machine.paths.secretDirs.includes(machine.paths.builtInHomesDir));
    // And the $HOME the server and Bot sessions run with (FOUNDATION §11h).
    assert.deepEqual(botsProviderInfo(machine.paths).serverHome, { path: path.join(machine.layout.root, "home"), dedicated: true });
    assert.ok(botsProviderInfo(machine.paths, { env: { PATH: "/usr/bin:/bin", OPEN_BOTS_PROVIDER_ENV: "WRAPPER_SKIP_SETUP=1" } }).providerEnvironment.some((entry) => entry.name === "WRAPPER_SKIP_SETUP"));
  });

  it("reports and drops user entries Claude would reject (one bad value voids the whole file)", () => {
    const settings = { skillOverrides: { a: "off", b: "hidden", c: 1 }, claudeMdExcludes: ["/x/CLAUDE.md", 5] };
    const dropped = dropInvalidPreservedSettings(settings);
    assert.deepEqual(settings, { skillOverrides: { a: "off" }, claudeMdExcludes: ["/x/CLAUDE.md"] });
    assert.deepEqual(
      dropped.map((drop) => drop.key),
      ["skillOverrides.b", "skillOverrides.c", "claudeMdExcludes (non-string entries)"],
    );
    assert.deepEqual(dropInvalidPreservedSettings({ skillOverrides: "off", claudeMdExcludes: "x" }).map((drop) => drop.key), ["skillOverrides", "claudeMdExcludes"]);
    // buildBotsSettings never writes an invalid entry either, nor __proto__.
    const rules = managedRules(machine.paths, { hostSkills: ["__proto__", "x"] });
    const built = buildBotsSettings({ skillOverrides: { y: "nope", z: "on" } }, {}, rules);
    assert.deepEqual(built.skillOverrides, { x: "off", z: "on" });
  });
});

describe("verify check (f): host context in a session transcript", () => {
  let dir;
  before(() => {
    dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-hostctx-")));
  });
  after(() => fs.rmSync(dir, { recursive: true, force: true }));

  const transcript = (name, lines) => {
    const file = path.join(dir, `${name}.jsonl`);
    fs.writeFileSync(file, `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`);
    return { file, size: fs.statSync(file).size };
  };
  const bot = "/s/projects/chief";
  const hostFiles = ["/real/home/.claude/rules/company-context.md", "/real/home/CLAUDE.md"];
  const check = (files) =>
    evaluateHostContext({ context: transcriptsContext(files), botDirs: [bot], hostSkills: ["deploy-it", "standup"], hostFiles, transcripts: files.map((f) => f.file) });

  it("passes when only the Bot folder's memory and no host skill loaded", () => {
    const file = transcript("clean", [
      { type: "attachment", attachment: { type: "instructions", files: [{ path: `${bot}/CLAUDE.md`, type: "Project", content: "@AGENTS.md" }, { path: `${bot}/AGENTS.md`, type: "Project" }] } },
      { type: "attachment", attachment: { type: "skill_listing", names: ["init", "review"], skillCount: 2 } },
    ]);
    const result = check([file]);
    assert.equal(result.ok, true, result.detail);
    assert.match(result.detail, /2 skills listed, none of the 2 host skills/);
  });

  it("fails on host memory, a host skill, or a host rules file named anywhere", () => {
    const file = transcript("dirty", [
      { type: "attachment", attachment: { type: "instructions", files: [{ path: "/real/home/.claude/rules/company-context.md", type: "Project" }] } },
      { type: "attachment", attachment: { type: "skill_listing", names: ["deploy-it", "init"] } },
    ]);
    const result = check([file]);
    assert.equal(result.ok, false);
    assert.match(result.detail, /memory from outside the Bot folder: \/real\/home\/\.claude\/rules\/company-context\.md \(Project\)/);
    assert.match(result.detail, /1 host skills listed \(deploy-it\)/);
    const named = transcript("named", [
      { type: "attachment", attachment: { type: "skill_listing", names: [] } },
      { type: "user", message: { content: "see company-context.md" } },
    ]);
    assert.match(check([named]).detail, /host memory files named in the transcript: company-context\.md/);
  });

  it("with the Skill tool denied, expects no skill listing at all and still sees the session ran", () => {
    const denied = (files) =>
      evaluateHostContext({ context: transcriptsContext(files), botDirs: [bot], hostSkills: ["deploy-it"], hostFiles, transcripts: files.map((f) => f.file), skillTool: "denied" });
    const instructions = { type: "attachment", attachment: { type: "instructions", files: [{ path: `${bot}/AGENTS.md`, type: "Project" }] } };
    const off = denied([transcript("denied-clean", [instructions])]);
    assert.equal(off.ok, true, off.detail);
    assert.match(off.detail, /the Skill tool is off, no skill listed at all/);
    const listed = denied([transcript("denied-listed", [instructions, { type: "attachment", attachment: { type: "skill_listing", names: ["init"] } }])]);
    assert.equal(listed.ok, false);
    assert.match(listed.detail, /the Skill tool is denied, yet 1 skills were listed/);
    const silent = denied([transcript("denied-silent", [{ type: "user", message: { content: "hi" } }])]);
    assert.equal(silent.ok, false);
    assert.match(silent.detail, /inconclusive: no memory attachment/);
    // A host memory file in a session without skills still fails.
    const leaked = denied([transcript("denied-leak", [{ type: "attachment", attachment: { type: "instructions", files: [{ path: "/real/home/CLAUDE.md", type: "Project" }] } }])]);
    assert.equal(leaked.ok, false);
  });

  it("is inconclusive without a transcript or a skill listing", () => {
    assert.equal(evaluateHostContext({ context: transcriptsContext([]), botDirs: [bot], hostSkills: [], hostFiles: [], transcripts: [] }).ok, false);
    const bare = transcript("bare", [{ type: "user", message: { content: "hi" } }]);
    assert.match(check([bare]).detail, /inconclusive: no skill listing/);
  });
});
