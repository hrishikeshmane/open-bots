import { describe, expect, it } from "vite-plus/test";

import { fileLines } from "@open-bots/t3-adapter/policy";

import { APPROVAL_REASON_MAX, approvalReason, approvalRequestView, argumentLines, folderRelativeTarget, shownApprovalTarget } from "./approvals.ts";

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

describe("what a card shows is what the call does", () => {
  const folder = "/b/scout";
  const bidi = "\u202e", zero = "\u200b";
  const edit = (...paths: ReadonlyArray<string>) => ({ how: "native", tool: { kind: "file_change", paths, fileName: paths[0] } }) as never;

  it("a file name with a line break in it stays one line, and never reads as a file in the Bot's folder", () => {
    const file = `/etc/a\n${folder}/notes.md`;
    expect(fileLines([file])).toBe(`/etc/a⟦U+000A⟧${folder}/notes.md`);
    expect(fileLines(["a.md", "b\r\u2028\u0085.md"])).toBe("a.md\nb⟦U+000D⟧⟦U+2028⟧⟦U+0085⟧.md");
    expect(folderRelativeTarget(fileLines([file]), folder)).toBe(`/etc/a⟦U+000A⟧${folder}/notes.md`);
    expect(approvalRequestView({ requestKind: "file-change", prompt: null }, edit(file)).input).toBe(`/etc/a⟦U+000A⟧${folder}/notes.md`);
  });

  it("a path that climbs is never shortened: it may leave the folder again", () => {
    expect(folderRelativeTarget(`${folder}/notes/../../other/x.md`, folder)).toBe(`${folder}/notes/../../other/x.md`);
    expect(folderRelativeTarget(`${folder}/notes/..x.md`, folder)).toBe("notes/..x.md");
  });

  it("hidden and reordering characters are spelled out, in the target and in the full request", () => {
    expect(shownApprovalTarget(`cat n${bidi}dm.exe`).text).toBe("cat n⟦U+202E⟧dm.exe");
    expect(shownApprovalTarget(`cat AG${zero}ENTS.md`).text).toBe("cat AG⟦U+200B⟧ENTS.md");
    expect(approvalRequestView({ requestKind: "file-change", prompt: `x${bidi}y` }, edit(`/b/n${bidi}dm.exe`))).toMatchObject({ input: "/b/n⟦U+202E⟧dm.exe", prompt: "x⟦U+202E⟧y" });
  });

  it("a command spells out a carriage return and a space that isn't one; its lines and tabs stay", () => {
    expect(shownApprovalTarget("echo ok\rrm\u00a0x\u3000y\n\tls").text).toBe("echo ok⟦U+000D⟧rm⟦U+00A0⟧x⟦U+3000⟧y\n\tls");
    // An app's text is words: those spaces and the joiners of Persian or Hindi are its spelling.
    expect(shownApprovalTarget("caf\u00e9\u00a0! \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645", { prose: true }).text).toBe("caf\u00e9\u00a0! \u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645");
    expect(shownApprovalTarget(`p${zero}ay a\u200cb`, { prose: true }).text).toBe("p⟦U+200B⟧ay a⟦U+200C⟧b");
  });

  it("a delete or a payment names every argument, not the one the Bot chose to call `text`", () => {
    expect(argumentLines({ ids: ["n1", "n2"], text: "Only the old draft", limit: 0, none: null })).toBe("ids: n1, n2\ntext: Only the old draft\nlimit: 0");
    expect(argumentLines({})).toBeNull();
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

