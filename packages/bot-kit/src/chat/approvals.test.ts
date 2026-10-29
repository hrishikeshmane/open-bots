import { describe, expect, it } from "vite-plus/test";

import { APPROVAL_REASON_MAX, approvalReason, folderRelativeTarget, shownApprovalTarget } from "./approvals.ts";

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
  it("masks a credential the reason quotes", () => {
    expect(approvalReason("Upload with token=abcdefgh12345678", "curl https://x.test", null)).toBe("Upload with [hidden: a credential]");
  });
  it("is plain, one block, without hidden characters, and capped", () => {
    expect(approvalReason("Tidy\n\n  up\u202e now", "ls", null)).toBe("Tidy up now");
    const long = approvalReason("why ".repeat(200), "ls", null)!;
    expect(Array.from(long)).toHaveLength(APPROVAL_REASON_MAX);
    expect(long.endsWith("…")).toBe(true);
  });
});

describe("an approval's target as the card shows it (research 29 #11)", () => {
  it("is whole, with credentials masked and counted, and paths left as they are", () => {
    const command = ["curl -s https://api.example.test/v1 \\", "  -H 'Authorization: Bearer abcdefghijklmnop0123456789' \\", "  -d @notes.json"].join("\n");
    const shown = shownApprovalTarget(command);
    expect(shown.hidden).toBe(1);
    expect(shown.text).toBe(command.replace("Bearer abcdefghijklmnop0123456789", "[hidden: a bearer token]"));
    expect(shown.text.split("\n")).toHaveLength(3);
    // A secret file's path is what the owner must see to say no.
    expect(shownApprovalTarget("cat ~/.ssh/id_rsa")).toEqual({ text: "cat ~/.ssh/id_rsa", hidden: 0 });
    const long = Array.from({ length: 40 }, (_, line) => `echo line ${line}`).join("\n");
    expect(shownApprovalTarget(long)).toEqual({ text: long, hidden: 0 });
  });
});

