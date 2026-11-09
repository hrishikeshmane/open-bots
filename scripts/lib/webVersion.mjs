// The version a built web app shows (Settings › Updates, a spec's `provenance.createdWith`), for
// `npm run pack`: bot-web's vite.config.ts bakes `OPEN_BOTS_WEB_VERSION` (else its package.json
// version) into the bundle and stamps it in dist/openbots-build.json, so pack can tell a dist
// built under another version (`--version`, or a bump since the last build) and rebuild it.
import * as fs from "node:fs";
import * as path from "node:path";

/** The variable vite.config.ts reads for the version it bakes in. */
export const WEB_VERSION_ENV = "OPEN_BOTS_WEB_VERSION";

/** The version `distDir` was built under (its openbots-build.json), or null when it has none. */
export function builtWebVersion(distDir) {
  try {
    const version = JSON.parse(fs.readFileSync(path.join(distDir, "openbots-build.json"), "utf8")).version;
    return typeof version === "string" ? version : null;
  } catch {
    return null;
  }
}

/** Why `distDir` can't ship as `version` (no build, or built under another version), or null. */
export function webVersionProblem(distDir, version) {
  if (!fs.existsSync(path.join(distDir, "index.html"))) return `no built web app at ${distDir}`;
  const built = builtWebVersion(distDir);
  if (built !== version) return `the web app at ${distDir} was built as ${built ?? "an unknown version"}, not ${version}`;
  return null;
}

/** Whether pack must (re)build the web app to ship it as `version`, and the build's environment. */
export function webBuildPlan({ distDir, version, build = false }) {
  return { build: build || webVersionProblem(distDir, version) !== null, env: { [WEB_VERSION_ENV]: version } };
}
