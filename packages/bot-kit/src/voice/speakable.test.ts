// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as fs from "node:fs";
// @effect-diagnostics-next-line nodeBuiltinImport:off
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vite-plus/test";

import { APP_REQUEST_FENCE, HANDOFF_FENCE, PROPOSAL_FENCE } from "../chat/fenced.ts";
import { SPEAKABLE_FIXTURES } from "./speakable.fixtures.ts";
import { cardSentence, plainInline, speakableChunks, speakableText } from "./speakable.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const scriptReply = (script: string) => {
  const parsed = JSON.parse(fs.readFileSync(path.join(repo, "packages/fake-agent/scripts", script), "utf8")) as { steps: Array<{ say?: string }> };
  const say = parsed.steps.find((step) => typeof step.say === "string")?.say;
  if (say === undefined) throw new Error(`${script} has no reply`);
  return say;
};

describe("speakableText", () => {
  for (const fixture of SPEAKABLE_FIXTURES) {
    it(fixture.name, () => {
      const markdown = fixture.script ? scriptReply(fixture.script) : fixture.markdown!;
      expect(speakableText(markdown)).toBe(fixture.spoken);
    });
  }

  it("never speaks a card's block, for every card fence", () => {
    for (const fence of [PROPOSAL_FENCE, APP_REQUEST_FENCE, HANDOFF_FENCE]) {
      const spoken = speakableText(`Hi.\n\n\`\`\`${fence}\n{"secret": "do-not-say"}\n\`\`\``);
      expect(spoken).not.toContain("do-not-say");
      expect(spoken).not.toContain("openbots");
      expect(spoken).toMatch(/^Hi\. There's a/);
    }
  });

  it("names several cards of a kind once", () => {
    expect(cardSentence("app", 2)).toBe("There are 2 cards on screen asking to connect apps.");
    expect(cardSentence("other", 1)).toBe("There's a card on screen for you.");
  });

  it("keeps plain words as they are", () => {
    expect(plainInline("It costs $18.4k (about 2 * 9k), see 3_000 items")).toBe("It costs $18.4k (about 2 * 9k), see 3_000 items");
  });
});

describe("speakableChunks", () => {
  it("is empty for no words", () => {
    expect(speakableChunks("  ")).toEqual([]);
  });

  it("keeps sentences together while they fit, and never cuts inside a number", () => {
    expect(speakableChunks("One. Two. Three.")).toEqual(["One. Two. Three."]);
    expect(speakableChunks("It costs $18.4k today. Then $15.2k.", 22)).toEqual(["It costs $18.4k today.", "Then $15.2k."]);
  });

  it("cuts a long sentence at commas, then at spaces, each at most max", () => {
    const long = `${"word ".repeat(30).trim()}, ${"more ".repeat(10).trim()}, end.`;
    const chunks = speakableChunks(long, 60);
    for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(60);
    expect(chunks.join(" ")).toBe(long);
    expect(chunks.at(-1)).toBe("more more more more more more more more more more, end.");
  });

  it("cuts a word longer than max", () => {
    const chunks = speakableChunks("x".repeat(50), 20);
    expect(chunks).toEqual(["x".repeat(20), "x".repeat(20), "x".repeat(10)]);
  });

  it("chunks every fixture within the limit, losing no words", () => {
    for (const fixture of SPEAKABLE_FIXTURES) {
      const markdown = fixture.script ? scriptReply(fixture.script) : fixture.markdown!;
      const spoken = speakableText(markdown);
      const chunks = speakableChunks(spoken, 80);
      for (const chunk of chunks) expect(chunk.length).toBeLessThanOrEqual(80);
      expect(chunks.join(" ")).toBe(spoken);
    }
  });
});
