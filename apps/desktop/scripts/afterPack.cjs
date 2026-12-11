// electron-builder's afterPack hook: what the packed app needs before it is put in a dmg, a zip,
// a deb or an AppImage.
//
// Linux, from T3 Code's scripts/linux-after-pack.ts (`removeSharedWriteAccess`): Electron's Linux
// zips can ship group- and world-writable files, and electron-builder copies a zip's modes as they
// are. Walks by hand: a recursive readdir would follow a directory link out of the app folder.
//
// macOS without a certificate (`mac.identity: null`, scripts/distConfig.mjs): the app is signed ad
// hoc here. electron-builder would do it for `identity: "-"`, but it skips every signature on a
// pull request's build, and Electron's own ad hoc signature no longer matches once the bundle has
// our files in it: Apple silicon then refuses the app as damaged. Signing here is the same on
// every build.
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

function removeSharedWriteAccess(target) {
  const stats = fs.lstatSync(target);
  if (stats.isSymbolicLink()) return;
  if (stats.mode & 0o022) fs.chmodSync(target, stats.mode & 0o7755);
  if (!stats.isDirectory()) return;
  for (const entry of fs.readdirSync(target)) removeSharedWriteAccess(path.join(target, entry));
}

/** Whether this build signs ad hoc: a Mac build whose config names no identity on purpose. */
const signsAdHoc = (context) => context.electronPlatformName === "darwin" && context.packager.platformSpecificBuildOptions.identity === null;

function signAdHoc(app, run = execFileSync) {
  // Inside out (--deep): the helpers and frameworks first, then the app that seals them.
  run("codesign", ["--force", "--deep", "--sign", "-", app], { stdio: "inherit" });
  run("codesign", ["--verify", "--deep", "--strict", app], { stdio: "inherit" });
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName === "linux") removeSharedWriteAccess(context.appOutDir);
  if (signsAdHoc(context)) {
    const app = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`);
    console.log(`[afterPack] signing ${path.basename(app)} ad hoc`);
    signAdHoc(app);
  }
};
module.exports.removeSharedWriteAccess = removeSharedWriteAccess;
module.exports.signsAdHoc = signsAdHoc;
module.exports.signAdHoc = signAdHoc;
