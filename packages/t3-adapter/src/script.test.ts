import * as http from "node:http";
import type { Socket } from "node:net";

import { describe, expect, it } from "vite-plus/test";

import { watchShell } from "./script.ts";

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
