import { describe, expect, it } from "vite-plus/test";

import { messageResultPath } from "./resultPath";

const env = "env-1" as never;
const bot = { slug: "ledger" };

describe("where a message result opens", () => {
  it("opens a Bot's home chat on the Bot, and its other chats on their own page", () => {
    expect(messageResultPath(env, { bot, home: true, threadId: "t-home" })).toBe("/bots/ledger");
    // Not the raw /threads page: that one knows only the live shell's chats, and the shell leaves
    // a Bot's older settled chats out (research 29 R6); the side-chat page reads them too.
    expect(messageResultPath(env, { bot, home: false, threadId: "thread:abc:def" })).toBe("/bots/ledger/chats/~abc~def");
  });

  it("opens another project's chat as the thread, and nothing without a server", () => {
    expect(messageResultPath(env, { bot: null, home: false, threadId: "t9" })).toBe("/threads/env-1/t9");
    expect(messageResultPath(null, { bot: null, home: false, threadId: "t9" })).toBeNull();
  });
});
