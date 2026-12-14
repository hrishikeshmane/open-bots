import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { findLayerCycles, isTestFile } from "../check-layers.mjs";
import { findImportCycles } from "../lib/importCycles.mjs";

function cyclesIn(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-cycles-"));
  try {
    for (const [rel, content] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
      fs.writeFileSync(path.join(root, rel), content);
    }
    return findImportCycles({ root, isTestFile }).map((cycle) => cycle.loop.join(" -> "));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("findImportCycles", () => {
  it("finds a barrel whose sibling imports back from it, and a launcher loop through three files", () => {
    assert.deepEqual(
      cyclesIn({
        "packages/bot-kit/src/files/index.ts": 'export * from "./library.ts";\nexport function outFileRefs() {}\n',
        "packages/bot-kit/src/files/library.ts": 'import { outFileRefs } from "./index.ts";\n',
        "apps/openbots/src/control/bots.mjs": 'import { a } from "./folder.mjs";\n',
        "apps/openbots/src/control/folder.mjs": 'import { b } from "./seats.mjs";\n',
        "apps/openbots/src/control/seats.mjs": 'import { c } from "./bots.mjs";\n',
      }),
      ["apps/openbots/src/control/bots.mjs -> apps/openbots/src/control/folder.mjs -> apps/openbots/src/control/seats.mjs -> apps/openbots/src/control/bots.mjs", "packages/bot-kit/src/files/index.ts -> packages/bot-kit/src/files/library.ts -> packages/bot-kit/src/files/index.ts"],
    );
  });

  it("follows `~/` paths and package names to the file they load", () => {
    assert.deepEqual(
      cyclesIn({
        "apps/bot-web/src/features/a/Page.tsx": 'import { Detail } from "~/features/a/Detail";\n',
        "apps/bot-web/src/features/a/Detail.tsx": 'import { Page } from "./Page";\n',
        "packages/bot-kit/src/x/index.ts": 'import { y } from "@open-bots/bot-kit/y";\n',
        "packages/bot-kit/src/y/index.ts": 'import { x } from "../x/index.ts";\n',
      }).length,
      2,
    );
  });

  it("leaves out type-only imports, dynamic imports and tests", () => {
    assert.deepEqual(
      cyclesIn({
        "packages/bot-kit/src/a/index.ts": 'export * from "./b.ts";\nexport interface A {}\n',
        "packages/bot-kit/src/a/b.ts": 'import type { A } from "./index.ts";\nimport { type A as Same } from "./index.ts";\nexport type { A as Again } from "./index.ts";\n',
        "apps/openbots/src/one.mjs": 'import { two } from "./two.mjs";\n',
        "apps/openbots/src/two.mjs": 'const one = await import("./one.mjs");\n',
        "apps/bot-web/src/lib/x.ts": 'import { y } from "./x.test";\n',
        "apps/bot-web/src/lib/x.test.ts": 'import { x } from "./x";\n',
      }),
      [],
    );
  });

  it("counts an import with one value name, and a side-effect import, as runtime", () => {
    assert.equal(
      cyclesIn({
        "packages/bot-kit/src/a/index.ts": 'import "./b.ts";\n',
        "packages/bot-kit/src/a/b.ts": 'import { type A, value } from "./index.ts";\n',
      }).length,
      1,
    );
  });

  it("finds no cycle in this repo", () => {
    assert.deepEqual(findLayerCycles(), []);
  });
});
