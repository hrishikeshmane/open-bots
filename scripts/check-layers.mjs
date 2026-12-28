#!/usr/bin/env node
// The layer rules: what each of our packages and apps may import (docs/dev/architecture.md, "What
// may import what"). check-t3-imports.mjs keeps the one rule about T3; this keeps the rest, so a
// break fails `npm run check` instead of waiting for a reviewer. Part of `npm run check`.
//
//   node scripts/check-layers.mjs            exit 1 and list violations
//
// A target is a package name (`react`, `@open-bots/bot-kit`, `node:fs`) or, for a relative or `~/`
// path, the repo path it reaches. A path into one of our packages counts as that package, so
// `../../bot-kit/src/x.ts` is `@open-bots/bot-kit` too. Type-only imports count: a type import
// still ties the layers together and moves with them.
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { findImportCycles } from "./lib/importCycles.mjs";
import { SOURCE_EXTENSIONS, specifiersOf, walk } from "./lib/sourceImports.mjs";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

/** Our workspace's folders, by package name. */
const PACKAGE_DIRS = {
  "@open-bots/bot-kit": "packages/bot-kit/",
  "@open-bots/bot-ui": "packages/bot-ui/",
  "@open-bots/t3-adapter": "packages/t3-adapter/",
  "@open-bots/connectors-mcp": "packages/connectors-mcp/",
  "@open-bots/fake-agent": "packages/fake-agent/",
  "@open-bots/bot-web": "apps/bot-web/",
  "@open-bots/bot-mobile": "apps/bot-mobile/",
  "@open-bots/desktop": "apps/desktop/",
  openbots: "apps/openbots/",
};

/** Tests, fixtures and test hosts: they may reach further than the code they test. */
export const isTestFile = (rel) => /\.(?:test|spec)\.[cm]?[jt]sx?$/.test(rel) || /\.fixtures\.[cm]?[jt]s$/.test(rel) || /(?:^|\/)(?:test|integration)\//.test(rel);

const under = (...prefixes) => (rel) => prefixes.some((prefix) => rel.startsWith(prefix));
const inPackage = (name) => (target) => target.package === name;
const subpathOf = (name, allowed) => (target) => target.package === name && target.subpath !== null && allowed.some((sub) => (sub.endsWith("/*") ? target.subpath.startsWith(sub.slice(0, -1)) : target.subpath === sub));
const anyApp = (target) => target.path !== null && target.path.startsWith("apps/");
const isNodeBuiltin = (target) => target.package !== null && target.package.startsWith("node:");
const isReact = (target) => ["react", "react-dom", "react-native", "@effect/atom-react"].includes(target.package ?? "");

/**
 * One rule: files `from` (tests excluded unless `tests: true`) must not import a target `forbid`
 * matches, unless `allow` also matches it. `why` is printed with a break.
 */
export const RULES = [
  {
    id: "packages-below-apps",
    from: under("packages/"),
    tests: true,
    forbid: anyApp,
    why: "a package never imports an app: shared code moves down into a package instead",
  },
  {
    id: "bot-kit-pure",
    from: under("packages/bot-kit/"),
    forbid: (t) => isReact(t) || isNodeBuiltin(t) || inPackage("@open-bots/bot-ui")(t) || inPackage("@open-bots/t3-adapter")(t),
    allow: subpathOf("@open-bots/t3-adapter", ["types", "ids", "policy", "editGrant", "checks", "copy"]),
    why: "bot-kit is pure TS that runs in the browser, the phone and the launcher: no React, no Node built-ins, no UI, and from the adapter only its plain types, pure checks and the server's words (copy), never its client runtime",
  },
  {
    id: "bot-ui-no-server",
    from: under("packages/bot-ui/src/"),
    forbid: (t) => inPackage("@open-bots/t3-adapter")(t) || inPackage("@open-bots/connectors-mcp")(t) || inPackage("@open-bots/fake-agent")(t),
    allow: subpathOf("@open-bots/t3-adapter", ["types", "shared/*", "client-runtime/*", "voice"]),
    why: "bot-ui draws what it is given: from the adapter only plain types and T3's pure helpers, never the client that talks to the server",
  },
  {
    id: "adapter-at-the-bottom",
    from: under("packages/t3-adapter/src/"),
    forbid: (t) => isReact(t) || inPackage("@open-bots/bot-kit")(t) || inPackage("@open-bots/bot-ui")(t),
    why: "the adapter is the bottom layer (bot-kit and bot-ui import it); only its contract tests may reach up",
  },
  {
    id: "websocket-client-on-node-only",
    from: under("packages/", "apps/bot-web/", "apps/bot-mobile/"),
    tests: true,
    forbid: (t, rel) =>
      (inPackage("ws")(t) && rel !== "packages/t3-adapter/src/checkedTransport.ts") ||
      (t.path === "packages/t3-adapter/src/checkedTransport.ts" && rel !== "packages/t3-adapter/src/script.ts") ||
      (inPackage("@open-bots/t3-adapter")(t) && t.subpath === "script" && rel.startsWith("apps/")),
    why: "the `ws` client is the launcher's (a connection it can check before it writes): only the adapter's Node client, script.ts, reaches it, and neither the web app nor the phone app imports that, so it is in neither's bundle",
  },
  {
    id: "launcher-self-contained",
    from: under("apps/openbots/src/", "apps/openbots/bin/"),
    forbid: (t) => t.path !== null && !t.path.startsWith("apps/openbots/"),
    why: "the launcher ships as plain .mjs with no dependencies: it imports only its own files and Node's built-ins (shared TypeScript arrives through src/kit.mjs)",
  },
  {
    id: "desktop-self-contained",
    from: under("apps/desktop/src/"),
    forbid: (t) => t.path !== null && !t.path.startsWith("apps/desktop/"),
    why: "the desktop app is a window on the launcher, installed in its own folder: it talks to the launcher over HTTP, never through its files",
  },
  {
    id: "web-and-phone-apart",
    from: under("apps/bot-web/src/", "apps/bot-mobile/src/"),
    tests: true,
    forbid: (t, rel) => (rel.startsWith("apps/bot-web/") ? ["@open-bots/bot-mobile", "@open-bots/desktop", "openbots"] : ["@open-bots/bot-web", "@open-bots/desktop", "openbots", "@open-bots/bot-ui"]).includes(t.package ?? ""),
    why: "the web app and the phone app share code only through packages (bot-kit, the adapter); bot-ui is the web's DOM components and never runs on the phone",
  },
  {
    id: "features-never-import-the-router",
    from: under("apps/bot-web/src/features/"),
    tests: true,
    forbid: (t) => t.path !== null && /^apps\/bot-web\/src\/app\/router(?:\.tsx?|\/|$)/.test(t.path),
    why: "the router imports every feature's register.ts, so a feature importing it is an import cycle (docs/dev/bot-web-features.md)",
  },
  {
    id: "web-lib-below-features",
    from: under("apps/bot-web/src/lib/", "apps/bot-web/src/connection/"),
    forbid: (t) => t.path !== null && t.path.startsWith("apps/bot-web/src/features/"),
    why: "lib/ and connection/ sit under the features: move what both need into lib/ (or bot-kit) instead",
  },
];

/**
 * Known breaks, each with the reason it stands and what removes it. A new entry needs both; the
 * check fails when an entry no longer matches anything, so the list only shrinks.
 */
export const KNOWN_BREAKS = [
  {
    rule: "packages-below-apps",
    file: "packages/connectors-mcp/src/cli.ts",
    specifier: "../../../apps/openbots/src/vaultConnection.mjs",
    // A Bot's adapter sends the vault's key only on a connection checked as it opens, with the launcher's own
    // check (listener.mjs, serverGuard.mjs). The launcher imports only its own files, so the check can't
    // move down into a package, and a second copy of a security check is worse than this import. Goes
    // once the vault is reached without a port.
  },
];

/** What a specifier reaches: `{ package, subpath, path }` (path is repo-relative, or null for a bare name). */
export function targetOf(specifier, fromFile) {
  let repoPath = null;
  if (specifier.startsWith(".") || specifier.startsWith("/")) {
    repoPath = path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), specifier));
  } else if (specifier.startsWith("~/")) {
    const app = /^apps\/(bot-web|bot-mobile)\//.exec(fromFile);
    if (app) repoPath = `apps/${app[1]}/src/${specifier.slice(2)}`;
  }
  if (repoPath !== null) {
    const owner = Object.entries(PACKAGE_DIRS).find(([, dir]) => repoPath.startsWith(dir));
    const srcPrefix = owner ? `${owner[1]}src/` : null;
    const subpath = owner && repoPath.startsWith(srcPrefix) ? repoPath.slice(srcPrefix.length).replace(/\.[cm]?[jt]sx?$/, "").replace(/\/index$/, "") : null;
    return { package: owner ? owner[0] : null, subpath, path: repoPath };
  }
  if (specifier.startsWith("node:")) return { package: specifier.split("/")[0], subpath: null, path: null };
  const parts = specifier.split("/");
  const name = specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  const rest = specifier.slice(name.length + 1);
  const dir = PACKAGE_DIRS[name];
  return { package: name, subpath: rest === "" ? null : rest, path: dir === undefined ? null : dir };
}

/** All breaks under `root` (default: this repo). Each is `{ rule, file, line, specifier, why }`. */
export function findLayerViolations({ root = REPO_ROOT, rules = RULES, knownBreaks = KNOWN_BREAKS } = {}) {
  const found = [];
  for (const top of ["apps", "packages"]) {
    for (const rel of walk(path.join(root, top), root)) {
      if (!SOURCE_EXTENSIONS.has(path.posix.extname(rel)) || rel.endsWith(".d.ts")) continue;
      const applicable = rules.filter((rule) => rule.from(rel) && (rule.tests === true || !isTestFile(rel)));
      if (applicable.length === 0) continue;
      const text = fs.readFileSync(path.join(root, rel), "utf8");
      for (const { specifier, line } of specifiersOf(text)) {
        const target = targetOf(specifier, rel);
        for (const rule of applicable) {
          if (rule.forbid(target, rel) && !(rule.allow?.(target, rel) ?? false)) found.push({ rule: rule.id, file: rel, line, specifier, why: rule.why });
        }
      }
    }
  }
  const known = (v) => knownBreaks.some((k) => k.rule === v.rule && k.file === v.file && k.specifier === v.specifier);
  const violations = found.filter((v) => !known(v));
  const stale = knownBreaks.filter((k) => !found.some((v) => k.rule === v.rule && k.file === v.file && k.specifier === v.specifier));
  return { violations, stale };
}

/**
 * No runtime import cycle among our files (tests excluded): a cycle works only while nothing on
 * either side reads the other while the modules load. Break one by moving what both need into a
 * leaf file both import (lib/importCycles.mjs says what counts as a runtime import).
 */
export const NO_CYCLES_WHY = "a runtime import cycle works only until one side reads the other while loading: move what both need into a leaf file";

export function findLayerCycles({ root = REPO_ROOT } = {}) {
  return findImportCycles({ root, isTestFile });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const { violations, stale } = findLayerViolations();
  const cycles = findLayerCycles();
  if (violations.length > 0 || stale.length > 0 || cycles.length > 0) {
    const lines = [
      ...violations.map((v) => `  ${v.file}:${v.line}  ${v.specifier}  [${v.rule}: ${v.why}]`),
      ...stale.map((k) => `  KNOWN_BREAKS entry no longer needed (remove it): ${k.file}  ${k.specifier}  [${k.rule}]`),
      ...cycles.map((c) => `  import cycle: ${c.loop.join(" -> ")}${c.files.length > c.loop.length - 1 ? ` (${c.files.length} files in it: ${c.files.join(", ")})` : ""}  [no-runtime-cycle: ${NO_CYCLES_WHY}]`),
    ];
    process.stderr.write(`[openbots] layer rules broken (docs/dev/architecture.md, "What may import what"):\n${lines.join("\n")}\n`);
    process.exit(1);
  }
  process.stdout.write(`[openbots] layers ok: ${RULES.length} rules, ${KNOWN_BREAKS.length} known breaks, no import cycle\n`);
}
