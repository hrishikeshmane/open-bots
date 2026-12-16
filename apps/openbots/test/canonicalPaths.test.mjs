// canonicalPath inside withCanonicalPaths (paths.mjs): one pass (the Bots settings ensure) asks the
// filesystem once per path, and never answers from an earlier pass.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { canonicalPath, withCanonicalPaths } from "../src/paths.mjs";
import { scratchDir } from "./scratch.mjs";

const root = fs.realpathSync(scratchDir("openbots-canonical-"));
after(() => fs.rmSync(root, { recursive: true, force: true }));

const cjsFs = createRequire(import.meta.url)("node:fs");
/** `run`'s result and the paths it asked fs.realpathSync for. */
function lookups(run) {
  const original = cjsFs.realpathSync;
  const asked = [];
  cjsFs.realpathSync = function counted(p, ...rest) {
    asked.push(String(p));
    return original.call(this, p, ...rest);
  };
  cjsFs.realpathSync.native = original.native;
  syncBuiltinESMExports();
  try {
    return { result: run(), asked };
  } finally {
    cjsFs.realpathSync = original;
    syncBuiltinESMExports();
  }
}

let n = 0;
/** Two real dirs and a link to the first: `{ a, b, link }`. */
function dirs() {
  const base = path.join(root, `c${(n += 1)}`);
  const a = path.join(base, "a");
  const b = path.join(base, "b");
  fs.mkdirSync(a, { recursive: true });
  fs.mkdirSync(b, { recursive: true });
  const link = path.join(base, "link");
  fs.symlinkSync(a, link);
  return { a, b, link };
}

describe("canonicalPath in one pass", () => {
  it("asks the filesystem once for a path named again in the pass, and once for each other path", () => {
    const { a, b, link } = dirs();
    const { result, asked } = lookups(() => withCanonicalPaths(() => [canonicalPath(link), canonicalPath(`${link}/`), canonicalPath(link), canonicalPath(b), canonicalPath(b)]));
    // Each path keeps its own answer (a memo that dropped the path from its key would answer b with a).
    assert.deepEqual(result, [a, a, a, b, b]);
    assert.equal(asked.length, 2, `asked: ${asked.join(", ")}`);
  });

  it("answers a missing path's tail from its first lookup too", () => {
    const { a, link } = dirs();
    const { result, asked } = lookups(() => withCanonicalPaths(() => [canonicalPath(path.join(link, "x", "y")), canonicalPath(path.join(link, "x", "y"))]));
    assert.deepEqual(result, [path.join(a, "x", "y"), path.join(a, "x", "y")]);
    assert.equal(asked.length, 3, "y, x, then the link: once");
  });

  it("never answers from an earlier pass, nor outside one", () => {
    const { a, b, link } = dirs();
    assert.equal(withCanonicalPaths(() => canonicalPath(link)), a);
    fs.unlinkSync(link);
    fs.symlinkSync(b, link);
    assert.equal(withCanonicalPaths(() => canonicalPath(link)), b, "the next pass sees the link moved");
    fs.unlinkSync(link);
    fs.symlinkSync(a, link);
    assert.equal(canonicalPath(link), a, "outside a pass every call looks");
    const { asked } = lookups(() => [canonicalPath(link), canonicalPath(link)]);
    assert.equal(asked.length, 2);
  });

  it("a pass inside a pass shares it, and the answers go when the outer one ends", () => {
    const { a, b, link } = dirs();
    withCanonicalPaths(() => {
      assert.equal(canonicalPath(link), a);
      fs.unlinkSync(link);
      fs.symlinkSync(b, link);
      assert.equal(withCanonicalPaths(() => canonicalPath(link)), a, "inner: the pass's first answer");
      assert.equal(canonicalPath(link), a, "still the outer pass");
    });
    assert.equal(canonicalPath(link), b);
  });

  it("refuses work that is not synchronous, and keeps no answers after it", () => {
    const { a, b, link } = dirs();
    assert.throws(() => withCanonicalPaths(() => (canonicalPath(link), Promise.resolve())), /synchronous/);
    fs.unlinkSync(link);
    fs.symlinkSync(b, link);
    assert.equal(canonicalPath(link), b);
    assert.notEqual(a, b);
  });
});
