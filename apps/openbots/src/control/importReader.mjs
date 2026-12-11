// Bring in from Claude Code and Codex (docs/design/import.md): the bounded, read-only reader of the
// owner's agent homes. `importHomes` says where the homes are (and refuses one inside OpenBots' own
// state or a live T3 home); `readImportFiles` reads exactly the places the design's table names,
// once, on the owner's tap, and hands bot-kit `readSources` the files (RawImportFile) and what it
// refused (UnreadFile). It never writes anything anywhere in the homes.
//
// Every candidate: its real path must be inside the home's real path (or the env-override tool
// dir's), must not name a secret place (bot-kit secrets' path rules, `.credentials.json`,
// `auth.json`, OpenBots' state, a live T3 home), is opened by that real path with O_NOFOLLOW (and
// checked through /proc on Linux), must be a regular file under its size cap, and is decoded as
// strict UTF-8. Counts and total bytes are capped (IMPORT_LIMITS). Directory walks never descend
// into a symlinked folder and never look at a hidden entry; under `.claude/projects/` only
// `<project>/memory/*.md` is ever listed (transcripts are never opened).
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { importKit } from "../kit.mjs";
import { canonicalPath, liveInstallDirs } from "../paths.mjs";
import { GuardError, noLinkFlags } from "./fsguard.mjs";

/** A dev launcher only: a fixture home in place of the owner's (tests and QA). */
export const TEST_IMPORT_HOME_ENV = "OPEN_BOTS_TEST_IMPORT_HOME";

/** Files never opened, wherever they sit (by name). */
const NEVER_READ = new Set([".credentials.json", "auth.json"]);
/** How deep `.claude/agents/` and `.claude/rules/` are walked (folders below the top). */
export const MAX_WALK_DEPTH = 4;
/** Directory entries one scan looks at in total (a home with a huge tree stays bounded). */
export const MAX_DIR_ENTRIES = 20_000;

const isInside = (child, parent) => child === parent || child.startsWith(parent.endsWith(path.sep) ? parent : `${parent}${path.sep}`);

function refuse(message) {
  const error = new GuardError(409, message, "not_isolated");
  error.word = "NOT_ISOLATED";
  return error;
}

/** The import caps, from bot-kit (one list). */
let limitsPromise = null;
async function importLimits() {
  limitsPromise ??= importKit("bot-kit/importer/types").then((module) => module.IMPORT_LIMITS);
  return limitsPromise;
}

/**
 * Where the agent homes are. `home`: the user's home; `env`: CLAUDE_CONFIG_DIR, CODEX_HOME, and
 * (a dev launcher only, `dev: true`) OPEN_BOTS_TEST_IMPORT_HOME, an absolute fixture home that
 * replaces `home` and ignores both overrides. Throws a 409 `NOT_ISOLATED` GuardError when any of
 * them is inside `stateDir` (OpenBots' own state) or a live T3 home (paths.mjs liveInstallDirs,
 * `~/.t3`), and a 400 `BAD_SETTING` one for a test home that isn't absolute.
 *
 * → `{ home, claudeDir, claudeJson, mcpJson, codexDir, agentsSkills, spell, roots, refused }`:
 * `spell` the display prefix of each (`.claude` or `$CLAUDE_CONFIG_DIR`…), `roots` the real path
 * each tool's files must be inside, `refused` the dirs no file may resolve into.
 */
export function importHomes({ env = process.env, home = os.homedir(), stateDir, dev = false, liveDirs } = {}) {
  const testHome = dev === true && typeof env[TEST_IMPORT_HOME_ENV] === "string" && env[TEST_IMPORT_HOME_ENV] !== "" ? env[TEST_IMPORT_HOME_ENV] : null;
  if (testHome !== null && !path.isAbsolute(testHome)) {
    const error = new GuardError(400, `${TEST_IMPORT_HOME_ENV} must be an absolute folder`, "bad_setting");
    error.word = "BAD_SETTING";
    throw error;
  }
  const base = path.resolve(testHome ?? home);
  const value = (name) => (testHome === null && typeof env[name] === "string" && env[name] !== "" ? path.resolve(base, env[name]) : null);
  const claudeEnv = value("CLAUDE_CONFIG_DIR");
  const codexEnv = value("CODEX_HOME");
  const claudeOverride = claudeEnv !== null && claudeEnv !== path.join(base, ".claude");
  const codexOverride = codexEnv !== null && codexEnv !== path.join(base, ".codex");
  const claudeDir = claudeOverride ? claudeEnv : path.join(base, ".claude");
  const codexDir = codexOverride ? codexEnv : path.join(base, ".codex");
  const claudeJsonInConfig = claudeOverride && fs.existsSync(path.join(claudeDir, ".claude.json"));
  const homes = {
    home: base,
    claudeDir,
    claudeJson: claudeJsonInConfig ? path.join(claudeDir, ".claude.json") : path.join(base, ".claude.json"),
    mcpJson: path.join(base, ".mcp.json"),
    codexDir,
    agentsSkills: path.join(base, ".agents", "skills"),
  };
  const refused = new Set();
  if (typeof stateDir === "string" && stateDir !== "") {
    refused.add(path.resolve(stateDir));
    refused.add(canonicalPath(stateDir));
  }
  const live = liveDirs ?? [...liveInstallDirs({ env }), ...liveInstallDirs({ env, homes: [home] }), ...(testHome === null ? [] : liveInstallDirs({ env, homes: [testHome] }))];
  for (const dir of live) refused.add(dir);
  for (const [what, dir] of Object.entries(homes)) {
    for (const spelling of new Set([dir, canonicalPath(dir)])) {
      for (const bad of refused) {
        if (isInside(spelling, bad)) throw refuse(`the ${what === "home" ? "home folder" : what} to bring in from is inside OpenBots' own state or a live server's folder; refusing`);
      }
    }
  }
  const real = (dir) => canonicalPath(dir);
  return {
    ...homes,
    spell: {
      claudeDir: claudeOverride ? "$CLAUDE_CONFIG_DIR" : ".claude",
      claudeJson: claudeJsonInConfig ? "$CLAUDE_CONFIG_DIR/.claude.json" : ".claude.json",
      codexDir: codexOverride ? "$CODEX_HOME" : ".codex",
    },
    roots: {
      home: real(base),
      claude: claudeOverride ? real(claudeDir) : null,
      codex: codexOverride ? real(codexDir) : null,
    },
    refused: [...refused],
  };
}

// ---- the reader ---------------------------------------------------------------------------------

function lstatOrNull(p) {
  try {
    return fs.lstatSync(p);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

/** Linux: where an open fd really is (null elsewhere). */
function fdPath(fd) {
  try {
    return fs.readlinkSync(`/proc/self/fd/${fd}`);
  } catch {
    return null;
  }
}

const utf8 = new TextDecoder("utf-8", { fatal: true });

/**
 * A scan's state: what was read and refused, its budgets. `secretPathRules`: bot-kit secrets'
 * `path` rules (fresh global copies made per test), `findSecretKinds` its credential check.
 */
function createScan(homes, limits, secrets) {
  return {
    homes,
    limits,
    secrets,
    files: [],
    unread: [],
    total: 0,
    entries: 0,
    unreadPaths: new Set(),
  };
}

function addUnread(scan, tool, display, reason) {
  const key = `${tool}\0${display}`;
  if (scan.unreadPaths.has(key)) return;
  scan.unreadPaths.add(key);
  scan.unread.push({ tool, path: display, reason });
}

/** Whether the real path names a place secrets live. */
function secretPlace(scan, real) {
  if (NEVER_READ.has(path.basename(real))) return true;
  if (scan.homes.refused.some((dir) => isInside(real, dir))) return true;
  const { SECRET_RULES, matcher, findSecretKinds } = scan.secrets;
  const home = scan.homes.roots.home;
  // The rules spell a home as `~` or `/home/<user>`: check the home-relative spelling too.
  const spellings = [real, ...(isInside(real, home) ? [`~/${path.relative(home, real).split(path.sep).join("/")}`] : [])];
  for (const spelling of spellings) {
    if (SECRET_RULES.some((rule) => rule.kind === "path" && matcher(rule).test(spelling))) return true;
    if (findSecretKinds(spelling).length > 0) return true;
  }
  return false;
}

/** The real path a file of `root` (a tool root, or null: the home only) may be inside. */
function insideRoots(scan, real, root) {
  return isInside(real, scan.homes.roots.home) || (root !== null && isInside(real, root));
}

/**
 * Reads one candidate. `abs` its path as found, `display` its home-relative spelling, `cap` its
 * size cap, `root` the env-override root its tool may use (or null). Absent: nothing. Returns the
 * text read, or null.
 */
function readCandidate(scan, { tool, place, abs, display, cap, root }) {
  let link;
  try {
    link = lstatOrNull(abs);
  } catch {
    addUnread(scan, tool, display, "unreadable");
    return null;
  }
  if (link === null) return null;
  let real;
  try {
    real = fs.realpathSync(abs);
  } catch {
    // A link to nothing (or to a place we may not look at).
    addUnread(scan, tool, display, link.isSymbolicLink() ? "symlink-out" : "unreadable");
    return null;
  }
  if (!insideRoots(scan, real, root)) return addUnread(scan, tool, display, "symlink-out"), null;
  if (secretPlace(scan, real)) return addUnread(scan, tool, display, "secret-place"), null;
  // A FIFO, socket or device is never opened at all (and the fd is checked again below).
  let target;
  try {
    target = fs.statSync(real);
  } catch {
    return addUnread(scan, tool, display, "unreadable"), null;
  }
  if (!target.isFile()) return addUnread(scan, tool, display, "not-a-file"), null;
  if (target.size > cap) return addUnread(scan, tool, display, "too-large"), null;
  let fd;
  try {
    // O_NONBLOCK: a FIFO opens at once and is refused below, it never hangs the scan.
    fd = fs.openSync(real, noLinkFlags(fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK));
  } catch (error) {
    addUnread(scan, tool, display, error.code === "ELOOP" ? "symlink-out" : error.code === "ENXIO" || error.code === "EISDIR" ? "not-a-file" : "unreadable");
    return null;
  }
  try {
    const opened = fdPath(fd);
    if (opened !== null && opened !== real) return addUnread(scan, tool, display, "symlink-out"), null;
    const stat = fs.fstatSync(fd);
    if (!stat.isFile()) return addUnread(scan, tool, display, "not-a-file"), null;
    if (stat.size > cap) return addUnread(scan, tool, display, "too-large"), null;
    if (scan.total + stat.size > scan.limits.totalBytes) return addUnread(scan, tool, display, "too-many"), null;
    // One byte more than the size: a file that grew past its cap since the fstat is refused too.
    const buffer = Buffer.alloc(Math.min(stat.size, cap) + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const read = fs.readSync(fd, buffer, offset, buffer.length - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    if (offset > cap) return addUnread(scan, tool, display, "too-large"), null;
    let text;
    try {
      text = utf8.decode(buffer.subarray(0, offset));
    } catch {
      return addUnread(scan, tool, display, "unreadable"), null;
    }
    scan.total += offset;
    scan.files.push({ tool, place, path: display, text });
    return text;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * A folder's entries (not hidden, sorted), or null when it is absent. A folder that is a symlink
 * is never listed: refused as `symlink-out` when it points out of the home, else `not-a-file`.
 */
function listDir(scan, { tool, abs, display, root }) {
  let link;
  try {
    link = lstatOrNull(abs);
  } catch {
    addUnread(scan, tool, display, "unreadable");
    return null;
  }
  if (link === null) return null;
  if (link.isSymbolicLink()) {
    let real = null;
    try {
      real = fs.realpathSync(abs);
    } catch {
      // dangling
    }
    addUnread(scan, tool, display, real !== null && insideRoots(scan, real, root) ? "not-a-file" : "symlink-out");
    return null;
  }
  if (!link.isDirectory()) return addUnread(scan, tool, display, "not-a-file"), null;
  let entries;
  try {
    entries = fs.readdirSync(abs, { withFileTypes: true });
  } catch {
    addUnread(scan, tool, display, "unreadable");
    return null;
  }
  const left = Math.max(0, MAX_DIR_ENTRIES - scan.entries);
  if (entries.length > left) addUnread(scan, tool, display, "too-many");
  const kept = entries
    .filter((entry) => !entry.name.startsWith("."))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .slice(0, left);
  scan.entries += kept.length;
  return kept;
}

/** A symlinked folder met in a walk: said, never followed. */
function linkedDir(scan, { tool, abs, display, root }) {
  try {
    const real = fs.realpathSync(abs);
    if (!fs.statSync(real).isDirectory()) return false;
    addUnread(scan, tool, display, insideRoots(scan, real, root) ? "not-a-file" : "symlink-out");
    return true;
  } catch {
    return false;
  }
}

/** Every `*.md` under `abs`, `depth` folders down at most, up to `count.cap` files. */
function walkMarkdown(scan, { tool, place, abs, display, root, depth, count, capDisplay }) {
  const entries = listDir(scan, { tool, abs, display, root });
  if (entries === null) return;
  for (const entry of entries) {
    if (count.n >= count.cap) return void addUnread(scan, tool, capDisplay, "too-many");
    const childAbs = path.join(abs, entry.name);
    const childDisplay = `${display}/${entry.name}`;
    const markdown = entry.name.endsWith(".md");
    if (entry.isDirectory()) {
      if (markdown) addUnread(scan, tool, childDisplay, "not-a-file");
      else if (depth > 0) walkMarkdown(scan, { tool, place, abs: childAbs, display: childDisplay, root, depth: depth - 1, count, capDisplay });
      continue;
    }
    if (entry.isSymbolicLink() && !markdown) {
      linkedDir(scan, { tool, abs: childAbs, display: childDisplay, root });
      continue;
    }
    if (!markdown) continue;
    count.n += 1;
    readCandidate(scan, { tool, place, abs: childAbs, display: childDisplay, cap: scan.limits.markdownBytes, root });
  }
}

/** `<abs>/<name>/SKILL.md` for every entry of a skills folder. */
function readSkills(scan, { tool, place, abs, display, root, count }) {
  const entries = listDir(scan, { tool, abs, display, root });
  if (entries === null) return;
  for (const entry of entries) {
    if (!entry.isDirectory() && !entry.isSymbolicLink()) continue;
    if (count.n >= count.cap) return void addUnread(scan, tool, display, "too-many");
    const file = path.join(abs, entry.name, "SKILL.md");
    if (lstatOrNullQuiet(file) === null) continue;
    count.n += 1;
    readCandidate(scan, { tool, place, abs: file, display: `${display}/${entry.name}/SKILL.md`, cap: scan.limits.markdownBytes, root });
  }
}

function lstatOrNullQuiet(p) {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** `.claude/projects/<project>/memory/*.md`: nothing else under projects/ is ever listed. */
function readMemories(scan, { abs, display, root }) {
  const tool = "claude-code";
  const projects = listDir(scan, { tool, abs, display, root });
  if (projects === null) return;
  const total = { n: 0, cap: scan.limits.memories };
  let projectCount = 0;
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const memoryAbs = path.join(abs, project.name, "memory");
    const memoryDisplay = `${display}/${project.name}/memory`;
    const memoryStat = lstatOrNullQuiet(memoryAbs);
    if (memoryStat === null) continue;
    if (projectCount >= scan.limits.memoryProjects) return void addUnread(scan, tool, display, "too-many");
    projectCount += 1;
    const files = listDir(scan, { tool, abs: memoryAbs, display: memoryDisplay, root });
    if (files === null) continue;
    let perProject = 0;
    for (const file of files) {
      if (!file.name.endsWith(".md")) continue;
      const fileDisplay = `${memoryDisplay}/${file.name}`;
      if (file.isDirectory()) {
        addUnread(scan, tool, fileDisplay, "not-a-file");
        continue;
      }
      if (perProject >= scan.limits.memoriesPerProject) {
        addUnread(scan, tool, memoryDisplay, "too-many");
        break;
      }
      if (total.n >= total.cap) return void addUnread(scan, tool, display, "too-many");
      perProject += 1;
      total.n += 1;
      readCandidate(scan, { tool, place: "claude-memory", abs: path.join(memoryAbs, file.name), display: fileDisplay, cap: scan.limits.markdownBytes, root });
    }
  }
}

/** Bot-kit's secrets rules and the importer's role-file reader (kit.mjs). */
async function loadKits() {
  const [secrets, importer] = await Promise.all([importKit("bot-kit/secrets"), importKit("bot-kit/importer/read")]);
  return { secrets, codexRoleFiles: importer.codexRoleFiles };
}

/**
 * Reads the homes (`importHomes`' answer) → `{ files: RawImportFile[], unread: UnreadFile[],
 * tools: [{ tool, found }] }`. `kits`: bot-kit's `{ secrets, codexRoleFiles }` (loaded through
 * kit.mjs when not given).
 */
export async function readImportFiles(homes, { kits } = {}) {
  const limits = await importLimits();
  const { secrets, codexRoleFiles } = kits ?? (await loadKits());
  const scan = createScan(homes, limits, secrets);
  const { spell, roots } = homes;
  const claude = { tool: "claude-code", root: roots.claude };
  const codex = { tool: "codex", root: roots.codex };
  const md = limits.markdownBytes;

  // Claude Code
  walkMarkdown(scan, { ...claude, place: "claude-agent", abs: path.join(homes.claudeDir, "agents"), display: `${spell.claudeDir}/agents`, depth: MAX_WALK_DEPTH, count: { n: 0, cap: limits.agents }, capDisplay: `${spell.claudeDir}/agents` });
  readCandidate(scan, { ...claude, place: "claude-instructions", abs: path.join(homes.claudeDir, "CLAUDE.md"), display: `${spell.claudeDir}/CLAUDE.md`, cap: md });
  walkMarkdown(scan, { ...claude, place: "claude-rule", abs: path.join(homes.claudeDir, "rules"), display: `${spell.claudeDir}/rules`, depth: MAX_WALK_DEPTH, count: { n: 0, cap: limits.rules }, capDisplay: `${spell.claudeDir}/rules` });
  readMemories(scan, { abs: path.join(homes.claudeDir, "projects"), display: `${spell.claudeDir}/projects`, root: roots.claude });
  readSkills(scan, { ...claude, place: "claude-skill", abs: path.join(homes.claudeDir, "skills"), display: `${spell.claudeDir}/skills`, count: { n: 0, cap: limits.skills } });
  readCandidate(scan, { ...claude, place: "claude-json", abs: homes.claudeJson, display: spell.claudeJson, cap: limits.claudeJsonBytes });
  readCandidate(scan, { tool: "claude-code", root: null, place: "claude-mcp-json", abs: homes.mcpJson, display: ".mcp.json", cap: limits.configBytes });

  // Codex
  const override = path.join(homes.codexDir, "AGENTS.override.md");
  const instructions = lstatOrNullQuiet(override) !== null ? "AGENTS.override.md" : "AGENTS.md";
  readCandidate(scan, { ...codex, place: "codex-instructions", abs: path.join(homes.codexDir, instructions), display: `${spell.codexDir}/${instructions}`, cap: md });
  const config = readCandidate(scan, { ...codex, place: "codex-config", abs: path.join(homes.codexDir, "config.toml"), display: `${spell.codexDir}/config.toml`, cap: limits.configBytes });
  if (config !== null) {
    let roles = [];
    try {
      roles = [...codexRoleFiles(config)];
    } catch {
      roles = [];
    }
    const seen = new Set();
    for (const rel of roles) {
      // bot-kit hands relative paths without `..`; checked again here, never trusted.
      if (typeof rel !== "string" || rel === "" || path.isAbsolute(rel) || rel.split(/[\\/]/u).includes("..") || seen.has(rel)) continue;
      seen.add(rel);
      if (seen.size > limits.agents) {
        addUnread(scan, "codex", `${spell.codexDir}/config.toml`, "too-many");
        break;
      }
      readCandidate(scan, { ...codex, place: "codex-role", abs: path.join(homes.codexDir, ...rel.split("/")), display: `${spell.codexDir}/${rel}`, cap: limits.configBytes });
    }
  }
  walkMarkdown(scan, { ...codex, place: "codex-prompt", abs: path.join(homes.codexDir, "prompts"), display: `${spell.codexDir}/prompts`, depth: 0, count: { n: 0, cap: limits.prompts }, capDisplay: `${spell.codexDir}/prompts` });
  const codexSkills = { n: 0, cap: limits.skills };
  readSkills(scan, { ...codex, place: "codex-skill", abs: path.join(homes.codexDir, "skills"), display: `${spell.codexDir}/skills`, count: codexSkills });
  readSkills(scan, { tool: "codex", root: null, place: "codex-skill", abs: homes.agentsSkills, display: ".agents/skills", count: codexSkills });

  const exists = (p) => lstatOrNullQuiet(p) !== null;
  return {
    files: scan.files,
    unread: scan.unread,
    tools: [
      { tool: "claude-code", found: exists(homes.claudeDir) || exists(homes.claudeJson) },
      { tool: "codex", found: exists(homes.codexDir) },
    ],
  };
}
