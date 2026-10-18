// Install state of the launcher (apps/openbots): the exact npm `t3` version
// and its platform package (@t3code/t3-<os>-<arch>, which holds the server).
import * as fs from "node:fs";
import * as path from "node:path";

import { readJson, repoRoot } from "./common.mjs";

export const launcherDir = path.join(repoRoot, "apps", "openbots");

function versionAt(manifest) {
  try {
    return readJson(manifest).version ?? null;
  } catch {
    return null;
  }
}

/** { ok: true } or { ok: false, reason } for the pinned t3 and its platform package. */
export function launcherInstallState(dir = launcherDir) {
  const pinned = readJson(path.join(dir, "package.json")).dependencies?.t3;
  if (!pinned) return { ok: false, reason: "apps/openbots/package.json pins no server package" };
  const platformName = `@t3code/t3-${process.platform}-${process.arch}`;
  const t3 = versionAt(path.join(dir, "node_modules", "t3", "package.json"));
  if (t3 !== pinned) return { ok: false, reason: `the server package is ${t3 === null ? "missing" : `at ${t3}`}, pinned ${pinned}` };
  const platformDir = path.join(dir, "node_modules", ...platformName.split("/"));
  const platform = versionAt(path.join(platformDir, "package.json"));
  if (platform !== pinned) return { ok: false, reason: `${platformName}@${platform ?? "missing"} installed, pinned ${pinned}` };
  const executable = path.join(platformDir, process.platform === "win32" ? "t3.exe" : "t3");
  if (!fs.existsSync(executable)) return { ok: false, reason: `${platformName} has no executable` };
  return { ok: true, pinned, platformName };
}
