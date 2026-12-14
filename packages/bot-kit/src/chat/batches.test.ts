import { describe, expect, it } from "vite-plus/test";

import { BATCH_MAX, batchKindOf, batchPlanLabel, batchResultLabel, batchResultSummary, batchTitle, groupDecisions, type DecisionBatch } from "./batches.ts";
import type { DockedRow } from "./dock.ts";
import { FILE_CONTENT_NOTE, NO_DETAIL } from "./feedRules.ts";

const ALLOW = [
  { decision: "accept", label: "Allow once", tone: "primary", warning: null },
  { decision: "decline", label: "Deny", tone: "secondary", warning: null },
];
const write = (id: string, extra: Record<string, unknown> = {}) =>
  ({
    kind: "approval",
    key: `request:${id}`,
    approval: { requestId: id, requestKind: "file-change", live: true, runId: "run-1" },
    title: "Change files?",
    detail: `notes/${id}.md`,
    detailIsCommand: false,
    via: "approval",
    connector: false,
    web: null,
    note: FILE_CONTENT_NOTE,
    actions: ALLOW,
    ended: null,
    needsFullInput: false,
    ...extra,
  }) as unknown as DockedRow;
const command = (id: string) => write(id, { approval: { requestId: id, requestKind: "command", live: true, runId: "run-1" }, detail: "git status", detailIsCommand: true, note: null });
const send = (id: string, app = "gmail", extra: Record<string, unknown> = {}) =>
  ({
    kind: "draft",
    key: `request:${id}`,
    approval: { requestId: id, requestKind: "command", live: true, runId: "run-1" },
    draft: { app: { slug: app }, kind: "email", destination: { status: "resolved" } },
    ended: null,
    needsFullInput: false,
    ...extra,
  }) as unknown as DockedRow;
const question = (id: string) => ({ kind: "question", key: `q:${id}`, answerable: true, request: { live: true } }) as unknown as DockedRow;
const shape = (entries: ReturnType<typeof groupDecisions>) => entries.map((entry) => (entry.kind === "batch" ? `${entry.batchKind}×${entry.rows.length}` : entry.key));

describe("batch approvals: which docked rows group", () => {
  it("groups the same kind in a row into one batch", () => {
    const entries = groupDecisions([write("a"), write("b"), write("c")]);
    expect(shape(entries)).toEqual(["file-change×3"]);
    expect(entries[0]!.key).toBe("batch:request:a");
    expect((entries[0] as DecisionBatch).rows.map((row) => row.key)).toEqual(["request:a", "request:b", "request:c"]);
  });

  it("a single item stays today's card", () => {
    expect(shape(groupDecisions([write("a")]))).toEqual(["request:a"]);
    expect(shape(groupDecisions([send("a")]))).toEqual(["request:a"]);
  });

  it("a kind change splits, and never batches across kinds or apps", () => {
    expect(shape(groupDecisions([write("a"), write("b"), send("c"), send("d"), send("e", "slack"), send("f", "slack")]))).toEqual(["file-change×2", "send:gmail×2", "send:slack×2"]);
    // Anything else in between ends the run: a question, a command.
    expect(shape(groupDecisions([write("a"), question("x"), write("b")]))).toEqual(["request:a", "q:x", "request:b"]);
    expect(shape(groupDecisions([write("a"), command("c"), write("b"), write("d")]))).toEqual(["request:a", "request:c", "file-change×2"]);
  });

  it("caps a batch at 20: more starts a second batch (a lone 21st stays single)", () => {
    const many = Array.from({ length: 45 }, (_, index) => write(`w${index}`));
    expect(shape(groupDecisions(many))).toEqual([`file-change×${BATCH_MAX}`, `file-change×${BATCH_MAX}`, "file-change×5"]);
    expect(shape(groupDecisions(many.slice(0, 21)))).toEqual([`file-change×${BATCH_MAX}`, "request:w20"]);
  });

  it("never across chats, Bots or runs", () => {
    const scoped = [write("a"), write("b"), write("c"), write("d")];
    const chat = new Map([["request:a", "chat-1"], ["request:b", "chat-1"], ["request:c", "chat-2"], ["request:d", "chat-2"]]);
    expect(shape(groupDecisions(scoped, { scopeOf: (row) => chat.get(row.key)! }))).toEqual(["file-change×2", "file-change×2"]);
    const otherRun = write("b", { approval: { requestId: "b", requestKind: "file-change", live: true, runId: "run-2" } });
    expect(shape(groupDecisions([write("a"), otherRun]))).toEqual(["request:a", "request:b"]);
  });

  it("commands never batch", () => {
    expect(batchKindOf(command("c"))).toBeNull();
    expect(shape(groupDecisions([command("a"), command("b")]))).toEqual(["request:a", "request:b"]);
  });

  it("keeps single what can't be allowed from a list (fail closed)", () => {
    expect(batchKindOf(write("a", { actions: [ALLOW[1]] }))).toBeNull(); // Deny only (the codex gate)
    expect(batchKindOf(write("a", { needsFullInput: true }))).toBeNull();
    expect(batchKindOf(write("a", { ended: "Interrupted" }))).toBeNull();
    expect(batchKindOf(write("a", { approval: { requestId: "a", requestKind: "file-change", live: false } }))).toBeNull();
    expect(batchKindOf(write("a", { detail: NO_DETAIL }))).toBeNull();
    expect(batchKindOf(write("a", { note: "Chief of Staff handed this over" }))).toBeNull();
    expect(batchKindOf(write("a", { via: "question" }))).toBeNull();
    expect(batchKindOf(send("a", "gmail", { draft: { app: { slug: "gmail" }, kind: "email", destination: { status: "unknown" } } }))).toBeNull();
    expect(batchKindOf(send("a", "gmail", { needsFullInput: true }))).toBeNull();
    expect(batchKindOf(question("q"))).toBeNull();
    // The caller's veto (a draft whose destination needs its full request read) keeps it single and splits the run.
    expect(shape(groupDecisions([send("a"), send("b"), send("c")], { batchable: (row) => row.key !== "request:b" }))).toEqual(["request:a", "request:b", "request:c"]);
  });
});

describe("batch card words", () => {
  it("titles, the plan beside Allow all, and per-row results", () => {
    expect(batchTitle({ batchKind: "file-change", rows: [write("a"), write("b")] as never })).toBe("Change 2 files?");
    expect(batchTitle({ batchKind: "send:gmail", rows: [send("a"), send("b"), send("c")] as never })).toBe("Send 3 emails?");
    expect(batchPlanLabel(3, 3)).toBeNull();
    expect(batchPlanLabel(2, 3)).toBe("Allows 2, denies 1");
    expect(batchPlanLabel(0, 3)).toBe("Tick the ones to allow");
    expect(batchResultLabel({ status: "failed", reason: "it was answered already" })).toBe("Failed: it was answered already");
    expect(batchResultSummary([{ status: "allowed" }, { status: "allowed" }, { status: "denied" }])).toBe("2 allowed, 1 denied");
    expect(batchResultSummary([{ status: "failed", reason: "x" }])).toBe("1 failed");
  });
});
