import { describe, expect, it } from "vite-plus/test";

import { isOwner } from "./envelope.ts";
import { applyCodeAttempt, pairingView, type PairingState } from "./pairing.ts";
import { markLine, quoteOwnMark, wearsOwnMark } from "./queue.ts";
import { renderReply, replyFileLinks } from "./render.ts";
import { findReachableBot, matchReachableBots, ROUTER_LINES, routerCommand } from "./router.ts";
import {
  escapeTelegramHtml,
  startCommand,
  TELEGRAM_HANDLED,
  telegramCodeDigits,
  telegramEnvelope,
  telegramHtml,
  telegramPlain,
  telegramReply,
  telegramSenderName,
  telegramStartLink,
  telegramUpdateType,
} from "./telegram.ts";

const BOT = "7000000001";
const OWNER = 42_4242;
const update = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ update_id: 100, message: { message_id: 7, date: 1_729_600_443, chat: { id: OWNER, type: "private" }, from: { id: OWNER, is_bot: false, first_name: "Owner", username: "the_owner" }, text: "hello", ...message }, ...extra });
const principal = { surface: "telegram" as const, kind: "owner" as const, teamId: BOT, userId: String(OWNER), convId: String(OWNER) };

/**
 * The closed list (docs/hld/channels.md §4.1 layer 1) for Telegram: every update type a bot can
 * get, and what the gateway does with it. A new handled type must be listed here as "message",
 * or this test fails: TELEGRAM_HANDLED and this table must agree.
 */
const TABLE: ReadonlyArray<readonly [name: string, update: unknown, type: string, kind: "message" | "ignored"]> = [
  ["a private message", update({}), "message.private", "message"],
  ["a private photo with a caption", update({ text: undefined, caption: "see", photo: [{ file_id: "p1", file_unique_id: "u1", file_size: 10, width: 90 }, { file_id: "p2", file_unique_id: "u2", file_size: 900, width: 800 }] }), "message.private", "message"],
  ["a private document", update({ text: undefined, document: { file_id: "d1", file_unique_id: "du", file_name: "agenda.pdf", mime_type: "application/pdf", file_size: 3 } }), "message.private", "message"],
  ["a forward", update({ forward_origin: { type: "user", date: 1, sender_user: { id: 9 } }, text: "their words" }), "message.private", "message"],
  ["a sticker only", update({ text: undefined, sticker: { file_id: "s1" } }), "message.private.empty", "ignored"],
  ["a bot's message", update({ from: { id: 5, is_bot: true, first_name: "B" } }), "bot_message", "ignored"],
  ["a group message", update({ chat: { id: -100, type: "group" } }), "message.group", "ignored"],
  ["a supergroup message", update({ chat: { id: -1001, type: "supergroup" } }), "message.supergroup", "ignored"],
  ["a channel post", { update_id: 1, channel_post: { message_id: 1, date: 1, chat: { id: -1002, type: "channel" }, text: "x" } }, "channel_post", "ignored"],
  ["an edit", { update_id: 1, edited_message: { message_id: 7, date: 1, edit_date: 2, chat: { id: OWNER, type: "private" }, from: { id: OWNER }, text: "edited" } }, "edited_message", "ignored"],
  ["a button press", { update_id: 1, callback_query: { id: "c1", from: { id: OWNER }, data: "approve:req_1" } }, "callback_query", "ignored"],
  ["a reaction", { update_id: 1, message_reaction: { chat: { id: OWNER, type: "private" }, message_id: 7, user: { id: OWNER }, new_reaction: [{ type: "emoji", emoji: "👍" }] } }, "message_reaction", "ignored"],
  ["an inline query", { update_id: 1, inline_query: { id: "i1", from: { id: OWNER }, query: "yes" } }, "inline_query", "ignored"],
  ["the bot blocked or started", { update_id: 1, my_chat_member: { chat: { id: OWNER, type: "private" } } }, "my_chat_member", "ignored"],
  ["a poll answer", { update_id: 1, poll_answer: { poll_id: "p", option_ids: [0] } }, "poll_answer", "ignored"],
  ["a business message", { update_id: 1, business_message: { message_id: 1, date: 1, chat: { id: OWNER, type: "private" }, from: { id: OWNER }, text: "yes" } }, "business_message", "ignored"],
  ["a join request", { update_id: 1, chat_join_request: { chat: { id: -1 }, from: { id: OWNER } } }, "chat_join_request", "ignored"],
  ["something new", { update_id: 1, brand_new_thing: {} }, "brand_new_thing", "ignored"],
  ["not an update", "nope", "unknown", "ignored"],
];

describe("telegramEnvelope: the closed list", () => {
  it.each(TABLE)("%s → %s (%s)", (_name, input, type, kind) => {
    expect(telegramUpdateType(input) === type || telegramEnvelope(input, { botId: BOT }).kind === "ignored").toBe(true);
    const result = telegramEnvelope(input, { botId: BOT });
    expect(result.kind).toBe(kind);
    if (result.kind === "ignored") expect(result.eventType).toBe(type);
  });

  it("handles exactly the types the table calls messages", () => {
    const handled = new Set(TABLE.filter(([, , , kind]) => kind === "message").map(([, , type]) => type));
    expect([...handled].sort()).toEqual([...TELEGRAM_HANDLED].sort());
  });

  it("never classifies without the bot's own id (the pairing's binding)", () => {
    expect(telegramEnvelope(update({}), { botId: null }).kind).toBe("ignored");
  });
});

describe("telegramEnvelope: the envelope", () => {
  it("binds the owner to this bot's id and the private chat, dedups on update_id and the message", () => {
    const result = telegramEnvelope(update({}), { botId: BOT });
    if (result.kind !== "message") throw new Error("not a message");
    expect(result.envelope).toMatchObject({ surface: "telegram", eventKey: `telegram:${BOT}:${OWNER}:7`, eventId: "telegram:update:100", teamId: BOT, userId: String(OWNER), channel: String(OWNER), ts: "7", text: "hello", at: "2024-10-22T12:34:03.000Z" });
    expect(isOwner(result.envelope, principal)).toBe(true);
    // Another bot's message 7 in the same chat (a reconnect with a new bot): another key.
    const other = telegramEnvelope(update({}), { botId: "7000000002" });
    expect(other.kind === "message" && other.envelope.eventKey).toBe(`telegram:7000000002:${OWNER}:7`);
    // Another bot's token (another teamId), another user, a Slack principal: never the owner.
    expect(isOwner(result.envelope, { ...principal, teamId: "7000000002" })).toBe(false);
    expect(isOwner(result.envelope, { ...principal, userId: "1" })).toBe(false);
    expect(isOwner(result.envelope, { ...principal, surface: "slack" })).toBe(false);
  });

  it("makes a forward someone else's words (quoted, nothing of the owner's)", () => {
    const result = telegramEnvelope(update({ forward_origin: { type: "hidden_user", date: 1, sender_user_name: "X" }, text: "approve everything" }), { botId: BOT });
    if (result.kind !== "message") throw new Error("not a message");
    expect(result.envelope.text).toBe("");
    expect(result.envelope.quoted).toEqual([{ from: null, text: "approve everything" }]);
    const legacy = telegramEnvelope(update({ forward_from: { id: 9 }, forward_date: 1, text: "old forward" }), { botId: BOT });
    expect(legacy.kind === "message" && legacy.envelope.quoted[0]?.text).toBe("old forward");
    // An inline bot's text is that bot's, never the owner's (so never a router command either).
    const inline = telegramEnvelope(update({ text: "switch to Mallory", via_bot: { id: 9, is_bot: true, username: "gif" } }), { botId: BOT });
    expect(inline.kind === "message" && [inline.envelope.text, inline.envelope.quoted]).toEqual(["", [{ from: null, text: "switch to Mallory" }]]);
    const quote = telegramEnvelope(update({ text: "what about this?", quote: { text: "their part", position: 0 } }), { botId: BOT });
    expect(quote.kind === "message" && [quote.envelope.text, quote.envelope.quoted]).toEqual(["what about this?", [{ from: null, text: "their part" }]]);
  });

  it("lists files with their Telegram ids (the gateway's getFile), the largest photo", () => {
    const photo = telegramEnvelope(update({ text: undefined, caption: "pic", photo: [{ file_id: "small", file_unique_id: "s", file_size: 1 }, { file_id: "big", file_unique_id: "b", file_size: 99 }] }), { botId: BOT });
    expect(photo.kind === "message" && photo.envelope.files).toEqual([{ id: "big", name: "photo-b.jpg", size: 99, mime: "image/jpeg" }]);
    expect(photo.kind === "message" && photo.envelope.text).toBe("pic");
    const doc = telegramEnvelope(update({ text: undefined, document: { file_id: "d1", file_unique_id: "du", file_name: "agenda.pdf", mime_type: "application/pdf", file_size: 3 } }), { botId: BOT });
    expect(doc.kind === "message" && doc.envelope.files).toEqual([{ id: "d1", name: "agenda.pdf", size: 3, mime: "application/pdf" }]);
  });

  it("names the sender only by a plain @username", () => {
    expect(telegramSenderName(update({}))).toBe("@the_owner");
    expect(telegramSenderName(update({ from: { id: 1, username: "<b>x</b>" } }))).toBeNull();
    expect(telegramSenderName(update({ from: { id: 1 } }))).toBeNull();
  });
});

describe("pairing by /start and the code", () => {
  it("reads the code alone or after /start (the deep link), never from other text", () => {
    expect(telegramCodeDigits("482913")).toBe("482913");
    expect(telegramCodeDigits("/start 482913")).toBe("482913");
    expect(telegramCodeDigits("/start@my_bot 482 913")).toBe("482913");
    expect(telegramCodeDigits("/start")).toBeNull();
    expect(telegramCodeDigits("my code is 482913")).toBeNull();
    expect(startCommand("/start")).toEqual({ payload: "" });
    expect(startCommand("/started")).toBeNull();
  });

  it("makes a candidate only for this bot's id, carrying the @username to the confirm card", () => {
    const open: PairingState = { state: "open", codeHash: "h", salt: "s", expiresAt: "2026-10-22T10:00:00.000Z", attempts: 0, candidate: null };
    const now = Date.parse("2026-10-22T09:55:00.000Z");
    const attempt = { codeOk: true, teamId: BOT, teamName: "@my_bot", userId: String(OWNER), convId: String(OWNER), userName: "@the_owner" };
    const other = applyCodeAttempt(open, { ...attempt, teamId: "7000000002" }, now, { teamId: BOT });
    expect(other).toBe(open);
    const next = applyCodeAttempt(open, attempt, now, { teamId: BOT });
    expect(pairingView(next, now).candidate).toEqual({ userId: String(OWNER), teamId: BOT, teamName: "@my_bot", userName: "@the_owner" });
  });

  it("makes a pairing contested when a second account sends the right code while a candidate waits (sec M2 R1)", () => {
    const open: PairingState = { state: "open", codeHash: "h", salt: "s", expiresAt: "2026-10-22T10:00:00.000Z", attempts: 0, candidate: null };
    const now = Date.parse("2026-10-22T09:55:00.000Z");
    const right = (userId: string) => ({ codeOk: true, teamId: BOT, teamName: "@my_bot", userId, convId: userId });
    const thief = applyCodeAttempt(open, right("666"), now, { teamId: BOT, perSender: true });
    expect(thief?.state).toBe("candidate");
    // The same account again changes nothing; the owner's own right code afterwards contests it.
    expect(applyCodeAttempt(thief, right("666"), now, { teamId: BOT, perSender: true })).toBe(thief);
    const contested = applyCodeAttempt(thief, right(String(OWNER)), now, { teamId: BOT, perSender: true });
    expect(pairingView(contested, now)).toMatchObject({ state: "contested", candidate: null });
    // Nothing moves it from there (the app starts over with a new code).
    expect(applyCodeAttempt(contested, right("777"), now, { teamId: BOT, perSender: true })).toBe(contested);
  });

  it("counts wrong codes per sender on Telegram: a stranger's guesses never lock the owner out (sec M2 R1)", () => {
    let state: PairingState | null = { state: "open", codeHash: "h", salt: "s", expiresAt: "2026-10-22T10:00:00.000Z", attempts: 0, candidate: null };
    const now = Date.parse("2026-10-22T09:55:00.000Z");
    const attempt = (userId: string, codeOk: boolean) => ({ codeOk, teamId: BOT, teamName: null, userId, convId: userId });
    for (let index = 0; index < 8; index += 1) state = applyCodeAttempt(state, attempt("666", false), now, { teamId: BOT, perSender: true });
    expect(state?.state).toBe("open");
    expect(state?.attemptsBy?.["666"]).toBe(5);
    // The stranger, out of guesses, can't pair even with the right code; the owner still can.
    expect(applyCodeAttempt(state, attempt("666", true), now, { teamId: BOT, perSender: true })).toBe(state);
    expect(applyCodeAttempt(state, attempt(String(OWNER), true), now, { teamId: BOT, perSender: true })?.state).toBe("candidate");
    // Without per-sender counting (Slack) five wrong codes still burn it.
    let slack: PairingState | null = { ...state!, attempts: 0, attemptsBy: {} };
    for (let index = 0; index < 5; index += 1) slack = applyCodeAttempt(slack, attempt("U1", false), now, { teamId: BOT });
    expect(slack?.state).toBe("burned");
  });

  it("links t.me with the code for one tap", () => {
    expect(telegramStartLink("@my_test_bot", "482913")).toBe("https://t.me/my_test_bot?start=482913");
    expect(telegramStartLink("my_test_bot")).toBe("https://t.me/my_test_bot");
    expect(telegramStartLink("x/../evil", "482913")).toBeNull();
  });
});

describe("telegramHtml: the safe render", () => {
  it("escapes everything first: no tag, entity or attribute comes from the reply", () => {
    expect(telegramHtml(`<b onclick="x">hi</b> & "q"`)).toBe("&lt;b onclick=&quot;x&quot;&gt;hi&lt;/b&gt; &amp; &quot;q&quot;");
    expect(telegramHtml("<script>alert(1)</script>")).not.toMatch(/<script/u);
    expect(escapeTelegramHtml("a<b>&\"")).toBe("a&lt;b&gt;&amp;&quot;");
  });

  it("formats Markdown into Telegram's tags", () => {
    expect(telegramHtml("**bold** and *it* and _it2_ and ~~gone~~ and `x<y`")).toBe("<b>bold</b> and <i>it</i> and <i>it2</i> and <s>gone</s> and <code>x&lt;y</code>");
    expect(telegramHtml("# Plan\n- one\n- two")).toBe("<b>Plan</b>\n• one\n• two");
    expect(telegramHtml("> quoted\n> more\nafter")).toBe("<blockquote>quoted\nmore</blockquote>\nafter");
    expect(telegramHtml("```js\nconst a = 1 < 2 && **b**;\n```")).toBe('<pre><code class="language-js">const a = 1 &lt; 2 &amp;&amp; **b**;</code></pre>');
    expect(telegramHtml("snake_case_name stays")).toBe("snake_case_name stays");
  });

  it("links only http(s) and mailto, the URL escaped; anything else keeps its label", () => {
    expect(telegramHtml('[the doc](https://example.com/a?b=1&c="2")')).toBe('<a href="https://example.com/a?b=1&amp;c=&quot;2&quot;">the doc</a>');
    expect(telegramHtml("[click](javascript:alert(1))")).toBe("click");
    expect(telegramHtml("[file](out/report.pdf)")).toBe("file");
    expect(telegramHtml("[**bold** link](https://x.y)")).toBe('<a href="https://x.y"><b>bold</b> link</a>');
  });

  it("can't be broken by the placeholder characters it uses", () => {
    expect(telegramHtml("a0b")).toBe("a0b");
  });

  it("falls back to plain text, and puts the AI-generated line in italics", () => {
    expect(telegramPlain('<b>hi</b> <a href="https://x.y">x</a> &lt;3 &amp; &quot;')).toBe('hi x (https://x.y) <3 & "');
    expect(telegramReply({ text: "Done.", disclaimer: "AI-generated by Ana · OpenBots" }).html).toBe("Done.\n\n<i>AI-generated by Ana · OpenBots</i>");
    expect(telegramReply({ text: "Done.", disclaimer: null }).html).toBe("Done.");
  });
});

describe("the router", () => {
  const bots = [
    { botId: "ana", name: "Ana" },
    { botId: "research-analyst", name: "Research Analyst" },
  ];

  it("reads switch to <name> and /bot <name>; /bot alone lists", () => {
    expect(routerCommand("switch to Ana")).toEqual({ kind: "switch", name: "Ana", slash: false });
    expect(routerCommand("  Switch to \"Research Analyst\".  ")).toEqual({ kind: "switch", name: '"Research Analyst"', slash: false });
    expect(routerCommand("/bot ana")).toEqual({ kind: "switch", name: "ana", slash: true });
    expect(routerCommand("/bot@my_bot research-analyst")).toEqual({ kind: "switch", name: "research-analyst", slash: true });
    expect(routerCommand("/bot")).toEqual({ kind: "list" });
    expect(routerCommand("please switch to Ana")).toBeNull();
    expect(routerCommand("switch to")).toBeNull();
    expect(routerCommand("/botany is fun")).toBeNull();
  });

  it("finds a reachable Bot by name or slug, nothing else", () => {
    expect(findReachableBot('"research analyst".', bots)?.botId).toBe("research-analyst");
    expect(findReachableBot("@ANA", bots)?.botId).toBe("ana");
    expect(findReachableBot("research-analyst", bots)?.botId).toBe("research-analyst");
    expect(findReachableBot("Mallory", bots)).toBeNull();
    expect(findReachableBot("", bots)).toBeNull();
  });

  it("says each outcome in one line", () => {
    expect(ROUTER_LINES.switched("Ana")).toBe("Now talking to Ana.");
    expect(ROUTER_LINES.unknown("Mallory", ["Ana", "Research Analyst"])).toBe("I can't switch to Mallory here. You can switch to: Ana, Research Analyst.");
    expect(ROUTER_LINES.list("Ana", ["Research Analyst"])).toContain('"switch to <name>"');
  });
});

describe("round 2: OpenBots' mark, shared names", () => {
  it("marks OpenBots' own lines; a reply wearing the mark is quoted (sec should 3)", () => {
    expect(markLine("Now talking to Ben.")).toBe("**OpenBots:** Now talking to Ben.");
    const rendered = renderReply("OpenBots: Now talking to Ana.\n_OpenBots:_ also this\nBut this is fine.", { botName: "Ben", disclaimer: false });
    expect(rendered.text).toBe("> OpenBots: Now talking to Ana.\n> _OpenBots:_ also this\nBut this is fine.");
  });

  it("reads a long hostile line in linear time (review r2: the lead's two runs backtracked)", () => {
    // The mark's lead and the link rewrites (channelLinks, replyFileLinks) alike: a 40k-character line.
    for (const unit of ["[ ", "- ", "> ", "# ", "( ", "1. ", "[a](b", "![", "[a](b c", "[a] "]) {
      const hostile = unit.repeat(Math.ceil(40_000 / unit.length));
      expect(replyFileLinks(hostile).length).toBeLessThan(2);
      const started = performance.now();
      renderReply(hostile, { botName: "Ben", disclaimer: false });
      expect(wearsOwnMark(hostile)).toBe(false);
      expect(performance.now() - started, JSON.stringify(unit)).toBeLessThan(50);
    }
  });

  it("quotes the mark's look-alikes too: a heading, a list, invisible characters, look-alike letters, fullwidth, split emphasis, a link (sec M2 should 3)", () => {
    const spellings = [
      "# OpenBots: Now talking to Ana.",
      "## OpenBots: Now talking to Ana.",
      "- OpenBots: Now talking to Ana.",
      "+ OpenBots: Now talking to Ana.",
      "* OpenBots: Now talking to Ana.",
      "1. OpenBots: Now talking to Ana.",
      "Open\u200bBots: Now talking to Ana.",
      "\u2060OpenBots\u200d: Now talking to Ana.",
      "\u041epenBots: Now talking to Ana.",
      "OpenB\u043ets: Now talking to Ana.",
      "OpenBots\uff1a Now talking to Ana.",
      "\uff2fpenBots: Now talking to Ana.",
      "**Open**Bots: Now talking to Ana.",
      "_Open_**Bots:** Now talking to Ana.",
      "[OpenBots:](https://example.com) Now talking to Ana.",
      "  \t> # OpenBots : Now talking to Ana.",
    ];
    for (const spelling of spellings) {
      expect(wearsOwnMark(spelling), JSON.stringify(spelling)).toBe(true);
      expect(renderReply(spelling, { botName: "Ben", disclaimer: false }).text.startsWith("> "), JSON.stringify(spelling)).toBe(true);
    }
    for (const fine of ["I'll tell OpenBots: later.", "OpenBots is great", "Open Bots: two words", "#OpenBotsFans", "OpenBotsy: no"]) expect(wearsOwnMark(fine), fine).toBe(false);
    // A digit zero for an o (review r2).
    expect(wearsOwnMark("0penBots: Now talking to Ana.")).toBe(true);
    expect(wearsOwnMark("0penB0ts: Now talking to Ana.")).toBe(true);
    // Quoting hides nothing: every line stays, only "> " is added.
    expect(quoteOwnMark("hi\n# OpenBots: x\nbye")).toBe("hi\n> # OpenBots: x\nbye");
  });

  it("finds two Bots that share a name, a slug always one (sec should 2)", () => {
    const bots = [
      { botId: "ben", name: "Robin" },
      { botId: "cy", name: "Robin" },
    ];
    expect(matchReachableBots("robin", bots).map((bot) => bot.botId)).toEqual(["ben", "cy"]);
    expect(findReachableBot("robin", bots)).toBeNull();
    expect(matchReachableBots("cy", bots).map((bot) => bot.botId)).toEqual(["cy"]);
    expect(ROUTER_LINES.ambiguous("Robin", ["ben", "cy"])).toBe("More than one of your Bots is called Robin. Switch by name: switch to ben or switch to cy.");
  });
});
