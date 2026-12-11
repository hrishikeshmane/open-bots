import * as Effect from "effect/Effect";
import { describe, expect, it } from "vite-plus/test";

import type * as AcpSchema from "effect-acp/schema";

import { endParagraph, interpolate, mcpResultStatus, runScript, wholeFilePatch, type ScriptHost } from "./engine.ts";
import { parseScript } from "./parse.ts";
import { run, streamedText, testHost } from "./testHost.ts";
import type { Ops } from "./types.ts";

const ops = (steps: unknown[]): Ops => parseScript({ steps }, "test").ops;

const toolUpdates = (updates: ReadonlyArray<{ sessionUpdate: string }>) =>
  updates.filter((update) => update.sessionUpdate === "tool_call_update") as unknown as ReadonlyArray<{
    toolCallId: string;
    status?: string;
    rawInput?: unknown;
    rawOutput?: unknown;
    title?: string;
    kind?: string;
    content?: unknown;
    locations?: unknown;
    _meta?: unknown;
  }>;

describe("say and think", () => {
  it("streams word chunks under one message id and ends on a paragraph boundary", async () => {
    const { outcome, updates, recorded } = await run(ops([{ say: "Morning. Two things need you." }]));
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Morning. Two things need you.\n\n"]);
    const ids = new Set(updates.map((update) => (update as { messageId?: string }).messageId));
    expect(ids).toEqual(new Set(["t-msg-1"]));
    expect(recorded.filter((entry) => entry.kind === "sleep").length).toBe(updates.length);
  });

  it("gives every say its own message and thoughts their own kind", async () => {
    const { updates } = await run(ops([{ think: "Hmm" }, { say: "One" }, { say: "Two", chunkMs: 0 }]));
    expect(streamedText(updates, "agent_thought_chunk")).toEqual(["Hmm\n\n"]);
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["One\n\n", "Two\n\n"]);
  });

  it("stops streaming when Stop arrives", async () => {
    const { outcome, updates } = await run(ops([{ say: "a b c d e f g h" }, { say: "never" }]), { cancelAtMs: 30 });
    expect(outcome).toEqual({ type: "done", stopReason: "cancelled" });
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["a b c "]);
  });
});

describe("tools", () => {
  it("runs tool steps together: every permission request is pending at once, each branches on its own answer", async () => {
    const steps = ops([
      {
        together: [
          { edit: "notes/a.md", newText: "A", ask: true, onAccept: [{ say: "Wrote a." }], onDecline: [{ say: "Skipped a." }] },
          { edit: "notes/b.md", newText: "B", ask: true, onAccept: [{ say: "Wrote b." }], onDecline: [{ say: "Skipped b." }] },
        ],
      },
      { say: "Done." },
    ]);
    // A host that answers nothing until both requests are out: a serial engine would never finish.
    const { host, recorded } = testHost();
    const waiting: Array<(choice: string) => void> = [];
    const answers = ["allow_once", "reject_once"];
    const asking: ScriptHost<never> = {
      ...host,
      requestPermission: () =>
        Effect.callback<AcpSchema.RequestPermissionResponse>((resume) => {
          waiting.push((optionId) => resume(Effect.succeed({ outcome: { outcome: "selected", optionId } })));
          if (waiting.length === 2) waiting.forEach((answer, index) => answer(answers[index]!));
        }),
    };
    const outcome = await Effect.runPromise(runScript(steps, asking, { idPrefix: "t", cwd: "/work", chunkMs: 0, vars: {} }));
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
    expect(waiting).toHaveLength(2);
    const updates = recorded.flatMap((entry) => (entry.kind === "update" ? [entry.update] : []));
    expect(new Set(streamedText(updates, "agent_message_chunk"))).toEqual(new Set(["Wrote a.\n\n", "Skipped b.\n\n", "Done.\n\n"]));
    expect(() => ops([{ together: [{ edit: "a.md", newText: "A" }] }])).toThrow(/at least two/);
    expect(() => ops([{ together: [{ say: "hi" }, { edit: "a.md", newText: "A" }] }])).toThrow(/only tool steps/);
  });

  it("leaves a permission request open when asked to: the tool never runs, the turn goes on (RC-05)", async () => {
    const { outcome, updates, recorded } = await run(
      ops([{ edit: "MEMORY.md", oldText: "# Memory\n", newText: "# Memory\n\n- Lisbon\n", ask: { leaveOpen: true } }, { say: "Asked." }]),
      { permission: ["reject_once"] },
    );
    expect(recorded.filter((entry) => entry.kind === "permission")).toHaveLength(1);
    // Only the pending report: no in_progress, no completed, no failed (a decline would fail it).
    expect(toolUpdates(updates).map((update) => update.status)).toEqual(["pending"]);
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Asked.\n\n"]);
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
    expect(() => ops([{ edit: "MEMORY.md", newText: "x", ask: { leaveOpen: "yes" } }])).toThrow(/leaveOpen/);
  });

  it("runs a command through pending, in_progress and completed", async () => {
    const { updates } = await run(ops([{ run: "ls", output: "a\n", ms: 250 }]));
    expect(toolUpdates(updates)).toEqual([
      { sessionUpdate: "tool_call_update", toolCallId: "t-tool-1", title: "ls", kind: "execute", rawInput: { command: "ls" }, status: "pending" },
      { sessionUpdate: "tool_call_update", toolCallId: "t-tool-1", status: "in_progress" },
      {
        sessionUpdate: "tool_call_update",
        toolCallId: "t-tool-1",
        status: "completed",
        rawOutput: { exitCode: 0, stdout: "a\n", stderr: "" },
      },
    ]);
  });

  it("tags MCP calls the way T3 recovers their identity", async () => {
    const { updates } = await run(ops([{ mcp: "gmail_users_messages_send", arguments: { to: "a@example.com" }, ms: 0 }]));
    const [start, done] = toolUpdates(updates);
    expect(start).toMatchObject({
      kind: "other",
      title: "connectors.gmail_users_messages_send",
      rawInput: { server: "connectors", tool: "gmail_users_messages_send", arguments: { to: "a@example.com" } },
      _meta: { is_mcp_tool_call: true },
    });
    expect(done?.rawOutput).toEqual({
      result: { content: [{ type: "text", text: '{"ok":true}' }], structuredContent: { ok: true } },
    });
  });

  it("a live MCP call goes out once, after the Allow, and its answer is the output", async () => {
    const answer = { content: [{ type: "text", text: "The owner edited the body before it went." }], isError: false };
    const steps = [{ mcp: "gmail_users_messages_send", live: true, arguments: { to: "a@example.com", body: "Hi" }, ask: true, ms: 0, onAccept: [{ say: "Sent." }] }];
    const { updates, recorded } = await run(ops(steps), { mcp: () => ({ ok: true, result: answer }) });
    const calls = recorded.filter((entry) => entry.kind === "mcp");
    expect(calls).toEqual([{ kind: "mcp", server: "connectors", tool: "gmail_users_messages_send", args: { to: "a@example.com", body: "Hi" } }]);
    expect(recorded.findIndex((entry) => entry.kind === "permission")).toBeLessThan(recorded.findIndex((entry) => entry.kind === "mcp"));
    expect(toolUpdates(updates).at(-1)).toMatchObject({ status: "completed", rawOutput: { result: answer } });
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Sent.\n\n"]);
    // Declined: nothing goes out.
    const declined = await run(ops(steps), { permission: ["reject_once"], mcp: () => ({ ok: true, result: answer }) });
    expect(declined.recorded.some((entry) => entry.kind === "mcp")).toBe(false);
    // An error answer, or no server, fails the call.
    const failed = await run(ops(steps), { mcp: () => ({ ok: true, result: { content: [{ type: "text", text: "no" }], isError: true } }) });
    expect(toolUpdates(failed.updates).at(-1)).toMatchObject({ status: "failed" });
    const missing = await run(ops(steps), { mcp: () => ({ ok: false, reason: "this folder has no readable .mcp.json" }) });
    expect(toolUpdates(missing.updates).at(-1)).toMatchObject({ status: "failed", rawOutput: { error: { message: "this folder has no readable .mcp.json" } } });
    expect(() => ops([{ mcp: "x_y", live: true, output: { ok: true } }])).toThrow(/a live call's output is the server's answer/);
  });

  it("reports MCP errors as failed calls", async () => {
    const { updates } = await run(ops([{ mcp: "gmail_users_messages_list", error: "503", ms: 0 }]));
    expect(toolUpdates(updates).at(-1)).toMatchObject({ status: "failed", rawOutput: { error: { message: "503" } } });
  });

  it("reports edits as v2 diffs with absolute paths", async () => {
    const { updates } = await run(ops([{ edit: "notes.md", oldText: "a\n", newText: "b\n", ms: 0 }]));
    const [start] = toolUpdates(updates);
    expect(start?.locations).toEqual([{ path: "/work/notes.md" }]);
    expect(start?.content).toEqual([
      {
        type: "diff",
        changes: [{ operation: "modify", path: "/work/notes.md" }],
        patch: { format: "git_patch", text: wholeFilePatch("notes.md", "a\n", "b\n") },
      },
    ]);
  });
});

describe("permission requests", () => {
  const ask = (permission: ReadonlyArray<string>, extra: Record<string, unknown> = {}) =>
    run(
      ops([
        {
          mcp: "slack_chat_post_message",
          arguments: { channel: "#ops" },
          ask: { description: "Ask first" },
          ms: 0,
          onAccept: [{ say: "Posted ({{decision}})" }],
          onDecline: [{ say: "Not posted ({{decision}})" }],
          ...extra,
        },
        { say: "after" },
      ]),
      { permission },
    );

  it("asks about the same tool call it reported, with the three default options", async () => {
    const { recorded, updates } = await ask(["allow_once"]);
    const permission = recorded.find((entry) => entry.kind === "permission");
    expect(permission?.kind === "permission" && permission.request).toMatchObject({
      title: "connectors.slack_chat_post_message",
      description: "Ask first",
      subject: { type: "tool_call", toolCall: { toolCallId: "t-tool-1", status: "pending" } },
      options: [
        { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
        { optionId: "allow_always", kind: "allow_always", name: "Always allow" },
        { optionId: "reject_once", kind: "reject_once", name: "Deny" },
      ],
    });
    expect(toolUpdates(updates).at(-1)?.status).toBe("completed");
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Posted (accept)\n\n", "after\n\n"]);
  });

  it("treats Always allow as accept", async () => {
    const { updates } = await ask(["allow_always"]);
    expect(streamedText(updates, "agent_message_chunk")[0]).toBe("Posted (accept)\n\n");
  });

  it("fails the tool and takes the decline branch, then continues", async () => {
    const { updates, outcome } = await ask(["reject_once"]);
    expect(toolUpdates(updates).at(-1)).toMatchObject({
      status: "failed",
      rawOutput: { error: { message: "The user declined this tool call." } },
    });
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Not posted (decline)\n\n", "after\n\n"]);
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
  });

  it("ends the turn cancelled when the request is cancelled and there is no onCancel", async () => {
    const { updates, outcome } = await ask(["cancelled"]);
    expect(outcome).toEqual({ type: "done", stopReason: "cancelled" });
    expect(streamedText(updates, "agent_message_chunk")).toEqual([]);
  });

  it("runs onCancel when it is given", async () => {
    const { outcome, updates } = await ask(["cancelled"], { onCancel: [{ say: "Cancelled." }] });
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Cancelled.\n\n", "after\n\n"]);
  });
});

describe("questions", () => {
  const question = ops([
    {
      question: "Which venue?",
      fields: [
        { id: "venue", title: "Venue", options: ["Lisbon", "Porto"] },
        { id: "notes", title: "Notes", required: false },
        { id: "ok", title: "OK?", type: "boolean" },
      ],
      on: {
        Lisbon: [{ say: "Lisbon, notes: {{answers.notes}}" }],
        "*": [{ say: "Other: {{answers.venue}}" }],
      },
      onDecline: [{ say: "Declined" }],
    },
  ]);

  it("sends a form elicitation with enum, free-text and boolean fields", async () => {
    const { recorded } = await run(question, { elicit: [{ action: "accept", content: { venue: "Lisbon" } }] });
    const elicit = recorded.find((entry) => entry.kind === "elicit");
    expect(elicit?.kind === "elicit" && elicit.request).toEqual({
      message: "Which venue?",
      requestedSchema: {
        type: "object",
        properties: {
          venue: { type: "string", title: "Venue", enum: ["Lisbon", "Porto"] },
          notes: { type: "string", title: "Notes" },
          ok: { type: "boolean", title: "OK?" },
        },
        required: ["venue", "ok"],
      },
    });
  });

  it("branches on the answer and interpolates answers", async () => {
    const lisbon = await run(question, {
      elicit: [{ action: "accept", content: { venue: "Lisbon", notes: "no fish" } }],
    });
    expect(streamedText(lisbon.updates, "agent_message_chunk")).toEqual(["Lisbon, notes: no fish\n\n"]);
    const custom = await run(question, { elicit: [{ action: "accept", content: { venue: "Madeira" } }] });
    expect(streamedText(custom.updates, "agent_message_chunk")).toEqual(["Other: Madeira\n\n"]);
  });

  it("takes onDecline, and ends cancelled on cancel", async () => {
    const declined = await run(question, { elicit: [{ action: "decline" }] });
    expect(streamedText(declined.updates, "agent_message_chunk")).toEqual(["Declined\n\n"]);
    const cancelled = await run(question, { elicit: [{ action: "cancel" }] });
    expect(cancelled.outcome).toEqual({ type: "done", stopReason: "cancelled" });
  });
});

describe("secrets", () => {
  const secret = ops([
    {
      secret: "Notion API key",
      reason: "For the sync.",
      onSaved: [{ say: "Saved ({{secret.status}})" }],
      onDeclined: [{ say: "Declined" }],
    },
  ]);

  it("calls request_secret and branches on the reported status", async () => {
    const { recorded, updates } = await run(secret, {
      t3: () => ({ ok: true, result: { structuredContent: { status: "saved", secretRef: "ref" } } }),
    });
    const call = recorded.find((entry) => entry.kind === "t3");
    expect(call?.kind === "t3" && call).toMatchObject({
      tool: "request_secret",
      args: { label: "Notion API key", reason: "For the sync.", clientRequestId: "t-secret-1" },
    });
    expect(toolUpdates(updates).map((update) => update.status)).toEqual(["in_progress", "completed"]);
    expect(toolUpdates(updates)[0]).toMatchObject({
      rawInput: { server: "t3-code", tool: "request_secret" },
      _meta: { is_mcp_tool_call: true },
    });
    // The tool row reports the status only, never the secretRef.
    expect(JSON.stringify(updates)).not.toContain('"ref"');
    expect(streamedText(updates, "agent_message_chunk")).toEqual(["Saved (saved)\n\n"]);
  });

  it("says why when T3's bridge is unavailable", async () => {
    const { updates, outcome } = await run(secret);
    expect(outcome).toEqual({ type: "done", stopReason: "end_turn" });
    expect(toolUpdates(updates).at(-1)?.status).toBe("failed");
    expect(streamedText(updates, "agent_message_chunk")[0]).toContain("no bridge in tests");
  });
});

describe("plans, slow steps, compaction and endings", () => {
  it("reports plans as ACP v2 items and markdown", async () => {
    const { updates } = await run(
      ops([{ plan: ["One", { content: "Two", status: "in_progress" }], id: "p" }, { proposePlan: "# Plan" }]),
    );
    expect(updates).toEqual([
      {
        sessionUpdate: "plan_update",
        plan: {
          type: "items",
          planId: "p",
          entries: [
            { content: "One", status: "pending", priority: "medium" },
            { content: "Two", status: "in_progress", priority: "medium" },
          ],
        },
      },
      { sessionUpdate: "plan_update", plan: { type: "markdown", planId: "proposal", content: "# Plan" } },
    ]);
  });

  it("holds a slow step in 100 ms slices and notices Stop", async () => {
    const { outcome, slept, updates } = await run(ops([{ slow: "Comparing venues", ms: 10_000 }, { say: "done" }]), {
      cancelAtMs: 450,
    });
    expect(outcome).toEqual({ type: "done", stopReason: "cancelled" });
    expect(slept).toBe(500);
    expect(streamedText(updates, "agent_thought_chunk")).toEqual(["Comparing venues…\n\n"]);
  });

  it("can run a slow step as a running tool or a running plan entry", async () => {
    const tool = await run(ops([{ slow: "Crunching", ms: 200, as: "tool" }]));
    expect(toolUpdates(tool.updates).map((update) => update.status)).toEqual(["in_progress", "completed"]);
    const plan = await run(ops([{ plan: ["Earlier"] }, { slow: "Crunching", ms: 200, as: "plan" }]));
    const last = plan.updates.at(-1) as unknown as { plan: { entries: Array<{ content: string; status: string }> } };
    expect(last.plan.entries.map((entry) => `${entry.content}:${entry.status}`)).toEqual([
      "Earlier:pending",
      "Crunching:completed",
    ]);
  });

  it("compacts with in_progress, a summary chunk and completed", async () => {
    const { updates } = await run(ops([{ compact: "Kept the venue list.", ms: 0 }]));
    expect(updates.map((update) => update.sessionUpdate)).toEqual([
      "compaction_update",
      "compaction_summary_chunk",
      "compaction_update",
    ]);
  });

  it("reports context usage (ACP usage_update) for the ring", async () => {
    const { updates } = await run(ops([{ usage: { used: 150_000, size: 200_000 } }]));
    expect(updates).toEqual([{ sessionUpdate: "usage_update", used: 150_000, size: 200_000 }]);
    expect(() => ops([{ usage: { used: -1, size: 0 } }])).toThrow();
  });

  it("fails the turn and ends with a chosen stop reason", async () => {
    expect((await run(ops([{ fail: "Gmail is down" }, { say: "never" }]))).outcome).toEqual({
      type: "fail",
      message: "Gmail is down",
    });
    // An ACP error code of the script's choosing (auth_required: -32000).
    expect((await run(ops([{ fail: "Authentication required", code: -32000 }]))).outcome).toEqual({ type: "fail", message: "Authentication required", code: -32000 });
    expect(() => ops([{ fail: "x", code: "auth" }])).toThrow();
    expect((await run(ops([{ end: "max_tokens" }, { say: "never" }]))).outcome).toEqual({
      type: "done",
      stopReason: "max_tokens",
    });
  });
});

describe("helpers", () => {
  it("interpolates known variables and leaves branches for later", () => {
    expect(interpolate({ say: "{{ input }} {{missing}}", onAccept: ["{{input}}"] }, { input: "hi" })).toEqual({
      say: "hi {{missing}}",
      onAccept: ["{{input}}"],
    });
  });

  it("ends text on exactly one blank line", () => {
    expect(endParagraph("a\n")).toBe("a\n\n");
    expect(endParagraph("a\n\n\n")).toBe("a\n\n");
  });

  it("writes new-file and modified-file patches", () => {
    expect(wholeFilePatch("a.md", null, "x\ny\n")).toBe(
      "diff --git a/a.md b/a.md\nnew file mode 100644\n--- /dev/null\n+++ b/a.md\n@@ -0,0 +1,2 @@\n+x\n+y\n",
    );
    expect(wholeFilePatch("a.md", "x\n", "z\n")).toBe(
      "diff --git a/a.md b/a.md\n--- a/a.md\n+++ b/a.md\n@@ -1,1 +1,1 @@\n-x\n+z\n",
    );
  });

  it("reads an MCP result status from structured content or JSON text", () => {
    expect(mcpResultStatus({ structuredContent: { status: "saved" } })).toBe("saved");
    expect(mcpResultStatus({ content: [{ type: "text", text: '{"status":"declined"}' }] })).toBe("declined");
    expect(mcpResultStatus({ content: [{ type: "text", text: "nope" }] })).toBeUndefined();
  });
});
