import { describe, expect, it } from "vite-plus/test";

import { APPROVAL_REASON_MAX, approvalReason, folderRelativeTarget } from "./approvals.ts";

describe("an approval's target, relative to the Bot's folder", () => {
  const folder = "/home/me/.openbots/projects/scout";
  it("drops the folder from the paths inside it, line by line", () => {
    expect(folderRelativeTarget(`${folder}/MEMORY.md`, folder)).toBe("MEMORY.md");
    expect(folderRelativeTarget(`${folder}/notes/a.md\n${folder}/notes/b.md`, `${folder}/`)).toBe("notes/a.md\nnotes/b.md");
  });
  it("keeps every other path whole: outside the folder, a sibling sharing its prefix, the folder itself", () => {
    expect(folderRelativeTarget("/etc/hosts", folder)).toBe("/etc/hosts");
    expect(folderRelativeTarget(`${folder}-notes/x.md`, folder)).toBe(`${folder}-notes/x.md`);
    expect(folderRelativeTarget(`${folder}/`, folder)).toBe(`${folder}/`);
    expect(folderRelativeTarget(`${folder}/x.md`, null)).toBe(`${folder}/x.md`);
  });
});

describe("an approval's reason (T3's prompt: the Bot's description, never proof of what runs)", () => {
  it("is the prompt when it says more than the target", () => {
    expect(approvalReason("Clean up the old drafts", "rm -rf drafts/old", null)).toBe("Clean up the old drafts");
  });
  it("is null when absent, a placeholder, or a repeat of the target or tool (T3's `Bash: <command>` summary)", () => {
    expect(approvalReason(null, "ls", null)).toBeNull();
    expect(approvalReason("  ", "ls", null)).toBeNull();
    expect(approvalReason("Ran command", "ls", null)).toBeNull();
    expect(approvalReason("rm -rf drafts/old", "rm -rf drafts/old", null)).toBeNull();
    expect(approvalReason("Bash: rm -rf drafts/old", "rm -rf drafts/old", null)).toBeNull();
    expect(approvalReason(`Bash: ${"x".repeat(400)}...`, "x".repeat(900), null)).toBeNull();
    expect(approvalReason("Write: /b/notes/today.md", "/b/notes/today.md", null)).toBeNull();
    expect(approvalReason('mcp__x__y: {"a":1}', null, "mcp__x__y")).toBeNull();
    expect(approvalReason("mcp__x__y", null, "mcp__x__y")).toBeNull();
  });
  it("is plain, one block, without hidden characters, and capped", () => {
    expect(approvalReason("Tidy\n\n  up\u202e now", "ls", null)).toBe("Tidy up now");
    const long = approvalReason("why ".repeat(200), "ls", null)!;
    expect(Array.from(long)).toHaveLength(APPROVAL_REASON_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});
