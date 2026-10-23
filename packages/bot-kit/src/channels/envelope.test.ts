import { describe, expect, it } from "vite-plus/test";

import { dedupKey, historyEnvelope, isOwner, principalKeyOf, SLACK_HANDLED, slackEnvelope, slackEventType, tsToIso } from "./envelope.ts";

const BOT = "UBOT0001";
const TEAM = "T0TEAM01";
const OWNER = "U0OWNER1";
const DM = "D0OWNERDM";
const principal = { surface: "slack" as const, kind: "owner" as const, teamId: TEAM, userId: OWNER, convId: DM, pairedAt: "2026-10-22T09:00:00.000Z" };

const callback = (event: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({ type: "event_callback", team_id: TEAM, api_app_id: "A0APP", event_id: "Ev0001", event, ...extra });
const dm = (fields: Record<string, unknown> = {}) => callback({ type: "message", channel: DM, channel_type: "im", user: OWNER, team: TEAM, text: "hello", ts: "1729600443.000200", ...fields });

/**
 * The closed list (docs/hld/channels.md §4.1 layer 1). Every event type an app can be sent, with
 * what the gateway does with it. A new handled type must be listed here as "message", or this
 * test fails: SLACK_HANDLED and this table must agree.
 */
const TABLE: ReadonlyArray<readonly [name: string, payload: unknown, type: string, kind: "message" | "echo" | "ignored"]> = [
  ["a DM", dm(), "message.im", "message"],
  ["a DM with a file", dm({ subtype: "file_share", files: [{ id: "F1", name: "a.pdf", size: 3, mimetype: "application/pdf", url_private_download: "https://files.slack.com/x" }] }), "message.im", "message"],
  ["a DM without channel_type (a D… channel)", dm({ channel_type: undefined }), "message.im", "message"],
  ["a channel message", callback({ type: "message", channel: "C01", channel_type: "channel", user: OWNER, text: "hi", ts: "1.1" }), "message.channels", "ignored"],
  ["a private channel message", callback({ type: "message", channel: "G01", channel_type: "group", user: OWNER, text: "hi", ts: "1.1" }), "message.groups", "ignored"],
  ["a group DM", callback({ type: "message", channel: "G02", channel_type: "mpim", user: OWNER, text: "hi", ts: "1.1" }), "message.mpim", "ignored"],
  ["an App Home message", callback({ type: "message", channel: "D9", channel_type: "app_home", user: OWNER, text: "hi", ts: "1.1" }), "message.app_home", "ignored"],
  ["an edit", dm({ subtype: "message_changed", message: { text: "edited" } }), "message_changed", "ignored"],
  ["a delete", dm({ subtype: "message_deleted" }), "message_deleted", "ignored"],
  ["a thread broadcast", dm({ subtype: "thread_broadcast" }), "thread_broadcast", "ignored"],
  ["a channel join", callback({ type: "message", subtype: "channel_join", channel: "C01", user: OWNER, ts: "1.1" }), "channel_join", "ignored"],
  ["the bot's own post (echo)", dm({ user: BOT, bot_id: "B0BOT", blocks: [{ type: "section", block_id: "ob1.n.s.t.1" }] }), "message.im", "echo"],
  ["another bot's post", dm({ user: "U0OTHERBOT", bot_id: "B0OTHER", subtype: "bot_message" }), "bot_message", "ignored"],
  ["a mention", callback({ type: "app_mention", channel: "C01", user: OWNER, text: "<@UBOT0001> yes", ts: "1.1" }), "app_mention", "ignored"],
  ["a reaction", callback({ type: "reaction_added", user: OWNER, reaction: "white_check_mark", item: { type: "message", channel: DM, ts: "1.1" } }), "reaction_added", "ignored"],
  ["a reaction removed", callback({ type: "reaction_removed", user: OWNER, reaction: "x", item: { type: "message", channel: DM, ts: "1.1" } }), "reaction_removed", "ignored"],
  ["App Home opened", callback({ type: "app_home_opened", user: OWNER, channel: DM, tab: "messages" }), "app_home_opened", "ignored"],
  ["a member joined", callback({ type: "member_joined_channel", user: OWNER, channel: "C01" }), "member_joined_channel", "ignored"],
  ["a file shared", callback({ type: "file_shared", file_id: "F1", user_id: OWNER, channel_id: DM }), "file_shared", "ignored"],
  ["a button (block_actions)", { type: "block_actions", user: { id: OWNER }, actions: [{ action_id: "approve", value: "req_123" }] }, "block_actions", "ignored"],
  ["a modal submit", { type: "view_submission", user: { id: OWNER }, view: { id: "V1" } }, "view_submission", "ignored"],
  ["a modal closed", { type: "view_closed", user: { id: OWNER } }, "view_closed", "ignored"],
  ["a shortcut", { type: "shortcut", callback_id: "x", user: { id: OWNER } }, "shortcut", "ignored"],
  ["a message action", { type: "message_action", callback_id: "x", user: { id: OWNER } }, "message_action", "ignored"],
  ["a slash command", { command: "/approve", text: "req_123", user_id: OWNER, channel_id: DM }, "slash_commands", "ignored"],
  ["tokens revoked", callback({ type: "tokens_revoked", tokens: { bot: [BOT] } }), "tokens_revoked", "ignored"],
  ["app uninstalled", callback({ type: "app_uninstalled" }), "app_uninstalled", "ignored"],
  ["garbage", "not an object", "unknown", "ignored"],
  ["an event without a type", callback({ channel: DM }), "unknown", "ignored"],
];

describe("the closed list of Slack event types", () => {
  it.each(TABLE)("%s → %s (%s)", (_name, payload, type, kind) => {
    expect(slackEventType(payload)).toBe(type);
    expect(slackEnvelope(payload, { botUserId: BOT }).kind).toBe(kind);
  });

  it("lists every handled type in the table, and the table handles nothing else", () => {
    const handledInTable = new Set(TABLE.filter(([, , , kind]) => kind === "message").map(([, , type]) => type));
    expect([...handledInTable].toSorted()).toEqual([...SLACK_HANDLED].toSorted());
    for (const [, payload, type, kind] of TABLE) {
      if (kind === "echo") continue;
      expect(SLACK_HANDLED.includes(type)).toBe(kind === "message");
      if (kind === "ignored") expect(slackEnvelope(payload, { botUserId: BOT })).toEqual({ kind: "ignored", eventType: type });
    }
  });

  it("is exactly message.im, frozen", () => {
    expect(SLACK_HANDLED).toEqual(["message.im"]);
    expect(Object.isFrozen(SLACK_HANDLED)).toBe(true);
  });
});

describe("slackEnvelope", () => {
  it("builds the envelope of a DM", () => {
    const result = slackEnvelope(dm(), { botUserId: BOT });
    expect(result).toEqual({
      kind: "message",
      envelope: {
        surface: "slack",
        eventKey: `slack:${DM}:1729600443.000200`,
        eventId: "Ev0001",
        principalKey: `slack:${TEAM}:${OWNER}`,
        teamId: TEAM,
        userId: OWNER,
        convKey: `slack:${DM}`,
        channel: DM,
        ts: "1729600443.000200",
        text: "hello",
        files: [],
        quoted: [],
        at: "2024-10-22T12:34:03.000Z",
      },
    });
  });

  it("never takes an organization from the payload: its enterprise_id is the installation's, not the sender's", () => {
    // A Slack Connect DM from another workspace on a Grid install: event.team is theirs, enterprise_id ours.
    const result = slackEnvelope({ ...(dm() as Record<string, unknown>), enterprise_id: "E_OURS", event: { ...((dm() as { event: Record<string, unknown> }).event), team: "T_THEIRS", enterprise: "E_OURS" } }, { botUserId: BOT });
    expect(result.kind).toBe("message");
    if (result.kind !== "message") return;
    expect(result.envelope.teamId).toBe("T_THEIRS");
    expect("enterpriseId" in result.envelope).toBe(false);
  });

  it("names files with their download URL, and a file it can't get as unavailable", () => {
    const result = slackEnvelope(
      dm({
        subtype: "file_share",
        files: [
          { id: "F1", name: "agenda.pdf", size: 1200, mimetype: "application/pdf", url_private_download: "https://files.slack.com/files-pri/T-F1/download/agenda.pdf", url_private: "https://files.slack.com/files-pri/T-F1/agenda.pdf" },
          { id: "F2", mode: "tombstone" },
          { id: "F3", name: "x", file_access: "check_file_info", url_private: "https://files.slack.com/y" },
          "junk",
        ],
      }),
      { botUserId: BOT },
    );
    expect(result.kind === "message" ? result.envelope.files : null).toEqual([
      { id: "F1", name: "agenda.pdf", size: 1200, mime: "application/pdf", url: "https://files.slack.com/files-pri/T-F1/download/agenda.pdf" },
      { id: "F2", name: "F2", size: 0, mime: "application/octet-stream", error: "unavailable" },
      { id: "F3", name: "x", size: 0, mime: "application/octet-stream", error: "unavailable" },
    ]);
  });

  it("keeps shared and forwarded text as quoted, from nobody (no names resolved)", () => {
    const result = slackEnvelope(
      dm({
        text: "what do you make of this?",
        attachments: [
          { is_share: true, text: "the offsite moved to Lisbon", author_id: "U0SOMEONE", author_name: "Ana" },
          { from_url: "https://acme.slack.com/archives/C1/p1", message_blocks: [{ message: { blocks: [{ type: "rich_text", elements: [{ type: "rich_text_section", elements: [{ type: "text", text: "budget is " }, { type: "text", text: "approved" }] }] }] } }] },
          { original_url: "https://example.com", fallback: "Example Domain" },
          { title: "an unfurl that isn't a share", text: "not quoted" },
        ],
      }),
      { botUserId: BOT },
    );
    expect(result.kind === "message" ? result.envelope.quoted : null).toEqual([
      { from: null, text: "the offsite moved to Lisbon" },
      { from: null, text: "budget is approved" },
      { from: null, text: "Example Domain" },
    ]);
  });

  it("takes the event's own team over the payload's (a Slack Connect guest is not the owner)", () => {
    const result = slackEnvelope(dm({ team: "T0OTHER" }), { botUserId: BOT });
    expect(result.kind === "message" && result.envelope.teamId).toBe("T0OTHER");
    expect(result.kind === "message" && isOwner(result.envelope, principal)).toBe(false);
    const noTeam = slackEnvelope(dm({ team: undefined }), { botUserId: BOT });
    expect(noTeam.kind === "message" && noTeam.envelope.teamId).toBe(TEAM);
  });

  it("returns an echo's block ids, and treats the bot user's message as an echo even without bot_id", () => {
    expect(slackEnvelope(dm({ user: BOT, bot_id: "B0BOT", blocks: [{ block_id: "ob1.aa.bb.0.1" }, { block_id: "ob1.aa.bb.0.2" }, { type: "divider" }] }), { botUserId: BOT })).toEqual({ kind: "echo", blockIds: ["ob1.aa.bb.0.1", "ob1.aa.bb.0.2"], channel: DM, ts: "1729600443.000200" });
    expect(slackEnvelope(dm({ user: BOT }), { botUserId: BOT }).kind).toBe("echo");
  });

  it("is an echo only for OUR bot's posts; any other bot's message is ignored as bot_message (forged echoes)", () => {
    const tag = { blocks: [{ type: "section", block_id: "ob1.xxxxxxxx.1.zzzzzzzzzzzz.1" }] };
    const bots = { botUserId: BOT, botId: "B0BOT" };
    // Ours: by bot user, by bot id, or both.
    expect(slackEnvelope(dm({ user: BOT, bot_id: "B0BOT", ...tag }), bots).kind).toBe("echo");
    expect(slackEnvelope(dm({ user: BOT, ...tag }), bots).kind).toBe("echo");
    expect(slackEnvelope(dm({ user: undefined, bot_id: "B0BOT", subtype: "bot_message", ...tag }), bots).kind).toBe("echo");
    // Anyone else's, whatever it claims.
    for (const fields of [
      { user: "U0OTHERBOT", bot_id: "B0OTHER" },
      { user: "U0OTHERBOT", bot_profile: { id: "B0OTHER", name: "openbots" } },
      { user: undefined, subtype: "bot_message", bot_id: "B0OTHER" },
      { user: undefined, subtype: "bot_message", username: "openbots" },
      // Our bot user's id with someone else's bot id is not ours.
      { user: BOT, bot_id: "B0OTHER" },
    ]) {
      expect(slackEnvelope(dm({ ...fields, ...tag }), bots), JSON.stringify(fields)).toEqual({ kind: "ignored", eventType: "bot_message" });
    }
    // Without a known bot id, a foreign bot with a bot_id is still not ours.
    expect(slackEnvelope(dm({ user: "U0OTHERBOT", bot_id: "B0OTHER", ...tag }), { botUserId: BOT })).toEqual({ kind: "ignored", eventType: "bot_message" });
    expect(historyEnvelope({ type: "message", user: "U0OTHERBOT", bot_id: "B0OTHER", ts: "1.2", ...tag }, { teamId: TEAM, channel: DM, botUserId: BOT, botId: "B0BOT" })).toEqual({ kind: "ignored", eventType: "bot_message" });
  });

  it("ignores a DM missing its user, channel or ts", () => {
    for (const missing of ["user", "channel", "ts"]) expect(slackEnvelope(dm({ [missing]: undefined }), { botUserId: BOT })).toEqual({ kind: "ignored", eventType: "message.im" });
  });
});

describe("historyEnvelope, isOwner and keys", () => {
  it("classifies a history message like a socket one, with no event id", () => {
    const result = historyEnvelope({ type: "message", user: OWNER, text: "sent while you were away", ts: "1729600500.000100" }, { teamId: TEAM, channel: DM, botUserId: BOT });
    expect(result.kind).toBe("message");
    if (result.kind !== "message") return;
    expect(result.envelope).toMatchObject({ eventKey: `slack:${DM}:1729600500.000100`, eventId: null, teamId: TEAM, userId: OWNER, channel: DM });
    expect(isOwner(result.envelope, principal)).toBe(true);
    expect(historyEnvelope({ type: "message", user: BOT, bot_id: "B0BOT", ts: "1.2" }, { teamId: TEAM, channel: DM, botUserId: BOT }).kind).toBe("echo");
    expect(historyEnvelope({ type: "message", subtype: "message_changed", ts: "1.2" }, { teamId: TEAM, channel: DM }).kind).toBe("ignored");
    expect(historyEnvelope(null, { teamId: TEAM, channel: DM })).toEqual({ kind: "ignored", eventType: "unknown" });
  });

  it("is the owner only on an exact team, user and conversation", () => {
    const result = slackEnvelope(dm(), { botUserId: BOT });
    if (result.kind !== "message") throw new Error("expected a message");
    const envelope = result.envelope;
    expect(isOwner(envelope, principal)).toBe(true);
    expect(isOwner(envelope, null)).toBe(false);
    expect(isOwner(envelope, undefined)).toBe(false);
    expect(isOwner(envelope, { ...principal, userId: "U0OTHER" })).toBe(false);
    expect(isOwner(envelope, { ...principal, teamId: "T0OTHER" })).toBe(false);
    expect(isOwner(envelope, { ...principal, convId: "D0OTHER" })).toBe(false);
    expect(isOwner({ ...envelope, channel: "D0OTHER" }, principal)).toBe(false);
  });

  it("spells the keys and the time", () => {
    expect(principalKeyOf({ teamId: TEAM, userId: OWNER })).toBe(`slack:${TEAM}:${OWNER}`);
    expect(dedupKey({ channel: DM, ts: "1.2" })).toBe(`slack:${DM}:1.2`);
    expect(tsToIso("1729600443.123456")).toBe("2024-10-22T12:34:03.123Z");
    expect(tsToIso("junk")).toBe("1970-01-01T00:00:00.000Z");
  });
});
