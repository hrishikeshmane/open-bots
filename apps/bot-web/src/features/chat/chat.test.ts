import { describe, expect, it } from "vite-plus/test";

import { queueWindow, QUEUE_COLLAPSE_AFTER, QUEUE_VISIBLE } from "./queueWindow";
import { rowSpacing } from "./spacing";
import { findBotProject, findHomeThread, identityFromBotJson } from "./useBot";

const project = (id: string, title: string, workspaceRoot: string) => ({ id, title, workspaceRoot }) as never;
const thread = (id: string, projectId: string, extra: Record<string, unknown> = {}) =>
  ({ id, projectId, pinnedAt: null, autoSettleDisabledAt: null, updatedAt: "2026-10-14T00:00:00Z", ...extra }) as never;

describe("Bot resolution without the launcher (the fallback)", () => {
  it("matches the folder name only, once, and only under the Bots root when it is known", () => {
    const shell = {
      projects: [project("p1", "Chief of Staff", "/s/projects/chief-of-staff/"), project("p2", "Inbox Triage", "/elsewhere/x"), project("p3", "Notes", "/home/u/code/notes")],
    };
    expect(findBotProject(shell, "chief-of-staff", null)).toMatchObject({ id: "p1" });
    expect(findBotProject(shell, "chief-of-staff", ["/s/projects"])).toMatchObject({ id: "p1" });
    // A title is never a match, nor a folder outside the known root.
    expect(findBotProject(shell, "inbox-triage", null)).toBeNull();
    expect(findBotProject(shell, "notes", ["/s/projects"])).toBeNull();
    expect(findBotProject(shell, "nobody", null)).toBeNull();
    // Two folders by that name (root unknown): ambiguous, so neither.
    expect(findBotProject({ projects: [...shell.projects, project("p4", "Notes 2", "/tmp/notes")] }, "notes", null)).toBeNull();
  });

  it("takes the oldest pinned thread as home, and none without a pin", () => {
    const threads = [
      thread("t1", "p1", { updatedAt: "2026-10-14T03:00:00Z" }),
      thread("t2", "p1", { pinnedAt: "2026-10-14T02:00:00Z" }),
      thread("t3", "p1", { pinnedAt: "2026-10-14T01:00:00Z" }),
      thread("t4", "p2"),
    ];
    expect(findHomeThread({ threads }, "p1")).toMatchObject({ id: "t3" });
    expect(findHomeThread({ threads: [thread("a", "p1"), thread("b", "p1", { autoSettleDisabledAt: "x" })] }, "p1")).toBeNull();
    expect(findHomeThread({ threads }, "p2")).toBeNull();
  });

  it("needs a bot.json that decodes as a BotSpec, and never trusts its color blindly", () => {
    const spec = {
      specVersion: 1,
      id: "chief",
      version: "1.0.0",
      name: "Chief",
      description: "Runs mornings",
      avatar: { shape: "circle", color: "#7c6cf2" },
      persona: { soul: "", rules: "" },
      provenance: { createdWith: "t" },
    };
    expect(identityFromBotJson(JSON.stringify(spec))).toEqual({ name: "Chief", shape: "circle", color: "#7c6cf2", description: "Runs mornings" });
    for (const raw of ["{}", JSON.stringify({ name: "Chief" }), JSON.stringify({ ...spec, avatar: { shape: "circle", color: "red; background: url(x)" } }), "{not json", null]) {
      expect(identityFromBotJson(raw), String(raw)).toBeNull();
    }
  });
});

describe("feed spacing", () => {
  const row = (kind: string, continues?: boolean) => ({ kind, key: kind, ...(continues === undefined ? {} : { continues, header: null }) }) as never;
  it("follows the shell design's rhythm (§3): 16px between turns, 4px between a turn's bubbles", () => {
    expect(rowSpacing(row("user"), null)).toBe("");
    expect(rowSpacing(row("user"), row("assistant", false))).toBe("mt-4");
    expect(rowSpacing(row("assistant", true), row("assistant", false))).toBe("mt-1");
    expect(rowSpacing(row("assistant", true), row("worked", false))).toBe("mt-0 max-md:mt-1");
    expect(rowSpacing(row("draft", true), row("assistant", true))).toBe("mt-2");
    expect(rowSpacing(row("assistant", false), row("chip"))).toBe("mt-4");
    // A run's stamp: 12px under what came before, 16px over the turn under it.
    expect(rowSpacing(row("caption"), row("assistant", false))).toBe("mt-3");
    expect(rowSpacing(row("user"), row("caption"))).toBe("mt-4");
    // Your messages in a row stack like a turn's replies.
    expect(rowSpacing(row("user"), row("user"))).toBe("mt-1");
  });

  it("stacks OpenBot's first-run lines like a turn's replies, its card a little apart", () => {
    const line = (id: string) => ({ kind: "first-run", key: `first-run:${id}`, entrance: true, header: null, continues: id !== "hello", bubble: { id, text: "" } }) as never;
    expect(rowSpacing(line("noticed"), line("hello"))).toBe("mt-1");
    expect(rowSpacing(line("jobs"), line("noticed"))).toBe("mt-2.5");
    expect(rowSpacing(line("imported"), line("jobs"))).toBe("mt-2.5");
  });
});

describe("the queue tray's window", () => {
  it("shows a short queue in full, and nothing collapses", () => {
    expect(queueWindow(1, false)).toEqual({ collapsible: false, hidden: 0, enterFrom: 0 });
    expect(queueWindow(QUEUE_COLLAPSE_AFTER, false)).toEqual({ collapsible: false, hidden: 0, enterFrom: QUEUE_COLLAPSE_AFTER - QUEUE_VISIBLE });
  });

  it("collapses a long queue to the newest few behind +N more, and expands to all of it", () => {
    expect(queueWindow(30, false)).toEqual({ collapsible: true, hidden: 30 - QUEUE_VISIBLE, enterFrom: 30 - QUEUE_VISIBLE });
    expect(queueWindow(30, true)).toEqual({ collapsible: true, hidden: 0, enterFrom: 30 - QUEUE_VISIBLE });
    // Collapsed, the summary row and the visible messages are never taller than a full short queue.
    expect(1 + QUEUE_VISIBLE).toBeLessThanOrEqual(QUEUE_COLLAPSE_AFTER);
  });

  it("lets only the newest rise in: revealed older rows appear at once", () => {
    const { enterFrom } = queueWindow(7, true);
    expect([0, 1, 2, 3, 4, 5, 6].filter((index) => index >= enterFrom)).toEqual([3, 4, 5, 6]);
  });
});
