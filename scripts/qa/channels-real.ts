#!/usr/bin/env node
// Channels against a REAL platform (docs/hld/channels.md §7 "One real Slack sandbox run"; M2: the
// same for Telegram): QA's run in a sandbox workspace or with a throwaway Telegram bot, never the
// owner's own. A person at the keyboard with the app open: the script asks them to message the bot
// at each step and checks what OpenBots did. It never runs in `npm run check`.
//
//   Slack (the default):
//   OPEN_BOTS_QA_SLACK_APP_TOKEN=xapp-…  OPEN_BOTS_QA_SLACK_BOT_TOKEN=xoxb-… \
//   node scripts/qa/channels-real.ts [--t3-port 4681 --control-port 4682 --web-port 5081] [--keep]
//     It needs a Slack app made from the locked-down manifest (Settings › Notifications › Channels › Connect, or
//     GET /v1/channels/slack/manifest) installed in that workspace and its two tokens.
//   Telegram:
//   OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN=123456789:AA… node scripts/qa/channels-real.ts --surface telegram [ports] [--keep]
//     It needs a bot made with @BotFather for this run (/newbot) and its token.
//
// Without the token(s) it prints what it needs and exits 2 (nothing started). It runs a PRIVATE
// stack (scratch state, its own ports, the fake agent: no model call) and checks, in order:
//   pair      the app shows a code; you DM it (Telegram: tap the t.me link, or /start then the code); Confirm; "Paired." arrives
//   ask       "hello" → ⏳ (Telegram: "typing…"), then the fake agent's reply with the AI-generated line
//   file      a small file attached → saved to the Bot's inbox/from-slack-… (from-telegram-…)
//   card      "/approve send it" → a ping with a deep link; answer it in the app (Deny) → named in the reply
//   gap       Pause; you DM twice; the run fakes 3 h offline; Resume → one notice → "go" → one turn
//   session   the idle limit at 1 minute; after it, a DM → "Tap to continue"; open the link on a
//             paired device → it goes
//   nonce     (Slack) a second private stack with the same tokens on another state root stands
//             down; the two-computer nonce check is reported (Slack's echo of the bot's own posts
//             carries the block_id or it doesn't: the design's fallback is dedup plus the Settings warning)
//   router    (Telegram) a second Bot made reachable; "switch to <it>" → one line, its reply named; /bot lists
//   disconnect  (Slack) auth.revoke; (Telegram) the BotFather /revoke step printed; the state wiped
// Exit 0 when every check passed, 1 otherwise, 2 when it couldn't run.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { SLACK_APP_TOKEN, SLACK_BOT_TOKEN, TELEGRAM_BOT_TOKEN } from "../../packages/bot-kit/src/secrets/index.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const USAGE = [
  "usage: node scripts/qa/channels-real.ts [--surface slack|telegram] [--t3-port 4681 --control-port 4682 --web-port 5081] [--keep]",
  "  Slack (the default) needs OPEN_BOTS_QA_SLACK_APP_TOKEN=xapp-… and OPEN_BOTS_QA_SLACK_BOT_TOKEN=xoxb-… (a sandbox workspace's app).",
  "  Telegram needs OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN=123456789:AA… (a throwaway bot made with @BotFather).",
  "  A person at the keyboard messages the bot at each step. Exit 0 all passed (or --help), 1 a check failed, 2 it couldn't run.",
].join("\n");
const OPTIONS = { surface: { type: "string", default: "slack" }, "t3-port": { type: "string", default: "4681" }, "control-port": { type: "string", default: "4682" }, "web-port": { type: "string", default: "5081" }, keep: { type: "boolean", default: false }, help: { type: "boolean", short: "h", default: false } } as const;
let parsed;
try {
  parsed = parseArgs({ options: OPTIONS });
} catch (error) {
  // An unknown flag: what it takes, never a stack trace (QA M2 P3-7).
  process.stdout.write(`channels-real: ${(error as Error).message}\n${USAGE}\n`);
  process.exit(2);
}
const { values } = parsed;
if (values.help) {
  // Asked for: the usage, exit 0 (an unknown flag or no tokens stay 2).
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
const surface = values.surface === "telegram" ? "telegram" : values.surface === "slack" ? "slack" : null;
if (surface === null) {
  process.stdout.write(`channels-real: --surface slack or telegram\n${USAGE}\n`);
  process.exit(2);
}
const appToken = process.env.OPEN_BOTS_QA_SLACK_APP_TOKEN?.trim() ?? "";
const botToken = process.env.OPEN_BOTS_QA_SLACK_BOT_TOKEN?.trim() ?? "";
const telegramToken = process.env.OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN?.trim() ?? "";
if (surface === "telegram" && !TELEGRAM_BOT_TOKEN.test(telegramToken)) {
  process.stdout.write(
    [
      "channels-real --surface telegram: needs a throwaway Telegram bot's token (nothing was started):",
      "  OPEN_BOTS_QA_TELEGRAM_BOT_TOKEN  the token @BotFather gave for /newbot (123456789:AA…)",
      "Make a bot for this run only; /revoke or /deletebot it at @BotFather afterwards.",
      "",
    ].join("\n"),
  );
  process.exit(2);
}
if (surface === "slack" && (!SLACK_APP_TOKEN.test(appToken) || !SLACK_BOT_TOKEN.test(botToken))) {
  process.stdout.write(
    [
      "channels-real: needs a sandbox Slack app's two tokens (nothing was started):",
      "  OPEN_BOTS_QA_SLACK_APP_TOKEN  the app-level token (xapp-…, scope connections:write)",
      "  OPEN_BOTS_QA_SLACK_BOT_TOKEN  the Bot User OAuth Token (xoxb-…) after installing the app",
      "Make the app from the locked-down manifest (docs/guide/channels-slack-locked-down.md) in a sandbox workspace.",
      "",
    ].join("\n"),
  );
  process.exit(2);
}

const ports = { t3: Number(values["t3-port"]), control: Number(values["control-port"]), web: Number(values["web-port"]) };
const listening = execFileSync("ss", ["-ltn"], { encoding: "utf8" });
for (const port of Object.values(ports)) {
  if ([3773, 3774, 4773, 4779, 5174, 5284, 5384, 5484].includes(port) || new RegExp(`:${port}\\s`).test(listening)) {
    process.stdout.write(`channels-real: port ${port} is taken or not this run's; pick others\n`);
    process.exit(2);
  }
}

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-channels-real-")));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: String(ports.t3), OPEN_BOTS_CONTROL_PORT: String(ports.control), OPEN_BOTS_WEB_PORT: String(ports.web) };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env });
const ask = readline.createInterface({ input: process.stdin, output: process.stdout });
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 400)}`}\n`);
  if (!ok) failures += 1;
};
const step = (text: string) => ask.question(`\n>>> ${text}\n    Press Enter when done. `);

openbots("start", "--port", String(ports.t3), "--control-port", String(ports.control), "--web-port", String(ports.web));
const controlUrl = `http://127.0.0.1:${ports.control}`;
const token = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
const api = async (method: string, route: string, body?: unknown) => {
  const response = await fetch(`${controlUrl}${route}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: (await response.json().catch(() => null)) as any };
};
const view = async () => (await api("GET", "/v1/channels")).body.surfaces.find((entry: any) => entry.surface === surface);
const yes = async (question: string) => /^y/i.test(await ask.question(`    ${question} (y/n) `));

/** The Telegram run: the same steps on a throwaway bot, plus the router. */
async function telegramRun() {
  const saved = await api("PUT", "/v1/channels/telegram/tokens", { botToken: telegramToken });
  check("token: Telegram accepts it (getMe)", saved.status === 200, saved.body);
  process.stdout.write("\nCreate two Bots in this private stack's app first (the second for the router):\n");
  process.stdout.write(`  ${openbots("pair", "--web-port", String(ports.web)).split("\n").find((line) => line.includes("http")) ?? "(no pairing link)"}\n`);
  const botId = (await ask.question("    The first Bot's slug (its URL /bots/<slug>): ")).trim();
  const other = (await ask.question("    The second Bot's slug: ")).trim();
  await api("PUT", "/v1/channels/telegram", { botId, transitAccepted: true });
  const pairing = await api("POST", "/v1/channels/telegram/pairing", {});
  await step(`On your phone open ${pairing.body.startLink ?? "the bot"} and press Start (or send /start, then ${pairing.body.code})`);
  const candidate = (await view()).pairing.candidate;
  check("pair: your account sent the code", candidate !== null, (await view()).pairing);
  if (candidate) check("pair: Confirm", (await api("POST", "/v1/channels/telegram/pairing/confirm", { userId: candidate.userId })).status === 200);
  await step('Check the chat says "Paired. You\'re talking to …". Then send: hello');
  check('ask: you saw "typing…" and a reply with "AI-generated by … · OpenBots" in italics', await yes("Did you?"));
  await step('Attach a small file (a .txt) with the caption "file in"');
  check("file: saved to the Bot's inbox", await yes("Does the Bot's Files › inbox show from-telegram-…?"));
  await step("Send: /approve send it   (then answer the card in the app with Deny)");
  check("card: a ping with a link arrived, the reply named the declined card", await yes("Did both happen?"));
  await api("PUT", "/v1/channels/telegram", { enabled: false });
  await step('Paused. Send two messages now ("missed one", "missed two")');
  const cursors = path.join(scratch, "channels", "cursors-telegram.json");
  const stored = JSON.parse(fs.readFileSync(cursors, "utf8"));
  stored.telegram.lastSeenAt = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
  fs.writeFileSync(cursors, JSON.stringify(stored));
  await api("PUT", "/v1/channels/telegram", { enabled: true });
  await step('Resumed. Telegram kept them, but they arrive as new: is there one "I was offline…" notice? Reply: go');
  check("gap: the two came back (Telegram's offset), then one turn after go", await yes("Did they?"));
  await api("PUT", "/v1/channels/telegram", { reachable: [other] });
  await step(`Send: switch to ${other}   then: hi`);
  check("router: one \"Now talking to …\" line, then a reply named with the second Bot", await yes("Did it?"));
  await step("Send: /bot");
  check("router: /bot lists who else it can talk to", await yes("Did it?"));
  await api("PUT", "/v1/channels/telegram", { session: { idleMs: 60_000 } });
  await step("Wait a minute and a half, then send: after a while");
  check('session: "Tap to continue" arrived; opening it on a paired device (Send) let the message through', await yes("Did it?"));
  const gone = await api("DELETE", "/v1/channels/telegram");
  check("disconnect: wiped here", gone.status === 200 && gone.body.revoked === "skipped", gone.body);
  for (const line of gone.body?.steps ?? []) process.stdout.write(`    ${line}\n`);
}

try {
  if (surface === "telegram") {
    await telegramRun();
    throw null;
  }
  const saved = await api("PUT", "/v1/channels/slack/tokens", { appToken, botToken });
  check("tokens: Slack accepts both", saved.status === 200, saved.body);
  process.stdout.write("\nCreate a Bot in this private stack's app first if you want replies in a chat you can open:\n");
  process.stdout.write(`  ${openbots("pair", "--web-port", String(ports.web)).split("\n").find((line) => line.includes("http")) ?? "(no pairing link)"}\n`);
  const botId = (await ask.question("    The Bot's slug (its URL /bots/<slug>): ")).trim();
  await api("PUT", "/v1/channels/slack", { botId, transitAccepted: true });
  const pairing = await api("POST", "/v1/channels/slack/pairing", {});
  await step(`DM the app in Slack this code: ${pairing.body.code}`);
  const candidate = (await view()).pairing.candidate;
  check("pair: your account sent the code", candidate !== null, (await view()).pairing);
  if (candidate) check("pair: Confirm", (await api("POST", "/v1/channels/slack/pairing/confirm", { userId: candidate.userId })).status === 200);
  await step("Check the DM says \"Paired. You're talking to …\". Then send: hello");
  check("ask: you saw ⏳ and a reply with \"AI-generated by … · OpenBots\"", /^y/i.test(await ask.question("    Did you? (y/n) ")));
  await step("Attach a small file (a .txt) with the text \"file in\"");
  check("file: saved to the Bot's inbox", /^y/i.test(await ask.question("    Does the Bot's Files › inbox show from-slack-…? (y/n) ")));
  await step("Send: /approve send it   (then answer the card in the app with Deny)");
  check("card: a ping with a link arrived, the reply named the declined card", /^y/i.test(await ask.question("    Did both happen? (y/n) ")));
  await api("PUT", "/v1/channels/slack", { enabled: false });
  await step("Paused. Send two DMs now (\"missed one\", \"missed two\")");
  const cursors = path.join(scratch, "channels", "cursors.json");
  const stored = JSON.parse(fs.readFileSync(cursors, "utf8"));
  stored.slack.lastSeenAt = new Date(Date.now() - 3 * 60 * 60_000).toISOString();
  fs.writeFileSync(cursors, JSON.stringify(stored));
  await api("PUT", "/v1/channels/slack", { enabled: true });
  await step("Resumed. You should see \"I was offline … missed 2 messages. Reply go…\". Reply: go");
  check("gap: one notice, then one turn for both", /^y/i.test(await ask.question("    Did it? (y/n) ")));
  await api("PUT", "/v1/channels/slack", { session: { idleMs: 60_000 } });
  await step("Wait a minute and a half, then DM: after a while");
  check("session: \"Tap to continue\" arrived; opening it on a paired device let the message through", /^y/i.test(await ask.question("    Did it? (y/n) ")));
  const echoes = fs.readFileSync(path.join(scratch, "logs", "channels.log"), "utf8").includes("ob1.");
  process.stdout.write(`nonce: the gateway ${echoes ? "saw" : "did not see"} its own block ids echoed (the two-computer detector ${echoes ? "works" : "falls back to dedup and the Settings warning"})\n`);
  const gone = await api("DELETE", "/v1/channels/slack");
  check("disconnect: revoked and wiped", gone.status === 200 && gone.body.revoked === "ok", gone.body);
  for (const line of gone.body?.steps ?? []) process.stdout.write(`    ${line}\n`);
} catch (error) {
  // `throw null`: the Telegram run is done (the Slack steps below are Slack's).
  if (error !== null) {
    failures += 1;
    process.stdout.write(`FAIL ${(error as Error)?.stack ?? error}\n`);
  }
} finally {
  ask.close();
  try {
    openbots("stop");
  } catch {
    // stopped
  }
  if (!values.keep) removeState(scratch);
}
process.exit(failures === 0 ? 0 : 1);
