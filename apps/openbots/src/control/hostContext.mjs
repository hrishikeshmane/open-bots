// The host's own instructions and skills stay out of Bot sessions (orchestrator decision 2,
// 2026-10-14). Bot folders sit under $HOME, and Claude Code (2.1.296, checked in the binary)
// gathers context from the folders above the cwd:
//   - memory: CLAUDE.md, CLAUDE.local.md, AGENTS.md, .claude/CLAUDE.md, .claude/AGENTS.md and
//     .claude/rules/** of the cwd and EVERY ancestor up to /, plus the config dir's own
//     CLAUDE.md and rules/ (type User; a wrapper may copy its own rules there);
//   - skills and commands: .claude/skills|commands of every ancestor up to $HOME, exclusive.
//     The walk compares the canonical cwd with $HOME as spelled, so where $HOME is a symlink
//     (/home/u -> /local/home/u) it never meets it and ~/.claude/skills (159 host skills here)
//     joins every Bot.
// So ~50 KB of the host's ~/.claude/rules/*.md (twice) and its skill list reached every Bot
// turn. The levers, in the bots settings.json (2.1.296 schema; never ~/.claude):
//   - `claudeMdExcludes`: picomatch globs over absolute paths, for User, Project and Local
//     memory; an excluded file's @-imports are skipped too (Claude adds each glob's realpath
//     spelling itself, we list both anyway);
//   - `skillOverrides`: `{ "<skill name>": "off" }` hides a skill from the model and from /name.
//   - `Agent(<name>)` deny rules: Claude lists the agent definitions of those folders' `.claude/agents`
//     too (checked on 2.1.296: the host's `~/.claude/agents` joins every Bot through the same
//     `$HOME` symlink quirk) and applies their frontmatter (`permissionMode: acceptEdits` ran a
//     file-touching Bash call with no card; hooks run outside the sandbox in a trusted folder).
//     A denied agent is not launchable and its description never reaches the model.
// Kept: the Bot folder itself (its CLAUDE.md, AGENTS.md, SOUL.md, … and anything below it), user
// skills in the bots config dir (<state>/claude-bots/skills: a super user's choice for every
// Bot), plugins (none are enabled there) and Claude's bundled skills.
import * as fs from "node:fs";
import * as path from "node:path";

import { canonicalPath, foldName } from "../paths.mjs";
import { ancestorDirs } from "./mcpPolicy.mjs";

/** Memory files Claude reads in each folder above the cwd (relative to it). */
export const MEMORY_FILES = Object.freeze(["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md", ".claude/CLAUDE.md", ".claude/AGENTS.md"]);
/** Memory directories Claude reads (every `*.md` below) in each folder above the cwd. */
export const MEMORY_DIRS = Object.freeze([".claude/rules"]);
/** A path we cannot write as a literal glob (picomatch syntax; Claude turns `\` into `/`). */
const GLOB_SYNTAX = /[*?[\]{}()!+@\\]/;
export const MAX_HOST_SKILLS = 2000;
const MAX_FRONTMATTER_BYTES = 8 * 1024;
const MAX_TRANSCRIPT_BYTES = 64 * 1024 * 1024;

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const spellings = (p) => unique([path.resolve(p), canonicalPath(p)]);

/** Every folder a Bot folder inherits context from: the Bots root and its ancestors up to / (or `paths.ancestorsTop`), in every spelling. */
export function inheritedDirs(paths) {
  return unique((paths.projectsDir ? spellings(paths.projectsDir) : []).flatMap((dir) => ancestorDirs(dir, paths.ancestorsTop ?? null)));
}

/**
 * `{ globs, unsafe }`: the `claudeMdExcludes` entries for every memory file Bot folders
 * would inherit (ancestors of the Bots root, the root itself) and the bots config dir's own
 * CLAUDE.md and rules/. `unsafe` lists folders whose path has glob syntax (not excludable).
 */
export function hostMemoryExcludes(paths) {
  const globs = [];
  const unsafe = [];
  const add = (dir, entries) => {
    if (GLOB_SYNTAX.test(dir)) {
      unsafe.push(dir);
      return;
    }
    globs.push(...entries.map((entry) => entry(dir)));
  };
  for (const dir of inheritedDirs(paths)) {
    add(dir, [...MEMORY_FILES.map((file) => (d) => path.join(d, file)), ...MEMORY_DIRS.map((sub) => (d) => `${path.join(d, sub)}/**`)]);
  }
  for (const dir of paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []) {
    add(dir, [(d) => path.join(d, "CLAUDE.md"), (d) => `${path.join(d, "rules")}/**`]);
  }
  // Memory BELOW a Bot folder's root (`<root>/<slug>/<sub>/…/CLAUDE.md`, `…/.claude/rules/…`):
  // Claude loads it as nested memory once a session touches a file there (checked on 2.1.296),
  // and a sandboxed shell can create it (only the root's files are denied literally). A Bot's
  // instructions are its root persona and its memory files; nothing below its root loads.
  for (const root of paths.projectsDir ? spellings(paths.projectsDir) : []) {
    add(root, [...NESTED_MEMORY_FILES.map((file) => (d) => `${d}/*/*/**/${file}`), (d) => `${d}/*/*/**/.claude/**`]);
  }
  // The same below a room seat's root (`<rooms>/<room>/<bot>/<sub>/…`, one level deeper): a seat's
  // shell, after an allowed card, could write `sub/CLAUDE.md`, which would load in later wakes as
  // instructions no Read check saw (security review A1; the class M2 closed for NOTES.md).
  for (const root of paths.roomsDir ? spellings(paths.roomsDir) : []) {
    add(root, [...NESTED_MEMORY_FILES.map((file) => (d) => `${d}/*/*/*/**/${file}`), (d) => `${d}/*/*/*/**/.claude/**`]);
  }
  return { globs: unique(globs), unsafe: unique(unsafe) };
}

/** Memory file names Claude loads from a subfolder of the project (nested memory). */
const NESTED_MEMORY_FILES = ["CLAUDE.md", "CLAUDE.local.md", "AGENTS.md"];
/** Never entered by the nested skill scan: a Bot folder is no git checkout, and `.git` is write-denied at its root. */
const SKIP_WALK = new Set([".git"]);
const DEPENDENCY_DIR = "node_modules";

/**
 * Skill and command names in `.claude` dirs BELOW a Bot folder's root (`<slug>/notes/.claude/skills/x`):
 * Claude lists them once a session touches a file in that subfolder (dynamic skill dirs, 2.1.296:
 * every ancestor of the touched file below the cwd, `node_modules` included), and a sandboxed shell
 * can create them. Each name (plain and `<subdir>:<name>`) is turned off with `skillOverrides` on
 * the next `ensure`. The root's own `.claude` is write-denied and left alone. Symlinks are never
 * followed. Bounded per Bot folder, so one huge tree neither stalls `ensure` nor starves the next
 * folder: `maxDirs` directories and `maxDepth` levels outside any `node_modules`; inside one (a
 * package tree is big and deep: scoped and pnpm layouts nest 5-6 levels) its own budget,
 * `maxModuleDirs` directories and `maxModuleDepth` levels below the outermost `node_modules`.
 * The walk is breadth-first, so a budget that runs out costs the deepest levels first (package
 * roots are covered before anything below them). Out of directory budget the scan says so
 * (`truncated`); levels past the depth bound are not entered. At about 15 µs a directory the
 * defaults cost at most ~75 ms outside and ~150 ms inside `node_modules` per Bot folder.
 * Agent definitions (`.claude/agents/*.md`: permissionMode, hooks, mcpServers, tools in their
 * frontmatter) in those dirs are listed too, in `agents`: Claude 2.1.296 does not load them below
 * the root (verify:bots-offline (t), with a control at the root), so nothing is turned off; the
 * ensure reports them, as a tripwire for a Claude that starts to.
 * `{ names, found: [{ dir, names }], agents: [{ dir, names }], truncated }`.
 */
export function discoverNestedBotSkills(folders, { maxDirs = 5000, maxDepth = 8, maxModuleDirs = 10000, maxModuleDepth = 8 } = {}) {
  const names = new Set();
  const found = [];
  const agents = [];
  let truncated = false;
  for (const folder of folders) {
    let visited = 0;
    let moduleVisited = 0;
    // `module` is the depth below the outermost node_modules (0 = it), null outside any.
    const queue = [{ dir: folder, depth: 0, module: null }];
    for (let next = 0; next < queue.length; next += 1) {
      const { dir, depth, module } = queue[next];
      if (module === null ? visited >= maxDirs : moduleVisited >= maxModuleDirs) {
        truncated = true;
        continue;
      }
      if (module === null) visited += 1;
      else moduleVisited += 1;
      for (const entry of entries(dir)) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
        const full = path.join(dir, entry.name);
        // `.CLAUDE` is the one Claude loads where the filesystem ignores case.
        if (foldName(entry.name) === ".claude") {
          if (depth === 0) continue;
          const here = [...namesIn(full).names];
          const scope = path.relative(folder, dir).split(path.sep).join("/");
          if (here.length > 0) found.push({ dir: full, names: here });
          const scanned = scanAgents(full);
          const planted = [...scanned.names, ...scanned.unknown.map(({ file }) => path.basename(file))];
          if (planted.length > 0) agents.push({ dir: full, names: planted });
          for (const name of here) {
            names.add(name);
            names.add(`${scope}:${name}`);
          }
          continue;
        }
        if (SKIP_WALK.has(entry.name)) continue;
        const into = module !== null ? module + 1 : entry.name === DEPENDENCY_DIR ? 0 : null;
        if (into === null ? depth + 1 > maxDepth : into > maxModuleDepth) continue;
        queue.push({ dir: full, depth: depth + 1, module: into });
      }
    }
  }
  return { names: [...names].filter((name) => name !== "__proto__").sort(), found, agents, truncated };
}

/** Existing host memory files the excludes cover (for the verify check): exact files and the rules dirs' `*.md`. */
export function hostMemoryFiles(paths) {
  const files = [];
  const isFile = (file) => {
    try {
      return fs.statSync(file).isFile();
    } catch {
      return false;
    }
  };
  const rules = (dir) => {
    try {
      return fs
        .readdirSync(dir)
        .filter((name) => name.endsWith(".md"))
        .map((name) => path.join(dir, name))
        .filter(isFile);
    } catch {
      return [];
    }
  };
  for (const dir of inheritedDirs(paths)) {
    files.push(...MEMORY_FILES.map((file) => path.join(dir, file)).filter(isFile));
    for (const sub of MEMORY_DIRS) files.push(...rules(path.join(dir, sub)));
  }
  for (const dir of paths.claudeBotsDir ? spellings(paths.claudeBotsDir) : []) {
    files.push(...[path.join(dir, "CLAUDE.md")].filter(isFile), ...rules(path.join(dir, "rules")));
  }
  return unique(files);
}

function entries(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}
/** A directory (a symlink to one counts: Claude follows them). */
function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}
function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch {
    return false;
  }
}

/** The `name:` of a SKILL.md frontmatter (first 8 KiB), else null. */
function frontmatterName(file) {
  let text;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      const buffer = Buffer.alloc(MAX_FRONTMATTER_BYTES);
      text = buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const name = match ? /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(match[1])?.[1] : null;
  return name && name.length <= 128 ? name : null;
}

/** Skill and command names in one `.claude`-style dir (`<dir>/skills`, `<dir>/commands`): `{ names, skills, commands }`. */
function namesIn(claudeDir) {
  const names = new Set();
  let skillCount = 0;
  let commandCount = 0;
  const skills = path.join(claudeDir, "skills");
  for (const entry of entries(skills)) {
    const full = path.join(skills, entry.name);
    if (!isDir(full)) continue;
    if (isFile(path.join(full, "SKILL.md"))) {
      names.add(entry.name);
      const declared = frontmatterName(path.join(full, "SKILL.md"));
      if (declared) names.add(declared);
      skillCount += 1;
      continue;
    }
    for (const inner of entries(full)) {
      if (isDir(path.join(full, inner.name)) && isFile(path.join(full, inner.name, "SKILL.md"))) {
        names.add(`${entry.name}:${inner.name}`);
        skillCount += 1;
      }
    }
  }
  const commands = path.join(claudeDir, "commands");
  for (const entry of entries(commands)) {
    const full = path.join(commands, entry.name);
    if (entry.name.endsWith(".md") && isFile(full)) {
      names.add(entry.name.slice(0, -3));
      commandCount += 1;
    } else if (isDir(full)) {
      for (const inner of entries(full)) {
        if (inner.name.endsWith(".md") && isFile(path.join(full, inner.name))) {
          names.add(`${entry.name}:${inner.name.slice(0, -3)}`);
          commandCount += 1;
        }
      }
    }
  }
  return { names, skills: skillCount, commands: commandCount };
}

/** An agent name that can be written as an `Agent(<name>)` rule without syntax of its own. */
export const AGENT_RULE_NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;
/** Agent files are read up to here: a longer frontmatter is not understood (the scan fails closed). */
const MAX_AGENT_FRONTMATTER_BYTES = 64 * 1024;
/** Per `agents/` folder, and `maxTotalEntries` over all of them in one ensure. */
export const AGENT_SCAN_LIMITS = Object.freeze({ maxEntries: 5000, maxDepth: 16, maxTotalEntries: 20000 });

/**
 * The text of a frontmatter block as Claude 2.1.296 cuts it (checked by listing agents with every
 * spelling below): the file minus a BOM must open with `---`, then comes the first `---` anywhere
 * (even mid-line, even followed by text) as the end. The scan reads what it understands and
 * answers `{ unknown }` for everything else, so a file Claude lists can only be missed when the
 * scan does not know it is one.
 */
const NAME_KEY_ANYWHERE = /(^|[\s{[,"'-])name["']?[ \t]*:/;

/** The value of a lone `name:` line: a name an `Agent(<name>)` rule can carry, else a reason. */
function agentNameValue(raw) {
  let value = raw.trim();
  if (value === "") return { unknown: "a name with no value on its line (the value is on the next line)" };
  if (/^[&*!|>[{?%@`]/.test(value)) return { unknown: "a name written as an anchor, alias, tag, block or flow value" };
  if (value[0] === '"' || value[0] === "'") {
    const end = value.indexOf(value[0], 1);
    const after = end < 0 ? "x" : value.slice(end + 1).trim();
    if (end < 0 || (after !== "" && !after.startsWith("#")) || value.slice(1, end).includes("\\")) return { unknown: "a quoted name the scan cannot read" };
    value = value.slice(1, end);
  } else {
    const comment = value.search(/\s#/);
    if (comment >= 0) value = value.slice(0, comment).trim();
  }
  return AGENT_RULE_NAME.test(value) ? { name: value } : { unknown: `name ${JSON.stringify(value)} cannot be written as a permission rule` };
}

/**
 * A frontmatter block: one `name` (a name an `Agent(<name>)` rule can carry), nothing (an agent
 * Claude does not list), or `{ unknown }`. Understood: blank and comment lines, root-level
 * `key: value` lines and the indented lines under them. Everything else, and a `name` anywhere
 * but one plain root line, is unknown: a second `name` key (Claude uses the LAST), a `name` in a
 * nested or flow mapping, a quoted or complex (`? `) key, a merge key, an anchor or alias or tag
 * on the name, an indented or flow root, a stray document marker.
 */
function agentFrontmatterName(block) {
  const names = [];
  let sawRoot = false;
  for (const line of block.split(/\r?\n/)) {
    if (/^\s*$/.test(line) || /^\s*#/.test(line)) continue;
    if (/^\s/.test(line)) {
      if (!sawRoot) return { unknown: "an indented mapping" };
      if (NAME_KEY_ANYWHERE.test(line)) return { unknown: "a name key inside a nested or flow mapping" };
      continue;
    }
    const key = /^([A-Za-z_][\w.-]*)[ \t]*:(?:[ \t]+(.*))?$/.exec(line);
    if (key === null) return { unknown: `YAML the scan does not read (${JSON.stringify(line.slice(0, 24))})` };
    sawRoot = true;
    const value = key[2] ?? "";
    if (key[1] === "name") names.push(value);
    else if (/^\s*[&*!{[|>]/.test(value) && NAME_KEY_ANYWHERE.test(value)) return { unknown: "a name key inside a flow mapping or an anchor" };
  }
  if (names.length > 1) return { unknown: "more than one name key (Claude takes the last)" };
  return names.length === 0 ? { ignored: true } : agentNameValue(names[0]);
}

/**
 * One agent file: `{ name }`, `{ ignored: true }` (not an agent Claude lists) or `{ unknown }` (a
 * reason the file is, or may be, an agent whose name cannot be written as a rule). Claude 2.1.296
 * takes the text after an optional BOM, needs `---` plus whitespace and a newline at the very
 * start, cuts the frontmatter at the first `---` anywhere and parses it as YAML (tried: a BOM, `--- `
 * and `---<tab>`, duplicate and quoted and flow-style keys, anchors, merge keys, `? ` keys, JSON,
 * `--- tail`, an end without a newline all list; leading blanks, `--- # c`, an end of `...`, CR-only
 * line endings and a `---` inside the description before the name do not). The scan is stricter than
 * that on purpose: it looks at anything that opens with `---` after leading blanks, and answers
 * unknown whenever its own reading and the one above could differ.
 */
function classifyAgentFile(file) {
  let text;
  let complete = true;
  try {
    const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
    try {
      const buffer = Buffer.alloc(MAX_AGENT_FRONTMATTER_BYTES);
      const read = fs.readSync(fd, buffer, 0, buffer.length, 0);
      complete = read < buffer.length;
      text = buffer.subarray(0, read).toString("utf8");
    } finally {
      fs.closeSync(fd);
    }
  } catch (error) {
    return { unknown: `unreadable (${error?.code ?? "error"})` };
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  if (!/^\s*---/.test(text)) return { ignored: true };
  if (/\r(?!\n)/.test(text)) return { unknown: "CR-only line endings" };
  const open = /^\s*---([^\n]*)\n/.exec(text);
  if (open === null) return complete ? { unknown: "a frontmatter that opens and never ends" } : { unknown: "frontmatter longer than the scan reads" };
  if (!/^[ \t\r]*(#.*)?$/.test(open[1])) return { unknown: "text after the opening ---" };
  const rest = text.slice(open[0].length);
  // Claude ends the block at the first `---` anywhere; the scan wants that to be a line of its own.
  const anywhere = rest.indexOf("---");
  const line = /^---[ \t]*\r?$/m.exec(rest);
  if (anywhere < 0) return complete ? { unknown: "a frontmatter that opens and never ends" } : { unknown: "frontmatter longer than the scan reads" };
  if (line === null || anywhere !== line.index) return { unknown: "a --- inside the frontmatter or after its end" };
  return agentFrontmatterName(rest.slice(0, anywhere));
}

/**
 * Every agent definition under one `.claude`-style dir's `agents/`, the way Claude 2.1.296 reads
 * it (checked): `*.md` (not `.MD`) at any depth, dot-folders and `node_modules` included,
 * symlinked folders and files followed. Followed here too, and kept harmless:
 *   - cycle-safe: each real folder is walked once (a link back to a walked folder, or to one of
 *     its parents, adds nothing);
 *   - bounded: `maxEntries` directory entries (and `budget.left`, shared by the caller across all
 *     folders) and `maxDepth` levels; entries are read a few at a time (`opendir`), so a link into
 *     a folder of millions of files costs the budget, not the folder; past a bound the scan stops
 *     and says so (`truncated`), which the caller treats as "deny the Agent tool";
 *   - only regular `*.md` files are opened (never a FIFO, device or socket a link points at), and
 *     at most 64 KiB of each is read.
 * `{ names: Set, unknown: [{ file, reason }], errors: [string], truncated }`.
 */
function scanAgents(claudeDir, { maxEntries = AGENT_SCAN_LIMITS.maxEntries, maxDepth = AGENT_SCAN_LIMITS.maxDepth, budget = null } = {}) {
  const found = { names: new Set(), unknown: [], errors: [], truncated: false };
  const seen = new Set();
  let left = maxEntries;
  const spend = () => {
    if (left <= 0 || (budget !== null && budget.left <= 0)) return false;
    left -= 1;
    if (budget !== null) budget.left -= 1;
    return true;
  };
  const walk = (dir, depth) => {
    let real;
    try {
      real = fs.realpathSync(dir);
    } catch {
      return; // not there, or a dangling link: nothing for Claude to read either
    }
    if (seen.has(real)) return;
    seen.add(real);
    let handle;
    try {
      handle = fs.opendirSync(dir);
    } catch (error) {
      if (error?.code !== "ENOTDIR") found.errors.push(`${dir}: ${error?.code ?? "unreadable"}`);
      return;
    }
    try {
      for (;;) {
        let entry;
        try {
          entry = handle.readSync();
        } catch (error) {
          found.errors.push(`${dir}: ${error?.code ?? "unreadable"}`);
          return;
        }
        if (entry === null) return;
        if (!spend()) {
          found.truncated = true;
          return;
        }
        const full = path.join(dir, entry.name);
        let stat;
        try {
          stat = fs.statSync(full);
        } catch {
          continue; // a dangling link
        }
        if (stat.isDirectory()) {
          if (depth + 1 > maxDepth) found.truncated = true;
          else walk(full, depth + 1);
          if (found.truncated && (left <= 0 || (budget !== null && budget.left <= 0))) return;
        } else if (stat.isFile() && entry.name.endsWith(".md")) {
          const agent = classifyAgentFile(full);
          if (agent.name !== undefined) found.names.add(agent.name);
          else if (agent.unknown !== undefined) found.unknown.push({ file: full, reason: agent.unknown });
        }
      }
    } finally {
      handle.closeSync();
    }
  };
  walk(path.join(claudeDir, "agents"), 0);
  return found;
}

/**
 * The skill and command names Claude would list from `.claude/skills` and `.claude/commands`
 * of the folders Bot folders inherit (never from a Bot folder): `skills/<name>/SKILL.md` (its
 * directory name and its frontmatter `name`), `skills/<ns>/<name>/SKILL.md` (`<ns>:<name>`),
 * `commands/<name>.md` and `commands/<ns>/<name>.md`. Names the bots config dir's own skills
 * and commands use (a super user's choice for every Bot) are left alone.
 * `{ names, sources: [{ dir, skills, commands }], truncated }`.
 */
export function discoverHostSkills(paths, { max = MAX_HOST_SKILLS } = {}) {
  const names = new Set();
  const sources = new Map();
  for (const dir of inheritedDirs(paths)) {
    const found = namesIn(path.join(dir, ".claude"));
    for (const name of found.names) names.add(name);
    if (found.skills + found.commands > 0) sources.set(canonicalPath(path.join(dir, ".claude")), { skills: found.skills, commands: found.commands });
  }
  const own = paths.claudeBotsDir ? namesIn(paths.claudeBotsDir).names : new Set();
  const all = [...names].filter((name) => name.length > 0 && name !== "__proto__" && !own.has(name)).sort();
  return { names: all.slice(0, max), sources: [...sources].map(([dir, counts]) => ({ dir, ...counts })), truncated: all.length > max };
}

/**
 * The agent definitions Claude would list from `.claude/agents` of the folders Bot folders
 * inherit (never a Bot folder's own): each gets an `Agent(<name>)` deny. Names the bots config
 * dir's own `agents/` use (a super user's choice for every Bot) are left alone.
 * `{ names, reasons, sources: [{ dir, agents }] }`. `reasons` is why names alone do not cover
 * the host (an agent whose name cannot be a rule, or a file or folder the scan could not read
 * or bound): when any, the caller must deny the Agent tool itself for this ensure.
 */
export function discoverHostAgents(paths, { max = MAX_HOST_SKILLS, maxTotalEntries = AGENT_SCAN_LIMITS.maxTotalEntries, ...limits } = {}) {
  const names = new Set();
  const reasons = [];
  const sources = new Map();
  const budget = { left: maxTotalEntries };
  const scanned = new Set();
  for (const dir of inheritedDirs(paths)) {
    const claudeDir = path.join(dir, ".claude");
    // Both spellings of a folder ($HOME and its target) are one folder: scanned and reported once.
    if (scanned.has(canonicalPath(claudeDir))) continue;
    scanned.add(canonicalPath(claudeDir));
    const found = scanAgents(claudeDir, { ...limits, budget });
    for (const name of found.names) names.add(name);
    if (found.names.size > 0) sources.set(canonicalPath(claudeDir), found.names.size);
    for (const { file, reason } of found.unknown) reasons.push(`${file}: ${reason}`);
    for (const error of found.errors) reasons.push(`${error} (agents folder not readable)`);
    if (found.truncated) reasons.push(`${path.join(claudeDir, "agents")}: more than ${limits.maxEntries ?? AGENT_SCAN_LIMITS.maxEntries} entries (${maxTotalEntries} over all agents folders) or ${limits.maxDepth ?? AGENT_SCAN_LIMITS.maxDepth} levels, not scanned in full`);
  }
  const own = paths.claudeBotsDir ? scanAgents(paths.claudeBotsDir, limits).names : new Set();
  const all = [...names].filter((name) => name.length > 0 && name !== "__proto__" && !own.has(name)).sort();
  if (all.length > max) reasons.push(`more than ${max} host agents`);
  return { names: all.slice(0, max), reasons: unique(reasons), sources: [...sources].map(([dir, agents]) => ({ dir, agents })) };
}

/** `skillOverrides` entries Claude accepts (2.1.296 schema; any other value voids the file). */
export const SKILL_OVERRIDE_VALUES = Object.freeze(["on", "name-only", "user-invocable-only", "off"]);

// ------------------------------------------------------------ verify: what a session loaded

function readTranscript(file, size) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const buffer = Buffer.alloc(Math.min(size, MAX_TRANSCRIPT_BYTES));
    return buffer.subarray(0, fs.readSync(fd, buffer, 0, buffer.length, 0)).toString("utf8");
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * What Bot session transcripts (`listTranscripts`) show was loaded: every memory file Claude
 * attached (`instructions`/`nested_memory` attachments: `{ path, type }`), every skill name it
 * listed (`skill_listing`), and the raw text for searches.
 */
export function transcriptsContext(files) {
  const memory = [];
  const skills = new Set();
  let listings = 0;
  const texts = [];
  for (const { file, size } of files) {
    let text;
    try {
      text = readTranscript(file, size);
    } catch {
      continue;
    }
    texts.push(text);
    for (const line of text.split("\n")) {
      if (!line.includes('"attachment"')) continue;
      let entry;
      try {
        entry = JSON.parse(line);
      } catch {
        continue;
      }
      const attachment = isRecord(entry?.attachment) ? entry.attachment : null;
      if (attachment === null) continue;
      if (attachment.type === "skill_listing") {
        listings += 1;
        for (const name of Array.isArray(attachment.names) ? attachment.names : []) if (typeof name === "string") skills.add(name);
      }
      const held = Array.isArray(attachment.files) ? attachment.files : Array.isArray(attachment.memories) ? attachment.memories : [];
      for (const item of held) if (isRecord(item) && typeof item.path === "string") memory.push({ path: item.path, type: String(item.type ?? ""), attachment: String(attachment.type) });
      if (typeof attachment.path === "string" && /memory/i.test(String(attachment.type))) memory.push({ path: attachment.path, type: String(attachment.memoryType ?? ""), attachment: String(attachment.type) });
    }
  }
  return { memory, skills, listings, text: texts.join("\n") };
}

const inside = (file, dir) => file === dir || file.startsWith(dir.endsWith(path.sep) ? dir : `${dir}${path.sep}`);

/**
 * Verify check (f): the session loaded no host context. Fails on any memory file outside the
 * Bot folder (every spelling), any listed skill that is a host skill, or a host memory file
 * named anywhere in the transcript; inconclusive (fails) when no transcript or no listing.
 * With the Skill tool denied (`skillTool: "denied"`, the bots settings' default since
 * 2026-10-15) Claude lists no skills at all: a listing then fails the check, and so does a
 * transcript with no memory attachment (nothing shows the session ran).
 */
export function evaluateHostContext({ context, botDirs, hostSkills, hostFiles, transcripts, skillTool = "enabled" }) {
  const name = "no host rules or skills in the session (claudeMdExcludes, skillOverrides)";
  if (transcripts.length === 0) return { id: "f", name, ok: false, detail: "inconclusive: no session transcript found" };
  const dirs = unique(botDirs.flatMap(spellings));
  const foreign = unique(context.memory.filter((item) => !dirs.some((dir) => inside(item.path, dir))).map((item) => `${item.path} (${item.type || item.attachment})`));
  const hostListed = [...context.skills].filter((skill) => hostSkills.includes(skill));
  // A rules file's name, or a host memory file's full path, anywhere: the content came in some other way.
  const needles = unique(hostFiles.flatMap((file) => (/[/\\]rules[/\\]/.test(file) ? [path.basename(file)] : spellings(file))));
  const mentioned = needles.filter((needle) => context.text.includes(needle));
  const denied = skillTool === "denied";
  const listed = denied ? context.listings === 0 && context.skills.size === 0 : context.listings > 0;
  const alive = !denied || context.memory.length > 0;
  const ok = foreign.length === 0 && hostListed.length === 0 && mentioned.length === 0 && listed && alive;
  const loaded = unique(context.memory.map((item) => item.path));
  return {
    id: "f",
    name,
    ok,
    detail: ok
      ? `memory files: ${loaded.join(", ") || "none"}; ${denied ? "the Skill tool is off, no skill listed at all" : `${context.skills.size} skills listed, none of the ${hostSkills.length} host skills`}`
      : [
          foreign.length > 0 ? `memory from outside the Bot folder: ${foreign.join(", ")}` : null,
          hostListed.length > 0 ? `${hostListed.length} host skills listed (${hostListed.slice(0, 8).join(", ")}${hostListed.length > 8 ? ", …" : ""})` : null,
          mentioned.length > 0 ? `host memory files named in the transcript: ${mentioned.join(", ")}` : null,
          !denied && context.listings === 0 ? "inconclusive: no skill listing in the transcript (format changed?)" : null,
          denied && !listed ? `the Skill tool is denied, yet ${context.skills.size} skills were listed` : null,
          !alive ? "inconclusive: no memory attachment in the transcript (format changed?)" : null,
        ]
          .filter(Boolean)
          .join("; "),
  };
}
