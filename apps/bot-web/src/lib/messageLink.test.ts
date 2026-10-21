import { describe, expect, it } from "vite-plus/test";

import { messageIdFromHash, messagePath, withoutMessageHash } from "./messageLink";

describe("messagePath", () => {
  it("links a home-chat message and a side-chat message", () => {
    expect(messagePath({ slug: "inbox", messageId: "m-1" })).toBe("/bots/inbox#message=m-1");
    expect(messagePath({ slug: "inbox", messageId: "m 1", threadId: "t-9" })).toBe("/bots/inbox/chats/t-9#message=m%201");
  });
  it("reads the id back from the hash", () => {
    expect(messageIdFromHash("#message=m%201")).toBe("m 1");
    expect(messageIdFromHash("message=m-1")).toBe("m-1");
    expect(messageIdFromHash("#other=1")).toBeNull();
    expect(messageIdFromHash("#message=")).toBeNull();
    expect(messageIdFromHash("")).toBeNull();
  });
});

describe("withoutMessageHash", () => {
  it("drops the message key and keeps anything else", () => {
    expect(withoutMessageHash("#message=m-1")).toBe("");
    expect(withoutMessageHash("#message=m-1&x=1")).toBe("#x=1");
    expect(withoutMessageHash("#other")).toBe("#other");
    expect(withoutMessageHash("")).toBe("");
  });
});
