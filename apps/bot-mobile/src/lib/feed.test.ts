import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { describe, expect, it } from "vite-plus/test";

import { ON_COMPUTER, phoneApproval, phoneRows } from "./feed.ts";

type ApprovalRow = Extract<BotFeedRow, { readonly kind: "approval" }>;
const ALLOW = { decision: "accept", label: "Allow once", tone: "primary", warning: null } as const;
const DENY = { decision: "decline", label: "Deny", tone: "secondary", warning: null } as const;
const card = (extra: Partial<ApprovalRow> = {}): ApprovalRow =>
  ({ kind: "approval", key: "a", approval: { requestId: "r1", live: true }, actions: [ALLOW, DENY], via: "approval", editable: null, ended: null, note: null, ...extra }) as never;

const COMMAND = { kind: "command", text: "ls -la", cut: false, exact: true } as const;

describe("phoneApproval", () => {
  it("a live plain card: bot-kit's own Allow once and Deny, and its note; never Allow this session", () => {
    expect(phoneApproval(card(), COMMAND)).toEqual({ actions: [ALLOW, DENY], note: null });
    const session = { decision: "acceptForSession", label: "Allow this session", tone: "secondary", warning: null } as const;
    expect(phoneApproval(card({ actions: [ALLOW, session, DENY], note: "n" }), COMMAND)).toEqual({ actions: [ALLOW, DENY], note: "n" });
  });

  it("while its Allow waits for a command: Deny only", () => {
    expect(phoneApproval(card({ note: "n" }), COMMAND, true)).toEqual({ actions: [DENY], note: "n" });
  });

  it("a draft to edit or a form-style card: Deny only, and where to answer it", () => {
    expect(phoneApproval(card({ editable: { field: "body" } as never }), COMMAND)).toEqual({ actions: [DENY], note: ON_COMPUTER });
    expect(phoneApproval(card({ via: "question" }), COMMAND)).toEqual({ actions: [DENY], note: ON_COMPUTER });
  });

  it("allows only what it shows exactly: no target, an app's action, a cut or masked one is Deny only", () => {
    expect(phoneApproval(card(), null)).toEqual({ actions: [DENY], note: ON_COMPUTER });
    expect(phoneApproval(card(), { kind: "action", text: "gmail send", cut: false, exact: true }).actions).toEqual([DENY]);
    expect(phoneApproval(card(), { ...COMMAND, cut: true, exact: false }).actions).toEqual([DENY]);
    expect(phoneApproval(card(), { kind: "files", text: "/bots/a/notes.md", cut: false, exact: true }).actions).toEqual([ALLOW, DENY]);
  });

  it("an ended or dead card: nothing to press", () => {
    expect(phoneApproval(card({ ended: "Closed when OpenBots restarted." }), COMMAND)).toEqual({ actions: [], note: "Closed when OpenBots restarted." });
    expect(phoneApproval(card({ approval: { requestId: "r1", live: false } as never }), COMMAND).actions).toEqual([]);
  });
});

describe("phoneRows", () => {
  it("keeps what v1 draws and drops the rest (handoffs, rooms, artifacts…)", () => {
    const rows = [{ kind: "user" }, { kind: "handoff" }, { kind: "assistant" }, { kind: "artifact" }, { kind: "pending" }] as never as ReadonlyArray<BotFeedRow>;
    expect(phoneRows(rows).map((row) => row.kind)).toEqual(["user", "assistant", "pending"]);
  });
});
