// A scratch $HOME planted with the host agent homes OpenBots must never modify (~/.claude,
// ~/.claude.json, ~/.codex, ~/.mcp.json), a snapshot of them, and a diff that names
// everything created, changed or removed under them. For QA that runs a private T3 (or anything
// else) with HOME pointed at the scratch dir: plant, snapshot, run, snapshot again, diff.
// Reads are not detected (atime is unreliable); writes, new files and removals are.
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

/** The entries in $HOME the canary watches, and any sibling whose name starts like one (`.claude.json.backup`, `.codex-x`). */
export const CANARY_ENTRIES = Object.freeze([".claude", ".claude.json", ".codex", ".mcp.json"]);
const WATCHED_PREFIXES = Object.freeze([".claude", ".codex", ".mcp"]);

const PLANTED = Object.freeze({
  ".claude/settings.json": `${JSON.stringify({ canary: "openbots" })}\n`,
  ".claude/CLAUDE.md": "# canary: OpenBots must never change this file\n",
  ".claude/skills/canary-skill/SKILL.md": "---\nname: canary-skill\ndescription: A canary skill.\n---\nNever run.\n",
  // One transcript line in Claude's usage format, so T3's usage reader would have something to read.
  ".claude/projects/-canary/canary.jsonl": `${JSON.stringify({ type: "assistant", timestamp: "2026-10-15T00:00:00.000Z", sessionId: "canary", message: { id: "m", model: "claude-haiku-4-5", usage: { input_tokens: 1, output_tokens: 1 } } })}\n`,
  ".claude.json": `${JSON.stringify({ canary: "openbots", numStartups: 0 })}\n`,
  ".codex/config.toml": "# canary: OpenBots must never change this file\n",
  ".codex/sessions/2026/10/15/rollout-canary.jsonl": "{}\n",
  ".mcp.json": `${JSON.stringify({ mcpServers: {} })}\n`,
});

/** Creates `home` (0700) with the canary files (0600, dirs 0700). Returns `home`. */
export function plantHomeCanary(home) {
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  for (const [relative, contents] of Object.entries(PLANTED)) {
    const file = path.join(home, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, contents, { mode: 0o600 });
  }
  return home;
}

function signature(file) {
  const stat = fs.lstatSync(file, { bigint: true });
  const base = `mode=${(Number(stat.mode) & 0o7777).toString(8)} mtime=${stat.mtimeNs} ctime=${stat.ctimeNs}`;
  if (stat.isSymbolicLink()) return `link ${fs.readlinkSync(file)} ${base}`;
  if (stat.isDirectory()) return `dir ${base}`;
  if (stat.isFile()) return `file size=${stat.size} sha256=${createHash("sha256").update(fs.readFileSync(file)).digest("hex")} ${base}`;
  return `other ${base}`;
}

/** Every watched path under `home` (relative) with its type, mode, times and, for files, size and hash. */
export function snapshotHomeCanary(home) {
  const out = new Map();
  const visit = (relative) => {
    const file = path.join(home, relative);
    let sig;
    try {
      sig = signature(file);
    } catch {
      return; // vanished mid-walk: the diff reports it as removed
    }
    out.set(relative, sig);
    if (sig.startsWith("dir ")) {
      for (const name of fs.readdirSync(file).sort()) visit(path.join(relative, name));
    }
  };
  let names = [];
  try {
    names = fs.readdirSync(home);
  } catch {
    return out;
  }
  for (const name of names.filter((entry) => WATCHED_PREFIXES.some((prefix) => entry.startsWith(prefix))).sort()) visit(name);
  return out;
}

/** What changed between two snapshots: `created`, `changed` and `removed` relative paths (sorted). */
export function diffHomeCanary(before, after) {
  const created = [...after.keys()].filter((key) => !before.has(key)).sort();
  const removed = [...before.keys()].filter((key) => !after.has(key)).sort();
  const changed = [...after.keys()].filter((key) => before.has(key) && before.get(key) !== after.get(key)).sort();
  return { created, changed, removed, clean: created.length + changed.length + removed.length === 0 };
}
