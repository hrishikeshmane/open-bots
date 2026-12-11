// Control API routes for a Bot's computer (docs/hld/computer-use.md "Control API"): the owner
// watches the Bot's own browser, takes over, turns it on or off and signs it out. The host
// (../computer/host.mjs, the supervisor's) does the work; these routes check and shape.
//
//   GET    /v1/bots/:bot/computer                 { enabled, running, url, site, title, controller, signedIn,
//                                                 pending: [{ summary, site, method, url, issuedAt }] (never a token),
//                                                 tabs: [{ id, url, site, title, bot, viewing }] (url/site/title above
//                                                 are the Bot's own tab's),
//                                                 downloads: [{ id, name, url, site, size, state, at, note?, saved? }] (newest
//                                                 first, ≤50, no file paths),
//                                                 steps: [{ ts, tool, site, decision, by, text, callId, shot }] (last 50) }
//   PUT    /v1/bots/:bot/computer {enabled}       On/Off (../computer/enable.mjs setComputerEnabled): the GET answer
//   GET    /v1/bots/:bot/computer/frame?after=N   a long-poll (≤25 s) for a frame newer than N: 200 image/jpeg with
//                                                 x-frame-seq/-width/-height and x-controller; 204 nothing newer;
//                                                 409 while the computer is off or its browser isn't running
//   POST   /v1/bots/:bot/computer/input           a ComputerStreamInput (takeControl, releaseControl, mouse, wheel,
//                                                 key, text, dialog) or the owner's own navigate {url} (≤2048),
//                                                 back, forward and reload; viewTab {tabId} (any time) and closeTab
//                                                 {tabId} (while you hold it; never the Bot's tab), closeBrowser
//                                                 (any time: stops it as the idle stop does),
//                                                 checked strictly: { controller }
//   GET    /v1/bots/:bot/computer/shots/:name     a chat screenshot, `<id>.jpg` (image/jpeg, nosniff, CSP sandbox)
//   POST   /v1/bots/:bot/computer/downloads/:id/save  copies a finished download into the Bot folder's downloads/
//                                                 (a unique name, 0600): { saved: "downloads/<name>" }
//   DELETE /v1/bots/:bot/computer/downloads/:id   deletes it from the quarantine: { ok: true }
//   POST   /v1/computer/browser/install {}        installs the browser every Bot's computer runs (pinned, checked by
//                                                 size and sha256; ../computer/browserInstall.mjs), or joins the install
//                                                 running: { install: { phase, receivedBytes, totalBytes, failure } };
//                                                 the GET above carries the same under `unready.install` while it is missing
//   DELETE /v1/bots/:bot/computer/profile         Sign out of every site: { signedIn: [] }; with ?sites=forget it also
//                                                 revokes every "Allow for this site" rule (forgetSiteRules):
//                                                 { signedIn: [], forgotSites: <n> }
//
// Phone scopes (scopes.mjs): reading is `read`; Take over, its input, downloads and Sign out are `computer` (a
// phone may sign the Bot in to a site, or out of all of them); On/Off is `admin` (it widens what a
// Bot can do), and so is installing the browser (it changes the computer). 503 when this launcher has no computer host (a sidecar, a test).
import { Reply, storedBotState } from "./bots.mjs";
import { GuardError } from "./fsguard.mjs";
import { botRoot } from "./memory.mjs";

/** The longest a frame request waits for a newer frame. Under the API's own 30 s request limit. */
export const FRAME_WAIT_MS = 25_000;
/** A screenshot's name (../computer/snapshot.mjs SHOT_NAME): the tool call's id, `.jpg`. */
export const SHOT_NAME = /^[A-Za-z0-9_-]{1,80}\.jpg$/;
/** A download's id (the browser's GUID). */
export const DOWNLOAD_ID = /^[A-Za-z0-9-]{8,64}$/;
const DOWNLOAD_STATES = ["in_progress", "done", "failed", "canceled"];
/** A tab's id (the browser's target id). */
export const TAB_ID = /^[A-Za-z0-9_-]{1,64}$/;
const STEPS = 50;
const NO_HOST = "the computer is off in this launcher";
/** The frame headers a browser may read (CORS). */
const FRAME_HEADERS = "etag, x-frame-seq, x-frame-width, x-frame-height, x-controller";

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const bad = (message) => new GuardError(400, message, "bad_input");

function only(body, keys) {
  const extra = Object.keys(body).find((key) => !keys.includes(key));
  if (extra !== undefined) throw bad(`unknown field ${extra}`);
}
function number(value, name, limit) {
  if (typeof value !== "number" || !Number.isFinite(value) || Math.abs(value) > limit) throw bad(`${name}: a number`);
  return value;
}
function int(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw bad(`${name}: a whole number ${min}-${max}`);
  return value;
}
function text(value, name, max, { empty = false } = {}) {
  if (typeof value !== "string" || value.length > max || (!empty && value.length === 0)) throw bad(`${name}: text up to ${max} characters`);
  return value;
}
function oneOf(value, name, options) {
  if (!options.includes(value)) throw bad(`${name}: one of ${options.join(", ")}`);
  return value;
}

/**
 * A ComputerStreamInput (t3-adapter types.ts), checked strictly: known types, known fields only,
 * bounded numbers and text. Returns a clean copy (never the parsed object itself).
 */
export function checkComputerInput(body) {
  if (!isObject(body)) throw bad("a JSON object");
  switch (body.type) {
    case "takeControl":
    case "releaseControl":
      only(body, ["type"]);
      return { type: body.type };
    case "mouse":
      only(body, ["type", "action", "x", "y", "button", "buttons", "clickCount", "modifiers"]);
      return {
        type: "mouse",
        action: oneOf(body.action, "action", ["move", "down", "up"]),
        x: number(body.x, "x", 100_000),
        y: number(body.y, "y", 100_000),
        button: oneOf(body.button, "button", ["none", "left", "middle", "right"]),
        buttons: int(body.buttons, "buttons", 0, 31),
        clickCount: int(body.clickCount, "clickCount", 0, 3),
        modifiers: int(body.modifiers, "modifiers", 0, 15),
      };
    case "wheel":
      only(body, ["type", "x", "y", "deltaX", "deltaY", "modifiers"]);
      return {
        type: "wheel",
        x: number(body.x, "x", 100_000),
        y: number(body.y, "y", 100_000),
        deltaX: number(body.deltaX, "deltaX", 100_000),
        deltaY: number(body.deltaY, "deltaY", 100_000),
        modifiers: int(body.modifiers, "modifiers", 0, 15),
      };
    case "key":
      only(body, ["type", "action", "key", "code", "keyCode", "text", "modifiers"]);
      return {
        type: "key",
        action: oneOf(body.action, "action", ["down", "up"]),
        key: text(body.key, "key", 64),
        code: text(body.code, "code", 64, { empty: true }),
        ...(body.keyCode === undefined ? {} : { keyCode: int(body.keyCode, "keyCode", 0, 1024) }),
        ...(body.text === undefined ? {} : { text: text(body.text, "text", 16) }),
        modifiers: int(body.modifiers, "modifiers", 0, 15),
      };
    case "text":
      only(body, ["type", "text"]);
      return { type: "text", text: text(body.text, "text", 4096) };
    case "dialog":
      only(body, ["type", "accept", "promptText"]);
      if (typeof body.accept !== "boolean") throw bad("accept: true or false");
      return { type: "dialog", accept: body.accept, ...(body.promptText === undefined ? {} : { promptText: text(body.promptText, "promptText", 4096, { empty: true }) }) };
    case "navigate":
      only(body, ["type", "url"]);
      return { type: "navigate", url: text(body.url, "url", 2048) };
    case "back":
    case "forward":
    case "reload":
    case "closeBrowser":
      only(body, ["type"]);
      return { type: body.type };
    case "viewTab":
    case "closeTab":
      only(body, ["type", "tabId"]);
      if (typeof body.tabId !== "string" || !TAB_ID.test(body.tabId)) throw bad("tabId: a tab's id");
      return { type: body.type, tabId: body.tabId };
    default:
      throw bad("type: takeControl, releaseControl, mouse, wheel, key, text, dialog, navigate, back, forward, reload, viewTab, closeTab or closeBrowser");
  }
}

const str = (value) => (typeof value === "string" ? value : null);

/**
 * What GET …/computer shows of the host's status and audit: named fields only (never a token).
 * `offSince`: when the owner turned it off (BotState `computer.changedAt`), shown only while it is
 * off, so the chat can say a browser call failed because of that.
 */
const INSTALL_PHASES = ["idle", "downloading", "unpacking", "ready", "failed"];
/** The browser install's state as the app reads it (../computer/browserInstall.mjs createBrowserInstaller). */
export function browserInstallView(state) {
  const s = isObject(state) ? state : {};
  const failure = isObject(s.failure) && typeof s.failure.message === "string" ? { reason: str(s.failure.reason), message: s.failure.message, next: str(s.failure.next) } : null;
  return {
    phase: INSTALL_PHASES.includes(s.phase) ? s.phase : "idle",
    receivedBytes: Number.isSafeInteger(s.receivedBytes) && s.receivedBytes >= 0 ? s.receivedBytes : 0,
    totalBytes: Number.isSafeInteger(s.totalBytes) && s.totalBytes > 0 ? s.totalBytes : null,
    failure: s.phase === "failed" ? failure : null,
  };
}

export function computerView(status, steps, { offSince = null } = {}) {
  const s = isObject(status) ? status : {};
  return {
    enabled: s.enabled === true,
    offSince: s.enabled === true ? null : str(offSince),
    running: s.running === true,
    url: str(s.url),
    site: str(s.site),
    title: str(s.title),
    controller: ["agent", "you", "unclaimed"].includes(s.controller) ? s.controller : "unclaimed",
    signedIn: Array.isArray(s.signedIn) ? s.signedIn.filter((site) => typeof site === "string") : [],
    pending: (Array.isArray(s.pending) ? s.pending : []).filter(isObject).map((entry) => ({
      summary: str(entry.summary),
      site: str(entry.site),
      method: str(entry.method),
      url: str(entry.url),
      issuedAt: typeof entry.issuedAt === "number" || typeof entry.issuedAt === "string" ? entry.issuedAt : null,
    })),
    lastStepAt: s.lastStepAt ?? null,
    // While it isn't running: the first part a browser lacks here ({ code, message }), else null.
    unready: isObject(s.unready) && typeof s.unready.code === "string" && typeof s.unready.message === "string" ? { code: s.unready.code, message: s.unready.message, ...(isObject(s.unready.install) ? { install: browserInstallView(s.unready.install) } : {}) } : null,
    tabs: (Array.isArray(s.tabs) ? s.tabs : []).filter((tab) => isObject(tab) && typeof tab.id === "string").slice(0, 8).map((tab) => ({ id: tab.id, url: str(tab.url), site: str(tab.site), title: str(tab.title), bot: tab.bot === true, viewing: tab.viewing === true })),
    downloads: (Array.isArray(s.downloads) ? s.downloads : []).filter((entry) => isObject(entry) && typeof entry.id === "string").slice(0, 50).map((entry) => ({
      id: entry.id,
      name: str(entry.name),
      url: str(entry.url),
      site: str(entry.site),
      size: Number.isFinite(entry.size) ? entry.size : 0,
      state: DOWNLOAD_STATES.includes(entry.state) ? entry.state : "failed",
      at: str(entry.at),
      ...(typeof entry.note === "string" ? { note: entry.note } : {}),
      ...(typeof entry.saved === "string" ? { saved: entry.saved } : {}),
    })),
    steps: (Array.isArray(steps) ? steps : [])
      .filter(isObject)
      .slice(-STEPS)
      .map((row) => ({
        ts: row.ts ?? null,
        tool: str(row.tool),
        site: str(row.site),
        decision: str(row.decision),
        by: str(row.by),
        text: str(row.text),
        callId: str(row.callId),
        shot: str(row.shot),
      })),
  };
}

/** A host error as the API's: its own status and code when it has them, else a 502. */
function hostError(error) {
  if (error instanceof GuardError) return error;
  const status = Number.isInteger(error?.status) && error.status >= 400 && error.status < 600 ? error.status : null;
  const code = typeof error?.code === "string" ? error.code : undefined;
  if (status !== null) return new GuardError(status, String(error.message ?? "the computer refused"), code);
  if (code === "not_in_control" || code === "owner_has_control" || code === "not_running" || code === "off" || code === "refused") return new GuardError(409, String(error.message ?? code), code);
  return new GuardError(502, `the computer didn't answer: ${String(error?.message ?? error)}`, code ?? "computer_failed");
}

/**
 * The routes. `host`: the computer host or null (503); `ensure()`: both providers' settings ensure
 * (claude-bots' settings, codex-bots' config.toml); `restartSessions(botId)`: the Bot's quiet
 * sessions restarted after a switch, so the next turn has the computer's tools (or none);
 * `setEnabled`: ../computer/enable.mjs `setComputerEnabled` (loaded on first use when not given);
 * `signal`: aborted when the API closes (open long-polls answer 204 at once); `forgetSiteRules(botId)`:
 * revokes the Bot's browser-site rules (audited) and answers how many (Sign out's "Also forget the
 * sites this Bot may use"; null: 503 when asked).
 */
export function computerRoutes({ host, ensure, paths, readJson, setEnabled = null, signal = null, frameWaitMs = FRAME_WAIT_MS, forgetSiteRules = null, restartSessions = null }) {
  const needHost = () => {
    if (host === null || host === undefined) throw new GuardError(503, NO_HOST, "computer_off");
    return host;
  };
  /** A Bot that exists (400 for a bad id, 404 for none). */
  const bot = (value) => {
    botRoot(paths, value);
    return value;
  };
  const call = async (run) => {
    try {
      return await run();
    } catch (error) {
      throw hostError(error);
    }
  };
  /** When the Bot's On/Off last changed (BotState `computer.changedAt`), or null (unreadable, or an older state). */
  const changedAt = (botId) => {
    try {
      return str(storedBotState(paths, botId)?.computer?.changedAt);
    } catch {
      return null;
    }
  };
  const view = async (botId) => {
    const h = needHost();
    return call(async () => computerView(await h.status(botId), await h.steps(botId, { limit: STEPS }), { offSince: changedAt(botId) }));
  };
  const enable = async (input) => {
    const run = setEnabled ?? (await import("../computer/enable.mjs")).setComputerEnabled;
    return run(input);
  };

  /** Waits for `promise`, or null once the client goes or the API closes. */
  const untilGone = (request, promise) =>
    new Promise((resolve, reject) => {
      let settled = false;
      const done = (value) => {
        if (settled) return;
        settled = true;
        request.off?.("close", onClose);
        signal?.removeEventListener?.("abort", onClose);
        resolve(value);
      };
      const onClose = () => done(null);
      request.once?.("close", onClose);
      signal?.addEventListener?.("abort", onClose, { once: true });
      if (signal?.aborted) onClose();
      promise.then(done, (error) => {
        if (settled) return;
        settled = true;
        reject(error);
      });
    });

  const frameReply = (frame, controller) =>
    new Reply(frame.jpeg, {
      "content-type": "image/jpeg",
      "x-frame-seq": String(frame.seq),
      "x-frame-width": String(frame.width),
      "x-frame-height": String(frame.height),
      "x-controller": controller,
      "access-control-expose-headers": FRAME_HEADERS,
    });
  const nothingNewer = () => Object.assign(new Reply(undefined, { "access-control-expose-headers": FRAME_HEADERS }), { status: 204 });

  return [
    ["POST", ["v1", "computer", "browser", "install"], async (request) => {
      const body = await readJson(request);
      if (!isObject(body)) throw bad("a JSON object");
      only(body, []);
      const state = needHost().installBrowser?.() ?? null;
      if (state === null) throw new GuardError(503, "this launcher doesn't install a browser", "computer_off");
      return { install: browserInstallView(state) };
    }],
    ["GET", ["v1", "bots", ":bot", "computer"], (_request, params) => view(bot(params.bot))],
    ["PUT", ["v1", "bots", ":bot", "computer"], async (request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      const body = await readJson(request);
      if (!isObject(body)) throw bad("a JSON object");
      only(body, ["enabled"]);
      if (typeof body.enabled !== "boolean") throw bad("enabled: true or false");
      await call(() => enable({ paths, botId, enabled: body.enabled, host: h, ensure }));
      // After the host listens: a session that starts now finds the Bot's socket.
      restartSessions?.(botId);
      return view(botId);
    }],
    ["GET", ["v1", "bots", ":bot", "computer", "frame"], async (request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      const raw = new URL(request.url, "http://127.0.0.1").searchParams.get("after");
      const after = raw === null || raw === "" ? -1 : Number(raw);
      if (!Number.isInteger(after) || after < -1) throw bad("after: a frame number");
      const status = await call(() => h.status(botId));
      if (status?.enabled !== true) throw new GuardError(409, "The computer is off for this Bot.", "off");
      if (status.running !== true) throw new GuardError(409, "The Bot's browser isn't open.", "not_running");
      const controller = computerView(status, []).controller;
      const frames = await call(() => h.frames(botId));
      const latest = frames.latest();
      if (latest !== null && latest !== undefined && latest.seq > after) return frameReply(latest, controller);
      const next = await untilGone(request, call(() => frames.wait(after, frameWaitMs)));
      if (next === null || next === undefined || !(next.seq > after)) return nothingNewer();
      // Who holds control may have changed while it waited.
      return frameReply(next, computerView(await call(() => h.status(botId)), []).controller);
    }],
    ["POST", ["v1", "bots", ":bot", "computer", "input"], async (request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      const input = checkComputerInput(await readJson(request));
      const answer = await call(() => h.input(botId, input));
      const controller = isObject(answer) && typeof answer.controller === "string" ? answer.controller : (await call(() => h.status(botId)))?.controller;
      return { controller: ["agent", "you", "unclaimed"].includes(controller) ? controller : "unclaimed" };
    }],
    ["GET", ["v1", "bots", ":bot", "computer", "shots", ":name"], async (_request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      if (typeof params.name !== "string" || !SHOT_NAME.test(params.name)) throw new GuardError(400, "not a screenshot name", "bad_input");
      const bytes = await call(() => h.shot(botId, params.name));
      if (!(bytes instanceof Uint8Array)) throw new GuardError(404, "no such screenshot");
      return new Reply(bytes, {
        "content-type": "image/jpeg",
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'",
        "cross-origin-resource-policy": "same-site",
      });
    }],
    ["POST", ["v1", "bots", ":bot", "computer", "downloads", ":id", "save"], async (_request, params) => {
      const folder = botRoot(paths, params.bot);
      const h = needHost();
      if (typeof params.id !== "string" || !DOWNLOAD_ID.test(params.id)) throw new GuardError(400, "not a download id", "bad_input");
      const answer = await call(() => h.saveDownload(params.bot, params.id, { folder }));
      if (!isObject(answer) || typeof answer.saved !== "string") throw new GuardError(502, "the computer didn't save it", "computer_failed");
      return { saved: answer.saved };
    }],
    ["DELETE", ["v1", "bots", ":bot", "computer", "downloads", ":id"], async (_request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      if (typeof params.id !== "string" || !DOWNLOAD_ID.test(params.id)) throw new GuardError(400, "not a download id", "bad_input");
      await call(() => h.deleteDownload(botId, params.id));
      return { ok: true };
    }],
    ["DELETE", ["v1", "bots", ":bot", "computer", "profile"], async (request, params) => {
      const botId = bot(params.bot);
      const h = needHost();
      const query = new URL(request.url, "http://127.0.0.1").searchParams;
      const extra = [...query.keys()].find((key) => key !== "sites");
      if (extra !== undefined) throw bad(`unknown parameter ${extra}`);
      const sites = query.getAll("sites");
      if (sites.length > 1 || (sites.length === 1 && sites[0] !== "forget")) throw bad("sites: forget");
      const forget = sites.length === 1;
      if (forget && typeof forgetSiteRules !== "function") throw new GuardError(503, "this launcher can't forget the sites a Bot may use", "rules_off");
      await call(() => h.signOut(botId));
      if (!forget) return { signedIn: [] };
      const forgot = await forgetSiteRules(botId);
      const count = Array.isArray(forgot) ? forgot.length : Number.isInteger(forgot) && forgot >= 0 ? forgot : 0;
      return { signedIn: [], forgotSites: count };
    }],
  ];
}

/** The routes' phone scopes (scopes.mjs ROUTE_SCOPES). */
export const COMPUTER_ROUTE_SCOPES = Object.freeze({
  "POST /v1/computer/browser/install": "admin",
  "GET /v1/bots/:bot/computer": "read",
  "PUT /v1/bots/:bot/computer": "admin",
  "GET /v1/bots/:bot/computer/frame": "read",
  "POST /v1/bots/:bot/computer/input": "computer",
  "GET /v1/bots/:bot/computer/shots/:name": "read",
  "DELETE /v1/bots/:bot/computer/profile": "computer",
  "POST /v1/bots/:bot/computer/downloads/:id/save": "computer",
  "DELETE /v1/bots/:bot/computer/downloads/:id": "computer",
});
