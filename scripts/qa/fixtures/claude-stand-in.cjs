#!/usr/bin/env node
// A stand-in `claude` for Connect Claude's QA (scripts/qa/connect-claude-e2e.ts): served by the
// stand-in release host as the "binary", installed by the launcher, and run by it and by T3. It
// never reaches a model or a network. It answers:
//   --version                     "<version> (Claude Code)"
//   auth status --json            { loggedIn } from <store>/.credentials.json
//   auth login                    a sign-in link, then a code on stdin: one starting "qa-good-" signs in
//                                 (a login file in Claude Code's own claude.ai shape, with a new made-up
//                                 token each time, so the real Claude Code reads it too: claude-stub-cli.mjs)
//   the Agent SDK's stream-json   initialize (account signed in or not), any other control request, and a
//                                 turn answered with one line of text
// <store>: CLAUDE_SECURESTORAGE_CONFIG_DIR, else CLAUDE_CONFIG_DIR.
// CommonJS on purpose: installed as `claude`, with no extension.
const fs = require("node:fs");
const path = require("node:path");
const readline = require("node:readline");

const VERSION = process.env.OPEN_BOTS_QA_CLAUDE_VERSION || "2.1.332";
const store = process.env.CLAUDE_SECURESTORAGE_CONFIG_DIR || process.env.CLAUDE_CONFIG_DIR || "";
const credentials = store ? path.join(store, ".credentials.json") : "";
const signedIn = () => credentials !== "" && fs.existsSync(credentials);
const args = process.argv.slice(2);
const out = (value) => process.stdout.write(`${JSON.stringify(value)}\n`);

if (args[0] === "--version" || args[0] === "-v") {
  process.stdout.write(`${VERSION} (Claude Code)\n`);
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  out({ loggedIn: signedIn(), authMethod: signedIn() ? "claude.ai" : "none" });
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "login") {
  process.stdout.write("Opening browser to sign in…\nIf the browser didn't open, visit:\nhttps://claude.ai/oauth/authorize?code=true&client_id=openbots-qa-stand-in&state=qa\nPaste code here if prompted > ");
  const lines = readline.createInterface({ input: process.stdin });
  lines.once("line", (line) => {
    if (line.trim().startsWith("qa-good-") && credentials !== "") {
      fs.mkdirSync(store, { recursive: true });
      const made = () => require("node:crypto").randomBytes(16).toString("hex");
      const login = { standIn: true, claudeAiOauth: { accessToken: `sk-ant-oat01-qa-stand-in-${made()}`, refreshToken: `sk-ant-ort01-qa-stand-in-${made()}`, expiresAt: Date.UTC(2100, 0, 1), scopes: ["user:inference", "user:profile"], subscriptionType: "pro" } };
      fs.writeFileSync(credentials, JSON.stringify(login), { mode: 0o600 });
      process.stdout.write("\nLogin successful.\n");
      process.exit(0);
    }
    process.stdout.write("\nOAuth error: Invalid code\n");
    process.exit(1);
  });
} else if (args.includes("stream-json")) {
  const session = "00000000-0000-4000-8000-000000000001";
  const lines = readline.createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (message.type === "control_request") {
      const response =
        message.request?.subtype === "initialize"
          ? { commands: [], output_style: "default", available_output_styles: ["default"], models: [], account: signedIn() ? { tokenSource: "claude.ai", subscriptionType: "pro", email: "qa@example.invalid" } : { tokenSource: "none" } }
          : {};
      out({ type: "control_response", response: { subtype: "success", request_id: message.request_id, response } });
      return;
    }
    if (message.type === "user") {
      out({ type: "system", subtype: "init", session_id: session, model: "stand-in", tools: [], mcp_servers: [], cwd: process.cwd(), permissionMode: "default", apiKeySource: "none" });
      out({ type: "assistant", session_id: session, message: { id: "msg_qa", type: "message", role: "assistant", model: "stand-in", content: [{ type: "text", text: "Hello from the stand-in." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } } });
      out({ type: "result", subtype: "success", session_id: session, is_error: false, result: "Hello from the stand-in.", duration_ms: 1, duration_api_ms: 1, num_turns: 1, total_cost_usd: 0, usage: { input_tokens: 1, output_tokens: 1 } });
    }
  });
  lines.on("close", () => process.exit(0));
} else {
  process.stderr.write("stand-in claude: nothing to do\n");
  process.exit(2);
}
