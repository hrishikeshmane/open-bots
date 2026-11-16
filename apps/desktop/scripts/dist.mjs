// `npm run dist` in apps/desktop: OpenBots.app in a .dmg (release/dist/), unsigned unless
// electron-builder finds a signing identity (CSC_LINK / the keychain; then drop "identity": null).
// The app carries the launcher package `npm run pack` builds (the web app, the kits, the server
// pin), unpacked into its resources as `openbots/`; it runs it on Electron's own Node.
// Shape from T3 Code scripts/build-desktop-artifact.ts (stage the server, then electron-builder).
//
//   npm run dist                 a build to try: the launcher is packed as <version>.<minute>, so it
//                                replaces an installed copy of the same version (buildVersion.mjs)
//   npm run dist -- --release    the launcher under the version in apps/openbots/package.json
//   npm run dist -- --skip-pack  electron-builder only, on the package already in release/pack
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";

import { buildVersion } from "./buildVersion.mjs";
import { desktopDir } from "./devBundle.mjs";

const repoRoot = NodePath.resolve(desktopDir, "..", "..");
const packDir = NodePath.join(desktopDir, "release", "pack");
const launcherDir = NodePath.join(desktopDir, "release", "launcher");

function run(command, args, options = {}) {
  console.log(`[dist] ${command} ${args.join(" ")}`);
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

const isPackage = (name) => /^openbots-.+\.tgz$/.test(name);
const skipPack = process.argv.includes("--skip-pack");
if (!skipPack) {
  const base = JSON.parse(NodeFS.readFileSync(NodePath.join(repoRoot, "apps", "openbots", "package.json"), "utf8")).version;
  const version = buildVersion(base, { release: process.argv.includes("--release") });
  if (version === base && !process.argv.includes("--release")) console.log(`[dist] ${base} has no prerelease to add a build to: an installed ${base} keeps its own launcher`);
  // One package in the dir: an earlier build's is never the one staged.
  if (NodeFS.existsSync(packDir)) for (const name of NodeFS.readdirSync(packDir).filter(isPackage)) NodeFS.rmSync(NodePath.join(packDir, name));
  run(process.execPath, [NodePath.join(repoRoot, "scripts", "pack.mjs"), "--build", "--version", version, "--out", packDir], { cwd: repoRoot });
}
const newest = (name) => NodeFS.statSync(NodePath.join(packDir, name)).mtimeMs;
const tarball = NodeFS.readdirSync(packDir).filter(isPackage).sort((a, b) => newest(a) - newest(b)).at(-1);
if (!tarball) throw new Error(`no openbots-*.tgz in ${packDir}`);
console.log(`[dist] the app carries ${tarball}`);
NodeFS.rmSync(launcherDir, { recursive: true, force: true });
NodeFS.mkdirSync(launcherDir, { recursive: true });
run("tar", ["-xzf", NodePath.join(packDir, tarball), "-C", launcherDir]);

const builder = NodePath.join(NodePath.dirname(NodeModule.createRequire(import.meta.url).resolve("electron-builder/package.json")), "cli.js");
const platform = { darwin: "--mac", linux: "--linux", win32: "--win" }[process.platform];
run(process.execPath, [builder, platform, "--config", "electron-builder.json", "--publish", "never"], { cwd: desktopDir });
console.log(`[dist] ${NodeFS.readdirSync(NodePath.join(desktopDir, "release", "dist")).filter((name) => /\.(dmg|AppImage|exe)$/.test(name)).join(", ")}`);
