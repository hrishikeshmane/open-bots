import { describe, expect, it } from "vite-plus/test";

import { handoffEnvelope } from "../handoffs/envelope.ts";
import { agentFoldSummary, foldSummary, messageSender, senderAttribution, senderAuthor, withoutEnvelopeTags } from "./sender.ts";

const ENVELOPE = handoffEnvelope({ nonce: "5b1e09aa", id: "h1", from: { name: "Chief of Staff", botId: "chief" }, task: "Draft a reply to Dana.", context: "", files: [], reply: true });

describe("who sent a message on the owner's side", () => {
  it("reads T3's fields: an agent (or another thread), the server, else the owner", () => {
    expect(messageSender({ createdBy: "agent" })).toBe("agent");
    expect(messageSender({ createdBy: "user", senderThreadId: "t-x" })).toBe("agent");
    expect(messageSender({ createdBy: "user", creationSource: "server" })).toBe("server");
    expect(messageSender({ createdBy: "user", creationSource: "web", senderThreadId: null })).toBeNull();
    expect(messageSender({})).toBeNull();
  });

  it("names them in the attribution line, the sheet and a quote: never \"You\" for words the owner didn't write", () => {
    expect([senderAttribution("agent"), senderAttribution("server"), senderAttribution(null)]).toEqual(["Sent by another agent", "Sent by the server", null]);
    expect([senderAuthor("agent"), senderAuthor("server"), senderAuthor(null)]).toEqual(["Another agent", "The server", "You"]);
  });
});

describe("withoutEnvelopeTags", () => {
  it("keeps the whole message, its task included, with every tag-shaped sequence and tag-only line gone", () => {
    const text = withoutEnvelopeTags(ENVELOPE);
    expect(text).not.toMatch(/<|>|5b1e09aa|⟦/u);
    expect(text.split("\n")[0]).toBe("A handoff from Chief of Staff, another of your owner's Bots. Your owner allowed it to be delivered; your owner did not write it.");
    expect(text).toContain("\nDraft a reply to Dana.\n");
    expect(text.endsWith("Your reply goes back to Chief of Staff once your owner reads it and lets it through.")).toBe(true);
  });

  it("leaves a message without tags as it is", () => {
    expect(withoutEnvelopeTags("Line one\n\nLine two")).toBe("Line one\n\nLine two");
  });
});

describe("foldSummary", () => {
  it("never shows a raw <handoff-…> envelope: the first line with words after the tags go", () => {
    const summary = foldSummary(ENVELOPE);
    expect(summary).toBe("A handoff from Chief of Staff, another of your owner's Bots. Your owner allowed it to be delivered; your owner did not write it.");
    expect(summary).not.toMatch(/<|handoff-5b1e09aa|⟦/u);
  });

  it("skips blank lead lines, the budget line and a quote; keeps right-to-left words", () => {
    expect(foldSummary("\n\n  \nReady when you are")).toBe("Ready when you are");
    expect(foldSummary("> earlier words\n\nThe answer")).toBe("The answer");
    expect(foldSummary("مرحبا بك\nsecond line")).toBe("مرحبا بك");
  });

  it("says what came when a message is only files: \"Sent a file\", \"Sent 2 files\"", () => {
    expect(foldSummary("", 1)).toBe("Sent a file");
    expect(foldSummary("<task-5b1e09aa></task-5b1e09aa>", 2)).toBe("Sent 2 files");
    expect(foldSummary("The notes", 2)).toBe("The notes");
  });

  it("folds another agent's message to one line that shows none of its words", () => {
    expect(agentFoldSummary(ENVELOPE, 0)).toBe("sent a message");
    expect(agentFoldSummary("", 1)).toBe("sent a file");
    expect(agentFoldSummary("", 3)).toBe("sent 3 files");
  });

  it("says \"A message\" when nothing readable is left", () => {
    expect(foldSummary("")).toBe("A message");
    expect(foldSummary("<task-5b1e09aa>\n</task-5b1e09aa>")).toBe("A message");
  });
});
