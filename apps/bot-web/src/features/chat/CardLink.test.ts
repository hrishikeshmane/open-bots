import { describe, expect, it } from "vite-plus/test";

import { closedCardText } from "./CardLink";

const chat = (pending: ReadonlyArray<string>, requests: ReadonlyArray<Record<string, unknown>>) =>
  ({ pending: { approvals: pending.map((requestId) => ({ requestId })), questions: [] }, requests }) as never;

describe("closedCardText", () => {
  it("is null while the card is still open", () => {
    expect(closedCardText(chat(["r1"], []), "r1")).toBeNull();
    expect(closedCardText(chat([], [{ id: "r1", status: "pending", decision: null, interruption: null }]), "r1")).toBeNull();
  });
  it("says why a linked card isn't open any more", () => {
    expect(closedCardText(chat([], [{ id: "r1", status: "resolved", decision: "accept" }]), "r1")).toBe("Answered already, here or on another device.");
    expect(closedCardText(chat([], [{ id: "r1", status: "cancelled", decision: null, interruption: "stop" }]), "r1")).toBe("This request closed when the Bot stopped.");
    expect(closedCardText(chat([], [{ id: "r1", status: "expired", decision: null, interruption: "restart" }]), "r1")).toBe("This request expired when OpenBots' server restarted.");
    expect(closedCardText(chat([], [{ id: "r1", status: "expired", decision: null, interruption: "session-closed" }]), "r1")).toBe("This request closed when its session ended.");
    expect(closedCardText(chat([], []), "r1")).toBe("This request isn't open any more.");
  });
});
