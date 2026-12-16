// The offline suites' scratch host is never inside the login user's real home (scripts/lib/nativeClaude.mjs
// scratchBaseOutsideHome): Claude reads memory and rules from every folder above its working folder, so
// a scratch host in the home puts the person's own ~/.claude above every session (seen on macOS with a
// TMPDIR in the home: a control session loaded their rules and listed their skills).
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { scratchBaseOutsideHome } from "../lib/nativeClaude.mjs";

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "offline-scratch-")));
after(() => fs.rmSync(scratch, { recursive: true, force: true }));

describe("scratchBaseOutsideHome", () => {
  const home = path.join(scratch, "Users", "someone");
  const elsewhere = path.join(scratch, "var", "folders", "T");
  for (const dir of [path.join(home, "dev", "tmp"), elsewhere]) fs.mkdirSync(dir, { recursive: true });
  const tmp = fs.realpathSync("/tmp");

  it("keeps a temp folder outside the home", () => {
    assert.equal(scratchBaseOutsideHome({ tmpdir: elsewhere, home }), elsewhere);
  });

  it("goes to /tmp when the temp folder is inside the home, or is the home", () => {
    assert.equal(scratchBaseOutsideHome({ tmpdir: path.join(home, "dev", "tmp"), home }), tmp);
    assert.equal(scratchBaseOutsideHome({ tmpdir: home, home }), tmp);
  });

  it("compares real paths: a temp folder reached through a link into the home is inside it, a sibling with the home's name as a prefix is not", () => {
    const link = path.join(scratch, "short-tmp");
    fs.symlinkSync(path.join(home, "dev", "tmp"), link);
    assert.equal(scratchBaseOutsideHome({ tmpdir: link, home }), tmp);
    const homeLink = path.join(scratch, "home-link");
    fs.symlinkSync(home, homeLink);
    assert.equal(scratchBaseOutsideHome({ tmpdir: path.join(home, "dev", "tmp"), home: homeLink }), tmp);
    const sibling = `${home}-other`;
    fs.mkdirSync(sibling);
    assert.equal(scratchBaseOutsideHome({ tmpdir: sibling, home }), sibling);
  });

  it("is null when /tmp is inside the home too, so the suite refuses", () => {
    assert.equal(scratchBaseOutsideHome({ tmpdir: path.join(home, "dev", "tmp"), home: "/" }), null);
  });
});
