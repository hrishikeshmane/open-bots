// Which MCP servers reach a Bot session, and where the host slips in others.
//
// Bots may use only `t3-code` (T3 registers it per session), `connectors` (the
// Bot folder's `.mcp.json`) and what a super user opts in to. The host adds
// more without asking, through Claude Code's own discovery:
//   - user scope: a wrapper around `claude` may run `claude mcp add-json
//     --scope user <server> …` into every new CLAUDE_CONFIG_DIR's .claude.json;
//   - project scope: Claude reads `.mcp.json` in the session's cwd AND every
//     ancestor up to `/`, and in non-interactive (SDK) sessions it approves
//     pending project servers by itself, so a server in `~/.mcp.json` (an agent
//     installer's, say) joins every Bot whose folder lives under $HOME;
//   - plugins, `--mcp-config`, agent frontmatter and claude.ai connectors.
// The bots settings answer all of them with Claude's `allowedMcpServers`
// (botsSettings.mjs). This module finds the names to deny on top (deny wins
// over any allowlist a project file might add) and audits session transcripts
// for servers that got through anyway.
import * as fs from "node:fs";
import * as path from "node:path";

/** Claude's `allowedMcpServers`/`deniedMcpServers` serverName: letters, digits, `_` and `-`. */
export const MCP_POLICY_NAME = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_CONFIG_BYTES = 1024 * 1024;
/** Per file and per audit call: an `ensure` is synchronous (control API, launcher start). */
const MAX_TRANSCRIPT_READ = 4 * 1024 * 1024;
const MAX_AUDIT_BYTES = 16 * 1024 * 1024;
const MAX_TRANSCRIPTS_PER_AUDIT = 200;
/** Cursor entries kept; older, fully read transcripts fall behind the `doneBefore` watermark. */
const MAX_CURSOR_ENTRIES = 2000;
/** One verification session's transcripts are read whole, up to this much each. */
const MAX_VERIFY_TRANSCRIPT = 64 * 1024 * 1024;
const PROJECT_SETTINGS = [path.join(".claude", "settings.json"), path.join(".claude", "settings.local.json")];

const unique = (values) => [...new Set(values)];
const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * Reads a small file the way Claude would (through symlinks), but only a regular file
 * under the size cap; O_NONBLOCK so a planted FIFO cannot hang us. Null on any problem.
 */
function readSmallFile(file, maxBytes) {
  let fd;
  try {
    fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
  } catch {
    return null;
  }
  try {
    const stat = fs.fstatSync(fd);
    if (!stat.isFile() || stat.size > maxBytes) return null;
    const buffer = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < stat.size) {
      const read = fs.readSync(fd, buffer, offset, stat.size - offset, offset);
      if (read === 0) break;
      offset += read;
    }
    return buffer.subarray(0, offset).toString("utf8");
  } catch {
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function readJsonFile(file) {
  const text = readSmallFile(file, MAX_CONFIG_BYTES);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * `dir` and every ancestor up to the filesystem root (Claude's walk for project `.mcp.json`).
 * `top` (tests only: `paths.ancestorsTop`, a scratch machine's root) ends the walk there, so a test
 * never reads the folders above its temp dir (D113: they can be the real home).
 */
export function ancestorDirs(dir, top = null) {
  const dirs = [];
  let current = path.resolve(dir);
  const last = top === null ? null : path.resolve(top);
  for (;;) {
    dirs.push(current);
    const parent = path.dirname(current);
    if (parent === current || current === last) return dirs;
    current = parent;
  }
}

function serverNames(holder) {
  return isRecord(holder?.mcpServers) ? Object.keys(holder.mcpServers) : [];
}

function childDirs(dir) {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !entry.isSymbolicLink())
      .map((entry) => path.join(dir, entry.name));
  } catch {
    return [];
  }
}

/**
 * MCP servers configured where a Bot session would pick them up, read-only:
 *   - `.mcp.json` in every ancestor of the projects dir (both spellings), e.g. ~/.mcp.json;
 *   - each Bot folder's own `.mcp.json` (servers other than the allowed ones);
 *   - each Bot folder's `.claude/settings{,.local}.json`: names it enables or allowlists,
 *     and whether it widens the allowlist (union across settings sources), so the caller
 *     can deny those names (a deny wins over every allowlist).
 * An ALLOWED name in an ancestor `.mcp.json` (e.g. a `connectors` in ~/.mcp.json) cannot be
 * denied by name: Claude would start it in every Bot folder without its own `.mcp.json`
 * (`enabledMcpjsonServers: ["connectors"]`). It is reported in `widening` (`shadowsAllowed`)
 * and as the source's `allowedNames`; pinning connectors by command is the v1.1 fix.
 * `allowed` is the set of names Bots may use; `names` are the others. Never throws.
 */
export function discoverConfiguredMcpServers({ projectsDirs, allowed, top = null }) {
  const sources = [];
  const widening = [];
  const seenFiles = new Set();
  const note = (file, scope, servers, allowedNames = []) => {
    if (servers.length > 0) sources.push({ file, scope, servers: unique(servers), ...(allowedNames.length > 0 ? { allowedNames } : {}) });
  };
  const ancestors = unique(projectsDirs.filter(Boolean).flatMap((dir) => ancestorDirs(dir, top)));
  for (const dir of ancestors) {
    const file = path.join(dir, ".mcp.json");
    if (seenFiles.has(file)) continue;
    seenFiles.add(file);
    const servers = serverNames(readJsonFile(file));
    const shadowing = unique(servers.filter((name) => allowed.has(name)));
    note(file, "ancestor", servers, shadowing);
    if (shadowing.length > 0) widening.push({ file, keys: ["shadowsAllowed"], names: shadowing });
  }
  // Each Bot folder once, by its first spelling (both spellings of the projects dir list the same folders).
  const bots = new Map();
  for (const bot of projectsDirs.filter(Boolean).flatMap(childDirs)) {
    let real = bot;
    try {
      real = fs.realpathSync(bot);
    } catch {
      // keep the typed path
    }
    if (!bots.has(real)) bots.set(real, bot);
  }
  for (const bot of bots.values()) {
    note(path.join(bot, ".mcp.json"), "bot", serverNames(readJsonFile(path.join(bot, ".mcp.json"))).filter((name) => !allowed.has(name)));
    for (const relative of PROJECT_SETTINGS) {
      const file = path.join(bot, relative);
      const settings = readJsonFile(file);
      if (!isRecord(settings)) continue;
      const names = [];
      const keys = [];
      if (Array.isArray(settings.allowedMcpServers)) {
        for (const entry of settings.allowedMcpServers) {
          if (isRecord(entry) && typeof entry.serverName === "string" && !allowed.has(entry.serverName)) names.push(entry.serverName);
          else if (isRecord(entry) && (entry.serverCommand !== undefined || entry.serverUrl !== undefined)) keys.push("allowedMcpServers (command/url)");
        }
        if (names.length > 0) keys.push("allowedMcpServers");
      }
      if (Array.isArray(settings.enabledMcpjsonServers)) {
        names.push(...settings.enabledMcpjsonServers.filter((name) => typeof name === "string" && !allowed.has(name)));
      }
      if (settings.enableAllProjectMcpServers === true) keys.push("enableAllProjectMcpServers");
      note(file, "bot-settings", names);
      if (keys.length > 0) widening.push({ file, keys: unique(keys) });
    }
  }
  return { sources, widening, names: unique(sources.flatMap((source) => source.servers)).filter((name) => !allowed.has(name)) };
}

/** A stdio server config's command line (`[command, ...args]`), or null for remote/invalid ones. */
function stdioCommand(config) {
  if (!isRecord(config)) return null;
  if (config.type !== undefined && config.type !== "stdio") return null;
  if (typeof config.command !== "string" || config.command === "") return null;
  const args = Array.isArray(config.args) ? config.args : [];
  if (!args.every((arg) => typeof arg === "string")) return null;
  return [config.command, ...args];
}

/** A remote (http/sse) server config's URL, or null for stdio/invalid ones. */
function remoteUrl(config) {
  if (!isRecord(config) || (config.type !== "http" && config.type !== "sse") || typeof config.url !== "string" || config.url === "") return null;
  return config.url;
}

/**
 * The command lines of the opted-in stdio servers and the URLs of the opted-in remote ones, as
 * configured where a Bot session picks them up: the bots dir's `.claude.json` (user scope and
 * every `projects.*` local scope), every ancestor `.mcp.json` of the projects dir, and each Bot
 * folder's `.mcp.json`. Once connectors are pinned, Claude starts a stdio server only when its
 * command line is listed (`serverCommand`) and a remote one only when its URL is (`serverUrl`),
 * so these are pinned too (sources this does not read, such as plugins, then cannot start them).
 * `unpinned`: opted-in names configured nowhere we read.
 */
export function configuredOptInServers({ configDir, projectsDirs, names, top = null }) {
  const wanted = new Set(names ?? []);
  const commands = [];
  const urls = [];
  const found = new Set();
  const take = (servers) => {
    if (!isRecord(servers)) return;
    for (const [name, config] of Object.entries(servers)) {
      if (!wanted.has(name)) continue;
      const command = stdioCommand(config);
      const url = remoteUrl(config);
      if (command !== null) commands.push(command);
      if (url !== null) urls.push(url);
      if (command !== null || url !== null) found.add(name);
    }
  };
  const state = configDir ? readJsonFile(path.join(configDir, ".claude.json")) : null;
  take(state?.mcpServers);
  if (isRecord(state?.projects)) for (const project of Object.values(state.projects)) take(project?.mcpServers);
  for (const dir of unique(projectsDirs.filter(Boolean).flatMap((dir) => ancestorDirs(dir, top)))) take(readJsonFile(path.join(dir, ".mcp.json"))?.mcpServers);
  for (const bot of unique(projectsDirs.filter(Boolean).flatMap(childDirs))) take(readJsonFile(path.join(bot, ".mcp.json"))?.mcpServers);
  return { commands, urls: unique(urls), unpinned: [...wanted].filter((name) => !found.has(name)).sort() };
}

/** `mcp__<server>__<tool>` → `<server>`. */
export function serverOfTool(name) {
  if (typeof name !== "string") return null;
  const match = /^mcp__(.+?)__./.exec(name);
  return match?.[1] ?? null;
}

const nameOf = (value) => (typeof value === "string" ? value : isRecord(value) && typeof value.name === "string" ? value.name : null);

/** How a server shows up that proves Claude admitted it (`called` alone does not: the model can name any tool). */
export const ADMITTED_SIGNALS = new Set(["instructions", "tools", "pending", "needs-auth", "failed"]);

/** Signals that prove the transcript lists servers at all (verify check d needs one for t3-code). */
const LISTING_SIGNALS = new Set(["instructions", "tools"]);

/**
 * The MCP servers a Claude session transcript (its JSONL) shows, by name, with how each
 * showed up: `instructions` (server instructions joined the context), `tools` (its tools
 * were listed: deferred, recorded or inline in the prompt snapshot), `pending`/`needs-auth`/
 * `failed` (Claude tried to connect it), `called` (a tool_use block names it; the model
 * writes these freely, so it proves nothing on its own). Blocked servers never appear:
 * Claude does not even start them. Only the attachment types Claude Code 2.1.296 writes are
 * read; anything else is skipped, which check (d) catches (no listing of t3-code).
 */
export function transcriptMcpServers(text) {
  const servers = new Map();
  const add = (name, signal) => {
    if (typeof name !== "string" || name === "") return;
    if (!servers.has(name)) servers.set(name, new Set());
    servers.get(name).add(signal);
  };
  for (const line of String(text).split("\n")) {
    // Cheap prefilter: every signal below spells mcp/Mcp somewhere in the line.
    if (!/mcp/i.test(line)) continue;
    let entry;
    try {
      entry = JSON.parse(line);
    } catch {
      continue;
    }
    const attachment = isRecord(entry?.attachment) ? entry.attachment : null;
    const list = (key) => (Array.isArray(attachment?.[key]) ? attachment[key] : []);
    switch (attachment?.type) {
      case "mcp_instructions_delta":
        for (const name of list("addedNames")) add(nameOf(name), "instructions");
        break;
      case "deferred_tools_delta":
        for (const name of list("addedNames")) add(serverOfTool(nameOf(name)), "tools");
        for (const name of list("pendingMcpServers")) add(nameOf(name), "pending");
        for (const name of list("needsAuthMcpServers")) add(nameOf(name), "needs-auth");
        for (const name of list("failedMcpServers")) add(nameOf(name), "failed");
        break;
      case "deferred_tools_record":
        for (const record of list("entries")) add(serverOfTool(nameOf(record)), "tools");
        break;
      case "prompt_snapshot":
        // Tools sent inline with the prompt (not deferred), e.g. when tool search is off.
        for (const tool of list("tools")) add(serverOfTool(nameOf(tool)), "tools");
        break;
      default:
        break;
    }
    const content = entry?.message?.content;
    if (Array.isArray(content)) {
      for (const block of content) if (block?.type === "tool_use") add(serverOfTool(block.name), "called");
    }
  }
  return servers;
}

/** A Map from transcriptMcpServers() as `{ name: [signals] }`, sorted. */
export function serversToJson(servers) {
  return Object.fromEntries([...servers.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, signals]) => [name, [...signals].sort()]));
}

/**
 * Check (d) of verify:bots-permissions: every MCP server the session shows is allowed
 * (`called` counts too: in the verify turn the prompt is ours), and `t3-code` shows through
 * a listing (its tools or instructions): proof the transcript format is still readable. T3
 * always attaches t3-code, so without such a listing the check is inconclusive and fails.
 */
export function evaluateMcpServers({ servers, allowed, transcripts }) {
  const names = [...servers.keys()].sort();
  const allowedSet = new Set(allowed);
  const unexpected = names.filter((name) => !allowedSet.has(name));
  const evidence = [...(servers.get("t3-code") ?? [])].some((signal) => LISTING_SIGNALS.has(signal));
  const ok = transcripts.length > 0 && evidence && unexpected.length === 0;
  const listed = names.map((name) => `${name} (${[...servers.get(name)].sort().join(", ")})`).join("; ") || "none";
  return {
    id: "d",
    name: "only allowlisted MCP servers reach the session",
    ok,
    detail:
      transcripts.length === 0
        ? "inconclusive: no session transcript found in the bots config dir"
        : unexpected.length > 0
          ? `unexpected MCP servers: ${unexpected.join(", ")}; seen: ${listed}`
          : evidence
            ? `only allowed servers: ${listed}`
            : `inconclusive: no listing of t3-code's tools or instructions in the transcript (format changed?); seen: ${listed}`,
    connected: names,
    unexpected,
  };
}

/** Claude's project-dir name for a cwd in `<config>/projects/`: every non-alphanumeric becomes `-`. */
export function transcriptDirName(cwd) {
  return path.resolve(cwd).replace(/[^A-Za-z0-9]/g, "-");
}

function plainDir(dir) {
  try {
    const stat = fs.lstatSync(dir);
    return stat.isDirectory() && !stat.isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * `{ key: "<project dir>/<file>.jsonl", file, size, mtimeMs }` for every transcript in the config dir; no symlinks.
 *
 * @param {string} configDir
 * @param {{ cwds?: ReadonlyArray<string> | null }} [options] `cwds`: only these folders' transcripts
 */
export function listTranscripts(configDir, { cwds = null } = {}) {
  const projects = path.join(configDir, "projects");
  if (!plainDir(projects)) return [];
  let dirs = childDirs(projects).map((dir) => path.basename(dir));
  if (cwds !== null) {
    const wanted = new Set(cwds.map(transcriptDirName));
    const suffixes = unique(cwds.map((cwd) => `-${path.basename(cwd).replace(/[^A-Za-z0-9]/g, "-")}`));
    dirs = dirs.filter((name) => wanted.has(name) || suffixes.some((suffix) => name.endsWith(suffix)));
  }
  const files = [];
  // `<project>/<session>.jsonl`, and a session's subagents in `<project>/<session>/subagents/*.jsonl`.
  const collect = (relative) => {
    let entries = [];
    try {
      entries = fs.readdirSync(path.join(projects, relative), { withFileTypes: true });
    } catch {
      return [];
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".jsonl")) continue;
      const file = path.join(projects, relative, entry.name);
      try {
        const stat = fs.lstatSync(file);
        if (stat.isFile()) files.push({ key: `${relative}/${entry.name}`, file, size: stat.size, mtimeMs: stat.mtimeMs });
      } catch {
        // gone meanwhile
      }
    }
    return entries;
  };
  for (const dir of dirs) {
    for (const entry of collect(dir)) {
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
      const subagents = path.join(dir, entry.name, "subagents");
      if (plainDir(path.join(projects, subagents))) collect(subagents);
    }
  }
  return files;
}

/** Up to `length` bytes of a regular file from `offset`, never through a symlink. */
function readRange(file, offset, length) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!fs.fstatSync(fd).isFile()) return Buffer.alloc(0);
    const buffer = Buffer.alloc(length);
    let read = 0;
    while (read < length) {
      const count = fs.readSync(fd, buffer, read, length - read, offset + read);
      if (count === 0) break;
      read += count;
    }
    return buffer.subarray(0, read);
  } finally {
    fs.closeSync(fd);
  }
}

/** Every MCP server named in whole transcripts (for one verification session). */
export function transcriptsMcpServers(files) {
  const servers = new Map();
  for (const { file, size } of files) {
    let text;
    try {
      text = readRange(file, 0, Math.min(size, MAX_VERIFY_TRANSCRIPT)).toString("utf8");
    } catch {
      continue;
    }
    for (const [name, signals] of transcriptMcpServers(text)) {
      if (!servers.has(name)) servers.set(name, new Set());
      for (const signal of signals) servers.get(name).add(signal);
    }
  }
  return servers;
}

/**
 * Incremental audit of every Bot session transcript in the bots config dir (subagents
 * included): reads only what was appended since `cursor` (`{ key: byteOffset }`), whole
 * lines only, newest files first, within MAX_TRANSCRIPTS_PER_AUDIT files, MAX_TRANSCRIPT_READ
 * bytes per file and MAX_AUDIT_BYTES per call; the rest is picked up next time. The cursor
 * keeps at most MAX_CURSOR_ENTRIES files: older, fully read ones move behind `doneBefore`
 * (an mtime watermark: a file without an entry and not newer than it counts as read).
 * Returns the new cursor and watermark and, per file, the MCP servers it named. Never
 * throws on a bad file.
 */
export function auditSessions(configDir, cursor = {}, { doneBefore = 0, maxCursor = MAX_CURSOR_ENTRIES } = {}) {
  const files = listTranscripts(configDir).sort((a, b) => b.mtimeMs - a.mtimeMs);
  const watermark = Number.isFinite(doneBefore) ? doneBefore : 0;
  const next = {};
  const order = [];
  const sessions = [];
  let scanned = 0;
  let budget = MAX_AUDIT_BYTES;
  for (const transcript of files) {
    const known = Number.isSafeInteger(cursor[transcript.key]) && cursor[transcript.key] >= 0;
    if (!known && transcript.mtimeMs <= watermark) continue;
    const previous = known ? cursor[transcript.key] : 0;
    // A shorter file was rewritten: read it again from the start.
    const offset = previous > transcript.size ? 0 : previous;
    next[transcript.key] = offset;
    order.push(transcript);
    if (offset === transcript.size || scanned >= MAX_TRANSCRIPTS_PER_AUDIT || budget <= 0) continue;
    scanned += 1;
    let chunk;
    try {
      chunk = readRange(transcript.file, offset, Math.min(transcript.size - offset, MAX_TRANSCRIPT_READ, budget));
    } catch {
      continue;
    }
    budget -= chunk.length;
    const lastNewline = chunk.lastIndexOf(0x0a);
    // A single line longer than the per-file window is skipped rather than re-read forever.
    const consumed = lastNewline >= 0 ? lastNewline + 1 : chunk.length === MAX_TRANSCRIPT_READ ? chunk.length : 0;
    next[transcript.key] = offset + consumed;
    if (consumed === 0) continue;
    const servers = transcriptMcpServers(chunk.subarray(0, consumed).toString("utf8"));
    if (servers.size > 0) sessions.push({ session: transcript.key, servers });
  }
  // Bound the cursor: drop the oldest entries while they are fully read, raising the watermark.
  let nextDoneBefore = watermark;
  for (let index = order.length - 1; index >= maxCursor; index -= 1) {
    const transcript = order[index];
    if (next[transcript.key] !== transcript.size) break;
    delete next[transcript.key];
    nextDoneBefore = Math.max(nextDoneBefore, transcript.mtimeMs);
  }
  return { cursor: next, doneBefore: nextDoneBefore, sessions };
}
