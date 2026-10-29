import { describe, expect, it } from "vite-plus/test";

import { asksYou, HAND_BACK_PHRASES } from "./asksYou.ts";

// Real-looking Bot replies, both ways (research 28 §5 item 1; the QA report on 0.6.0-alpha.10 and
// the review of feat/tots-steals: every line they named is here). `true`: the reply waits on you.
const TABLE: ReadonlyArray<readonly [string, boolean]> = [
  // Direct asks and offers.
  ["I drafted the email to Sam.\n\nShould I send it now?", true],
  ["Done with the summary. Want the long version?**", true],
  ["Which of these two?\n\n- A\n- B", true],
  ["Want me to send it?", true],
  ["Want me to send it? Thanks!", true], // QA: a real ask, then a sign-off on the same line
  ["Drafted the reply to the landlord. Should I send it, or do you want to read it first? Thanks!", true],
  ["Booked the 9:40 to Lisbon. Shall I book the hotel too?", true],
  ["Do you want the receipts as one PDF or one per trip?", true],
  ["Which calendar should the standup go on, work or personal?", true],
  ["I found two Sams in your contacts. Which one did you mean?", true],
  ["Can you confirm the delivery address is still 14 Rua Augusta?", true],
  ["The deck is ready in out/deck.pdf. Does that work for Friday?", true],
  ["Your call.", true],
  ["Ready when you are.", true],
  ["Shall I book it.", true],
  ["Do you want me to file it.", true],
  ["I booked the flight. Let me know which hotel.", true],
  ["I need your OK for the second card.", true],
  ["I left it as it was, don't worry. Want me to change it?", true],
  ["Here are both drafts.\n\nShould I send the short one? Let me know if you have questions.", true],
  ["Three invoices are overdue. Want me to chase them today? Cheers!", true],
  ["I can file the expense report now. Let me know if you'd like me to send it to finance.", true],
  ["So, should I go ahead with the Tuesday slot?", true],
  ["The quote is $420 for the lot. Up to you whether we take it.", true],
  // Reports and stock closers: they hand nothing back.
  ["I sent the weekly digest. Three new issues, nothing urgent.", false],
  ["Filed 3 receipts. Let me know if you need anything else.", false], // review R1
  ["Done. Let me know if you need anything.", false],
  ["All four invoices are paid, and I don't need your input on them.", false], // review R1
  ["Let me know if there's anything else I can help with.", false], // QA P2-2
  ["I updated the itinerary. Let me know if you'd like any changes.", false], // QA P2-2
  ["The report is in out/q3.md. Let me know if you have questions.", false], // QA P2-2
  ["Sent the recap to the team. (Any questions?)", false], // QA P2-2
  ["Let me know if you need anything else.", false], // QA: no ring, verified live
  ["Let me know if that works.", false],
  ["Renewed the domain for two years. Hope this helps!", false],
  ["Moved the dentist to Thursday at 3. Happy to help with anything else. Thanks!", false],
  ["Cleaned up the inbox: 212 archived, 4 starred. Feel free to reach out if something looks off.", false],
  ["Paid the electricity bill. If you have any questions, just ask.", false],
  ["Booked the table for 8. Anything else?", false],
  ["Summary is below.\n\n- 3 PRs merged\n- 1 flaky test\n\nHave a great weekend!", false],
  ["Why did the build fail? A missing env var. I fixed it and it's green now.\n\nNothing else to do.", false],
  ["Let me know which hotel. I booked the flight; nothing else is open.", false],
  ["Who knew the API was this slow? I added a cache and it's 40 ms now.", false],
  ["The flight lands at 18:05. Who knew it was this cheap?", false],
  // Quoted, code and headings are not the Bot's own words.
  ["Here is the script:\n\n```sh\nread -p 'Continue?'\n```", false], // QA: a code-block question
  ["I ran `confirm --ask \"proceed?\"` and it passed.", false],
  ["Sam wrote:\n\n> Can you send the deck by Friday?\n\nI replied that it's coming Thursday.", false], // QA: a quoted echo
  ["The subject line will be “Shall I call you?” as you asked.", false],
  ['The page title is "Do you want me to help?" now.', false],
  ["~~~\nlet me know\n~~~\nAll set.", false],
  ["## What's next?\n\nThe weekly digest went out at 9.", false], // review: a heading
  ["Here is the prompt it prints:\n\n    read -p 'Proceed?'\n\nIt passed on the first run.", false], // review: indented code
  ["The dialog now says 'Continue?' and the button works.", false], // review: single quotes
  ["The outlet Shall Immerse closed today.", false],
  ["Notes from the yourcall.example meeting are in out/notes.md.", false],
  ["", false],
  // Review of fix/tots-qa (fake-agent fixtures and common phrasings): 7 missed asks, 1 false count.
  ["Two things need you today: the Lisbon hotel and the deck.", true],
  ["Drafted both options. I need one decision.", true],
  ["The reply to the landlord is drafted. I left it for you.", true],
  ["The email to Sam is ready; nothing sends until you approve.", true],
  ["Booked the hotel. Want me to book flights too? No rush.", true],
  ["Approve the card above and I'll send the invoice.", true],
  ["Ready to send whenever you are.", true],
  ["Filed the receipts. Is there anything else you want me to look at?", false],
  // Near misses of the new phrases: still no ask.
  ["Two fixes need your repo's CI to pass first; it's green now.", false],
  ["Nothing needs you today. The digest went out at 9.", false],
  ["Nothing needs you today.", false],
  ["I approved the PR you asked about. It merged at 10:14.", false],
  ["Approved the card's request from the routine yesterday; nothing is open.", false],
];

describe("asksYou: sentences, sign-offs dropped, the last one a direct ask (QA P2-2)", () => {
  it.each(TABLE)("%j → %s", (text, expected) => {
    expect(asksYou(text)).toBe(expected);
  });

  it("has at least 30 lines, both ways", () => {
    expect(TABLE.length).toBeGreaterThanOrEqual(30);
    expect(TABLE.filter(([, expected]) => expected).length).toBeGreaterThanOrEqual(15);
    expect(TABLE.filter(([, expected]) => !expected).length).toBeGreaterThanOrEqual(15);
  });

  it("counts every hand-back phrase in the last sentence, in any case, and none negated or earlier", () => {
    for (const phrase of HAND_BACK_PHRASES) {
      expect(asksYou(`Here is the plan. ${phrase.toUpperCase()} and I'll go on.`), phrase).toBe(true);
      expect(asksYou(`${phrase} and I'll go on. The plan is in out/plan.md.`), phrase).toBe(false);
    }
    expect(asksYou(null)).toBe(false);
    expect(asksYou(undefined)).toBe(false);
  });
});

// QA 0.6.0-alpha.12 (handoffs-e2e 2r, the tab read "(2)"): a reply that hands a request to another
// Bot asks you through its handoff card, which the ledger counts while it waits (`handoffs`). Its
// prose ("Nothing goes out until you say so.") must not count again as a hand-back, and after Send
// the Bot waits on the other Bot, not on you.
describe("asksYou: a reply with a handoff block hands its step to the card", () => {
  const prose = "Lisbon works best.\n\nI'll ask Inbox Concierge to draft the email to Ana. Nothing goes out until you say so.";
  const block = '```openbots-handoff\n{"to": "inbox-concierge", "task": "Draft an email to Ana.", "reply": true}\n```';

  it("the same prose asks you without the block (control)", () => {
    expect(asksYou(prose)).toBe(true);
  });

  it("does not count with the block after it, before it, or cut off by a preview", () => {
    expect(asksYou(`${prose}\n\n${block}`)).toBe(false);
    expect(asksYou(`${block}\n\n${prose}`)).toBe(false);
    expect(asksYou(`${prose}\n\n${block.slice(0, 40)}`)).toBe(false);
  });

  it("a handoff only shown inside another fence (a code block) is no card: the real hand-back still counts (review R1)", () => {
    const ask = "Here is what a handoff looks like:";
    const end = "Want me to send one to Inbox Concierge?";
    for (const fence of ["````", "~~~"]) {
      expect(asksYou(`${ask}\n\n${fence}markdown\n${block}\n${fence}\n\n${end}`)).toBe(true);
    }
    // A real one beside the quoted one still hands the step to its card.
    expect(asksYou(`${ask}\n\n~~~\n${block}\n~~~\n\n${block}\n\n${end}`)).toBe(false);
  });

  it("other fenced blocks still leave the prose's ask", () => {
    expect(asksYou(`${prose}\n\n\`\`\`json\n{"a": 1}\n\`\`\``)).toBe(true);
    expect(asksYou(`${prose}\n\n\`\`\`openbots-handoff-notes\n{}\n\`\`\``)).toBe(true);
  });
});
