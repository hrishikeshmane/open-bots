import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { checkEnvDocs } from "../check-env-docs.mjs";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-env-docs-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

const DOC = "docs/dev/environment.md";

describe("check-env-docs (every variable read is on the environment page, and every one there is read)", () => {
  it("names a read the page lacks, with where it is read, in every read form", () => {
    const root = tree({
      [DOC]: "`OPEN_BOTS_KNOWN` does a thing.\n",
      "apps/a/src/a.mjs": [
        'if (process.env.OPEN_BOTS_KNOWN === "1") go();',
        "const port = env?.OPEN_BOTS_DOTTED ?? 1;",
        'const dir = process.env["OPEN_BOTS_BRACKETED"];',
        "const driver = process.env.EXPO_PUBLIC_OPENBOTS_DRIVER;",
      ].join("\n"),
      "scripts/b.sh": 'echo "$OPEN_BOTS_SHELL ${OPEN_BOTS_BRACED:-x}"\n',
      "install.sh": "[ -n \"$OPENBOTS_ROOT_SH\" ]\n",
    });
    try {
      assert.deepEqual(checkEnvDocs({ root }), {
        undocumented: [
          "EXPO_PUBLIC_OPENBOTS_DRIVER (apps/a/src/a.mjs:4)",
          "OPENBOTS_ROOT_SH (install.sh:1)",
          "OPEN_BOTS_BRACED (scripts/b.sh:1)",
          "OPEN_BOTS_BRACKETED (apps/a/src/a.mjs:3)",
          "OPEN_BOTS_DOTTED (apps/a/src/a.mjs:2)",
          "OPEN_BOTS_SHELL (scripts/b.sh:1)",
        ],
        stale: [],
      });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("ignores assignments, comments, constants that only look like a name, JS template slots and node_modules", () => {
    const root = tree({
      [DOC]: "Nothing here.\n",
      "apps/a/src/a.mjs": [
        "process.env.OPEN_BOTS_SET_ONLY = home;",
        'env["OPEN_BOTS_SET_BRACKET"] = "1";',
        "// process.env.OPEN_BOTS_IN_COMMENT",
        " * env.OPEN_BOTS_IN_BLOCK_COMMENT",
        "export const OPENBOTS_STOP = /x/;",
        "const text = `${OPEN_BOTS_RULES}`;",
      ].join("\n"),
      "apps/a/node_modules/x/index.js": "process.env.OPEN_BOTS_DEPENDENCY;\n",
    });
    try {
      assert.deepEqual(checkEnvDocs({ root }), { undocumented: [], stale: [] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("names a documented variable no code line has any more (a comment does not count)", () => {
    const root = tree({
      [DOC]: "`OPEN_BOTS_READ` and `OPEN_BOTS_GONE`, and `OPEN_BOTS_ONLY_COMMENTED`; prefixes like `OPEN_BOTS_DEV_*` are not names.\n",
      "packages/p/src/p.ts": ['const a = process.env.OPEN_BOTS_READ;', "// OPEN_BOTS_ONLY_COMMENTED is read elsewhere"].join("\n"),
    });
    try {
      assert.deepEqual(checkEnvDocs({ root }), { undocumented: [], stale: ["OPEN_BOTS_GONE", "OPEN_BOTS_ONLY_COMMENTED"] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("passes on this tree", () => {
    assert.deepEqual(checkEnvDocs(), { undocumented: [], stale: [] });
  });
});
