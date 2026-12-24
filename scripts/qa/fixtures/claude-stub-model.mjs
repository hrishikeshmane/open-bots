// A stand-in for Anthropic's Messages API on 127.0.0.1, for QA scripts that run the REAL Claude Code
// (scripts/qa/fixtures/claude-stub-cli.mjs points it here): no model, no network, no credentials.
// Told what each turn does, in order (`next`); a turn with nothing queued answers one line of text:
//   { kind: "answer", text }      one text reply;
//   { kind: "run", command, force?, name?, input? }  asks for a Bash call (`command`): Claude itself raises the
//                                 approval card and runs it in its sandbox; once the result comes back,
//                                 says "Ran it." ("I couldn't run it." when the call was refused or
//                                 failed); the result is kept in `results`, word for word.
//                                 `name` and `input`: another tool, or Bash with an input of its own
//                                 (`command` is then only the result's label);
//                                 `force`: asked for even when Claude offers no tool at all (a
//                                 locked-down Bot is offered none), as the offline suite's (size-lock);
//   { kind: "calls", rounds }     asks for the tool calls of each round in turn (`rounds`: lists of
//                                 `{ name, input }`; a round's calls go out together, as Claude's
//                                 parallel calls do); each result is kept in `results`, and the turn
//                                 ends "Done." after the last round. `tag`: words of the message it
//                                 answers, whatever else runs meanwhile (two chats at once). `pauseMs`:
//                                 how long the model thinks before each round after the first;
//   { kind: "refuse" }            this turn's token is refused, the way the API refuses an expired or
//                                 revoked claude.ai token (401 authentication_error, the message the
//                                 API sends);
//   { kind: "fail", status?, type?, message? }  the API fails the turn (default 500 api_error).
// `revoke()` refuses every token seen so far, for good (a sign-in that ended on the account's side);
// a token first seen after it (a new sign-in) is answered again.
// Only `POST /v1/messages` and `POST /v1/messages/count_tokens` are routes: any other request is
// answered 404 with its method and path named, and kept in `unknown` (never silence). Every request
// is kept in `log`, which is how a script shows that nothing else was asked for.
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";

/** The body the API sends for a claude.ai token it no longer accepts (Claude Code's own log quotes it). */
export const REFUSED_TOKEN_BODY = Object.freeze({ type: "error", error: { type: "authentication_error", message: "OAuth token has expired. Please obtain a new token or refresh your existing token." } });

const usage = { input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };

/** The text of a message's content (a string, or its text blocks). */
const textOf = (content) =>
  typeof content === "string" ? content : Array.isArray(content) ? content.filter((block) => block?.type === "text").map((block) => String(block.text ?? "")).join("\n") : "";
/** The tool results in a message's content. */
const resultsOf = (content) => (Array.isArray(content) ? content.filter((block) => block?.type === "tool_result") : []);
/** What a credential header names, hashed: the same token is the same id, and no token is ever kept. */
const tokenId = (headers) => {
  const raw = headers.authorization ?? headers["x-api-key"] ?? "";
  return raw === "" ? null : crypto.createHash("sha256").update(String(raw)).digest("hex").slice(0, 12);
};

/**
 * Starts the stub. `{ port = 0, logFile? }` → `{ url, port, next(...turns), revoke(), log, unknown,
 * results, turns, close() }`. `logFile`: each request also appended there as one JSON line.
 */
export async function startClaudeStubModel({ port = 0, logFile } = {}) {
  /** Turns told but not started yet, in order. */
  const queue = [];
  /** Turns told with a `tag`, for as long as the stub runs. */
  const tagged = [];
  const revoked = new Set();
  const log = [];
  const unknown = [];
  /** Each "run" turn's tool result as Claude sent it back: `{ command, isError, text }`. */
  const results = [];
  /** Each turn started: `{ kind, prompt }` (the person's words the turn answers); a "calls" turn is `over` once its last round is answered; its own `results` in order; a tagged one `carries` the tags its conversation holds. */
  const turns = [];
  let current = null;
  let serial = 0;
  const record = (entry) => {
    log.push(entry);
    if (logFile) fs.appendFileSync(logFile, `${JSON.stringify(entry)}\n`, { mode: 0o600 });
  };
  const json = (res, status, body) => res.writeHead(status, { "content-type": "application/json", connection: "close" }).end(JSON.stringify(body));
  const stream = (res, blocks, stop) => {
    serial += 1;
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "close" });
    const send = (event, data) => res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    send("message_start", { type: "message_start", message: { id: `msg_stub_${serial}`, type: "message", role: "assistant", model: "claude-stub", content: [], stop_reason: null, stop_sequence: null, usage } });
    blocks.forEach((block, index) => {
      if (block.type === "text") {
        send("content_block_start", { type: "content_block_start", index, content_block: { type: "text", text: "" } });
        send("content_block_delta", { type: "content_block_delta", index, delta: { type: "text_delta", text: block.text } });
      } else {
        send("content_block_start", { type: "content_block_start", index, content_block: { type: "tool_use", id: block.id, name: block.name, input: {} } });
        send("content_block_delta", { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(block.input) } });
      }
      send("content_block_stop", { type: "content_block_stop", index });
    });
    send("message_delta", { type: "message_delta", delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 5 } });
    send("message_stop", { type: "message_stop" });
    res.end();
  };

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      const at = new Date().toISOString();
      const route = (req.url ?? "").split("?")[0];
      const token = tokenId(req.headers);
      if (req.method !== "POST" || (route !== "/v1/messages" && route !== "/v1/messages/count_tokens")) {
        const entry = { at, method: req.method, path: route, token, answer: 404 };
        unknown.push(entry);
        record(entry);
        json(res, 404, { type: "error", error: { type: "not_found_error", message: `claude stub model: no route ${req.method} ${route}` } });
        return;
      }
      if (route === "/v1/messages/count_tokens") {
        record({ at, method: req.method, path: route, token, answer: 200 });
        json(res, 200, { input_tokens: 10 });
        return;
      }
      let body = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        // not JSON: counted as a side request below
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const last = messages.at(-1);
      // A turn's own requests offer tools; Claude's side requests (a title, a summary) offer none.
      const offered = Array.isArray(body.tools) ? body.tools.length : 0;
      // Claude Code's side requests (a title, a summary) carry a short system prompt of their own; a
      // turn's carries Claude Code's whole one (tens of KB), even when it offers no tool.
      const system = JSON.stringify(body.system ?? "").length;
      const side = system < 4000;
      const forced = !side && (queue[0]?.force === true || (current?.force === true && current.asked === true && current.done !== true));
      const main = offered > 0 || forced;
      const fresh = main && last?.role === "user" && resultsOf(last.content).length === 0;
      if (token !== null && revoked.has(token)) {
        record({ at, method: req.method, path: route, token, model: body.model ?? null, main, answer: 401, why: "revoked" });
        json(res, 401, REFUSED_TOKEN_BODY);
        return;
      }
      if (!main) {
        record({ at, method: req.method, path: route, token, model: body.model ?? null, main, tools: offered, system, answer: 200 });
        stream(res, [{ type: "text", text: "Stub title" }], "end_turn");
        return;
      }
      // Claude asks again with the same messages after a refusal or a failure (a retry, a token
      // refresh): that is the same turn, never the next one told.
      // A turn told by its tag: the one whose tag the conversation names last.
      const said = JSON.stringify(messages);
      const byTag = tagged.map((turn) => ({ turn, at: said.lastIndexOf(turn.tag) })).filter((each) => each.at >= 0).sort((a, b) => b.at - a.at)[0]?.turn;
      const key = crypto.createHash("sha256").update(JSON.stringify(messages)).digest("hex");
      if (byTag !== undefined && byTag.told === undefined) {
        byTag.told = { kind: byTag.kind, prompt: byTag.tag, carries: tagged.filter((turn) => said.includes(turn.tag)).map((turn) => turn.tag) };
        turns.push(byTag.told);
      } else if (byTag === undefined && ((fresh && key !== current?.key) || current === null)) {
        current = { ...(queue.shift() ?? { kind: "answer", text: "Hello from the stub model." }), prompt: textOf(last?.content), asked: false, key };
        current.told = { kind: current.kind, prompt: current.prompt };
        turns.push(current.told);
      }
      const turn = byTag ?? current;
      const answer = turn.kind === "refuse" ? 401 : turn.kind === "fail" ? (turn.status ?? 500) : 200;
      record({ at, method: req.method, path: route, token, model: body.model ?? null, main, tools: offered, system, turn: turn.kind, answer });
      if (turn.kind === "refuse") return void json(res, 401, REFUSED_TOKEN_BODY);
      if (turn.kind === "fail") return void json(res, turn.status ?? 500, { type: "error", error: { type: turn.type ?? "api_error", message: turn.message ?? "Internal server error" } });
      if (turn.kind === "run") {
        const back = resultsOf(last?.content);
        if (!turn.asked) {
          turn.asked = true;
          return void stream(res, [{ type: "tool_use", id: `toolu_stub_${serial + 1}`, name: turn.name ?? "Bash", input: turn.input ?? { command: turn.command, description: "Run the command asked for" } }], "tool_use");
        }
        turn.done = true;
        for (const block of back) results.push({ command: turn.command, isError: block.is_error === true, text: typeof block.content === "string" ? block.content : textOf(block.content) });
        // What the Bot says next follows what it was told: a refused or failed call is not "Ran it.".
        const refused = back.length === 0 || back.some((block) => block.is_error === true);
        return void stream(res, [{ type: "text", text: refused ? "I couldn't run it." : "Ran it." }], "end_turn");
      }
      if (turn.kind === "calls") {
        turn.round ??= 0;
        // Claude Code may put a note of its own in a message after the results: all since the last call.
        for (const block of messages.slice(messages.findLastIndex((message) => message?.role === "assistant") + 1).flatMap((message) => resultsOf(message?.content))) {
          const result = { command: null, id: block.tool_use_id, isError: block.is_error === true, text: typeof block.content === "string" ? block.content : textOf(block.content) };
          results.push(result);
          (turn.told.results ??= []).push(result);
        }
        const calls = turn.rounds[turn.round];
        if (calls === undefined) turn.told.over = true;
        if (calls === undefined) return void stream(res, [{ type: "text", text: "Done." }], "end_turn");
        turn.round += 1;
        // The ids are made as the calls go out: another chat's may go out during the pause.
        const send = () => stream(res, calls.map((call, index) => ({ type: "tool_use", id: `toolu_stub_${serial + 1}_${index}`, name: call.name, input: call.input })), "tool_use");
        return void setTimeout(send, turn.round > 1 ? (turn.pauseMs ?? 0) : 0);
      }
      return void stream(res, [{ type: "text", text: turn.text ?? "Hello from the stub model." }], "end_turn");
    });
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  const bound = server.address().port;
  return {
    url: `http://127.0.0.1:${bound}`,
    port: bound,
    log,
    unknown,
    results,
    turns,
    /** Queues what the next turns do, in order. */
    next: (...told) => {
      for (const turn of told) (typeof turn.tag === "string" ? tagged : queue).push(turn);
    },
    /** Forgets the turns told that no message reached (one that was stopped before the model). */
    drop: () => {
      queue.length = 0;
    },
    /** Refuses every token seen so far (the sign-in ended); a new sign-in's token is answered. */
    revoke: () => {
      for (const entry of log) if (entry.token) revoked.add(entry.token);
    },
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}
