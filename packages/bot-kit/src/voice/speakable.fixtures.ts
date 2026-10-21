/**
 * Replies and the words read aloud for them (speakable.test.ts). `script` entries take their
 * reply from the fake agent's step script (packages/fake-agent/scripts/<script>), so a change
 * there shows here.
 */
export interface SpeakableFixture {
  readonly name: string;
  readonly markdown?: string;
  /** A fake-agent script whose first `say` is the reply. */
  readonly script?: string;
  readonly spoken: string;
}

export const SPEAKABLE_FIXTURES: ReadonlyArray<SpeakableFixture> = [
  {
    name: "the fake agent's markdown reply: list, table, code",
    script: "markdown.json",
    spoken:
      "Offsite options. I compared three venues against the budget and the team's calendars. Lisbon: fits 40, $18.4k, free Nov 12–14. Porto: fits 35, $15.2k, free Nov 19–21. Remote: no venue cost, two half-days. There's a table on screen. The budget check I ran: There's a code block on screen. Both fit. I'd pick Lisbon for the dates; Porto is the backup.",
  },
  {
    name: "routine proposals, side by side, are one sentence",
    script: "routine-proposal.json",
    spoken:
      "I can't set timers myself, but here are two routines you can create with one tap: There are 3 routines on screen for you to set up. The last one asks for a mode I can't set, so it can't be created.",
  },
  {
    name: "an app request",
    script: "app-request.json",
    spoken: "I can't reach Gmail yet: give me read access and I'll summarize your unread mail. There's a card on screen asking to connect an app.",
  },
  {
    name: "a handoff",
    script: "handoff.json",
    spoken:
      "Lisbon works best: three venues within walking distance of the old town, and flights from all three offices are under four hours. I'll ask Inbox Concierge to draft the email to Ana. Nothing goes out until you say so. There's a card on screen to pass this to another Bot.",
  },
  {
    name: "one routine, between two paragraphs",
    markdown: 'Here you go.\n\n```openbots-routine\n{"title": "Brief"}\n```\n\nTap it to set it up',
    spoken: "Here you go. There's a routine on screen for you to set up. Tap it to set it up.",
  },
  {
    name: "a card block that never closed",
    markdown: 'Almost:\n\n```openbots-app\n{"app": "gmail"',
    spoken: "Almost: There's a card on screen for you.",
  },
  {
    name: "a handoff written inside a code block is a card that wasn't used; the code block is named",
    markdown: "Like this:\n\n````md\n```openbots-handoff\n{}\n```\n````",
    spoken: "Like this: There's a code block on screen. There's a card on screen for you.",
  },
  {
    name: "a tilde code block and a closing sentence",
    markdown: "~~~\nrm -rf build\n~~~\nThen rebuild",
    spoken: "There's a code block on screen. Then rebuild.",
  },
  {
    name: "links, images, URLs",
    markdown: "See [the docs](https://example.com/docs \"Docs\") and ![a chart of sales](chart.png) ![](spacer.gif) or https://example.com/a?b=1. Mail <mailto:me@example.com>",
    spoken: "See the docs and a chart of sales or a link. Mail a link.",
  },
  {
    name: "headings, emphasis, inline code, quotes, rules, tasks",
    markdown: "# Plan #\n\n> **Note:** run `npm test` _first_\n\n---\n\n1. Ship ~~it~~ it\n2) [x] Tell *Ana*\n\nSetext title\n===\n\nsnake_case_name stays",
    spoken: "Plan. Note: run npm test first. Ship it it. Tell Ana. Setext title. snake_case_name stays.",
  },
  {
    name: "a table without outer pipes",
    markdown: "Prices:\n\nA | B\n--- | ---\n1 | 2\n\nDone!",
    spoken: "Prices: There's a table on screen. Done!",
  },
  {
    name: "escapes, entities and a footnote",
    markdown: "1 \\* 2 &amp; 3 &lt; 4[^1]\n\n[^1]: a note",
    spoken: "1 * 2 & 3 < 4.",
  },
  { name: "nothing", markdown: "   \n\n", spoken: "" },
];
