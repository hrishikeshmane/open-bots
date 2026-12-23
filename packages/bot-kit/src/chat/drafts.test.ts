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

  it("reads an address at once however long it is", () => {
    // Under half a second alone; a search that goes over the text again and again takes many. The bound leaves room for a busy computer.
    const long = 50_000;
    for (const to of ["a".repeat(long), `a${" ".repeat(long)}b`, `a${"\t".repeat(long)}<b`, `"${" ".repeat(long)}`, `${"a".repeat(long)}@${"a.".repeat(long)}`, `x <${"a".repeat(long)}`]) {
      const from = performance.now();
      displayRecipient(to);
      card(GMAIL, { ...mail, to, cc: to });
      expect(performance.now() - from, to.slice(0, 5)).toBeLessThan(2_500);
    }
  });

  it("answers at once whatever the arguments hold", () => {
    const long = 200_000;
    for (const value of [`a${"\n".repeat(long)}`, `a${" \n".repeat(long)}`, " ".repeat(long), `${"a ".repeat(long)}\n`, `${"<".repeat(long)}a`, `${",".repeat(long)}a b`, Array.from({ length: long }, () => ""), { ["aB".repeat(long)]: "x" }]) {
      const from = performance.now();
      card(SLACK, { ...post, extra: value });
      expect(performance.now() - from).toBeLessThan(1_500);
    }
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
