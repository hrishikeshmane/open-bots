import { describe, expect, it } from "vite-plus/test";

import { callT3McpTool } from "./t3-mcp.ts";

const env = { T3_ACP_MCP_ENDPOINT: "http://127.0.0.1:4773/mcp", T3_ACP_MCP_AUTHORIZATION: "Bearer t" };

/** A fake MCP endpoint: JSON for initialize, 202 for the notification, `toolResponse` for tools/call. */
function endpoint(toolResponse: (id: string) => Response) {
  const calls: Array<{ method: string; headers: Record<string, string> }> = [];
  const fetchImpl = async (_url: string, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body)) as { id?: string; method: string };
    calls.push({ method: body.method, headers: init?.headers as Record<string, string> });
    if (body.method === "initialize") {
      return new Response(JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18" } }), {
        headers: { "content-type": "application/json", "mcp-session-id": "s-1" },
      });
    }
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
    return toolResponse(body.id ?? "");
  };
  return { calls, fetchImpl };
}

describe("callT3McpTool", () => {
  it("initializes, then calls the tool with the session id and reads an SSE answer", async () => {
    const { calls, fetchImpl } = endpoint(
      (id) =>
        new Response(
          `event: message\ndata: ${JSON.stringify({ jsonrpc: "2.0", id, result: { structuredContent: { status: "saved" } } })}\n\n`,
          { headers: { "content-type": "text/event-stream" } },
        ),
    );
    const result = await callT3McpTool("request_secret", { label: "Key", reason: "Why" }, env, fetchImpl);
    expect(result).toEqual({ ok: true, result: { structuredContent: { status: "saved" } } });
    expect(calls.map((call) => call.method)).toEqual(["initialize", "notifications/initialized", "tools/call"]);
    expect(calls[2]?.headers).toMatchObject({
      authorization: "Bearer t",
      "mcp-session-id": "s-1",
      "mcp-protocol-version": "2025-06-18",
    });
  });

  it("reports tool errors and JSON-RPC errors", async () => {
    const toolError = endpoint(
      (id) =>
        new Response(
          JSON.stringify({ jsonrpc: "2.0", id, result: { isError: true, content: [{ type: "text", text: "parent_not_active" }] } }),
          { headers: { "content-type": "application/json" } },
        ),
    );
    expect(await callT3McpTool("request_secret", {}, env, toolError.fetchImpl)).toEqual({
      ok: false,
      reason: "parent_not_active",
    });
    const rpcError = endpoint(
      (id) =>
        new Response(JSON.stringify({ jsonrpc: "2.0", id, error: { code: -32602, message: "bad input" } }), {
          headers: { "content-type": "application/json" },
        }),
    );
    expect(await callT3McpTool("request_secret", {}, env, rpcError.fetchImpl)).toEqual({ ok: false, reason: "bad input" });
  });

  it("explains a missing bridge without calling anything", async () => {
    const result = await callT3McpTool("request_secret", {}, {}, async () => {
      throw new Error("must not be called");
    });
    expect(result).toEqual({ ok: false, reason: "T3 did not inject its MCP bridge (T3_ACP_MCP_ENDPOINT is unset)" });
  });

  it("turns HTTP failures into a reason", async () => {
    const result = await callT3McpTool("request_secret", {}, env, async () => new Response("no", { status: 401 }));
    expect(result).toEqual({ ok: false, reason: "T3's MCP endpoint answered HTTP 401" });
  });
});
