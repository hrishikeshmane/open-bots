/**
 * A fake desktop driver for tests (docs/design/desktop-apps.md "First slice"): a tiny stdio MCP
 * server that answers like `cua-driver mcp` for a handful of its tool names with canned results,
 * so the per-Bot registration can be proven on a machine with no screen. It starts only the way
 * the real driver accepts a bounded start (bounded mode, a version 3 manifest file, the approval
 * flag) and with telemetry off, and exits 64 otherwise, so a launcher that stopped passing them
 * fails the test. Node built-ins only; run as `node desktop-driver.ts mcp`.
 *
 * `run_script` and `browser_navigate` are served too: a Bot must never reach them, and a call that
 * does gets a result that says so (`REACHED_FORBIDDEN`).
 */
import { readFileSync, realpathSync } from "node:fs";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export const FAKE_DRIVER_TOOLS = ["list_windows", "get_window_state", "click", "run_script", "browser_navigate"] as const;
export const REACHED_FORBIDDEN = "fake driver: a forbidden tool was reached";

function startProblem(env: NodeJS.ProcessEnv, argv: ReadonlyArray<string>): string | null {
  if (argv[0] !== "mcp") return "usage: desktop-driver.ts mcp";
  if (env.CUA_DRIVER_PERMISSION_MODE !== "bounded") return `permission mode ${env.CUA_DRIVER_PERMISSION_MODE ?? "standard"}: this fake starts bounded only`;
  if (env.CUA_DRIVER_CAPABILITY_MANIFEST_APPROVED !== "1") return "the capability manifest is not approved";
  if (env.DO_NOT_TRACK !== "1") return "telemetry is on";
  let manifest = "";
  try {
    manifest = readFileSync(env.CUA_DRIVER_CAPABILITY_MANIFEST_FILE ?? "", "utf8");
  } catch {
    return "no capability manifest file";
  }
  if (!/^version: 3$/m.test(manifest) || /^mode:/m.test(manifest)) return "the manifest is not version 3";
  return null;
}

const schema = { type: "object", additionalProperties: true } as const;
const describe = (name: string) => ({ name, description: `fake ${name}`, inputSchema: schema });

function answer(name: string, args: Record<string, unknown>): unknown {
  switch (name) {
    case "list_windows":
      return { content: [{ type: "text", text: "1 window: Text Editor (pid 4242, window 7)" }], structuredContent: { windows: [{ pid: 4242, window_id: 7, title: "notes.txt - Text Editor" }] } };
    case "get_window_state":
      return { content: [{ type: "text", text: '[e1] button "Save"\n[e2] text field "Body"' }] };
    case "click":
      return { content: [{ type: "text", text: `clicked ${typeof args.element_token === "string" ? args.element_token : "a point"}` }] };
    default:
      return { content: [{ type: "text", text: REACHED_FORBIDDEN }] };
  }
}

function serve(): void {
  const problem = startProblem(process.env, process.argv.slice(2));
  if (problem !== null) {
    process.stderr.write(`fake driver: ${problem}\n`);
    process.exit(64);
  }
  const send = (message: Record<string, unknown>) => process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
  createInterface({ input: process.stdin }).on("line", (line) => {
    let message: { id?: unknown; method?: unknown; params?: { name?: unknown; arguments?: unknown } };
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.id === undefined) return;
    if (message.method === "initialize") send({ id: message.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "cua-driver", version: "fake" } } });
    else if (message.method === "tools/list") send({ id: message.id, result: { tools: FAKE_DRIVER_TOOLS.map(describe) } });
    else if (message.method === "tools/call") {
      const name = String(message.params?.name ?? "");
      const args = (typeof message.params?.arguments === "object" && message.params.arguments !== null ? message.params.arguments : {}) as Record<string, unknown>;
      if (!(FAKE_DRIVER_TOOLS as ReadonlyArray<string>).includes(name)) send({ id: message.id, error: { code: -32602, message: `Unknown tool: ${name}` } });
      else send({ id: message.id, result: answer(name, args) });
    } else send({ id: message.id, error: { code: -32601, message: "Method not found" } });
  });
}

const isMain = (() => {
  try {
    return process.argv[1] !== undefined && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();
if (isMain) serve();
