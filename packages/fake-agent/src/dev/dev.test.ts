import { describe, expect, it } from "vite-plus/test";

import { checkExpect } from "./expect.ts";
import type { ItemLike, ViewLike } from "./projection.ts";
import { FAKE_SECRET_VALUE, Responder } from "./respond.ts";

/** A ThreadItemView with every field null unless given. */
const item = (fields: Partial<ItemLike> & Pick<ItemLike, "id" | "type">): ItemLike => ({
  status: "completed",
  title: null,
  runId: "run-1",
  providerTurnId: null,
  nativeId: null,
  toolName: null,
  toolSource: null,
  requestId: null,
  requestKind: null,
  prompt: null,
  fileName: null,
  input: null,
  text: null,
  streaming: null,
  questions: null,
  secretStatus: null,
  ...fields,
});

const view = (items: ReadonlyArray<ItemLike>, extra: Partial<ViewLike> = {}): ViewLike => ({
  runStatus: "completed",
  requests: [],
  items,
  ...extra,
});

const pending = (id: string, kind: string) => ({ id, kind, status: "pending", decision: null });
const tool = item({ id: "i2", type: "dynamic_tool", toolName: "connectors.gmail_users_messages_send", providerTurnId: "pt", nativeId: "call-1" });
const approval = item({ id: "i3", type: "approval_request", providerTurnId: "pt", nativeId: "call-1" });

describe("Responder", () => {
  it("answers approvals in order, repeating the last decision", () => {
    const responder = new Responder({ approvals: ["accept", "decline"] });
    const requests = ["r1", "r2", "r3"].map((id) => pending(id, "command"));
    expect(responder.next(view([], { requests })).map((a) => a.type === "approval" && a.decision)).toEqual([
      "accept",
      "decline",
      "decline",
    ]);
    // Already answered requests are not answered twice.
    expect(responder.next(view([], { requests }))).toEqual([]);
    expect(responder.approvals).toBe(3);
  });

  it("answers questions once their item is visible, with given or first-option answers", () => {
    const responder = new Responder({ answers: { notes: "none" } });
    const request = pending("q1", "user_input");
    expect(responder.next(view([], { requests: [request] }))).toEqual([]);
    const question = (id: string, labels: ReadonlyArray<string>) => ({
      id,
      header: id,
      question: id,
      options: labels.map((label) => ({ label, description: label, value: null })),
      multiSelect: false,
      allowCustomAnswer: false,
      required: false,
    });
    const card = item({
      id: "i1",
      type: "user_input_request",
      requestId: "q1",
      questions: [question("venue", ["Lisbon", "Porto"]), question("notes", []), question("other", [])],
    });
    expect(responder.next(view([card], { requests: [request] }))).toEqual([
      { type: "answers", requestId: "q1", answers: { venue: "Lisbon", notes: "none", other: "fake answer" } },
    ]);
    expect(responder.questions).toBe(1);
  });

  it("saves or declines pending secret cards", () => {
    const save = new Responder();
    const card = item({ id: "s1", type: "secret_request", secretStatus: "pending" });
    expect(save.next(view([card]))).toEqual([{ type: "secret", turnItemId: "s1", answer: { save: FAKE_SECRET_VALUE } }]);
    expect(new Responder({ secrets: ["decline"] }).next(view([card]))).toEqual([
      { type: "secret", turnItemId: "s1", answer: "decline" },
    ]);
    expect(save.next(view([{ ...card, secretStatus: "saved" }]))).toEqual([]);
  });
});

describe("checkExpect", () => {
  const stats = { streamingEvents: 3, approvals: 1, questions: 0, secrets: 0 };
  const done = view([item({ id: "i1", type: "assistant_message", text: "Sent." }), tool, approval]);

  it("passes when everything matches", () => {
    expect(
      checkExpect(done, stats, {
        run: "completed",
        items: ["assistant_message", "approval_request"],
        absent: ["error"],
        tools: ["connectors.gmail_users_messages_send"],
        linked: ["connectors.gmail_users_messages_send"],
        approvals: 1,
        text: ["Sent."],
        notText: ["Discarded"],
      }),
    ).toEqual([]);
  });

  it("lists each unmet expectation", () => {
    const unlinked = view([tool, { ...approval, nativeId: "other" }], { runStatus: "failed" });
    expect(
      checkExpect(unlinked, stats, {
        items: ["secret_request"],
        absent: ["dynamic_tool"],
        tools: ["connectors.slack_chat_post_message"],
        linked: ["connectors.gmail_users_messages_send"],
        approvals: 2,
        text: ["Sent."],
      }),
    ).toEqual([
      "run ended failed, expected completed",
      "no secret_request item",
      "unexpected dynamic_tool item",
      "no dynamic_tool connectors.slack_chat_post_message (saw connectors.gmail_users_messages_send)",
      "no approval linked to connectors.gmail_users_messages_send by native tool-call id",
      "answered 1 approvals, expected 2",
      'assistant text lacks "Sent."',
    ]);
  });
});
