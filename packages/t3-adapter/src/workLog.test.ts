import { describe, expect, it } from "vite-plus/test";

import { summarizeWorkSteps, type WorkStepInput } from "./workLog.ts";

const step = (kind: string, extra: Partial<WorkStepInput> = {}): WorkStepInput => ({ id: `${kind}-${Math.random()}`, kind, label: kind, mono: null, failed: false, app: null, ...extra });

describe("summarizeWorkSteps", () => {
  it("says what consecutive steps did, in T3's words", () => {
    const result = summarizeWorkSteps([step("read"), step("read"), step("read"), step("command", { mono: "ls" }), step("command", { mono: "git status" })]);
    expect(result).toEqual({ summary: "Read 3 files and ran 2 commands", hasFailure: false });
  });

  it("counts changed files, and names a connector's app", () => {
    expect(summarizeWorkSteps([step("edit", { mono: "notes.md" }), step("edit", { mono: "notes.md" })]).summary).toBe("Changed 1 file");
    // One patch of two files (its line shows "USER.md +1"): both count (CP-06).
    expect(summarizeWorkSteps([step("command", { mono: "cat" }), step("edit", { mono: "USER.md +1", files: ["/b/USER.md", "/b/MEMORY.md"] })]).summary).toBe("Ran 1 command and changed 2 files");
    expect(summarizeWorkSteps([step("app", { app: { slug: "gmail", label: "Gmail" } }), step("app", { app: { slug: "gmail", label: "Gmail" } })]).summary).toBe("Used Gmail integration");
  });

  it("counts the Bot's own browser steps as the browser, never a web search", () => {
    expect(summarizeWorkSteps([step("browser", { label: "Went to news.test" }), step("browser", { label: "Took a screenshot" })]).summary).toBe("Used browser 2 times");
  });

  it("reports a failed step", () => {
    expect(summarizeWorkSteps([step("command", { mono: "make" }), step("command", { mono: "make test", failed: true })]).hasFailure).toBe(true);
  });

  it("reads thoughts alone as thinking", () => {
    expect(summarizeWorkSteps([step("thought"), step("thought")]).summary).toBe("Thought (×2)");
  });

  it("never counts a step the person declined as one that ran", () => {
    // `/script approval`: Allow once on the note, Deny on `rm -rf ./tmp/exports`.
    const notes = { slug: "notes", label: "Notes" };
    const allowed = step("app", { label: "Created a note", app: notes });
    const denied = step("command", { label: "Declined", mono: "rm -rf ./tmp/exports", declined: "declined" });
    expect(summarizeWorkSteps([allowed, denied])).toEqual({ summary: "Used Notes integration and declined a command", hasFailure: false });
    expect(summarizeWorkSteps([denied, { ...denied, id: "again" }]).summary).toBe("Declined 2 commands");
    // A Stop while it asked: it never ran either.
    expect(summarizeWorkSteps([step("read"), step("edit", { mono: "a.md", declined: "stopped" })]).summary).toBe("Read 1 file and didn't run an edit");
    expect(summarizeWorkSteps([step("read"), step("command", { mono: "ls" }), denied]).summary).toBe("Read 1 file and ran 1 command, and declined a command");
  });

  it("never counts a call the provider refused before it started as one that ran", () => {
    const refused = step("command", { label: "Couldn't run", mono: "touch", failed: true, declined: "refused" });
    expect(summarizeWorkSteps([step("read"), refused]).summary).toBe("Read 1 file and couldn't run a command");
    expect(summarizeWorkSteps([refused, { ...refused, id: "again" }]).summary).toBe("Couldn't run 2 commands");
  });
});
