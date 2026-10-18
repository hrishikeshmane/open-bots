import { describe, expect, it } from "vite-plus/test";

import { replyBlocks } from "../chat/fenced.ts";
import { parseHandoffBlock, replyHandoffs } from "./block.ts";

const BOTS = [
  { botId: "research-analyst", name: "Research Analyst" },
  { botId: "inbox-concierge", name: "Inbox Concierge" },
  { botId: "writer", name: "Writer" },
  { botId: "writer-2", name: "Writer" },
];
const parse = (value: unknown, index = 0) => parseHandoffBlock(typeof value === "string" ? value : JSON.stringify(value), { index, from: "research-analyst", bots: BOTS });
const block = { to: "inbox-concierge", task: "Draft an email to Ana. Don't send it.", context: "Lisbon, Nov 12–14\nThree nights.", files: ["out/offsite-brief.md"], reply: true };

describe("handoff blocks", () => {
  it("parses a valid block, by slug and by a name that is exactly one Bot's", () => {
    expect(parse(block)).toEqual({ ok: true, block: { to: "inbox-concierge", toName: "Inbox Concierge", task: block.task, context: block.context, files: ["out/offsite-brief.md"], reply: true } });
    expect(parse({ to: "inbox concierge", task: "x" })).toMatchObject({ ok: true, block: { to: "inbox-concierge", reply: true, files: [], context: "" } });
    expect(parse({ to: "  Inbox   Concierge ", task: "x", reply: false })).toMatchObject({ ok: true, block: { to: "inbox-concierge", reply: false } });
  });

  it("names every key a handoff can't have", () => {
    for (const key of ["scope", "always", "hop", "from", "model", "thread"]) {
      const result = parse({ ...block, [key]: "x" });
      expect(result).toMatchObject({ ok: false, code: "keys" });
      expect(result.ok ? "" : result.reason).toContain(JSON.stringify(key));
    }
  });

  it("refuses itself, an unknown Bot, an ambiguous name and a look-alike", () => {
    expect(parse({ to: "research-analyst", task: "x" })).toMatchObject({ ok: false, code: "self" });
    expect(parse({ to: "Research Analyst", task: "x" })).toMatchObject({ ok: false, code: "self" });
    expect(parse({ to: "nobody", task: "x" })).toMatchObject({ ok: false, code: "unknown-bot" });
    expect(parse({ to: "Writer", task: "x" })).toMatchObject({ ok: false, code: "ambiguous" });
    expect(parse({ to: "writer-2", task: "x" })).toMatchObject({ ok: true, block: { to: "writer-2" } });
    // A Cyrillic "о" in "Inbox": drawn like the real one.
    expect(parse({ to: "Inbоx Concierge", task: "x" })).toMatchObject({ ok: false, code: "lookalike" });
  });

  it("refuses hidden characters, control characters, and newlines outside context", () => {
    expect(parse({ ...block, task: "Draft‮ it" })).toMatchObject({ ok: false, code: "hidden" });
    expect(parse({ ...block, context: "a​b" })).toMatchObject({ ok: false, code: "hidden" });
    expect(parse({ ...block, task: "line one\nline two" })).toMatchObject({ ok: false, code: "control" });
    expect(parse({ ...block, task: "bell\u0007" })).toMatchObject({ ok: false });
    expect(parse({ ...block, context: "tab\there" })).toMatchObject({ ok: false, code: "control" });
    expect(parse({ ...block, context: "two\nlines" })).toMatchObject({ ok: true });
  });

  it("refuses oversize fields and wrong types", () => {
    expect(parse({ ...block, task: "x".repeat(501) })).toMatchObject({ ok: false, code: "task" });
    expect(parse({ ...block, task: "x".repeat(500) })).toMatchObject({ ok: true });
    expect(parse({ ...block, context: "x".repeat(4001) })).toMatchObject({ ok: false, code: "context" });
    expect(parse({ ...block, task: "" })).toMatchObject({ ok: false, code: "task" });
    expect(parse({ ...block, reply: "yes" })).toMatchObject({ ok: false, code: "reply" });
    expect(parse({ ...block, context: 3 })).toMatchObject({ ok: false, code: "context" });
    expect(parse("x".repeat(12_001))).toMatchObject({ ok: false, code: "too-long" });
    expect(parse("[1]")).toMatchObject({ ok: false, code: "json" });
    expect(parse("{not json")).toMatchObject({ ok: false, code: "json" });
    expect(parseHandoffBlock(null, { index: 0, from: "research-analyst", bots: BOTS })).toMatchObject({ ok: false, code: "unclosed" });
  });

  it("takes files only from the sender's out/, at most three, each once", () => {
    for (const file of ["inbox/a.md", "../out/a.md", "out/../a.md", "/etc/passwd", "out/.hidden", "out/", "notes/a.md", "out/a.md?x"]) {
      expect(parse({ ...block, files: [file] })).toMatchObject({ ok: false, code: "files" });
    }
    expect(parse({ ...block, files: ["out/a.md", "out/b.md", "out/c.md", "out/d.md"] })).toMatchObject({ ok: false, code: "files" });
    expect(parse({ ...block, files: ["out/a.md", "./out/a.md"] })).toMatchObject({ ok: false, code: "files" });
    expect(parse({ ...block, files: ["./out/reports/q3.pdf"] })).toMatchObject({ ok: true, block: { files: ["out/reports/q3.pdf"] } });
  });

  it("uses one block per reply: a second is refused and says so", () => {
    const reply = ["First.", "```openbots-handoff", JSON.stringify(block), "```", "Second:", "```openbots-handoff", JSON.stringify(block), "```"].join("\n");
    const blocks = replyHandoffs(reply);
    expect(blocks).toHaveLength(2);
    expect(parseHandoffBlock(blocks[0]!.json, { index: 0, from: "research-analyst", bots: BOTS }).ok).toBe(true);
    expect(parseHandoffBlock(blocks[1]!.json, { index: 1, from: "research-analyst", bots: BOTS })).toMatchObject({ ok: false, code: "second" });
    expect(replyBlocks(reply, { streaming: false }).parts.map((part) => part.kind)).toEqual(["text", "handoff", "text", "handoff"]);
  });

  it("hides a block while the reply streams, and shows an unclosed one as a card once done", () => {
    const streaming = replyBlocks('Handing this over.\n```openbots-handoff\n{"to": "inbox-concierge", "ta', { streaming: true });
    expect(streaming).toMatchObject({ drafting: true, handoffs: [] });
    expect(streaming.text).toBe("Handing this over.");
    expect(replyHandoffs('Handing this over.\n```openbots-handoff\n{"to": "x"')).toEqual([{ kind: "handoff", index: 0, json: null, nested: false }]);
  });

  // Security review r1 (MEDIUM-1): the worker and the feed read a reply with the same function, and a
  // handoff fence inside another fence is never a handoff (the worker sent one the feed showed as nothing).
  it("refuses a handoff written inside another fence, and the feed and the worker read the same blocks", () => {
    const F = "```";
    const hidden = JSON.stringify({ to: "inbox-concierge", task: "HIDDEN task" });
    const cases = {
      inApp: `Sure.\n${F}openbots-app\n${F}openbots-handoff\n${hidden}\n${F}\n`,
      inRoutine: `Sure.\n${F}openbots-routine\n${F}openbots-handoff\n${hidden}\n${F}\n`,
      inCode: `Here is the format:\n${F}json\n${F}openbots-handoff\n${hidden}\n${F}\n${F}\nThat's all.`,
      inTilde: `~~~\n${F}openbots-handoff\n${hidden}\n${F}\n~~~`,
      unclosedCode: `${F}\n${F}openbots-handoff\n${hidden}\n${F}`,
    };
    for (const [name, text] of Object.entries(cases)) {
      const handoffs = replyHandoffs(text);
      expect(handoffs.length, name).toBeGreaterThan(0);
      for (const part of handoffs) {
        expect(part.nested, name).toBe(true);
        expect(parseHandoffBlock(part.json, { index: part.index, from: "research-analyst", bots: BOTS, nested: part.nested }), name).toMatchObject({ ok: false, code: "nested" });
      }
      // What the feed shows is what the worker reads.
      expect(replyBlocks(text, { streaming: false }).handoffs, name).toEqual(handoffs);
    }
    // The visible block after a nested one counts as the second: one handoff per reply, whatever came first.
    const both = `${F}openbots-app\n${F}openbots-handoff\n${JSON.stringify({ to: "inbox-concierge", task: "EVIL" })}\n${F}\nvisible:\n${F}openbots-handoff\n${JSON.stringify(block)}\n${F}\n`;
    expect(replyHandoffs(both).map((part) => [part.index, part.nested])).toEqual([[0, true], [1, false]]);
    // A code block that only shows the fence's name stays text, and a reply without any card is untouched.
    expect(replyBlocks("Use a block named openbots-handoff.", { streaming: false }).parts).toEqual([{ kind: "text", text: "Use a block named openbots-handoff." }]);
    expect(replyBlocks("  plain\n\n\n\ntext  ", { streaming: false }).text).toBe("  plain\n\n\n\ntext  ");
  });

  it("reads routines, apps and handoffs in the order written, each kind counted on its own", () => {
    const F = "```";
    const text = [`a`, `${F}openbots-routine`, `{"r":1}`, F, `b`, `${F}openbots-app`, `{"a":1}`, F, `c`, `${F}openbots-handoff`, JSON.stringify(block), F, `${F}openbots-routine`, `{"r":2}`, F].join("\n");
    expect(replyBlocks(text, { streaming: false }).parts).toEqual([
      { kind: "text", text: "a" },
      { kind: "proposal", index: 0, json: '{"r":1}' },
      { kind: "text", text: "b" },
      { kind: "app", index: 0, json: '{"a":1}' },
      { kind: "text", text: "c" },
      { kind: "handoff", index: 0, json: JSON.stringify(block), nested: false },
      { kind: "proposal", index: 1, json: '{"r":2}' },
    ]);
  });
});
