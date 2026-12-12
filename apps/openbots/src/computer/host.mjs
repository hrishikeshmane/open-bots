// The browser host (docs/hld/computer-use.md "The box"): one per
// launcher, in the supervisor. It gives each Bot whose computer is on a socket (socket.mjs) and,
// on the first tool call, its own browser in a box (provider.mjs, box.mjs) behind its own proxy
// (proxy.mjs). Every act goes through the gates (gates.mjs) and leaves a step (audit.mjs). The
// owner watches through screencast frames and can Take over: while they hold the browser the Bot
// gets `owner_has_control` and sees nothing. A browser stops after 10 idle minutes.
import * as fs from "node:fs";
import * as path from "node:path";

import { appendAudit, readAudit } from "./audit.mjs";
import { BOX_DOWNLOADS, CANT_ISOLATE } from "./box.mjs";
import { createDownloadStore, formatSize, MAX_DOWNLOAD_BYTES, MAX_QUARANTINE_BYTES, saveDownloadTo, SaveRefused } from "./downloads.mjs";
import { classifyUrl, clickSummary, createGates, decideRequest, navigateSummary, normalizeUrl, secretField, sendSummary, siteOf, TAKE_OVER } from "./gates.mjs";
import { computerPaths, ensureComputerDirs, privateDir } from "./paths.mjs";
import { createLocalProvider } from "./provider.mjs";
import { createProxy } from "./proxy.mjs";
import { betweenPages, clearSecretFields, friendlyError, jpegSize, SHOT_NAME, snapshot, targetLocator } from "./snapshot.mjs";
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
// The browser in the box has no popup blocker: a script opens a window only from a click or a key
// (user activation), like a browser's own blocker. Not restorable by the page (non-configurable).
// Only a first line: Playwright's own evaluations count as activation, so the host also closes any
// tab that opens with no act of the Bot's in flight (onTargetCreated).
const POPUP_STUB = `(() => { try { const original = window.open; Object.defineProperty(window, "open", { value: function open(...args) { if (navigator.userActivation && !navigator.userActivation.isActive) return null; return Reflect.apply(original, this, args); }, configurable: false, writable: false }); } catch {} })();`;
/** How long a refused tab Playwright never handed over may wait before the host closes it itself. */
const TAB_CLOSE_GRACE_MS = 5000;
/** How long an owner's navigation waits for a tab between pages (ownerGo), and how often it tries. */
const SWAP_WAIT_MS = 3000;
const SWAP_RETRY_MS = 100;
/** Tabs the pages may open besides the Bot's own. */
export const MAX_EXTRA_TABS = 4;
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
 * The host. `isEnabled(botId)` reads BotState.computer.enabled; `botIds()` lists the
 * Bots whose sockets `start()` opens. `provider` defaults to the local box; `testAllow` reaches the
 * proxy (proxy.mjs: used only by a dev launcher with OPEN_BOTS_COMPUTER_TEST_ALLOW set).
 * `siteAllowed(botId, site)`: whether the owner saved "Allow for this site" for that Bot (its
 * browser-site rules; the supervisor wires it): opening that site then needs no card.
 */
export function createComputerHost({ paths, log = noop, isEnabled = () => false, botIds = () => [], siteAllowed = () => false, downloadCaps = { file: MAX_DOWNLOAD_BYTES, total: MAX_QUARANTINE_BYTES }, provider = null, idleMs = IDLE_STOP_MS, launchTimeoutMs = LAUNCH_TIMEOUT_MS, viewerIdleMs = VIEWER_IDLE_MS, testAllow = [], env = process.env, gates = createGates(), settleMs = SETTLE_MS, verifyPeers = true, tabCloseGraceMs = TAB_CLOSE_GRACE_MS } = {}) {
  const browsers = provider ?? createLocalProvider({ paths, log });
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

  /** The owner's saved rule for a site (never throws: a broken store allows nothing). */
  const ruled = (botId, site) => {
    if (typeof site !== "string" || site === "") return false;
    try {
      return siteAllowed(botId, site) === true;
    } catch {
      return false;
    }
  };

  function entryOf(botId) {
    let entry = bots.get(botId);
    if (!entry) {
      const cp = computerPaths(paths, botId);
      entry = { botId, cp, downloads: null, server: null, browser: null, starting: null, controller: "agent", queue: Promise.resolve(), idleTimer: null, lastStepAt: null, act: null, lastCtx: null, title: "", signedIn: readSignedIn(cp), frame: null, frameSeq: 0, viewerAt: 0, dialog: null, deniedAt: new Map() };
      bots.set(botId, entry);
    }
    return entry;
  }

  /** The Bot's download records (loaded on first use). */
  function downloadsOf(entry) {
    entry.downloads ??= createDownloadStore(entry.cp, { maxFile: downloadCaps.file, maxTotal: downloadCaps.total });
    return entry.downloads;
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

  /**
   * The browser facts the host listens to: requests (the gates), tabs, dialogs, downloads, file
   * choosers. The gates pause requests at the browser level (Fetch on the browser's own session),
   * so a new tab's first request and an out-of-process frame's are decided too (measured: a tab's
   * own session sees neither). Tabs are learned from Target.targetCreated, which comes before any
   * of their requests.
   */
  async function wireBrowser(entry, opened, proxy) {
    const { context, page, pid } = opened;
    const browserSession = await context.browser()?.newBrowserCDPSession().catch(() => null);
    if (!browserSession) throw new Error("the browser's requests can't be checked");
    /** tabs: targetId -> tab; targets: every page target the browser has, targetId -> { openerId, act, firstDoc } */
    const browser = { context, page, pid, proxy, browserSession, tabs: new Map(), targets: new Map(), closed: new Set(), closing: new Map(), frameTab: new Map(), viewing: null, screencastTab: null, viewerTimer: null, lastAckAt: 0, gone: false };
    // Downloads land in the quarantine, named by their ids, as the box sees it (measured: the
    // events reach this session; Playwright's own handling would pass a host path and delete the
    // files when its context closes). Anything that fails leaves them denied.
    browserSession.on("Browser.downloadWillBegin", (event) => onDownloadBegin(entry, browser, event));
    browserSession.on("Browser.downloadProgress", (event) => onDownloadProgress(entry, browser, event));
    try {
      fs.mkdirSync(entry.cp.downloads, { recursive: true, mode: 0o700 });
      await browserSession.send("Browser.setDownloadBehavior", { behavior: "allowAndName", downloadPath: BOX_DOWNLOADS, eventsEnabled: true });
    } catch {
      await browserSession.send("Browser.setDownloadBehavior", { behavior: "deny" }).catch(noop);
    }
    for (const name of PERMISSIONS) await browserSession.send("Browser.setPermission", { permission: { name }, setting: "denied" }).catch(noop);
    await context.addInitScript(PAYMENT_STUB);
    await context.addInitScript(POPUP_STUB);
    browserSession.on("Target.targetCreated", ({ targetInfo }) => onTargetCreated(entry, browser, targetInfo));
    browserSession.on("Target.targetDestroyed", ({ targetId }) => targetGone(browser, targetId));
    const botTab = await addTab(entry, browser, page, { bot: true });
    browser.cdp = botTab.cdp;
    browser.mainFrameId = botTab.id;
    browser.viewing = botTab.id;
    browser.targets.set(botTab.id, { openerId: null, act: null, firstDoc: false });
    await browserSession.send("Target.setDiscoverTargets", { discover: true });
    browserSession.on("Fetch.requestPaused", (event) => void onPaused(entry, browser, event));
    await browserSession.send("Fetch.enable", { patterns: [{ urlPattern: "*", requestStage: "Request" }] });
    context.on("page", (other) => void onNewPage(entry, browser, other));
    const gone = () => void browserGone(entry, browser);
    context.on("close", gone);
    page.on("close", gone);
    page.on("crash", gone);
    return browser;
  }

  /** A tab the host shows and gates: its own session (screencast, input) and its page's events. */
  async function addTab(entry, browser, page, { bot }) {
    const cdp = await browser.context.newCDPSession(page);
    const { targetInfo } = await cdp.send("Target.getTargetInfo");
    const tab = { id: targetInfo.targetId, page, cdp, bot, title: "" };
    browser.tabs.set(tab.id, tab);
    // Which tab a frame is in (a request names only its frame).
    cdp.on("Page.frameAttached", ({ frameId }) => browser.frameTab.set(frameId, tab.id));
    await cdp.send("Page.enable").catch(noop);
    const { frameTree } = await cdp.send("Page.getFrameTree").catch(() => ({ frameTree: null }));
    const walk = (node) => {
      if (!node) return;
      browser.frameTab.set(node.frame.id, tab.id);
      for (const child of node.childFrames ?? []) walk(child);
    };
    walk(frameTree);
    cdp.on("Page.screencastFrame", (event) => onFrame(entry, browser, tab, event));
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
    page.on("load", () =>
      void page.title().then((title) => {
        tab.title = title;
        if (tab.bot) entry.title = title;
      }, noop),
    );
    if (!bot) page.on("close", () => removeTab(entry, browser, tab));
    return tab;
  }

  function removeTab(entry, browser, tab) {
    if (browser.tabs.get(tab.id) !== tab) return;
    browser.tabs.delete(tab.id);
    for (const [frameId, tabId] of browser.frameTab) if (tabId === tab.id) browser.frameTab.delete(frameId);
    if (browser.viewing === tab.id) viewTab(entry, browser, browser.mainFrameId);
  }

  const extraTabs = (browser) => [...browser.targets.keys()].filter((id) => id !== browser.mainFrameId).length;

  /**
   * Closes a tab the host won't keep; whatever it still asks for fails at once. A tab Playwright
   * hasn't handed over yet may still be paused for its debugger (it attaches with
   * waitForDebuggerOnStart): closed there, it is never resumed, and a same-site opener shares its
   * renderer, so the Bot's own tab would hang (seen under load: every evaluate timed out). Such a
   * tab closes once Playwright has resumed it and handed it over (onNewPage), or after a grace.
   */
  function closeTarget(browser, targetId) {
    browser.targets.delete(targetId);
    browser.closed.add(targetId);
    const tab = browser.tabs.get(targetId);
    if (tab) {
      void tab.page.close().catch(noop);
      return;
    }
    if (browser.closing.has(targetId)) return;
    const timer = setTimeout(() => {
      browser.closing.delete(targetId);
      if (!browser.gone) void browser.browserSession.send("Target.closeTarget", { targetId }).catch(noop);
    }, tabCloseGraceMs);
    timer.unref?.();
    browser.closing.set(targetId, timer);
  }

  function targetGone(browser, targetId) {
    browser.targets.delete(targetId);
    clearTimeout(browser.closing.get(targetId));
    browser.closing.delete(targetId);
  }

  /**
   * A new tab. The browser in the box has no popup blocker of its own, so the host is one: a tab
   * a page opens with no act of the Bot's in flight and without the owner holding the browser is
   * closed (only a click or a key can open one); past MAX_EXTRA_TABS it is closed too.
   */
  function onTargetCreated(entry, browser, info) {
    if (info.type !== "page" || browser.targets.has(info.targetId)) return;
    const act = entry.act;
    browser.targets.set(info.targetId, { openerId: info.openerId ?? null, act, firstDoc: true });
    if (entry.controller === "you") return;
    const url = info.url && info.url !== "about:blank" ? ` (${info.url})` : "";
    if (!act) {
      closeTarget(browser, info.targetId);
      noteOnce(entry, siteOf(browser.page.url()), "The page tried to open a new tab on its own; it was closed.");
      return;
    }
    if (extraTabs(browser) > MAX_EXTRA_TABS) {
      closeTarget(browser, info.targetId);
      act.notes.push(`The page opened another tab${url}; this browser keeps at most ${MAX_EXTRA_TABS} besides yours, so it was closed.`);
    }
  }

  async function onNewPage(entry, browser, other) {
    if (other === browser.page || browser.gone) return;
    try {
      const tab = await addTab(entry, browser, other, { bot: false });
      if (!browser.targets.has(tab.id)) {
        // Refused already (the popup blocker, a cap or a gate): Playwright has resumed it, so it closes now.
        targetGone(browser, tab.id);
        removeTab(entry, browser, tab);
        await other.close().catch(noop);
        return;
      }
      // The owner opened it: they look at it, as in their own browser.
      if (entry.controller === "you") viewTab(entry, browser, tab.id);
    } catch {
      // closed while it was being wired
    }
  }

  /** A note about the page's own doing, at most once a minute per site. */
  function noteOnce(entry, site, text) {
    const key = `${site}\u0000${text}`;
    const last = entry.deniedAt.get(key) ?? 0;
    if (Date.now() - last <= 60_000) return;
    entry.deniedAt.set(key, Date.now());
    audit(entry, { tool: "page", site, decision: "denied", text });
  }

  function onDownloadBegin(entry, browser, { guid, url, suggestedFilename }) {
    const row = downloadsOf(entry).begin({ guid, url, suggestedFilename, site: siteOf(url) });
    if (!row) return;
    if (entry.act) {
      entry.act.downloadName ??= row.name;
      entry.act.notes.push(downloadNote(row.name));
    }
    (entry.downloadTools ??= new Map()).set(row.id, entry.act?.tool ?? "page");
  }

  function onDownloadProgress(entry, browser, event) {
    const { row, cancel, finished } = downloadsOf(entry).progress(event);
    if (!row) return;
    if (cancel) void browser.browserSession?.send("Browser.cancelDownload", { guid: row.id }).catch(noop);
    if (!finished) return;
    const tool = entry.downloadTools?.get(row.id) ?? "page";
    entry.downloadTools?.delete(row.id);
    if (row.state === "done") audit(entry, { tool, site: row.site, decision: "free", text: `Downloaded ${row.name} (${formatSize(row.size)}) into the downloads; the owner can save it.` });
    else audit(entry, { tool, site: row.site, decision: "denied", text: `The download of ${row.name} stopped${row.note ? `: ${row.note}` : "."}` });
  }

  async function onPaused(entry, browser, event) {
    const { requestId, request, resourceType, frameId } = event;
    if (browser.closed.has(frameId) || browser.closed.has(browser.frameTab.get(frameId))) {
      await browser.browserSession.send("Fetch.failRequest", { requestId, errorReason: "Aborted" }).catch(noop);
      return;
    }
    const target = browser.targets.get(frameId);
    // A request in a tab's main frame (the tab's id is its main frame's), else in one of its frames.
    const isMainFrame = target !== undefined;
    const tabId = isMainFrame ? frameId : browser.frameTab.get(frameId) ?? (browser.targets.size === 1 ? browser.mainFrameId : null);
    const tabTarget = tabId ? browser.targets.get(tabId) : undefined;
    const newTab = isMainFrame && frameId !== browser.mainFrameId && target.firstDoc && resourceType === "Document";
    if (newTab) target.firstDoc = false;
    // An act owns the requests of the Bot's tab and of tabs opened while it ran; the rest are the pages' own.
    const act = entry.act && (tabId === browser.mainFrameId || (tabTarget && tabTarget.act === entry.act)) ? entry.act : null;
    const ctx = act?.ctx ?? entry.lastCtx;
    let pageUrl = tabId ? browser.tabs.get(tabId)?.page.url() ?? "" : "";
    // A new tab is still blank: its page is the one that opened it (a cross-site submit asks once).
    if ((pageUrl === "" || pageUrl === "about:blank") && tabTarget?.openerId) pageUrl = browser.tabs.get(tabTarget.openerId)?.page.url() ?? "";
    let decision;
    try {
      decision = decideRequest({
        request,
        resourceType,
        isMainFrame,
        pageUrl,
        owner: entry.controller === "you",
        granted: (site) => (ctx ? gates.granted(entry.botId, ctx, site) : false),
        grantedOnce: (site) => (ctx ? gates.grantedOnce(entry.botId, ctx, site) : false),
        ruled: (site) => ruled(entry.botId, site),
      });
    } catch {
      decision = { action: "fail", why: "The browser could not check that request." };
    }
    const mainDocument = resourceType === "Document" && isMainFrame;
    if (decision.action === "continue") {
      // A site opened by a click or a key under the owner's saved rule (preview_navigate writes its own step).
      if (decision.by === "rule" && act && act.tool !== "preview_navigate" && act.tool !== "open_tab" && mainDocument) {
        audit(entry, { tool: act.tool, site: decision.site, decision: "granted", by: "owner", callId: ctx?.callId, text: `Opened ${request.url} (allowed for this site)` });
      }
      if (newTab && act && act.tool !== "open_tab" && entry.controller !== "you") act.notes.push(`The page opened a new tab (${request.url}); the owner can see it. You keep this tab.`);
      await browser.browserSession.send("Fetch.continueRequest", { requestId }).catch(noop);
      return;
    }
    // Recorded before the request is failed: the act may be answering while the fail is in flight.
    if (act && decision.action === "fail") act.refused ??= decision.why;
    else if (act && decision.action === "gate") act.gated ??= { ...decision, newTab: tabId !== browser.mainFrameId && mainDocument };
    // An aborted page load leaves the page it started from; a blocked one would show an error page.
    await browser.browserSession.send("Fetch.failRequest", { requestId, errorReason: mainDocument ? "Aborted" : "BlockedByClient" }).catch(noop);
    // A new tab whose page was stopped closes (the replay, if the owner allows it, opens it again).
    if (mainDocument && frameId !== browser.mainFrameId && (newTab || act)) closeTarget(browser, frameId);
    if (!act) {
      // The page's own request, outside any act of the Bot's: failed, noted once a minute per site.
      const site = decision.site ?? siteOf(request.url);
      noteOnce(entry, site, decision.action === "gate" ? (mainDocument ? `The page tried to open ${site} on its own; it was stopped.` : `The page tried to send data (${decision.method}) to ${site} on its own; it was stopped.`) : decision.why);
    }
  }

  async function browserGone(entry, browser) {
    if (browser.gone) return;
    browser.gone = true;
    if (entry.browser === browser) entry.browser = null;
    clearInterval(browser.viewerTimer);
    entry.dialog = null;
    if (entry.controller === "you") entry.controller = "agent";
    downloadsOf(entry).browserGone();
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
    if (!browser || browser.screencastTab) return;
    startScreencast(entry, browser);
    browser.viewerTimer = setInterval(() => {
      // A frame long-poll still waiting is a viewer too: a screen that doesn't change for longer than
      // the idle time must still send the next change to it (review G2 R1).
      if (Date.now() - entry.viewerAt < viewerIdleMs || (entry.waiters?.length ?? 0) > 0) return;
      clearInterval(browser.viewerTimer);
      stopScreencast(browser);
    }, Math.min(5000, viewerIdleMs));
    browser.viewerTimer.unref?.();
  }

  function startScreencast(entry, browser) {
    const tab = browser.tabs.get(browser.viewing) ?? browser.tabs.get(browser.mainFrameId);
    if (!tab) return;
    browser.screencastTab = tab.id;
    browser.lastAckAt = 0;
    void tab.cdp.send("Page.startScreencast", { format: "jpeg", quality: 60, maxWidth: 1280, maxHeight: 800, everyNthFrame: 1 }).catch(() => {
      if (browser.screencastTab === tab.id) browser.screencastTab = null;
    });
  }

  function stopScreencast(browser) {
    const tab = browser.tabs.get(browser.screencastTab);
    browser.screencastTab = null;
    if (tab) void tab.cdp.send("Page.stopScreencast").catch(noop);
  }

  /** Which tab the frames show (and the owner's input goes to). */
  function viewTab(entry, browser, tabId) {
    if (!browser.tabs.has(tabId) || browser.viewing === tabId) return;
    browser.viewing = tabId;
    entry.frame = null;
    if (browser.screencastTab) {
      stopScreencast(browser);
      startScreencast(entry, browser);
    }
  }

  function onFrame(entry, browser, tab, { data, sessionId, metadata }) {
    // A tab no longer shown gets no ack, so it sends no more.
    if (browser.screencastTab !== tab.id) return;
    const jpeg = Buffer.from(data, "base64");
    const size = jpegSize(jpeg) ?? { width: Math.round(metadata?.deviceWidth ?? 0), height: Math.round(metadata?.deviceHeight ?? 0) };
    entry.frame = { seq: ++entry.frameSeq, jpeg, width: size.width, height: size.height };
    for (const waiter of entry.waiters ?? []) waiter(entry.frame);
    entry.waiters = [];
    // Only the latest frame is kept; the next comes no sooner than FRAME_INTERVAL_MS after this one.
    const wait = Math.max(0, FRAME_INTERVAL_MS - (Date.now() - (browser.lastAckAt ?? 0)));
    setTimeout(() => {
      browser.lastAckAt = Date.now();
      if (browser.screencastTab === tab.id) void tab.cdp.send("Page.screencastFrameAck", { sessionId }).catch(noop);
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
      // A gated new tab opens again as a second tab (an internal replay, not a Bot tool).
      const replay = gated.kind === "navigate" ? (gated.newTab ? { tool: "open_tab", args: { url: gated.url } } : { tool: "preview_navigate", args: { url: gated.url } }) : { tool, args };
      const summary = gated.kind === "navigate" ? navigateSummary(gated.site, gated.url) : sendSummary(gated);
      return gate(entry, ctx, { kind: gated.kind === "navigate" ? "navigate" : "send", summary, site: gated.site, method: gated.method, url: gated.url, scope: gated.scope, replay });
    }
    if (failure) throw failure;
    if (act.notes.length > 0 && value && typeof value.text === "string") value.text = `${value.text}\n${act.notes.join("\n")}`;
    return value;
  }

  /** A needs_approval answer: the token, the host's summary, and the sentence the Bot reads. */
  function gate(entry, ctx, { kind, summary, site, method, url, scope, replay }) {
    const issued = gates.issue({ botId: entry.botId, ctx, kind, summary, site, method, url, scope, act: replay });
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
        const sessionGrant = !checked.blank && gates.granted(botId, ctx, checked.site);
        const byRule = !checked.blank && !sessionGrant && !gates.grantedOnce(botId, ctx, checked.site) && ruled(botId, checked.site);
        if (!checked.blank && !sessionGrant && !byRule && !gates.grantedOnce(botId, ctx, checked.site)) {
          return gate(entry, ctx, { kind: "navigate", summary: navigateSummary(checked.site, checked.url), site: checked.site, method: "GET", url: checked.url, scope: "session", replay: { tool: name, args: { url: checked.url, ...(args.readiness ? { readiness: args.readiness } : {}) } } });
        }
        const browser = await ensureBrowser(entry);
        const waitUntil = args.readiness === "none" ? "commit" : args.readiness === "domContentLoaded" ? "domcontentloaded" : "load";
        const result = await runAct(entry, ctx, name, args, async (act) => {
          try {
            await browser.page.goto(checked.url, { waitUntil, timeout: DEFAULT_TIMEOUT_MS });
          } catch (error) {
            // An address that is a file: the browser downloads it and stays on its page.
            if (!/Download is starting/i.test(String(error?.message ?? ""))) throw error;
            // Its download event may come just after the navigation gave up.
            for (let waited = 0; act.downloadName === undefined && waited < 3000; waited += 50) await sleep(50);
            const name = act.downloadName;
            if (name !== undefined) act.notes = act.notes.filter((note) => note !== downloadNote(name));
            return { downloaded: true, text: `The page downloaded ${name ?? "a file"} and stayed on ${browser.page.url()}; the owner can save it to your folder.` };
          }
          entry.title = await browser.page.title().catch(() => "");
          return { text: `Opened ${browser.page.url()}${entry.title ? ` (${entry.title})` : ""}.` };
        });
        // A file's address opened nothing: its step is the download's own.
        if (!result.gated && !result.downloaded) {
          if (byRule) audit(entry, { tool: name, site: pageSite(browser), decision: "granted", by: "owner", callId: ctx.callId, text: `Opened ${browser.page.url()} (allowed for this site)` });
          else audit(entry, { tool: name, site: pageSite(browser), decision: sessionGrant ? "granted" : "free", callId: ctx.callId, text: `Opened ${browser.page.url()}` });
        }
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
            return gate(entry, ctx, { kind: "click", summary: clickSummary(pageSite(browser) || "this page", what, hit.why), site: pageSite(browser), method: "CLICK", url: page.url(), scope: "once", replay: { tool: name, args, force: true } });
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
          if (inFrame && !force) return gate(entry, ctx, { kind: "click", summary: clickSummary(pageSite(browser) || "this page", `at ${Math.round(point.x)},${Math.round(point.y)}`, "It is inside another site's frame."), site: pageSite(browser), method: "CLICK", url: page.url(), scope: "once", replay: { tool: name, args, force: true } });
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
      case "open_tab": {
        // Only a replay reaches this (preview_confirm of a gated new tab): never a Bot tool.
        const checked = classifyUrl(String(args.url ?? ""));
        if (!checked.ok || checked.blank) throw new HostError("refused", checked.why ?? "That tab can't be opened.");
        const browser = await ensureBrowser(entry);
        if (extraTabs(browser) >= MAX_EXTRA_TABS) throw new HostError("refused", `This browser already has ${MAX_EXTRA_TABS} other tabs open; the owner can close some.`);
        let opened = null;
        const result = await runAct(entry, ctx, name, args, async () => {
          opened = await browser.context.newPage();
          try {
            await opened.goto(checked.url, { waitUntil: "domcontentloaded", timeout: DEFAULT_TIMEOUT_MS });
          } catch (error) {
            if (!/Download is starting/i.test(String(error?.message ?? ""))) throw error;
          }
          return { text: `The page opened a new tab (${opened.url()}); the owner can see it. You keep this tab.` };
        });
        if (!result.gated) audit(entry, { tool: name, site: checked.site, decision: "granted", by: "owner", callId: ctx.callId, text: `Opened a new tab: ${opened?.url() ?? checked.url}` });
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

  /** One socket request: `{ ok, result }` or `{ ok: false, error }`. */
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
    // Owner input goes to the tab the frames show.
    const viewed = browser.tabs.get(browser.viewing) ?? browser.tabs.get(browser.mainFrameId);
    const cdp = viewed.cdp;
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
      case "closeTab": {
        const tab = browser.tabs.get(input.tabId);
        if (!tab) throw new HostError("not_found", "That tab is gone.", { status: 404 });
        if (tab.bot) throw new HostError("refused", "The Bot's own tab stays open.", { status: 409 });
        closeTarget(browser, tab.id);
        removeTab(entry, browser, tab);
        audit(entry, { tool: "close_tab", site: siteOf(tab.page.url()), decision: "free", by: "owner", text: "You closed a tab." });
        return;
      }
      case "dialog": {
        const dialog = entry.dialog;
        entry.dialog = null;
        if (!dialog) return;
        if (input.accept === true) await dialog.accept(typeof input.promptText === "string" ? input.promptText.slice(0, 10_000) : undefined).catch(noop);
        else await dialog.dismiss().catch(noop);
        return;
      }
      case "navigate": {
        // The owner's own browsing: no gate, but never this computer, its network or another scheme.
        const checked = classifyUrl(normalizeUrl(typeof input.url === "string" ? input.url.slice(0, 2048) : ""));
        if (!checked.ok) throw new HostError("refused", checked.why, { status: 409 });
        const page = viewed.page;
        audit(entry, { tool: "owner_navigate", site: checked.site, decision: "free", by: "owner", text: `You opened ${checked.url}` });
        await ownerGo(() => page.goto(checked.url, { waitUntil: "commit", timeout: DEFAULT_TIMEOUT_MS }));
        return;
      }
      case "back":
        await ownerGo(() => viewed.page.goBack({ waitUntil: "commit", timeout: DEFAULT_TIMEOUT_MS }));
        return;
      case "forward":
        await ownerGo(() => viewed.page.goForward({ waitUntil: "commit", timeout: DEFAULT_TIMEOUT_MS }));
        return;
      case "reload":
        await ownerGo(() => viewed.page.reload({ waitUntil: "commit", timeout: DEFAULT_TIMEOUT_MS }));
        return;
      default:
        throw new HostError("bad_args", "That isn't a browser input.");
    }
  }

  /**
   * An owner's navigation: its failure (a name that doesn't resolve, a refused address) is theirs to
   * read. Chrome refuses a navigation sent while the tab is between pages (just after a cross-site
   * address committed, the tab's old page is no longer active and its new one not yet: "Not
   * attached to an active page"; seen as Reload just after Go); it did nothing, so it is sent again
   * once the new page is active.
   */
  async function ownerGo(run) {
    for (let waited = 0; ; waited += SWAP_RETRY_MS) {
      try {
        await run();
        return;
      } catch (error) {
        if (betweenPages(error) && waited < SWAP_WAIT_MS) {
          await sleep(SWAP_RETRY_MS);
          continue;
        }
        throw new HostError("browser_failed", friendlyError(error), { status: 502 });
      }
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
      downloads: downloadsOf(entry).list(50),
      // Not running: whether it could start at all (the provider's readiness; a stub has none).
      unready: browser ? null : (browsers.readiness?.() ?? null),
      tabs: browser ? [...browser.tabs.values()].map((tab) => ({ id: tab.id, url: tab.page.url(), site: siteOf(tab.page.url()) || null, title: (tab.bot ? entry.title : tab.title) || null, bot: tab.bot, viewing: tab.id === browser.viewing })) : [],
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
    downloadsOf(entry).wipe();
    privateDir(entry.cp.downloads);
  }

  // -------------------------------------------------------------- the API

  return {
    /** "Install the browser" (provider.mjs installBrowser): the install's state, or null when this provider installs nothing. */
    installBrowser: () => browsers.installBrowser?.() ?? null,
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
          // What the owner typed into a secret field is emptied while they still hold the browser,
          // so the Bot's next snapshot never reads it (sec-beta P2-7).
          for (const tab of entry.browser?.tabs.values() ?? []) await clearSecretFields(tab.page, secretField).catch(noop);
          entry.controller = "agent";
          if (entry.dialog) {
            void entry.dialog.dismiss().catch(noop);
            entry.dialog = null;
          }
          audit(entry, { tool: "give_back", site: entry.browser ? pageSite(entry.browser) : "", decision: "free", by: "owner", text: "You gave it back." });
        }
        return { controller: statusOf(botId).controller };
      }
      if (input.type === "closeBrowser") {
        // The owner closes it (the panel's ×), holding it or not: as the idle stop does; the Bot's next
        // call opens it again. What they typed into a secret field goes with the page.
        await serial(entry, async () => {
          if (!entry.browser) return;
          await stopBrowser(entry, "closed by the owner");
          audit(entry, { tool: "close_browser", site: "", decision: "free", by: "owner", text: "You closed the browser." });
        });
        entry.controller = "agent";
        return { controller: statusOf(botId).controller };
      }
      if (input.type === "viewTab") {
        // Which tab the frames show: any time (the `computer` scope), holding it or not.
        if (!entry.browser) throw new HostError("not_running", "The Bot's browser isn't open.", { status: 409 });
        if (!entry.browser.tabs.has(input.tabId)) throw new HostError("not_found", "That tab is gone.", { status: 404 });
        viewTab(entry, entry.browser, input.tabId);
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
    /**
     * What a waiting approval asks (the rule card's check; never spends it): `{ site, kind:
     * "navigate"|"send"|"click", method, url, summary }`, or null for a token this Bot's browser
     * didn't issue, or one used or expired.
     */
    tokenInfo(botId, token) {
      return gates.info(botId, token);
    },
    /**
     * Copies a finished download into the Bot folder's `downloads/` (`folder`: the Bot's folder,
     * from the API's own check): `{ saved: "downloads/<name>" }`. A HostError with a status
     * otherwise (404 no such download, 409 not finished or the place refused).
     */
    async saveDownload(botId, id, { folder }) {
      const entry = entryOf(botId);
      const row = downloadsOf(entry).get(id);
      if (!row) throw new HostError("not_found", "There is no such download.", { status: 404 });
      if (row.state !== "done") throw new HostError("not_done", "That download didn't finish, so there is nothing to save.", { status: 409 });
      try {
        const saved = saveDownloadTo({ source: downloadsOf(entry).fileOf(row.id), name: row.name, folder });
        downloadsOf(entry).markSaved(row.id, saved);
        audit(entry, { tool: "save_download", site: row.site, decision: "free", by: "owner", text: `You saved ${row.name} to the Bot's folder as ${saved}.` });
        return { saved };
      } catch (error) {
        if (error instanceof SaveRefused) throw new HostError(error.code, error.message, { status: error.status });
        throw error;
      }
    },
    /** Deletes a download (canceling it first while it still comes): `{ ok: true }`; 404 for none. */
    async deleteDownload(botId, id) {
      const entry = entryOf(botId);
      const row = downloadsOf(entry).get(id);
      if (!row) throw new HostError("not_found", "There is no such download.", { status: 404 });
      if (row.state === "in_progress") await entry.browser?.browserSession?.send("Browser.cancelDownload", { guid: row.id }).catch(noop);
      downloadsOf(entry).remove(row.id);
      audit(entry, { tool: "delete_download", site: row.site, decision: "free", by: "owner", text: `You deleted the download ${row.name}.` });
      return { ok: true };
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

/** What the Bot reads when a page it acted on downloaded a file. */
const downloadNote = (name) => `The page downloaded ${name}; the owner can save it to your folder.`;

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
