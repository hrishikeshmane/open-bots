import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { after, describe, it } from "node:test";

import { claudeNativeResolution, nativeSettingNotes } from "../src/nativeHints.mjs";

const roots = [];
after(() => roots.forEach((root) => fs.rmSync(root, { recursive: true, force: true })));
const scratch = () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-native-hints-")));
  roots.push(root);
  return root;
};
const elf = (file) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "\x7fELF stand-in", { mode: 0o755 });
  return file;
};

describe("nativeSettingNotes (openbots status)", () => {
  it("says what is used in place of a stale setting, and names the setting when nothing was found", () => {
    const root = scratch();
    const tools = path.join(root, ".tools", "tools");
    elf(path.join(tools, "codex", "0.166.0", "codex"));
    elf(path.join(tools, "claude-code", "2.1.320", "claude"));
    const env = {
      PATH: path.join(root, "empty-bin"),
      OPEN_BOTS_CODEX_NATIVE: path.join(tools, "codex", "0.165.0", "codex"),
      OPEN_BOTS_CLAUDE_NATIVE: path.join(tools, "claude-code", "2.1.312", "claude"),
    };
    assert.deepEqual(nativeSettingNotes(env, { home: root }), [
      { setting: "OPEN_BOTS_CODEX_NATIVE", text: "Codex: using 0.166.0 (the configured 0.165.0 is gone)", found: true },
      { setting: "OPEN_BOTS_CLAUDE_NATIVE", text: "Claude: using 2.1.320 (the configured 2.1.312 is gone)", found: true },
    ]);
    fs.rmSync(path.join(tools, "codex"), { recursive: true });
    const [codex] = nativeSettingNotes(env, { home: root });
    assert.equal(codex.found, false);
    assert.equal(codex.text, `Codex: OPEN_BOTS_CODEX_NATIVE names ${env.OPEN_BOTS_CODEX_NATIVE}, which is gone, and no other Codex binary was found: point OPEN_BOTS_CODEX_NATIVE at the one installed now`);
    // Settings that run, or none: nothing said.
    assert.deepEqual(nativeSettingNotes({ PATH: env.PATH, OPEN_BOTS_CLAUDE_NATIVE: path.join(tools, "claude-code", "2.1.320", "claude") }, { home: root }), []);
    assert.deepEqual(nativeSettingNotes({ PATH: env.PATH }, { home: root }), []);
  });

  it("Claude: past the layout, Claude's own installer's newest version (never one not named as Claude's)", () => {
    const root = scratch();
    const versions = path.join(root, ".local", "share", "claude", "versions");
    elf(path.join(versions, "2.1.9"));
    const newest = elf(path.join(versions, "2.1.10"));
    elf(path.join(versions, "2.1.11.bak"));
    const resolution = claudeNativeResolution({ PATH: "", OPEN_BOTS_CLAUDE_NATIVE: path.join(root, "gone", "claude") }, { home: root, pathValue: "" });
    assert.deepEqual([resolution.path, resolution.source], [newest, "fallback"]);
  });
});
