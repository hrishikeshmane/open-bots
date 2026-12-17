// What bot-web's first load fetches and runs (scripts/lib/entryImports.mjs): the Bot panel is
// closed until a person opens it, so its code is a chunk of its own (features/details/lazyPanel.tsx)
// and the entry never loads it. Its files were 400 kB of the 4.5 MB entry; a static import of any
// of them from a file the entry loads brings them all back.
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";

import { chainTo, loadTimeImports } from "../lib/entryImports.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const ENTRY = "apps/bot-web/src/main.tsx";

/** The panel's files: each one pulls in the editors, routines and computer views behind it. */
const PANEL_ONLY = [
  "apps/bot-web/src/features/details/BotPanel.tsx",
  "apps/bot-web/src/features/details/mounts.tsx",
  "apps/bot-web/src/features/details/panelPages.tsx",
  "apps/bot-web/src/features/details/RoutinesSection.tsx",
  "apps/bot-web/src/features/bots/EditBotPage.tsx",
];

function treeOf(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-entry-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

describe("bot-web's entry", () => {
  it("does not load the Bot panel's code", () => {
    const imports = loadTimeImports(repo, ENTRY);
    const loaded = PANEL_ONLY.map((file) => chainTo(imports, file)).filter((chain) => chain !== null);
    assert.deepEqual(loaded, [], `the entry loads the Bot panel's code again (make the import dynamic, through features/details/lazyPanel.tsx):\n${loaded.join("\n")}`);
  });

  it("reads the real app: the feature registry's glob, the panel's light parts and the chat page's loader", () => {
    const imports = loadTimeImports(repo, ENTRY);
    for (const file of ["apps/bot-web/src/features/index.ts", "apps/bot-web/src/features/details/register.tsx", "apps/bot-web/src/features/details/lazyPanel.tsx", "apps/bot-web/src/features/details/panelOpener.tsx", "apps/bot-web/src/app/shell/DetailsPane.tsx"]) {
      assert.ok(imports.has(file), `${file} should be loaded by the entry`);
    }
    assert.ok(imports.size > 300, `only ${imports.size} files: the reader stopped early`);
  });

  it("follows static imports, re-exports, `~/` paths and eager globs, and leaves out dynamic and type-only imports", () => {
    const root = treeOf({
      "apps/bot-web/src/main.tsx": 'import { App } from "./App";\nimport type { T } from "./typesOnly";\nconst later = () => import("./Later");\n',
      "apps/bot-web/src/App.tsx": 'export { feature } from "~/features";\n',
      "apps/bot-web/src/features/index.ts": 'const modules = import.meta.glob<{ default: unknown }>("./*/register.{ts,tsx}", { eager: true });\n',
      "apps/bot-web/src/features/a/register.tsx": 'import { Heavy } from "./Heavy";\n',
      "apps/bot-web/src/features/a/Heavy.tsx": "export const Heavy = 1;\n",
      "apps/bot-web/src/features/b/register.ts": "export default {};\n",
      "apps/bot-web/src/typesOnly.ts": "export type T = 1;\n",
      "apps/bot-web/src/Later.tsx": 'import "./LaterDep";\n',
      "apps/bot-web/src/LaterDep.ts": "export {};\n",
    });
    try {
      const imports = loadTimeImports(root, ENTRY);
      assert.deepEqual([...imports.keys()].map((file) => file.replace("apps/bot-web/src/", "")).sort(), ["App.tsx", "features/a/Heavy.tsx", "features/a/register.tsx", "features/b/register.ts", "features/index.ts", "main.tsx"]);
      assert.equal(chainTo(imports, "apps/bot-web/src/features/a/Heavy.tsx"), "apps/bot-web/src/main.tsx -> apps/bot-web/src/App.tsx -> apps/bot-web/src/features/index.ts -> apps/bot-web/src/features/a/register.tsx -> apps/bot-web/src/features/a/Heavy.tsx");
      assert.equal(chainTo(imports, "apps/bot-web/src/Later.tsx"), null);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a glob shape it cannot read, rather than reading nothing", () => {
    const root = treeOf({ "apps/bot-web/src/main.tsx": 'const all = import.meta.glob("./**/*.tsx", { eager: true });\n' });
    try {
      assert.throws(() => loadTimeImports(root, ENTRY), /eager glob this reader does not know/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
