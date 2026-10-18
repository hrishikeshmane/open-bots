import { describe, expect, it } from "vite-plus/test";

import { bundlePathProblem, classifyBundlePath, isHarnessPath } from "./files.ts";

describe("classifyBundlePath", () => {
  it("allows files under the bundle roots", () => {
    for (const path of ["skills/triage/SKILL.md", "skills/triage/scripts/sort.sh", "assets/avatar.png", "knowledge/rules.md"]) {
      expect(classifyBundlePath(path)).toBe("portable");
      expect(bundlePathProblem(path)).toBeUndefined();
    }
  });

  it("treats CLI harness files as harness at any depth and in any case", () => {
    for (const path of [
      "CLAUDE.md",
      "claude.md",
      "CLAUDE.local.md",
      ".mcp.json",
      ".MCP.json",
      ".claude/settings.json",
      ".Claude/settings.local.json",
      ".claude/skills/x/SKILL.md",
      ".codex/config.toml",
      ".agents/skills/x/SKILL.md",
      ".git/config",
      "skills/triage/CLAUDE.md",
      "skills/triage/AGENTS.md",
      "skills/triage/agents.override.md",
      "skills/triage/.claude/settings.json",
      "knowledge/.mcp.json",
    ]) {
      expect(classifyBundlePath(path), path).toBe("harness");
      expect(isHarnessPath(path), path).toBe(true);
      expect(bundlePathProblem(path), path).toMatch(/harness file/);
    }
  });

  it("keeps generated persona files, state, private memory and the spec out", () => {
    expect(classifyBundlePath("SOUL.md")).toBe("generated");
    expect(classifyBundlePath("AGENTS.md")).toBe("generated");
    expect(classifyBundlePath("IDENTITY.md")).toBe("generated");
    expect(classifyBundlePath("BOOTSTRAP.md")).toBe("generated");
    expect(classifyBundlePath(".openbots/state.json")).toBe("state");
    expect(classifyBundlePath(".openbots/audit/2026-10-14.jsonl")).toBe("state");
    expect(classifyBundlePath("USER.md")).toBe("private-memory");
    expect(classifyBundlePath("MEMORY.md")).toBe("private-memory");
    expect(classifyBundlePath("memory/2026-10-14.md")).toBe("private-memory");
    expect(classifyBundlePath("DREAMS.md")).toBe("private-memory");
    expect(classifyBundlePath("bot.json")).toBe("spec");
    expect(classifyBundlePath("bot.json.sig")).toBe("spec");
  });

  it("rejects other dotfiles (other CLIs' config, env files) and unknown roots", () => {
    for (const path of [".cursor/rules/x.mdc", ".vscode/settings.json", ".env", "skills/triage/.npmrc", "skills/x/.clawhub/origin.json"]) {
      expect(classifyBundlePath(path), path).toBe("hidden");
    }
    for (const path of ["README.md", "opencode.json", "scripts/run.sh", "bots/x/bot.json"]) {
      expect(classifyBundlePath(path), path).toBe("outside-roots");
    }
  });
});

describe("bundlePathProblem", () => {
  it("rejects absolute paths, traversal, empty segments and odd characters", () => {
    for (const path of ["/etc/passwd", "../x", "skills/../CLAUDE.md", "skills/./x", "skills//x", "skills/x/", "", "skills/x y.md", "skills/x\u202e.md"]) {
      expect(bundlePathProblem(path), JSON.stringify(path)).toBeDefined();
    }
    expect(bundlePathProblem(`skills/${"a".repeat(200)}`)).toMatch(/1-200/);
  });

  it("rejects names ending in '.' (Windows drops the dot) and roots not spelled in lowercase", () => {
    expect(bundlePathProblem("skills/s/claude.md.")).toMatch(/ending|end a file/);
    expect(bundlePathProblem("assets/logo.png.")).toMatch(/end a file/);
    expect(bundlePathProblem("Skills/s/SKILL.md")).toMatch(/lowercase/);
    expect(bundlePathProblem("ASSETS/a.png")).toMatch(/lowercase/);
  });

  it("knows Gemini's and other agents' instruction files", () => {
    for (const path of ["GEMINI.md", "skills/s/gemini.md", ".gemini/settings.json", "skills/s/.gemini/x", "skills/s/AGENT.md"]) {
      expect(classifyBundlePath(path), path).toBe("harness");
    }
  });

  it("never echoes a path it rejected for its characters", () => {
    expect(bundlePathProblem("skills/\u202eevil.md")).not.toContain("evil");
  });
});
