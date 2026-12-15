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
//   node scripts/sync-ui.mjs add [--at <sha>] <upstream…>
//                                            copy new files, e.g. components/ui/tabs.tsx
//                                            (paths relative to apps/web/src); --at copies
//                                            from a later T3 commit than the pin (fetched)
//   node scripts/sync-ui.mjs md              regenerate packages/bot-ui/SYNC.md
//
// Entry modes:
//   copy     verbatim copy + mechanical import rewrite. Never hand-edit; `update` overwrites.
//   adapted  hand-written port of an upstream file (e.g. lib/utils.ts without app-store
//            imports). `check` shows upstream diffs; merge by hand, then `accept`.
//
// A copy's import of `gt-react` (T3's translation library) is rewritten to bot-ui's English
// stand-in, src/lib/gt.ts (PACKAGE_STAND_INS).
//
// An entry recorded at a commit newer than the pin (copied ahead of a bump, `add --at`) is
// "post-pin": `check` verifies the copy against its own commit, never reports it removed or
// changed, and `update` leaves it until a bump reaches it.
import * as fs from "node:fs";
import * as path from "node:path";

import { capture, fail, log, repoRoot, requireSubmodule, t3Root as pinnedT3Root } from "./lib/common.mjs";

const UPSTREAM_ROOT = "apps/web/src";
// Tests point these at a scratch git repo and package (scripts/test/sync-ui.test.mjs).
const t3Root = process.env.OPEN_BOTS_SYNC_UI_T3_ROOT || pinnedT3Root;
const PACKAGE_DIR = process.env.OPEN_BOTS_SYNC_UI_PACKAGE_DIR || path.join(repoRoot, "packages", "bot-ui");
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
  // A network fetch: GitHub now and then refuses one anonymous fetch of a public repo ("could not
  // read Username", CI run 49542914223 on main, the next five runs fine), so a refused fetch is
  // tried twice more, 5 s and 15 s later, before the check fails on it.
  for (const waitS of [5, 15, null]) {
    try {
      capture("git", ["fetch", "--depth", "1", "origin", sha], { cwd: t3Root });
      return;
    } catch (error) {
      if (waitS === null) throw error;
      log(`the fetch failed (${String(error.message).split("\n").at(-1).slice(0, 200)}); trying again in ${waitS} s`);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, waitS * 1000);
    }
  }
}

function upstreamAt(sha, upstream) {
  ensureCommit(sha);
  return capture("git", ["show", `${sha}:${UPSTREAM_ROOT}/${upstream}`], {
    cwd: t3Root,
    allowFailure: true,
  });
}

/** The commit's committer time (seconds); a shallow fetch still has it. */
const commitTimes = new Map();
function commitTime(sha) {
  if (!commitTimes.has(sha)) {
    ensureCommit(sha);
    commitTimes.set(sha, Number(capture("git", ["show", "-s", "--format=%ct", sha], { cwd: t3Root })));
  }
  return commitTimes.get(sha);
}

/** Recorded at a T3 commit newer than the pin: copied ahead of a bump. */
function isPostPin(entry, head) {
  return entry.commit !== head && commitTime(entry.commit) > commitTime(head);
}

function upstreamExists(sha, upstream) {
  const out = capture("git", ["cat-file", "-t", `${sha}:${UPSTREAM_ROOT}/${upstream}`], {
    cwd: t3Root,
    allowFailure: true,
  });
  return out === "blob";
}

function defaultLocalFor(upstream) {
  // apps/web/src's own top-level modules (rightPanelLayout.ts…) sit with the lib copies.
  if (!upstream.includes("/")) return `src/lib/${upstream}`;
  for (const [prefix, local] of DEFAULT_LOCAL_DIRS) {
    if (upstream.startsWith(prefix)) return local + upstream.slice(prefix.length);
  }
  fail(`no default local location for ${upstream}; add it to the manifest by hand`);
}

const EXTENSIONS = ["", ".ts", ".tsx", "/index.ts", "/index.tsx"];
const T3_SHARED_PREFIX = "@t3tools/shared/";
const ADAPTER_SHARED_PREFIX = "@open-bots/t3-adapter/shared/";
const ADAPTER_SHARED_DIR = path.join(repoRoot, "packages", "t3-adapter", "src", "shared");
// Client-runtime modules a copy may import (pure, no runtime wiring): the adapter re-exports each.
const T3_CLIENT_RUNTIME_PREFIX = "@t3tools/client-runtime/";
const ADAPTER_CLIENT_RUNTIME_PREFIX = "@open-bots/t3-adapter/client-runtime/";
const ADAPTER_CLIENT_RUNTIME_DIR = path.join(repoRoot, "packages", "t3-adapter", "src", "client-runtime");
// Packages T3's web app depends on and bot-ui does not: a copy's import goes to bot-ui's own
// stand-in instead. `gt-react` is T3's translation library (#37893); OpenBots is English only, so
// src/lib/gt.ts returns the English text the copy already carries.
const PACKAGE_STAND_INS = new Map([["gt-react", "src/lib/gt.ts"]]);

/** Rewrites `~/…` and relative imports of an upstream file to point at our local copies. */
function transform(source, entry, manifest, sha) {
  const byUpstream = new Map(manifest.files.map((file) => [file.upstream, file]));
  const upstreamDir = path.posix.dirname(entry.upstream);
  const localDir = path.posix.dirname(entry.local);
  const missing = [];
  const t3Missing = [];
  const rewrite = (specifier) => {
    let target;
    const standIn = PACKAGE_STAND_INS.get(specifier);
    if (standIn) {
      const rel = path.posix.relative(localDir, standIn).replace(/\.(tsx?)$/, "");
      return rel.startsWith(".") ? rel : `./${rel}`;
    }
    // T3 packages go through the adapter, the only importer of @t3tools/* (scripts/check-t3-imports.mjs).
    if (specifier.startsWith(T3_SHARED_PREFIX)) {
      const name = specifier.slice(T3_SHARED_PREFIX.length);
      if (fs.existsSync(path.join(ADAPTER_SHARED_DIR, `${name}.ts`))) return `${ADAPTER_SHARED_PREFIX}${name}`;
      t3Missing.push(`${specifier} (add packages/t3-adapter/src/shared/${name}.ts re-exporting it)`);
      return specifier;
    }
    if (specifier.startsWith(T3_CLIENT_RUNTIME_PREFIX)) {
      const name = specifier.slice(T3_CLIENT_RUNTIME_PREFIX.length);
      if (fs.existsSync(path.join(ADAPTER_CLIENT_RUNTIME_DIR, `${name}.ts`))) return `${ADAPTER_CLIENT_RUNTIME_PREFIX}${name}`;
      t3Missing.push(`${specifier} (add packages/t3-adapter/src/client-runtime/${name}.ts re-exporting it, if it is pure)`);
      return specifier;
    }
    if (specifier.startsWith("@t3tools/")) {
      t3Missing.push(`${specifier} (only @t3tools/shared and client-runtime re-exports are supported; port the file as "adapted")`);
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
  let ahead = 0;
  let missing = 0;
  for (const entry of selectEntries(manifest, args)) {
    ensureCommit(entry.commit);
    if (isPostPin(entry, head)) {
      ahead += 1;
      if (!upstreamExists(entry.commit, entry.upstream)) {
        missing += 1;
        log(`MISSING at its recorded commit: ${entry.upstream} @ ${entry.commit.slice(0, 10)} (local ${entry.local})`);
        continue;
      }
      log(`POST-PIN: ${entry.upstream} [${entry.mode}] @ ${entry.commit.slice(0, 10)}, newer than the pin; checked against that commit`);
    } else if (!upstreamExists(head, entry.upstream)) {
      log(`REMOVED upstream: ${entry.upstream} (local ${entry.local})`);
      changed += 1;
      continue;
    }
    const diff = entry.commit === head || isPostPin(entry, head) ? "" : upstreamDiff(entry, entry.commit, head);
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
    `${manifest.files.length} file(s) tracked; ${changed} changed upstream, ${edited} hand-edited` +
      (ahead > 0 ? `, ${ahead} post-pin` : "") +
      (missing > 0 ? `, ${missing} missing at their commit` : "") +
      ". " +
      (changed > 0 ? "Run `npm run sync-ui -- update` (copies) and merge adapted files by hand." : ""),
  );
  return { changed, edited: edited + missing };
}

function update(args) {
  const manifest = readManifest();
  const head = headCommit();
  for (const entry of selectEntries(manifest, args)) {
    if (isPostPin(entry, head)) {
      log(`keep ${entry.local}: recorded at ${entry.commit.slice(0, 10)}, newer than the pin`);
      continue;
    }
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

function add(rawArgs) {
  const at = rawArgs.indexOf("--at");
  const args = at === -1 ? rawArgs : rawArgs.filter((_arg, index) => index !== at && index !== at + 1);
  if (args.length === 0) fail("add needs upstream paths relative to apps/web/src");
  const manifest = readManifest();
  const head = headCommit();
  let source = head;
  if (at !== -1) {
    const requested = rawArgs[at + 1];
    if (!requested || !/^[0-9a-f]{7,40}$/.test(requested)) fail("add --at needs a T3 commit sha");
    ensureCommit(requested);
    source = capture("git", ["rev-parse", `${requested}^{commit}`], { cwd: t3Root });
    if (source !== head && commitTime(source) < commitTime(head)) fail(`--at ${requested} is older than the pin; add from the pin instead`);
  }
  const added = [];
  for (const upstream of args) {
    if (!upstreamExists(source, upstream)) fail(`${UPSTREAM_ROOT}/${upstream} does not exist at ${source}`);
    if (manifest.files.some((file) => file.upstream === upstream)) continue;
    const entry = { upstream, local: defaultLocalFor(upstream), mode: "copy", commit: source };
    manifest.files.push(entry);
    added.push(entry);
  }
  // Transform after registering everything so files added together can import each other.
  for (const entry of added) writeLocal(entry, transform(upstreamAt(source, entry.upstream), entry, manifest, source));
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
their \`~/…\` imports rewritten to relative paths, and \`@t3tools/shared/<x>\` and
\`@t3tools/client-runtime/<x>\` rewritten to \`@open-bots/t3-adapter/shared/<x>\` and
\`@open-bots/t3-adapter/client-runtime/<x>\` (the adapter is the only importer of T3 packages).
\`gt-react\`, T3's translation library, is rewritten to \`src/lib/gt.ts\`: OpenBots is English only,
and that file returns the English text each copy already carries.

- **copy**: verbatim copy plus the import rewrite. Never edit these files. To change
  behavior, wrap the component in a new file next to it.
- **adapted**: a hand port of an upstream file (for example, with app-store imports
  removed). After a T3 bump, merge upstream changes by hand, then run
  \`npm run sync-ui -- accept <file>\`.

After every T3 bump, run \`npm run sync-ui\` to list the upstream changes, then
\`npm run sync-ui -- update\` to refresh the copies.

A file newer than the pin is copied with \`npm run sync-ui -- add --at <T3 commit> <path>\`. Its
entry is "post-pin": \`check\` verifies it against its own commit and \`update\` keeps it until a
bump reaches that commit.

| Local file | Upstream (T3 Code) | Mode | T3 commit | Note
| --- | --- | --- | --- | ---
${rows}
`;
  fs.writeFileSync(SYNC_MD_PATH, body);
}

if (!process.env.OPEN_BOTS_SYNC_UI_T3_ROOT) requireSubmodule();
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
