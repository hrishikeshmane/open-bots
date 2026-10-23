import { normalizeSlackView, type SlackView } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import { channelChatNote, channelErrorText, continuedText, continueResultText, CONTINUE_TITLE, durationText, gatewayText, heldIntro, heldTime, pairOpening, pairQuestion, sessionLimitsText, sessionText, slackStatusLine } from "./copy";

const view = (patch: Record<string, unknown> = {}): SlackView =>
  normalizeSlackView({
    surface: "slack",
    connected: true,
    enabled: true,
    profile: "locked-down",
    tokens: { app: "xapp-…3f9a", bot: "xoxb-…77c1", teamId: "T01", teamName: "Acme", botUserId: "U0BOT", appId: "A01" },
    bot: { botId: "research-analyst", name: "Research Analyst" },
    principal: { userId: "U04ABCDK2", teamId: "T01", teamName: "Acme", convId: "D01", pairedAt: "2026-10-22T09:00:00.000Z" },
    session: { armed: true, reason: null, held: 0, limits: { idleMs: 900_000, maxMs: 7_200_000, never: false } },
    gateway: { state: "running" },
    ...patch,
  });

describe("Settings › Channels words", () => {
  it("says the Slack row's state in one line", () => {
    expect(slackStatusLine(null)).toBe("Not connected");
    expect(slackStatusLine(view({ connected: false }))).toBe("Not connected");
    expect(slackStatusLine(view())).toBe("On · Research Analyst · paired with you in Acme");
    expect(slackStatusLine(view({ enabled: false }))).toBe("Paused");
    expect(slackStatusLine(view({ principal: null }))).toBe("Waiting for pairing");
    expect(slackStatusLine(view({ pairing: { state: "candidate", candidate: { userId: "U1" } } }))).toBe("Waiting for pairing");
    expect(slackStatusLine(view({ gateway: { state: "stood-down", other: "other-host" } }))).toBe("Another OpenBots is connected");
    expect(slackStatusLine(view({ session: { armed: false, reason: "idle", held: 2 } }))).toBe("On · Research Analyst · 2 messages waiting for Continue");
  });

  it("puts durations and session limits in words", () => {
    expect(durationText(90_000)).toBe("2 min");
    expect(durationText(15 * 60_000)).toBe("15 min");
    expect(durationText(2 * 3_600_000)).toBe("2 hours");
    expect(durationText(7 * 86_400_000)).toBe("7 days");
    expect(sessionLimitsText({ idleMs: 900_000, maxMs: 7_200_000, never: false })).toBe("Ask again after 15 min idle, and every 2 hours");
    expect(sessionLimitsText({ idleMs: 900_000, maxMs: 7_200_000, never: true })).toBe("Never asks again");
    expect(sessionText(view({ session: { armed: false, reason: "idle", held: 1, limits: { idleMs: 900_000, maxMs: 7_200_000 } } }).session)).toBe("Asking again: it was idle 15 min. 1 message waiting.");
  });

  it("names the connection, the candidate and refusals plainly", () => {
    expect(gatewayText({ state: "running", detail: null, since: null, other: null })).toBe("Connected to Slack.");
    expect(gatewayText({ state: "error", detail: "invalid_auth", since: null, other: null })).toBe("Stopped: invalid_auth");
    expect(gatewayText({ state: "stood-down", detail: null, since: null, other: "other-host" })).toContain("another computer");
    // The full member id (sec2 #1), and the workspace only by the name the launcher gives.
    expect(pairQuestion({ userId: "U04ABCDK2", teamName: "Acme" })).toBe("Pair with U04ABCDK2 in Acme?");
    expect(pairQuestion({ userId: "U04ABCDK2", teamName: null })).toBe("Pair with U04ABCDK2 in a workspace OpenBots doesn't know?");
    expect(pairQuestion({ userId: "U04ABCDK2", teamName: "" })).not.toContain("…");
    expect(channelErrorText({ ok: false, status: 422, error: "x", code: "bad_bot_token" })).toContain("xoxb-");
    expect(channelErrorText({ ok: false, status: 500, error: "Something else." })).toBe("Something else.");
  });

  it("says Paused, not Active, while the surface is paused", () => {
    const armed = view().session;
    expect(sessionText(armed)).toBe("Active. Your Bot acts on what you send in Slack.");
    expect(sessionText(armed, false)).toBe("Paused. Turn Slack on to talk to your Bot there.");
    expect(sessionText(armed, false)).not.toContain("Active");
    expect(sessionText({ ...armed, armed: false, held: 2 }, false)).toBe("Paused. Turn Slack on to talk to your Bot there. 2 messages waiting.");
  });

  it("gives the Slack chat its own line, not another Bot's", () => {
    expect(channelChatNote("slack")).toBe("Messages here come from your Slack DM. Each card is Allow once or Deny.");
    expect(channelChatNote("slack")).not.toContain("Another Bot");
  });

  it("reopening the pairing step keeps what is under way", () => {
    const now = Date.parse("2026-10-22T09:05:00.000Z");
    const pairing = (patch: Record<string, unknown>) => view({ pairing: patch }).pairing;
    expect(pairOpening(pairing({ state: "candidate", candidate: { userId: "U1", teamId: "T01", teamName: null } }), now)).toBe("confirm");
    expect(pairOpening(pairing({ state: "open", expiresAt: "2026-10-22T09:10:00.000Z" }), now)).toBe("keep");
    expect(pairOpening(pairing({ state: "open", expiresAt: "2026-10-22T09:00:00.000Z" }), now)).toBe("mint");
    expect(pairOpening(pairing({ state: "none" }), now)).toBe("mint");
    expect(pairOpening(pairing({ state: "burned" }), now)).toBe("mint");
    expect(pairOpening(null, now)).toBe("mint");
  });

  it("says what Continue did, and what waited", () => {
    expect(CONTINUE_TITLE).toBe("Continue your Slack chat");
    expect(continueResultText({ ok: true, value: { armed: true, released: 2, discarded: 0 } })).toEqual({ ok: true, text: "You're set. 2 waiting messages are going through." });
    expect(continuedText({ released: 0, discarded: 1 })).toBe("You're set. 1 waiting message was discarded.");
    expect(continuedText({ released: 0, discarded: 0 })).toBe("You're set. Your Bot answers what you send in Slack again.");
    expect(continueResultText({ ok: false, status: 400, error: "bad", code: "bad_link" }).text).toBe("This link has expired or was used. Send your Bot a new message in Slack to get a fresh one.");
    expect(continueResultText({ ok: false, status: 401, error: "no" }).text).toBe("Open this link on a phone or computer that's already paired with OpenBots.");
    expect(heldIntro(1)).toBe("This message came in while it was paused. Nothing ran yet: send it to your Bot, or discard it.");
    expect(heldIntro(3)).toBe("These 3 messages came in while it was paused. Nothing ran yet: send them to your Bot, or discard them.");
    expect(heldTime("nope")).toBeNull();
    expect(heldTime("2026-10-22T09:05:00.000Z", Date.parse("2026-10-22T09:30:00.000Z"))).toMatch(/\d{1,2}:05/u);
  });
});
