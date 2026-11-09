import { describe, expect, it } from "vite-plus/test";

import { ACTION_CLASSES, connectorAction, DEFAULT_PERMISSION_LEVEL, fakeAction, levelOf, parsePermissions, PERMISSION_LEVELS, permissionVerdict, type ActionClass, type PermissionLevel, type PermissionVerdict } from "./index.ts";

// The owner's brief (docs/design/permissions-v07.md), written out cell by cell: ask / important / everything.
const EXPECTED: ReadonlyArray<readonly [ActionClass, PermissionVerdict, PermissionVerdict, PermissionVerdict]> = [
  ["read", "run", "run", "run"],
  ["search", "ask", "run", "run"],
  ["fetch", "ask", "run", "run"],
  ["edit", "ask", "run", "run"],
  ["edit-protected", "ask", "ask", "run"],
  ["edit-outside", "ask", "ask", "ask"],
  ["shell", "ask", "run", "run"],
  ["shell-outside", "ask", "ask", "run"],
  ["shell-unsandboxed", "ask", "ask", "ask"],
  ["app-write", "ask", "run", "run"],
  ["send", "ask", "ask", "run"],
  ["delete", "ask", "ask", "run"],
  ["pay", "ask", "ask", "ask"],
  ["other", "ask", "ask", "run"],
  ["routine-save", "ask", "run", "run"],
  ["helper", "ask", "run", "run"],
  ["page", "run", "run", "run"],
  ["secret-card", "run", "run", "run"],
];

describe("permissionVerdict", () => {
  it("covers every action class", () => {
    expect(EXPECTED.map(([action]) => action).sort()).toEqual([...ACTION_CLASSES].sort());
  });

  for (const [action, ask, important, everything] of EXPECTED) {
    const expected: Record<PermissionLevel, PermissionVerdict> = { ask, important, everything };
    for (const level of PERMISSION_LEVELS) {
      it(`${level} × ${action} → ${expected[level]}`, () => {
        expect(permissionVerdict(level, action)).toBe(expected[level]);
      });
    }
  }

  it("payments ask at every level", () => {
    expect(PERMISSION_LEVELS.map((level) => permissionVerdict(level, "pay"))).toEqual(["ask", "ask", "ask"]);
  });

  it("Ask every time runs only reads, a page in the Bot's own chat and a secret card", () => {
    expect(ACTION_CLASSES.filter((action) => permissionVerdict("ask", action) === "run")).toEqual(["read", "page", "secret-card"]);
  });
});

describe("connectorAction", () => {
  it("maps each connector class", () => {
    expect((["read", "write", "outbound", "destructive", "financial"] as const).map(connectorAction)).toEqual(["read", "app-write", "send", "delete", "pay"]);
  });
});

describe("parsePermissions and levelOf", () => {
  it("falls back to Ask for important things", () => {
    expect(DEFAULT_PERMISSION_LEVEL).toBe("important");
    expect(parsePermissions(null)).toEqual({ defaultLevel: "important", bots: {} });
    expect(levelOf(parsePermissions(undefined), "openbot")).toBe("important");
  });

  it("keeps known levels and drops unknown ones", () => {
    const view = parsePermissions({ defaultLevel: "ask", bots: { openbot: "everything", research: "full-access", notes: "important" } });
    expect(view).toEqual({ defaultLevel: "ask", bots: { openbot: "everything", notes: "important" } });
    expect(levelOf(view, "openbot")).toBe("everything");
    expect(levelOf(view, "research")).toBe("ask");
  });

  it("ignores a prototype key as a Bot", () => {
    expect(levelOf(parsePermissions({ defaultLevel: "ask", bots: {} }), "constructor")).toBe("ask");
  });
});

describe("fakeAction", () => {
  it("reads the fake agent's words", () => {
    expect(fakeAction("Fake action: send it")).toBe("send");
    expect(fakeAction("Fake action: pay the invoice")).toBe("pay");
    expect(fakeAction("Fake action: delete the draft")).toBe("delete");
    expect(fakeAction("Fake action: read the notes")).toBe("read");
    expect(fakeAction("Fake action: save the notes")).toBe("app-write");
    expect(fakeAction("Fake action: do the thing")).toBe("other");
  });

  it("reads anything that leaves the computer as a send, and shell deletes as deletes", () => {
    expect(fakeAction("draft an email to Dana")).toBe("send");
    expect(fakeAction('/script {"steps":[{"mcp":"gmail_users_drafts_create"}]}')).toBe("send");
    expect(fakeAction('/script {"steps":[{"run":"rm -rf ./tmp/exports-a"}]}')).toBe("delete");
    expect(fakeAction("save the notes")).toBe("app-write");
  });
});
