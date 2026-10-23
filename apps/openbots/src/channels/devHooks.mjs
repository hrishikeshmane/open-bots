// QA's hooks into channels, on a DEV launcher only (null / [] in prod; control/launcher.mjs puts them
// in the control paths): the stub Slack's and Telegram's origins (scripts/qa/stubs/) and the gateways'
// test faults. Never a product flag: a prod launcher ignores both variables.

/** The dev-only test Slack (OPEN_BOTS_DEV_SLACK_TEST_SERVICE: exactly `http://127.0.0.1:<port>`), else null. */
export function slackTestService({ dev, env = process.env } = {}) {
  const raw = String(env.OPEN_BOTS_DEV_SLACK_TEST_SERVICE ?? "").trim();
  if (dev !== true || raw === "") return null;
  const match = /^http:\/\/127\.0\.0\.1:(\d{2,5})$/.exec(raw);
  const port = match ? Number(match[1]) : Number.NaN;
  return match && port > 1023 && port < 65536 && ![3773, 3774, 4773, 4779, 5174, 4399, 4312, 4776, 4778].includes(port) ? raw : null;
}

/** The dev-only test Telegram Bot API (OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE: scripts/qa/stubs/telegram.mjs, the same rules), else null. */
export function telegramTestService({ dev, env = process.env } = {}) {
  return slackTestService({ dev, env: { OPEN_BOTS_DEV_SLACK_TEST_SERVICE: env.OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE } });
}

/** The dev-only gateway faults (OPEN_BOTS_DEV_CHANNEL_FAULTS, comma-separated; only `crash-before-ack`). */
export function devChannelFaults({ dev, env = process.env } = {}) {
  if (dev !== true) return [];
  return String(env.OPEN_BOTS_DEV_CHANNEL_FAULTS ?? "").split(",").map((part) => part.trim()).filter((part) => part === "crash-before-ack");
}


/** QA's session clock (OPEN_BOTS_DEV_CHANNEL_SESSION_MIN_MS, 1000 to 60000): the shortest idle and max limit a dev launcher accepts, else null (a minute). */
export function devChannelSessionMinMs({ dev, env = process.env } = {}) {
  const value = Number(String(env.OPEN_BOTS_DEV_CHANNEL_SESSION_MIN_MS ?? "").trim());
  return dev === true && Number.isInteger(value) && value >= 1000 && value <= 60_000 ? value : null;
}

/** QA's loopback links (OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS=1): continue links and card links to this computer's web app (the e2e opens them; a phone couldn't). */
export function devChannelLoopbackLinks({ dev, env = process.env } = {}) {
  return dev === true && String(env.OPEN_BOTS_DEV_CHANNEL_LOOPBACK_LINKS ?? "").trim() === "1";
}
