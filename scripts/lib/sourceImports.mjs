// What our import checks share (check-t3-imports.mjs, check-layers.mjs): the walk over our source
// folders and the specifier matcher.
import * as fs from "node:fs";
import * as path from "node:path";

export const SKIPPED_DIRS = new Set(["node_modules", "dist", ".vite-plus", ".turbo", ".tanstack", ".cache", "coverage"]);
export const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);

// Comments and whitespace allowed between the keyword and the specifier.
const GAP = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
// `from "…"`, `import "…"`, `import("…")`, `require("…")`, `import x = require("…")`.
export const SPECIFIER = new RegExp(String.raw`(?:\bfrom|\bimport${GAP}\(|\bimport|\brequire${GAP}\()${GAP}(["'\`])([^"'\`\n]+)\1`, "g");
export const REFERENCE_TYPES = /\/\/\/\s*<reference\s+(?:types|path)\s*=\s*(["'])([^"']+)\1/g;

/** Every file under `dir`, repo-relative with forward slashes; skips symlinks (node_modules links, overlay mounts). */
export function* walk(dir, root) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      yield* walk(full, root);
    } else if (entry.isFile()) {
      yield path.relative(root, full).split(path.sep).join("/");
    }
  }
}

export function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

/** Each import specifier in `text` with its line: static, type-only, side-effect, dynamic, require, re-export. */
export function* specifiersOf(text, { referenceTypes = false } = {}) {
  for (const pattern of referenceTypes ? [SPECIFIER, REFERENCE_TYPES] : [SPECIFIER]) {
    const re = new RegExp(pattern.source, pattern.flags);
    for (let match = re.exec(text); match !== null; match = re.exec(text)) yield { specifier: match[2], line: lineOf(text, match.index) };
  }
}
