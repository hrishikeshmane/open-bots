// The Chrome the QA scripts drive (browser.mjs, cdp.mjs): $OPEN_BOTS_CHROME, else Playwright's
// browsers ($PLAYWRIGHT_BROWSERS_PATH, ~/.cache/ms-playwright on Linux, ~/Library/Caches/ms-playwright
// on macOS; the headless shell first, which runs on hosts whose libraries full Chromium lacks, newest
// revision first), else an installed Google Chrome or Chromium.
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
