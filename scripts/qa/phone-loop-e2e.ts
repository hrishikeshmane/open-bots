#!/usr/bin/env node
// Phone loop phase 1 end to end (docs/hld/phone-loop.md; Fable r1 phasing), on a PRIVATE
// throwaway stack (this checkout's launcher, a scratch state dir, the server on --t3-port, its
// launcher API on --control-port, this checkout's built web app on --web-port with the service
// worker on), never the shared :4773 and never 3773/3774. Pushes go to a SIMULATED push service on
// loopback (OPEN_BOTS_WEBPUSH_TEST_SERVICE, honoured by a dev launcher only): it checks each push's
// VAPID token, decrypts it with the stub browser's key, and the script hands the plaintext to the
// page's service worker over the DevTools protocol (ServiceWorker.deliverPushMessage). The fake
// agent answers; no model call, no real push service, no real ntfy.
//
// Headless Chrome denies notifications outright (no permission can be granted), so two things are
// stubbed from outside the app: the page's Notification permission (granted) and, inside the
// running worker, `registration.showNotification` (it records what would be shown). The browser's
// PushManager is stubbed too (its subscribe would go to a real push service). A notification click
// is dispatched to the worker's own handler, which then drives the page as a real click would.
//
//   npm run build   (or: node scripts/ws.mjs build @open-bots/bot-web)
//   node scripts/qa/phone-loop-e2e.ts [--t3-port 4841 --control-port 4842 --web-port 5241] [--shots DIR] [--keep]
//   (--shots: a folder of its own, e.g. ~/opne-bots-dev/qa/phone-loop; never the repo's docs/)
//
// Checks (each printed ok/FAIL; exit 1 on any failure; the stack and its state are removed at the end):
//   PWA     /openbots.json flag and build id; manifest and icons; the worker installs, precaches the
//           shell and nothing of another origin; the page is controlled;
//   push    Settings › This device subscribes (stub PushManager, real launcher routes), offers reply
//           ready, lists the device; a test push; `/script approval` → one encrypted needs-you push
//           (VAPID verified, TTL/Urgency/Topic, the fixed vocabulary, no arguments) → the worker shows
//           it → opening it lands on the card, ringed; the badge counts it; Allow once → the title
//           clears; reply ready on a run you didn't watch → "<Bot> replied"; a card answered
//           elsewhere opens as "Answered already"; Remove stops the device's pushes;
//   offline this device offline → "This device is offline"; the launcher stopped → the saved app
//           opens and says OpenBots isn't running, with "<Bot> is waiting…" after a push;
//   phase 2 presence (no bearer, no Origin or a foreign one refused); a card that appears while its
//           chat is watched, with input after it (attention), pushes nothing, ever; a focused tab
//           idle past the limit, or a minimised one, holds back nothing; unwatched, needs-you then
//           "<Bot> is still waiting for you" twice (short dev delays) and no third; a card seen
//           (input) after its push gets no reminder; a card that waited a minute says "Waiting since …";
//   update  a new worker waits with "Update ready", Reload switches to it;
//   kill    --no-service-worker: the worker removes itself and every OpenBots cache.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { decryptWebPush, verifyVapidJwt } from "../../apps/openbots/src/notify/webpush.mjs";
import { launchChrome } from "./cdp.mjs";
import { pastMidnight } from "./midnight.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4841" },
    "control-port": { type: "string", default: "4842" },
    "web-port": { type: "string", default: "5241" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared stack)`);
}
// Shots go to a folder of their own (e.g. ~/opne-bots-dev/qa/phone-loop), never into the repo's docs:
// this dev stack's shots carry the host's name and dev commands. The docs' shots come from
// scripts/qa/readme-shots.ts.
const shots = values.shots ? path.resolve(values.shots) : null;
const docsDir = path.join(repo, "docs");
if (shots && (shots === docsDir || shots.startsWith(`${docsDir}${path.sep}`))) {
  throw new Error(`--shots ${shots} is inside the repo's docs/: pick a folder of its own, e.g. ~/opne-bots-dev/qa/phone-loop (docs shots come from scripts/qa/readme-shots.ts)`);
}
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "sw.js"))) throw new Error("no built web app with a service worker in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-phone-loop-e2e-")));
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
/** The page's console errors so far (set once the page is open): each new one is noted under the check it came before. */
let pageErrors: ReadonlyArray<string> = [];
let pageErrorsSeen = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  for (; pageErrorsSeen < pageErrors.length; pageErrorsSeen += 1) say(`     page error before this check: ${pageErrors[pageErrorsSeen]}`);
  say(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)?.slice(0, 600)}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}
async function until<A>(label: string, read: () => Promise<A> | A, ok: (value: A) => boolean, timeoutMs = 20_000): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  let last: A = await read();
  while (!ok(last) && Date.now() < deadline) {
    await sleep(250);
    last = await read();
  }
  if (!ok(last)) throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)?.slice(0, 300)})`);
  return last;
}

// ---- the simulated push service -----------------------------------------------------------------
const device = crypto.createECDH("prime256v1");
device.generateKeys();
const deviceAuth = crypto.randomBytes(16);
const deviceKeys = { p256dh: device.getPublicKey().toString("base64url"), auth: deviceAuth.toString("base64url") };
interface Received {
  readonly headers: http.IncomingHttpHeaders;
  readonly url: string;
  readonly jwtOk: boolean;
  readonly audience: string | null;
  readonly payload: Record<string, unknown> | null;
  readonly plaintext: string;
}
const received: Array<Received> = [];
const service = http.createServer((request, response) => {
  const chunks: Array<Buffer> = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const body = Buffer.concat(chunks);
    const auth = /^vapid t=([^,]+), k=(\S+)$/.exec(String(request.headers.authorization ?? ""));
    let plaintext = "";
    let payload: Record<string, unknown> | null = null;
    try {
      plaintext = decryptWebPush(body, { privateKey: device.getPrivateKey(), auth: deviceAuth }).plaintext.toString("utf8");
      payload = JSON.parse(plaintext) as Record<string, unknown>;
    } catch {
      payload = null;
    }
    const audience = auth ? ((JSON.parse(Buffer.from(auth[1]!.split(".")[1]!, "base64url").toString("utf8")) as { aud?: string }).aud ?? null) : null;
    received.push({ headers: request.headers, url: request.url ?? "", jwtOk: auth !== null && verifyVapidJwt(auth[1], auth[2]), audience, payload, plaintext });
    response.writeHead(201);
    response.end();
  });
});
await new Promise<void>((resolve) => service.listen(0, "127.0.0.1", resolve));
const serviceOrigin = `http://127.0.0.1:${(service.address() as { port: number }).port}`;
const ENDPOINT = `${serviceOrigin}/push/e2e-device`;

// ---- the private stack --------------------------------------------------------------------------
const REMINDER_1_MS = 15_000;
const REMINDER_2_MS = 30_000;
/** The launcher's presence idle limit for this run (a dev launcher only), instead of 2 minutes. */
const IDLE_LIMIT_MS = 10_000;
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  OPEN_BOTS_WEBPUSH_TEST_SERVICE: serviceOrigin,
  // Reminders 15 s and 30 s after a card arrives, and a 10 s idle limit (dev launchers only),
  // instead of 15 min, 2 h and 2 min.
  OPEN_BOTS_DEV_REMINDER_DELAYS_MS: `${REMINDER_1_MS},${REMINDER_2_MS}`,
  OPEN_BOTS_DEV_PRESENCE_IDLE_MS: String(IDLE_LIMIT_MS),
};
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const startArgs = (...extra: Array<string>) => ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot, ...extra];
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });

if (shots) fs.mkdirSync(shots, { recursive: true });
const chrome = await launchChrome();
let stackUp = false;

/** The stub browser side of Web Push: PushManager answers with our endpoint and key (subscribe goes nowhere real). */
const STUB = `(() => {
  const KEY = ${JSON.stringify(deviceKeys)};
  const ENDPOINT = ${JSON.stringify(ENDPOINT)};
  const toBytes = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(s.length / 4) * 4, "=")), (c) => c.charCodeAt(0));
  const toB64 = (buffer) => btoa(String.fromCharCode(...new Uint8Array(buffer))).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  const make = (serverKey) => ({
    endpoint: ENDPOINT,
    expirationTime: null,
    options: { applicationServerKey: toBytes(serverKey).buffer, userVisibleOnly: true },
    getKey: (name) => toBytes(KEY[name]).buffer,
    toJSON: () => ({ endpoint: ENDPOINT, expirationTime: null, keys: KEY }),
    unsubscribe: async () => { localStorage.removeItem("e2e:push-key"); return true; },
  });
  try {
    Object.defineProperty(Notification, "permission", { get: () => "granted", configurable: true });
    Notification.requestPermission = async () => "granted";
  } catch {}
  if (typeof PushManager === "undefined") return;
  PushManager.prototype.subscribe = async function (options) {
    const key = options.applicationServerKey;
    const bytes = key instanceof Uint8Array ? key : new Uint8Array(key);
    const b64 = toB64(bytes);
    localStorage.setItem("e2e:push-key", b64);
    return make(b64);
  };
  PushManager.prototype.getSubscription = async function () {
    const b64 = localStorage.getItem("e2e:push-key");
    return b64 ? make(b64) : null;
  };
})();`;

const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch}); simulated push service ${serviceOrigin}`);
  openbots("start", ...startArgs("--service-worker"));
  stackUp = true;
  const token = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token });
  // This run sends far more pushes about one Bot than the default 6 an hour allows.
  const raised = await control.saveNotifications({ maxPerBotPerHour: 60 });
  if (!raised.ok) throw new Error(`could not raise the hourly limit: ${raised.error}`);

  // A Bot on the fake agent: a folder in the launcher's Bot root, its bot.json, a pinned Supervised home thread.
  const slug = "chief-of-staff";
  const workspaceRoot = path.join(scratch, "projects", slug);
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Phone loop QA.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: "Chief of Staff" }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  say(`Bot ${slug}: project ${projectId}, home thread ${threadId}`);

  // ---- PWA: the flag, the manifest, the worker --------------------------------------------------
  const config = (await (await fetch(`${web}/openbots.json`)).json()) as { serviceWorker?: boolean; buildId?: string };
  check("/openbots.json: the launcher lets the worker register, with the build id", config.serviceWorker === true && typeof config.buildId === "string", config);
  const manifest = (await (await fetch(`${web}/manifest.webmanifest`)).json()) as { name: string; display: string; icons: Array<{ src: string; purpose: string }> };
  const icons = await Promise.all(manifest.icons.map(async (icon) => (await fetch(`${web}${icon.src}`)).headers.get("content-type")));
  check("manifest: OpenBots, standalone, any and maskable PNG icons", manifest.name === "OpenBots" && manifest.display === "standalone" && manifest.icons.some((icon) => icon.purpose === "maskable") && icons.every((type) => type === "image/png"), { manifest, icons });

  await chrome.send("Browser.grantPermissions", { origin: web, permissions: ["notifications"] });
  const page = await chrome.newPage({ width: 1440, height: 900 });
  pageErrors = page.consoleErrors;
  // A headless page has no window focus: emulate it, as a tab you look at has (presence counts focus).
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source: STUB });
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await page.goto(pairLink);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await until("the worker is active", () => page.evaluate("navigator.serviceWorker.ready.then((r) => r.active?.state ?? null)"), (state) => state === "activated", 30_000);
  await page.goto(`${web}/`);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  const controlled = await page.evaluate("!!navigator.serviceWorker.controller");
  check("the worker controls the page after a reload", controlled === true);
  const caches = (await page.evaluate(`(async () => {
    const out = {};
    for (const key of await caches.keys()) out[key] = (await (await caches.open(key)).keys()).map((r) => r.url);
    return out;
  })()`)) as Record<string, Array<string>>;
  const shell = caches[`openbots-shell-${config.buildId}`] ?? [];
  const precacheCount = (JSON.parse(fs.readFileSync(path.join(webRoot, "openbots-build.json"), "utf8")) as { precache: number }).precache;
  check("the shell is precached for this build (index.html and every listed file)", shell.length === precacheCount && shell.includes(`${web}/index.html`), { count: shell.length, precacheCount });
  const foreign = Object.values(caches).flat().filter((url) => !url.startsWith(`${web}/`));
  check("no cache holds anything of another origin (the server's or the launcher's)", foreign.length === 0, foreign);
  const installability = (await page.send("Page.getInstallabilityErrors").catch(() => ({ installabilityErrors: [{ errorId: "cdp-unavailable" }] }))) as { installabilityErrors: Array<{ errorId: string }> };
  const manifestErrors = installability.installabilityErrors.filter((error) => /manifest|icon|start-url|display|service-worker|no-matching/.test(error.errorId));
  check("Chrome reports no manifest or worker installability errors", manifestErrors.length === 0, installability.installabilityErrors);

  // ---- This device: subscribe, reply ready, the device list, a test ------------------------------
  await page.goto(`${web}/settings#this-device`);
  await page.waitFor("[data-testid=device-push]", { timeout: 20_000 });
  await page.click("[data-testid=device-push]");
  await page.waitFor("[data-testid=device-reply-offer]");
  check("turning pushes on offers reply ready (off by default)", (await control.notifications()).ok && (await control.notifications().then((r) => (r.ok ? r.value.config.events.replyReady : null))) === false);
  if (shots) {
    for (const [width, height, name] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(500);
        await page.evaluate(`document.querySelector("[data-testid=settings-this-device]")?.scrollIntoView({ block: "start" })`);
        await sleep(300);
        await page.screenshot(path.join(shots, `this-device-${name}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  }
  await page.click("[data-testid=device-reply-yes]");
  const afterYes = await until("reply ready saved", () => control.notifications(), (result) => result.ok && result.value.config.events.replyReady === true);
  const listed = afterYes.ok ? (afterYes.value.webPush?.subscriptions ?? []) : [];
  check("the launcher lists this browser (no endpoint or keys in the answer)", listed.length === 1 && !JSON.stringify(afterYes).includes("/push/e2e-device") && !JSON.stringify(afterYes).includes(deviceKeys.auth), listed);
  // The push list's rows (Manage devices' rows share the test id); "This device" comes once the
  // launcher's answer says which subscription is this browser's, after the row itself.
  const pushRows = () => page.evaluate(`[...document.querySelectorAll("[data-testid=device-list] [data-testid=device-row]")].map((row) => row.textContent ?? "")`) as Promise<Array<string>>;
  const rowsSeen = await until("This device in the push list", pushRows, (rows) => rows.some((text) => text.includes("This device")), 10_000).catch(() => pushRows());
  check("Settings lists the device as This device", rowsSeen.some((text) => text.includes("This device")), rowsSeen);
  await page.click("[data-testid=device-test]");
  const test = await until("the test push", () => received.filter((push) => push.payload?.kind === "test"), (list) => list.length === 1);
  check("a test push reaches the simulated push service, VAPID-signed for its origin, and decrypts", test[0]!.jwtOk && test[0]!.audience === serviceOrigin && test[0]!.payload?.title === "OpenBots", test[0]);

  // The running worker: its registration id (push delivery) and a session inside it.
  await page.send("ServiceWorker.enable");
  const registrationId = (
    await until(
      "the worker's registration id",
      () => page.events.filter((message) => message.method === "ServiceWorker.workerRegistrationUpdated").flatMap((message) => (message.params as { registrations: Array<{ registrationId: string; scopeURL: string; isDeleted: boolean }> }).registrations),
      (list) => list.some((entry) => entry.scopeURL === `${web}/` && !entry.isDeleted),
    )
  ).filter((entry) => entry.scopeURL === `${web}/` && !entry.isDeleted).at(-1)!.registrationId;
  /** Every DevTools session this run opened on a worker (detached before the update below). */
  const workerSessions: Array<string> = [];
  const workerSession = async () => {
    const { targetInfos } = (await chrome.send("Target.getTargets")) as { targetInfos: Array<{ targetId: string; type: string; url: string; attached: boolean }> };
    const target = targetInfos.filter((info) => info.type === "service_worker" && info.url === `${web}/sw.js`).at(-1);
    if (!target) throw new Error("no running service worker target");
    const session = await chrome.attach(target.targetId);
    workerSessions.push(session.sessionId);
    await session.evaluate(`(() => {
      if (self.__e2e) return true;
      self.__e2e = { shown: [], badges: [] };
      self.registration.showNotification = (title, options) => { self.__e2e.shown.push({ title, ...options }); return Promise.resolve(); };
      self.navigator.setAppBadge = (count) => { self.__e2e.badges.push(count); return Promise.resolve(); };
      self.navigator.clearAppBadge = () => { self.__e2e.badges.push(0); return Promise.resolve(); };
      return true;
    })()`);
    return session;
  };
  let worker = await workerSession();
  const deliver = async (push: Received) => {
    worker = await workerSession();
    await page.send("ServiceWorker.deliverPushMessage", { origin: web, registrationId, data: push.plaintext });
  };
  const notifications = () => worker.evaluate("self.__e2e.shown") as Promise<Array<{ title: string; body: string; tag: string; data: { path: string; name: string | null } }>>;
  const badges = () => worker.evaluate("self.__e2e.badges") as Promise<Array<number>>;
  /** The worker's own notificationclick handler, on a notification it showed. */
  const clickNotification = (data: unknown) =>
    worker.evaluate(`(() => {
      const event = new Event("notificationclick");
      const waits = [];
      Object.defineProperty(event, "notification", { value: { data: ${JSON.stringify(data)}, close() {} } });
      Object.defineProperty(event, "waitUntil", { value: (promise) => waits.push(promise) });
      self.dispatchEvent(event);
      return Promise.all(waits).then(() => true);
    })()`);

  // ---- needs you: the push, the worker's notification, the card --------------------------------
  await page.goto(`${web}/`);
  await page.waitFor("[data-testid=app-shell]");
  const before = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  const needs = await until("a needs-you push", () => received.slice(before).filter((push) => push.payload?.kind === "needs-you"), (list) => list.length >= 1, 30_000);
  const push = needs[0]!;
  const card = /\?card=([^&]+)$/.exec(String(push.payload?.path ?? ""))?.[1] ?? "";
  check("needs-you: one encrypted push in the fixed words, opening the chat at the card", push.payload?.title === "Chief of Staff needs you" && String(push.payload?.path).startsWith(`/bots/${slug}?card=`) && card !== "", push.payload);
  check("needs-you: urgent, a 12 h TTL, one Topic per Bot", push.headers.urgency === "high" && push.headers.ttl === String(12 * 3600) && /^b-[0-9a-f]{12}$/.test(String(push.headers.topic)), push.headers);
  check("needs-you: never the command or its arguments", !/rm -rf|exports|\/tmp/.test(push.plaintext), push.plaintext);
  await sleep(2500);
  check("no second push for the same request", received.slice(before).filter((entry) => entry.payload?.kind === "needs-you").length === 1);
  // The title names the page in front (fix-shell-truth Q-14, features/pwa/badge.ts `pageTitle`): here the Bot's chat.
  const titleWithCard = await until("the title counts it", () => page.evaluate("document.title"), (title) => title === "(1) Chief of Staff · OpenBots");
  check("the tab title counts the Bot that needs you", titleWithCard === "(1) Chief of Staff · OpenBots", titleWithCard);
  await deliver(push);
  const shown = await until("the worker shows it", () => notifications(), (list) => list.some((entry) => entry.tag === `bot:${slug}`));
  const note = shown.find((entry) => entry.tag === `bot:${slug}`)!;
  check("the worker shows the notification with the checked path", note.title === "Chief of Staff needs you" && note.data.path === push.payload?.path, note);
  check("the worker sets the app badge from the push", (await badges()).includes(1), await badges());
  // Opening it while the app is open: the worker's click handler posts the path; the app navigates in place.
  await clickNotification(note.data);
  await until("the chat at the card", () => page.evaluate("location.pathname"), (pathname) => pathname === `/bots/${slug}`);
  const ringed = await until("the card is ringed", () => page.evaluate(`!!document.querySelector('[data-row-key="request:${decodeURIComponent(card)}"] [data-attention], [data-row-key="request:${decodeURIComponent(card)}"][data-attention]')`), (value) => value === true, 15_000).catch(() => false);
  check("opening the notification lands on the card and rings it", ringed === true);
  if (shots) await page.screenshot(path.join(shots, "card-linked-1440-light.png"));
  // Allow once on this card, then on the script's next one (`/script approval` asks twice), until none waits.
  for (let answered = 0; answered < 4; answered += 1) {
    const clicked = await page.evaluate(`(() => { const b = [...document.querySelectorAll('[data-row-key^="request:"] button')].find((button) => /Allow once/.test(button.textContent) && !button.disabled); b?.click(); return !!b; })()`);
    if (!clicked) break;
    await sleep(1500);
  }
  const cleared = await until("the title clears", () => page.evaluate("document.title"), (title) => title === "Chief of Staff · OpenBots", 20_000).catch(() => null);
  check("answered: the title clears (no count, still the Bot's chat)", cleared === "Chief of Staff · OpenBots", cleared);
  await until("the run ends", () => withT3Script(t3(), (client) => client.threadChat(threadId)), (chat) => chat.runs.every((run) => run.status !== "running" && run.status !== "waiting" && run.status !== "queued"), 30_000);

  // ---- reply ready: a run you didn't watch ----------------------------------------------------
  await page.goto(`${web}/settings#notifications`);
  await page.waitFor("[data-testid=settings-push]");
  const beforeReply = received.length;
  await sleep(1500);
  await withT3Script(t3(), (client) => client.send(threadId, "hello from the phone loop"));
  const replied = await until("a reply-ready push", () => received.slice(beforeReply).filter((entry) => entry.payload?.kind === "replied"), (list) => list.length === 1, 30_000);
  check("reply ready: '<Bot> replied', never the reply, a short TTL", replied[0]!.payload?.title === "Chief of Staff replied" && !replied[0]!.plaintext.includes("hello from the phone loop") && replied[0]!.headers.ttl === "3600", replied[0]!.payload);

  // ---- a card answered elsewhere ----------------------------------------------------------------
  const beforeStale = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  const stale = await until("another needs-you push", () => received.slice(beforeStale).filter((entry) => entry.payload?.kind === "needs-you"), (list) => list.length === 1, 30_000);
  const staleCard = decodeURIComponent(/\?card=([^&]+)$/.exec(String(stale[0]!.payload?.path))?.[1] ?? "");
  await withT3Script(t3(), (client) => client.respond(threadId, staleCard, "accept"));
  await sleep(1500);
  await deliver(stale[0]!);
  const staleNote = await until("shown", () => notifications(), (list) => list.length >= 2);
  await clickNotification(staleNote.at(-1)!.data);
  const closedText = await until("the closed-card notice", () => page.evaluate(`${q("[data-testid=card-link-closed]")}?.textContent ?? null`), (text) => text !== null, 20_000).catch(() => null);
  check("a notification for a card answered elsewhere opens as closed, with no actionable card", typeof closedText === "string" && /Answered already/.test(closedText), closedText);
  // The script's second card: declined from here, so the run ends.
  const left = await withT3Script(t3(), (client) => client.threadChat(threadId));
  for (const approval of left.pending.approvals) await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline"));
  if (shots) {
    for (const dark of [false, true]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      await sleep(600);
      await page.screenshot(path.join(shots, `card-closed-390-${dark ? "dark" : "light"}.png`));
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  }

  // ---- phase 2: presence and reminders ------------------------------------------------------------
  const declineAll = async () => {
    for (let round = 0; round < 4; round += 1) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
      if (chat.pending.approvals.length === 0 && !chat.runs.some((run) => run.status === "running" || run.status === "waiting")) return;
      for (const approval of chat.pending.approvals) await withT3Script(t3(), (client) => client.respond(threadId, approval.requestId, "decline"));
      await sleep(1500);
    }
  };
  await declineAll();
  // Only an authenticated browser tab may say what it watches.
  const presenceBody = JSON.stringify({ clientId: "e2e-script-0001", view: { kind: "bot", slug }, visible: true, focused: true, idleMs: 0 });
  const presenceAt = `http://127.0.0.1:${values["control-port"]}/v1/presence`;
  const noBearer = await fetch(presenceAt, { method: "PUT", headers: { origin: web, "content-type": "application/json" }, body: presenceBody });
  const noOrigin = await fetch(presenceAt, { method: "PUT", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: presenceBody });
  const foreignOrigin = await fetch(presenceAt, { method: "PUT", headers: { authorization: `Bearer ${token}`, origin: "https://evil.example", "content-type": "application/json" }, body: presenceBody });
  check("presence: refused without the bearer (401), from a script without an Origin (403), from a foreign Origin (403)", noBearer.status === 401 && noOrigin.status === 403 && foreignOrigin.status === 403, [noBearer.status, noOrigin.status, foreignOrigin.status]);

  // A key the user presses (Shift: harmless anywhere): input the tab reports as attention.
  const press = async () => {
    await page.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Shift", code: "ShiftLeft", windowsVirtualKeyCode: 16 });
  };
  const cardOnScreen = () =>
    until("a card on screen", () => page.evaluate(`[...document.querySelectorAll('[data-row-key^="request:"] button')].some((button) => /Allow once/.test(button.textContent) && !button.disabled)`), (value) => value === true, 20_000);
  const cardKinds = (list: ReadonlyArray<Received>) => list.map((entry) => entry.payload?.kind).filter((kind) => kind === "needs-you" || kind === "reminder");

  // The card made here is read as "Waiting since 9:17 PM" below: one day's.
  await pastMidnight(4 * 60_000);
  // Watching the chat, with input after the card arrives: no push, and no reminder ever.
  await page.goto(`${web}/bots/${slug}`);
  await page.waitFor("[data-testid=app-shell]");
  await sleep(6000);
  await press();
  const beforeWatched = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  await cardOnScreen();
  await sleep(5500);
  await press();
  await sleep(REMINDER_2_MS + 8000);
  const whileWatched = cardKinds(received.slice(beforeWatched));
  check("watching the chat with input after the card: no push, and no reminder follows", whileWatched.length === 0, whileWatched);
  const waitingLine = await until("Waiting since", () => page.evaluate(`document.querySelector("[data-testid=card-waiting]")?.textContent ?? null`), (text) => text !== null, 60_000).catch(() => null);
  check("a card that waited a minute says since when", typeof waitingLine === "string" && /^Waiting since \d{1,2}:\d{2}\s?[AP]M$/.test(waitingLine.trim()), waitingLine);
  if (shots) {
    for (const [width, height, name] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(600);
        await page.evaluate(`document.querySelector("[data-testid=card-waiting]")?.scrollIntoView({ block: "center" })`);
        await sleep(300);
        await page.screenshot(path.join(shots, `waiting-since-${name}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  }
  await declineAll();

  // The security review's case: the chat open and focused, nobody touching it past the idle limit.
  await sleep(IDLE_LIMIT_MS + 2000);
  const beforeIdle = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  const idlePush = await until("a push for the idle tab's Bot", () => cardKinds(received.slice(beforeIdle)), (kinds) => kinds.includes("needs-you"), 20_000).catch(() => cardKinds(received.slice(beforeIdle)));
  check("a focused tab nobody uses holds back nothing: the needs-you push goes out", idlePush.includes("needs-you"), idlePush);
  await declineAll();

  // Minimised (the tab goes hidden) right after input: sent at once, and the push goes out.
  await press();
  await sleep(1000);
  await page.evaluate(`(() => { Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" }); document.dispatchEvent(new Event("visibilitychange")); })()`);
  await sleep(1000);
  const beforeHidden = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  const hiddenPush = await until("a push for the minimised tab's Bot", () => cardKinds(received.slice(beforeHidden)), (kinds) => kinds.includes("needs-you"), 20_000).catch(() => cardKinds(received.slice(beforeHidden)));
  check("minimised: the tab says so at once, and the needs-you push goes out", hiddenPush.includes("needs-you"), hiddenPush);
  await page.evaluate(`(() => { delete document.visibilityState; document.dispatchEvent(new Event("visibilitychange")); return document.visibilityState; })()`);
  await declineAll();

  // Nobody watching: needs-you, then two reminders, then nothing.
  await page.goto(`${web}/settings#notifications`);
  await page.waitFor("[data-testid=settings-push]");
  await sleep(2500);
  const beforeReminders = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  const reminders = await until("two reminders", () => received.slice(beforeReminders).filter((entry) => entry.payload?.kind === "reminder"), (list) => list.length >= 2, REMINDER_2_MS + 30_000).catch(() => received.slice(beforeReminders).filter((entry) => entry.payload?.kind === "reminder"));
  await sleep(8000);
  const unwatched = cardKinds(received.slice(beforeReminders));
  const reminder = reminders[0];
  check("unwatched: needs-you, then 'still waiting' twice, and no third", JSON.stringify(unwatched) === JSON.stringify(["needs-you", "reminder", "reminder"]), unwatched);
  check(
    "a reminder: the fixed words with since when, at the card, urgent, never the command",
    reminder !== undefined && reminder.payload?.title === "Chief of Staff is still waiting for you" && /waiting since (?:yesterday, )?\d{1,2}:\d{2}/.test(String(reminder.payload?.body)) && /^\/bots\/chief-of-staff\?card=/.test(String(reminder.payload?.path)) && reminder.headers.urgency === "high" && reminder.payload?.renotify === true && !/rm -rf|exports/.test(reminder.plaintext),
    reminder?.payload,
  );
  if (reminder) {
    await deliver(reminder);
    const shownReminder = await until("the reminder shown", () => notifications(), (list) => list.some((entry) => entry.title === "Chief of Staff is still waiting for you"));
    check("the worker shows the reminder in the Bot's notification", shownReminder.some((entry) => entry.title === "Chief of Staff is still waiting for you" && entry.tag === `bot:${slug}`));
  }
  await declineAll();

  // Seen after the push (the chat opened, a key pressed): no reminder.
  const beforeSeen = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  await until("its needs-you push", () => received.slice(beforeSeen).filter((entry) => entry.payload?.kind === "needs-you"), (list) => list.length === 1, 20_000);
  await page.goto(`${web}/bots/${slug}`);
  await page.waitFor("[data-testid=app-shell]");
  await sleep(5500);
  await press();
  await sleep(REMINDER_2_MS + 8000);
  const afterSeen = cardKinds(received.slice(beforeSeen));
  check("a card seen (input on its chat) after its push gets no reminder", JSON.stringify(afterSeen) === JSON.stringify(["needs-you"]), afterSeen);
  await declineAll();

  // ---- offline: this device, then the computer --------------------------------------------------
  await page.goto(`${web}/settings#notifications`);
  await page.waitFor("[data-testid=settings-push]");
  await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  // A notification opened while offline: the worker notes it and the app opens the chat.
  await clickNotification({ path: `/bots/${slug}`, name: "Chief of Staff", kind: "needs-you", at: null });
  const offlineBanner = await until("the offline banner", () => page.evaluate(`${q("[data-testid=reach-banner]")}?.dataset.state ?? null`), (state) => state !== null, 20_000).catch(() => null);
  check("this device offline: the chat says so", offlineBanner === "phone-offline", offlineBanner);
  await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });

  // The launcher stops: the worker's note of that click says who is waiting.
  openbots("stop");
  stackUp = false;
  await page.goto(`${web}/bots/${slug}`);
  await page.waitFor("[data-testid=app-shell]", { timeout: 20_000 }).catch(() => undefined);
  const unreachable = await until("the unreachable banner", () => page.evaluate(`(() => { const b = ${q("[data-testid=reach-banner]")}; return b ? { state: b.dataset.state, waiting: b.dataset.waiting !== undefined, text: b.textContent } : null; })()`), (value) => value !== null && (value as { state: string }).state === "computer-unreachable", 40_000).catch(() => null);
  const saidWaiting = unreachable !== null && (unreachable as { waiting: boolean }).waiting && /Chief of Staff is waiting/.test((unreachable as { text: string }).text);
  // What the worker's note of the click held then (written at all, its path, how old), and the page's path.
  const lastOpen = saidWaiting ? null : await page.evaluate(`(async () => { const response = await caches.match("/__openbots/last-open", { cacheName: "openbots-meta" }); const note = response ? await response.json() : null; return { note: note && { path: note.path, name: note.name, kind: note.kind, ageS: Math.round((Date.now() - note.openedAt) / 1000) }, page: location.pathname, controlled: !!navigator.serviceWorker?.controller }; })()`).catch((error: unknown) => String(error));
  check("the launcher stopped: the saved app opens and says who is waiting and that OpenBots isn't running", saidWaiting, { unreachable, lastOpen });
  if (shots) {
    for (const [width, height, name] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(700);
        await page.screenshot(path.join(shots, `waiting-offline-${name}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  }
  const cardsShown = await page.evaluate(`document.querySelectorAll('[data-testid$="-card"] button').length`);
  check("offline: no card is offered to answer", cardsShown === 0, cardsShown);

  // ---- update: a new worker waits, Reload switches -------------------------------------------
  // The worker this run instrumented (recorded notifications, synthetic clicks) is stopped first, as
  // a browser stops an idle worker; the update then meets a plain one.
  //
  // The DevTools sessions this run opened on the worker are detached first. Chrome treats a
  // registration DevTools is attached to as being debugged and starts its workers paused until the
  // debugger lets them run, so the stopped waiting worker never handled "skip-waiting", Reload's
  // 5 s fallback navigated, and that navigation's fetch event waited on a paused worker for good:
  // the page stopped answering (fix/sw-reload; it failed the same way before phase C). Real
  // browsers have no such session: the app's update path switches within about a second.
  for (const sessionId of workerSessions.splice(0)) await chrome.send("Target.detachFromTarget", { sessionId }).catch(() => undefined);
  await page.send("ServiceWorker.stopAllWorkers").catch(() => undefined);
  fs.appendFileSync(path.join(webRoot, "sw.js"), "\n// e2e: build B\n");
  openbots("start", ...startArgs("--service-worker"));
  stackUp = true;
  await page.goto(`${web}/`);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await page.evaluate("navigator.serviceWorker.ready.then((r) => r.update())");
  const updateToast = `[...document.querySelectorAll("[data-slot=toast-viewport] > [data-position]")].find((toast) => /Update ready/.test(toast.textContent))`;
  const ready = await until("Update ready", () => page.evaluate(`!!(${updateToast})`), (value) => value === true, 30_000).catch(() => false);
  check("a new build's worker waits and the app says Update ready", ready === true);
  if (shots && ready) {
    for (const [width, height, name] of [[1440, 900, "1440"], [390, 844, "390"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(500);
        await page.screenshot(path.join(shots, `update-ready-${name}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  }
  if (ready) {
    // The browser's own account of the worker versions (ServiceWorker.workerVersionUpdated): the latest status of each.
    const versions = () => {
      const latest = new Map<string, string>();
      for (const message of page.events.filter((entry) => entry.method === "ServiceWorker.workerVersionUpdated")) {
        for (const version of (message.params as { versions: Array<{ versionId: string; status: string }> }).versions) latest.set(version.versionId, version.status);
      }
      return latest;
    };
    const waitingId = [...versions().entries()].find(([, status]) => status === "installed")?.[0] ?? null;
    await page.evaluate(`(${updateToast})?.querySelector("[data-slot=toast-action]")?.click()`);
    const activated = await until("the waiting worker activates", () => versions(), (latest) => waitingId !== null && latest.get(waitingId) === "activated", 20_000).catch(() => versions());
    // The page reloads under it (on controllerchange; Reload's own fallback after 5 s): wait for that load, then ask.
    const loadsBefore = page.events.filter((message) => message.method === "Page.loadEventFired").length;
    await until("the page reloaded", () => page.events.filter((message) => message.method === "Page.loadEventFired").length, (count) => count > loadsBefore, 20_000).catch(() => undefined);
    await sleep(1500);
    let after: unknown = null;
    for (let attempt = 0; attempt < 3 && (after === null || typeof after === "string"); attempt += 1) {
      await page.waitFor("[data-testid=app-shell]", { timeout: 10_000 }).catch(() => undefined);
      after = await page.evaluate(`({ controller: !!navigator.serviceWorker.controller, pill: !!(${updateToast}) })`).catch((error) => String(error));
    }
    check(
      "Reload: the waiting worker takes over and the page reloads under it",
      waitingId !== null && activated.get(waitingId) === "activated" && typeof after === "object" && (after as { controller: boolean }).controller && !(after as { pill: boolean }).pill,
      { waitingId, versions: Object.fromEntries(activated), after },
    );
  }

  // ---- revoke: the device's pushes stop ------------------------------------------------------
  await page.goto(`${web}/settings#this-device`);
  await page.waitFor("[data-testid=device-remove]", { timeout: 20_000 });
  await page.click("[data-testid=device-remove]");
  await until("revoked", () => control.notifications(), (result) => result.ok && (result.value.webPush?.subscriptions.length ?? 1) === 0);
  const beforeRevoke = received.length;
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  await sleep(8000);
  check("a removed device gets no more pushes", received.length === beforeRevoke, received.slice(beforeRevoke).map((entry) => entry.payload?.kind));

  // ---- the kill switch ----------------------------------------------------------------------------
  openbots("restart", ...startArgs("--no-service-worker"));
  await page.goto(`${web}/`);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await page.evaluate("navigator.serviceWorker.getRegistrations().then((list) => Promise.all(list.map((r) => r.update().catch(() => undefined))))");
  const gone = await until(
    "the worker and its caches are gone",
    () => page.evaluate("Promise.all([navigator.serviceWorker.getRegistrations(), caches.keys()]).then(([regs, keys]) => regs.length === 0 && !keys.some((k) => k.startsWith('openbots-')))"),
    (value) => value === true,
    30_000,
  ).catch(() => false);
  check("--no-service-worker: the worker removes itself and every OpenBots cache", gone === true);

  // While the pinned server restarts it answers its environment probe 503 with no CORS header, which
  // Chrome reports as a CORS error (the server's own startup guard, D81; cold-cache and bring-in
  // narrow the same line). Every other error still fails this.
  const starting = /\/\.well-known\/t3\/environment' from origin .* blocked by CORS policy/;
  const unexpected = page.consoleErrors.filter((line) => !/Failed to load resource|net::ERR/.test(line) && !starting.test(line));
  check("no page errors (but the restarting server's CORS-less 503)", unexpected.length === 0, unexpected.slice(0, 5));
  // A refusal of the launcher's (seen once on /v1/stream after its restart): what Chrome read, and what the launcher logged then.
  if (unexpected.length > 0) {
    for (const line of page.corsRefusals().filter((entry) => !entry.includes("/.well-known/t3/environment"))) say(`     refused: ${line}`);
    const log = path.join(scratch, "logs", "supervisor.log");
    if (fs.existsSync(log)) for (const line of fs.readFileSync(log, "utf8").split("\n").filter((entry) => /control API|stopp|server started|error/i.test(entry)).slice(-25)) say(`     launcher: ${line.slice(0, 240)}`);
  }
} catch (error) {
  check(`run finished (${(error as Error).message})`, false);
} finally {
  chrome.close();
  service.close();
  if (stackUp || fs.existsSync(path.join(scratch, "run"))) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) removeState(scratch);
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "phone-loop e2e: all checks passed" : `phone-loop e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
