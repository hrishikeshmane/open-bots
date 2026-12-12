// `npm run dist` in apps/desktop: the desktop app for this computer's OS (release/dist/).
//   macOS   OpenBots-<version>-<arch>.dmg and OpenBots-<version>-<arch>-mac.zip
//   Linux   OpenBots-<version>-<arch>.AppImage and OpenBots-<version>-<arch>.deb
// The app carries the launcher package `npm run pack` builds (the web app, the kits, the server
// pin), unpacked into its resources as `openbots/`, and the chat server archive that package pins
// for the target, as `server/<archive>`: a first run downloads nothing (src/firstRun.mjs
// bundledServerArchive). It runs the launcher on Electron's own Node.
// Shape from T3 Code scripts/build-desktop-artifact.ts (stage the server, then electron-builder).
//
//   npm run dist                     a build to try: the launcher is packed as <version>.<minute>, so it
//                                    replaces an installed copy of the same version (buildVersion.mjs)
//   npm run dist -- --release        the launcher under the version in apps/openbots/package.json
//   npm run dist -- --tarball FILE   the app carries this openbots-<version>.tgz (what a release
//                                    publishes), not a package of its own
//   npm run dist -- --skip-pack      electron-builder only, on the package already in release/pack
//   npm run dist -- --arch arm64     another architecture than this computer's (x64, arm64)
//   npm run dist -- --no-server      leave the chat server out (the app then downloads it on first run)
//
// Signing on macOS. With CSC_LINK (a Developer ID Application certificate as base64 .p12) and
// CSC_KEY_PASSWORD in the environment, electron-builder signs with it, and notarizes when
// APPLE_API_KEY (the path of an App Store Connect .p8 key), APPLE_API_KEY_ID and APPLE_API_ISSUER
// are set too. Without them the app is signed ad hoc (scripts/afterPack.cjs): it runs, and macOS
// asks once before it opens a downloaded copy (docs/guide/install.md "The desktop app").
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";
import * as NodeUtil from "node:util";

import { buildVersion } from "./buildVersion.mjs";
import { desktopDir } from "./devBundle.mjs";
import { builderConfig, targetKey } from "./distConfig.mjs";

const repoRoot = NodePath.resolve(desktopDir, "..", "..");
const packDir = NodePath.join(desktopDir, "release", "pack");
const launcherDir = NodePath.join(desktopDir, "release", "launcher");
const serverDir = NodePath.join(desktopDir, "release", "server");
const distDir = NodePath.join(desktopDir, "release", "dist");

const { values } = NodeUtil.parseArgs({
  options: {
    release: { type: "boolean", default: false },
    "skip-pack": { type: "boolean", default: false },
    "no-server": { type: "boolean", default: false },
    tarball: { type: "string" },
    arch: { type: "string", default: process.arch },
  },
});
const platform = { darwin: "mac", linux: "linux", win32: "win" }[process.platform];
if (!platform) throw new Error(`no desktop build for ${process.platform}`);
if (!["x64", "arm64"].includes(values.arch)) throw new Error(`--arch takes x64 or arm64, not ${values.arch}`);

function run(command, args, options = {}) {
  console.log(`[dist] ${command} ${args.join(" ")}`);
  const result = NodeChildProcess.spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

// 1. The launcher package: one in the dir, so an earlier build's is never the one staged.
const isPackage = (name) => /^openbots-.+\.tgz$/.test(name);
const clearPackDir = () => {
  if (NodeFS.existsSync(packDir)) for (const name of NodeFS.readdirSync(packDir).filter(isPackage)) NodeFS.rmSync(NodePath.join(packDir, name));
};
if (values.tarball) {
  const source = NodePath.resolve(values.tarball);
  if (!isPackage(NodePath.basename(source)) || !NodeFS.existsSync(source)) throw new Error(`--tarball takes an openbots-<version>.tgz, not ${source}`);
  clearPackDir();
  NodeFS.mkdirSync(packDir, { recursive: true });
  NodeFS.copyFileSync(source, NodePath.join(packDir, NodePath.basename(source)));
} else if (!values["skip-pack"]) {
  const base = JSON.parse(NodeFS.readFileSync(NodePath.join(repoRoot, "apps", "openbots", "package.json"), "utf8")).version;
  const version = buildVersion(base, { release: values.release });
  if (version === base && !values.release) console.log(`[dist] ${base} has no prerelease to add a build to: an installed ${base} keeps its own launcher`);
  clearPackDir();
  run(process.execPath, [NodePath.join(repoRoot, "scripts", "pack.mjs"), "--build", "--version", version, "--out", packDir], { cwd: repoRoot });
}
const newest = (name) => NodeFS.statSync(NodePath.join(packDir, name)).mtimeMs;
const tarball = NodeFS.existsSync(packDir) ? NodeFS.readdirSync(packDir).filter(isPackage).sort((a, b) => newest(a) - newest(b)).at(-1) : undefined;
if (!tarball) throw new Error(`no openbots-*.tgz in ${packDir}`);
console.log(`[dist] the app carries ${tarball}`);
NodeFS.rmSync(launcherDir, { recursive: true, force: true });
NodeFS.mkdirSync(launcherDir, { recursive: true });
run("tar", ["-xzf", NodePath.join(packDir, tarball), "-C", launcherDir]);
const packageDir = NodePath.join(launcherDir, "package");
const launcherVersion = JSON.parse(NodeFS.readFileSync(NodePath.join(packageDir, "package.json"), "utf8")).version;
const appVersion = JSON.parse(NodeFS.readFileSync(NodePath.join(desktopDir, "package.json"), "utf8")).version;
// A release's files are named by the app's version: it must be the launcher's.
if ((values.release || values.tarball) && launcherVersion !== appVersion) {
  throw new Error(`the app is ${appVersion} (apps/desktop/package.json) but the launcher package is ${launcherVersion}: a release ships one version`);
}

// 2. The chat server the package pins for this target, checked against that pin (the launcher
// checks it again before it unpacks it). From OPEN_BOTS_SERVER_ARCHIVE, the download cache, or a download.
NodeFS.rmSync(serverDir, { recursive: true, force: true });
let serverArchive = null;
if (!values["no-server"]) {
  const serverFetch = await import(NodeURL.pathToFileURL(NodePath.join(packageDir, "src", "serverFetch.mjs")).href);
  const key = targetKey(process.platform, values.arch);
  const want = serverFetch.serverArchivePin(serverFetch.readPin(NodePath.join(packageDir, "t3-pin.json")), key);
  if (want === null) throw new Error("the launcher package pins no chat server archive");
  const cached = await serverFetch.ensureServerArchive(want, { offline: serverFetch.offlineArchive(undefined), log: (line) => console.log(`[dist] ${line}`) });
  NodeFS.mkdirSync(serverDir, { recursive: true });
  serverArchive = NodePath.join(serverDir, want.name);
  NodeFS.copyFileSync(cached, serverArchive);
  serverFetch.checkArchiveFile(serverArchive, want);
  console.log(`[dist] the app carries the chat server ${want.name} (${(NodeFS.statSync(serverArchive).size / 1048576).toFixed(0)} MB, sha256 ${want.sha256})`);
}

// 3. electron-builder, on the config this build needs (distConfig.mjs).
const signed = process.platform === "darwin" && Boolean(process.env.CSC_LINK || process.env.CSC_NAME);
const config = builderConfig(JSON.parse(NodeFS.readFileSync(NodePath.join(desktopDir, "electron-builder.json"), "utf8")), { platform: process.platform, signed, serverBundled: serverArchive !== null });
const configFile = NodePath.join(desktopDir, "release", "builder-config.json");
NodeFS.writeFileSync(configFile, `${JSON.stringify(config, null, 2)}\n`);
if (process.platform === "darwin") console.log(signed ? "[dist] signing with the certificate in CSC_LINK" : "[dist] no CSC_LINK: signing ad hoc (macOS asks once before it opens a downloaded copy)");
// A variable that is set but empty (a CI secret that doesn't exist) reads as "no certificate".
const env = Object.fromEntries(Object.entries(process.env).filter(([name, value]) => !(/^(CSC_|APPLE_)/.test(name) && value === "")));
NodeFS.rmSync(distDir, { recursive: true, force: true });
const builder = NodePath.join(NodePath.dirname(NodeModule.createRequire(import.meta.url).resolve("electron-builder/package.json")), "cli.js");
run(process.execPath, [builder, `--${platform}`, `--${values.arch}`, "--config", NodePath.relative(desktopDir, configFile), "--publish", "never"], { cwd: desktopDir, env });
for (const name of NodeFS.readdirSync(distDir).filter((name) => /\.(dmg|zip|AppImage|deb|exe)$/.test(name)).sort()) {
  console.log(`[dist] ${name}  ${(NodeFS.statSync(NodePath.join(distDir, name)).size / 1048576).toFixed(1)} MB`);
}
