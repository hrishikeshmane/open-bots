/** Only the words that went leave the field; when that isn't certain, all of it stays. */
import { describe, expect, it } from "vite-plus/test";

import { followSentWords, leftAfterSend, sentWordsAt, type SentWords } from "./sentWords";

/** Sends `sent`, then makes each edit as a person does: [replaced from, replaced to, typed]. */
function afterEdits(sent: string, edits: ReadonlyArray<readonly [from: number, to: number, typed: string]>) {
  let words: SentWords | null = sentWordsAt(sent);
  let text = sent;
  for (const [from, to, typed] of edits) {
    // One edit a character, as typing is.
    for (const [index, char] of [...(typed === "" ? [""] : typed)].entries()) {
      const at = from + index;
      text = text.slice(0, at) + char + text.slice(index === 0 ? to : at);
      words = followSentWords(words, text, at + char.length);
    }
  }
  return { text, left: leftAfterSend(words, text) };
}

describe("the field once a message whose files took a while went", () => {
  it("keeps what was typed after the sent words, before them, or both", () => {
    expect(afterEdits("plan it", []).left).toBe("");
    expect(afterEdits("plan it", [[7, 7, "\nand book it"]]).left).toBe("and book it");
    expect(afterEdits("plan it", [[0, 0, "first this. "]]).left).toBe("first this.");
    expect(afterEdits("plan it", [[0, 0, "a "], [9, 9, " b"]])).toEqual({ text: "a plan it b", left: "a\nb" });
    expect(afterEdits("", [[0, 0, "only files went"]]).left).toBe("only files went");
  });

  it("places an edit by its caret, not by letters that repeat", () => {
    expect(afterEdits("ok", [[0, 0, "ok "]])).toEqual({ text: "ok ok", left: "ok" });
    expect(afterEdits("ok ", [[3, 3, "ok"]])).toEqual({ text: "ok ok", left: "ok" });
  });

  it("keeps a new message that only ends or begins with the sent letters", () => {
    for (const [sent, now] of [["ok", "Can you look"], ["yes", "I said yes"], ["ok", "okay then"], ["please book it", "pl"]] as const) {
      const { text, left } = afterEdits(sent, [[0, sent.length, ""], [0, 0, now]]);
      expect(text).toBe(now);
      expect(left, `sent "${sent}"`).toBe(now);
    }
  });

  it("keeps all of it when the sent words themselves were changed: cut short, edited inside, or typed onto", () => {
    expect(afterEdits("please book it", [[2, 14, ""]])).toEqual({ text: "pl", left: "pl" });
    expect(afterEdits("plan it", [[4, 4, " all of"]])).toEqual({ text: "plan all of it", left: "plan all of it" });
    expect(afterEdits("ok", [[2, 2, "ay then"]])).toEqual({ text: "okay then", left: "okay then" });
    expect(afterEdits("ok", [[0, 0, "Can you lo"]])).toEqual({ text: "Can you look", left: "Can you look" });
  });

  it("keeps all of it when the field changed in a way that was not followed", () => {
    expect(leftAfterSend(sentWordsAt("plan it"), "plan it now")).toBe("plan it now");
    // Another text put there whole, its caret where the sent words would have been pushed along.
    expect(followSentWords(sentWordsAt("ok"), "- no", 2)).toBeNull();
    expect(leftAfterSend(null, "plan it")).toBe("plan it");
  });
});
