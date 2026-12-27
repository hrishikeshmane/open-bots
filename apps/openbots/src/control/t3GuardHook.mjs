// The T3 guard's Claude Code PreToolUse hook (t3Guard/index.mjs): `node t3GuardHook.mjs <route URL>
// <token file> [deadline ms]`, written into the bots settings as `NODE_OPTIONS= NODE_PATH= '<node>'
// '<this>' '<url>' '<token file>' || exit 2`. It posts Claude's hook input to the launcher's
// `POST /v1/t3-guard` with a fresh nonce, believes only an answer whose `mac` (t3Guard/api.mjs
// verdictMac) covers that nonce, and passes it on:
//   none  exit 0, nothing printed: T3's own allowedTools runs the call;
//   ask   exit 0 with `permissionDecision: "ask"`: T3's card goes to the owner;
//   deny  exit 2 with the reason on stderr: the call never runs (Claude shows the model the reason).
// Every other path exits 2 too: a throw, a malformed stdin, a missing token, a non-200 or malformed
// answer, an answer without the route's MAC, a redirect, the launcher down or slow. Claude treats
// any other exit as non-blocking (the call would run), so nothing here may end any other way. It loads
// the launcher's own files beside it and Node's built-ins: nothing a Bot can reach.
//
// The call goes through the launcher's private door, or on a connection checked as it opens (door.mjs):
// another program at the launcher's port gets nothing.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";

import { launcherConnection } from "./door.mjs";
import { freshFetch } from "./freshFetch.mjs";

const MAX_INPUT_BYTES = 8 * 1024 * 1024;
/** Claude's own timeout for the hook is 600 s (t3Guard/api.mjs HOOK_TIMEOUT_S); the launcher answers in milliseconds. */
const DEADLINE_MS = 3_000;
const derive = (token, label) => crypto.createHmac("sha256", token).update(label).digest("base64url");

function block(reason) {
  try {
    fs.writeSync(2, `OpenBots blocked this tool: ${String(reason).replace(/\s+/g, " ").slice(0, 300)}\n`);
  } finally {
    process.exit(2);
  }
}

process.on("uncaughtException", () => block("the guard failed"));
process.on("unhandledRejection", () => block("the guard failed"));

async function main() {
  const [url, tokenFile, deadlineArg] = process.argv.slice(2);
  const deadline = Math.min(DEADLINE_MS, Number.parseInt(deadlineArg ?? "", 10) || DEADLINE_MS);
  setTimeout(() => block("the guard did not answer in time"), deadline);
  if (typeof url !== "string" || !/^http:\/\/127\.0\.0\.1:\d{1,5}\/v1\/t3-guard$/.test(url)) return block("the guard is not configured");
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_INPUT_BYTES) return block("the call is too large to check");
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  const input = JSON.parse(raw);
  if (input === null || typeof input !== "object" || Array.isArray(input) || typeof input.tool_name !== "string") return block("the call could not be read");
  const token = fs.readFileSync(tokenFile, "utf8").trim();
  if (token.length < 32) return block("the guard has no token");
  const nonce = crypto.randomBytes(24).toString("base64url");
  const response = await freshFetch(url, {
    method: "POST",
    headers: { authorization: `Bearer ${derive(token, "openbots t3-guard bearer")}`, "content-type": "application/json", "x-openbots-guard-nonce": nonce },
    body: raw,
    signal: AbortSignal.timeout(deadline),
    createConnection: launcherConnection({ controlDir: path.dirname(tokenFile), port: Number(new URL(url).port) }),
  });
  if (response.status !== 200) return block(`the guard answered ${response.status}`);
  const answer = await response.json();
  const expected = Buffer.from(crypto.createHmac("sha256", derive(token, "openbots t3-guard verdict")).update(JSON.stringify([nonce, answer?.decision, answer?.reason ?? null])).digest("base64url"));
  const mac = Buffer.from(typeof answer?.mac === "string" ? answer.mac : "");
  if (mac.length !== expected.length || !crypto.timingSafeEqual(mac, expected)) return block("the guard's answer is not the launcher's");
  if (answer.decision === "none") process.exit(0);
  if (answer?.decision === "ask") {
    const reason = typeof answer.reason === "string" ? answer.reason.slice(0, 300) : "OpenBots asks you first";
    fs.writeSync(1, JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "ask", permissionDecisionReason: reason } }));
    process.exit(0);
  }
  return block(typeof answer?.reason === "string" && answer.decision === "deny" ? answer.reason : "the guard's answer could not be read");
}

main().catch(() => block("the guard failed"));
