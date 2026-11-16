// The names of T3's own MCP tools (the `t3-code` server every T3 session gets), read from the
// pinned source in vendor/t3code (never at runtime: a prod install has no checkout). Used by the
// launcher's tests (every tool is classified for Bots) and verify:bots-offline (c).
import * as fs from "node:fs";
import * as path from "node:path";

const TOOLKITS = path.join("apps", "server", "src", "mcp", "toolkits");
// Tool.make("name", …), Tool.make(SOME_CONSTANT, …) or Tool.make(Module.SOME_CONSTANT, …)
const TOOL_MAKE = /Tool\.make\(\s*(?:"([a-z0-9_]+)"|(?:[A-Za-z_$][\w$]*\.)?([A-Z][A-Z0-9_]*)(?![\w$]))/g;

/**
 * `{ names, files, unresolved }`: every tool name in `<t3>/apps/server/src/mcp/toolkits/<kit>/tools.ts`
 * (sorted, once each). A constant name is resolved from an `export const NAME = "…"` anywhere in
 * the T3 packages' sources it imports; one that cannot be is listed in `unresolved`.
 */
export function t3McpToolNames(t3Root) {
  const kits = path.join(t3Root, TOOLKITS);
  const files = fs
    .readdirSync(kits, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(kits, entry.name, "tools.ts"))
    .filter((file) => fs.existsSync(file));
  const names = new Set();
  const unresolved = [];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    for (const match of text.matchAll(TOOL_MAKE)) {
      if (match[1]) {
        names.add(match[1]);
        continue;
      }
      const value = resolveConstant(t3Root, match[2]);
      if (value === null) unresolved.push(`${path.relative(t3Root, file)}: ${match[2]}`);
      else names.add(value);
    }
  }
  return { names: [...names].sort(), files, unresolved };
}

function resolveConstant(t3Root, name) {
  const pattern = new RegExp(`export const ${name}\\s*=\\s*"([a-z0-9_]+)"`);
  for (const dir of [path.join(t3Root, "packages"), path.join(t3Root, "apps", "server", "src")]) {
    const found = searchDir(dir, pattern);
    if (found !== null) return found;
  }
  return null;
}

function searchDir(dir, pattern) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = searchDir(full, pattern);
      if (found !== null) return found;
    } else if (entry.isFile() && /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name)) {
      const match = pattern.exec(fs.readFileSync(full, "utf8"));
      if (match) return match[1];
    }
  }
  return null;
}
