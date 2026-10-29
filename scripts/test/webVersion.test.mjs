import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { WEB_VERSION_ENV, builtWebVersion, webBuildPlan, webVersionProblem } from "../lib/webVersion.mjs";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

describe("npm run pack -- --version: the web app ships under the package's version (QA: About read web 0.6.0-alpha.12 · launcher 0.6.0-alpha.13)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-web-version-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const dist = (name, stamp) => {
    const at = path.join(dir, name);
    fs.mkdirSync(at, { recursive: true });
    fs.writeFileSync(path.join(at, "index.html"), "<!doctype html>\n");
    if (stamp !== undefined) fs.writeFileSync(path.join(at, "openbots-build.json"), `${JSON.stringify(stamp)}\n`);
    return at;
  };

  it("rebuilds a dist built under another version, with that version in the build's environment", () => {
    const old = dist("old", { buildId: "x", precache: 1, version: "0.6.0-alpha.12" });
    assert.equal(builtWebVersion(old), "0.6.0-alpha.12");
    assert.match(webVersionProblem(old, "0.6.0-alpha.13"), /built as 0\.6\.0-alpha\.12, not 0\.6\.0-alpha\.13/);
    assert.deepEqual(webBuildPlan({ distDir: old, version: "0.6.0-alpha.13" }), { build: true, env: { [WEB_VERSION_ENV]: "0.6.0-alpha.13" } });
  });

  it("rebuilds a dist with no version stamp or no build; keeps one already built as that version unless --build", () => {
    assert.equal(webBuildPlan({ distDir: dist("unstamped", { buildId: "x", precache: 1 }), version: "1.0.0" }).build, true);
    assert.match(webVersionProblem(path.join(dir, "missing"), "1.0.0"), /no built web app/);
    const same = dist("same", { buildId: "x", precache: 1, version: "1.0.0" });
    assert.equal(webVersionProblem(same, "1.0.0"), null);
    assert.equal(webBuildPlan({ distDir: same, version: "1.0.0" }).build, false);
    assert.equal(webBuildPlan({ distDir: same, version: "1.0.0", build: true }).build, true);
  });

  it("bot-web's vite.config.ts bakes the environment's version (else package.json's) and stamps it in openbots-build.json", () => {
    const config = fs.readFileSync(path.join(repoRoot, "apps", "bot-web", "vite.config.ts"), "utf8");
    assert.ok(config.includes(`process.env.${WEB_VERSION_ENV}`), `vite.config.ts doesn't read ${WEB_VERSION_ENV}`);
    assert.match(config, /"import\.meta\.env\.APP_VERSION": JSON\.stringify\(appVersion\)/);
    assert.match(config, /fileName: "openbots-build\.json", source: `\$\{JSON\.stringify\(\{ buildId, precache: precache\.length, version: appVersion \}\)\}/);
    const pack = fs.readFileSync(path.join(repoRoot, "scripts", "pack.mjs"), "utf8");
    assert.match(pack, /webBuildPlan\(/, "pack.mjs doesn't plan the web build by version");
  });
});
