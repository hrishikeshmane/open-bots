// electron-builder's afterPack hook, from T3 Code's scripts/linux-after-pack.ts
// (`removeSharedWriteAccess`): Electron's Linux zips can ship group- and world-writable files, and
// electron-builder copies a zip's modes as they are into the .deb and the AppImage. Walks by hand:
// a recursive readdir would follow a directory link out of the app folder.
const fs = require("node:fs");
const path = require("node:path");

function removeSharedWriteAccess(target) {
  const stats = fs.lstatSync(target);
  if (stats.isSymbolicLink()) return;
  if (stats.mode & 0o022) fs.chmodSync(target, stats.mode & 0o7755);
  if (!stats.isDirectory()) return;
  for (const entry of fs.readdirSync(target)) removeSharedWriteAccess(path.join(target, entry));
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName === "linux") removeSharedWriteAccess(context.appOutDir);
};
module.exports.removeSharedWriteAccess = removeSharedWriteAccess;
