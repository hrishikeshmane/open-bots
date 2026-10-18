/**
 * Outbound tool inputs as the apps' APIs (and connectors-mcp's names) shape them, for the
 * destination tests and the draft card's component tests. `tool` is the name the chat sees.
 */
import { base64, utf8 } from "../domain/digest.ts";

/** Gmail's `raw`: an RFC 5322 message, base64url. */
export const rawMessage = (headers: Readonly<Record<string, string>>, body = "Hi"): string =>
  base64(utf8(`${Object.entries(headers).map(([name, value]) => `${name}: ${value}`).join("\r\n")}\r\n\r\n${body}`))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

export interface DestinationFixture {
  readonly tool: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export const DESTINATION_FIXTURES = {
  /** The inbox-draft script's send: one person at another company. */
  gmailReply: {
    tool: "connectors.gmail_users_messages_send",
    input: { userId: "me", to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet" },
  },
  /** Gmail's real API: the message itself, To/Cc/Bcc in its headers (a UTF-8 encoded name). */
  gmailRaw: {
    tool: "connectors.gmail_users_messages_send",
    input: {
      userId: "me",
      raw: rawMessage({
        To: "=?UTF-8?B?TMOpYSBQYXJr?= <lea.park@northwind.example>, sam@example.com",
        Cc: "\"Ops, Team\" <ops@example.com>",
        Bcc: "board@northwind.example",
        Subject: "Q4 numbers",
      }),
    },
  },
  gmailMany: {
    tool: "connectors.gmail_users_messages_send",
    input: { to: ["a@example.com", "b@example.com", "c@example.com", "d@example.com"], cc: "e@example.com, f@example.com", bcc: [{ email: "g@example.com", name: "G" }], subject: "All hands", body: "…" },
  },
  gmailInternal: {
    tool: "connectors.gmail_users_messages_send",
    input: { to: "Sam Lee <sam@example.com>", subject: "Lunch", body: "12:30?" },
  },
  gmailForwarding: {
    tool: "connectors.gmail_users_settings_forwarding_addresses_create",
    input: { userId: "me", forwardingEmail: "archive@elsewhere.example" },
  },
  outlookSendMail: {
    tool: "connectors.outlook_me_send_mail",
    input: { message: { subject: "Hi", toRecipients: [{ emailAddress: { address: "Kim@Contoso.example", name: "Kim" } }], ccRecipients: [] }, saveToSentItems: true },
  },
  slackTeamOps: {
    tool: "connectors.slack_chat_post_message",
    input: { channel: "#team-ops", text: "Deploy is done." },
  },
  /** The Grok "CFO" case: a channel named like a private group, public, big. */
  slackExecTeam: {
    tool: "connectors.slack_chat_post_message",
    input: { channel: "C07EXEC01", channel_name: "exec-team", is_private: false, num_members: 240, team: "Acme", text: "Balances: …" },
  },
  slackChannelId: {
    tool: "connectors.slack_chat_post_message",
    input: { channel: "C024BE91L", text: "Shipped" },
  },
  slackDirect: {
    tool: "connectors.slack_chat_post_message",
    input: { channel: "U024BE7LH", text: "Ping" },
  },
  slackGroupDm: {
    tool: "connectors.slack_chat_post_message",
    input: { channel: "mpdm-pat--sam--lee-1", text: "Dinner?", thread_ts: "1712345678.000100" },
  },
  githubComment: {
    tool: "connectors.github_add_issue_comment",
    input: { owner: "acme", repo: "web", issue_number: 12, body: "Fixed in #13." },
  },
  githubIssuePublic: {
    tool: "connectors.github_create_issue",
    input: { repository: { full_name: "acme/web", private: false }, title: "Crash on save", body: "…" },
  },
  githubNewRepo: {
    tool: "connectors.github_create_repository",
    input: { name: "notes", private: false },
  },
  calendarInvite: {
    tool: "connectors.google_calendar_events_insert",
    input: {
      calendarId: "primary",
      sendUpdates: "all",
      summary: "Q4 renewal call",
      attendees: [{ email: "lilet.park@northwind.example", displayName: "Lilet Park" }, { email: "sam@example.com" }, { email: "kim@example.com", optional: true }],
    },
  },
  calendarSolo: {
    tool: "connectors.google_calendar_events_insert",
    input: { calendarId: "primary", summary: "Focus time" },
  },
  calendarPublic: {
    tool: "connectors.google_calendar_acl_insert",
    input: { calendarId: "primary", role: "reader", scope: { type: "default" } },
  },
  driveAnyone: {
    tool: "connectors.google_drive_permissions_create",
    input: { fileId: "1abc", role: "reader", type: "anyone" },
  },
  notionUnknown: {
    tool: "connectors.notion_pages_share",
    input: { page_id: "abc", text: "see this" },
  },
} satisfies Readonly<Record<string, DestinationFixture>>;
