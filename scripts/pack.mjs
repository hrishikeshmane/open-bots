#!/usr/bin/env node
// `npm run pack [-- --out DIR] [--build] [--publishable]`: the installable npm package of OpenBots,
// as an `npm pack` tarball (never published from here: claiming the name is the owner's call).
//
// The launcher imports TypeScript from the checkout at runtime (bot-kit, the adapter, the
// connectors adapter: apps/openbots/src/kit.mjs). The package carries instead:
//   bin/, src/          the launcher as it is (plain .mjs; its sha256 pins for the old-glibc
//                       runtime and the sandbox tools stay in src/, unchanged)
//   dist/kit/           each kit bundled on its own (scripts/lib/bundleKit.mjs), with manifest.json
//                       (names, sources, sha256); its presence is what makes the launcher packaged
//   dist/openbots-connect.mjs   `openbots connect` as one file with no dependencies (also copied
//                       beside the tarball): what a laptop runs before npm has the package
//   sandbox-tools/      the pinned prebuilt bwrap and socat (apps/openbots/sandbox-tools/linux-x64:
//                       scripts/sandbox-tools/build.mjs's output, its manifest and SHA256SUMS, nothing else), checked
//                       against prebuiltTools.mjs's pin here, so `openbots tools install` and setup
//                       work offline
//   src/skills/         the openbots skill pack (apps/openbots/src/skills/openbots) with its manifest.json
//                       (sha256 per file, written here): `openbots skills install` refuses without it.
//                       Under src/, not a top-level dir: an installed launcher copies only the
//                       top-level entries its own PAYLOAD names, so a new one fails every update
//   src/notices/        the repo's LICENSE and NOTICES.md (third-party notices: T3 Code, Ionic, Inter)
//   web/                the built web app (apps/bot-web/dist) without source maps
//   t3-pin.json         the server pin: T3's release archive per platform, by sha256 (setup and
//                       update download and check it; no server bytes ride in the package)
//   SHA256SUMS          every file above, which `openbots setup` checks when it installs a version
//   package.json        `openbots`, no dependencies
// Left out: the fake agent and the other dev-only paths (they live in the checkout only).
//
// `--build` builds the web app first (it is rebuilt anyway when built under another version than
// the package's: scripts/lib/webVersion.mjs); `--publishable` drops `"private": true` (kept by default so
// the tarball can't be published by mistake). Prints the tarball's path, size and sha256.
// First the private-word scan (scan-private.mjs): a missing list fails; with `--publishable` the
// scan can't be skipped (OPEN_BOTS_PRIVATE_SCAN=skip is refused, PRIVATE_SCAN_SKIP_REFUSED).
import { spawnSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseArgs } from "node:util";

import { capture, fail, log, readJson, repoRoot, run, runOrFail } from "./lib/common.mjs";
import { webBuildPlan, webVersionProblem } from "./lib/webVersion.mjs";

const { values } = parseArgs({
  options: {
    out: { type: "string" },
    build: { type: "boolean", default: false },
    publishable: { type: "boolean", default: false },
    // QA: the same build under another version (package-e2e's update stage needs a second release).
    version: { type: "string" },
  },
});
if (values.version !== undefined && !/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(values.version)) fail(`--version takes a version like 0.4.1 or 0.4.1-qa.1, not ${JSON.stringify(values.version)}`);

const launcherDir = path.join(repoRoot, "apps", "openbots");
const webDist = path.join(repoRoot, "apps", "bot-web", "dist");
const outDir = path.resolve(values.out ?? path.join(repoRoot, ".cache", "pack"));
const stage = path.join(outDir, "stage");
const launcher = readJson(path.join(launcherDir, "package.json"));
const serverPin = readJson(path.join(repoRoot, "t3-pin.json"));
{
  const { serverArchivePin } = await import(new URL("../apps/openbots/src/serverFetch.mjs", import.meta.url).href);
  if (serverPin.server === undefined) fail("t3-pin.json has no server block (npm run t3:bump writes it)");
  for (const key of Object.keys(serverPin.server.archives ?? {})) serverArchivePin(serverPin, key);
  if (launcher.dependencies !== undefined) fail("apps/openbots/package.json has dependencies; the package carries none (the server is t3-pin.json's release archive)");
}
const pin = serverPin.tag.replace(/^v/, "");

if ((await run(process.execPath, [path.join(repoRoot, "scripts", "scan-private.mjs"), ...(values.publishable ? ["--release"] : [])])) !== 0) fail("the private-word scan failed (see above)");

// The web app shows the package's version (About, CREATED_WITH): a dist built under another one
// (`--version`, a bump since) is rebuilt under it, never shipped beside a launcher it disagrees with.
const version = values.version ?? launcher.version;
const webBuild = webBuildPlan({ distDir: webDist, version, build: values.build });
if (webBuild.build) await runOrFail(process.execPath, [path.join(repoRoot, "scripts", "ws.mjs"), "build", "@open-bots/bot-web"], { gentle: true, env: webBuild.env });
{
  const problem = webVersionProblem(webDist, version);
  if (problem) fail(`${problem}; run \`npm run build\` first (or pass --build)`);
}

const sha256 = (file) => crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
/** Every regular file under `dir`, relative, sorted (no symlinks in a package). */
function filesUnder(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isSymbolicLink()) fail(`refusing a symbolic link in the package: ${full}`);
    if (entry.isDirectory()) out.push(...filesUnder(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join("/"));
  }
  return out.sort();
}

fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(stage, { recursive: true });

// 1. The launcher, as it runs from the checkout (tests stay behind), and the prebuilt sandbox tools,
// only when every byte is the pinned build (a package whose copy fails its own pin helps no one).
for (const dir of ["bin", "src", "sandbox-tools"]) fs.cpSync(path.join(launcherDir, dir), path.join(stage, dir), { recursive: true });
// The openbots skill pack's manifest (sha256 per file): `openbots skills install` refuses without it.
{
  const { writeSkillsManifest } = await import(new URL("../apps/openbots/src/skillsCli.mjs", import.meta.url).href);
  const written = writeSkillsManifest(path.join(stage, "src", "skills", "openbots"), { version });
  log(`skills: ${written.files.length} files in the manifest`);
}
{
  const { PREBUILT_SANDBOX_TOOLS, BUILD_MANIFEST, checkBuildManifest } = await import(new URL("../apps/openbots/src/prebuiltTools.mjs", import.meta.url).href);
  // Exactly the pinned builds, their manifests and sums: nothing else rides along in the package.
  const expected = new Set(Object.entries(PREBUILT_SANDBOX_TOOLS).flatMap(([arch, pin]) => [...Object.keys(pin.tools), BUILD_MANIFEST, "SHA256SUMS"].map((name) => `linux-${arch}/${name}`)));
  const stray = filesUnder(path.join(stage, "sandbox-tools")).filter((file) => !expected.has(file));
  if (stray.length > 0) fail(`apps/openbots/sandbox-tools holds files that aren't the pinned tools: ${stray.join(", ")} (remove them)`);
  for (const [arch, pin] of Object.entries(PREBUILT_SANDBOX_TOOLS)) {
    const dir = path.join(stage, "sandbox-tools", `linux-${arch}`);
    for (const [name, want] of Object.entries(pin.tools)) {
      const file = path.join(dir, name);
      if (!fs.existsSync(file) || sha256(file) !== want.sha256) fail(`${path.relative(stage, file)} is not the pinned ${want.version} (prebuiltTools.mjs): rebuild it (scripts/sandbox-tools/build.mjs) or fix the pin`);
    }
    const { problem } = checkBuildManifest(fs.readFileSync(path.join(dir, BUILD_MANIFEST)), pin);
    if (problem) fail(`sandbox-tools/linux-${arch}: ${problem}`);
    for (const line of fs.readFileSync(path.join(dir, "SHA256SUMS"), "utf8").trim().split("\n")) {
      const [hash, name] = line.split(/\s+/);
      if (sha256(path.join(dir, name)) !== hash) fail(`sandbox-tools/linux-${arch}/SHA256SUMS doesn't match ${name}`);
    }
  }
}

// 2. The kits (in a child: the bundler's native binding may need the old-glibc shim, which run() adds).
const kitDir = path.join(stage, "dist", "kit");
const connectFile = path.join(stage, "dist", "openbots-connect.mjs");
const bundled = await run(process.execPath, [path.join(repoRoot, "scripts", "lib", "bundleKit.mjs"), kitDir, "--connect", connectFile], { gentle: true });
if (bundled !== 0) fail("bundling the kits failed (see above)");
const { KIT_ASSETS, KIT_ENTRIES, KIT_MANIFEST, bundledKitFile } = await import(new URL("../apps/openbots/src/kit.mjs", import.meta.url).href);
for (const [name, source] of Object.entries(KIT_ASSETS)) {
  const target = path.join(kitDir, ...name.split("/"));
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(path.join(repoRoot, ...source.split("/")), target);
}

// 3. The web app, without source maps; the server pin.
fs.cpSync(webDist, path.join(stage, "web"), { recursive: true, filter: (source) => !source.endsWith(".map") });
fs.copyFileSync(path.join(repoRoot, "t3-pin.json"), path.join(stage, "t3-pin.json"));
// The managed Executor's pin (executorFetch.mjs): its release archive per platform, by sha256.
fs.copyFileSync(path.join(repoRoot, "executor-pin.json"), path.join(stage, "executor-pin.json"));
// The licence and the third-party notices the web app carries (T3 Code's copies, Ionic, Inter):
// under src/, as every new file is (a new top-level entry fails updates from older installs).
fs.mkdirSync(path.join(stage, "src", "notices"), { recursive: true });
for (const name of ["LICENSE", "NOTICES.md"]) fs.copyFileSync(path.join(repoRoot, name), path.join(stage, "src", "notices", name));

// 4. package.json, README, the kit manifest (last of the payload: it marks the launcher packaged).
const commit = capture("git", ["rev-parse", "HEAD"], { allowFailure: true }) || null;
const dirty = capture("git", ["status", "--porcelain", "--", "apps", "packages"], { allowFailure: true }) !== "";
const manifest = {
  name: "openbots",
  version,
  ...(values.publishable ? {} : { private: true }),
  type: "module",
  description: "OpenBots: AI teammates on your own computer, on the Claude Code and Codex subscriptions you already have. Install: `curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh`.",
  license: launcher.license ?? "MIT",
  bin: { openbots: "./bin/openbots.mjs" },
  engines: launcher.engines,
  files: ["bin", "src", "sandbox-tools", "dist", "web", "t3-pin.json", "executor-pin.json", "SHA256SUMS"],
  openBots: { packaged: { commit, dirty, server: pin, kits: Object.keys(KIT_ENTRIES).length } },
};
fs.writeFileSync(path.join(stage, "package.json"), `${JSON.stringify(manifest, null, 2)}\n`);
const minNode = /^>=(\d+\.\d+\.\d+)$/.exec(launcher.engines?.node ?? "")?.[1] ?? fail(`apps/openbots/package.json engines.node is ${JSON.stringify(launcher.engines?.node)}, not ">=X.Y.Z" (the README states it)`);
fs.writeFileSync(
  path.join(stage, "README.md"),
  [
    "# OpenBots",
    "",
    "AI teammates that live on your own computer, use the Claude Code and Codex subscriptions you already have, and by default ask before they send, delete or pay.",
    "",
    "```sh",
    "curl -fsSL https://raw.githubusercontent.com/hrishikeshmane/open-bots/main/install.sh | sh   # installs OpenBots, then sets it up",
    "openbots status     # is it running, and how to reach it",
    "openbots update     # move to the newest release",
    "```",
    "",
    `Linux (x64, arm64) or a Mac with Apple silicon. The installer brings its own Node when yours is older than ${minNode}. From this file by hand: \`npx --no-update-notifier --yes --package=./openbots-<version>.tgz openbots\`. The full guide is in the project's repository (docs/guide/install.md).`,
    "",
  ].join("\n"),
);
const kits = {};
for (const [name, source] of Object.entries(KIT_ENTRIES)) {
  const file = bundledKitFile(name, kitDir);
  if (!fs.existsSync(file)) fail(`kit ${name} was not bundled`);
  kits[name] = { source, file: path.relative(kitDir, file).split(path.sep).join("/"), sha256: sha256(file) };
}
const assets = Object.fromEntries(Object.entries(KIT_ASSETS).map(([name, source]) => [name, { source, sha256: sha256(path.join(kitDir, ...name.split("/"))) }]));
fs.writeFileSync(path.join(kitDir, KIT_MANIFEST), `${JSON.stringify({ version: 1, commit, kits, assets }, null, 2)}\n`);

// 5. SHA256SUMS over the whole payload.
const sums = filesUnder(stage).map((file) => `${sha256(path.join(stage, file))}  ${file}`);
fs.writeFileSync(path.join(stage, "SHA256SUMS"), `${sums.join("\n")}\n`);

// 6. npm pack.
const packed = spawnSync("npm", ["pack", "--json", "--pack-destination", outDir, "--loglevel=warn"], { cwd: stage, encoding: "utf8" });
if (packed.status !== 0) fail(`npm pack failed:\n${packed.stderr || packed.stdout}`);
const [info] = JSON.parse(packed.stdout.slice(packed.stdout.indexOf("[")));
const tarball = path.join(outDir, info.filename);
const connectCopy = path.join(outDir, "openbots-connect.mjs");
fs.copyFileSync(connectFile, connectCopy);
fs.chmodSync(connectCopy, 0o755);
log(`packed ${tarball}: ${(fs.statSync(tarball).size / 1048576).toFixed(1)} MB, ${info.entryCount} files, sha256 ${sha256(tarball)}`);
log(`server pinned at ${serverPin.tag} (release archives: ${Object.keys(serverPin.server.archives).join(", ")})${dirty ? "; built from a checkout with uncommitted changes" : ""}${values.publishable ? "" : "; private (pass --publishable to drop that)"}`);
// npm 11 runs `npx <path>.tgz` as a file (Permission denied): name the package, then its command.
log(`try it: npx --no-update-notifier --yes --package=${tarball} openbots --version   (setup: npx --no-update-notifier --yes --package=${tarball} openbots setup)`);
log(`connect from a laptop: npx --no-update-notifier --yes --package=${tarball} openbots connect user@host, or the one file ${connectCopy} (sha256 ${sha256(connectCopy)}): node openbots-connect.mjs user@host`);
