#!/usr/bin/env node
// A browser knows whether it is signed in, and is never asked to approve itself (qa-fresh Q-06,
// Q-07), OFFLINE: a private throwaway stack (this checkout's launcher, a scratch state dir, this
// run's own ports; never the shared :4773 and never 3773/3774), the fake agent and Executor, and
// throwaway headless Chromes.
//
//   npm run build   (or: node scripts/ws.mjs build @open-bots/bot-web)
//   node scripts/qa/sign-in-state-e2e.ts [--t3-port 5283 --control-port 5289 --web-port 5294]
//        [--pairings 16] [--hold-ms 2500] [--state DIR] [--shots DIR] [--keep]
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   links    `--pairings` fresh browsers in a row, each paired by a printed link: none of them shows
//            "Connect a browser?" (asking it to approve itself), the computer's browser open beside
//            them is not asked about a code no screen shows, and no request is left waiting on the
//            launcher afterwards. A third open the link cold; a third first open unpaired and get the
//            link while their ask is still open (an init script keeps the launcher's answer from
//            that page for good, however long the link takes to make), the race behind the QA run's 7 in 16; a
//            third show their code first, so the computer IS asked while it shows, and must stop asking
//            once the link signs them in. Each says whether its code was ever on screen, and a run whose
//            case turned into another one fails. `--hold-ms`: how long every other answer is held.
//            Every ask a page makes is logged with the page it was on.
//   gone     a browser that asked and then closed its tab: its request leaves the computer's list.
//   others   a browser cannot withdraw a request it did not make (the id without its secret, or
//            from another origin): the request stays.
//   signout  browser B: Settings › Computer › Sign out others; browser A, open on a chat, shows
//            "This browser was signed out" within 5 s, with no reload, and no "Connect a browser?"
//            over it. A's own launcher key (each browser has its own) is refused on every launcher
//            route it tries, from its page and from a loopback client; B's keeps working.
//   cli      `openbots sessions --revoke <id>` on a browser's session ends its launcher key too.
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "5283" },
    "control-port": { type: "string", default: "5289" },
    "web-port": { type: "string", default: "5294" },
    pairings: { type: "string", default: "16" },
    "hold-ms": { type: "string", default: "2500" },
    only: { type: "string" },
    state: { type: "string" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4776", "4778", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4776/4778/4779/5174 the shared stack)`);
}
const only = values.only ? new Set(values.only.split(",")) : null;
const runs = (name: string) => only === null || only.has(name);
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const scratch = values.state ? path.resolve(values.state) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-sign-in-state-")));
if (fs.existsSync(path.join(scratch, "control"))) throw new Error(`${scratch} holds a state already: pass a fresh --state`);
fs.mkdirSync(scratch, { recursive: true });
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
const web = `http://127.0.0.1:${values["web-port"]}`;
const controlUrl = `http://127.0.0.1:${values["control-port"]}`;
const shots = values.shots ? path.resolve(values.shots) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
function check(label: string, ok: boolean, detail?: unknown) {
  say(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)?.slice(0, 900)}` : ""}`);
  if (!ok) failures += 1;
  return ok;
}
async function until<A>(label: string, read: () => Promise<A> | A, ok: (value: A) => boolean, timeoutMs = 20_000): Promise<A> {
  const deadline = Date.now() + timeoutMs;
  let last: A = await read();
  while (!ok(last) && Date.now() < deadline) {
    await sleep(200);
    last = await read();
  }
  if (!ok(last)) throw new Error(`timed out: ${label} (last: ${JSON.stringify(last)?.slice(0, 300)})`);
  return last;
}

const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  OPEN_BOTS_TAILSCALE: path.join(scratch, "no-tailscale-here"),
  OPEN_BOTS_DEV_EXECUTOR: "fake",
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT"]) delete (env as Record<string, string | undefined>)[name];
const cliPath = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [cliPath, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot];
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const pairLink = () => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return link;
};

/**
 * Logs every call a page makes to the launcher's browser requests (method, path, the page it was
 * on) and any code it showed, in sessionStorage so a reload keeps it; holds the launcher's answer to
 * an ask `hold` ms; with `neverAnswered` the page that asks first never gets it (it leaves still asking).
 */
const askLog = (hold: number, neverAnswered: boolean) => `(() => {
  new MutationObserver(() => {
    const code = document.querySelector("[data-testid=connect-browser-code]");
    if (code !== null) sessionStorage.setItem("qa:code", code.textContent);
  }).observe(document, { subtree: true, childList: true });
  const real = window.fetch;
  const KEY = "qa:asks";
  window.fetch = function (input, init) {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = (init && init.method) || (typeof input === "object" && "method" in input ? input.method : "GET");
    if (/\\/v1\\/pairing\\/browser-requests/.test(url)) {
      try {
        const list = JSON.parse(sessionStorage.getItem(KEY) || "[]");
        list.push({ method, path: new URL(url).pathname, page: location.pathname, at: Date.now() });
        sessionStorage.setItem(KEY, JSON.stringify(list));
      } catch {}
      if (${neverAnswered} && location.pathname === "/" && method === "POST" && /\\/browser-requests$/.test(new URL(url).pathname)) {
        return real.apply(this, arguments).then(() => new Promise(() => {}));
      }
      if (${hold} > 0 && method === "POST" && /\\/browser-requests$/.test(new URL(url).pathname)) {
        return real.apply(this, arguments).then((response) => new Promise((resolve) => setTimeout(() => resolve(response), ${hold})));
      }
    }
    return real.apply(this, arguments);
  };
})()`;

const chromes: Array<Awaited<ReturnType<typeof launchChrome>>> = [];
const chrome = async () => {
  const launched = await launchChrome();
  chromes.push(launched);
  return launched;
};
type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
const text = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`) as Promise<string>;
const dialogUp = (page: Page) => page.evaluate(`!!document.querySelector("[data-testid=browser-request-dialog]")`) as Promise<boolean>;
/** The launcher key a paired page holds (its own: `obb_…`). */
const launcherKey = (page: Page) => page.evaluate(`Object.values(JSON.parse(localStorage.getItem("openbots:launcher-control:v2") || "{}"))[0]?.token ?? null`) as Promise<string | null>;
/** What these launcher GETs answer this page with its key: their statuses. */
const launcherStatuses = (page: Page, key: string, paths: ReadonlyArray<string>) =>
  page.evaluate(`Promise.all(${JSON.stringify(paths)}.map((p) => fetch(${JSON.stringify(controlUrl)} + p, { headers: { authorization: "Bearer " + ${JSON.stringify(key)} } }).then((r) => r.status, () => 0)))`) as Promise<Array<number>>;
const KEY_ROUTES = ["/v1/health", "/v1/bots-provider", "/v1/browsers", "/v1/devices", "/v1/permissions", "/v1/pairing/browser-requests"];
/** The launcher's waiting list, read with the launcher key a paired page holds. */
const waiting = async (page: Page) =>
  (await page.evaluate(`(async () => {
    const saved = JSON.parse(localStorage.getItem("openbots:launcher-control:v2") || "{}");
    const token = Object.values(saved)[0]?.token;
    const response = await fetch(${JSON.stringify(`${controlUrl}/v1/pairing/browser-requests`)}, { headers: { authorization: "Bearer " + token } });
    return response.ok ? (await response.json()).requests : { status: response.status };
  })()`)) as Array<{ id: string; agent: string }> | { status: number };
const waitingCount = async (page: Page) => {
  const list = await waiting(page);
  return Array.isArray(list) ? list.length : -1;
};
/** "Not now" on the computer, without its dialog: every waiting request is declined. */
const declineAll = (page: Page) =>
  page.evaluate(`(async () => { const saved = JSON.parse(localStorage.getItem("openbots:launcher-control:v2") || "{}"); const token = Object.values(saved)[0]?.token; await fetch(${JSON.stringify(`${controlUrl}/v1/pairing/browser-requests`)}, { method: "DELETE", headers: { authorization: "Bearer " + token } }); })()`);
let stackUp = false;

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})`);
  openbots("start", ...startArgs);
  stackUp = true;

  // One Bot on the fake agent, so a paired browser lands on a chat.
  const slug = "chief-of-staff";
  const workspaceRoot = path.join(scratch, "projects", slug);
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Sign-in QA.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: "Chief of Staff" }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));

  // The computer's browser, paired by a link, stays open on the chat the whole run.
  const deskChrome = await chrome();
  const desk = await deskChrome.newPage({ width: 1440, height: 900 });
  await desk.goto(pairLink());
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await until("the computer's browser opens the chat", () => desk.evaluate("location.pathname") as Promise<string>, (where) => where.startsWith(`/bots/${slug}`), 40_000);

  // ---- links: fresh browsers paired by link, one after another ------------------------------------
  if (runs("links")) {
    const total = Number(values.pairings);
    const hold = Number(values["hold-ms"]);
    let asked = 0;
    let selfPrompt = 0;
    let deskPrompt = 0;
    let leftWaiting = 0;
    const otherCase: Array<{ run: number; mode: string; code: boolean; askedAtHome: boolean }> = [];
    for (let run = 1; run <= total; run += 1) {
      const fresh = await chrome();
      const page = await fresh.newPage({ width: 1440, height: 900 });
      // Every third run the page first opens unpaired (it asks for a code) and gets its link while
      // that ask is still held open; every other third it shows its code first, then gets the link.
      // The rest open the link cold.
      const mode = run % 3 === 1 ? "cold" : run % 3 === 2 ? "in-flight" : "shown";
      await page.send("Page.addScriptToEvaluateOnNewDocument", { source: askLog(hold, mode === "in-flight") });
      if (mode !== "cold") {
        await page.goto(`${web}/`, { wait: false });
        if (mode === "in-flight") await until("the page asks", async () => JSON.parse(((await page.evaluate(`sessionStorage.getItem("qa:asks")`).catch(() => null)) as string | null) ?? "[]").length, (count) => count > 0, 20_000);
        else await page.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
        const link = pairLink();
        // In the same tab, as a person pastes it into the address bar.
        await page.evaluate(`location.replace(${JSON.stringify(link)})`).catch(() => undefined);
      } else await page.goto(pairLink());
      // Watch both browsers for the whole landing: a prompt that comes and goes still counts.
      let sawSelf = false;
      let sawDesk = false;
      let deskUp = false;
      const deadline = Date.now() + 12_000;
      while (Date.now() < deadline) {
        sawSelf ||= await dialogUp(page).catch(() => false);
        deskUp = await dialogUp(desk).catch(() => false);
        sawDesk ||= deskUp;
        await sleep(250);
      }
      const where = (await page.evaluate("location.pathname")) as string;
      const asks = JSON.parse(((await page.evaluate(`sessionStorage.getItem("qa:asks")`)) as string | null) ?? "[]") as Array<{ method: string; path: string; page: string }>;
      const opened = asks.filter((entry) => entry.method === "POST" && entry.path.endsWith("/browser-requests"));
      const code = (await page.evaluate(`sessionStorage.getItem("qa:code")`)) as string | null;
      // Only an open-but-unanswered ask is "in-flight", only a code on screen "shown".
      const askedAtHome = opened.some((entry) => entry.page === "/");
      if (mode === "shown" ? code === null : code !== null || (mode === "in-flight") !== askedAtHome) otherCase.push({ run, mode, code: code !== null, askedAtHome });
      const left = await waitingCount(desk);
      if (opened.length > 0) asked += 1;
      if (sawSelf) selfPrompt += 1;
      // A code that showed was rightly asked about; any other prompt, or one still up once the link signed the page in, is not.
      if (mode === "shown" ? deskUp : sawDesk) deskPrompt += 1;
      if (left !== 0) leftWaiting += 1;
      say(`     pairing ${run} (${mode}): landed ${where}; asks ${JSON.stringify(asks.map((entry) => `${entry.method} ${entry.path.replace("/v1/pairing/browser-requests", "") || "/"} on ${entry.page}`))}; self prompt ${sawSelf}; code shown ${code !== null}; desk prompt ${sawDesk}${mode === "shown" ? ` (still up at the end: ${deskUp})` : ""}; waiting after ${left}`);
      if (shots && (sawSelf || sawDesk)) await page.screenshot(path.join(shots, `links-${run}.png`));
      fresh.close();
      chromes.splice(chromes.indexOf(fresh), 1);
      // A request this run left would show on the next run's desk check: decline it so each run counts once.
      if (left > 0) await declineAll(desk);
      await until("the desk prompt closes", () => dialogUp(desk), (up) => !up, 5_000).catch(() => undefined);
      if (await dialogUp(desk)) await desk.evaluate(`document.querySelector("[data-testid=browser-request-dialog] button[aria-label=Close]")?.click()`);
    }
    say(`     ${total} link pairings: ${asked} asked for a code on the way in, ${selfPrompt} asked to approve themselves, ${deskPrompt} prompted the computer's browser about a code no screen showed, ${leftWaiting} left a request waiting`);
    check(`${total} link pairings in a row: none shows "Connect a browser?" to itself`, selfPrompt === 0, { selfPrompt });
    check(`…each was the case it stands for: a code on screen in every "shown" one and in no other, an ask still open in every "in-flight" one`, otherCase.length === 0, otherCase);
    check(`…and the computer's browser is never asked about a code no screen shows`, deskPrompt === 0, { deskPrompt });
    check(`…and none leaves a code request waiting on the launcher`, leftWaiting === 0, { leftWaiting });
  }

  // ---- gone: a browser that asked, then closed its tab -------------------------------------------
  if (runs("gone")) {
    await declineAll(desk);
    const asker = await chrome();
    const page = await asker.newPage({ width: 1440, height: 900 });
    await page.goto(`${web}/`);
    await page.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
    await until("the desk sees the request", () => waitingCount(desk), (count) => count === 1, 10_000).catch(() => undefined);
    check("an unpaired browser's request is on the computer's list", (await waitingCount(desk)) === 1);
    const closedAt = Date.now();
    await page.close();
    asker.close();
    chromes.splice(chromes.indexOf(asker), 1);
    const gone = await until("the request leaves the list", () => waitingCount(desk), (count) => count === 0, 60_000).then(() => true, () => false);
    check(`…and leaves it once that browser is gone (${Math.round((Date.now() - closedAt) / 1000)} s)`, gone);
    await until("the desk prompt closes", () => dialogUp(desk), (up) => !up, 5_000).catch(() => undefined);
  }

  // ---- others: nobody withdraws a request they did not make --------------------------------------
  if (runs("others")) {
    await declineAll(desk);
    const asker = await chrome();
    const page = await asker.newPage({ width: 1440, height: 900 });
    await page.goto(`${web}/`);
    await page.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
    const list = await until("the desk sees the request", () => waiting(desk), (value) => Array.isArray(value) && value.length === 1, 10_000);
    const id = (list as Array<{ id: string }>)[0]!.id;
    const withdraw = (body: unknown, origin: string) => fetch(`${controlUrl}/v1/pairing/browser-requests/withdraw`, { method: "POST", headers: { "content-type": "application/json", origin }, body: JSON.stringify(body) });
    const noSecret = await withdraw({ id }, web);
    const wrongSecret = await withdraw({ id, secret: `oprs_${"A".repeat(43)}` }, web);
    // The asker's own secret, from another origin than the one it asked from.
    const saved = JSON.parse(((await page.evaluate(`sessionStorage.getItem("openbots:browser-request:v1")`)) as string | null) ?? "null") as { id: string; secret: string } | null;
    const otherOrigin = saved === null ? null : await withdraw({ id: saved.id, secret: saved.secret }, `http://127.0.0.1:${Number(values["web-port"]) + 1}`);
    await sleep(500);
    const still = await waiting(desk);
    check(
      "a browser cannot withdraw a request it did not make (no secret, a wrong one, or another origin): refused, the request stays",
      noSecret.status >= 400 && wrongSecret.status >= 400 && (otherOrigin === null || otherOrigin.status >= 400) && Array.isArray(still) && still.some((entry) => entry.id === id),
      { noSecret: noSecret.status, wrongSecret: wrongSecret.status, otherOrigin: otherOrigin?.status, still },
    );
    await declineAll(desk);
    asker.close();
    chromes.splice(chromes.indexOf(asker), 1);
    await until("the desk prompt closes", () => dialogUp(desk), (up) => !up, 5_000).catch(() => undefined);
  }

  // ---- signout: B signs out every other browser; A, on a chat, says so at once --------------------
  if (runs("signout")) {
    const otherChrome = await chrome();
    const other = await otherChrome.newPage({ width: 1440, height: 900 });
    await other.goto(pairLink());
    await other.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await desk.goto(`${web}/bots/${slug}`);
    await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    await until("A is connected", () => desk.evaluate(`document.querySelector("[data-testid=connection-status]")?.dataset.state`) as Promise<string | undefined>, (state) => state === "connected", 30_000);
    const keyA = await launcherKey(desk);
    const keyB = await launcherKey(other);
    check("each browser holds its own launcher key, not a shared one", typeof keyA === "string" && keyA.startsWith("obb_") && typeof keyB === "string" && keyB.startsWith("obb_") && keyA !== keyB, { a: keyA?.slice(0, 24), b: keyB?.slice(0, 24) });
    check("…and A's key opens the launcher before the sign-out", (await launcherStatuses(desk, keyA ?? "", KEY_ROUTES)).every((status) => status === 200));
    await other.goto(`${web}/settings#devices`);
    await other.waitFor("[data-testid=devices-sign-out-others]", { timeout: 30_000 });
    if (shots) {
      await other.evaluate(`document.querySelector("[data-testid=devices-sign-out-others]")?.scrollIntoView({ block: "center" })`);
      await sleep(600);
      await other.screenshot(path.join(shots, "signout-B-devices-1440-light.png"));
      await other.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await other.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
      await sleep(800);
      await other.evaluate(`document.querySelector("[data-testid=devices-sign-out-others]")?.scrollIntoView({ block: "center" })`);
      await sleep(400);
      await other.screenshot(path.join(shots, "signout-B-devices-390-dark.png"));
      await other.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await other.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
      await sleep(400);
    }
    await other.click("[data-testid=devices-sign-out-others]");
    await other.waitFor("[data-testid=devices-sign-out-others-confirm]", { timeout: 10_000 });
    if (shots) {
      await sleep(600);
      await other.screenshot(path.join(shots, "signout-B-confirm-1440-light.png"));
    }
    await other.click("[data-testid=devices-sign-out-others-confirm]");
    const signedOutAt = Date.now();
    await other.waitFor("[data-testid=devices-message]", { timeout: 20_000 });
    say(`     B says: ${await text(other, "[data-testid=devices-message]")}`);
    const firstUnauthorized = await until("A's connection reads unauthorized", () => desk.evaluate(`document.querySelector("[data-testid=connection-status]")?.dataset.state`) as Promise<string | undefined>, (state) => state === "unauthorized", 30_000).then(() => Date.now() - signedOutAt, () => null);
    const shown = await until(
      "A shows the signed-out screen",
      () => desk.evaluate(`(() => { const notice = document.querySelector("[data-testid=signed-out] [data-testid=connection-notice][data-state=unauthorized], [data-testid=connection-notice][data-state=unauthorized]"); return notice !== null && notice.getBoundingClientRect().height > 0 && /This browser was signed out/.test(notice.textContent ?? ""); })()`) as Promise<boolean>,
      (value) => value,
      15_000,
    ).then(() => Date.now() - signedOutAt, () => null);
    if (shots) {
      await sleep(800);
      await desk.screenshot(path.join(shots, "signout-A-1440-light.png"));
      await desk.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
      await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
      await sleep(800);
      await desk.screenshot(path.join(shots, "signout-A-390-dark.png"));
      await desk.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
      await desk.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
    }
    say(`     A: unauthorized after ${firstUnauthorized ?? "never"} ms, the signed-out screen after ${shown ?? "never (15 s)"} ms`);
    check("B signs out others: A shows \"This browser was signed out\" within 5 s, no reload", shown !== null && shown <= 5_000, { firstUnauthorized, shown });
    const covered = (await desk.evaluate(`(() => { const r = document.querySelector("[data-testid=signed-out]")?.getBoundingClientRect(); return !!r && r.width >= innerWidth - 1 && r.height >= innerHeight - 1; })()`)) as boolean;
    check("…over the whole window: the roster and the chat are gone, not just a dot", covered);
    await sleep(2_000);
    check("…and no \"Connect a browser?\" over it (a signed-out browser approves nothing)", !(await dialogUp(desk)));
    const code = await text(desk, "[data-testid=connect-browser-code]");
    check("…with a fresh code to connect again, and the command in a copyable block", /^[0-9A-Z]{3}-[0-9A-Z]{3}$/.test(code) && (await desk.evaluate(`!!document.querySelector("[data-testid=signed-out] [data-testid=command-line]")`)) === true, code);
    // A's launcher key ended with its sign-in: from its own page and from a loopback client with its Origin.
    const fromPage = await launcherStatuses(desk, keyA ?? "", KEY_ROUTES);
    check("A's launcher key is refused on every route it tries, from its page", fromPage.every((status) => status === 401), fromPage);
    const fromCli = await Promise.all(KEY_ROUTES.map((route) => fetch(`${controlUrl}${route}`, { headers: { authorization: `Bearer ${keyA}`, origin: web } }).then((response) => response.status)));
    check("…and from a loopback client sending A's Origin", fromCli.every((status) => status === 401), fromCli);
    const kept = await launcherStatuses(other, keyB ?? "", KEY_ROUTES);
    check("B's own key keeps working", kept.every((status) => status === 200), kept);
    otherChrome.close();
    chromes.splice(chromes.indexOf(otherChrome), 1);
  }

  // ---- cli: `openbots sessions --revoke` ends that browser's launcher key with its session ---------
  if (runs("cli")) {
    const cliChrome = await chrome();
    const page = await cliChrome.newPage({ width: 1440, height: 900 });
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
    const key = await launcherKey(page);
    const id = key?.split(".")[0]?.slice(4) ?? "";
    const listed = JSON.parse(openbots("sessions", "--json")) as Array<{ sessionId: string; browser?: string }>;
    const session = listed.find((entry) => entry.browser === id);
    check("`openbots sessions` names the browser's launcher key beside its session", session !== undefined, { id, listed: listed.map((entry) => entry.browser ?? null) });
    check("…which opens the launcher before", (await launcherStatuses(page, key ?? "", KEY_ROUTES)).every((status) => status === 200));
    if (session) openbots("sessions", "--revoke", session.sessionId);
    const after = await launcherStatuses(page, key ?? "", KEY_ROUTES);
    check("`openbots sessions --revoke` ends that browser's launcher key too", after.every((status) => status === 401), after);
    cliChrome.close();
    chromes.splice(chromes.indexOf(cliChrome), 1);
  }
} catch (error) {
  check(`run finished (${(error as Error).message})`, false);
} finally {
  for (const launched of chromes) launched.close();
  if (stackUp || fs.existsSync(path.join(scratch, "run"))) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep && !values.state) removeState(scratch);
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "sign-in-state e2e: all checks passed" : `sign-in-state e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
