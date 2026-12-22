/**
 * A send's card says what goes: the whole text with nothing hidden in it, and when the call carries
 * more than the card shows, its full request is read before Send works.
 */
import { describe, expect, it } from "vite-plus/test";

import { rawMessage } from "./destination.fixtures.ts";
import { assessDraftCard, presentOutboundDraft } from "./drafts.ts";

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
