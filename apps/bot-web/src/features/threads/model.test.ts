import { describe, expect, it } from "vite-plus/test";

import { groupThreadsByProject } from "./model";

describe("groupThreadsByProject", () => {
  it("groups threads under projects, newest first", () => {
    const shell = {
      projects: [
        { id: "p2", title: "Zeta", workspaceRoot: "/z" },
        { id: "p1", title: "Alpha", workspaceRoot: "/a" },
      ],
      threads: [
        { id: "t1", projectId: "p1", title: "old", status: "idle", updatedAt: "2026-10-01T00:00:00.000Z", lastMessage: null },
        { id: "t2", projectId: "p1", title: "new", status: "running", updatedAt: "2026-10-02T00:00:00.000Z", lastMessage: { role: "assistant", text: "hi" } },
      ],
    } as never;
    const grouped = groupThreadsByProject(shell);
    expect(grouped.map((project) => project.title)).toEqual(["Alpha", "Zeta"]);
    expect(grouped[0]?.threads.map((thread) => thread.id)).toEqual(["t2", "t1"]);
    expect(grouped[0]?.threads[0]?.preview).toBe("hi");
  });

  it("lists no helper: it lives inside its parent's chat", () => {
    const shell = {
      projects: [{ id: "p1", title: "Alpha", workspaceRoot: "/a" }],
      threads: [
        { id: "t1", projectId: "p1", title: "parent", status: "idle", updatedAt: "2026-10-01T00:00:00.000Z", lastMessage: null, helperOf: null },
        { id: "t2", projectId: "p1", title: "helper", status: "running", updatedAt: "2026-10-02T00:00:00.000Z", lastMessage: null, helperOf: "t1" },
      ],
    } as never;
    expect(groupThreadsByProject(shell)[0]?.threads.map((thread) => thread.id)).toEqual(["t1"]);
  });
});
