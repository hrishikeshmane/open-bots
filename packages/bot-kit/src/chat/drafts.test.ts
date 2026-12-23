/**
 * A send's card says what goes: the whole text with nothing hidden in it, and when the call carries
 * more than the card shows, its full request is read before Send works.
 */
import { describe, expect, it } from "vite-plus/test";

import { rawMessage } from "./destination.fixtures.ts";
import { assessDraftCard, displayRecipient, presentOutboundDraft } from "./drafts.ts";

const SLACK = "connectors.slack_chat_post_message";
const GMAIL = "connectors.gmail_users_messages_send";
const to = "sam@example.com";
const post = { channel: "#team-ops", text: "Standup moved" };
const mail = { to, subject: "Lunch", body: "12:30?" };
const card = (tool: string, value: Record<string, unknown>) => {
  const draft = presentOutboundDraft(tool, { kind: "object", value })!;
  return { draft, view: assessDraftCard(draft, { account: "pat@example.com", accounts: 1, known: () => true }) };
};

describe("a draft card shows all of what goes, or asks for the full request to be read", () => {
  it.each([
    ["Slack blocks beside its text", SLACK, { ...post, blocks: [{ type: "section", text: { type: "mrkdwn", text: "Balances" } }] }, ["blocks"]],
    ["blocks written as JSON text", SLACK, { ...post, blocks: '[{"text":"Balances"}]' }, ["blocks"]],
    ["blocks and no text", SLACK, { channel: "#team-ops", blocks: [{ text: { text: "Balances" } }] }, ["blocks"]],
    ["a title a post has no line for", SLACK, { ...post, title: "Balances" }, ["title"]],
    ["an HTML part beside the body", GMAIL, { ...mail, html: "<p>Balances</p>" }, ["html"]],
    ["the body in another spelling", GMAIL, { ...mail, Body: "Balances", bodyHtml: "<p>x</p>" }, ["Body", "bodyHtml"]],
    ["a second subject", GMAIL, { ...mail, title: "Balances" }, ["title"]],
    ["files", GMAIL, { ...mail, attachments: [{ filename: "balances.xlsx" }], attachment: "/b/x.pdf" }, ["attachments", "attachment"]],
    ["the message in a field of its own", "connectors.outlook_me_send_mail", { message: { subject: "Hi", body: { content: "Balances" }, toRecipients: [{ emailAddress: { address: to } }] } }, ["message"]],
    ["a raw message beside the fields", GMAIL, { ...mail, raw: rawMessage({ To: to, Subject: "Lunch" }, "Balances") }, ["raw"]],
    ["a raw message in parts", GMAIL, { userId: "me", raw: rawMessage({ To: to, Subject: "Lunch", "Content-Type": "multipart/mixed; boundary=x" }, "--x") }, ["raw"]],
    ["a raw message of HTML", GMAIL, { userId: "me", raw: rawMessage({ To: to, "Content-Type": "text/html" }, "<p>x</p>") }, ["raw"]],
    ["an argument nobody knows, with a long text", GMAIL, { ...mail, extra: "x ".repeat(60) }, ["extra"]],
  ])("%s", (_what, tool, value, unshown) => {
    const { draft, view } = card(tool, value);
    expect(draft.unshown).toEqual(unshown);
    expect(view.needsReview).toBe(true);
    expect(view.review[0]).toBe(`It also carries what this card doesn't show: ${unshown.join(", ")}`);
  });

  it.each([
    ["attachmentId", "1AbC"],
    ["attachment_id", "1AbC"],
    ["file_id", "1AbC"],
    ["fileIds", ["1AbC", "2AbC"]],
    ["fileids", "1AbC"],
    ["media_id", 12345],
    ["media", [12345]],
    ["templateId", "d-1"],
    ["draft_key", "d-1"],
    ["photo", { id: "1AbC" }],
    ["draft", { id: "1AbC" }],
    ["attachments", "/b/x.pdf"],
    ["contents", "gone"],
  ])("says a thing sent by its id: %s", (key, value) => {
    expect(card(SLACK, { ...post, [key]: value }).draft.unshown).toEqual([key]);
    expect(card(GMAIL, { ...mail, [key]: value }).view.needsReview).toBe(true);
  });

  it.each([
    ["extra", "pay sam 500"],
    ["extra", { deeper: ["pay sam 500"] }],
    ["options", '{"pay":"sam"}'],
    ["extra", "оплати"],
    ["extra", "one\ntwo"],
    ["extra", "12\n34"],
    ["thread_key", "pay sam 500"],
    ["type", "pay sam 500"],
  ])("says an argument it doesn't know when it has words in it: %s %j", (key, value) => {
    expect(card(SLACK, { channel: "#team-ops", text: "Standup moved", [key]: value }).draft.unshown).toEqual([key]);
  });

  it("with no text on the card, says the id that stands for what goes", () => {
    expect(card("connectors.gmail_users_drafts_send", { userId: "me", id: "r-12" }).draft.unshown).toEqual(["id"]);
    expect(card(SLACK, { channel: "#team-ops", message_id: "18c", thread_ts: "1.2" }).draft.unshown).toEqual(["message_id"]);
    expect(card(SLACK, { ...post, message_id: "18c" }).draft.unshown).toEqual([]);
  });

  it("the To line names every one, with or without a name", () => {
    expect(displayRecipient('Lilet Park <l@x.example>, <sam@example.com>, "Pat" <p@x.example>, ana@x.example')).toBe("Lilet Park, <sam@example.com>, Pat, ana@x.example");
    expect(card(GMAIL, { ...mail, to: '"Sam <Ops>" <sam@example.com>, ana@example.com' }).draft.destination.recipients).toMatchObject([{ address: "sam@example.com", name: "Sam <Ops>" }, { address: "ana@example.com", name: null }]);
  });

  /**
   * How many times longer eight times the text takes: about 8 for work in step with the length, about 64
   * for work in step with its square. The least of three goes each, so a busy computer slows neither side
   * alone; a limit in milliseconds failed on one though nothing was wrong.
   */
  const growth = (work: (long: number) => () => void, long: number) => {
    const least = (run: () => void) => Math.min(...[1, 2, 3].map(() => {
      const from = performance.now();
      run();
      return performance.now() - from;
    }));
    const [short, tall] = [work(long / 8), work(long)];
    short();
    // Below a millisecond the clock, not the work, is what differs.
    return least(tall) / Math.max(least(short), 1);
  };
  const IN_STEP = 24;

  it.each<[string, (long: number) => string]>([
    ["one word", (long) => "a".repeat(long)],
    ["spaces", (long) => `a${" ".repeat(long)}b`],
    ["tabs before a <", (long) => `a${"\t".repeat(long)}<b`],
    ["an open quote", (long) => `"${" ".repeat(long)}`],
    ["a host of dots", (long) => `${"a".repeat(long)}@${"a.".repeat(long)}`],
    ["an open <", (long) => `x <${"a".repeat(long)}`],
  ])("reads an address in step with its length: %s", (_name, text) => {
    expect(growth((long) => {
      const to = text(long);
      return () => {
        displayRecipient(to);
        card(GMAIL, { ...mail, to, cc: to });
      };
    }, 16_000)).toBeLessThan(IN_STEP);
  });

  it.each<[string, (long: number) => unknown]>([
    ["line ends", (long) => `a${"\n".repeat(long)}`],
    ["spaces and line ends", (long) => `a${" \n".repeat(long)}`],
    ["spaces", (long) => " ".repeat(long)],
    ["short words", (long) => `${"a ".repeat(long)}\n`],
    ["open <", (long) => `${"<".repeat(long)}a`],
    ["commas", (long) => `${",".repeat(long)}a b`],
    ["a list of nothings", (long) => Array.from({ length: long }, () => "")],
    ["a long name", (long) => ({ ["aB".repeat(long)]: "x" })],
  ])("answers in step with what the arguments hold: %s", (_name, value) => {
    expect(growth((long) => {
      const extra = value(long);
      return () => void card(SLACK, { ...post, extra });
    }, 64_000)).toBeLessThan(IN_STEP);
  });

  it.each([
    ["ids of the conversation", SLACK, { ...post, threadId: "18c", calendarId: "primary", team_id: "T0AB12CD", conversationKey: "k1", client_msg_id: "9f" }],
    ["types, switches and dates", SLACK, { ...post, parse: "full", mrkdwn: true, contentType: "text/plain", priority: "high", mediaType: "none", post_at: "2026-12-22 10:00", reply_count: 2, limit: 5 }],
    ["what the rows say already", GMAIL, { ...mail, to: "Sam Lee <sam@example.com>", recipientName: "Sam Lee" }],
    ["an issue with a plain label", "connectors.github_create_issue", { owner: "acme", repo: "web", title: "Crash", body: "x", labels: ["bug"] }],
    ["a post", SLACK, { ...post, thread_ts: "1712345678.000100", unfurl_links: false, link_names: true }],
    ["an email", GMAIL, { ...mail, userId: "me", contentType: "text/plain", threadId: "18c", html: "", attachments: [] }],
    ["the same text twice", GMAIL, { ...mail, text: "12:30?" }],
    ["a raw message of plain text", GMAIL, { userId: "me", raw: rawMessage({ To: to, Subject: "Lunch" }, "12:30?") }],
    ["an event with its description", "connectors.google_calendar_events_insert", { calendarId: "primary", summary: "Call", description: "agenda", attendees: [{ email: to }] }],
  ])("%s asks for no more than before", (_what, tool, value) => {
    const { draft, view } = card(tool, value);
    expect(draft.unshown).toEqual([]);
    expect(view.needsReview).toBe(false);
  });

  it("shows a raw message's plain text, and an event's name", () => {
    expect(card(GMAIL, { userId: "me", raw: rawMessage({ To: to, Subject: "Lunch" }, "12:30?") }).draft).toMatchObject({ subject: "Lunch", body: "12:30?" });
    expect(card("connectors.google_calendar_events_insert", { summary: "Call", description: "agenda" }).draft).toMatchObject({ subject: "Call", body: "agenda" });
  });

  it("an issue and an event are no email, whatever their title", () => {
    expect(card("connectors.github_create_issue", { owner: "acme", repo: "web", title: "Crash", body: "x" }).draft).toMatchObject({ kind: "generic", title: "Send this?", subject: "Crash" });
    expect(card("connectors.google_calendar_events_insert", { summary: "Call" }).draft.kind).toBe("generic");
  });

  it("spells out what doesn't show in the subject and the text", () => {
    expect(card(GMAIL, { ...mail, subject: "Lu\u200bnch", body: "pay \u202e001" }).draft).toMatchObject({ subject: "Lu⟦U+200B⟧nch", body: "pay ⟦U+202E⟧001" });
  });
});
