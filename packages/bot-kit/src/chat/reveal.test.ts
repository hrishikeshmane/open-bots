import { describe, expect, it } from "vite-plus/test";

import { REVEAL_PACE, revealedText, startReveal, stepReveal, type Reveal } from "./reveal.ts";

/** Steps every frame (16 ms) from `at` until all of `text` shows or `limitMs` passes; the times each step landed. */
function play(text: string, state: Reveal, at: number, limitMs = 10_000) {
  const steps: Array<{ readonly at: number; readonly shown: string }> = [];
  let now = at;
  let current = state;
  while (now - at <= limitMs) {
    const next = stepReveal(text, current, now, false);
    if (next.shown !== current.shown) steps.push({ at: now - at, shown: revealedText(text, next) });
    current = next;
    if (lastWordEnd(text) <= current.shown) break;
    now += 16;
  }
  return { steps, state: current };
}

/** Where a streaming text's last complete word ends (the most it can show before it is done). */
const lastWordEnd = (text: string) => text.trimEnd().length < text.length ? text.trimEnd().length : text.lastIndexOf(" ");

const words = (count: number) => Array.from({ length: count }, (_, index) => `word${index % 10}`).join(" ");

describe("stepReveal: pacing", () => {
  it("one 600-character chunk shows over about 0.7 s, in steps at least 48 ms apart, never in one frame", () => {
    const text = `${"lorem ipsum dolor sit amet ".repeat(22).slice(0, 600)}\n\n`;
    const { steps } = play(text, startReveal(text, 0, true), 0);
    const last = steps.at(-1)!;
    expect(last.at).toBeGreaterThanOrEqual(600);
    expect(last.at).toBeLessThanOrEqual(800);
    expect(steps.length).toBeGreaterThan(10);
    for (let index = 1; index < steps.length; index += 1) expect(steps[index]!.at - steps[index - 1]!.at).toBeGreaterThanOrEqual(REVEAL_PACE.stepMs);
  });

  it("a trickle never goes under 70 characters a second", () => {
    // 20 characters already waiting: 20/0.7 s is under the floor, so the floor sets the pace.
    const text = "aa bb cc dd ee ff gg hh ";
    const state = { ...startReveal(text, 0, true), rate: 0, target: 0 };
    const { steps } = play(text, state, 0);
    // 23 characters at 70/s is about 330 ms.
    expect(steps.at(-1)!.at).toBeLessThanOrEqual(400);
  });

  it("past 1,500 characters a step comes at most every 144 ms", () => {
    const text = `${words(400)} `;
    const start = { ...startReveal(text, 0, false), shown: 1_000 };
    const { steps } = play(text, start, 0);
    for (let index = 1; index < steps.length; index += 1) expect(steps[index]!.at - steps[index - 1]!.at).toBeGreaterThanOrEqual(REVEAL_PACE.longStepMs);
  });

  it("a reply that was there before (not arriving live) shows as it is", () => {
    const text = "Already here when the chat opened";
    expect(revealedText(text, startReveal(text, 0, false))).toBe(text);
  });

  it("when the stream ends the rest shows at once", () => {
    const text = `${words(200)}\n\n`;
    const early = stepReveal(text, startReveal(text, 0, true), 48, false);
    expect(early.shown).toBeLessThan(text.length);
    expect(revealedText(text, stepReveal(text, early, 60, true))).toBe(text);
  });

  it("a chunk after a pause starts at once, and never jumps more than two steps' worth", () => {
    const first = "Hello there ";
    let state = play(first, startReveal(first, 0, true), 0).state;
    const text = `${first}${words(100)} `;
    state = stepReveal(text, state, 60_000, false);
    expect(state.shown).toBeGreaterThan(first.length - 1);
    const rate = Math.max(REVEAL_PACE.floorCps, ((text.length - 11) * 1_000) / REVEAL_PACE.catchUpMs);
    // Two steps' worth, plus the rest of the word it lands in.
    expect(state.shown - 11).toBeLessThanOrEqual(Math.ceil((rate * 2 * REVEAL_PACE.stepMs) / 1_000) + 6);
  });
});

describe("stepReveal: where it cuts", () => {
  const cuts = (text: string) => {
    const seen: Array<string> = [];
    let state = startReveal(text, 0, true);
    for (let now = 0; now < 5_000; now += 16) {
      const next = stepReveal(text, state, now, false);
      if (next.shown !== state.shown) seen.push(text.slice(0, next.shown));
      state = next;
    }
    return seen;
  };

  it("always at the end of a word, never inside one", () => {
    const text = "The quick brown fox jumps over the lazy dog and keeps running far away ";
    for (const prefix of cuts(text)) {
      expect(prefix.endsWith(" ")).toBe(false);
      expect(text[prefix.length]).toBe(" ");
    }
  });

  it("a word still arriving waits for its end", () => {
    const text = "Streaming a long wor";
    const shown = cuts(text).at(-1)!;
    expect(shown).toBe("Streaming a long");
  });

  it("a long word shows whole once it has arrived", () => {
    const url = `https://example.com/${"a".repeat(120)}`;
    const text = `See ${url} for more `;
    expect(cuts(text).some((prefix) => prefix.endsWith(url))).toBe(true);
    expect(cuts(text).every((prefix) => prefix === "See" || prefix.includes(url))).toBe(true);
  });

  it("never inside a link: its label and address show together", () => {
    const text = "Read [the full guide to setting up](https://example.com/guide) before you start today ";
    for (const prefix of cuts(text)) expect(prefix.length <= 4 || prefix.includes("(https://example.com/guide)")).toBe(true);
  });

  it("a link still arriving holds the text before it", () => {
    const text = "Read [the full guide](https://example.com/gu";
    expect(cuts(text).at(-1)).toBe("Read");
  });

  it("brackets that are not a link hold nothing back", () => {
    const text = "Item [1] and array[0] are fine here ";
    expect(cuts(text).at(-1)).toBe("Item [1] and array[0] are fine here");
  });

  it("never on a line of bare marks (an empty heading, a bullet) or a fence's own line", () => {
    const text = "Intro line\n\n## Next steps for you\n\n- first thing to do\n\n```ts\nconst a = 1;\n```\n\nDone here ";
    for (const prefix of cuts(text)) {
      const lastLine = prefix.slice(prefix.lastIndexOf("\n") + 1);
      expect(lastLine).not.toMatch(/^(##|-|```ts)$/);
    }
  });

  it("a table shows from its first body row, never as a header alone", () => {
    const text = "Here:\n\n| Name | Role |\n| --- | --- |\n| Ana | Design lead |\n| Bo | Engineering |\n\nThat is all ";
    for (const prefix of cuts(text)) {
      if (!prefix.includes("| Name")) continue;
      expect(prefix).toContain("| Ana");
    }
  });
});

describe("revealedText: open marks", () => {
  const at = (text: string, shown: number): Reveal => ({ shown, at: 0, rate: 70, target: text.length });
  const cut = (text: string, before: string) => revealedText(text, at(text, text.indexOf(before)));

  it("closes open bold, italic, strike and inline code at the cut", () => {
    expect(cut("Some **bold words here** and more", " here")).toBe("Some **bold words**");
    expect(cut("An *italic phrase here* and more", " here")).toBe("An *italic phrase*");
    expect(cut("A ~~struck out phrase~~ and more", " phrase")).toBe("A ~~struck out~~");
    expect(cut("Run `npm run check now` and more", " now")).toBe("Run `npm run check`");
    expect(cut("Very ***strong and loud*** words", " loud")).toBe("Very ***strong and***");
    expect(cut("Nested **bold with *italic inside* it** ok", " inside")).toBe("Nested **bold with *italic***");
  });

  it("leaves what is already closed, list bullets, snake_case and multiplication alone", () => {
    expect(cut("Some **bold** text here and more", " and")).toBe("Some **bold** text here");
    expect(cut("* first item in the list", " in")).toBe("* first item");
    expect(cut("Set max_retry_count to five now", " now")).toBe("Set max_retry_count to five");
    expect(cut("It is 2 * 3 = six exactly", " exactly")).toBe("It is 2 * 3 = six");
  });

  it("an open fence needs nothing (it renders as code to the end), and marks inside code are not marks", () => {
    expect(cut("```py\nprint(**kwargs and more)\n", " and")).toBe("```py\nprint(**kwargs");
    expect(cut("Use `a*b` then *stress this* ok", " this")).toBe("Use `a*b` then *stress*");
  });

  it("a paragraph's unclosed mark stays literal after a blank line", () => {
    expect(cut("Cost is 5 * 3\n\nNext *point here* ok", " here")).toBe("Cost is 5 * 3\n\nNext *point*");
  });

  it("all of it once shown", () => {
    const text = "**done**";
    expect(revealedText(text, at(text, text.length))).toBe(text);
  });
});
