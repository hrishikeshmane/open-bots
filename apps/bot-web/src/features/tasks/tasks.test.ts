import { describe, expect, it } from "vite-plus/test";

import { canAllowInPlace, simpleQuestion, taskPath } from "./actions";
import { rowKeyAction, whenText } from "./keys";

const question = (options: number, multiSelect = false) => ({
  requestId: "q",
  requestKind: "user_input",
  appName: null,
  tool: null,
  questions: [{ id: "venue", header: "Venue", question: "Which?", options: Array.from({ length: options }, (_, index) => ({ label: `O${index}`, description: "", value: `v${index}` })), multiSelect, allowCustomAnswer: true, required: true, initialAnswer: null }],
});

describe("in place, only where it is safe", () => {
  it("answers one single-choice question of up to four options", () => {
    expect(simpleQuestion(question(2))?.id).toBe("venue");
    expect(simpleQuestion(question(5))).toBeNull();
    expect(simpleQuestion(question(2, true))).toBeNull();
    expect(simpleQuestion(null)).toBeNull();
  });
  it("allows once a command or a file edit, never an app call, a web call or a batch", () => {
    const command = { kind: "command", id: "t", command: "npm test", program: "npm", exitCode: null, failed: false, outputOmitted: false, workspacePreparation: false } as never;
    const base = { requestId: "a", requestKind: "command", appName: null, tool: command };
    expect(canAllowInPlace(base)).toBe(true);
    expect(canAllowInPlace({ ...base, alike: 2 })).toBe(false);
    expect(canAllowInPlace({ ...base, web: "fetch" })).toBe(false);
    expect(canAllowInPlace({ ...base, requestKind: "mcp-elicitation" })).toBe(false);
    expect(canAllowInPlace({ ...base, tool: null })).toBe(false);
  });
});

describe("taskPath", () => {
  const records = new Map([["ana", { slug: "ana", homeThread: { id: "home" } }]]) as never;
  it("opens the home chat, a side chat or a room, at the card", () => {
    expect(taskPath({ slug: "ana", threadId: null, room: null, requestId: "r 1" } as never, records)).toBe("/bots/ana?card=r%201");
    expect(taskPath({ slug: "ana", threadId: "side", room: null } as never, records)).toBe("/bots/ana/chats/side");
    expect(taskPath({ slug: "ana", threadId: "seat", room: { slug: "offsite", name: "Offsite" }, requestId: "r" } as never, records)).toBe("/rooms/offsite");
  });
});

describe("keys", () => {
  const actions = [{ kind: "answer", index: 0 }, { kind: "answer", index: 1 }, { kind: "allow" }, { kind: "open" }] as const;
  it("Enter opens, A–D pick, Y allows, S stops only where it can", () => {
    expect(rowKeyAction("Enter", actions)).toEqual({ kind: "open" });
    expect(rowKeyAction("b", actions)).toEqual({ kind: "answer", index: 1 });
    expect(rowKeyAction("C", actions)).toBeNull();
    expect(rowKeyAction("y", actions)).toEqual({ kind: "allow" });
    expect(rowKeyAction("s", actions)).toBeNull();
    expect(rowKeyAction("ArrowDown", actions)).toBeNull();
  });
  it("says how long it has waited", () => {
    const now = Date.parse("2026-12-12T15:00:00.000Z");
    expect(whenText(now - 20_000, now, false)).toBe("now");
    expect(whenText(now - 42 * 60_000, now, false)).toBe("42 min");
    expect(whenText(now - 3 * 3_600_000, now, false)).toBe("3 h");
  });
});
