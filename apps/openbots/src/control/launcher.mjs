// What bin/openbots.mjs needs from the control API, in two calls, so the
// launcher's own wiring stays a few lines.
import * as fs from "node:fs";
import * as path from "node:path";

import { busySignal, silentWords } from "../launcherBusy.mjs";
import { APP_DIR } from "../paths.mjs";
import { StatusError } from "../statusWords.mjs";
import { assertManagedRoots, controlPaths, controlUrl, webOrigins } from "./config.mjs";
import { launcherConnection } from "./door.mjs";
import { writeEndpoints } from "./endpoints.mjs";
import { freshFetch } from "./freshFetch.mjs";
import { devPresenceIdle } from "../notify/presence.mjs";
import { devCompactInstances } from "./chatsApi.mjs";
import { devRuleOfferInstances } from "./rulesAnswerer.mjs";
import { devReminderDelays, webPushTestService } from "../notify/webpush.mjs";
import { devChannelFaults, devChannelLoopbackLinks, devChannelSessionMinMs, slackTestService, telegramTestService } from "../channels/devHooks.mjs";
import { addAllowedOrigins, ensureControlToken, readControlToken, readOriginEntries, removeAllowedOrigins } from "./token.mjs";

const launcherVersion = () => JSON.parse(fs.readFileSync(path.join(APP_DIR, "package.json"), "utf8")).version;

/**
 * `start`: checks the managed roots, mints the token on first use, allows the
 * launcher's own bot-web origin, records where T3 and the control API listen
 * (endpoints.mjs), and returns the supervisor's `control` config. `withClaude`: a dev launcher
 * started with `--with-claude` (claude-bots on); `paths.devWithClaude` says so to bot-web (null in
 * prod), so its Set up never turns the instance on behind the launcher's back (RC2-03); `withCodex`
 * and `paths.devWithCodex` the same for codex-bots (`--with-codex`).
 */
export function prepareControl(layout, { port, webPort, t3Version, t3Url, withClaude = false, withCodex = false }) {
  const paths = {
    ...assertManagedRoots(controlPaths(layout)),
    devWithClaude: layout.dev === true ? withClaude === true : null,
    devWithCodex: layout.dev === true ? withCodex === true : null,
    // QA's simulated push service (dev launchers only; OPEN_BOTS_WEBPUSH_TEST_SERVICE): null in prod.
    webPushTestService: webPushTestService({ dev: layout.dev === true }),
    // QA's short reminder delays (dev launchers only; OPEN_BOTS_DEV_REMINDER_DELAYS_MS): null in prod.
    devReminderDelaysMs: devReminderDelays({ dev: layout.dev === true }),
    // QA's short presence idle limit (dev launchers only; OPEN_BOTS_DEV_PRESENCE_IDLE_MS): null in prod.
    devPresenceIdleMs: devPresenceIdle({ dev: layout.dev === true }),
    // QA's "Always allow" offers on the fake agent's cards (dev launchers only; OPEN_BOTS_DEV_FAKE_RULE_OFFERS): [] in prod.
    devRuleOfferInstances: devRuleOfferInstances({ dev: layout.dev === true }),
    // QA's Tidy up on the fake agent (dev launchers only; OPEN_BOTS_DEV_FAKE_COMPACT): [] in prod.
    devCompactInstances: devCompactInstances({ dev: layout.dev === true }),
    // QA's stub Slack (dev launchers only; OPEN_BOTS_DEV_SLACK_TEST_SERVICE): null in prod.
    slackTestService: slackTestService({ dev: layout.dev === true }),
    // QA's stub Telegram Bot API (dev launchers only; OPEN_BOTS_DEV_TELEGRAM_TEST_SERVICE): null in prod.
    telegramTestService: telegramTestService({ dev: layout.dev === true }),
    // QA's gateway faults (dev launchers only; OPEN_BOTS_DEV_CHANNEL_FAULTS=crash-before-ack): [] in prod.
    devChannelFaults: devChannelFaults({ dev: layout.dev === true }),
    // QA's session clock and loopback links (dev launchers only; OPEN_BOTS_DEV_CHANNEL_SESSION_MIN_MS, …_LOOPBACK_LINKS): null / false in prod.
    devChannelSessionMinMs: devChannelSessionMinMs({ dev: layout.dev === true }),
    devChannelLoopbackLinks: devChannelLoopbackLinks({ dev: layout.dev === true }),
  };
  ensureControlToken(paths.controlDir);
  addAllowedOrigins(paths.controlDir, webOrigins(webPort));
  if (t3Url !== undefined) writeEndpoints(paths, { t3: t3Url, control: controlUrl(port) });
  return { port, paths, t3Version, dev: layout.dev, launcherVersion: launcherVersion() };
}

/** The link parameter that carries a pairing ticket (tickets.mjs), next to T3's `token`. */
export const CONTROL_TICKET_PARAM = "controlTicket";

/**
 * `pair`/`open`: the control API's URL (query) and a one-time, 60-second ticket (fragment, never
 * sent to a server) for the pairing link, and CORS for that link's bot-web origin. The link never
 * carries the master token: it rides in a browser's argv (`xdg-open <link>`), which any local user
 * can read. The ticket is minted by the control API on `port` (it holds tickets in memory), over
 * the bearer; the caller checked first that `port` is this install's (verifyPairTargets).
 * Empty strings when the launcher has not started yet (no token).
 * `addOrigins: false` (`pair --no-origins`) leaves the shared origins.json alone: for a link to a
 * control-API sidecar that allows its own bot-web in memory (scripts/qa/control-sidecar.mjs).
 */
export async function pairingControlParams(layout, { port, webPort, addOrigins = true, fetch: doFetch = freshFetch, wait }) {
  const paths = controlPaths(layout);
  const token = fs.existsSync(paths.controlDir) ? readControlToken(paths.controlDir) : null;
  if (!token) return { query: "", fragment: "", browserId: null };
  if (addOrigins) addAllowedOrigins(paths.controlDir, webOrigins(webPort));
  const { ticket, browserId } = await mintControlTicketFor(port, token, { fetch: doFetch, wait, createConnection: launcherConnection({ controlDir: paths.controlDir, port }) });
  return { query: `&control=${encodeURIComponent(controlUrl(port))}`, fragment: `&${CONTROL_TICKET_PARAM}=${ticket}`, browserId };
}

/** `POST /v1/pairing/tickets` on this install's control API: the ticket, or a throw saying why not. */
export async function mintControlTicket(port, token, options = {}) {
  return (await mintControlTicketFor(port, token, options)).ticket;
}

/** How long a pairing ticket is waited for when nothing says the launcher is busy. */
const TICKET_WAIT_MS = 10_000;

/**
 * The ticket and the browser it will sign in (`browserId`: the server pairing beside it is labelled
 * with it; null from a launcher API before per-browser tokens). `createConnection` (door.mjs
 * launcherConnection): the master token goes out on no other connection.
 */
async function mintControlTicketFor(port, token, { fetch: doFetch = freshFetch, wait = { look: () => null }, createConnection } = {}) {
  if (typeof createConnection !== "function") throw new Error("internal: the launcher's token needs a connection that checks who is at the other end");
  let response;
  // `wait` (launcherBusy.mjs busySignal): this install's own launcher, busy, is waited for past the ten seconds.
  const limit = busySignal({ afterMs: TICKET_WAIT_MS, ...wait });
  try {
    response = await doFetch(`${controlUrl(port)}/v1/pairing/tickets`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: "{}",
      signal: limit.signal,
      redirect: "error",
      createConnection,
    });
  } catch (error) {
    const state = wait.look();
    if (limit.signal.aborted && state !== null) {
      const [message, word] = silentWords(state, controlUrl(port));
      throw new StatusError(word, message);
    }
    throw new Error(`the launcher API at ${controlUrl(port)} did not answer for a pairing ticket (${error?.message ?? error})`);
  } finally {
    limit.clear();
  }
  const body = await response.json().catch(() => null);
  if (response.status === 404) throw new Error(`the launcher API at ${controlUrl(port)} is from before pairing tickets: restart OpenBots (\`openbots restart\`) to update it`);
  if (!response.ok || typeof body?.ticket !== "string") throw new Error(`the launcher API at ${controlUrl(port)} did not mint a pairing ticket (HTTP ${response.status}${body?.error ? `: ${body.error}` : ""})`);
  return { ticket: body.ticket, browserId: typeof body.browserId === "string" && /^brw_[0-9a-f]{16}$/.test(body.browserId) ? body.browserId : null };
}

/** The web port the launcher last started with (it allows that bot-web on every start), or null. */
export function launcherWebPort(layout) {
  try {
    const port = JSON.parse(fs.readFileSync(path.join(layout.runDir, "supervisor.json"), "utf8")).webPort;
    return Number.isInteger(port) ? port : null;
  } catch {
    return null;
  }
}

/**
 * `pair --forget-origin <port|origin>`: removes bot-web origins from the shared origins.json (a
 * port means both its 127.0.0.1 and localhost origins; or an exact entry of the file, loopback
 * or not). Nothing else changes; no pairing code is minted. Throws on a value that is none of
 * these, and, unless `force`, before removing the launcher's own bot-web (`ownWebPort`).
 */
export function forgetPairingOrigins(layout, values, { ownWebPort = null, force = false } = {}) {
  const paths = controlPaths(layout);
  const exists = fs.existsSync(paths.controlDir);
  const entries = exists ? readOriginEntries(paths.controlDir) : [];
  const origins = values.flatMap((value) => {
    const text = String(value).trim();
    if (/^\d{1,5}$/.test(text) && Number(text) > 0 && Number(text) < 65536) return webOrigins(Number(text));
    const origin = text.replace(/\/+$/, "");
    if (/^https?:\/\/(127\.0\.0\.1|localhost|\[::1\]):\d{1,5}$/.test(origin)) return [origin];
    if (entries.includes(text)) return [text];
    throw new Error(`not a port, a loopback origin or an entry of origins.json: ${JSON.stringify(text.slice(0, 80))}`);
  });
  if (!exists) return { removed: [], remaining: [] };
  const own = ownWebPort === null ? [] : webOrigins(ownWebPort);
  return removeAllowedOrigins(paths.controlDir, origins, (removed) => {
    const mine = removed.filter((origin) => own.includes(origin));
    if (mine.length > 0 && !force) {
      throw new Error(`${mine.join(", ")} is the launcher's own bot-web (start allows it again); pass --force to remove it anyway`);
    }
  });
}
