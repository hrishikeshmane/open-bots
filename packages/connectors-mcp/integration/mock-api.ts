/**
 * A tiny local OpenAPI service for the integration test: notes (list/create/delete) and a
 * "messages.send" endpoint. It records every request so the test can prove what Executor sent.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

export interface RecordedRequest {
  readonly method: string;
  readonly path: string;
  readonly body: unknown;
}

export interface MockApi {
  readonly origin: string;
  readonly requests: RecordedRequest[];
  readonly document: Record<string, unknown>;
  close(): Promise<void>;
}

const readBody = async (request: IncomingMessage): Promise<unknown> => {
  const chunks: Buffer[] = [];
  for await (const chunk of request) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  if (text.length === 0) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
};

const openapi = (origin: string): Record<string, unknown> => ({
  openapi: "3.0.3",
  info: { title: "Mock Notes", version: "1.0.0", description: "Local mock API for the open-bots connectors test." },
  servers: [{ url: origin }],
  tags: [{ name: "notes", description: "Notes" }, { name: "messages", description: "Messages" }],
  paths: {
    "/notes": {
      get: {
        operationId: "listNotes",
        tags: ["notes"],
        summary: "List notes",
        responses: { "200": { description: "Notes", content: { "application/json": { schema: { type: "array", items: { $ref: "#/components/schemas/Note" } } } } } },
      },
      post: {
        operationId: "createNote",
        tags: ["notes"],
        summary: "Create a note",
        requestBody: {
          required: true,
          content: { "application/json": { schema: { type: "object", required: ["text"], properties: { text: { type: "string" } } } } },
        },
        responses: { "201": { description: "Created", content: { "application/json": { schema: { $ref: "#/components/schemas/Note" } } } } },
      },
    },
    "/notes/{id}": {
      delete: {
        operationId: "deleteNote",
        tags: ["notes"],
        summary: "Delete a note",
        parameters: [{ name: "id", in: "path", required: true, schema: { type: "string" } }],
        responses: { "204": { description: "Deleted" } },
      },
    },
    "/messages/send": {
      post: {
        operationId: "sendMessage",
        tags: ["messages"],
        summary: "Send a message to someone",
        requestBody: {
          required: true,
          content: {
            "application/json": {
              schema: { type: "object", required: ["to", "body"], properties: { to: { type: "string" }, body: { type: "string" } } },
            },
          },
        },
        responses: { "200": { description: "Sent", content: { "application/json": { schema: { type: "object" } } } } },
      },
    },
  },
  components: {
    schemas: { Note: { type: "object", properties: { id: { type: "string" }, text: { type: "string" } } } },
  },
});

export const startMockApi = async (port = 0): Promise<MockApi> => {
  const requests: RecordedRequest[] = [];
  const notes = new Map<string, string>([["n1", "first note"]]);
  let seq = 1;
  let origin = "";
  const server: Server = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const body = await readBody(request);
    requests.push({ method: request.method ?? "GET", path: url.pathname, body });
    const json = (status: number, value: unknown) => {
      response.writeHead(status, { "content-type": "application/json" });
      response.end(value === undefined ? undefined : JSON.stringify(value));
    };
    if (request.method === "GET" && url.pathname === "/openapi.json") return json(200, openapi(origin));
    if (request.method === "GET" && url.pathname === "/notes") return json(200, [...notes].map(([id, text]) => ({ id, text })));
    if (request.method === "POST" && url.pathname === "/notes") {
      seq += 1;
      const id = `n${seq}`;
      notes.set(id, String((body as { text?: unknown } | undefined)?.text ?? ""));
      return json(201, { id, text: notes.get(id) });
    }
    const match = /^\/notes\/([^/]+)$/.exec(url.pathname);
    if (request.method === "DELETE" && match) {
      notes.delete(match[1] ?? "");
      response.writeHead(204).end();
      return;
    }
    if (request.method === "POST" && url.pathname === "/messages/send") return json(200, { sent: true });
    return json(404, { error: "not found" });
  });
  await new Promise<void>((resolve) => server.listen(port, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    origin,
    requests,
    document: openapi(origin),
    close: () => new Promise((resolve) => server.close(() => resolve())),
  };
};
