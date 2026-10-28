import { describe, expect, it } from "vite-plus/test";

import { asksYou, HAND_BACK_PHRASES } from "./asksYou.ts";

describe("asksYou (a reply that hands the next step back: research 28 §5 item 1, T3 Tots' asks_you)", () => {
  it("is true for a reply ending in a question", () => {
    expect(asksYou("I drafted the email to Sam.\n\nShould I send it now?")).toBe(true);
    expect(asksYou("Done with the summary. Want the long version?**")).toBe(true);
    expect(asksYou("Which of these two?\n\n- A\n- B")).toBe(true); // the question is one of the last two lines… of prose
  });

  it("is true for every hand-back phrase, anywhere in the reply's prose, in any case", () => {
    for (const phrase of HAND_BACK_PHRASES) expect(asksYou(`Here is the plan. ${phrase.toUpperCase()} and I'll go on.`), phrase).toBe(true);
    for (const text of ["Your call.", "Ready when you are.", "Let me know if that works.", "Shall I book it.", "Do you want me to file it."]) expect(asksYou(text), text).toBe(true);
  });

  it("is false for a plain report", () => {
    expect(asksYou("I sent the weekly digest. Three new issues, nothing urgent.")).toBe(false);
    expect(asksYou("")).toBe(false);
    expect(asksYou(null)).toBe(false);
  });

  it("ignores a question or phrase inside a code block, inline code or a quote", () => {
    expect(asksYou("Here is the script:\n\n```sh\nread -p 'Continue?'\n```")).toBe(false);
    expect(asksYou("I ran `confirm --ask \"proceed?\"` and it passed.")).toBe(false);
    expect(asksYou("Sam wrote:\n\n> Can you send the deck by Friday?\n\nI replied that it's coming Thursday.")).toBe(false);
    expect(asksYou("The subject line will be “Shall I call you?” as you asked.")).toBe(false);
    expect(asksYou('The page title is "Do you want me to help?" now.')).toBe(false);
    expect(asksYou("~~~\nlet me know\n~~~\nAll set.")).toBe(false);
  });

  it("ignores a question earlier in the reply when it ends in a statement", () => {
    expect(asksYou("Why did the build fail? A missing env var. I fixed it and it's green now.\n\nNothing else to do.")).toBe(false);
  });

  it("matches phrases as words, not inside other words", () => {
    expect(asksYou("The outlet Shall Immerse closed today.")).toBe(false);
    expect(asksYou("Notes from the yourcall.example meeting are in out/notes.md.")).toBe(false);
  });
});

describe("asksYou, review round 2: the last sentence only, never the stock closer", () => {
  it("never counts 'let me know if you need anything (else)' or a negated 'need your'", () => {
    expect(asksYou("Filed 3 receipts. Let me know if you need anything else.")).toBe(false);
    expect(asksYou("Done. Let me know if you need anything.")).toBe(false);
    expect(asksYou("All four invoices are paid, and I don't need your input on them.")).toBe(false);
  });

  it("counts a phrase only in the last sentence", () => {
    expect(asksYou("Let me know which hotel. I booked the flight; nothing else is open.")).toBe(false);
    expect(asksYou("I booked the flight. Let me know which hotel.")).toBe(true);
    expect(asksYou("I need your OK for the second card.")).toBe(true);
  });

  it("ignores a heading, an indented code block and a question in single quotes", () => {
    expect(asksYou("## What's next?\n\nThe weekly digest went out at 9.")).toBe(false);
    expect(asksYou("Here is the prompt it prints:\n\n    read -p 'Proceed?'\n\nIt passed on the first run.")).toBe(false);
    expect(asksYou("The dialog now says 'Continue?' and the button works.")).toBe(false);
    expect(asksYou("I left it as it was, don't worry. Want me to change it?")).toBe(true);
  });
});
