import { normalizeSlackView, normalizeTelegramView, type SlackView, type TelegramView } from "@open-bots/bot-kit/control";
import { describe, expect, it } from "vite-plus/test";

import {
  botGoneText,
  BOTFATHER_STEPS,
  channelChatNote,
  channelErrorText,
  continueBadLink,
  continuedText,
  continueHowToPair,
  continueLine,
  continueResultText,
  continueTitle,
  CONTINUE_HOW_TO_PAIR,
  CONTESTED_LINE,
  CONTINUE_TITLE,
  disconnectedText,
  durationText,
  fileTypeWord,
  filesLine,
  filesTitle,
  foreignCodeText,
  gatewayText,
  heldIntro,
  heldReason,
  heldSendLabel,
  heldTime,
  pairContested,
  pairOpening,
  PHOTOS_LINE,
  pairQuestion,
  reachableLine,
  sessionLimitsText,
  sessionText,
  slackInSlackSummary,
  slackPairingSummary,
  slackStatusLine,
  surfaceOfLink,
  TELEGRAM_TRANSIT_LINE,
  telegramPairingSummary,
  telegramPairQuestion,
  telegramStatusLine,
  workspaceMismatchText,
} from "./copy";
import { nextReachable } from "./ReachableBots";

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

describe("Settings › Notifications › Channels words", () => {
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

  it("never reads healthy once the bound Bot is deleted (QA P2-2)", () => {
    const gone = view({ bot: { botId: "bo", name: "Bo", gone: true }, session: { armed: true, reason: null, held: 1 } });
    expect(slackStatusLine(gone)).toBe("On · Bo was deleted · pick another Bot · 1 message waiting");
    expect(slackStatusLine(view({ bot: { botId: "bo", name: "Bo", gone: true }, enabled: false }))).toBe("Paused · Bo was deleted · pick another Bot");
    expect(slackStatusLine(gone)).not.toContain("paired with you");
    expect(sessionText(gone.session, true, { gone: true })).toBe("Waiting for a Bot: what you send in Slack waits until you pick one. 1 message waiting.");
    expect(sessionText(gone.session, true, { gone: true })).not.toContain("Active");
    expect(botGoneText("Bo")).toBe("Not answering: Bo was deleted. Pick another Bot below; what you sent meanwhile waits for it.");
    expect(botGoneText("Bo")).not.toMatch(/Connected/u);
    // A Bot picked again: what waited for it is the owner's to review.
    expect(slackStatusLine(view({ session: { armed: true, reason: null, held: 2 } }))).toBe("On · Research Analyst · 2 messages waiting for you");
    expect(sessionText(view({ session: { armed: true, reason: null, held: 2 } }).session)).toBe("Active. 2 messages waiting. Review them to send or discard.");
    expect(heldIntro(2, "bot")).toBe("These 2 messages came in while no Bot was talking to this DM. Nothing ran yet: send them to your Bot, or discard them.");
    expect(heldIntro(1, "bot", "telegram")).toBe("This message came in while no Bot was talking to this chat. Nothing ran yet: send it to your Bot, or discard it.");
    // A deleted switched-to Bot's (QA M2 P3-3): whose they were and who gets them, never "paused".
    expect(heldIntro(2, "left", "telegram", { leftBot: "Ben", nextBot: "Ana" })).toBe("These 2 messages were for Ben, who isn't here any more. Nothing ran yet: send them to Ana, or discard them.");
    expect(heldReason([{ waitingFor: "left", leftBot: "Ben", nextBot: "Ana" }])).toEqual({ why: "left", leftBot: "Ben", nextBot: "Ana" });
    expect(heldReason([{ waitingFor: "bot" }, { waitingFor: "bot" }]).why).toBe("bot");
    expect(heldReason([{ waitingFor: "left", leftBot: "Ben" }, { waitingFor: "session" }]).why).toBe("session");
    // A mix of "no Bot was there" and "for a deleted Bot" is never "paused" (review r2).
    const mixed = heldReason([{ waitingFor: "bot" }, { waitingFor: "left", leftBot: "Ben", nextBot: "Ana" }]);
    expect(mixed).toEqual({ why: "bot-left", nextBot: "Ana" });
    expect(heldIntro(2, mixed.why, "slack", mixed)).toBe("These 2 messages came in while no Bot was talking to this DM, or were for a Bot that was deleted. Nothing ran yet: send them to Ana, or discard them.");
  });

  it("sums up the folds, names a workspace mismatch and a code from another workspace", () => {
    expect(slackInSlackSummary(view())).toBe("Only what needs you · Title only · AI-generated line always on");
    expect(slackInSlackSummary(view({ profile: "full", disclaimer: false, notify: { all: true, privacy: "summary" } }))).toBe("All notifications · Summary");
    // "you in Acme": the raw member id only in the "Paired with" row.
    expect(slackPairingSummary(view())).toBe("you in Acme · xoxb-…77c1");
    expect(slackPairingSummary(view())).not.toContain("U04");
    expect(slackPairingSummary(view({ principal: null, tokens: null }))).toBe("Not paired");
    expect(workspaceMismatchText({ pairedIn: "Acme", tokensFor: "Globex" })).toBe("Paired in Acme; these tokens are for another workspace (Globex): re-pair to talk to your Bot.");
    expect(foreignCodeText("Acme")).toBe("A code came from another workspace. Send it from your account in Acme.");
    expect(foreignCodeText(null)).toBe("A code came from another workspace. Send it from the workspace these tokens are for.");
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
    expect(CONTINUE_TITLE).toBe("Continue in Slack");
    expect(continueResultText({ ok: true, value: { armed: true, released: 2, discarded: 0 } })).toEqual({ ok: true, text: "You're set. 2 waiting messages are going through." });
    expect(continuedText({ released: 0, discarded: 1 })).toBe("You're set. 1 waiting message was discarded.");
    expect(continuedText({ released: 0, discarded: 0 })).toBe("You're set. Your Bot answers what you send in Slack again.");
    // Held after the list was read: not touched, and said so (sec2).
    expect(continuedText({ released: 2, discarded: 0, remaining: 1 })).toBe("You're set. 2 waiting messages are going through. 1 more message came in since; it waits in Settings › Notifications › Channels.");
    expect(CONTINUE_HOW_TO_PAIR).toContain("Settings › Computer › Add a phone");
    expect([fileTypeWord("application/pdf"), fileTypeWord("image/png"), fileTypeWord("text/plain"), fileTypeWord("application/octet-stream"), fileTypeWord(null)]).toEqual(["PDF", "Image", "Text", "File", "File"]);
    expect(continueResultText({ ok: false, status: 400, error: "bad", code: "bad_link" }).text).toBe("This link has expired or was used. Send your Bot a new message in Slack to get a fresh one.");
    expect(continueResultText({ ok: false, status: 401, error: "no" }).text).toBe("Open this link on a phone or computer that's already connected to OpenBots.");
    expect(heldIntro(1)).toBe("This message came in while it was paused. Nothing ran yet: send it to your Bot, or discard it.");
    expect([heldSendLabel(1), heldSendLabel(2)]).toEqual(["Send it", "Send them"]);
    expect(heldIntro(3)).toBe("These 3 messages came in while it was paused. Nothing ran yet: send them to your Bot, or discard them.");
    expect(heldTime("nope")).toBeNull();
    expect(heldTime("2026-10-22T09:05:00.000Z", Date.parse("2026-10-22T09:30:00.000Z"))).toMatch(/\d{1,2}:05/u);
  });
});

const telegram = (patch: Record<string, unknown> = {}): TelegramView =>
  normalizeTelegramView({
    surface: "telegram",
    connected: true,
    enabled: true,
    profile: "full",
    tokens: { bot: "7000000001:…abcd", botId: "7000000001", username: "@ana_helper_bot", botName: "Ana" },
    bot: { botId: "ana", name: "Ana" },
    principal: { userId: "424242", teamId: "7000000001", convId: "424242", pairedAt: "2026-10-22T09:00:00.000Z", userName: "@the_owner" },
    session: { armed: true, reason: null, held: 0, limits: { idleMs: 900_000, maxMs: 7_200_000, never: false } },
    gateway: { state: "running" },
    startLink: "https://t.me/ana_helper_bot",
    ...patch,
  });

describe("Settings › Notifications › Channels › Telegram words", () => {
  it("says the Telegram row's state in one line", () => {
    expect(telegramStatusLine(null)).toBe("Not connected");
    expect(telegramStatusLine(telegram({ connected: false }))).toBe("Not connected");
    expect(telegramStatusLine(telegram())).toBe("On · Ana · paired with @the_owner");
    // No @username on the account: "you".
    expect(telegramStatusLine(telegram({ principal: { userId: "424242", teamId: "7000000001" } }))).toBe("On · Ana · paired with you");
    expect(telegramStatusLine(telegram({ enabled: false }))).toBe("Paused");
    expect(telegramStatusLine(telegram({ principal: null }))).toBe("Waiting for pairing");
    expect(telegramStatusLine(telegram({ gateway: { state: "stood-down", other: "same-root" } }))).toBe("Another OpenBots is connected");
    // Telegram's 409 can be any program polling the token (design note M2).
    expect(telegramStatusLine(telegram({ gateway: { state: "stood-down", other: "other-host" } }))).toBe("Another program (or another OpenBots) is using this bot's token");
    expect(telegramStatusLine(telegram({ gateway: { state: "error", detail: "unauthorized" } }))).toBe("On · Ana · not connected to Telegram");
    expect(telegramStatusLine(telegram({ session: { armed: false, reason: "idle", held: 1 } }))).toBe("On · Ana · 1 message waiting for Continue");
    // Switched to another Bot: the one answering now.
    expect(telegramStatusLine(telegram({ active: { botId: "scout", name: "Scout" } }))).toBe("On · Scout · paired with @the_owner");
  });

  it("names Telegram, not Slack, in the connection, the session and the chat note", () => {
    expect(gatewayText({ state: "running", detail: null, since: null, other: null }, "telegram")).toBe("Connected to Telegram.");
    expect(gatewayText({ state: "stood-down", detail: null, since: null, other: "other-host" }, "telegram")).toBe("Stepped aside: OpenBots on another computer uses this bot token.");
    expect(sessionText(telegram().session, true, { surface: "telegram" })).toBe("Active. Your Bot acts on what you send in Telegram.");
    expect(sessionText(telegram().session, false, { surface: "telegram" })).toBe("Paused. Turn Telegram on to talk to your Bot there.");
    expect(sessionText({ ...telegram().session, armed: false, reason: "new" }, true, { surface: "telegram" })).toBe("Starts when you press Continue, or tap the link your Bot sends in Telegram.");
    expect(channelChatNote("telegram")).toBe("Messages here come from your Telegram chat. Each card is Allow once or Deny.");
    expect(TELEGRAM_TRANSIT_LINE).toBe("Messages and replies will pass through Telegram's servers. Bots never post anywhere but this chat.");
  });

  it("asks about the full numeric id, with the @username when there is one", () => {
    expect(telegramPairQuestion({ userId: "123456789", userName: "@the_owner" })).toBe("Pair with @the_owner (Telegram user 123456789)?");
    expect(telegramPairQuestion({ userId: "123456789" })).toBe("Pair with Telegram user 123456789?");
  });

  it("says Telegram's refusals plainly, and falls back to the shared ones", () => {
    expect(channelErrorText({ ok: false, status: 422, error: "x", code: "bad_bot_token" }, "telegram")).toBe("Telegram didn't accept that bot token. Copy it again from @BotFather: it looks like 123456789:AA…");
    expect(channelErrorText({ ok: false, status: 502, error: "x", code: "network" }, "telegram")).toContain("Couldn't reach Telegram");
    expect(channelErrorText({ ok: false, status: 409, error: "x", code: "transit_required" }, "telegram")).toBe("Tick the box about Telegram's servers first.");
    expect(channelErrorText({ ok: false, status: 409, error: "x", code: "no_tokens" }, "telegram")).toBe("Paste the bot token from @BotFather first.");
    expect(channelErrorText({ ok: false, status: 403, error: "x", code: "local_only" }, "telegram")).toBe("Change this on your computer.");
    // Slack's stay Slack's.
    expect(channelErrorText({ ok: false, status: 422, error: "x", code: "bad_bot_token" })).toContain("xoxb-");
  });

  it("walks BotFather in three steps, and says what the switch and the router do", () => {
    expect(BOTFATHER_STEPS).toHaveLength(3);
    expect(BOTFATHER_STEPS[0]).toContain("/newbot");
    expect(BOTFATHER_STEPS.join(" ")).toMatch(/ending in .bot/);
    expect(filesTitle("Ana")).toBe("Send files Ana makes");
    expect(filesTitle(null)).toBe("Send files your Bots make");
    // Documents aren't secret-masked as the reply's text is (sec-channels-m2 should 5): it says so.
    expect(filesLine("Ana")).toBe("Files it saves for that reply and links to, up to 25 MB each. They're sent as they are: nothing in them is hidden.");
    // The plural title's line agrees with it (QA M2 P3-5).
    expect(filesLine(null)).toBe("Files they save for that reply and links to, up to 25 MB each. They're sent as they are: nothing in them is hidden.");
    expect(PHOTOS_LINE).toBe("Photos arrive compressed: send one as a file to keep the original.");
    expect(reachableLine("telegram")).toContain('"switch to <name>"');
    expect(reachableLine("telegram")).toContain("/bot");
    expect(reachableLine("slack")).toBe('In Slack, send "switch to <name>" to talk to one of these.');
  });

  it("a contested pairing: Waiting for pairing, Start over, and a newer code hides it", () => {
    const contested = telegram({ principal: null, pairing: { state: "contested", expiresAt: "2026-10-22T09:10:00.000Z" } });
    expect(contested.pairing.state).toBe("contested");
    expect(telegramStatusLine(contested)).toBe("Waiting for pairing");
    // Pair again on a paired chat, contested meanwhile: still waiting.
    expect(telegramStatusLine(telegram({ pairing: { state: "contested" } }))).toBe("Waiting for pairing");
    expect(CONTESTED_LINE).toBe("Someone else sent this code; start over.");
    expect(channelErrorText({ ok: false, status: 409, error: "x", code: "pairing_contested" }, "telegram")).toBe(CONTESTED_LINE);
    // Reopened: the step shows it, it mints nothing on its own.
    expect(pairOpening(contested.pairing, Date.parse("2026-10-22T09:05:00.000Z"))).toBe("confirm");
    expect(pairContested(contested.pairing, null)).toBe(true);
    // The code Start over made outlives the contested one: the step shows the new code.
    expect(pairContested(contested.pairing, { code: "111222", expiresAt: "2026-10-22T09:20:00.000Z" })).toBe(false);
    expect(pairContested(contested.pairing, { code: "999000", expiresAt: "2026-10-22T09:10:00.000Z" })).toBe(true);
    expect(pairContested(telegram().pairing, null)).toBe(false);
  });

  it("keeps the router's list in order, never with the bound Bot, at most 20", () => {
    expect(nextReachable(["scout"], "chief", true, "ana")).toEqual(["scout", "chief"]);
    expect(nextReachable(["scout", "chief"], "scout", false, "ana")).toEqual(["chief"]);
    expect(nextReachable(["scout"], "ana", true, "ana")).toEqual(["scout"]);
    expect(nextReachable(["scout", "scout"], "scout", true, null)).toEqual(["scout"]);
    const many = Array.from({ length: 20 }, (_, index) => `bot-${index}`);
    expect(nextReachable(many, "one-more", true, null)).toHaveLength(20);
  });

  it("continues in the surface the link came from", () => {
    expect(surfaceOfLink("telegram.abc.def")).toBe("telegram");
    expect(surfaceOfLink("s.abc")).toBe("slack");
    expect(surfaceOfLink("")).toBe("slack");
    expect(continueTitle("telegram")).toBe("Continue in Telegram");
    // The same words on both surfaces.
    expect(continueTitle("slack")).toBe("Continue in Slack");
    expect(continueTitle("slack")).toBe(CONTINUE_TITLE);
    expect(continueLine("telegram")).toContain("your Telegram messages");
    expect(continueBadLink("telegram")).toBe("This link has expired or was used. Send your Bot a new message in Telegram to get a fresh one.");
    expect(continuedText({ released: 0, discarded: 0 }, "telegram")).toBe("You're set. Your Bot answers what you send in Telegram again.");
    expect(continueResultText({ ok: false, status: 400, error: "bad", code: "bad_link" }, "telegram").text).toBe(continueBadLink("telegram"));
  });

  it("after Disconnect, says the token is wiped here and the revoke is at BotFather", () => {
    expect(disconnectedText("skipped", "telegram")).toBe("Disconnected. The bot token and the pairing are gone from this computer. Telegram can't revoke a token from here: finish at @BotFather.");
    expect(disconnectedText("ok")).toBe("Disconnected. The tokens and the pairing are gone from this computer. The bot token is revoked.");
    expect(disconnectedText("failed")).toContain("Slack didn't confirm");
  });

  it("no word a person reads says T3, thread, webhook or long poll", () => {
    const words = [
      telegramStatusLine(telegram()),
      gatewayText(telegram().gateway, "telegram"),
      sessionText(telegram().session, true, { surface: "telegram" }),
      channelChatNote("telegram"),
      TELEGRAM_TRANSIT_LINE,
      reachableLine("telegram"),
      filesLine(null),
      PHOTOS_LINE,
      CONTESTED_LINE,
      continueLine("telegram"),
      disconnectedText("skipped", "telegram"),
      ...BOTFATHER_STEPS,
    ].join(" ");
    expect(words).not.toMatch(/\bT3\b|thread|webhook|long poll/iu);
  });
});
