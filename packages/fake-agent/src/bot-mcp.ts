/**
 * A live MCP call (an `mcp` step with `"live": true`): the fake agent does what Claude does with a
 * Bot folder's `.mcp.json` stdio server: starts the entry exactly as written (its command, its
 * arguments, its environment, in the session's folder, with the Claude config dir its
 * `CONNECTORS_CLAUDE_SETTINGS` names: Claude passes its config dir to stdio servers), says
 * `initialize`, then `tools/call` (or `tools/list`) once, and stops it. QA uses it so a fake turn's Allow reaches
 * the real connectors adapter (and through it the fake Executor), the one path a real Bot's call
 * takes; no model is called. Node built-ins only.
 */
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import type { T3ToolResult } from "./script/engine.ts";

const TIMEOUT_MS = 30_000;

interface StdioEntry {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly env: Readonly<Record<string, string>>;
}

/** The `.mcp.json` entry `server` in `cwd`, or a reason it can't run. */
export function stdioEntry(cwd: string, server: string): StdioEntry | string {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(cwd, ".mcp.json"), "utf8"));
  } catch {
    return "this folder has no readable .mcp.json";
  }
  const entry = (parsed as { mcpServers?: Record<string, unknown> } | null)?.mcpServers?.[server] as Partial<StdioEntry> & { type?: string } | undefined;
  if (entry === undefined || typeof entry.command !== "string" || (entry.type !== undefined && entry.type !== "stdio")) return `.mcp.json has no stdio server "${server}"`;
  const env = typeof entry.env === "object" && entry.env !== null ? (entry.env as Record<string, string>) : {};
  return { command: entry.command, args: Array.isArray(entry.args) ? entry.args.map(String) : [], env };
}

/** One `tools/call` on the folder's `server`; the MCP result as Claude would see it. */
export function callBotMcpTool(cwd: string, server: string, tool: string, args: Readonly<Record<string, unknown>>): Promise<T3ToolResult> {
  return oneRequest(cwd, server, "tools/call", { name: tool, arguments: args });
}

/** The tool names the folder's `server` lists (`tools/list`), as a Bot started there would see them; a reason when it can't start. */
export async function listBotMcpTools(cwd: string, server: string): Promise<ReadonlyArray<string> | string> {
  const answer = await oneRequest(cwd, server, "tools/list", {});
  if (!answer.ok) return answer.reason;
  const tools = (answer.result as { tools?: ReadonlyArray<{ name?: unknown }> } | undefined)?.tools;
  return Array.isArray(tools) ? tools.flatMap((tool) => (typeof tool?.name === "string" ? [tool.name] : [])) : [];
}

function oneRequest(cwd: string, server: string, method: string, params: Readonly<Record<string, unknown>>): Promise<T3ToolResult> {
  const entry = stdioEntry(cwd, server);
  if (typeof entry === "string") return Promise.resolve({ ok: false, reason: entry });
  const settings = entry.env.CONNECTORS_CLAUDE_SETTINGS?.split(":")[0];
  const env: Record<string, string> = {
    PATH: process.env.PATH ?? "",
    ...(process.env.HOME === undefined ? {} : { HOME: process.env.HOME }),
    ...(settings === undefined ? {} : { CLAUDE_CONFIG_DIR: dirname(settings) }),
    ...entry.env,
  };
  return new Promise((resolve) => {
    const child = spawn(entry.command, [...entry.args], { cwd, env, stdio: ["pipe", "pipe", "pipe"] });
    let stderr = "";
    let buffer = "";
    let settled = false;
    const finish = (result: T3ToolResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      child.stdin.end();
      child.kill("SIGTERM");
      resolve(result);
    };
    const timer = setTimeout(() => finish({ ok: false, reason: `no answer from ${server} in ${TIMEOUT_MS / 1000} s` }), TIMEOUT_MS);
    const write = (message: Record<string, unknown>) => child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    child.stdin.on("error", () => undefined);
    child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
      stderr = `${stderr}${chunk}`.slice(-2000);
    });
    child.on("error", (error) => finish({ ok: false, reason: error.message }));
    child.on("exit", (code) => finish({ ok: false, reason: `${server} exited (${code}): ${stderr.trim().split("\n").at(-1) ?? ""}` }));
    child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
      buffer += chunk;
      for (let index = buffer.indexOf("\n"); index !== -1; index = buffer.indexOf("\n")) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        let message: { id?: unknown; result?: unknown; error?: { message?: unknown } };
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message.id === 1) {
          if (message.error) return finish({ ok: false, reason: String(message.error.message ?? "initialize failed") });
          write({ method: "notifications/initialized" });
          write({ id: 2, method, params });
        } else if (message.id === 2) {
          if (message.error) return finish({ ok: false, reason: String(message.error.message ?? `${method} failed`) });
          return finish({ ok: true, result: message.result });
        }
      }
    });
    // Claude's own client name: the adapter blocks Codex clients only.
    write({ id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "fake-agent" } } });
  });
}
