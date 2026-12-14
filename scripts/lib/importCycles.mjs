// Runtime import cycles among our files (check-layers.mjs). A cycle works only while nothing on
// either side reads the other at load time, so one edit that does turns it into an undefined at
// startup. Type-only imports (`import type`, `export type`, `{ type A }` with every name a type)
// and dynamic `import()` do not run at load time and are left out.
import * as fs from "node:fs";
import * as path from "node:path";

import { SOURCE_EXTENSIONS, SPECIFIER, walk } from "./sourceImports.mjs";

const PACKAGE_DIRS = {
  "@open-bots/bot-kit": "packages/bot-kit/",
  "@open-bots/bot-ui": "packages/bot-ui/",
  "@open-bots/t3-adapter": "packages/t3-adapter/",
  "@open-bots/connectors-mcp": "packages/connectors-mcp/",
  "@open-bots/fake-agent": "packages/fake-agent/",
};
const PROBE_EXTENSIONS = [".ts", ".tsx", ".mts", ".mjs", ".js", ".jsx", ".cjs"];

/** The statement a `from "…"` belongs to starts at the last `import`/`export` keyword at a line or statement start. */
const STATEMENT_START = /(?:^|[;\n}])\s*(import|export)\b/g;

/** Whether the import or re-export `match` (a SPECIFIER match in `text`) runs at load time. */
export function isRuntimeImport(text, match) {
  const head = match[0];
  if (/^import(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*\(/.test(head)) return false;
  if (!head.startsWith("from")) return true;
  const before = text.slice(Math.max(0, match.index - 4000), match.index);
  let start = -1;
  let keyword = "";
  for (const found of before.matchAll(STATEMENT_START)) {
    start = found.index + found[0].length - found[1].length;
    keyword = found[1];
  }
  if (start < 0) return true;
  const clause = before.slice(start + keyword.length).trim();
  if (/^type\b(?!\s*,)(?!\s+from\b)/.test(clause)) return false;
  const braces = /^\{([\s\S]*)\}$/.exec(clause);
  if (braces) {
    const names = braces[1].split(",").map((name) => name.trim()).filter((name) => name !== "");
    if (names.length > 0 && names.every((name) => /^type\s/.test(name))) return false;
  }
  return true;
}

function probe(root, base) {
  const candidates = [base];
  const stripped = base.replace(/\.[cm]?jsx?$/, "");
  for (const ext of PROBE_EXTENSIONS) candidates.push(`${stripped}${ext}`, `${base}${ext}`);
  for (const ext of PROBE_EXTENSIONS) candidates.push(`${base}/index${ext}`);
  for (const candidate of candidates) {
    try {
      if (fs.statSync(path.join(root, candidate)).isFile()) return candidate;
    } catch {
      // not this one
    }
  }
  return null;
}

/** The repo file a specifier in `fromFile` loads, or null for a package outside this repo. */
export function resolveImport(root, specifier, fromFile) {
  if (specifier.startsWith(".")) return probe(root, path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier)));
  if (specifier.startsWith("~/")) {
    const app = /^apps\/(bot-web|bot-mobile)\//.exec(fromFile);
    return app ? probe(root, `apps/${app[1]}/src/${specifier.slice(2)}`) : null;
  }
  const name = Object.keys(PACKAGE_DIRS).find((pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`));
  if (name === undefined) return null;
  const sub = specifier.slice(name.length + 1);
  return probe(root, `${PACKAGE_DIRS[name]}src/${sub === "" ? "index" : sub}`);
}

/**
 * Each runtime import cycle among the non-test source files of apps/ and packages/: `files`, every
 * file in the knot, and `loop`, one way round it from the first (`a -> b -> a`).
 */
export function findImportCycles({ root, isTestFile }) {
  const edges = new Map();
  for (const top of ["apps", "packages"]) {
    for (const rel of walk(path.join(root, top), root)) {
      if (!SOURCE_EXTENSIONS.has(path.posix.extname(rel)) || rel.endsWith(".d.ts") || isTestFile(rel)) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      const targets = new Set();
      for (const match of text.matchAll(new RegExp(SPECIFIER.source, SPECIFIER.flags))) {
        if (!isRuntimeImport(text, match)) continue;
        const target = resolveImport(root, match[2], rel);
        if (target !== null && target !== rel && !isTestFile(target)) targets.add(target);
      }
      edges.set(rel, [...targets].sort());
    }
  }
  // Tarjan's strongly connected components; each one bigger than a file is a cycle.
  const index = new Map();
  const low = new Map();
  const stack = [];
  const onStack = new Set();
  const components = [];
  let next = 0;
  const visit = (file) => {
    index.set(file, next);
    low.set(file, next);
    next += 1;
    stack.push(file);
    onStack.add(file);
    for (const target of edges.get(file) ?? []) {
      if (!edges.has(target)) continue;
      if (!index.has(target)) {
        visit(target);
        low.set(file, Math.min(low.get(file), low.get(target)));
      } else if (onStack.has(target)) low.set(file, Math.min(low.get(file), index.get(target)));
    }
    if (low.get(file) === index.get(file)) {
      const component = [];
      let member;
      do {
        member = stack.pop();
        onStack.delete(member);
        component.push(member);
      } while (member !== file);
      if (component.length > 1) components.push(new Set(component));
    }
  };
  for (const file of [...edges.keys()].sort()) if (!index.has(file)) visit(file);
  // One loop through each component, from its first file, for the message.
  return components.map((members) => {
    const start = [...members].sort()[0];
    const previous = new Map([[start, null]]);
    const queue = [start];
    let end = null;
    while (queue.length > 0 && end === null) {
      const file = queue.shift();
      for (const target of edges.get(file) ?? []) {
        if (!members.has(target)) continue;
        if (target === start) {
          end = file;
          break;
        }
        if (!previous.has(target)) {
          previous.set(target, file);
          queue.push(target);
        }
      }
    }
    const loop = [];
    for (let file = end; file !== null; file = previous.get(file)) loop.unshift(file);
    return { files: [...members].sort(), loop: [...loop, start] };
  });
}
