// The browser host (docs/hld/computer-use.md "The box", CONTRACT "The host service"): one per
// launcher, in the supervisor. It gives each Bot whose computer is on a socket (socket.mjs) and,
// on the first tool call, its own browser in a box (provider.mjs, box.mjs) behind its own proxy
// (proxy.mjs). Every act goes through the gates (gates.mjs) and leaves a step (audit.mjs). The
// owner watches through screencast frames and can Take over: while they hold the browser the Bot
// gets `owner_has_control` and sees nothing. A browser stops after 10 idle minutes.
import * as fs from "node:fs";
import * as path from "node:path";

import { appendAudit, readAudit } from "./audit.mjs";
import { CANT_ISOLATE } from "./box.mjs";
import { classifyUrl, clickSummary, createGates, decideRequest, navigateSummary, normalizeUrl, secretField, sendSummary, siteOf, TAKE_OVER } from "./gates.mjs";
import { computerPaths, ensureComputerDirs, privateDir } from "./paths.mjs";
import { createLocalProvider } from "./provider.mjs";
import { createProxy } from "./proxy.mjs";
import { friendlyError, jpegSize, SHOT_NAME, snapshot, targetLocator } from "./snapshot.mjs";
import { peerInodeOf, peerProblem, serveSocket } from "./socket.mjs";

export const IDLE_STOP_MS = 10 * 60 * 1000;
export const LAUNCH_TIMEOUT_MS = 5000;
/** A viewer that stopped polling this long ago stops the screencast. */
export const VIEWER_IDLE_MS = 15_000;
/** Frames at most this often (ack-paced): ≤5 fps. */
const FRAME_INTERVAL_MS = 200;
const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_TIMEOUT_MS = 60_000;
/** After an act, how long requests it caused get to reach the gates before the answer goes back. */
const SETTLE_MS = 250;
const OWNER_HAS_CONTROL = Object.freeze({ code: "owner_has_control", message: "The owner is using the computer. Wait, then try again." });
const COMPUTER_OFF = "The computer is off for this Bot.";
const PERMISSIONS = ["geolocation", "notifications", "midi", "midiSysex", "videoCapture", "audioCapture", "clipboardReadWrite", "clipboardSanitizedWrite", "backgroundSync", "backgroundFetch", "paymentHandler", "idleDetection", "sensors", "storageAccess", "localFonts", "windowManagement", "displayCapture", "nfc", "protectedMediaIdentifier", "durableStorage", "wakeLockScreen", "wakeLockSystem", "captured-surface-control", "speaker-selection", "keyboardLock", "pointerLock"];
// The Payment Request API never reaches the browser's payment sheet: payments are the owner's
// (Take over). A page script can't restore it (non-configurable on window).
const PAYMENT_STUB = `(() => { try { const refuse = function PaymentRequest() { throw new DOMException("Payments are off in this browser. Ask the owner to take over.", "NotSupportedError"); }; for (const name of ["PaymentRequest", "PaymentResponse", "PaymentAddress"]) Object.defineProperty(window, name, { value: name === "PaymentRequest" ? refuse : undefined, configurable: false, writable: false }); } catch {} })();`;
const READ_TOOLS = new Set(["preview_status", "preview_snapshot", "preview_wait_for", "preview_scroll", "preview_hover"]);
const ACT_TOOLS = new Set(["preview_navigate", "preview_click", "preview_type", "preview_press", "preview_select"]);
const MODIFIERS = ["Alt", "Control", "Meta", "Shift"];

const noop = () => {};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A refusal the socket answers as `{ ok: false, error: { code, message } }`. */
export class HostError extends Error {
  constructor(code, message, { status } = {}) {
    super(message);
    this.code = code;
    if (status) this.status = status;
  }
}
const badArgs = (message) => new HostError("bad_args", message);

// ---------------------------------------------------------------- argument checks (T3's shapes)

const isText = (value) => typeof value === "string" && value.trim() !== "";
const finite = (value) => typeof value === "number" && Number.isFinite(value);

function timeoutOf(args) {
  if (args.timeoutMs === undefined) return DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(args.timeoutMs) || args.timeoutMs <= 0 || args.timeoutMs > MAX_TIMEOUT_MS) throw badArgs("timeoutMs must be a whole number of milliseconds, at most 60000.");
  return args.timeoutMs;
}

function oneOptionalTarget(args) {
  for (const key of ["locator", "selector"]) if (args[key] !== undefined && !isText(args[key])) throw badArgs(`${key} must be a non-empty string.`);
  if (args.locator !== undefined && args.selector !== undefined) throw badArgs("Provide at most one of selector or locator.");
}

/** Click and hover: exactly one of locator, selector, or the x/y pair (T3's singlePointerTarget). */
function pointerTarget(args) {
  oneOptionalTarget(args);
  const hasX = args.x !== undefined;
  const hasY = args.y !== undefined;
  if (hasX !== hasY) throw badArgs("Coordinates require both x and y.");
  if (hasX && (!finite(args.x) || !finite(args.y))) throw badArgs("x and y must be numbers.");
  const modes = Number(args.locator !== undefined) + Number(args.selector !== undefined) + Number(hasX);
  if (modes !== 1) throw badArgs("Provide exactly one target.");
}

// ---------------------------------------------------------------- the host

/**
 * The host (CONTRACT). `isEnabled(botId)` reads BotState.computer.enabled; `botIds()` lists the
 * Bots whose sockets `start()` opens. `provider` defaults to the local box; `testAllow` reaches the
 * proxy (proxy.mjs: used only by a dev launcher with OPEN_BOTS_COMPUTER_TEST_ALLOW set).
 */
export function createComputerHost({ paths, log = noop, isEnabled = () => false, botIds = () => [], provider = null, idleMs = IDLE_STOP_MS, launchTimeoutMs = LAUNCH_TIMEOUT_MS, viewerIdleMs = VIEWER_IDLE_MS, testAllow = [], env = process.env, gates = createGates(), settleMs = SETTLE_MS, verifyPeers = true } = {}) {
  const browsers = provider ?? createLocalProvider({ paths });
  /** botId -> entry */
  const bots = new Map();
  let closed = false;

  const enabled = (botId) => {
    try {
      return isEnabled(botId) === true;
    } catch {
      return false;
    }
  };

  function entryOf(botId) {
    let entry = bots.get(botId);
    if (!entry) {
      const cp = computerPaths(paths, botId);
      entry = { botId, cp, server: null, browser: null, starting: null, controller: "agent", queue: Promise.resolve(), idleTimer: null, lastStepAt: null, act: null, lastCtx: null, title: "", signedIn: readSignedIn(cp), frame: null, frameSeq: 0, viewerAt: 0, dialog: null, deniedAt: new Map() };
      bots.set(botId, entry);
    }
    return entry;
  }

  /** Runs `fn` after the Bot's earlier operations (one act at a time per Bot, so the gates know whose request it is). */
  function serial(entry, fn) {
    const run = entry.queue.then(fn, fn);
    entry.queue = run.catch(noop);
    return run;
  }

  const audit = (entry, row) => {
    const written = appendAudit(entry.cp.audit, row);
    entry.lastStepAt = written.ts;
    return written;
  };

  /** Where a Bot's sessions run (its MCP server's working directory): its folder, and its seats in rooms. */
  function botFolders(botId) {
    const folders = [];
    if (paths.projectsDir) folders.push(path.join(paths.projectsDir, botId));
    if (paths.roomsDir) {
      try {
        for (const room of fs.readdirSync(paths.roomsDir)) folders.push(path.join(paths.roomsDir, room, botId));
      } catch {
        // no rooms
      }
    }
    return folders;
  }

  /** The socket's hello check (socket.mjs peerProblem): the process must be this Bot's MCP server, holding this connection. */
  const verifyPeer = (botId, sockPath) => ({ pid, socket }) => {
    const peerInode = peerInodeOf(socket, sockPath);
    if (peerInode === null) log(`computer ${botId}: the socket table can't be read; the connecting process is checked by its pid alone`);
    return peerProblem({ pid, peerInode, folders: botFolders(botId) });
  };

  // -------------------------------------------------------------- the run lock (one browser per profile)

  function acquireRunLock(cp) {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        fs.writeFileSync(cp.runJson, `${JSON.stringify({ pid: process.pid, startedAt: new Date().toISOString() })}\n`, { flag: "wx", mode: 0o600 });
        return;
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
      }
      let held = null;
      try {
        held = JSON.parse(fs.readFileSync(cp.runJson, "utf8"));
      } catch {
        // torn or empty: stale
      }
      if (held && Number.isInteger(held.pid) && held.pid !== process.pid && launcherAlive(held.pid)) {
        throw new HostError("browser_failed", "This Bot's browser is already open in another OpenBots launcher.");
      }
      fs.rmSync(cp.runJson, { force: true });
    }
    throw new HostError("browser_failed", "This Bot's browser could not be locked.");
  }

  const releaseRunLock = (cp) => {
    try {
      const held = JSON.parse(fs.readFileSync(cp.runJson, "utf8"));
      if (held?.pid === process.pid) fs.rmSync(cp.runJson, { force: true });
    } catch {
      // gone
    }
  };

  // -------------------------------------------------------------- start and stop

  function ensureBrowser(entry) {
    if (entry.browser) return Promise.resolve(entry.browser);
    entry.starting ??= startBrowser(entry).finally(() => {
      entry.starting = null;
    });
    return entry.starting;
  }

  async function startBrowser(entry) {
    if (closed) throw new HostError("browser_failed", "The launcher is stopping.");
    const { botId } = entry;
    const cp = ensureComputerDirs(paths, botId);
    acquireRunLock(cp);
    // Chrome's own lock names a pid in the box's pid namespace, which the next box reuses: ours is run.json.
    for (const name of ["SingletonLock", "SingletonSocket", "SingletonCookie"]) fs.rmSync(path.join(cp.profile, name), { force: true });
    const proxy = createProxy({ sockPath: cp.proxySock, logFile: cp.proxyLog, dev: paths.dev === true, env, testAllow });
    let opened = null;
    try {
      await proxy.listen();
      let lastError = null;
      // The watchdog: the spike saw silent hangs at launch (3 in 48), so a launch gets one retry.
      for (let attempt = 0; attempt < 2 && opened === null; attempt += 1) {
        try {
          opened = await browsers.open(botId, { launchTimeoutMs });
        } catch (error) {
          lastError = error;
          log(`computer ${botId}: the browser did not start (attempt ${attempt + 1}): ${String(error?.message ?? error).split("\n")[0]}`);
          if (String(error?.message ?? "").startsWith(CANT_ISOLATE)) break;
        }
      }
      if (opened === null) {
        const message = String(lastError?.message ?? lastError).split("\n")[0];
        throw new HostError("browser_failed", message.startsWith(CANT_ISOLATE) || message.startsWith("The browser") ? message : `The browser could not start: ${message}`);
      }
      fs.writeFileSync(cp.runJson, `${JSON.stringify({ pid: process.pid, boxPid: opened.pid, startedAt: new Date().toISOString() })}\n`, { mode: 0o600 });
      const browser = await wireBrowser(entry, opened, proxy);
      entry.browser = browser;
      entry.controller = entry.controller === "you" ? "you" : "agent";
      log(`computer ${botId}: browser started (box pid ${opened.pid})`);
      return browser;
    } catch (error) {
      if (opened) await browsers.close(botId).catch(noop);
      await proxy.close().catch(noop);
      releaseRunLock(cp);
      throw error instanceof HostError ? error : new HostError("browser_failed", String(error?.message ?? error).split("\n")[0]);
    }
  }

  /** The browser facts the host listens to: requests (the gates), dialogs, popups, downloads, file choosers. */
  async function wireBrowser(entry, opened, proxy) {
    const { context, page, pid } = opened;
    const cdp = await context.newCDPSession(page);
    const { frameTree } = await cdp.send("Page.getFrameTree");
    const browser = { context, page, pid, cdp, proxy, mainFrameId: frameTree.frame.id, screencast: false, viewerTimer: null, gone: false };
    const browserSession = await context.browser()?.newBrowserCDPSession().catch(() => null);
    if (browserSession) {
      await browserSession.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(noop);
      for (const name of PERMISSIONS) await browserSession.send("Browser.setPermission", { permission: { name }, setting: "denied" }).catch(noop);
    }
    await context.addInitScript(PAYMENT_STUB);
    cdp.on("Fetch.requestPaused", (event) => void onPaused(entry, browser, event));
    await cdp.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    cdp.on("Page.screencastFrame", (event) => onFrame(entry, browser, event));
    // One tab per Bot: anything else that opens (--block-new-web-contents stops most) closes.
    context.on("page", (other) => {
      if (other === page) return;
      const url = other.url();
      void other.close().catch(noop);
      if (entry.act) entry.act.notes.push(`The page tried to open a new window${url && url !== "about:blank" ? ` (${url})` : ""}; this browser keeps one tab.`);
    });
    page.on("dialog", (dialog) => {
      if (entry.controller === "you") {
        entry.dialog = dialog;
        return;
      }
      // A prompt() answer would be typing the host never checked: every dialog is dismissed for the Bot.
      const note = `The page showed a ${dialog.type()} ("${dialog.message().slice(0, 200)}"); it was dismissed.`;
      if (entry.act) entry.act.notes.push(note);
      void dialog.dismiss().catch(noop);
    });
    page.on("filechooser", () => {
      if (entry.act) entry.act.notes.push("The page asked for a file; files can't be given to this browser.");
      audit(entry, { tool: entry.act?.tool ?? "page", site: siteOf(page.url()), decision: "denied", text: "A file chooser was refused." });
    });
    page.on("download", (download) => {
      void download.cancel().catch(noop);
      audit(entry, { tool: entry.act?.tool ?? "page", site: siteOf(page.url()), decision: "denied", text: "A download was refused." });
    });
    page.on("load", () => void page.title().then((title) => (entry.title = title), noop));
    const gone = () => void browserGone(entry, browser);
    context.on("close", gone);
    page.on("close", gone);
    page.on("crash", gone);
    return browser;
  }

  async function onPaused(entry, browser, event) {
    const { requestId, request, resourceType, frameId } = event;
    const act = entry.act;
    const ctx = act?.ctx ?? entry.lastCtx;
    let decision;
    try {
      decision = decideRequest({
        request,
        resourceType,
        isMainFrame: frameId === browser.mainFrameId,
        pageUrl: browser.page.url(),
        owner: entry.controller === "you",
        granted: (site) => (ctx ? gates.granted(entry.botId, ctx, site) : false),
        grantedOnce: (site) => (ctx ? gates.grantedOnce(entry.botId, ctx, site) : false),
      });
    } catch {
      decision = { action: "fail", why: "The browser could not check that request." };
    }
    if (decision.action === "continue") {
      await browser.cdp.send("Fetch.continueRequest", { requestId }).catch(noop);
      return;
    }
    // Recorded before the request is failed: the act may be answering while the fail is in flight.
    if (act && decision.action === "fail") act.refused ??= decision.why;
    else if (act && decision.action === "gate") act.gated ??= decision;
    // An aborted page load leaves the page it started from; a blocked one would show an error page.
    const errorReason = resourceType === "Document" && frameId === browser.mainFrameId ? "Aborted" : "BlockedByClient";
    await browser.cdp.send("Fetch.failRequest", { requestId, errorReason }).catch(noop);
    if (!act) {
      // The page's own request, outside any act of the Bot's: failed, noted once a minute per site.
      const site = decision.site ?? siteOf(request.url);
      const last = entry.deniedAt.get(site) ?? 0;
      if (Date.now() - last > 60_000) {
        entry.deniedAt.set(site, Date.now());
        audit(entry, { tool: "page", site, decision: "denied", text: decision.action === "gate" ? `The page tried to send data (${decision.method}) to ${site} on its own; it was stopped.` : decision.why });
      }
    }
  }

  async function browserGone(entry, browser) {
    if (browser.gone) return;
    browser.gone = true;
    if (entry.browser === browser) entry.browser = null;
    clearInterval(browser.viewerTimer);
    entry.dialog = null;
    if (entry.controller === "you") entry.controller = "agent";
    await browsers.close(entry.botId).catch(noop);
    await browser.proxy.close().catch(noop);
    releaseRunLock(entry.cp);
  }

  async function stopBrowser(entry, why) {
    const browser = entry.browser;
    clearTimeout(entry.idleTimer);
    entry.idleTimer = null;
    if (!browser) return;
    await refreshSignedIn(entry, browser);
    log(`computer ${entry.botId}: browser stopped (${why})`);
    await browserGone(entry, browser);
  }

  function bumpIdle(entry) {
    clearTimeout(entry.idleTimer);
    entry.idleTimer = setTimeout(() => {
      // Someone still watching (or holding it) keeps it open.
      if (entry.controller === "you" || Date.now() - entry.viewerAt < viewerIdleMs) return bumpIdle(entry);
      void serial(entry, () => stopBrowser(entry, "idle"));
    }, idleMs);
    entry.idleTimer.unref?.();
  }

  // -------------------------------------------------------------- signed-in sites

  async function refreshSignedIn(entry, browser) {
    try {
      const cookies = await Promise.race([browser.context.cookies(), sleep(2000).then(() => null)]);
      if (!cookies) return;
      const sites = [...new Set(cookies.map((cookie) => siteOf(`https://${String(cookie.domain).replace(/^\./, "")}/`)).filter(Boolean))].sort();
      entry.signedIn = sites;
      fs.writeFileSync(entry.cp.signedIn, `${JSON.stringify(sites)}\n`, { mode: 0o600 });
    } catch {
      // keep the last list
    }
  }

  // -------------------------------------------------------------- the screencast (viewers only)

  function touchViewer(entry) {
    entry.viewerAt = Date.now();
    const browser = entry.browser;
    if (!browser || browser.screencast) return;
    browser.screencast = true;
    browser.lastAckAt = 0;
    void browser.cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }).catch(() => (browser.screencast = false));
    browser.viewerTimer = setInterval(() => {
      if (Date.now() - entry.viewerAt < viewerIdleMs) return;
      clearInterval(browser.viewerTimer);
      browser.screencast = false;
      void browser.cdp.send("Page.stopScreencast").catch(noop);
    }, Math.min(5000, viewerIdleMs));
    browser.viewerTimer.unref?.();
  }

  function onFrame(entry, browser, { data, sessionId, metadata }) {
    const jpeg = Buffer.from(data, "base64");
    const size = jpegSize(jpeg) ?? { width: Math.round(metadata?.deviceWidth ?? 0), height: Math.round(metadata?.deviceHeight ?? 0) };
    entry.frame = { seq: ++entry.frameSeq, jpeg, width: size.width, height: size.height };
    for (const waiter of entry.waiters ?? []) waiter(entry.frame);
    entry.waiters = [];
    // Only the latest frame is kept; the next comes no sooner than FRAME_INTERVAL_MS after this one.
    const wait = Math.max(0, FRAME_INTERVAL_MS - (Date.now() - (browser.lastAckAt ?? 0)));
    setTimeout(() => {
      browser.lastAckAt = Date.now();
      if (browser.screencast) void browser.cdp.send("Page.screencastFrameAck", { sessionId }).catch(noop);
    }, wait).unref?.();
  }

  // -------------------------------------------------------------- acts and the gates

  /**
   * Runs one act with the gates watching: requests it causes are matched to it (Fetch), a gated
   * one turns the whole act into a needs_approval answer, a refused one into a refusal.
   */
  async function runAct(entry, ctx, tool, args, fn) {
    const act = { ctx, tool, args, gated: null, refused: null, notes: [] };
    entry.act = act;
    entry.lastCtx = ctx;
    let value;
    let failure = null;
    try {
      value = await fn(act);
      if (!act.gated && !act.refused) {
        await sleep(settleMs);
        await entry.browser?.page.waitForLoadState("domcontentloaded", { timeout: 5000 }).catch(noop);
      }
    } catch (error) {
      failure = error;
    } finally {
      entry.act = null;
      gates.spendOnce(entry.botId, ctx);
    }
    if (act.refused) throw new HostError("refused", act.refused);
    if (act.gated) {
      const gated = act.gated;
      const replay = gated.kind === "navigate" ? { tool: "preview_navigate", args: { url: gated.url } } : { tool, args };
      const summary = gated.kind === "navigate" ? navigateSummary(gated.site, gated.url) : sendSummary(gated);
      return gate(entry, ctx, { summary, site: gated.site, method: gated.method, url: gated.url, scope: gated.scope, replay });
    }
    if (failure) throw failure;
    if (act.notes.length > 0 && value && typeof value.text === "string") value.text = `${value.text}\n${act.notes.join("\n")}`;
    return value;
  }

  /** A needs_approval answer: the token, the host's summary, and the sentence the Bot reads. */
  function gate(entry, ctx, { summary, site, method, url, scope, replay }) {
    const issued = gates.issue({ botId: entry.botId, ctx, summary, site, method, url, scope, act: replay });
    audit(entry, { tool: replay.tool, site, decision: "denied", callId: ctx.callId, text: `Asked you: ${summary}` });
    return {
      gated: true,
      needs_approval: issued,
      text: `This needs the owner's approval. Call preview_confirm with token "${issued.token}" and summary "${summary}" exactly as given; the owner sees a card.`,
    };
  }

  const pageSite = (browser) => siteOf(browser.page.url());

  /** Whether the element is the one under its own centre, visible, and not in another site's frame: null when it is, else why not. */
  async function hitTest(browser, handle) {
    const page = browser.page;
    const box = await handle.boundingBox();
    if (!box || box.width < 1 || box.height < 1) return { why: "It isn't visible." };
    const visible = await handle.evaluate((element) => {
      const style = getComputedStyle(element);
      const shown = typeof element.checkVisibility === "function" ? element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) : style.visibility !== "hidden";
      return shown && Number(style.opacity) >= 0.1;
    });
    if (!visible) return { why: "It isn't visible." };
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    const mainOrigin = originOf(page.url());
    let frame = await handle.ownerFrame();
    let target = handle;
    for (let depth = 0; frame && depth < 8; depth += 1) {
      if (frame !== page.mainFrame() && originOf(frame.url()) !== mainOrigin) return { why: "It is inside another site's frame." };
      let offset = { x: 0, y: 0 };
      if (frame !== page.mainFrame()) {
        // The frame's content box in page coordinates: its element's border box plus border and padding.
        const element = await frame.frameElement();
        const outer = await element.boundingBox();
        if (!outer) return { why: "It isn't visible." };
        const inset = await element.evaluate((node) => {
          const style = getComputedStyle(node);
          return { x: node.clientLeft + parseFloat(style.paddingLeft || "0"), y: node.clientTop + parseFloat(style.paddingTop || "0") };
        });
        offset = { x: outer.x + inset.x, y: outer.y + inset.y };
      }
      const hit = await target.evaluate((element, point) => {
        const root = element.getRootNode();
        const under = (typeof root.elementFromPoint === "function" ? root : document).elementFromPoint(point.x, point.y);
        return under !== null && (under === element || element.contains(under));
      }, { x: x - offset.x, y: y - offset.y });
      if (!hit) return { why: "Something else covers it." };
      if (frame === page.mainFrame()) return { point: { x, y } };
      target = await frame.frameElement();
      frame = frame.parentFrame();
    }
    return { why: "It is nested too deep in frames." };
  }

  async function labelOf(handle) {
    return handle
      .evaluate((element) => (element.getAttribute("aria-label") || element.innerText || element.value || element.getAttribute("title") || element.tagName.toLowerCase()).trim().replace(/\s+/g, " ").slice(0, 60))
      .catch(() => "it");
  }

  /** The DOM facts the secret-field check reads, of the target (`locator`) or else the focused element. */
  async function fieldFacts(page, locator, timeout) {
    const read = (element) => {
      let field = element;
      while (field?.shadowRoot?.activeElement) field = field.shadowRoot.activeElement;
      if (!field || field === document.body || field === document.documentElement) return null;
      const label = field.getAttribute?.("aria-label") || (field.labels && field.labels[0] ? field.labels[0].textContent : "") || "";
      return { type: field.type ?? "", autocomplete: field.getAttribute?.("autocomplete") ?? "", name: field.getAttribute?.("name") ?? "", id: field.id ?? "", label: String(label).slice(0, 120), placeholder: field.getAttribute?.("placeholder") ?? "", tag: field.tagName };
    };
    return locator ? locator.evaluate(read, undefined, { timeout }) : page.evaluate(`(${read.toString()})(document.activeElement)`);
  }

  // -------------------------------------------------------------- the tools

  async function tool(entry, name, args, ctx, { force = false } = {}) {
    const { botId } = entry;
    switch (name) {
      case "preview_status": {
        const status = statusOf(botId);
        const lines = [`running: ${status.running}`, `url: ${status.url ?? "none"}`, `site: ${status.site ?? "none"}`, `title: ${status.title ?? ""}`, `controller: ${status.controller}`];
        if (entry.dialog) lines.push(`dialog: ${entry.dialog.type()} "${entry.dialog.message().slice(0, 200)}"`);
        if (status.signedIn.length > 0) lines.push(`signed in to: ${status.signedIn.join(", ")}`);
        return { text: lines.join("\n") };
      }
      case "preview_navigate": {
        if (args.target !== undefined) throw new HostError("refused", "This browser can't open this computer's own ports. Use a public web address.");
        if (!isText(args.url) || args.url.length > 2048) throw badArgs("url must be a web address (at most 2048 characters).");
        if (args.readiness !== undefined && !["load", "domContentLoaded", "none"].includes(args.readiness)) throw badArgs("readiness must be load, domContentLoaded or none.");
        const checked = classifyUrl(normalizeUrl(args.url));
        if (!checked.ok) {
          audit(entry, { tool: name, site: "", decision: "refused", callId: ctx.callId, text: checked.why });
          throw new HostError("refused", checked.why);
        }
        if (!checked.blank && !gates.granted(botId, ctx, checked.site) && !gates.grantedOnce(botId, ctx, checked.site)) {
          return gate(entry, ctx, { summary: navigateSummary(checked.site, checked.url), site: checked.site, method: "GET", url: checked.url, scope: "session", replay: { tool: name, args: { url: checked.url, ...(args.readiness ? { readiness: args.readiness } : {}) } } });
        }
        const browser = await ensureBrowser(entry);
        const waitUntil = args.readiness === "none" ? "commit" : args.readiness === "domContentLoaded" ? "domcontentloaded" : "load";
        const result = await runAct(entry, ctx, name, args, async () => {
          await browser.page.goto(checked.url, { waitUntil, timeout: DEFAULT_TIMEOUT_MS });
          entry.title = await browser.page.title().catch(() => "");
          return { text: `Opened ${browser.page.url()}${entry.title ? ` (${entry.title})` : ""}.` };
        });
        if (!result.gated) audit(entry, { tool: name, site: pageSite(browser), decision: gates.granted(botId, ctx, checked.site) ? "granted" : "free", callId: ctx.callId, text: `Opened ${browser.page.url()}` });
        return result;
      }
      case "preview_snapshot": {
        if (args.includeImage !== undefined && typeof args.includeImage !== "boolean") throw badArgs("includeImage must be true or false.");
        const browser = await ensureBrowser(entry);
        const result = await snapshot(browser.page, { includeImage: args.includeImage === true, shotsDir: entry.cp.shots, callId: ctx.callId });
        audit(entry, { tool: name, site: pageSite(browser), decision: "free", callId: ctx.callId, shot: result.shot ?? null, text: result.shot ? "Took a screenshot" : "Read the page" });
        return result;
      }
      case "preview_wait_for": {
        oneOptionalTarget(args);
        for (const key of ["text", "urlIncludes"]) if (args[key] !== undefined && !isText(args[key])) throw badArgs(`${key} must be a non-empty string.`);
        const timeoutMs = timeoutOf(args);
        const browser = await ensureBrowser(entry);
        const locator = targetLocator(browser.page, args);
        const deadline = Date.now() + timeoutMs;
        for (;;) {
          const checks = await Promise.all([
            locator ? locator.count().then((count) => count > 0, () => false) : true,
            args.text !== undefined ? browser.page.evaluate(`(document.body?.innerText ?? "").includes(${JSON.stringify(args.text)})`).then((found) => found === true, () => false) : true,
            args.urlIncludes !== undefined ? browser.page.url().includes(args.urlIncludes) : true,
          ]);
          if (checks.every(Boolean)) return { text: "Every condition holds." };
          if (Date.now() >= deadline) throw new HostError("browser_failed", `Waited ${timeoutMs}ms without every condition holding.`);
          await sleep(100);
        }
      }
      case "preview_scroll": {
        oneOptionalTarget(args);
        for (const key of ["deltaX", "deltaY"]) if (args[key] !== undefined && !finite(args[key])) throw badArgs(`${key} must be a number.`);
        if (args.deltaX === undefined && args.deltaY === undefined) throw badArgs("Provide deltaX or deltaY.");
        const browser = await ensureBrowser(entry);
        const delta = [args.deltaX ?? 0, args.deltaY ?? 0];
        const locator = targetLocator(browser.page, args);
        if (locator === null) await browser.page.evaluate(`scrollBy(${Number(delta[0])}, ${Number(delta[1])})`);
        else await locator.evaluate((element, [x, y]) => element.scrollBy(x, y), delta, { timeout: DEFAULT_TIMEOUT_MS });
        return { text: `Scrolled ${delta[1] ? `${delta[1] > 0 ? "down" : "up"} ${Math.abs(delta[1])}px` : ""}${delta[0] && delta[1] ? " and " : ""}${delta[0] ? `${delta[0] > 0 ? "right" : "left"} ${Math.abs(delta[0])}px` : ""}.` };
      }
      case "preview_hover": {
        pointerTarget(args);
        const timeout = timeoutOf(args);
        const browser = await ensureBrowser(entry);
        const locator = targetLocator(browser.page, args);
        if (locator === null) await browser.page.mouse.move(args.x, args.y);
        else await locator.hover({ timeout });
        return { text: "Moved the pointer there." };
      }
      case "preview_click": {
        pointerTarget(args);
        if (args.button !== undefined && !["left", "right", "middle"].includes(args.button)) throw badArgs("button must be left, right or middle.");
        if (args.clickCount !== undefined && !(Number.isInteger(args.clickCount) && args.clickCount >= 1 && args.clickCount <= 3)) throw badArgs("clickCount must be 1, 2 or 3.");
        const timeout = timeoutOf(args);
        const browser = await ensureBrowser(entry);
        const page = browser.page;
        const locator = targetLocator(page, args);
        let point;
        let what = "there";
        if (locator !== null) {
          const handle = await locator.elementHandle({ timeout });
          if (!handle) throw new HostError("browser_failed", "That element is gone. Take a fresh snapshot.");
          await handle.scrollIntoViewIfNeeded({ timeout }).catch(noop);
          what = `"${await labelOf(handle)}"`;
          const hit = await hitTest(browser, handle);
          if (hit.why && !force) {
            return gate(entry, ctx, { summary: clickSummary(pageSite(browser) || "this page", what, hit.why), site: pageSite(browser), method: "CLICK", url: page.url(), scope: "once", replay: { tool: name, args, force: true } });
          }
          point = hit.point ?? (await handle.boundingBox().then((box) => box && { x: box.x + box.width / 2, y: box.y + box.height / 2 }));
          await handle.dispose().catch(noop);
          if (!point) throw new HostError("browser_failed", "That element has no place on the page.");
        } else {
          point = { x: args.x, y: args.y };
          // A point in another site's frame asks, like a covered target.
          const inFrame = await page.evaluate(({ x, y }) => {
            const under = document.elementFromPoint(x, y);
            if (!under || (under.tagName !== "IFRAME" && under.tagName !== "FRAME")) return null;
            try {
              return under.contentDocument ? null : under.src || "a frame";
            } catch {
              return under.src || "a frame";
            }
          }, point);
          if (inFrame && !force) return gate(entry, ctx, { summary: clickSummary(pageSite(browser) || "this page", `at ${Math.round(point.x)},${Math.round(point.y)}`, "It is inside another site's frame."), site: pageSite(browser), method: "CLICK", url: page.url(), scope: "once", replay: { tool: name, args, force: true } });
        }
        const before = page.url();
        const result = await runAct(entry, ctx, name, args, async () => {
          await page.mouse.click(point.x, point.y, { button: args.button ?? "left", clickCount: args.clickCount ?? 1 });
          return { text: `Clicked ${what}.` };
        });
        if (!result.gated) {
          if (page.url() !== before) result.text += ` Now at ${page.url()}.`;
          audit(entry, { tool: name, site: pageSite(browser), decision: force ? "granted" : "free", by: force ? "owner" : "host", callId: ctx.callId, text: `Clicked ${what}` });
        }
        return result;
      }
      case "preview_type": {
        oneOptionalTarget(args);
        if (typeof args.text !== "string" || args.text.length > 10_000) throw badArgs("text must be a string (at most 10000 characters).");
        if (args.clear !== undefined && typeof args.clear !== "boolean") throw badArgs("clear must be true or false.");
        const timeout = timeoutOf(args);
        const browser = await ensureBrowser(entry);
        const page = browser.page;
        const locator = targetLocator(page, args);
        const facts = await fieldFacts(page, locator, timeout).catch(() => null);
        const secret = secretField(facts);
        if (secret) {
          audit(entry, { tool: name, site: pageSite(browser), decision: "refused", callId: ctx.callId, text: `Typing into ${secret} field was refused` });
          throw new HostError("refused", `${TAKE_OVER}: this is ${secret} field, which only the owner fills in.`);
        }
        const result = await runAct(entry, ctx, name, args, async () => {
          const target = locator ?? page.locator("*:focus").last();
          const focused = (locator !== null || (await target.count()) > 0) && (await target.evaluate((element) => {
            const nonText = ["button", "checkbox", "color", "file", "hidden", "image", "radio", "range", "reset", "submit"];
            const textControl = element.tagName === "TEXTAREA" || (element.tagName === "INPUT" && !nonText.includes(element.type ?? "text"));
            if (!(textControl || element.isContentEditable) || element.disabled || element.readOnly) return false;
            element.focus();
            const active = element.getRootNode().activeElement;
            return active != null && (active === element || element.contains(active));
          }, undefined, { timeout }));
          if (focused !== true) throw new HostError("refused", "The target is not an enabled text field, so no text was typed.");
          if (args.clear) {
            await page.keyboard.press("ControlOrMeta+A");
            await page.keyboard.press("Delete");
          }
          await page.keyboard.insertText(args.text);
          return { text: `Typed ${args.text.length} characters.` };
        });
        if (!result.gated) audit(entry, { tool: name, site: pageSite(browser), decision: "free", callId: ctx.callId, text: `Typed ${args.text.length} characters` });
        return result;
      }
      case "preview_press": {
        if (!isText(args.key) || args.key.length > 40) throw badArgs("key must be a key name such as Enter, Escape or a single character.");
        if (args.modifiers !== undefined && !(Array.isArray(args.modifiers) && args.modifiers.every((modifier) => MODIFIERS.includes(modifier)))) throw badArgs("modifiers may hold Alt, Control, Meta and Shift.");
        const browser = await ensureBrowser(entry);
        const page = browser.page;
        // A key into a secret field is typing into it.
        const secret = secretField(await fieldFacts(page, null).catch(() => null));
        if (secret && args.key.length === 1) {
          audit(entry, { tool: name, site: pageSite(browser), decision: "refused", callId: ctx.callId, text: `A key into ${secret} field was refused` });
          throw new HostError("refused", `${TAKE_OVER}: this is ${secret} field, which only the owner fills in.`);
        }
        const before = page.url();
        const combo = [...(args.modifiers ?? []), args.key].join("+");
        const result = await runAct(entry, ctx, name, args, async () => {
          await page.keyboard.press(combo);
          return { text: `Pressed ${combo}.` };
        });
        if (!result.gated) {
          if (page.url() !== before) result.text += ` Now at ${page.url()}.`;
          audit(entry, { tool: name, site: pageSite(browser), decision: "free", callId: ctx.callId, text: `Pressed ${combo}` });
        }
        return result;
      }
      case "preview_select": {
        oneOptionalTarget(args);
        if (args.locator === undefined && args.selector === undefined) throw badArgs("Provide exactly one of selector or locator.");
        if (!Array.isArray(args.values) || args.values.length > 100 || !args.values.every((value) => typeof value === "string")) throw badArgs("values must be a list of strings.");
        const timeout = timeoutOf(args);
        const browser = await ensureBrowser(entry);
        const locator = targetLocator(browser.page, args);
        const result = await runAct(entry, ctx, name, args, async () => {
          const options = await locator.evaluate((element) => (element.tagName === "SELECT" ? Array.from(element.options, ({ value, label }) => ({ value, label: label.trim() })) : null), undefined, { timeout });
          if (options === null) throw new HostError("refused", "This element is not a <select>. Click a custom dropdown, then click its option.");
          const values = args.values.map((value) => (options.find((option) => option.value === value) ?? options.find((option) => option.label === value.trim()))?.value ?? value);
          const selected = await locator.selectOption(values, { timeout });
          return { text: `Selected ${selected.length ? selected.join(", ") : "nothing"}.` };
        });
        if (!result.gated) audit(entry, { tool: name, site: pageSite(browser), decision: "free", callId: ctx.callId, text: result.text.replace(/\.$/, "") });
        return result;
      }
      case "preview_confirm": {
        if (typeof args.token !== "string" || typeof args.summary !== "string") throw badArgs("preview_confirm takes the token and summary from a needs_approval answer.");
        const confirmed = gates.confirm({ botId, ctx, token: args.token, summary: args.summary });
        if (!confirmed.ok) throw new HostError(confirmed.code, confirmed.message);
        audit(entry, { tool: name, site: confirmed.grant.site, decision: "granted", by: "owner", callId: ctx.callId, text: `You allowed: ${confirmed.entry.summary}` });
        const replay = confirmed.act;
        const result = await tool(entry, replay.tool, replay.args, ctx, { force: replay.force === true });
        if (result && typeof result.text === "string" && !result.gated) result.text = `Allowed by the owner. ${result.text}`;
        return result;
      }
      default:
        throw badArgs(`This computer has no tool named ${name}.`);
    }
  }

  const KNOWN = new Set([...READ_TOOLS, ...ACT_TOOLS, "preview_confirm"]);

  /** One socket request: `{ ok, result }` or `{ ok: false, error }` (CONTRACT). */
  async function handle(botId, { tool: name, args, ctx }) {
    if (closed) return { ok: false, error: { code: "browser_failed", message: "The launcher is stopping." } };
    if (!enabled(botId)) return { ok: false, error: { code: "refused", message: COMPUTER_OFF } };
    if (!KNOWN.has(name)) return { ok: false, error: { code: "bad_args", message: `This computer has no tool named ${name}.` } };
    const entry = entryOf(botId);
    if (entry.controller === "you") return { ok: false, error: { ...OWNER_HAS_CONTROL } };
    return serial(entry, async () => {
      if (entry.controller === "you") return { ok: false, error: { ...OWNER_HAS_CONTROL } };
      try {
        const result = await tool(entry, name, args ?? {}, ctx);
        if (entry.browser) {
          bumpIdle(entry);
          void refreshSignedIn(entry, entry.browser);
        }
        if (result?.gated) return { ok: true, result: { needs_approval: result.needs_approval, text: result.text } };
        return { ok: true, result: { text: result.text, ...(result.image ? { image: result.image } : {}), ...(result.shot ? { shot: result.shot } : {}) } };
      } catch (error) {
        if (entry.browser) bumpIdle(entry);
        if (error instanceof HostError) return { ok: false, error: { code: error.code, message: error.message } };
        return { ok: false, error: { code: "browser_failed", message: friendlyError(error) } };
      }
    });
  }

  // -------------------------------------------------------------- the owner's input (Take over)

  function modifiersOf(value) {
    return Number.isInteger(value) && value >= 0 && value <= 15 ? value : 0;
  }
  const num = (value, fallback = 0) => (finite(value) ? value : fallback);

  async function dispatchInput(entry, input) {
    const browser = entry.browser;
    if (!browser) throw new HostError("browser_failed", "The browser isn't running.", { status: 409 });
    const cdp = browser.cdp;
    const modifiers = modifiersOf(input.modifiers);
    switch (input.type) {
      case "mouse": {
        const type = input.action === "down" ? "mousePressed" : input.action === "up" ? "mouseReleased" : "mouseMoved";
        const button = ["none", "left", "middle", "right"].includes(input.button) ? input.button : "none";
        await cdp.send("Input.dispatchMouseEvent", { type, x: num(input.x), y: num(input.y), button, buttons: num(input.buttons), clickCount: num(input.clickCount, type === "mouseMoved" ? 0 : 1), modifiers });
        return;
      }
      case "wheel":
        await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: num(input.x), y: num(input.y), deltaX: num(input.deltaX), deltaY: num(input.deltaY), modifiers });
        return;
      case "key": {
        const key = typeof input.key === "string" ? input.key.slice(0, 40) : "";
        const code = typeof input.code === "string" ? input.code.slice(0, 40) : "";
        const text = typeof input.text === "string" && input.text.length <= 4 ? input.text : undefined;
        if (input.action === "up") {
          await cdp.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, modifiers });
          return;
        }
        await cdp.send("Input.dispatchKeyEvent", { type: text ? "keyDown" : "rawKeyDown", key, code, modifiers, ...(text ? { text, unmodifiedText: text } : {}), windowsVirtualKeyCode: num(input.keyCode, key.length === 1 ? key.toUpperCase().charCodeAt(0) : 0) });
        return;
      }
      case "text":
        if (typeof input.text === "string" && input.text.length > 0) await cdp.send("Input.insertText", { text: input.text.slice(0, 10_000) });
        return;
      case "dialog": {
        const dialog = entry.dialog;
        entry.dialog = null;
        if (!dialog) return;
        if (input.accept === true) await dialog.accept(typeof input.promptText === "string" ? input.promptText.slice(0, 10_000) : undefined).catch(noop);
        else await dialog.dismiss().catch(noop);
        return;
      }
      default:
        throw new HostError("bad_args", "That isn't a browser input.");
    }
  }

  // -------------------------------------------------------------- status

  function statusOf(botId) {
    const entry = entryOf(botId);
    const browser = entry.browser;
    const url = browser ? browser.page.url() : null;
    return {
      enabled: enabled(botId),
      running: browser !== null,
      url,
      site: url ? siteOf(url) || null : null,
      title: browser ? entry.title || null : null,
      controller: entry.controller === "you" ? "you" : browser ? "agent" : "unclaimed",
      signedIn: [...entry.signedIn],
      lastStepAt: entry.lastStepAt ?? readAudit(entry.cp.audit, { limit: 1 })[0]?.ts ?? null,
      pending: gates.pending(botId),
      ...(entry.dialog ? { dialog: { type: entry.dialog.type(), message: entry.dialog.message().slice(0, 500), defaultValue: entry.dialog.defaultValue?.() ?? "" } } : {}),
    };
  }

  async function wipeProfile(entry) {
    for (const dir of [entry.cp.profile, entry.cp.home, entry.cp.tmp]) {
      fs.rmSync(dir, { recursive: true, force: true });
      privateDir(dir);
    }
    fs.rmSync(entry.cp.signedIn, { force: true });
    entry.signedIn = [];
  }

  // -------------------------------------------------------------- the API (CONTRACT)

  return {
    /** Opens the socket of every enabled Bot (`botIds()`); the browsers stay off until used. */
    async start() {
      let ids = [];
      try {
        ids = botIds() ?? [];
      } catch (error) {
        log(`computer: could not list the Bots: ${error?.message ?? error}`);
      }
      for (const botId of ids) {
        if (!enabled(botId)) continue;
        try {
          await this.listen(botId);
        } catch (error) {
          log(`computer ${botId}: could not open its socket: ${error?.message ?? error}`);
        }
      }
    },
    async listen(botId) {
      const entry = entryOf(botId);
      if (entry.server) return;
      ensureComputerDirs(paths, botId);
      entry.server = await serveSocket({
        sockPath: entry.cp.sock,
        botId,
        log,
        handle: (request) => handle(botId, request),
        onClose: ({ connId }) => gates.endConnection(botId, connId),
        verifyPeer: verifyPeers ? verifyPeer(botId, entry.cp.sock) : null,
      });
    },
    async unlisten(botId) {
      const entry = entryOf(botId);
      await serial(entry, () => stopBrowser(entry, "turned off"));
      await entry.server?.close().catch(noop);
      entry.server = null;
      entry.controller = "agent";
      gates.dropBot(botId);
    },
    async signOut(botId) {
      const entry = entryOf(botId);
      await serial(entry, async () => {
        await stopBrowser(entry, "signed out");
        entry.controller = "agent";
        gates.dropBot(botId);
        await wipeProfile(entry);
        audit(entry, { tool: "sign_out", site: "", decision: "free", by: "owner", text: "Signed out of every site." });
      });
      return { signedIn: [] };
    },
    async remove(botId) {
      const entry = entryOf(botId);
      await this.unlisten(botId);
      fs.rmSync(entry.cp.dir, { recursive: true, force: true });
      bots.delete(botId);
    },
    status: statusOf,
    frames(botId) {
      const entry = entryOf(botId);
      return {
        latest() {
          touchViewer(entry);
          return entry.browser ? entry.frame : null;
        },
        wait(afterSeq, ms) {
          touchViewer(entry);
          if (!entry.browser) return Promise.resolve(null);
          if (entry.frame && entry.frame.seq > (Number(afterSeq) || 0)) return Promise.resolve(entry.frame);
          return new Promise((resolve) => {
            const timer = setTimeout(() => {
              entry.waiters = (entry.waiters ?? []).filter((waiter) => waiter !== done);
              resolve(null);
            }, Math.max(0, Math.min(Number(ms) || 0, 30_000)));
            const done = (frame) => {
              clearTimeout(timer);
              resolve(frame);
            };
            (entry.waiters ??= []).push(done);
          });
        },
      };
    },
    async input(botId, input) {
      const entry = entryOf(botId);
      if (!input || typeof input !== "object") throw new HostError("bad_args", "That isn't a browser input.", { status: 400 });
      if (input.type === "takeControl") {
        if (!enabled(botId)) throw new HostError("refused", COMPUTER_OFF, { status: 409 });
        // The Bot's act in flight finishes first; then the owner holds the browser.
        await serial(entry, async () => {
          await ensureBrowser(entry);
          if (entry.controller !== "you") audit(entry, { tool: "take_over", site: pageSite(entry.browser), decision: "free", by: "owner", text: "You took over." });
          entry.controller = "you";
          bumpIdle(entry);
        });
        return { controller: "you" };
      }
      if (input.type === "releaseControl") {
        if (entry.controller === "you") {
          entry.controller = "agent";
          if (entry.dialog) {
            void entry.dialog.dismiss().catch(noop);
            entry.dialog = null;
          }
          audit(entry, { tool: "give_back", site: entry.browser ? pageSite(entry.browser) : "", decision: "free", by: "owner", text: "You gave it back." });
        }
        return { controller: statusOf(botId).controller };
      }
      if (entry.controller !== "you") throw new HostError("not_in_control", "Take over first.", { status: 409 });
      await dispatchInput(entry, input);
      bumpIdle(entry);
      return { controller: "you" };
    },
    steps(botId, { limit = 50 } = {}) {
      return readAudit(entryOf(botId).cp.audit, { limit });
    },
    shot(botId, name) {
      if (typeof name !== "string" || !SHOT_NAME.test(name)) return null;
      const file = path.join(entryOf(botId).cp.shots, name);
      try {
        if (!fs.lstatSync(file).isFile()) return null;
        return fs.readFileSync(file);
      } catch {
        return null;
      }
    },
    /** Pending approvals of a Bot (also in `status`). */
    pending(botId) {
      return gates.pending(botId);
    },
    async close() {
      closed = true;
      await Promise.all(
        [...bots.values()].map(async (entry) => {
          clearTimeout(entry.idleTimer);
          await stopBrowser(entry, "launcher stopping").catch(noop);
          await entry.server?.close().catch(noop);
          entry.server = null;
        }),
      );
    },
    /** For tests: the box's PID while a Bot's browser runs, else null. */
    boxPid(botId) {
      return bots.get(botId)?.browser?.pid ?? null;
    },
    /** For tests and diagnostics: the gates this host decides with. */
    gates,
  };
}

/** Whether `pid` is a live launcher (a node process) that may hold a run lock. */
function launcherAlive(pid) {
  try {
    process.kill(pid, 0);
  } catch (error) {
    if (error.code !== "EPERM") return false;
  }
  try {
    return /node/.test(fs.readFileSync(`/proc/${pid}/cmdline`, "utf8"));
  } catch {
    return true;
  }
}

function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

function readSignedIn(cp) {
  try {
    const sites = JSON.parse(fs.readFileSync(cp.signedIn, "utf8"));
    return Array.isArray(sites) ? sites.filter((site) => typeof site === "string").slice(0, 500) : [];
  } catch {
    return [];
  }
}
