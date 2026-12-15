import { describe, expect, it } from "vite-plus/test";

import type { MessageSearchMatch, ProjectId, ThreadId } from "@open-bots/t3-adapter/types";

import { introIds } from "../bots/intro.ts";
import { channelFrame } from "../channels/frame.ts";
import { handoffEnvelope } from "../handoffs/index.ts";
import { envelopeSnippet, findOccurrences, handoffBlockSnippet, highlightSegments, locateMatchRow, matchTime, messageResults, parsePaletteQuery, plainSnippet, snippetWindow } from "./index.ts";

const match = (threadId: string, projectId: string, extra: Partial<MessageSearchMatch> = {}): MessageSearchMatch => ({
  threadId: threadId as ThreadId,
  projectId: projectId as ProjectId,
  source: "user",
  snippet: "the quarterly report",
  messageCreatedAt: "2026-10-16T08:00:00.000Z",
  messageId: `m-${threadId}`,
  quality: 1,
  hits: 1,
  ...extra,
});

describe("the palette's query", () => {
  it("searches messages only for a quoted query, closed or still being typed", () => {
    expect(parsePaletteQuery("  report ")).toEqual({ text: "report", messagesOnly: false });
    expect(parsePaletteQuery('"quarterly report"')).toEqual({ text: "quarterly report", messagesOnly: true });
    expect(parsePaletteQuery('"quarter')).toEqual({ text: "quarter", messagesOnly: true });
    expect(parsePaletteQuery("“invoice”")).toEqual({ text: "invoice", messagesOnly: true });
    expect(parsePaletteQuery('"')).toEqual({ text: "", messagesOnly: true });
    expect(parsePaletteQuery("")).toEqual({ text: "", messagesOnly: false });
    // A quote inside the query is just text.
    expect(parsePaletteQuery('say "hi"')).toEqual({ text: 'say "hi"', messagesOnly: false });
  });
});

describe("message results", () => {
  const bots = [
    { slug: "chief", name: "Chief of Staff", projectId: "p-chief", homeThreadId: "t-chief" },
    { slug: "inbox", name: "Inbox Triage", projectId: "p-inbox", homeThreadId: "t-inbox" },
    { slug: "broken", name: "Broken", projectId: null, homeThreadId: null },
  ];
  const projects = [
    { id: "p-chief", title: "Chief of Staff" },
    { id: "p-raw", title: "scratch repo" },
  ];

  it("never lists the creation intro as the person's message: a search for the hello's words is the Bot's hello (Q-09)", () => {
    const intro = introIds("t-chief").messageId;
    const brief = match("t-chief", "p-chief", { messageId: intro, snippet: '…then end with exactly "Tell me what you need." Don\'t name any files…' });
    // T3 returns one match per chat, the person's first: the intro stands for the chat's hello.
    const hello = messageResults([brief], bots, projects, { otherChats: false, query: "tell me what you need" });
    expect(hello.map((result) => [result.key, result.source, result.snippet, result.messageId])).toEqual([["t-chief", "assistant", "Tell me what you need.", null]]);
    // A word only in the brief is no result; a restarted intro has its own fixed id.
    expect(messageResults([brief], bots, projects, { otherChats: false, query: "files" })).toEqual([]);
    expect(messageResults([match("t-inbox", "p-inbox", { messageId: introIds("t-inbox", 2).messageId })], bots, projects, { otherChats: false, query: "quarterly" })).toEqual([]);
    // The person typing the same words is their message.
    expect(messageResults([match("t-chief", "p-chief", { messageId: "m-typed" })], bots, projects, { otherChats: false, query: "quarterly" }).map((result) => [result.source, result.messageId])).toEqual([["user", "m-typed"]]);
  });

  it("names each match's Bot, keeps T3's order, and leaves out other chats unless they are shown", () => {
    const matches = [match("t-inbox", "p-inbox", { source: "assistant" }), match("t-raw", "p-raw"), match("t-chief", "p-chief"), match("t-side", "p-chief")];
    const results = messageResults(matches, bots, projects, { otherChats: false });
    expect(results.map((result) => [result.key, result.bot?.slug ?? null, result.home])).toEqual([
      ["t-inbox", "inbox", true],
      ["t-chief", "chief", true],
      ["t-side", "chief", false],
    ]);
    expect(results[0]).toMatchObject({ source: "assistant", snippet: "the quarterly report", at: "2026-10-16T08:00:00.000Z", projectTitle: null, messageId: "m-t-inbox", quality: 1 });
    // An older server's match: no id or quality, still a result.
    expect(messageResults([match("t-chief", "p-chief", { messageId: null, quality: null, hits: null })], bots, projects, { otherChats: false })[0]).toMatchObject({ messageId: null, quality: null });
    const all = messageResults(matches, bots, projects, { otherChats: true });
    expect(all.find((result) => result.key === "t-raw")).toMatchObject({ bot: null, home: false, projectTitle: "scratch repo" });
  });

  it("shows a person's message without the budget line OpenBots added, and drops a match only in it", () => {
    const line = '<openbots-budget day="2026-10-21">Automatic work today: 3 of 48 runs (45 left). Resets at midnight (UTC).</openbots-budget>';
    const results = messageResults(
      [
        match("t-chief", "p-chief", { snippet: `…book the flights ${line}` }),
        match("t-side", "p-chief", { snippet: `…what I asked ${line}` }),
        match("t-other", "p-chief", { snippet: `…runs (45 left). Resets at midnight (UTC).</openbots-budget>` }),
        match("t-inbox", "p-inbox", { source: "assistant", snippet: `you have 45 left ${line}` }),
      ],
      bots,
      projects,
      { otherChats: false, query: "left" },
    );
    // "book the flights" matched "left"? No: only the line did; the reply (assistant) is never touched.
    expect(results.map((result) => [result.key, result.snippet])).toEqual([["t-inbox", `you have 45 left ${line}`]]);
    const flights = messageResults([match("t-chief", "p-chief", { snippet: `…book the flights ${line}` })], bots, projects, { otherChats: false, query: "flights" });
    expect(flights.map((result) => result.snippet)).toEqual(["…book the flights"]);
  });

  it("shows a reply without the server's sender line it repeated, and drops a match only in it", () => {
    const note = `[${["T", "3"].join("")} Code: scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.]`;
    const results = messageResults(
      [
        match("t-chief", "p-chief", { source: "assistant", snippet: `${note} Good morning! Your brief is ready.` }),
        match("t-side", "p-chief", { source: "assistant", snippet: "…typing in this chat.] Good morning! Your brief is ready." }),
        match("t-inbox", "p-inbox", { source: "assistant", snippet: note }),
        // The person's own words are never touched.
        match("t-typed", "p-chief", { snippet: `I saw ${note} today` }),
      ],
      bots,
      projects,
      { otherChats: false, query: "morning" },
    );
    expect(results.map((result) => [result.key, result.snippet])).toEqual([
      ["t-chief", "Good morning! Your brief is ready."],
      ["t-side", "…Good morning! Your brief is ready."],
      ["t-typed", `I saw ${note} today`],
    ]);
    // A word only in the line is no result.
    expect(messageResults([match("t-chief", "p-chief", { source: "assistant", snippet: `…scheduled task "scheduled-task:abc" sent this prompt, not the user typing in this chat.] Done.` })], bots, projects, { otherChats: false, query: "scheduled" })).toEqual([]);
  });

  it("lists a thread once", () => {
    expect(messageResults([match("t-chief", "p-chief"), match("t-chief", "p-chief", { snippet: "again" })], bots, projects, { otherChats: false })).toHaveLength(1);
  });
});

describe("occurrences", () => {
  it("are case-insensitive, non-overlapping, and offsets into the original text", () => {
    expect(findOccurrences("Report, report and REPORTS", "report")).toEqual([
      [0, 6],
      [8, 14],
      [19, 25],
    ]);
    expect(findOccurrences("aaaa", "aa")).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect(findOccurrences("Größe und GRÖSSE", "größe")).toEqual([[0, 5]]);
    // A letter whose lowercase is longer keeps its place: offsets still match the text.
    const text = "İstanbul trip, istanbul hotel";
    expect(findOccurrences(text, "istanbul").map(([start, end]) => text.slice(start, end))).toEqual(["istanbul"]);
    expect(findOccurrences("emoji 🎉 party 🎉", "🎉")).toEqual([
      [6, 8],
      [15, 17],
    ]);
    expect(findOccurrences("anything", "   ")).toEqual([]);
    expect(findOccurrences("", "a")).toEqual([]);
  });

  it("cut a snippet into highlighted parts", () => {
    expect(highlightSegments("…draft the Report for Q3…", "report")).toEqual([
      { text: "…draft the ", match: false },
      { text: "Report", match: true },
      { text: " for Q3…", match: false },
    ]);
    expect(highlightSegments("no hit here", "zzz")).toEqual([{ text: "no hit here", match: false }]);
    expect(highlightSegments("", "zzz")).toEqual([{ text: "", match: false }]);
  });
});

describe("the row a match is", () => {
  const rows = [
    { kind: "caption", key: "c1", text: "Today" },
    { kind: "user", key: "u1", text: "Draft the quarterly\n\nreport for Q3, please." },
    { kind: "assistant", key: "a1", text: "Here is the quarterly report draft." },
    { kind: "user", key: "u2", text: "And the quarterly report summary?" },
  ];

  it("is the newest row of the match's kind holding the snippet (T3 collapses whitespace and cuts with …)", () => {
    expect(locateMatchRow(rows, { source: "user", snippet: "…the quarterly report…" })).toBe("u2");
    expect(locateMatchRow(rows, { source: "user", snippet: "Draft the quarterly report for Q3" })).toBe("u1");
    expect(locateMatchRow(rows, { source: "assistant", snippet: "the quarterly report draft." })).toBe("a1");
    // The kind T3 named is not loaded: the other kind's row still finds it.
    expect(locateMatchRow(rows.filter((row) => row.kind !== "assistant"), { source: "assistant", snippet: "quarterly report summary" })).toBe("u2");
    expect(locateMatchRow(rows, { source: "user", snippet: "not in any message" })).toBeNull();
    expect(locateMatchRow(rows, { source: "user", snippet: "…" })).toBeNull();
  });

  it("is the row of the match's message when T3 names it (T3 #24343), even where the text alone finds another", () => {
    const withIds = [
      { kind: "user", key: "u1", messageId: "m1", text: "Read the [zephyr plan](https://example.com/z) first." },
      { kind: "assistant", key: "a1:pre", messageId: "m2", text: "Looking." },
      { kind: "assistant", key: "a1", messageId: "m2", text: "The zephyr plan is ready." },
      { kind: "user", key: "u2", messageId: "m3", text: "Read the zephyr plan first." },
    ];
    // T3 cuts the snippet from the message as it reads (the link as its text): by text it is u2, by id u1.
    expect(locateMatchRow(withIds, { source: "user", snippet: "Read the zephyr plan first." })).toBe("u2");
    expect(locateMatchRow(withIds, { source: "user", snippet: "Read the zephyr plan first.", messageId: "m1" })).toBe("u1");
    // A reply shown as several rows: the one holding the snippet, else its first.
    expect(locateMatchRow(withIds, { source: "assistant", snippet: "zephyr plan is ready", messageId: "m2" })).toBe("a1");
    expect(locateMatchRow(withIds, { source: "assistant", snippet: "…", messageId: "m2" })).toBe("a1:pre");
    // An id no loaded row has: further back, so not found yet (the chat pages on), never the newer look-alike.
    expect(locateMatchRow(withIds, { source: "user", snippet: "Read the zephyr plan first.", messageId: "m-old" })).toBeNull();
    // Rows without ids: by text, as before.
    expect(locateMatchRow(rows, { source: "user", snippet: "…the quarterly report…", messageId: "m-old" })).toBe("u2");
  });
});

describe("a match's time", () => {
  const now = Date.parse("2026-10-16T15:00:00.000Z");
  it("is the clock today, else the day", () => {
    expect(matchTime("2026-10-16T09:05:00.000Z", now, "en-US", "UTC")).toBe("9:05 AM");
    expect(matchTime("2026-10-15T09:05:00.000Z", now, "en-US", "UTC")).toBe("Yesterday");
    expect(matchTime("2026-10-12T09:05:00.000Z", now, "en-US", "UTC")).toBe("Monday");
    expect(matchTime("2026-09-02T09:05:00.000Z", now, "en-US", "UTC")).toBe("Sep 2");
    expect(matchTime("2025-09-02T09:05:00.000Z", now, "en-US", "UTC")).toBe("Sep 2, 2025");
    expect(matchTime(null, now)).toBeNull();
    expect(matchTime("not a time", now)).toBeNull();
  });
});

describe("a snippet with an attached file (CP-09, shot 38)", () => {
  it("reads as the chat's file card, never the [file] marker", () => {
    const snippet = "…ines: what do the notes say, and what does the image show? [file] inbox/psd3-notes.txt · Text · 128 B";
    expect(plainSnippet(snippet, "psd3")).toBe("…ines: what do the notes say, and what does the image show? psd3-notes.txt · Text · 128 B");
    expect(highlightSegments(plainSnippet(snippet, "psd3"), "psd3").filter((part) => part.match).map((part) => part.text)).toEqual(["psd3"]);
    expect(plainSnippet("[file] inbox/a.pdf · PDF · 2 KB [file] inbox/b.csv · CSV · 1 KB")).toBe("a.pdf · PDF · 2 KB b.csv · CSV · 1 KB");
    // Only the marker as OpenBots writes it.
    expect(plainSnippet("see [file](out/f.md) in inbox/")).toBe("see file in inbox/");
  });
});

describe("a snippet as plain text (QA RQ-05)", () => {
  it("shows a link as its text, with the match still marked", () => {
    const snippet = "…The summary is in [Q3 summary](out/q3-summary.md).";
    expect(plainSnippet(snippet, "summary")).toBe("…The summary is in Q3 summary.");
    expect(highlightSegments(plainSnippet(snippet, "Q3 sum"), "Q3 sum")).toEqual([
      { text: "…The summary is in ", match: false },
      { text: "Q3 sum", match: true },
      { text: "mary.", match: false },
    ]);
    // Only the link's target holds the query: the target stays, in parentheses, so the match shows.
    expect(plainSnippet(snippet, "q3-summary.md")).toBe("…The summary is in Q3 summary (out/q3-summary.md).");
    expect(highlightSegments(plainSnippet(snippet, "q3-summary.md"), "q3-summary.md").filter((part) => part.match).map((part) => part.text)).toEqual(["q3-summary.md"]);
    // A title, an angle-bracket target, an image, a reference link, an autolink.
    expect(plainSnippet('See [the plan](https://x.example/p "Plan") and [docs](<docs/a.md>)')).toBe("See the plan and docs");
    expect(plainSnippet("![revenue chart](out/chart.png) shows [growth][1] at <https://x.example/r>")).toBe("revenue chart shows growth at https://x.example/r");
  });

  it("drops a link's syntax that T3's cut left half of", () => {
    expect(plainSnippet("…mary](out/q3-summary.md). Revenue grew")).toBe("…mary. Revenue grew");
    expect(plainSnippet("The summary is in [Q3 summary](out/q3-su…")).toBe("The summary is in Q3 summary…");
    expect(plainSnippet("The summary is in [Q3 summ…")).toBe("The summary is in Q3 summ…");
  });

  it("takes out emphasis, code and line markers, never a word's own underscores or stars", () => {
    expect(plainSnippet("**Bold**, __strong__, *it*, _em_, `npm test`, ~~old~~")).toBe("Bold, strong, it, em, npm test, old");
    expect(plainSnippet("# Weekly report\n- West +7.5%\n2. East\n> quoted")).toBe("Weekly report West +7.5% 2. East quoted");
    expect(plainSnippet("run my_script_name with 2*3*4 and snake_case_too")).toBe("run my_script_name with 2*3*4 and snake_case_too");
    // Inside a word, and a line's own text: as it is.
    expect(plainSnippet("keep 2**3**4 and x__y__z")).toBe("keep 2**3**4 and x__y__z");
    // A word on its own between them is Markdown's strong text (the bubble shows it so): its text.
    expect(plainSnippet("call __init__ first")).toBe("call init first");
    expect(plainSnippet(">= 3 items\n2024. Then it grew")).toBe(">= 3 items 2024. Then it grew");
    expect(plainSnippet("```ts\nconst a = 1;\n```")).toBe("const a = 1;");
    // Escaped punctuation is the character itself, never emphasis or a link.
    expect(plainSnippet(String.raw`\*not italic\* and \[not a link\](x)`)).toBe("*not italic* and [not a link](x)");
    // Plain text is left as it is, private-use characters included.
    expect(plainSnippet("Plain words, 50% off (today) [sic]")).toBe("Plain words, 50% off (today) [sic]");
    expect(plainSnippet("icon \uE02A here, **bold**")).toBe("icon \uE02A here, bold");
  });

  it("takes the markers out of a snippet T3 flattened to one line, and keeps the match (QA pass 2, shot 70)", () => {
    const snippet = "\u2026 cancel. - Two people are out the week of the offsite; they asked for a recording of Day 1. ### Next week I will book the flights. ###\u2026";
    const plain = plainSnippet(snippet, "recording");
    expect(plain).toBe("\u2026 cancel. Two people are out the week of the offsite; they asked for a recording of Day 1. Next week I will book the flights. \u2026");
    expect(highlightSegments(plain, "recording").filter((part) => part.match).map((part) => part.text)).toEqual(["recording"]);
    expect(plainSnippet("\u2026- Lisbon fits 40 * Porto fits 35. + Remote")).toBe("\u2026Lisbon fits 40 * Porto fits 35. Remote");
    // Not a marker: a word's own #, a number, a dash between words or numbers.
    expect(plainSnippet("C# code, issue #1, 2 - 3 and this - that")).toBe("C# code, issue #1, 2 - 3 and this - that");
    // A minus sign that isn't a list marker (review of fix/qa-2-ui).
    expect(plainSnippet("(a) - (b)")).toBe("(a) - (b)");
    expect(plainSnippet("Total: - 5")).toBe("Total: - 5");
    expect(plainSnippet("It fell. - 5 points since Monday")).toBe("It fell. - 5 points since Monday");
  });

  it("reads a table, typed \\n breaks and HTML tags as plain words, the match marked where the sidebar shows it (FLOW-WALK-2 N2)", () => {
    // OpenBot's message as T3 cut it for "Lisbon": a Markdown table and a <details> fold, its line breaks typed as \n.
    const snippet = String.raw`…--- | --- |\n| Lisbon | 40 | $18,400 | Terrace, free Nov 12 to 14 |\n| Porto | 35 | $15,200 | Backup dates Nov 19 to 21 |\n\n<details>\n<summary>How I priced it</summary>\n\nQuotes from three vendors, taxes included.\n\n</details>…`;
    const plain = plainSnippet(snippet, "Lisbon");
    expect(plain).toBe("…Lisbon · 40 · $18,400 · Terrace, free Nov 12 to 14 · Porto · 35 · $15,200 · Backup dates Nov 19 to 21 How I priced it Quotes from three vendors, taxes included. …");
    const shown = snippetWindow(plain, "Lisbon", 16);
    expect(highlightSegments(shown, "Lisbon").slice(0, 3)).toEqual([
      { text: "…", match: false },
      { text: "Lisbon", match: true },
      { text: " · 40 · $18,400 · Terrace, free Nov 12 to 14 · Porto · 35 · $15,200 · Backup dates Nov 19 to 21 How I priced it Quotes from three vendors, taxes included. …", match: false },
    ]);
    // A whole flattened table: its header, rule and rows as cells.
    expect(plainSnippet("| Venue | Seats | | --- | :---: | | Lisbon | 40 |")).toBe("Venue · Seats · Lisbon · 40");
    // The match deep in a row: the sidebar's window opens on a cell, never on a separator.
    const deep = plainSnippet("| Venue | Seats | Price | Notes | | --- | --- | --- | --- | | Lisbon | 40 |…", "Lisbon");
    expect(snippetWindow(deep, "Lisbon", 16)).toBe("…Notes · Lisbon · 40…");
  });

  it("keeps pipes, backslashes and angle brackets that aren't a table, a break or HTML", () => {
    expect(plainSnippet("ls | grep x | wc -l")).toBe("ls | grep x | wc -l");
    expect(plainSnippet("use the <Button> component when a < b")).toBe("use the <Button> component when a < b");
    expect(plainSnippet(String.raw`C:\new\notes and split on \n please`)).toBe(String.raw`C:\new\notes and split on \n please`);
    expect(plainSnippet(String.raw`a literal \\n stays`)).toBe(String.raw`a literal \n stays`);
  });
});

describe("a handed-over message's snippet (QA v0.4 bug 9)", () => {
  const envelope = handoffEnvelope({ nonce: "c66e3214", id: "h1", from: { name: "Note Taker", botId: "notes" }, task: "Find venues for the offsite", context: "Lisbon or Porto, 40 people", files: [], reply: true });
  const flat = envelope.replace(/\s+/g, " ");

  it("drops the envelope's tags and OpenBots' own lines, keeps the peer's text and names the delivery", () => {
    expect(envelopeSnippet(flat)).toEqual({ nonce: "c66e3214", text: "Find venues for the offsite Lisbon or Porto, 40 people" });
  });

  it("reads a snippet T3 cut on both sides", () => {
    const at = flat.indexOf("</task-");
    // T3's own cut (QA shot 68): "…</task-…> <context-…>Lisbon… Treat this as a reques…".
    expect(envelopeSnippet(`…${flat.slice(at, at + 110)}…`)).toEqual({ nonce: "c66e3214", text: "…Lisbon or Porto, 40 people…" });
    expect(envelopeSnippet(`…${flat.slice(at - 10, at + 50)}…`)).toEqual({ nonce: "c66e3214", text: "…he offsite Lisbon or Porto…" });
    const start = flat.indexOf("sk-c66e3214>");
    expect(envelopeSnippet(`…${flat.slice(start, start + 50)}…`)?.text).toBe("…Find venues for the offsite…");
  });

  it("shows a message from Slack as the owner's words, never the channel frame", () => {
    const frame = channelFrame({
      nonce: "a1b2c3d4",
      surface: "Slack",
      at: "2026-10-22T09:14:03-07:00",
      messages: [
        { text: "Book the Lisbon venue", quoted: [{ from: null, text: "Venue has 40 seats" }], files: [] },
        { text: "and tell Ana", quoted: [], files: ["inbox/from-slack-1/plan.pdf"] },
      ],
    }).replace(/\s+/g, " ");
    expect(envelopeSnippet(frame)).toEqual({ nonce: "a1b2c3d4", text: "Book the Lisbon venue Venue has 40 seats and tell Ana inbox/from-slack-1/plan.pdf" });
    // T3's cuts: inside the owner's words, and across the frame's closing lines.
    const at = frame.indexOf("Lisbon");
    expect(envelopeSnippet(`…${frame.slice(at, frame.indexOf(" seats") + 6)}…`)).toEqual({ nonce: "a1b2c3d4", text: "…Lisbon venue Venue has 40 seats…" });
    const end = frame.indexOf("and tell Ana");
    const tail = envelopeSnippet(`…${frame.slice(end)}`);
    expect(tail?.text).toBe("…and tell Ana inbox/from-slack-1/plan.pdf");
    expect(tail?.text).not.toMatch(/Your owner wrote|Quoted text is from|channel-|owner-|quoted-|files-/);
    const start = frame.indexOf("er-a1b2c3d4>");
    expect(envelopeSnippet(`…${frame.slice(start, frame.indexOf(" venue") + 6)}…`)?.text).toBe("…Book the Lisbon venue…");
  });

  it("leaves every other snippet alone", () => {
    expect(envelopeSnippet("the quarterly report")).toBeNull();
    expect(envelopeSnippet("a <b> tag and <task-1> without a nonce")).toBeNull();
  });

  it("drops nested quote marks T3 flattened into the text", () => {
    expect(plainSnippet("> > Lisbon works best. > Book it?")).toBe("Lisbon works best. Book it?");
    expect(plainSnippet("if a > b then")).toBe("if a > b then");
  });
});

describe("a sender's handoff block in its own chat's snippet (v0.4 backlog)", () => {
  const nameOf = (to: string) => ({ "inbox-concierge": "Inbox Concierge" })[to] ?? to;
  const reply = 'Here is the plan. ```openbots-handoff {"to": "inbox-concierge", "task": "Draft an email to Ana", "context": "She prefers \\"short\\" notes", "reply": true} ``` I asked Inbox Concierge.';

  it("shows the block as the chat's card does, never its JSON", () => {
    expect(handoffBlockSnippet(reply, nameOf)).toBe('Here is the plan. Hand off to Inbox Concierge: Draft an email to Ana · She prefers "short" notes I asked Inbox Concierge.');
    expect(handoffBlockSnippet('```openbots-handoff {"to": "Inbox Concierge", "task": "Draft it"} ```', nameOf)).toBe("Hand off to Inbox Concierge: Draft it");
  });

  // The pinned server hides code marks in its snippets (ThreadSearch.buildSearchSnippet: "```py\nf()\n```"
  // reads "py f()"), so a block arrives with no fence: Search showed its raw JSON (taste-3).
  it("shows a block whose fences the server hid as its card too", () => {
    expect(handoffBlockSnippet('Here is the plan. openbots-handoff {"to": "inbox-concierge", "task": "Draft an email to Ana", "context": "She prefers \\"short\\" notes", "reply": true} I asked Inbox Concierge.', nameOf)).toBe('Here is the plan. Hand off to Inbox Concierge: Draft an email to Ana · She prefers "short" notes I asked Inbox Concierge.');
    expect(handoffBlockSnippet('…email to Ana with the offsite plan below. Don\'t send it.", "context": "Lisbon, Nov 12-14, 8 people.", "reply": true}', nameOf)).toBe("…Hand off: email to Ana with the offsite plan below. Don't send it. · Lisbon, Nov 12-14, 8 people.");
    expect(handoffBlockSnippet('…email to Ana", "reply": true} I asked Inbox Concierge.', nameOf)).toBe("…Hand off: email to Ana I asked Inbox Concierge.");
    expect(handoffBlockSnippet('Over to you. openbots-handoff {"to": "inbox-concierge", "task": "Draft an em…', nameOf)).toBe("Over to you. Hand off to Inbox Concierge: Draft an em…");
    expect(handoffBlockSnippet('…a JSON example {"task": "x"} for you', nameOf)).toBeNull();
    expect(handoffBlockSnippet("…ends the brief at 5 } and more", nameOf)).toBeNull();
  });

  it("keeps the words a block was cut inside, where the match is (qa-5: the snippet had lost \"offsite\")", () => {
    const hit = handoffBlockSnippet('…ail to Ana with the offsite plan below. Don\'t send it.", "context": "Lisbon", "reply": true}', nameOf);
    expect(hit).toContain("offsite");
    expect(hit).toBe("…Hand off: ail to Ana with the offsite plan below. Don't send it. · Lisbon");
  });

  it("keeps what T3's cut left of a block", () => {
    expect(handoffBlockSnippet('…the plan. ```openbots-handoff {"to": "inbox-concierge", "task": "Draft an em…', nameOf)).toBe("…the plan. Hand off to Inbox Concierge: Draft an em…");
    expect(handoffBlockSnippet('…ft an email to Ana", "reply": true} ``` I asked Inbox Concierge.', nameOf)).toBe("…Hand off: ft an email to Ana I asked Inbox Concierge.");
    // Cut inside the `to`: a slug's tail is not words.
    expect(handoffBlockSnippet('…concierge", "task": "Draft it"} ``` I asked.', nameOf)).toBe("…Hand off: Draft it I asked.");
    expect(handoffBlockSnippet('…"to": "inbox-concierge", "task": "Draft an email to Ana"} ``` I asked.', nameOf)).toBe("…Hand off to Inbox Concierge: Draft an email to Ana I asked.");
    expect(handoffBlockSnippet('Over to you. ```openbots-handoff {"to": "inbox-con…', nameOf)).toBe("Over to you. Hand off…");
  });

  it("leaves every other snippet alone", () => {
    expect(handoffBlockSnippet("the quarterly report", nameOf)).toBeNull();
    expect(handoffBlockSnippet("```ts const a = 1 ``` and more", nameOf)).toBeNull();
    expect(handoffBlockSnippet('…a code block ``` then text', nameOf)).toBeNull();
  });
});

describe("snippetWindow (a one-line hit shows its match)", () => {
  it("starts a long snippet a few words before its first match, at a word, with an ellipsis", () => {
    const text = '/script {"steps":[{"say":"The zephyrine report is ready: three vendors, one pick."}]}';
    const shown = snippetWindow(text, "zephyrine", 12);
    expect(shown.startsWith("…")).toBe(true);
    expect(shown).toContain("zephyrine report");
    expect(shown.indexOf("zephyrine")).toBeLessThanOrEqual(14);
  });
  it("leaves a snippet whose match is already near the start, or that has none, alone", () => {
    expect(snippetWindow("The zephyrine report", "zephyrine", 12)).toBe("The zephyrine report");
    expect(snippetWindow("nothing to see here at all, really nothing", "zzz", 12)).toBe("nothing to see here at all, really nothing");
    expect(snippetWindow("…already cut before the long zephyrine", "zephyrine", 12)).toBe("…the long zephyrine");
  });
});
