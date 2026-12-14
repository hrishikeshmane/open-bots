// The kits the launcher loads (kit.mjs): one list for the checkout's sources and the package's bundles.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { KIT_ASSETS, KIT_ENTRIES, PACKAGED, bundledKitFile, kitAssetFile, kitFile } from "../src/kit.mjs";
import { APP_DIR, REPO_ROOT } from "../src/paths.mjs";

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const sources = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? sources(full) : entry.name.endsWith(".mjs") ? [full] : [];
  });

describe("kit.mjs", () => {
  it("names a source that exists for every kit (in a checkout)", { skip: PACKAGED }, () => {
    for (const [name, source] of Object.entries(KIT_ENTRIES)) {
      assert.ok(fs.existsSync(path.join(REPO_ROOT, source)), `${name}: ${source}`);
      assert.equal(kitFile(name), path.join(REPO_ROOT, source));
    }
  });

  it("points at dist/kit/<name>.mjs in the package", () => {
    const kitDir = path.join(APP_DIR, "dist", "kit");
    assert.equal(kitFile("t3-adapter/script", { packaged: true, kitDir }), path.join(kitDir, "t3-adapter", "script.mjs"));
    assert.equal(bundledKitFile("bot-kit/routines/clock", "/k"), path.join("/k", "bot-kit", "routines", "clock.mjs"));
    assert.throws(() => kitFile("bot-kit/nope"), /no kit named/);
  });

  it("is the only launcher source that reaches into the checkout's packages", () => {
    // A loader, an import or a read of its own would use the checkout's files in the package too,
    // where they aren't. executorCli.mjs's fake-Executor fixture is a dev-only (`--fake`) path, and
    // so is cli/devFakeAgent.mjs (a dev stack's provider, a checkout's only): that file holds nothing else,
    // so the commands themselves (cli/lifecycle.mjs and the rest) stay checked.
    const code = (file) => fs.readFileSync(file, "utf8").split("\n").filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line)).join("\n");
    const offenders = sources(SRC)
      .filter((file) => !["kit.mjs", "executorCli.mjs", path.join("cli", "devFakeAgent.mjs")].includes(path.relative(SRC, file)))
      .filter((file) => /["']packages["']|\.\.\/\.\.\/\.\.\/|packages\/(bot-kit|t3-adapter|connectors-mcp)\/src/.test(code(file)));
    assert.deepEqual(offenders.map((file) => path.relative(SRC, file)), []);
  });

  it("names an asset that exists for every kit asset (in a checkout)", { skip: PACKAGED }, () => {
    for (const source of Object.values(KIT_ASSETS)) assert.ok(fs.existsSync(path.join(REPO_ROOT, source)), source);
    assert.equal(kitAssetFile("bot-kit/domain/limits.json", { packaged: true, kitDir: "/k" }), path.join("/k", "bot-kit", "domain", "limits.json"));
  });
});
