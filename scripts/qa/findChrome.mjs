// The Chrome the QA scripts drive (browser.mjs, cdp.mjs): $OPEN_BOTS_CHROME, else Playwright's
// browsers ($PLAYWRIGHT_BROWSERS_PATH, ~/.cache/ms-playwright on Linux, ~/Library/Caches/ms-playwright
// on macOS; the headless shell first, which runs on hosts whose libraries full Chromium lacks, newest
// revision first), else an installed Google Chrome or Chromium.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

const INSTALLED = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/** The path of a Chrome to launch; throws naming how to give one. `env`, `home`: a test's stand-ins. */
export function findChrome({ env = process.env, home = os.homedir() } = {}) {
  if (env.OPEN_BOTS_CHROME) return env.OPEN_BOTS_CHROME;
  const roots = [
    env.PLAYWRIGHT_BROWSERS_PATH && env.PLAYWRIGHT_BROWSERS_PATH !== "0" ? env.PLAYWRIGHT_BROWSERS_PATH : null,
    path.join(home, ".cache", "ms-playwright"),
    path.join(home, "Library", "Caches", "ms-playwright"),
  ].filter(Boolean);
  const revision = (dir) => Number(/-(\d+)$/.exec(dir)?.[1] ?? 0);
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    const dirs = fs.readdirSync(root).filter((dir) => dir.startsWith("chromium"));
    dirs.sort((a, b) => Number(b.startsWith("chromium_headless_shell")) - Number(a.startsWith("chromium_headless_shell")) || revision(b) - revision(a));
    for (const dir of dirs) {
      for (const candidate of [
        path.join(root, dir, "chrome-headless-shell-linux64", "chrome-headless-shell"),
        path.join(root, dir, "chrome-headless-shell-mac-arm64", "chrome-headless-shell"),
        path.join(root, dir, "chrome-headless-shell-mac-x64", "chrome-headless-shell"),
        path.join(root, dir, "chrome-linux64", "chrome"),
        path.join(root, dir, "chrome-linux", "chrome"),
        path.join(root, dir, "chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"),
        path.join(root, dir, "chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
      ]) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  const installed = INSTALLED.find((candidate) => fs.existsSync(candidate));
  if (installed) return installed;
  throw new Error(
    `no Chrome found: set OPEN_BOTS_CHROME to a Chrome or Chromium binary, or install Playwright's headless shell (npx playwright install chromium-headless-shell); looked in ${[...roots, ...INSTALLED].join(", ")}`,
  );
}

/** A full Chrome that starts on this host (the back/forward cache and background tabs need one; the headless shell has neither), or null. */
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
