import * as http from "node:http";
import type { Socket } from "node:net";

import { OrchestrationV2Command } from "@t3tools/contracts/orchestrationV2";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vite-plus/test";

import { settleThreadCommand, watchShell } from "./script.ts";

describe("the script client against a server that takes a request and never answers", () => {
  it("fails the session's start instead of waiting for good, so a long-lived watcher retries (rules-e2e: T3 still starting)", async () => {
    const sockets = new Set<Socket>();
    const silent = http.createServer(() => {
      // Never answers.
    });
    silent.on("connection", (socket) => sockets.add(socket));
    const port = await new Promise<number>((resolve) => silent.listen(0, "127.0.0.1", () => resolve((silent.address() as { port: number }).port)));
    try {
      const started = Date.now();
      let opened = false;
      const watching = watchShell({ url: `http://127.0.0.1:${port}`, token: "t", ticketTimeoutMs: 200 }, { onItem: () => {}, onOpen: () => (opened = true) });
      await expect(watching).rejects.toThrow();
      expect(opened).toBe(false);
      expect(Date.now() - started).toBeLessThan(5_000);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => silent.close(resolve));
    }
  });
});

describe("settleThreadCommand", () => {
  const decode = Schema.decodeUnknownSync(Schema.toCodecJson(OrchestrationV2Command));
  it("is a thread.settle command the server's schema takes, back-dated when asked", () => {
    const at = Date.parse("2026-10-28T12:00:00.000Z");
    const command = decode(JSON.parse(JSON.stringify(Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Command))(settleThreadCommand("t-1", at))))) as { type: string; threadId: string; settledAt?: DateTime.Utc };
    expect(command.type).toBe("thread.settle");
    expect(command.threadId).toBe("t-1");
    expect(command.settledAt === undefined ? null : DateTime.toEpochMillis(command.settledAt)).toBe(at);
  });
  it("leaves settledAt to the server by default", () => {
    expect("settledAt" in settleThreadCommand("t-2")).toBe(false);
    expect((decode(JSON.parse(JSON.stringify(Schema.encodeSync(Schema.toCodecJson(OrchestrationV2Command))(settleThreadCommand("t-2"))))) as { type: string }).type).toBe("thread.settle");
  });
});
