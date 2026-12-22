import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { dropStaleTestCaches, installArgs } from "../overlay.mjs";

describe("the overlay install drops test caches of another vendored commit", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-overlay-"));
  after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, "vendor");
  const shadows = ["apps/bot-web", "packages/bot-kit"].map((rel) => path.join(root, rel));
  const cacheOf = (shadow) => path.join(shadow, "node_modules", ".vitest-cache");
  const fill = () => {
    for (const shadow of shadows) {
      fs.mkdirSync(cacheOf(shadow), { recursive: true });
      fs.writeFileSync(path.join(cacheOf(shadow), "module.js"), "export {};\n");
    }
  };
  fs.mkdirSync(path.join(root, "node_modules"), { recursive: true });

  it("drops them when no install was recorded, keeps them at the recorded commit, drops them again when it moves", () => {
    fill();
    assert.deepEqual(dropStaleTestCaches({ commit: "aaa", root, shadows }), shadows.map(cacheOf), "an unknown commit's caches go");
    assert.equal(fs.readFileSync(path.join(root, "node_modules", ".open-bots-t3-commit"), "utf8"), "aaa\n");
    fill();
    assert.deepEqual(dropStaleTestCaches({ commit: "aaa", root, shadows }), []);
    assert.ok(shadows.every((shadow) => fs.existsSync(path.join(cacheOf(shadow), "module.js"))), "the same commit keeps its caches");
    assert.deepEqual(dropStaleTestCaches({ commit: "bbb", root, shadows }), shadows.map(cacheOf));
    assert.ok(shadows.every((shadow) => !fs.existsSync(cacheOf(shadow))));
    assert.deepEqual(dropStaleTestCaches({ commit: "bbb", root, shadows }), [], "nothing to drop, and the commit is recorded");
  });
});

describe("what the overlay install hands pnpm", () => {
  it("runs no install script when asked, and only then", () => {
    assert.ok(installArgs({ optIn: true, ignoreScripts: true }).includes("--ignore-scripts"));
    assert.ok(!installArgs({ optIn: true }).includes("--ignore-scripts"), "a native build needs what they fetch");
    assert.ok(installArgs({ optIn: true }).includes("--filter=@open-bots/bot-mobile..."));
  });

  it("CI checks the phone app on every pull request, installed without install scripts", () => {
    const ci = fs.readFileSync(path.join(import.meta.dirname, "..", "..", ".github", "workflows", "ci.yml"), "utf8");
    assert.match(ci, /^ {2}pull_request:\n(?! {4})/mu, "no path or branch filter");
    const phone = ci.split(/^ {2}phone:\n/mu)[1] ?? "";
    const installs = [...phone.matchAll(/run: (.*overlay\.mjs install.*)$/gmu)].map((match) => match[1]);
    assert.deepEqual(installs, ["node scripts/overlay.mjs install --opt-in --ignore-scripts"]);
    for (const script of ["typecheck", "test"]) assert.ok(phone.includes(`run: node scripts/ws.mjs ${script} @open-bots/bot-mobile\n`), script);
  });
});
