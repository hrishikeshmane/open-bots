/**
 * Calls one of T3's own MCP tools (server `t3-code`, e.g. `request_secret`)
 * the way T3's `acp-mcp-call` fallback does: T3 injects
 * `T3_ACP_MCP_ENDPOINT` and `T3_ACP_MCP_AUTHORIZATION` into every ACP agent it
 * spawns (packages/provider-acp/src/server/adapter.ts `acpMcpContext`), and the
 * endpoint speaks MCP streamable HTTP. A fresh session per call: initialize,
 * notifications/initialized, tools/call (apps/server/src/mcp/AcpMcpStdioBridge.ts
 * `callAcpMcpTool`). Plain fetch, so it works without spawning the t3 binary.
 */
import type { T3ToolResult } from "./script/engine.ts";

const MCP_PROTOCOL_VERSION = "2025-06-18";

type Fetch = (url: string, init?: RequestInit) => Promise<Response>;

interface Envelope {
  readonly id?: unknown;
  readonly result?: unknown;
  readonly error?: { readonly message?: unknown } | null;
}

/** Reads JSON-RPC payloads (one JSON body or SSE `data:` events) until `stopAt` matches. */
async function readPayloads(response: Response, stopAt?: unknown): Promise<ReadonlyArray<Envelope>> {
  if (response.status === 202 || response.status === 204) {
    await response.body?.cancel().catch(() => undefined);
    return [];
  }
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("text/event-stream")) {
    const text = await response.text();
    if (text.trim().length === 0) return [];
    const parsed = JSON.parse(text) as Envelope | ReadonlyArray<Envelope>;
    return Array.isArray(parsed) ? parsed : [parsed as Envelope];
  }
  const payloads: Array<Envelope> = [];
  const reader = response.body?.getReader();
  if (reader === undefined) return payloads;
  const decoder = new TextDecoder();
  let buffered = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffered += decoder.decode(value, { stream: true });
      let separator = buffered.search(/\r?\n\r?\n/);
      while (separator !== -1) {
        const event = buffered.slice(0, separator);
        buffered = buffered.slice(separator).replace(/^(?:\r?\n){2}/, "");
        const data = event
          .split(/\r?\n/)
          .filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart())
          .join("\n");
        if (data.length > 0) {
          const payload = JSON.parse(data) as Envelope;
          payloads.push(payload);
          if (stopAt !== undefined && payload.id === stopAt) return payloads;
        }
        separator = buffered.search(/\r?\n\r?\n/);
      }
    }
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  return payloads;
}

export async function callT3McpTool(
  tool: string,
  args: Readonly<Record<string, unknown>>,
  env: NodeJS.ProcessEnv = process.env,
  fetchImpl: Fetch = fetch,
): Promise<T3ToolResult> {
  const endpoint = env.T3_ACP_MCP_ENDPOINT;
  const authorization = env.T3_ACP_MCP_AUTHORIZATION;
  if (!endpoint || !authorization) {
    return { ok: false, reason: "T3 did not inject its MCP bridge (T3_ACP_MCP_ENDPOINT is unset)" };
  }
  let sessionId: string | null = null;
  let protocolVersion: string | null = null;
  const send = async (message: { readonly id?: string } & Record<string, unknown>) => {
    const response = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        authorization,
        ...(sessionId === null ? {} : { "mcp-session-id": sessionId }),
        ...(protocolVersion === null ? {} : { "mcp-protocol-version": protocolVersion }),
      },
      body: JSON.stringify(message),
    });
    sessionId = response.headers.get("mcp-session-id") ?? sessionId;
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      throw new Error(`T3's MCP endpoint answered HTTP ${response.status}`);
    }
    const payloads = await readPayloads(response, message.id);
    return payloads.find((payload) => message.id !== undefined && payload.id === message.id);
  };
  try {
    const init = await send({
      jsonrpc: "2.0",
      id: "fake-agent-initialize",
      method: "initialize",
      params: {
        protocolVersion: MCP_PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "open-bots-fake-agent", version: "0.0.1" },
      },
    });
    if (init === undefined || (init.error !== undefined && init.error !== null)) {
      return { ok: false, reason: "T3's MCP endpoint rejected initialization" };
    }
    const version = (init.result as { protocolVersion?: unknown } | undefined)?.protocolVersion;
    if (typeof version === "string") protocolVersion = version;
    await send({ jsonrpc: "2.0", method: "notifications/initialized" });
    const call = await send({
      jsonrpc: "2.0",
      id: "fake-agent-tool-call",
      method: "tools/call",
      params: { name: tool, arguments: args },
    });
    if (call === undefined) return { ok: false, reason: `no answer to tools/call ${tool}` };
    if (call.error !== undefined && call.error !== null) {
      return { ok: false, reason: String(call.error.message ?? JSON.stringify(call.error)) };
    }
    const result = call.result as { isError?: unknown; content?: ReadonlyArray<{ text?: unknown }> } | undefined;
    if (result?.isError === true) {
      const text = result.content?.map((block) => (typeof block.text === "string" ? block.text : "")).join(" ");
      return { ok: false, reason: text?.trim() || `${tool} failed` };
    }
    return { ok: true, result };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
}
