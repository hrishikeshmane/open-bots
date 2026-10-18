#!/usr/bin/env node
// Keeps packages/bot-ui's copies of T3 web UI files in sync with the pinned T3.
//
// We may not import from T3's apps/web (it drags in T3's router, stores and
// `~` alias), so the primitives we reuse are *copied* into packages/bot-ui with
// their `~/…` imports rewritten to relative paths. packages/bot-ui/sync-manifest.json
// records, for every copied file, its upstream path and the T3 commit it came from.
//
// Usage:
//   node scripts/sync-ui.mjs                 check: list copied files whose upstream changed
//                                            between their recorded commit and the current
//                                            pin (with diffs), and any local hand edits
//   node scripts/sync-ui.mjs diff [file…]    same, always printing full upstream diffs
//   node scripts/sync-ui.mjs update [file…]  re-copy "copy" entries from the current pin
//   node scripts/sync-ui.mjs accept <file…>  mark "adapted" entries as reviewed at the current pin
//   node scripts/sync-ui.mjs add <upstream…> copy new files, e.g. components/ui/tabs.tsx
//                                            (paths relative to apps/web/src)
//   node scripts/sync-ui.mjs md              regenerate packages/bot-ui/SYNC.md
//
// Entry modes:
//   copy     verbatim copy + mechanical import rewrite. Never hand-edit; `update` overwrites.
//   adapted  hand-written port of an upstream file (e.g. lib/utils.ts without app-store
//            imports). `check` shows upstream diffs; merge by hand, then `accept`.
import * as fs from "node:fs";
import * as path from "node:path";

import { capture, fail, log, repoRoot, requireSubmodule, t3Root } from "./lib/common.mjs";

const UPSTREAM_ROOT = "apps/web/src";
const PACKAGE_DIR = path.join(repoRoot, "packages", "bot-ui");
const MANIFEST_PATH = path.join(PACKAGE_DIR, "sync-manifest.json");
const SYNC_MD_PATH = path.join(PACKAGE_DIR, "SYNC.md");
const DEFAULT_LOCAL_DIRS = [
  ["components/ui/", "src/components/"],
  ["lib/", "src/lib/"],
  ["hooks/", "src/hooks/"],
  ["components/chat/", "src/chat/"],
];

function readManifest() {
  if (!fs.existsSync(MANIFEST_PATH)) return { upstreamRoot: UPSTREAM_ROOT, files: [] };
  return JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8"));
}

function writeManifest(manifest) {
  manifest.files.sort((a, b) => a.local.localeCompare(b.local));
  fs.writeFileSync(MANIFEST_PATH, `${JSON.stringify(manifest, null, 2)}\n`);
  writeSyncMd(manifest);
}

function headCommit() {
  return capture("git", ["rev-parse", "HEAD"], { cwd: t3Root });
}

function ensureCommit(sha) {
  const present = capture("git", ["cat-file", "-t", sha], { cwd: t3Root, allowFailure: true });
  if (present === "commit") return;
  log(`fetching T3 commit ${sha.slice(0, 10)} (the submodule is shallow) …`);
  capture("git", ["fetch", "--depth", "1", "origin", sha], { cwd: t3Root });
}

function upstreamAt(sha, upstream) {
  ensureCommit(sha);
  return capture("git", ["show", `${sha}:${UPSTREAM_ROOT}/${upstream}`], {
    cwd: t3Root,
    allowFailure: true,
  });
}

function upstreamExists(sha, upstream) {
  const out = capture("git", ["cat-file", "-t", `${sha}:${UPSTREAM_ROOT}/${upstream}`], {
    cwd: t3Root,
    allowFailure: true,
  });
  return out === "blob";
}

function defaultLocalFor(upstream) {
  for (const [prefix, local] of DEFAULT_LOCAL_DIRS) {
    if (upstream.startsWith(prefix)) return local + upstream.slice(prefix.length);
  }
  fail(`no default local location for ${upstream}; add it to the manifest by hand`);
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const T3_SHARED_PREFIX = "@t3tools/shared/";
const ADAPTER_SHARED_PREFIX = "@open-bots/t3-adapter/shared/";
const ADAPTER_SHARED_DIR = path.join(repoRoot, "packages", "t3-adapter", "src", "shared");

/** Rewrites `~/…` and relative imports of an upstream file to point at our local copies. */
function transform(source, entry, manifest, sha) {
  const byUpstream = new Map(manifest.files.map((file) => [file.upstream, file]));
  const upstreamDir = path.posix.dirname(entry.upstream);
  const localDir = path.posix.dirname(entry.local);
  const missing = [];
  const t3Missing = [];
  const rewrite = (specifier) => {
    let target;
    // T3 packages go through the adapter, the only importer of @t3tools/* (scripts/check-t3-imports.mjs).
    if (specifier.startsWith(T3_SHARED_PREFIX)) {
      const name = specifier.slice(T3_SHARED_PREFIX.length);
      if (fs.existsSync(path.join(ADAPTER_SHARED_DIR, `${name}.ts`))) return `${ADAPTER_SHARED_PREFIX}${name}`;
      t3Missing.push(`${specifier} (add packages/t3-adapter/src/shared/${name}.ts re-exporting it)`);
      return specifier;
    }
    if (specifier.startsWith("@t3tools/")) {
      t3Missing.push(`${specifier} (only @t3tools/shared re-exports are supported; port the file as "adapted")`);
      return specifier;
    }
    if (specifier.startsWith("~/")) target = specifier.slice(2);
    else if (specifier.startsWith("./") || specifier.startsWith("../"))
      target = path.posix.normalize(path.posix.join(upstreamDir, specifier));
    else return specifier;
    for (const ext of EXTENSIONS) {
      const candidate = byUpstream.get(target + ext);
      if (candidate) {
        let rel = path.posix.relative(localDir, candidate.local).replace(/\.(tsx?)$/, "");
        if (!rel.startsWith(".")) rel = `./${rel}`;
        return rel;
      }
    }
    missing.push(specifier);
    return specifier;
  };
  const out = source.replace(
    /(\bfrom\s+|\bimport\s*\(\s*|\bimport\s+)(["'])([^"']+)\2/g,
    (_match, lead, quote, specifier) => `${lead}${quote}${rewrite(specifier)}${quote}`,
  );
  if (t3Missing.length > 0) {
    fail(`${entry.upstream} imports T3 packages the adapter does not re-export: ${[...new Set(t3Missing)].join(", ")}.`);
  }
  if (missing.length > 0) {
    fail(
      `${entry.upstream} imports files that are not in the manifest: ${[...new Set(missing)].join(", ")}.\n` +
        "Add them (`sync-ui add …`) or port the file as an `adapted` entry.",
    );
  }
  const header =
    `// Copied from T3 Code ${UPSTREAM_ROOT}/${entry.upstream} @ ${sha.slice(0, 10)}` +
    " by scripts/sync-ui.mjs.\n// Do not edit: run `npm run sync-ui -- update` after a T3 bump. See ../../SYNC.md.\n";
  return header + out;
}

function writeLocal(entry, content) {
  const target = path.join(PACKAGE_DIR, entry.local);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content);
}

function readLocal(entry) {
  const target = path.join(PACKAGE_DIR, entry.local);
  return fs.existsSync(target) ? fs.readFileSync(target, "utf8") : null;
}

function upstreamDiff(entry, from, to) {
  ensureCommit(from);
  return capture(
    "git",
    ["diff", "--no-color", from, to, "--", `${UPSTREAM_ROOT}/${entry.upstream}`],
    { cwd: t3Root, allowFailure: true },
  );
}

function selectEntries(manifest, args) {
  if (args.length === 0) return manifest.files;
  return manifest.files.filter((file) =>
    args.some((arg) => file.local === arg || file.upstream === arg || file.local.endsWith(`/${arg}`)),
  );
}

function check({ printDiffs, args }) {
  const manifest = readManifest();
  const head = headCommit();
  let changed = 0;
  let edited = 0;
  for (const entry of selectEntries(manifest, args)) {
    if (!upstreamExists(head, entry.upstream)) {
      log(`REMOVED upstream: ${entry.upstream} (local ${entry.local})`);
      changed += 1;
      continue;
    }
    const diff = entry.commit === head ? "" : upstreamDiff(entry, entry.commit, head);
    if (diff) {
      changed += 1;
      log(`CHANGED upstream: ${entry.upstream} [${entry.mode}] since ${entry.commit.slice(0, 10)}`);
      if (printDiffs || entry.mode === "adapted") process.stdout.write(`${diff}\n`);
    }
    if (entry.mode === "copy") {
      const expected = transform(upstreamAt(entry.commit, entry.upstream), entry, manifest, entry.commit);
      if (readLocal(entry) !== expected) {
        edited += 1;
        log(`HAND-EDITED copy: ${entry.local} differs from its recorded upstream (copies must stay verbatim)`);
      }
    }
  }
  log(
    `${manifest.files.length} file(s) tracked; ${changed} changed upstream, ${edited} hand-edited. ` +
      (changed > 0 ? "Run `npm run sync-ui -- update` (copies) and merge adapted files by hand." : ""),
  );
  return { changed, edited };
}

function update(args) {
  const manifest = readManifest();
  const head = headCommit();
  for (const entry of selectEntries(manifest, args)) {
    if (entry.mode !== "copy") {
      if (entry.commit !== head && upstreamDiff(entry, entry.commit, head)) {
        log(`skip ${entry.local}: adapted; merge by hand, then \`sync-ui accept ${entry.local}\``);
      }
      continue;
    }
    if (!upstreamExists(head, entry.upstream)) {
      log(`skip ${entry.local}: upstream file was removed; decide whether to keep or delete it`);
      continue;
    }
    entry.commit = head;
    writeLocal(entry, transform(upstreamAt(head, entry.upstream), entry, manifest, head));
  }
  writeManifest(manifest);
  log("copies updated; review `git diff packages/bot-ui` and run typecheck");
}

function accept(args) {
  if (args.length === 0) fail("accept needs the adapted file(s) you merged");
  const manifest = readManifest();
  const head = headCommit();
  for (const entry of selectEntries(manifest, args)) entry.commit = head;
  writeManifest(manifest);
}

function add(args) {
  if (args.length === 0) fail("add needs upstream paths relative to apps/web/src");
  const manifest = readManifest();
  const head = headCommit();
  const added = [];
  for (const upstream of args) {
    if (!upstreamExists(head, upstream)) fail(`${UPSTREAM_ROOT}/${upstream} does not exist at ${head}`);
    if (manifest.files.some((file) => file.upstream === upstream)) continue;
    const entry = { upstream, local: defaultLocalFor(upstream), mode: "copy", commit: head };
    manifest.files.push(entry);
    added.push(entry);
  }
  // Transform after registering everything so files added together can import each other.
  for (const entry of added) writeLocal(entry, transform(upstreamAt(head, entry.upstream), entry, manifest, head));
  writeManifest(manifest);
  log(`added ${added.map((entry) => entry.local).join(", ") || "nothing new"}`);
}

function writeSyncMd(manifest) {
  const rows = manifest.files
    .map(
      (file) =>
        `| \`${file.local}\` | \`${UPSTREAM_ROOT}/${file.upstream}\` | ${file.mode} | \`${file.commit.slice(0, 10)}\` |${file.note ? ` ${file.note}` : ""}`,
    )
    .join("\n");
  const body = `# packages/bot-ui: files copied from T3 Code

Generated by \`scripts/sync-ui.mjs\` from \`sync-manifest.json\`. Do not edit by hand.

We never import from T3's \`apps/web\`. The UI primitives we reuse are copied here with
their \`~/…\` imports rewritten to relative paths, and \`@t3tools/shared/<x>\` rewritten to
\`@open-bots/t3-adapter/shared/<x>\` (the adapter is the only importer of T3 packages).

- **copy**: verbatim copy plus the import rewrite. Never edit these files. To change
  behavior, wrap the component in a new file next to it.
- **adapted**: a hand port of an upstream file (for example, with app-store imports
  removed). After a T3 bump, merge upstream changes by hand, then run
  \`npm run sync-ui -- accept <file>\`.

After every T3 bump, run \`npm run sync-ui\` to list the upstream changes, then
\`npm run sync-ui -- update\` to refresh the copies.

| Local file | Upstream (T3 Code) | Mode | T3 commit | Note
| --- | --- | --- | --- | ---
${rows}
`;
  fs.writeFileSync(SYNC_MD_PATH, body);
}

requireSubmodule();
const [command = "check", ...args] = process.argv.slice(2);
switch (command) {
  case "check": {
    const { edited } = check({ printDiffs: false, args });
    if (edited > 0) process.exitCode = 1;
    break;
  }
  case "diff":
    check({ printDiffs: true, args });
    break;
  case "update":
    update(args);
    break;
  case "accept":
    accept(args);
    break;
  case "add":
    add(args);
    break;
  case "md":
    writeSyncMd(readManifest());
    break;
  default:
    fail(`unknown command ${command}`);
}
