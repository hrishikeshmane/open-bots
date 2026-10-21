import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vite-plus/test";

import { callBotMcpTool, stdioEntry } from "./bot-mcp.ts";

/** A stdio MCP server stand-in: answers initialize and tools/call with what it was started with and called with. */
const SERVER = `
let buffer = "";
process.stdin.setEncoding("utf8").on("data", (chunk) => {
  buffer += chunk;
  for (let i = buffer.indexOf("\\n"); i !== -1; i = buffer.indexOf("\\n")) {
    const message = JSON.parse(buffer.slice(0, i));
    buffer = buffer.slice(i + 1);
    if (message.method === "initialize") process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "stub" } } }) + "\\n");
    if (message.method === "tools/call") {
      const seen = { name: message.params.name, arguments: message.params.arguments, cwd: process.cwd(), configDir: process.env.CLAUDE_CONFIG_DIR, marker: process.env.STUB_MARKER, flag: process.argv[2] };
      process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: message.id, result: { content: [{ type: "text", text: JSON.stringify(seen) }], isError: false } }) + "\\n");
    }
  }
});
`;

describe("live MCP calls (bot-mcp)", () => {
  it("starts the folder's .mcp.json entry as written, in the folder, under the config dir its settings name", async () => {
    const folder = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "fake-agent-mcp-")));
    try {
      const script = path.join(folder, "..", `${path.basename(folder)}-server.mjs`);
      fs.writeFileSync(script, SERVER);
      fs.writeFileSync(
        path.join(folder, ".mcp.json"),
        JSON.stringify({ mcpServers: { connectors: { type: "stdio", command: process.execPath, args: [script, "--flag"], env: { STUB_MARKER: "m1", CONNECTORS_CLAUDE_SETTINGS: "/state/claude-bots/settings.json" } } } }),
      );
      const answer = await callBotMcpTool(folder, "connectors", "gmail_users_messages_send", { to: "a@example.com" });
      expect(answer.ok).toBe(true);
      const seen = JSON.parse(((answer as { result: { content: Array<{ text: string }> } }).result.content[0]!.text));
      expect(seen).toEqual({ name: "gmail_users_messages_send", arguments: { to: "a@example.com" }, cwd: folder, configDir: "/state/claude-bots", marker: "m1", flag: "--flag" });
      fs.rmSync(script);
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });

  it("no .mcp.json, or no such server: a reason, nothing started", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "fake-agent-mcp-"));
    try {
      expect(stdioEntry(folder, "connectors")).toBe("this folder has no readable .mcp.json");
      fs.writeFileSync(path.join(folder, ".mcp.json"), JSON.stringify({ mcpServers: { other: { command: "x" } } }));
      expect(await callBotMcpTool(folder, "connectors", "t", {})).toEqual({ ok: false, reason: '.mcp.json has no stdio server "connectors"' });
    } finally {
      fs.rmSync(folder, { recursive: true, force: true });
    }
  });
});
