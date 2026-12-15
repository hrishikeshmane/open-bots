import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { checkStatusWords, guideTable } from "../check-status-words.mjs";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-status-words-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

const WORDS = `export const STATUS_WORDS = Object.freeze({ USAGE: "Run help.", INTERNAL: "Report it." });
export const CODE_WORDS = Object.freeze({ local_only: "LOCAL_ONLY" });
export const STATUS_HTTP = Object.freeze({ 400: "USAGE" });
`;
const GUIDE = "# Troubleshooting\n\n## Status words\n\n| Word | What happened | What to do next |\n| --- | --- | --- |\n| `USAGE` | You typed it wrong. | Run help. |\n| `INTERNAL` | A bug. | Report it. |\n\n## Common problems\n";

describe("check-status-words (every word in the code is in the guide's one table)", () => {
  it("flags a die() without a word, an unknown word, a code mapping to none, and a guide that differs", async () => {
    const root = tree({
      "apps/openbots/src/statusWords.mjs": WORDS,
      "apps/openbots/bin/cli.mjs": [
        'die("no word");', // 1
        'die("ok", "USAGE");', // 2
        'die(error.message, wordOf(error, "NOPE_WORD"));', // 3: unknown fallback
        'throw new StatusError("HASH_MISMATCH", "x");', // 4: unknown
        'const reply = { error: "x", word: "INTERNAL" };', // 5
        'ctx.die(`multi ${line}`,\n  "USAGE");', // 6
      ].join("\n"),
      "apps/openbots/src/a.test.mjs": 'die("tests are not scanned");\n',
      "docs/guide/troubleshooting.md": GUIDE.replace("Report it.", "Report it now."),
    });
    try {
      const problems = await checkStatusWords({ root });
      assert.deepEqual(problems, [
        "apps/openbots/bin/cli.mjs:3: NOPE_WORD is not a status word (add it to statusWords.mjs and docs/guide/troubleshooting.md)",
        "apps/openbots/bin/cli.mjs:4: HASH_MISMATCH is not a status word (add it to statusWords.mjs and docs/guide/troubleshooting.md)",
        "apps/openbots/bin/cli.mjs:1: die() without a status word",
        "statusWords.mjs: LOCAL_ONLY (an HTTP or code mapping) is not a status word",
        "docs/guide/troubleshooting.md: INTERNAL's next step differs from statusWords.mjs",
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("flags a row that doesn't say what happened (an empty cell, with or without its spaces)", async () => {
    for (const empty of ["| `USAGE` |  | Run help. |", "| `USAGE` | | Run help. |"]) {
      const root = tree({ "apps/openbots/src/statusWords.mjs": WORDS.replace('"LOCAL_ONLY"', '"USAGE"'), "docs/guide/troubleshooting.md": GUIDE.replace("| `USAGE` | You typed it wrong. | Run help. |", empty) });
      try {
        assert.deepEqual(await checkStatusWords({ root }), ["docs/guide/troubleshooting.md: USAGE doesn't say what happened"], empty);
      } finally {
        fs.rmSync(root, { recursive: true, force: true });
      }
    }
  });

  it("reads the guide's table in order", () => {
    assert.deepEqual(guideTable(GUIDE), [{ word: "USAGE", happened: "You typed it wrong.", next: "Run help." }, { word: "INTERNAL", happened: "A bug.", next: "Report it." }]);
    assert.deepEqual(guideTable("# none\n"), []);
  });

  it("passes on this tree: every launcher die() says a word, and the guide's table is statusWords.mjs's", async () => {
    assert.deepEqual(await checkStatusWords(), []);
  });
});
