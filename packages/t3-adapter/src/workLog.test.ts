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
});
