import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { findCredentialPatterns, regexSources, SECRETS_MODULE } from "../check-secret-patterns.mjs";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-secret-patterns-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe("check-secret-patterns (one list of credential patterns: bot-kit secrets)", () => {
  it("flags a credential regex outside the secrets module, never a string, a comment, a test or the module", () => {
    const root = tree({
      "apps/openbots/src/a.mjs": [
        "const SLACK = /\\bxox[a-z]-[A-Za-z0-9-]+/g;", // 1: a copy of a Slack pattern
        'const hint = "a bot token starts with xoxb-";', // 2: copy, not a pattern
        "// /ghp_[A-Za-z0-9]{20}/ in a comment", // 3
        "if (/^\\d{5,15}:[A-Za-z0-9_-]{30,64}$/.test(token)) ok();", // 4: Telegram's shape
        "const re = new RegExp(`(?:api[_-]?key|token)\\\\s*=`);", // 5: built from a string
        "const half = width / 2 / scale;", // 6: division
        "const bearer = text.replace(/(\\bBearer\\s+)\\S+/u, x);", // 7
      ].join("\n"),
      "packages/bot-kit/src/b.ts": "export const ok = /\\bsk-ant-[A-Za-z0-9]{16,}/u; // secret-pattern-ok: a fixture's shape (why)\n",
      "packages/bot-kit/src/c.test.ts": "expect(x).toMatch(/xoxb-\\[redacted\\]/);\n",
      [SECRETS_MODULE]: "export const SLACK = /\\bxox[abeoprs]-[A-Za-z0-9-]{8,}/u;\n",
      "vendor/t3code/x.ts": "const k = /AKIA[0-9A-Z]{16}/;\n",
    });
    try {
      const found = findCredentialPatterns({ root }).map((entry) => `${entry.file}:${entry.line}`);
      assert.deepEqual(found.sort(), ["apps/openbots/src/a.mjs:1", "apps/openbots/src/a.mjs:4", "apps/openbots/src/a.mjs:5", "apps/openbots/src/a.mjs:7"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("reads regex literals, not divisions or strings", () => {
    assert.deepEqual(regexSources("const a = b / c; const d = /x+y/g;"), ["x+y"]);
    assert.deepEqual(regexSources('const s = "/xoxb-/";'), []);
    assert.deepEqual(regexSources("return /[/]xapp-/.test(v);"), ["[/]xapp-"]);
  });

  it("finds none in this tree: every mask and token check imports bot-kit secrets", () => {
    assert.deepEqual(findCredentialPatterns(), []);
  });
});
