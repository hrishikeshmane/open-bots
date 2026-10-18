#!/usr/bin/env node
// The T3 import boundary: packages/t3-adapter is the ONLY place in our code
// that imports @t3tools/* (client-runtime, contracts, shared, …) or depends on
// it in a package.json. Everything else uses the adapter's plain types, so a
// T3 bump is fixed in one package. Part of `npm run check`.
//
//   node scripts/check-t3-imports.mjs            exit 1 and list violations
//
// Covers static and type-only imports, re-exports, side-effect imports,
// dynamic import(), require(), `/// <reference types>`, comments between the
// keyword and the specifier, paths into vendor/t3code (relative or absolute),
// and package.json dependencies. pnpm's strict node_modules is the backstop
// for anything a regex cannot see (e.g. a computed specifier).
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Where @t3tools/* may be imported. */
export const ALLOWED = ["packages/t3-adapter/"];

/**
 * Temporary, TODO-marked exceptions (repo-relative path prefixes). Empty: bot-kit's domain
 * ids moved behind the adapter (packages/bot-kit/src/domain/t3.ts → @open-bots/t3-adapter/ids).
 * Add an entry only with a TODO naming who removes it and when.
 */
export const TEMPORARY_EXCEPTIONS = [];

const SCANNED_ROOTS = ["apps", "packages", "scripts"];
const SKIPPED_DIRS = new Set(["node_modules", "dist", ".vite-plus", ".turbo", ".tanstack", ".cache", "coverage"]);
const SOURCE_EXTENSIONS = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"]);
const DEPENDENCY_FIELDS = ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"];

// Comments and whitespace allowed between the keyword and the specifier.
const GAP = String.raw`(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*\n)*`;
// `from "…"`, `import "…"`, `import("…")`, `require("…")`, `import x = require("…")`.
const SPECIFIER = new RegExp(String.raw`(?:\bfrom|\bimport${GAP}\(|\bimport|\brequire${GAP}\()${GAP}(["'\`])([^"'\`\n]+)\1`, "g");
const REFERENCE_TYPES = /\/\/\/\s*<reference\s+(?:types|path)\s*=\s*(["'])([^"']+)\1/g;

/** True for a specifier that reaches T3's packages: `@t3tools/*`, or a path into vendor/t3code. */
export function isT3Specifier(specifier, fromFile, root) {
  if (specifier === "@t3tools" || specifier.startsWith("@t3tools/")) return true;
  const normalized = specifier.replaceAll("\\", "/");
  if (normalized.includes("vendor/t3code")) return true;
  if (normalized.startsWith(".")) {
    const target = path.resolve(path.dirname(path.join(root, fromFile)), normalized);
    const vendor = path.join(root, "vendor", "t3code");
    return target === vendor || target.startsWith(`${vendor}${path.sep}`);
  }
  return false;
}

const isAllowed = (rel) =>
  ALLOWED.some((prefix) => rel.startsWith(prefix)) || TEMPORARY_EXCEPTIONS.some((prefix) => rel.startsWith(prefix));

function* walk(dir, root) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (entry.isSymbolicLink()) continue; // node_modules links and overlay mounts
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIPPED_DIRS.has(entry.name)) continue;
      yield* walk(full, root);
    } else if (entry.isFile()) {
      yield path.relative(root, full).split(path.sep).join("/");
    }
  }
}

function lineOf(text, index) {
  return text.slice(0, index).split("\n").length;
}

/** All violations under `root` (default: this repo). Each is `{ file, line, specifier }`. */
export function findT3ImportViolations({ root = REPO_ROOT } = {}) {
  const violations = [];
  for (const top of SCANNED_ROOTS) {
    for (const rel of walk(path.join(root, top), root)) {
      if (isAllowed(rel)) continue;
      const base = path.posix.basename(rel);
      if (base === "package.json") {
        let manifest;
        try {
          manifest = JSON.parse(fs.readFileSync(path.join(root, rel), "utf8"));
        } catch {
          continue;
        }
        for (const field of DEPENDENCY_FIELDS) {
          for (const name of Object.keys(manifest[field] ?? {})) {
            if (name === "@t3tools" || name.startsWith("@t3tools/")) violations.push({ file: rel, line: null, specifier: `${field}.${name}` });
          }
        }
        continue;
      }
      if (!SOURCE_EXTENSIONS.has(path.posix.extname(rel))) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      if (!text.includes("@t3tools") && !text.includes("t3code") && !text.includes("vendor")) continue;
      for (const pattern of [SPECIFIER, REFERENCE_TYPES]) {
        pattern.lastIndex = 0;
        for (let match = pattern.exec(text); match !== null; match = pattern.exec(text)) {
          if (isT3Specifier(match[2], rel, root)) violations.push({ file: rel, line: lineOf(text, match.index), specifier: match[2] });
        }
      }
    }
  }
  return violations;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const violations = findT3ImportViolations();
  if (violations.length > 0) {
    process.stderr.write(
      `[openbots] only packages/t3-adapter may import @t3tools/* (see AGENTS.md, "The T3 adapter"):\n` +
        violations.map((v) => `  ${v.file}${v.line === null ? "" : `:${v.line}`}  ${v.specifier}`).join("\n") +
        "\nAdd what you need to the adapter (a plain type plus a mapping) and import it from @open-bots/t3-adapter.\n",
    );
    process.exit(1);
  }
  process.stdout.write("[openbots] T3 import boundary ok: only packages/t3-adapter imports @t3tools/*\n");
}
