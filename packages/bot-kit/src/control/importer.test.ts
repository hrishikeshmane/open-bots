import { describe, it } from "vite-plus/test";

import { checkDecodeCase, type DecodeCase, without } from "./decode.fixtures.ts";

const item = { key: "claude-code:agent:a", tool: "claude-code", kind: "agent", path: "~/.claude/agents/a.md", hash: "h", name: "Reviewer", description: "d", secretKinds: [], meta: { model: "sonnet", dropped: ["tools"] } };
const scan = { scanVersion: 1, tools: [{ tool: "claude-code", found: true }, { tool: "codex", found: false }], items: [item], unread: [{ tool: "codex", path: "~/.codex/auth.json", reason: "secret-place" }] };
const note = { kind: "note", key: "k", hash: "h", slug: "scout", path: "memory/imported.md", integrity: "sha256:x", line: "- imported", items: [{ key: "k", hash: "h" }] };
const ledger = { version: 1, runs: [{ id: "run-1", at: "2026-12-14T00:00:00Z", made: [{ kind: "bot", key: "k", hash: "h", slug: "reviewer" }, note] }] };
const run = { id: "run-1", at: "2026-12-14T00:00:00Z", made: [] };

const cases: ReadonlyArray<DecodeCase> = [
  { route: "POST /v1/import/scan", run: (c) => c.importer.scan(), good: scan, bad: [without(scan, "unread"), { ...scan, items: [{ ...item, kind: "plugin" }] }, { ...scan, items: [without(item, "meta")] }, { ...scan, unread: [{ tool: "codex", path: "p", reason: "hidden" }] }] },
  { route: "GET /v1/import/ledger", run: (c) => c.importer.ledger(), good: ledger, bad: [{ version: 1 }, { version: 1, runs: [{ ...run, made: [{ kind: "note", key: "k" }] }] }] },
  { route: "POST /v1/import/runs", run: (c) => c.importer.record(run), good: ledger, bad: [{ version: 2, runs: [] }] },
  { route: "DELETE /v1/import/runs/:run", run: (c) => c.importer.forget("run-1"), good: { version: 1, runs: [] }, bad: [{ version: 1, runs: [without(run, "at")] }] },
  { route: "DELETE /v1/import/runs/:run/made", run: (c) => c.importer.forgetMade("run-1", ["k"]), good: ledger, bad: [{ runs: [] }] },
  { route: "POST /v1/import/notes", run: (c) => c.importer.writeNote({ slug: "scout", path: "memory/a.md", contents: "x", line: "- a" }), good: { path: "memory/a.md", integrity: "sha256:x" }, bad: [{ path: "memory/a.md" }] },
  { route: "POST /v1/import/notes/remove", run: (c) => c.importer.removeNote({ slug: "scout", path: "memory/a.md", integrity: "sha256:x", line: "- a" }), good: { removed: false, reason: "changed" }, bad: [{ removed: false, reason: "gone" }, {}] },
];

describe("Bring in: every answer decoded", () => {
  for (const c of cases) it(c.route, () => checkDecodeCase(c));
});
