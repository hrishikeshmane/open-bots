import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { findT3ImportViolations } from "../check-t3-imports.mjs";

// Built at runtime so this file does not trip the check it tests.
const T3 = ["@t3", "tools"].join("");

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-t3-imports-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe("findT3ImportViolations", () => {
  it("flags every import form outside the adapter", () => {
    const root = tree({
      "apps/bot-web/src/a.ts": `import { x } from "${T3}/client-runtime/state/shell";\n`,
      "apps/bot-web/src/b.tsx": `import type { EnvironmentId } from "${T3}/contracts";\n`,
      "packages/bot-kit/src/c.ts": `export { ThreadId } from "${T3}/contracts";\n`,
      "packages/bot-ui/src/d.ts": `import "${T3}/shared/side-effect";\nconst m = await import("${T3}/shared/remote");\n`,
      "scripts/e.mjs": `const c = require("${T3}/contracts");\n`,
      "packages/fake-agent/package.json": JSON.stringify({ dependencies: { [`${T3}/contracts`]: "workspace:*" } }),
    });
    try {
      const found = findT3ImportViolations({ root }).map((v) => `${v.file}:${v.specifier}`).sort();
      assert.deepEqual(found, [
        "apps/bot-web/src/a.ts:@t3tools/client-runtime/state/shell",
        "apps/bot-web/src/b.tsx:@t3tools/contracts",
        "packages/bot-kit/src/c.ts:@t3tools/contracts",
        "packages/bot-ui/src/d.ts:@t3tools/shared/remote",
        "packages/bot-ui/src/d.ts:@t3tools/shared/side-effect",
        "packages/fake-agent/package.json:dependencies.@t3tools/contracts",
        "scripts/e.mjs:@t3tools/contracts",
      ]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("sees through comments and flags paths into vendor/t3code", () => {
    const vendorPath = ["..", "..", "..", "vendor", ["t3", "code"].join("")].join("/");
    const root = tree({
      "apps/bot-web/src/c1.ts": `import /* sneaky */ { x } from /* again */ "${T3}/contracts";\n`,
      "apps/bot-web/src/c2.ts": `const m = await import(/* chunk */ "${T3}/shared/remote");\n`,
      "apps/bot-web/src/c3.ts": `import { y } from "${vendorPath}/packages/contracts/src/index.ts";\n`,
      "packages/bot-kit/src/c4.ts": `export * from "/abs/repo/${["vendor", "t3code"].join("/")}/packages/shared/src/semver.ts";\n`,
      "scripts/c5.mjs": `const c = require(\n  // why not\n  "${T3}/contracts");\n`,
      "apps/bot-web/src/ok2.ts": `import { z } from "./vendor-helpers";\n`,
    });
    try {
      const found = findT3ImportViolations({ root }).map((v) => v.file).sort();
      assert.deepEqual(found, ["apps/bot-web/src/c1.ts", "apps/bot-web/src/c2.ts", "apps/bot-web/src/c3.ts", "packages/bot-kit/src/c4.ts", "scripts/c5.mjs"]);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("allows the adapter and ignores mentions that are not imports", () => {
    const root = tree({
      "packages/t3-adapter/src/runtime.ts": `import { Connection } from "${T3}/client-runtime/connection";\n`,
      "packages/t3-adapter/package.json": JSON.stringify({ dependencies: { [`${T3}/contracts`]: "workspace:*" } }),
      "scripts/overlay.mjs": `const FILTERS = ["--filter=${T3}/monorepo"];\nconst prefix = "${T3}/shared/";\n`,
      "apps/bot-web/src/ok.ts": `// Types come from ${T3}/contracts via the adapter.\nimport { t3 } from "@open-bots/t3-adapter";\n`,
    });
    try {
      assert.deepEqual(findT3ImportViolations({ root }), []);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("finds nothing in this repo", () => {
    assert.deepEqual(findT3ImportViolations(), []);
  });
});
