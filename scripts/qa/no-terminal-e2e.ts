#!/usr/bin/env node
// The no-terminal paths end to end, OFFLINE: a private throwaway stack (this checkout's launcher, a
// scratch state dir, this run's own ports; never the shared :4773 and never 3773/3774), the fake
// agent, no Tailscale (OPEN_BOTS_TAILSCALE names a missing file, so the owner's own Tailscale is
// never run), the fake Executor, and two throwaway headless Chromes: one the computer's browser,
// paired with a printed link, one a new browser that isn't.
//
//   npm run build   (or: node scripts/ws.mjs build @open-bots/bot-web)
//   node scripts/qa/no-terminal-e2e.ts [--t3-port 4981 --control-port 4989 --web-port 5381] [--state DIR] [--shots DIR] [--keep]
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   command  every unpaired screen names the same command (Home, New Bot), the dev launcher's;
//   connect  the new browser shows a code with no terminal step; the computer's browser asks for
//            it; a wrong code is refused; the right one connects the new browser by itself;
//   remote   Settings › Computer with no Tailscale: the switch is off and can't be turned on, the
//            row says Tailscale is missing with Get Tailscale and Check again; Add a phone says why
//            and takes you to the switch; the launcher refuses turning it on from a request without
//            its token;
//   stopped  `openbots stop`: the chat says OpenBots isn't running, with the start command to copy,
//            as its one reason from the stop on (never another first, never gone and back);
//            in the OpenBots app's window (a stand-in bridge) Start calls the app; `openbots start`
//            again: the page reconnects by itself.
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
    "t3-port": { type: "string", default: "4981" },
    "control-port": { type: "string", default: "4989" },
    "web-port": { type: "string", default: "5381" },
    state: { type: "string" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4776", "4778", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4776/4778/4779/5174 the shared stack)`);
}
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const scratch = values.state ? path.resolve(values.state) : fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-no-terminal-")));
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
  say(`${ok ? "ok  " : "FAIL"} ${label}${!ok && detail !== undefined ? `\n     ${JSON.stringify(detail)?.slice(0, 700)}` : ""}`);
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

const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  // No Tailscale on this computer, as the owner's Mac (and the owner's real one is never run).
  OPEN_BOTS_TAILSCALE: path.join(scratch, "no-tailscale-here"),
  OPEN_BOTS_DEV_EXECUTOR: "fake",
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT"]) delete (env as Record<string, string | undefined>)[name];
const cliPath = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [cliPath, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot];
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const pairCommand = `npm run openbots -- pair --web-port ${values["web-port"]}`;

const computer = await launchChrome();
const fresh = await launchChrome();
let stackUp = false;

type Page = Awaited<ReturnType<typeof computer.newPage>>;
async function shoot(page: Page, name: string, { widths = [1440, 390] as ReadonlyArray<number> } = {}) {
  if (!shots) return;
  for (const width of widths) {
    await page.send("Emulation.setDeviceMetricsOverride", { width, height: width < 768 ? 844 : 900, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
    await sleep(700);
    await page.screenshot(path.join(shots, `${name}-${width}.png`));
  }
  await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
}
/** Types into a field as a person does (React reads the input events). */
async function typeInto(page: Page, selector: string, text: string) {
  await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); el.focus(); el.select?.(); })()`);
  await page.send("Input.insertText", { text });
}
const text = (page: Page, selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.textContent ?? ""`) as Promise<string>;

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})`);
  openbots("start", ...startArgs);
  stackUp = true;
  const config = (await (await fetch(`${web}/openbots.json`)).json()) as { controlUrl?: string; allowAnyBotProvider?: boolean };
  check("/openbots.json tells a browser here where to ask (loopback only)", config.controlUrl === controlUrl, config);

  // A Bot on the fake agent, for the chat's stopped banner.
  const slug = "chief-of-staff";
  const workspaceRoot = path.join(scratch, "projects", slug);
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "No-terminal QA.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: "Chief of Staff" }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));

  // ---- the computer's browser, paired with a printed link ------------------------------------------
  const desk = await computer.newPage({ width: 1440, height: 900 });
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await desk.goto(pairLink);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });

  // ---- a new browser on this computer: no terminal ------------------------------------------------
  const asker = await fresh.newPage({ width: 1440, height: 900 });
  await asker.goto(`${web}/`);
  await asker.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
  const code = await text(asker, "[data-testid=connect-browser-code]");
  check("Home on a new browser: Connect this browser, with a code (no command needed)", /^[0-9A-Z]{3}-[0-9A-Z]{3}$/.test(code), code);
  const homeCommand = await text(asker, "[data-testid=connect-browser] [data-testid=command-line] code");
  check("…and the command for when nothing is signed in yet, the dev launcher's", homeCommand === pairCommand, homeCommand);
  await shoot(asker, "01-unpaired-home");
  await asker.goto(`${web}/bots/new`);
  await asker.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
  const newBotCommand = await text(asker, "[data-testid=connect-browser] [data-testid=command-line] code");
  const sameCode = await text(asker, "[data-testid=connect-browser-code]");
  check("New Bot names the same command (one source, after /openbots.json loaded)", newBotCommand === homeCommand, { newBotCommand, homeCommand });
  check("a reload keeps the same code (no second request)", sameCode === code, { sameCode, code });
  await shoot(asker, "02-unpaired-new-bot");
  // The window made narrow and wide again: another screen shows the code each time, and each takes the
  // same request over. The gaps are around the second a screen that went waits for the next one.
  await asker.goto(`${web}/`);
  await asker.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
  const resized: Array<string> = [];
  for (const gap of [500, 700, 850, 1_000]) {
    for (const width of [390, 1440]) {
      await asker.send("Emulation.setDeviceMetricsOverride", { width, height: 900, deviceScaleFactor: 1, mobile: width < 768 });
      await sleep(width === 390 ? gap : 1_500);
    }
    await asker.waitFor("[data-testid=connect-browser-code]", { timeout: 30_000 });
    resized.push(await text(asker, "[data-testid=connect-browser-code]"));
  }
  check("a window made narrow and wide again keeps the same code", resized.every((shown) => shown === code), { resized, code });

  // The computer's browser asks for the code; a wrong one is refused, the right one connects.
  await desk.waitFor("[data-testid=browser-request-dialog]", { timeout: 20_000 });
  check("the computer's browser asks: Connect a browser?", /asking to connect/.test(await text(desk, "[data-testid=browser-request-dialog]")));
  await shoot(desk, "03-computer-asks-for-code");
  await typeInto(desk, "[data-testid=browser-request-code]", "AAA-AAA");
  await desk.click("[data-testid=browser-request-connect]");
  await desk.waitFor("[data-testid=browser-request-error]", { timeout: 10_000 });
  check("a wrong code is refused, in plain words", /doesn't match/.test(await text(desk, "[data-testid=browser-request-error]")));
  await shoot(desk, "04-computer-wrong-code", { widths: [1440] });
  await typeInto(desk, "[data-testid=browser-request-code]", code.toLowerCase().replace("-", " "));
  await desk.click("[data-testid=browser-request-connect]");
  await until("the computer says it's connected", () => text(desk, "[data-testid=browser-request-dialog]"), (value) => /signs in by itself/.test(value), 10_000);
  check("the right code, typed as people type it, connects", true);
  // The page opens its /pair link, which signs it in and comes back to the app.
  const stored = await until("the new browser signs itself in", () => asker.evaluate(`localStorage.getItem("openbots:launcher-control:v2")`) as Promise<string | null>, (value) => value !== null, 30_000).catch(() => null);
  const landed = await until("it lands in the app", () => asker.evaluate(`({ path: location.pathname, shell: !!document.querySelector("[data-testid=app-shell]"), asking: !!document.querySelector("[data-testid=connect-browser]") })`) as Promise<{ path: string; shell: boolean; asking: boolean }>, (value) => value.shell && !value.asking && value.path !== "/pair", 30_000).catch(async (error) => {
    if (shots) await asker.screenshot(path.join(shots, "debug-asker.png"));
    say(`asker: ${String(await asker.evaluate("location.href"))}\n${String(await asker.evaluate("document.body.innerText")).slice(0, 800)}`);
    throw error;
  });
  check("…and lands in the app, no longer asking", landed.shell && !landed.asking, landed);
  check("the new browser signed itself in, with the launcher's token, no link handled", stored !== null && Object.values(JSON.parse(stored) as Record<string, { url: string }>)[0]?.url === controlUrl, stored?.slice(0, 80));
  const address = (await asker.evaluate("location.href")) as string;
  check("no secret left in its address bar", !/token=|controlTicket=/.test(address), address);
  await shoot(asker, "05-new-browser-connected");

  // ---- remote access with no Tailscale ------------------------------------------------------------
  await desk.goto(`${web}/settings#devices`);
  await desk.waitFor("[data-testid=remote-needs]", { timeout: 30_000 });
  const needs = (await desk.evaluate(`({ code: document.querySelector("[data-testid=remote-needs]")?.dataset.code, text: document.querySelector("[data-testid=remote-status]")?.textContent ?? "", fix: document.querySelector("[data-testid=remote-fix]")?.getAttribute("href"), switchOn: document.querySelector("[data-testid=remote-switch]")?.getAttribute("aria-checked"), switchDisabled: document.querySelector("[data-testid=remote-switch]")?.hasAttribute("data-disabled") || document.querySelector("[data-testid=remote-switch]")?.getAttribute("aria-disabled") === "true" })`)) as { code: string; text: string; fix: string; switchOn: string; switchDisabled: boolean };
  check("Remote access: Tailscale isn't installed, said plainly, with Get Tailscale", needs.code === "not_installed" && /isn't on this computer yet/.test(needs.text) && needs.fix === "https://tailscale.com/download", needs);
  check("…and the switch is off and can't be turned on yet (never optimistic)", needs.switchOn === "false" && needs.switchDisabled, needs);
  check("…no command to run", !/openbots url/.test(needs.text), needs.text);
  const addPhone = await text(desk, "[data-testid=add-phone-row]");
  check("Add a phone says why and offers the way there", /remote access, which is off/.test(addPhone) && /Set up Tailscale/.test(addPhone), addPhone);
  await desk.evaluate(`document.querySelector("[data-testid=remote-status]")?.scrollIntoView({ block: "start" })`);
  await shoot(desk, "06-remote-no-tailscale");
  const refused = await fetch(`${controlUrl}/v1/remote/on`, { method: "POST", headers: { "content-type": "application/json", origin: web }, body: "{}" });
  check("turning it on without the computer's token: 401", refused.status === 401, refused.status);

  // ---- a stopped OpenBots --------------------------------------------------------------------------
  await desk.goto(`${web}/bots/${slug}`);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  // The OpenBots app's window, as its preload bridges it (apps/desktop/src/preload.cjs): only `retry` matters here.
  const app = await computer.newPage({ width: 1440, height: 900 });
  await app.send("Page.addScriptToEvaluateOnNewDocument", { source: `window.openbotsDesktop = { version: 1, platform: "darwin", role: "main", report() {}, notify() {}, popOut() {}, onNavigate() { return () => {}; }, onSend() { return () => {}; }, retry() { window.__startedFromApp = (window.__startedFromApp ?? 0) + 1; } };` });
  await app.goto(`${web}/bots/${slug}`);
  await app.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  // What the chat's banner says from the stop on, every 50 ms: one reason, never gone and back (calm-ui §6).
  await desk.evaluate(`(() => { const log = (window.__reachLog = []); let last; const look = () => { const banner = document.querySelector("[data-testid=reach-banner]"); const now = banner === null ? null : (banner.dataset.state ?? "") + ": " + (banner.querySelector("p")?.textContent ?? ""); if (now !== last) { last = now; log.push({ at: Math.round(performance.now()), now }); } }; look(); window.__reachTimer = setInterval(look, 50); })()`);
  openbots("stop");
  stackUp = false;
  await desk.waitFor("[data-testid=reach-banner][data-state=computer-unreachable]", { timeout: 40_000 });
  await sleep(3_000);
  const said = (await desk.evaluate("(clearInterval(window.__reachTimer), window.__reachLog)")) as Array<{ at: number; now: string | null }>;
  const reasons = said.map((entry) => entry.now).filter((now, index) => index > 0 || now !== null);
  check("stopping: the banner says one reason, and never goes and comes back", reasons.length === 1 && reasons[0] !== null, said);
  const banner = await text(desk, "[data-testid=reach-banner]");
  const startCommand = await text(desk, "[data-testid=reach-banner] [data-testid=command-line] code");
  check("stopped: the chat says OpenBots isn't running, that it reconnects by itself, and the command to copy", /isn't running on this computer/.test(banner) && /reconnects by itself/.test(banner) && startCommand === "npm run openbots -- start", { banner, startCommand });
  await shoot(desk, "07-stopped-banner");
  await app.waitFor("[data-testid=start-openbots]", { timeout: 40_000 });
  check("in the OpenBots app's window: Start, and no command", !(await app.evaluate(`!!document.querySelector("[data-testid=reach-banner] [data-testid=command-line]")`)), banner);
  await shoot(app, "08-stopped-in-app", { widths: [1440] });
  await app.click("[data-testid=start-openbots]");
  check("Start calls the app (which starts OpenBots and signs the window in again)", (await app.evaluate("window.__startedFromApp ?? 0")) === 1);
  openbots("start", ...startArgs);
  stackUp = true;
  const back = await until("the chat reconnects by itself", () => desk.evaluate(`!document.querySelector("[data-testid=reach-banner]")`), (gone) => gone === true, 60_000).catch(() => false);
  check("started again: the banner goes by itself, no reload", back === true);
  await shoot(desk, "09-reconnected", { widths: [1440] });
} catch (error) {
  check(`run finished (${(error as Error).message})`, false);
} finally {
  computer.close();
  fresh.close();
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
say(failures === 0 ? "no-terminal e2e: all checks passed" : `no-terminal e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
