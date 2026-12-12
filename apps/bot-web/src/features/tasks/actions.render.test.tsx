// @vitest-environment jsdom
/** A press on a Tasks row is remembered only while its answer is on the way (connection/pressedAnswers). */
import { describe, expect, it } from "vite-plus/test";

import { lostPress } from "../../connection/pressedAnswers";
import { askedOf } from "../chat/DecisionDock";
import { sendWithPress } from "./actions";

const at = { environmentId: "env-1", threadId: "thread-1" } as never;
const row = { kind: "question", key: "request:req-1", request: { requestId: "req-1", createdAt: "", questions: [], dismissible: false, nativeId: null, runId: null, live: true }, answerable: true } as never;

describe("sendWithPress", () => {
  it("keeps the press while the send is on the way, and forgets it once the send settles", async () => {
    let release: (value: string | null) => void = () => undefined;
    const sending = sendWithPress(at, "req-1", () => null, () => new Promise((resolve) => (release = resolve)), row);
    // The page could go away now: the chat's card would say the answer didn't reach the computer.
    expect(lostPress("env-1", "req-1", askedOf(row))?.choice).toBeNull();
    release(null);
    await expect(sending).resolves.toBeNull();
    expect(lostPress("env-1", "req-1", askedOf(row))).toBeNull();
  });
  it("forgets it after a refusal too, and passes the failure on", async () => {
    await expect(sendWithPress(at, "req-1", () => "Allow once", async () => "refused", row)).resolves.toBe("refused");
    expect(lostPress("env-1", "req-1", askedOf(row))).toBeNull();
  });
  it("records nothing without the chat's docked card (the dock could not say it)", async () => {
    let seen: unknown = "unset";
    await sendWithPress(at, "req-2", () => "Allow once", async () => {
      seen = lostPress("env-1", "req-2", "anything");
      return null;
    }, undefined);
    expect(seen).toBeNull();
  });
});
