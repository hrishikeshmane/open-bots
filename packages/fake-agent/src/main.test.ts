/**
 * The agent over its real wire: main.ts as T3 starts it (node, stdio, one JSON-RPC message a line).
 */
import { spawn } from "node:child_process";
import * as readline from "node:readline";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

interface Update {
  readonly sessionUpdate: string;
  readonly state?: string;
  readonly stopReason?: string;
  readonly error?: { readonly message?: string };
  readonly content?: { readonly text?: string };
}
interface Message {
  readonly id?: number | string;
  readonly method?: string;
  readonly result?: { readonly sessionId?: string };
  readonly params?: { readonly update?: Update };
}

/** Every update of one prompt, in the order sent, up to the idle that ends it. */
async function promptUpdates(text: string): Promise<ReadonlyArray<Update>> {
  const child = spawn(process.execPath, [fileURLToPath(new URL("./main.ts", import.meta.url))], {
    env: { PATH: process.env["PATH"] ?? "", OPEN_BOTS_FAKE_CHUNK_DELAY_MS: "0" },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const exited = new Promise<void>((resolve) => child.once("close", () => resolve()));
  const send = (id: number, method: string, params: unknown) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  const updates: Array<Update> = [];
  try {
    send(1, "initialize", { protocolVersion: 2, info: { name: "test", version: "0" }, capabilities: {} });
    for await (const line of readline.createInterface({ input: child.stdout })) {
      const message = JSON.parse(line) as Message;
      if (message.id === 1) send(2, "session/new", { cwd: process.cwd(), mcpServers: [] });
      if (message.id === 2) send(3, "session/prompt", { sessionId: message.result?.sessionId, prompt: [{ type: "text", text }] });
      const update = message.method === "session/update" ? message.params?.update : undefined;
      if (update === undefined) continue;
      updates.push(update);
      if (update.sessionUpdate === "state_update" && update.state === "idle") return updates;
    }
    throw new Error("the agent closed before the turn ended");
  } finally {
    child.kill();
    await exited;
  }
}

describe("a prompt on the wire", () => {
  for (const text of ["hello there", "/think about it"]) {
    it(`announces the person's message once, before any work and before idle: ${text}`, async () => {
      const kinds = (await promptUpdates(text)).map((update) => update.sessionUpdate);
      expect(kinds[0]).toBe("user_message_chunk");
      expect(kinds.filter((kind) => kind.startsWith("user_message"))).toHaveLength(1);
      expect(kinds.at(-1)).toBe("state_update");
      expect(kinds.length).toBeGreaterThan(2);
    });
  }

  it("ends in idle when the turn fails too, with the reason, so the server doesn't count it as still at work", async () => {
    const last = (await promptUpdates("/fail usage")).at(-1);
    expect(last).toMatchObject({ sessionUpdate: "state_update", state: "idle", stopReason: "error" });
    expect(last?.error?.message).toMatch(/limit/i);
  });

  it("announces the person's own words, not the instructions the server wraps them in", async () => {
    expect((await promptUpdates("hello there"))[0]?.content?.text).toBe("hello there");
  });
});
