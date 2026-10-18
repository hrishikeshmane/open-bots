import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { afterEach, describe, expect, it } from "vite-plus/test";

import { instructionsReply, loadSessionInstructions } from "./instructions.ts";
import { parseScenario } from "./scenarios.ts";
import { selectScript } from "./script/select.ts";
import { SessionRegistry } from "./sessions.ts";

const dirs: Array<string> = [];
const folder = (files: Record<string, string>) => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "fake-agent-instructions-"));
  dirs.push(dir);
  for (const [name, contents] of Object.entries(files)) NodeFS.writeFileSync(NodePath.join(dir, name), contents);
  return dir;
};
afterEach(() => {
  for (const dir of dirs.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
});
const at = () => "2026-10-15T18:00:00.000Z";

describe("session instructions (what a real agent reads when a session starts)", () => {
  it("reads CLAUDE.md and the files it imports, and theirs, never outside the folder", () => {
    const cwd = folder({
      "CLAUDE.md": "<!-- generated -->\n@AGENTS.md\n@SOUL.md\n@MEMORY.md\n@../outside.md\n",
      "AGENTS.md": "# RC Main\n\n## Operating rules\n\n- Be brief. Mail me\\@example.com, not a\\@x.md import.\n",
      "SOUL.md": "Calm.",
    });
    NodeFS.mkdirSync(NodePath.join(cwd, "memory"));
    NodeFS.writeFileSync(NodePath.join(cwd, "MEMORY.md"), "# Memory\n- See @memory/trips.md.\n");
    // A note's import is relative to the note, as Claude resolves it.
    NodeFS.writeFileSync(NodePath.join(cwd, "memory", "trips.md"), "Lisbon in May. @lisbon.md");
    NodeFS.writeFileSync(NodePath.join(cwd, "memory", "lisbon.md"), "Alfama.");
    const loaded = loadSessionInstructions(cwd, at);
    expect(loaded.files.map((file) => [file.path, file.contents === null])).toEqual([
      ["CLAUDE.md", false],
      ["AGENTS.md", false],
      ["SOUL.md", false],
      ["MEMORY.md", false],
      ["memory/trips.md", false],
      ["memory/lisbon.md", false],
    ]);
  });

  it("reads AGENTS.md alone without a CLAUDE.md (Codex), and nothing in an empty folder", () => {
    expect(loadSessionInstructions(folder({ "AGENTS.md": "- Rule" }), at).files).toEqual([{ path: "AGENTS.md", contents: "- Rule" }]);
    expect(loadSessionInstructions(folder({}), at).files).toEqual([]);
  });

  it("keeps what it read when the session started, even after the files change", () => {
    const cwd = folder({ "CLAUDE.md": "@AGENTS.md\n", "AGENTS.md": "- Be brief.\n" });
    const registry = new SessionRegistry(undefined, (dir) => loadSessionInstructions(dir, at));
    const old = registry.create(cwd);
    NodeFS.writeFileSync(NodePath.join(cwd, "AGENTS.md"), "- Be brief.\n- End every reply with the word: Cheers.\n");
    expect(instructionsReply(old.instructions, old.token)).not.toContain("Cheers");
    // A new session (T3 detached the old one) reads the new text.
    const fresh = registry.create(cwd);
    expect(instructionsReply(fresh.instructions, fresh.token)).toContain("- End every reply with the word: Cheers.");
  });

  it("/persona replies with them through the engine's say step", () => {
    expect(parseScenario("/persona")).toEqual({ kind: "persona" });
    const selection = selectScript("/persona", { dirs: [], personaReply: () => "loaded: AGENTS.md" });
    expect(selection.name).toBe("persona");
    expect(selection.ops).toEqual([{ op: "say", text: "loaded: AGENTS.md", chunkMs: 0 }]);
    expect(instructionsReply(null, "abcd1234")).toContain("loaded no instruction files");
  });
});
