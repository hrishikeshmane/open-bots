// The private-word scan (scripts/scan-private.mjs): made-up words in a throwaway repo and dev root.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

import { parseWordList } from "../scan-private.mjs";

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "scan-private.mjs");

describe("scan-private", () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-scan-private-"));
  after(() => fs.rmSync(base, { recursive: true, force: true }));
  let n = 0;
  /** A git repo with `files` added to the index, and a dev root whose list is `words` (null: none). */
  function fixture(files, words) {
    const root = path.join(base, String(n++));
    const repo = path.join(root, "repo");
    const dev = path.join(root, "dev");
    fs.mkdirSync(repo, { recursive: true });
    spawnSync("git", ["init", "-q"], { cwd: repo });
    for (const [name, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
      fs.writeFileSync(path.join(repo, name), text);
    }
    if (Object.keys(files).length > 0) spawnSync("git", ["add", "-A"], { cwd: repo });
    if (words !== null) {
      fs.mkdirSync(path.join(dev, "config"), { recursive: true });
      fs.writeFileSync(path.join(dev, "config", "private-words.txt"), words, { mode: 0o600 });
    }
    return { repo, dev };
  }
  const scan = ({ repo, dev }, env = {}, ...args) => {
    const result = spawnSync(process.execPath, [SCRIPT, "--repo", repo, ...args], { encoding: "utf8", env: { ...process.env, OPEN_BOTS_PRIVATE_SCAN: "", ...env, OPEN_BOTS_DEV_DIR: dev } });
    return { status: result.status, out: `${result.stdout}${result.stderr}` };
  };
  const WORDS = "# made-up terms\nzorblax\n\nquixfen widget\n";

  it("fails on a hit, naming file:line and the term, and never the rest of the list", () => {
    const result = scan(fixture({ "docs/a.md": "fine\nsee ZORBLAX here\n", "b.txt": "clean\n" }, WORDS));
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /PRIVATE_WORDS_FOUND/);
    assert.match(result.out, /docs\/a\.md:2: "zorblax"/);
    assert.doesNotMatch(result.out, /quixfen/i);
    assert.doesNotMatch(result.out, /b\.txt/);
  });

  it("passes a clean tree", () => {
    const result = scan(fixture({ "a.md": "nothing private\n" }, WORDS));
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /private-word scan: clean \(2 terms, 1 files\)/);
  });

  it("checks file names too", () => {
    const result = scan(fixture({ "notes/zorblax-plan.md": "ok\n" }, WORDS));
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /notes\/zorblax-plan\.md: "zorblax" \(in the path\)/);
  });

  it("skips loudly and passes without a list, so an outside contributor's check runs", () => {
    const where = fixture({ "a.md": "zorblax\n" }, null);
    const result = scan(where);
    assert.equal(result.status, 0, result.out);
    assert.match(result.out, /private-word scan SKIPPED: there is no private-word list at /);
    assert.ok(result.out.includes(path.join(where.dev, "config", "private-words.txt")), result.out);
  });

  it("fails with PRIVATE_WORDS_MISSING and the one-line fix for a release without a list, or an empty list", () => {
    for (const [words, args] of [[null, ["--release"]], ["# only comments\n\n", []], ["# only comments\n\n", ["--release"]]]) {
      const where = fixture({ "a.md": "x\n" }, words);
      const result = scan(where, {}, ...args);
      assert.equal(result.status, 1, result.out);
      assert.match(result.out, /PRIVATE_WORDS_MISSING/);
      assert.doesNotMatch(result.out, /SKIPPED/);
      assert.ok(result.out.includes(`put your terms in ${path.join(where.dev, "config", "private-words.txt")}, one per line`), result.out);
    }
  });

  it("skips vendor/ and untracked files", () => {
    const where = fixture({ "vendor/t/x.md": "zorblax\n", "a.md": "ok\n" }, WORDS);
    fs.writeFileSync(path.join(where.repo, "untracked.md"), "zorblax\n");
    const result = scan(where);
    assert.equal(result.status, 0, result.out);
  });

  it("whole-word and exact-case rules: /regex/flags lines", () => {
    const words = "/\\bzorb\\b/i\n/Quix/\n";
    assert.equal(scan(fixture({ "a.md": "zorbing quixotic\n" }, words)).status, 0);
    const hit = scan(fixture({ "a.md": "a Zorb.\n" }, words));
    assert.equal(hit.status, 1, hit.out);
    assert.match(hit.out, /a\.md:1: the rule on line 1 of the list/);
    assert.equal(scan(fixture({ "a.md": "Quix\n" }, words)).status, 1);
  });

  it("refuses a bad rule by line number, without printing it", () => {
    const result = scan(fixture({ "a.md": "x\n" }, "zorblax\n/(unclosed/\n"));
    assert.equal(result.status, 1, result.out);
    assert.match(result.out, /PRIVATE_WORDS_BAD_RULE/);
    assert.match(result.out, /line 2/);
    assert.doesNotMatch(result.out, /unclosed|zorblax/);
  });

  it("OPEN_BOTS_PRIVATE_SCAN=skip skips loudly, except for a release", () => {
    const where = fixture({ "a.md": "zorblax\n" }, null);
    const skipped = scan(where, { OPEN_BOTS_PRIVATE_SCAN: "skip" });
    assert.equal(skipped.status, 0, skipped.out);
    assert.match(skipped.out, /private-word scan SKIPPED \(OPEN_BOTS_PRIVATE_SCAN=skip\)/);
    const release = scan(where, { OPEN_BOTS_PRIVATE_SCAN: "skip" }, "--release");
    assert.equal(release.status, 1, release.out);
    assert.match(release.out, /PRIVATE_SCAN_SKIP_REFUSED/);
    const typo = scan(where, { OPEN_BOTS_PRIVATE_SCAN: "yes" });
    assert.equal(typo.status, 1, typo.out);
    assert.match(typo.out, /OPEN_BOTS_PRIVATE_SCAN takes only "skip"/);
  });

  it("parses the list: comments, blanks, plain terms and regexes", () => {
    const rules = parseWordList("# c\n  Zorb  \n\n/a\\.b/i\n");
    assert.equal(rules.length, 2);
    assert.ok(rules[0].test("xxzorbxx"));
    assert.ok(rules[1].test("A.B") && !rules[1].test("aXb"));
  });
});
