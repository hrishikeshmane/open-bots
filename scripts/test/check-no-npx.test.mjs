import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { checkNoNpx, NOTICE_REASON } from "../check-no-npx.mjs";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-no-npx-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe("check-no-npx (no user-facing `npx openbots` while the npm name is unregistered)", () => {
  it("flags docs and program strings, never comments, marked strings, tests or the release-file route", () => {
    const root = tree({
      "README.md": "Run:\n\n```sh\nnpx openbots connect me@box\n```\n`npx --no-update-notifier --yes --package=./openbots-1.tgz openbots` is fine\nBut `npx --yes --package=./openbots-1.tgz openbots` ends on npm's notice\n",
      "docs/guide/install.md": "Or `npx -y openbots`.\n",
      "apps/openbots/src/a.mjs": ['// `npx openbots` in a comment', ' * npx openbots in a block comment', 'say("run `npx openbots` there");', 'const deny = ["npx openbots"]; // npx-ok: a deny rule'].join("\n"),
      "apps/openbots/src/a.test.mjs": 'it("npx openbots");\n',
    });
    try {
      assert.deepEqual(checkNoNpx({ root, scanned: ["README.md", "docs/guide", "apps/openbots/src"] }), [
        "README.md:4: npx openbots connect me@box",
        `README.md:7: But \`npx --yes --package=./openbots-1.tgz openbots\` ends on npm's notice ${NOTICE_REASON}`,
        "docs/guide/install.md:1: Or `npx -y openbots`.",
        'apps/openbots/src/a.mjs:3: say("run `npx openbots` there");',
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes on this tree", () => {
    assert.deepEqual(checkNoNpx(), []);
  });
});
