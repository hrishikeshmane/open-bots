/**
 * Minimal MCP server over the stdio transport (newline-delimited JSON-RPC 2.0), bound to a
 * ConnectorGateway. It implements only what a tools-only server needs: initialize, ping,
 * tools/list, tools/call and cancellation. No dependencies, so the CLI can launch it with plain
 * `node` and nothing to install.
 *
 * stdout carries protocol messages only; diagnostics go to stderr and never include tool inputs,
 * results or credentials.
 */
import type { Readable, Writable } from "node:stream";
import type { ConnectorGateway } from "../gateway.ts";

export const SUPPORTED_PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"] as const;
export const SERVER_INFO = { name: "open-bots-connectors", version: "0.1.0" } as const;

type Id = string | number;
interface Request {
  readonly jsonrpc: "2.0";
  readonly id?: Id | null;
  readonly method?: unknown;
  readonly params?: unknown;
}

const INSTRUCTIONS = [
  "Connector tools for this Bot's linked apps (Gmail, Slack, …), named <app>_<tool>.",
  "Each description starts with its class: [read] tools run directly; [write], [outbound],",
  "[destructive] and [financial] tools ask the user first. Never try to reach the connectors",
  "service another way (shell, HTTP, files). If a tool is missing or fails, call connectors_status",
  "and pass its hint to the user. In unattended runs, non-read tools return a `proposal` instead",
  "of running: report it, do not retry.",
].join(" ");

export interface McpServerOptions {
  readonly gateway: ConnectorGateway;
  readonly input: Readable;
  readonly output: Writable;
  readonly log?: (message: string) => void;
  /** Called with the client's self-reported `clientInfo` at `initialize` (e.g. to refuse Codex). */
  readonly onClient?: (client: { readonly name: string; readonly version: string }) => void;
  /** Lines longer than this are rejected (protects memory). */
  readonly maxLineBytes?: number;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

export class McpStdioServer {
  readonly #o: McpServerOptions;
  readonly #inflight = new Map<string, AbortController>();
  #buffer = "";
  #initialized = false;
  #closed: Promise<void>;
  #resolveClosed!: () => void;

  constructor(options: McpServerOptions) {
    this.#o = options;
    this.#closed = new Promise((resolve) => {
      this.#resolveClosed = resolve;
    });
  }

  /** Resolves when the input stream ends and in-flight requests have settled. */
  get closed(): Promise<void> {
    return this.#closed;
  }

  start(): void {
    const input = this.#o.input;
    input.setEncoding("utf8");
    input.on("data", (chunk: string) => this.#onData(chunk));
    input.on("end", () => void this.#drain());
    input.on("close", () => void this.#drain());
  }

  async #drain(): Promise<void> {
    while (this.#inflight.size > 0) await new Promise((resolve) => setTimeout(resolve, 10));
    this.#resolveClosed();
  }

  #log(message: string): void {
    this.#o.log?.(message);
  }

  #send(message: unknown): void {
    this.#o.output.write(`${JSON.stringify(message)}\n`);
  }

  #onData(chunk: string): void {
    this.#buffer += chunk;
    const limit = this.#o.maxLineBytes ?? 8 * 1024 * 1024;
    let newline = this.#buffer.indexOf("\n");
    while (newline !== -1) {
      const line = this.#buffer.slice(0, newline).replace(/\r$/, "");
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line.trim().length > 0) this.#onLine(line);
      newline = this.#buffer.indexOf("\n");
    }
    if (this.#buffer.length > limit) {
      this.#buffer = "";
      this.#send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Message too large" } });
    }
  }

  #onLine(line: string): void {
    let message: unknown;
    try {
      message = JSON.parse(line);
    } catch {
      this.#send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    // JSON-RPC batches were removed from MCP (2025-06-18); refuse them rather than half-support them.
    if (Array.isArray(message)) {
      this.#send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Batch requests are not supported" } });
      return;
    }
    void this.#dispatch(message);
  }

  async #dispatch(raw: unknown): Promise<void> {
    if (!isRecord(raw) || raw.jsonrpc !== "2.0") {
      this.#send({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    const request = raw as unknown as Request;
    // Responses from the client (we never send requests) and notifications.
    if (request.method === undefined) return;
    const id = request.id;
    const isNotification = id === undefined || id === null;
    if (typeof request.method !== "string") {
      if (!isNotification) this.#send({ jsonrpc: "2.0", id, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    if (isNotification) {
      this.#onNotification(request.method, request.params);
      return;
    }
    const key = String(id);
    const controller = new AbortController();
    this.#inflight.set(key, controller);
    try {
      const result = await this.#handle(request.method, request.params, controller.signal);
      if (!controller.signal.aborted) this.#send({ jsonrpc: "2.0", id, result });
    } catch (error) {
      const rpc = error as { code?: number; message?: string };
      this.#send({
        jsonrpc: "2.0",
        id,
        error: { code: typeof rpc.code === "number" ? rpc.code : -32603, message: rpc.message ?? "Internal error" },
      });
    } finally {
      this.#inflight.delete(key);
    }
  }

  #onNotification(method: string, params: unknown): void {
    if (method === "notifications/initialized") {
      this.#initialized = true;
      return;
    }
    if (method === "notifications/cancelled" && isRecord(params) && params.requestId !== undefined) {
      const controller = this.#inflight.get(String(params.requestId));
      if (controller !== undefined) {
        this.#log(`request ${String(params.requestId)} cancelled by client`);
        controller.abort();
      }
    }
  }

  async #handle(method: string, params: unknown, signal: AbortSignal): Promise<unknown> {
    switch (method) {
      case "initialize": {
        const requested = isRecord(params) && typeof params.protocolVersion === "string" ? params.protocolVersion : undefined;
        const info = isRecord(params) && isRecord(params.clientInfo) ? params.clientInfo : {};
        this.#o.onClient?.({
          name: typeof info.name === "string" ? info.name : "",
          version: typeof info.version === "string" ? info.version : "",
        });
        const protocolVersion =
          requested !== undefined && (SUPPORTED_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : SUPPORTED_PROTOCOL_VERSIONS[0];
        return {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: SERVER_INFO,
          instructions: INSTRUCTIONS,
        };
      }
      case "ping":
        return {};
      case "tools/list": {
        const tools = await this.#o.gateway.listTools(signal);
        return {
          tools: tools.map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: tool.inputSchema,
            annotations: tool.annotations,
            _meta: tool.meta,
          })),
        };
      }
      case "tools/call": {
        if (!isRecord(params) || typeof params.name !== "string") {
          throw Object.assign(new Error("tools/call needs a tool name"), { code: -32602 });
        }
        const result = await this.#o.gateway.callTool(params.name, params.arguments, signal);
        // MCP: an unknown tool is a protocol error (-32602), not a tool result.
        if (result.code === "unknown_tool") throw Object.assign(new Error(`Unknown tool: ${params.name}`), { code: -32602 });
        return {
          content: [{ type: "text", text: result.text }],
          ...(result.structured === undefined ? {} : { structuredContent: result.structured }),
          isError: result.isError,
        };
      }
      case "resources/list":
        return { resources: [] };
      case "prompts/list":
        return { prompts: [] };
      default:
        throw Object.assign(new Error(`Method not found: ${method}`), { code: -32601 });
    }
  }

  get initialized(): boolean {
    return this.#initialized;
  }
}
