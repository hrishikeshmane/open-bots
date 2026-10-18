import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { CANARY_ENTRIES, diffHomeCanary, plantHomeCanary, snapshotHomeCanary } from "../lib/homeCanary.mjs";

describe("the home canary (scripts/lib/homeCanary.mjs)", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "home-canary-test-"));
  after(() => fs.rmSync(root, { recursive: true, force: true }));

  it("plants every watched home entry, private", () => {
    const home = plantHomeCanary(path.join(root, "planted"));
    for (const entry of CANARY_ENTRIES) assert.ok(fs.existsSync(path.join(home, entry)), entry);
    assert.equal(fs.statSync(path.join(home, ".claude")).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(home, ".claude.json")).mode & 0o777, 0o600);
    const snapshot = snapshotHomeCanary(home);
    assert.ok(snapshot.has(path.join(".claude", "settings.json")));
    assert.ok(snapshot.has(path.join(".codex", "config.toml")));
    assert.equal(diffHomeCanary(snapshot, snapshotHomeCanary(home)).clean, true);
  });

  it("sees a new file, a rewrite with the same size, a chmod, a removal and a new sibling, and ignores the rest of $HOME", () => {
    const home = plantHomeCanary(path.join(root, "touched"));
    const before = snapshotHomeCanary(home);
    fs.writeFileSync(path.join(home, "unrelated.txt"), "x");
    fs.mkdirSync(path.join(home, ".config"));
    assert.equal(diffHomeCanary(before, snapshotHomeCanary(home)).clean, true);

    fs.writeFileSync(path.join(home, ".claude", "statsig.json"), "{}");
    const settings = path.join(home, ".codex", "config.toml");
    const same = fs.readFileSync(settings, "utf8").replace("canary", "CANARY");
    fs.writeFileSync(settings, same);
    fs.chmodSync(path.join(home, ".mcp.json"), 0o644);
    fs.rmSync(path.join(home, ".codex", "sessions", "2026", "10", "15", "rollout-canary.jsonl"));
    fs.writeFileSync(path.join(home, ".claude.json.backup"), "{}");
    const diff = diffHomeCanary(before, snapshotHomeCanary(home));
    assert.equal(diff.clean, false);
    assert.deepEqual(diff.created, [".claude.json.backup", path.join(".claude", "statsig.json")].sort());
    assert.ok(diff.changed.includes(path.join(".codex", "config.toml")));
    assert.ok(diff.changed.includes(".mcp.json"));
    // (The parent dir's mtime may not move within the kernel's coarse clock tick: the new file itself is what counts.)
    assert.deepEqual(diff.removed, [path.join(".codex", "sessions", "2026", "10", "15", "rollout-canary.jsonl")]);
  });
});
