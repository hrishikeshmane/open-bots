// The full Chrome a check of real tabs needs: the headless shell has none (every page there is visible, and
// the back/forward cache keeps nothing).
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * A full Chrome that starts on this host (real tabs, and the back/forward cache, need one), or null.
 *
 * @returns {string | null}
 */
export function fullChrome() {
  const roots = [process.env.PLAYWRIGHT_BROWSERS_PATH, path.join(os.homedir(), ".cache", "ms-playwright"), path.join(os.homedir(), "Library", "Caches", "ms-playwright")].filter((root) => typeof root === "string" && root !== "" && root !== "0" && fs.existsSync(root));
  const builds = roots.flatMap((root) =>
    fs
      .readdirSync(root)
      .filter((dir) => /^chromium-\d+$/.test(dir))
      .sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))
      .flatMap((dir) => [path.join(root, dir, "chrome-linux64", "chrome"), path.join(root, dir, "chrome-linux", "chrome"), path.join(root, dir, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"), path.join(root, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium")]),
  );
  const installed = ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  for (const candidate of [process.env.OPEN_BOTS_CHROME, ...builds, ...installed]) {
    if (!candidate || !fs.existsSync(candidate)) continue;
    try {
      execFileSync(candidate, ["--version"], { stdio: "ignore", timeout: 15_000 });
      return candidate;
    } catch {
      // does not start here (a library this host lacks)
    }
  }
  return null;
}
