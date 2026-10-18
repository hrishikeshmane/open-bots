import { describe, expect, it } from "vite-plus/test";

import type { ApprovalAction } from "./approvals.ts";
import { alwaysAllowLabel, decisionAnnouncement, decisionLabel, splitApprovalActions, splitDecisions, waitsOnYou } from "./dock.ts";
import type { BotFeedRow } from "./feed.ts";

const row = (value: Record<string, unknown>) => value as unknown as BotFeedRow;
const approval = (key: string, live = true, ended: string | null = null) => row({ kind: "approval", key, approval: { live }, ended });
const never = () => false;

describe("the decisions dock", () => {
  it("docks what waits on you, oldest first, and leaves the rest in the feed", () => {
    const rows = [row({ kind: "user", key: "u1" }), approval("request:a"), row({ kind: "assistant", key: "a1" }), row({ kind: "question", key: "q", answerable: true, request: { live: true } }), approval("request:b")];
    const { feed, dock } = splitDecisions(rows, never);
    expect(dock.map((entry) => entry.key)).toEqual(["request:a", "q", "request:b"]);
    expect(feed.map((entry) => entry.key)).toEqual(["u1", "a1"]);
  });

  it("leaves a card that can't be answered any more in the feed (closed by the server, a session that ended, another chat's)", () => {
    expect(waitsOnYou(approval("x", false), never)).toBe(false);
    expect(waitsOnYou(approval("x", true, "Interrupted: the server restarted"), never)).toBe(false);
    expect(waitsOnYou(row({ kind: "question", key: "q", answerable: false, request: { live: true } }), never)).toBe(false);
    expect(waitsOnYou(row({ kind: "secret", key: "s", answerable: false }), never)).toBe(false);
  });

  it("docks a handoff only while the ledger says it waits for the owner", () => {
    const handoff = row({ kind: "handoff", key: "handoff:i:0" });
    expect(waitsOnYou(handoff, () => true)).toBe(true);
    expect(waitsOnYou(handoff, never)).toBe(false);
  });

  it("keeps the feed's identity when nothing waits", () => {
    const rows = [row({ kind: "user", key: "u1" })];
    expect(splitDecisions(rows, never).feed).toBe(rows);
  });
});

describe("approval buttons in the dock", () => {
  const action = (decision: ApprovalAction["decision"], label: string): ApprovalAction => ({ decision, label, tone: "secondary", warning: null });
  it("shows Deny and Allow once; the rest goes into ⋯, never Deny", () => {
    const { visible, more } = splitApprovalActions([action("accept", "Allow once"), action("acceptForSession", "Allow edits this session"), action("decline", "Deny")]);
    expect(visible.map((entry) => entry.decision)).toEqual(["decline", "accept"]);
    expect(more.map((entry) => entry.decision)).toEqual(["acceptForSession"]);
  });
  it("a card that may only be denied shows Deny alone", () => {
    expect(splitApprovalActions([action("decline", "Deny")])).toEqual({ visible: [action("decline", "Deny")], more: [] });
  });
});

describe("Always allow names its exact scope", () => {
  it("in its own label", () => {
    expect(alwaysAllowLabel({ kind: "edit", summary: "Edit notes/today.md", exact: "/home/a/bots/cos/notes/today.md" })).toBe("Always allow edits to notes/today.md");
    expect(alwaysAllowLabel({ kind: "command", summary: "Run git status", exact: "git status" })).toBe("Always allow running git status");
    expect(alwaysAllowLabel({ kind: "web-host", summary: "Fetch from docs.example.com", exact: "docs.example.com" })).toBe("Always allow fetching from docs.example.com");
    expect(alwaysAllowLabel({ kind: "destination", summary: "Post to #team-ops", exact: "slack_post → #team-ops" })).toBe("Always allow: Post to #team-ops");
    expect(alwaysAllowLabel({ kind: null, summary: null, exact: "x" })).toBe("Always allow x");
  });
});

describe("what the dock announces", () => {
  it("names the front decision and the count", () => {
    const a = row({ kind: "approval", key: "a", title: "Change files?", approval: { live: true }, ended: null });
    const q = row({ kind: "question", key: "q", answerable: true, request: { live: true, questions: [{ header: "Offsite venue" }] } });
    expect(decisionAnnouncement([a as never])).toBe("Change files");
    expect(decisionAnnouncement([a, q] as never)).toBe("Change files (1 of 2)");
    expect(decisionLabel(q as never)).toBe("Offsite venue");
    expect(decisionAnnouncement([])).toBeNull();
  });
});

describe("the session grant names its scope", () => {
  it("from the request's kind", async () => {
    const { approvalActions } = await import("./approvals.ts");
    const label = (requestKind: string) => approvalActions({ options: null, sessionAllowed: true, requestKind }).find((action) => action.decision === "acceptForSession")?.label;
    expect(label("file-change")).toBe("Allow edits this session");
    expect(label("command")).toBe("Allow this command this session");
    expect(label("file-read")).toBe("Allow reads this session");
  });
});
