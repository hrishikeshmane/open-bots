// The stub Messages API the real-Claude browser scripts run against (scripts/qa/fixtures/claude-stub-model.mjs).
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";

import { REFUSED_TOKEN_BODY, startClaudeStubModel } from "../qa/fixtures/claude-stub-model.mjs";

let stub;
before(async () => {
  stub = await startClaudeStubModel();
});
after(async () => {
  await stub.close();
});

const TOOLS = [{ name: "Bash", description: "x", input_schema: { type: "object" } }];
const ask = (body, { token = "tok-a", path = "/v1/messages?beta=true", method = "POST" } = {}) =>
  fetch(`${stub.url}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: method === "POST" ? JSON.stringify(body) : undefined });
/** The streamed answer's text and tool calls. */
const read = async (response) => {
  const text = await response.text();
  const events = text.split("\n").filter((line) => line.startsWith("data: ")).map((line) => JSON.parse(line.slice(6)));
  const words = events.filter((event) => event.delta?.type === "text_delta").map((event) => event.delta.text).join("");
  const calls = events.filter((event) => event.delta?.type === "input_json_delta").map((event) => JSON.parse(event.delta.partial_json));
  return { status: response.status, words, calls };
};
const user = (text) => ({ role: "user", content: [{ type: "text", text }] });

describe("the Claude stub model", () => {
  it("answers any other route 404 with its method and path, and keeps it", async () => {
    const response = await ask({}, { path: "/api/oauth/profile", method: "GET" });
    assert.equal(response.status, 404);
    assert.match((await response.json()).error.message, /no route GET \/api\/oauth\/profile/);
    assert.deepEqual(stub.unknown.map((entry) => `${entry.method} ${entry.path}`), ["GET /api/oauth/profile"]);
  });

  it("answers a turn with one line of text when nothing is told", async () => {
    const answer = await read(await ask({ tools: TOOLS, messages: [user("hello")] }));
    assert.equal(answer.words, "Hello from the stub model.");
  });

  it("asks for the command told, then keeps what Claude sends back", async () => {
    stub.next({ kind: "run", command: "echo hi" });
    const first = await read(await ask({ tools: TOOLS, messages: [user("run it")] }));
    assert.deepEqual(first.calls, [{ command: "echo hi", description: "Run the command asked for" }]);
    const second = await read(await ask({ tools: TOOLS, messages: [user("run it"), { role: "assistant", content: [] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: "hi" }] }] }));
    assert.equal(second.words, "Ran it.");
    assert.deepEqual(stub.results.at(-1), { command: "echo hi", isError: false, text: "hi" });
  });

  it("says it couldn't run a call Claude refused", async () => {
    stub.next({ kind: "run", command: "rm x" });
    await read(await ask({ tools: TOOLS, messages: [user("remove it")] }));
    const told = await read(await ask({ tools: TOOLS, messages: [user("remove it"), { role: "assistant", content: [] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "t", is_error: true, content: "Permission to use Bash has been denied." }] }] }));
    assert.equal(told.words, "I couldn't run it.");
    assert.equal(stub.results.at(-1).isError, true);
  });

  it("keeps a call's result though Claude puts a note after it, once, and says which tagged turns the conversation holds", async () => {
    stub.next({ kind: "calls", tag: "first-tag", rounds: [[{ name: "Bash", input: { command: "a" } }]] }, { kind: "calls", tag: "second-tag", rounds: [[{ name: "Bash", input: { command: "b" } }]] });
    const result = (id, text) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content: text }] });
    const said = { role: "assistant", content: [] };
    const from = stub.results.length;
    await read(await ask({ tools: TOOLS, messages: [user("first-tag")] }));
    await read(await ask({ tools: TOOLS, messages: [user("first-tag"), said, result("t1", "one"), user("a note")] }));
    await read(await ask({ tools: TOOLS, messages: [user("first-tag"), said, result("t1", "one"), user("a note"), said, user("second-tag")] }));
    assert.deepEqual(stub.results.slice(from).map((entry) => entry.text), ["one"]);
    assert.deepEqual(stub.turns.at(-2).results.map((entry) => entry.text), ["one"]);
    assert.deepEqual([stub.turns.at(-2).carries, stub.turns.at(-1).carries], [["first-tag"], ["first-tag", "second-tag"]]);
  });

  it("asks for a forced command even when Claude offers no tool, but never in a side request", async () => {
    stub.next({ kind: "run", command: "true", force: true });
    const title = await read(await ask({ system: "Write a short title for this conversation", messages: [user("x")] }));
    assert.equal(title.words, "Stub title");
    const forced = await read(await ask({ system: "x".repeat(5000), messages: [user("run it anyway")] }));
    assert.deepEqual(forced.calls, [{ command: "true", description: "Run the command asked for" }]);
    assert.equal(stub.log.at(-1).tools, 0);
  });

  it("refuses a turn told to, with the API's body for an ended claude.ai sign-in", async () => {
    stub.next({ kind: "refuse" });
    const response = await ask({ tools: TOOLS, messages: [user("refuse me")] });
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), REFUSED_TOKEN_BODY);
    // Claude asking again with the same messages is the same turn, not the next one told.
    stub.next({ kind: "answer", text: "next" });
    assert.equal((await ask({ tools: TOOLS, messages: [user("refuse me")] })).status, 401);
    assert.equal((await read(await ask({ tools: TOOLS, messages: [user("refuse me"), user("again")] }))).words, "next");
  });

  it("fails a turn told to (500 api_error by default)", async () => {
    stub.next({ kind: "fail" });
    const response = await ask({ tools: TOOLS, messages: [user("fail me")] });
    assert.equal(response.status, 500);
    assert.equal((await response.json()).error.type, "api_error");
  });

  it("revoke refuses every token seen so far, and answers a new sign-in's", async () => {
    stub.revoke();
    assert.equal((await ask({ tools: TOOLS, messages: [user("after revoke")] }, { token: "tok-a" })).status, 401);
    assert.equal((await read(await ask({ tools: TOOLS, messages: [user("new sign-in")] }, { token: "tok-b" }))).words, "Hello from the stub model.");
    assert.ok(stub.log.every((entry) => !JSON.stringify(entry).includes("tok-")), "no token is kept, only its hash");
  });
});
