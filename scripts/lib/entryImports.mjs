// What a page's entry module loads before it runs: every repo file reached from it by an import
// that runs at load time (scripts/lib/importCycles.mjs `isRuntimeImport`: not `import type`, not a
// dynamic `import()`), and by an eager `import.meta.glob("./*/name.{ts,tsx}", { eager: true })`
// (bot-web's feature registry). The bundler puts all of these in the entry's chunk, less what it
// shakes out, so a file here is a file a first load fetches and parses.
import * as fs from "node:fs";
import * as path from "node:path";

import { isRuntimeImport, resolveImport } from "./importCycles.mjs";
import { SPECIFIER } from "./sourceImports.mjs";

const EAGER_GLOB = /import\.meta\.glob(?:<[^>]*>)?\(\s*["']([^"']+)["']\s*,\s*\{[^}]*\beager:\s*true/g;
const ONE_LEVEL = /^\.\/\*\/([^/{}*]+)\.\{([^}]+)\}$/;

/** The files a `./*\/name.{a,b}` glob in `file` matches (the only shape the app uses; another throws). */
function globbed(root, file, pattern) {
  const shape = ONE_LEVEL.exec(pattern);
  if (shape === null) throw new Error(`${file}: an eager glob this reader does not know: ${pattern}`);
  const dir = path.posix.dirname(file);
  const out = [];
  for (const entry of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!entry.isDirectory()) continue;
    for (const ext of shape[2].split(",")) {
      const rel = `${dir}/${entry.name}/${shape[1]}.${ext.trim()}`;
      if (fs.existsSync(path.join(root, rel))) out.push(rel);
    }
  }
  return out;
}

/** Every repo file `entry` (repo-relative) loads at load time, each with the file that first imports it (the entry's is null). */
export function loadTimeImports(root, entry) {
  const parent = new Map([[entry, null]]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift();
    if (!/\.[cm]?[jt]sx?$/.test(file)) continue;
    const text = fs.readFileSync(path.join(root, file), "utf8");
    const reach = (to) => {
      if (to === null || parent.has(to)) return;
      parent.set(to, file);
      queue.push(to);
    };
    for (const glob of text.matchAll(EAGER_GLOB)) for (const to of globbed(root, file, glob[1])) reach(to);
    for (const match of text.matchAll(SPECIFIER)) if (isRuntimeImport(text, match)) reach(resolveImport(root, match[2], file));
  }
  return parent;
}

/** The import chain from the entry to `file` (`a -> b -> file`), or null when the entry does not load it. */
export function chainTo(imports, file) {
  if (!imports.has(file)) return null;
  const chain = [];
  for (let at = file; at !== null; at = imports.get(at)) chain.unshift(at);
  return chain.join(" -> ");
}
