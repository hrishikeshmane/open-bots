// scripts/lib/nativeClaude.mjs offeredTools: the tools a Claude Code request offers, read from the
// request's `tools` and from its deferred-tool texts (verify:computer-offline (l) reads it).
import assert from "node:assert/strict";
import { test } from "node:test";

import { offeredTools } from "../lib/nativeClaude.mjs";

// The two texts as Claude Code 2.1.335 sends them (copied from a request to the suite's stub).
const ADDED = (names) => `The following deferred tools are now available via ToolSearch. Their schemas are NOT loaded — calling them directly will fail with InputValidationError. Use ToolSearch with query "select:<name>[,<name>...]" to load tool schemas before calling them:\n${names.join("\n")}\n\nThis is ambient context — do not narrate it to the user unless they ask or it is directly relevant to their request.`;
const REMOVED = (names) => `The following deferred tools are no longer available. Do not search for them — ToolSearch will return no match:\n${names.join("\n")}\n\nThis is ambient context — do not narrate it to the user unless they ask or it is directly relevant to their request.`;
const BUILT_INS = [{ name: "Bash" }, { name: "Read" }, { name: "ToolSearch" }];

test("an older Claude: the tools are the request's tools", () => {
  assert.deepEqual(offeredTools({ tools: [...BUILT_INS, { name: "mcp__computer__preview_status" }], messages: [] }).sort(), ["Bash", "Read", "ToolSearch", "mcp__computer__preview_status"]);
});

test("a deferred MCP tool named in a message's text is offered, though `tools` holds none", () => {
  const body = { tools: BUILT_INS, messages: [{ role: "user", content: "hi" }, { role: "system", content: ADDED(["WebFetch", "mcp__computer__preview_status", "mcp__computer__preview_confirm"]) }] };
  assert.deepEqual(offeredTools(body).filter((name) => name.startsWith("mcp__")), ["mcp__computer__preview_status", "mcp__computer__preview_confirm"]);
  // The same text as a content block, and in the system prompt.
  assert.ok(offeredTools({ tools: BUILT_INS, messages: [{ role: "user", content: [{ type: "text", text: ADDED(["mcp__computer__preview_status"]) }] }] }).includes("mcp__computer__preview_status"));
  assert.ok(offeredTools({ tools: BUILT_INS, system: [{ type: "text", text: ADDED(["mcp__computer__preview_status"]) }], messages: [] }).includes("mcp__computer__preview_status"));
});

test("a later 'no longer available' takes a tool back, and only that one", () => {
  const body = { tools: BUILT_INS, messages: [{ role: "system", content: ADDED(["mcp__computer__preview_status", "mcp__computer__preview_confirm"]) }, { role: "user", content: "next" }, { role: "system", content: REMOVED(["mcp__computer__preview_confirm"]) }] };
  assert.deepEqual(offeredTools(body).filter((name) => name.startsWith("mcp__")), ["mcp__computer__preview_status"]);
});

test("nothing announced, or the list only quoted in a tool result: no MCP tool is offered", () => {
  assert.deepEqual(offeredTools({ tools: BUILT_INS, messages: [{ role: "user", content: "hi" }] }).filter((name) => name.startsWith("mcp__")), []);
  const quoted = { tools: BUILT_INS, messages: [{ role: "user", content: [{ type: "tool_result", tool_use_id: "t", content: [{ type: "text", text: ADDED(["mcp__computer__preview_status"]) }] }] }] };
  assert.deepEqual(offeredTools(quoted).filter((name) => name.startsWith("mcp__")), []);
  assert.deepEqual(offeredTools({}), []);
});

test("the list ends at the first line that is not a tool name", () => {
  const text = `${ADDED(["mcp__computer__preview_status"])}\nmcp__computer__after_the_note`;
  assert.deepEqual(offeredTools({ messages: [{ role: "system", content: text }] }), ["mcp__computer__preview_status"]);
});
