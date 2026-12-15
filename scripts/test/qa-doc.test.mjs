// docs/dev/qa.md "Every script in `scripts/qa`" has one row for each file in scripts/qa and none for a
// file that is gone. Every top-level file counts, the suite's `*-e2e` scripts, the by-hand ones and
// the helpers alike: a helper's row says "used by other scripts", and a file with no row is one a
// contributor cannot find. The two folders (`stubs/`, `fixtures/`) are named in the section's
// opening lines. And every `scripts/qa/<file>` the contributor docs name anywhere still exists.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const QA_DIR = path.join(ROOT, "scripts", "qa");
const QA_DOC = "docs/dev/qa.md";
const HEADING = "## Every script in `scripts/qa`";

const entries = fs.readdirSync(QA_DIR, { withFileTypes: true });
const files = entries.filter((entry) => entry.isFile()).map((entry) => entry.name).sort();
const folders = entries.filter((entry) => entry.isDirectory()).map((entry) => entry.name).sort();
const doc = fs.readFileSync(path.join(ROOT, QA_DOC), "utf8");

/** The section's text, from its heading to the next `## `. */
function section() {
  const start = doc.indexOf(`${HEADING}\n`);
  assert.ok(start >= 0, `${QA_DOC} has the heading ${HEADING}`);
  const next = doc.indexOf("\n## ", start + HEADING.length);
  return doc.slice(start, next < 0 ? undefined : next);
}

/** The first column of each table row: `| \`name\` | …`. */
function rows() {
  return [...section().matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
}

describe(`${QA_DOC} lists every script in scripts/qa`, () => {
  it("the table has a row for every file in scripts/qa", () => {
    const listed = new Set(rows());
    const missing = files.filter((name) => !listed.has(name));
    assert.deepEqual(missing, [], `scripts/qa has files with no row in ${QA_DOC} "${HEADING.slice(3)}": ${missing.join(", ")}`);
  });

  it("the table has no row for a file that does not exist", () => {
    const gone = rows().filter((name) => !files.includes(name));
    assert.deepEqual(gone, [], `${QA_DOC} "${HEADING.slice(3)}" has rows for files scripts/qa does not have: ${gone.join(", ")}`);
  });

  it("the table names each file once", () => {
    const seen = new Set();
    const twice = rows().filter((name) => (seen.has(name) ? true : (seen.add(name), false)));
    assert.deepEqual(twice, [], `${QA_DOC} has more than one row for: ${twice.join(", ")}`);
  });

  it("the section names each folder of scripts/qa", () => {
    const text = section();
    const unnamed = folders.filter((name) => !text.includes(`\`${name}/\``));
    assert.deepEqual(unnamed, [], `${QA_DOC} "${HEADING.slice(3)}" does not name these folders of scripts/qa: ${unnamed.join(", ")}`);
  });
});

describe("every scripts/qa file the contributor docs name exists", () => {
  const docs = ["AGENTS.md", "CONTRIBUTING.md", ...fs.readdirSync(path.join(ROOT, "docs", "dev")).filter((name) => name.endsWith(".md")).map((name) => `docs/dev/${name}`)];
  for (const file of docs) {
    it(file, () => {
      const text = fs.readFileSync(path.join(ROOT, file), "utf8");
      const named = [...new Set([...text.matchAll(/scripts\/qa\/([A-Za-z0-9._-]+\.(?:mjs|cjs|ts|sh))/g)].map((match) => match[1]))];
      const gone = named.filter((name) => !files.includes(name));
      assert.deepEqual(gone, [], `${file} names scripts/qa files that do not exist: ${gone.join(", ")}`);
    });
  }
});
