import { describe, expect, it } from "vite-plus/test";

import { parseScript, parseScriptText, ScriptError } from "./parse.ts";

const steps = (...list: unknown[]) => parseScript({ steps: list }, "t").ops;
const error = (fn: () => unknown) => {
  try {
    fn();
  } catch (cause) {
    expect(cause).toBeInstanceOf(ScriptError);
    return (cause as Error).message;
  }
  throw new Error("expected a ScriptError");
};

describe("parseScript", () => {
  it("compiles the shorthand tool steps", () => {
    expect(steps({ read: "a.ts" }, { search: "TODO" }, { web: "q", sources: ["https://x.example"] })).toEqual([
      { op: "tool", tool: { kind: "read", title: "Read a.ts", rawInput: { path: "a.ts" }, locations: ["a.ts"], ms: 400, status: "completed" } },
      { op: "tool", tool: { kind: "search", title: "Search TODO", rawInput: { pattern: "TODO" }, ms: 400, status: "completed" } },
      {
        op: "tool",
        tool: {
          kind: "search",
          title: "Web search",
          rawInput: { variant: "WebSearch", query: "q" },
          rawOutput: { action: { type: "search", query: "q", sources: [{ type: "url", url: "https://x.example" }] } },
          ms: 400,
          status: "completed",
        },
      },
    ]);
  });

  it("defaults MCP calls to the connectors server and fails them on error", () => {
    const [op] = steps({ mcp: "gmail_users_messages_list", error: "503", ms: 0 });
    expect(op).toMatchObject({
      op: "tool",
      tool: {
        title: "connectors.gmail_users_messages_list",
        rawInput: { server: "connectors", tool: "gmail_users_messages_list", arguments: {} },
        status: "failed",
      },
    });
  });

  it("expands ask: true into the three default options", () => {
    const [op] = steps({ run: "rm -rf x", ask: true, onDecline: [{ say: "kept" }] });
    expect(op).toMatchObject({
      tool: {
        ask: {
          options: [
            { kind: "allow_once", name: "Allow once" },
            { kind: "allow_always", name: "Always allow" },
            { kind: "reject_once", name: "Deny" },
          ],
        },
        onDecline: [{ op: "say", text: "kept" }],
      },
    });
  });

  it("builds a single-field question from the shorthand", () => {
    const [op] = steps({ question: "Which?", options: ["A", "B"], on: { A: [{ say: "a" }] } });
    expect(op).toEqual({
      op: "question",
      question: {
        message: "Which?",
        fields: [{ id: "answer", title: "Question", description: "Which?", options: ["A", "B"], type: "string", required: true }],
        branch: "answer",
        on: { A: [{ op: "say", text: "a" }] },
      },
    });
  });

  it("names the path of what is wrong", () => {
    expect(error(() => steps({ say: "x" }, { mcp: "t", argument: {} }))).toBe('t.steps[1].mcp: unknown option "argument"');
    expect(error(() => steps({ say: "x", think: "y" }))).toBe("t.steps[0]: a step has exactly one kind, found say and think");
    expect(error(() => steps({ run: "ls", onAccept: [] }))).toBe('t.steps[0].run.onAccept: only applies to tools with "ask"');
    expect(error(() => steps({ wait: -1 }))).toBe("t.steps[0].wait: expected a non-negative number of milliseconds");
    expect(error(() => steps({ question: "q", fields: [{ id: "a" }], branch: "b" }))).toBe('t.steps[0].question.branch: no field "b"');
    expect(error(() => steps({ secret: "Key" }))).toBe("t.steps[0].secret.reason: required");
    expect(error(() => steps({ end: "later" }))).toContain("t.steps[0].end: expected one of");
    expect(error(() => parseScript({ name: "other", steps: [] }, "t"))).toBe('t.name: must match the file name "t"');
    expect(error(() => parseScriptText("{", "inline"))).toContain("inline: invalid JSON");
    expect(error(() => parseScript({ steps: [], qa: [{ name: "a", expect: { txt: [] } }] }, "t"))).toBe(
      't.qa[0].expect: unknown key "txt"',
    );
  });

  it("rejects misspelled variables, accepting known ones and question fields anywhere in the script", () => {
    expect(
      steps(
        { say: "{{input}} {{ decision }}" },
        { question: "Which?", options: ["A"], id: "venue", on: { "*": [{ say: "{{answers.venue}}" }] } },
        { secret: "Key", reason: "Why", onSaved: [{ say: "{{secret.status}}" }] },
      ).length,
    ).toBe(3);
    expect(error(() => steps({ say: "hi" }, { mcp: "t", arguments: { to: "{{answer.venue}}" } }))).toBe(
      "t.steps[1].arguments.to: unknown variable {{answer.venue}} (known: {{input}}, {{decision}}, {{secret.status}}, {{from}}, {{intro.apps}})",
    );
    expect(error(() => steps({ run: "x", ask: true, onAccept: [{ say: "{{ answers venue }}" }] }))).toContain(
      "t.steps[0].onAccept[0].say: unknown variable {{answers venue}}",
    );
  });

  it("allows a note on any step", () => {
    expect(steps({ wait: 5, note: "why" })).toEqual([{ op: "wait", ms: 5 }]);
  });
});
