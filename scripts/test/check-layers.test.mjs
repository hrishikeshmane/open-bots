import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, it } from "node:test";

import { findLayerViolations, targetOf } from "../check-layers.mjs";

function tree(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-layers-"));
  for (const [rel, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), content);
  }
  return root;
}

function breaks(files, knownBreaks = []) {
  const root = tree(files);
  try {
    const { violations, stale } = findLayerViolations({ root, knownBreaks });
    return { found: violations.map((v) => `${v.rule} ${v.file} ${v.specifier}`).sort(), stale };
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
}

describe("findLayerViolations", () => {
  it("flags each rule's break, type-only imports included", () => {
    const { found } = breaks({
      "packages/bot-kit/src/a/index.ts": 'import { useState } from "react";\nimport * as fs from "node:fs";\nimport type { X } from "@open-bots/bot-ui/components/button";\nimport { t3 } from "@open-bots/t3-adapter";\n',
      "packages/bot-kit/src/b/index.ts": 'export { y } from "../../../../apps/bot-web/src/lib/y";\n',
      "packages/bot-ui/src/chat/Row.tsx": 'import { t3 } from "@open-bots/t3-adapter";\n',
      "packages/t3-adapter/src/thread.ts": 'import { feed } from "../../bot-kit/src/chat/feed.ts";\n',
      "apps/openbots/src/x.mjs": 'const kit = await import("../../../packages/bot-kit/src/limits/index.ts");\nimport { y } from "@open-bots/bot-kit/limits";\n',
      "apps/desktop/src/main.mjs": 'import { install } from "../../openbots/src/install.mjs";\n',
      "apps/bot-mobile/src/App.tsx": 'import { Button } from "@open-bots/bot-ui/components/button";\n',
      "apps/bot-web/src/features/chat/ChatView.tsx": 'import { router } from "../../app/router";\n',
      "apps/bot-web/src/lib/thing.ts": 'import type { Claim } from "~/features/chat/claims";\n',
      "packages/t3-adapter/src/runtime.ts": 'import { WebSocket } from "ws";\nimport { webSocketOver } from "./checkedTransport.ts";\n',
      "apps/bot-web/src/connection/client.ts": 'import { withT3Script } from "@open-bots/t3-adapter/script";\n',
    });
    assert.deepEqual(found, [
      "adapter-at-the-bottom packages/t3-adapter/src/thread.ts ../../bot-kit/src/chat/feed.ts",
      "bot-kit-pure packages/bot-kit/src/a/index.ts @open-bots/bot-ui/components/button",
      "bot-kit-pure packages/bot-kit/src/a/index.ts @open-bots/t3-adapter",
      "bot-kit-pure packages/bot-kit/src/a/index.ts node:fs",
      "bot-kit-pure packages/bot-kit/src/a/index.ts react",
      "bot-ui-no-server packages/bot-ui/src/chat/Row.tsx @open-bots/t3-adapter",
      "desktop-self-contained apps/desktop/src/main.mjs ../../openbots/src/install.mjs",
      "features-never-import-the-router apps/bot-web/src/features/chat/ChatView.tsx ../../app/router",
      "launcher-self-contained apps/openbots/src/x.mjs ../../../packages/bot-kit/src/limits/index.ts",
      "launcher-self-contained apps/openbots/src/x.mjs @open-bots/bot-kit/limits",
      "packages-below-apps packages/bot-kit/src/b/index.ts ../../../../apps/bot-web/src/lib/y",
      "web-and-phone-apart apps/bot-mobile/src/App.tsx @open-bots/bot-ui/components/button",
      "web-lib-below-features apps/bot-web/src/lib/thing.ts ~/features/chat/claims",
      "websocket-client-on-node-only apps/bot-web/src/connection/client.ts @open-bots/t3-adapter/script",
      "websocket-client-on-node-only packages/t3-adapter/src/runtime.ts ./checkedTransport.ts",
      "websocket-client-on-node-only packages/t3-adapter/src/runtime.ts ws",
    ]);
  });

  it("allows what the layers are for, and lets tests reach up where the rule says so", () => {
    const { found } = breaks({
      "packages/bot-kit/src/a/index.ts": 'import type { BotSpec } from "@open-bots/t3-adapter/types";\nimport { parsePolicy } from "@open-bots/t3-adapter/policy";\nimport * as Effect from "effect/Effect";\n',
      "packages/bot-kit/src/a/a.test.ts": 'import * as fs from "node:fs";\nimport { fixture } from "@open-bots/t3-adapter/fixtures";\n',
      "packages/bot-ui/src/chat/Row.tsx": 'import { qr } from "@open-bots/t3-adapter/shared/qrCode";\nimport { clock } from "@open-bots/t3-adapter/client-runtime/clock";\nimport type { ChatItem } from "@open-bots/t3-adapter/types";\nimport { useState } from "react";\n',
      "packages/t3-adapter/src/checkedTransport.ts": 'import { WebSocket } from "ws";\n',
      "packages/t3-adapter/src/script.ts": 'import { requestOver } from "./checkedTransport.ts";\n',
      "packages/t3-adapter/src/parity.test.ts": 'import { week } from "../../bot-kit/src/routines/week.ts";\n',
      "apps/openbots/src/x.mjs": 'import * as fs from "node:fs";\nimport { y } from "./y.mjs";\n',
      "apps/openbots/test/x.test.mjs": 'import { kit } from "../../../packages/bot-kit/src/limits/index.ts";\n',
      "apps/bot-web/src/features/chat/ChatView.tsx": 'import { Button } from "@open-bots/bot-ui/components/button";\nimport { roster } from "~/features/roster/useRoster";\nimport { t3 } from "~/connection/client";\n',
      "apps/bot-web/src/lib/thing.ts": 'import { t3 } from "~/connection/client";\n',
    });
    assert.deepEqual(found, []);
  });

  it("ignores mentions that are not imports", () => {
    const { found } = breaks({
      "packages/bot-kit/src/a/index.ts": '// bot-kit never imports "react"; it is pure.\nexport const note = "use node:fs in the launcher";\n',
    });
    assert.deepEqual(found, []);
  });

  it("a known break is excused, and an entry that no longer matches is reported", () => {
    const files = { "apps/bot-web/src/lib/thing.ts": 'import { h } from "../features/connection/health";\n' };
    const entry = { rule: "web-lib-below-features", file: "apps/bot-web/src/lib/thing.ts", specifier: "../features/connection/health", why: "test" };
    assert.deepEqual(breaks(files, [entry]), { found: [], stale: [] });
    const gone = { ...entry, file: "apps/bot-web/src/lib/gone.ts" };
    const result = breaks(files, [gone]);
    assert.equal(result.found.length, 1);
    assert.deepEqual(result.stale, [gone]);
  });

  it("finds nothing in this repo", () => {
    assert.deepEqual(findLayerViolations(), { violations: [], stale: [] });
  });
});

describe("targetOf", () => {
  it("names the package a path reaches", () => {
    assert.deepEqual(targetOf("../../bot-kit/src/chat/feed.ts", "packages/t3-adapter/src/x.test.ts"), { package: "@open-bots/bot-kit", subpath: "chat/feed", path: "packages/bot-kit/src/chat/feed.ts" });
    assert.deepEqual(targetOf("~/features/chat/x", "apps/bot-web/src/lib/y.ts"), { package: "@open-bots/bot-web", subpath: "features/chat/x", path: "apps/bot-web/src/features/chat/x" });
    assert.deepEqual(targetOf("@open-bots/t3-adapter/shared/qrCode", "packages/bot-ui/src/a.tsx"), { package: "@open-bots/t3-adapter", subpath: "shared/qrCode", path: "packages/t3-adapter/" });
    assert.deepEqual(targetOf("react-dom/client", "apps/bot-web/src/main.tsx"), { package: "react-dom", subpath: "client", path: null });
    assert.deepEqual(targetOf("node:fs/promises", "apps/openbots/src/a.mjs"), { package: "node:fs", subpath: null, path: null });
  });
});
