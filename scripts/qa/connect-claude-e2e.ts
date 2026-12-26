#!/usr/bin/env node
// Connect Claude end to end, OFFLINE: a person with no Claude Code reaches Connected and the first
// Bot's chat from the one setup screen, with no terminal. This checkout's dev launcher on this run's
// own ports, a throwaway HOME (no Claude Code, no sign-in, no provider variables), a stand-in release
// host on 127.0.0.1 serving a stand-in `claude` (scripts/qa/fixtures/claude-stand-in.cjs, which never
// reaches a model or a network), and four headless Chromes' pages: 1440x900 and 390x844, light and dark.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/connect-claude-e2e.ts --t3-port 4890 --control-port 4891 --web-port 4892 --host-port 4893 [--state <dev state dir>] --shots <dir>
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   start     the screen shows one card, Connect Claude, and no plumbing words;
//   checksum  a download that fails its checksum installs nothing and says one sentence and Try again;
//   install   Try again, from the keyboard: the download's real progress, then the sign-in by itself;
//   reopen    a tab opened mid-download shows the same progress;
//   cancel    a cancelled sign-in goes back to Try again, and starting again works;
//   settings  not signed in, Settings › Models and usage shows the card alone (its Try another way has the terminal);
//   connect   the code typed in: Connected, then the first Bot's chat;
//   again     signed in, the Claude row (a refused turn's Sign in link) has Sign in again focused, and it runs the sign-in again;
//   home      nothing under the throwaway HOME's .claude, .codex or .mcp.json was created.
// The state dir's cli/, claude-bots/, t3home/, control/, bots-state/, projects/ and home/ are wiped
// first (a fresh install); its runtime/ and compat/ are kept. Without --state (as e2e-all.mjs runs
// it) the run makes its own scratch state dir, with the sandbox tools copied in (a host without a
// system bwrap: privateStack.mjs seedSandboxTools), and removes it at the end.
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
import { testSigningKey } from "../../apps/openbots/test/releaseSigning.mjs";
import { cacheDir } from "../../apps/openbots/src/compatFetch.mjs";
import { realHome } from "../lib/ownHome.mjs";
import { seedSandboxTools } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4890" },
    "control-port": { type: "string", default: "4891" },
    "web-port": { type: "string", default: "4892" },
    "host-port": { type: "string", default: "4893" },
    state: { type: "string" },
    shots: { type: "string", default: path.join(os.tmpdir(), "connect-claude-shots") },
  },
});
const ports = ["t3-port", "control-port", "web-port", "host-port"].map((name) => values[name as "t3-port"]!);
for (const port of ports) if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's`);
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const scratchState = values.state === undefined;
const state = scratchState ? fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "connect-claude-state-"))) : path.resolve(values.state!);
if (scratchState) seedSandboxTools(state);
const shots = path.resolve(values.shots!);
fs.mkdirSync(shots, { recursive: true });

let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 800)}`}\n`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** A page-side condition for `waitFor` (it runs a function's source in the page). */
const when = (expression: string) => new Function(`return (${expression});`) as () => boolean;

// A fresh install: nothing of a previous run's.
for (const dir of ["cli", "claude-bots", "t3home", "control", "bots-state", "projects", "home", "connectors", "codex-bots"]) fs.rmSync(path.join(state, dir), { recursive: true, force: true });
const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "connect-claude-home-")));
const homeBefore = fs.readdirSync(home);

// The stand-in release host: Claude Code's layout, a stand-in binary padded to ~24 MB and sent at
// ~6 MB/s so the progress is real, and a switch to serve a wrong checksum.
const VERSION = "2.1.332";
const body = Buffer.concat([fs.readFileSync(path.join(repo, "scripts/qa/fixtures/claude-stand-in.cjs")), Buffer.from(`\n//${" ".repeat(24 * 1024 * 1024)}\n`)]);
const goodSha = crypto.createHash("sha256").update(body).digest("hex");
let badChecksum = true;
// The download can stop halfway until the run has seen it from every tab (a reopened one too): at
// ~6 MB/s it is over in about 4 s, sooner than a tab can be reopened and paired on a busy host.
let gate = null as { readonly promise: Promise<void>; readonly open: () => void } | null;
const holdHalfway = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  gate = { promise, open: () => ((gate = null), open()) };
};
// Its manifest is signed, as Claude Code's is, by a key of this run's own (the launcher reads it from
// OPEN_BOTS_DEV_CLAUDE_RELEASE_KEY, honoured only for a host on 127.0.0.1).
const signing = testSigningKey();
const keyDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "connect-claude-key-")));
const keyFile = path.join(keyDir, "release-key.asc");
fs.writeFileSync(keyFile, signing.armored, { mode: 0o600 });
const manifest = () =>
  Buffer.from(JSON.stringify({ version: VERSION, platforms: { "linux-x64": { binary: "claude", checksum: badChecksum ? "0".repeat(64) : goodSha, size: body.length }, "linux-arm64": { binary: "claude", checksum: goodSha, size: body.length }, "darwin-arm64": { binary: "claude", checksum: goodSha, size: body.length } } }));
const release = http.createServer((request, response) => {
  if (request.url === "/stable") return void response.end(`${VERSION}\n`);
  if (request.url === `/${VERSION}/manifest.json`) return void response.end(manifest());
  if (request.url === `/${VERSION}/manifest.json.sig`) return void response.end(signing.sign(manifest()));
  if (/^\/[\d.]+\/[a-z0-9-]+\/claude$/.test(request.url ?? "")) {
    response.writeHead(200, { "content-length": String(body.length) });
    let at = 0;
    const tick = () => {
      if (at >= body.length) return void response.end();
      if (gate !== null && at >= body.length / 2) return void gate.promise.then(tick);
      const next = Math.min(body.length, at + 600 * 1024);
      response.write(body.subarray(at, next));
      at = next;
      setTimeout(tick, 100);
    };
    return void tick();
  }
  response.writeHead(404).end();
});
await new Promise<void>((resolve) => release.listen(Number(values["host-port"]), "127.0.0.1", resolve));

const nodeBin = path.dirname(process.execPath);
const env: Record<string, string | undefined> = {};
for (const [name, value] of Object.entries(process.env)) if (!/^(CLAUDE|ANTHROPIC|AWS|OPEN_BOTS)_/.test(name)) env[name] = value;
Object.assign(env, {
  HOME: home,
  PATH: [nodeBin, "/usr/bin", "/bin"].join(path.delimiter),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: state,
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_WEB_PORT: values["web-port"],
  OPEN_BOTS_DEV_CLAUDE_RELEASES: `http://127.0.0.1:${values["host-port"]}`,
  OPEN_BOTS_DEV_CLAUDE_RELEASE_KEY: keyFile,
  // The pinned downloads (server, glibc) from the caller's download cache: the throwaway HOME has
  // none, and a scratch state dir has no runtime of its own yet.
  OPEN_BOTS_CACHE_DIR: cacheDir(process.env),
  // No launcher here reads anyone's own Claude Code settings.
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(home, "no-claude-settings.json"),
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });

type Page = Awaited<ReturnType<Awaited<ReturnType<typeof launchChrome>>["newPage"]>>;
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
const PLUMBING = /instance|provider|config dir|sandbox|probe|executor|\bT3\b|claude-bots/i;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--with-claude");
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  chrome = await launchChrome();
  // "Connected" stays 1.2 s before the chat opens: long enough to read, too short for four screenshots. Stretched here only.
  const STRETCH = "(() => { const set = window.setTimeout; window.setTimeout = (fn, ms, ...rest) => set(fn, ms === 1200 ? 9000 : ms, ...rest); })()";
  const views = [
    { name: "1440-light", width: 1440, height: 900, dark: false },
    { name: "1440-dark", width: 1440, height: 900, dark: true },
    { name: "390-light", width: 390, height: 844, dark: false },
    { name: "390-dark", width: 390, height: 844, dark: true },
  ];
  const open = async (view: (typeof views)[number]): Promise<Page> => {
    const page = await chrome!.newPage({ width: view.width, height: view.height, dark: view.dark });
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: STRETCH });
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    await page.goto(link);
    await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
    if (view.dark) await page.evaluate("document.documentElement.classList.add('dark'), 'noop'");
    return page;
  };
  const pages: Array<{ view: (typeof views)[number]; page: Page }> = [];
  for (const view of views) pages.push({ view, page: await open(view) });
  const driver = pages[0]!.page;
  const stepOf = (page: Page) => page.evaluate("document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') ?? document.querySelector('[data-testid=setup-wizard]')?.getAttribute('data-step') ?? location.pathname") as Promise<string>;
  /** Waits until every page shows `step`, then shoots each. */
  const shootAll = async (label: string, step: string, timeout = 60_000) => {
    await Promise.all(pages.map(({ page }) => page.waitFor(when(`document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') === ${JSON.stringify(step)} || document.querySelector('[data-testid=setup-wizard]')?.getAttribute('data-step') === ${JSON.stringify(step)}`), { timeout }))).catch(async (error) => {
      const seen = await Promise.all(pages.map(({ view, page }) => stepOf(page).then((now) => `${view.name}=${now}`)));
      const launcher = await control.claudeSetup.get();
      throw new Error(`${label}: waiting for ${step}; pages ${seen.join(" ")}; launcher ${JSON.stringify(launcher.ok ? launcher.value : launcher)}; ${String(error)}`);
    });
    await Promise.all(pages.map(({ page }) => page.waitFor(when(`document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') === ${JSON.stringify(step)} || document.querySelector('[data-testid=setup-wizard]')?.getAttribute('data-step') === ${JSON.stringify(step)}`), { timeout })));
    await sleep(350);
    await Promise.all(pages.map(({ view, page }) => page.screenshot(path.join(shots, `${label}-${view.name}.png`))));
  };
  for (const { page } of pages) await page.goto(`http://127.0.0.1:${values["web-port"]}/welcome`);

  // start
  await shootAll("01-start", "start", 120_000);
  const text = (await driver.evaluate("document.querySelector('[data-testid=setup-wizard]')?.innerText ?? ''")) as string;
  check("start: one card, Connect Claude, no plumbing words", text.includes("Connect Claude") && !PLUMBING.test(text) && !text.includes("Step 1"), text);

  // checksum
  await driver.click("[data-testid=connect-claude-start]");
  await shootAll("02-download-failed", "failed", 90_000);
  const failedText = (await driver.evaluate("document.querySelector('[data-testid=connect-claude-failed]')?.innerText ?? ''")) as string;
  const binDir = path.join(state, "cli", "bin");
  check("checksum: one sentence, nothing installed, nothing left in tmp", /checksum, so nothing was installed\./.test(failedText) && (!fs.existsSync(binDir) || fs.readdirSync(binDir).length === 0) && fs.readdirSync(path.join(state, "cli", "tmp")).length === 0, failedText);

  // install, by keyboard
  badChecksum = false;
  holdHalfway();
  let focused = "";
  for (let press = 0; press < 30 && focused !== "connect-claude-retry"; press += 1) {
    await driver.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    await driver.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
    focused = (await driver.evaluate("document.activeElement?.getAttribute('data-testid') ?? ''")) as string;
  }
  check("keyboard: Tab reaches Try again", focused === "connect-claude-retry", focused);
  await driver.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
  await driver.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  await driver.waitFor(when("document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') === 'downloading'"), { timeout: 30_000 });
  // The progress line while it downloads (read now: by the time the reopened tab is shot the stand-in
  // download may be done and the line gone).
  await driver.waitFor(when("/\\d+ of \\d+ MB/.test(document.querySelector('[data-testid=connect-claude-download]')?.innerText ?? '') || document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') !== 'downloading'"), { timeout: 10_000 }).catch(() => undefined);
  const line = (await driver.evaluate("document.querySelector('[data-testid=connect-claude-download]')?.innerText ?? ''")) as string;
  await sleep(1200);
  // reopen: a tab opened mid-download shows the same progress.
  const reopened = pages[3]!;
  await reopened.page.close();
  reopened.page = await open(reopened.view);
  await reopened.page.goto(`http://127.0.0.1:${values["web-port"]}/welcome`);
  await shootAll("03-downloading", "downloading", 30_000);
  const progress = (await reopened.page.evaluate("document.querySelector('[role=progressbar]')?.getAttribute('aria-valuenow') ?? null")) as string | null;
  check("reopen: a tab opened mid-download shows its progress", progress !== null && Number(progress) > 0 && Number(progress) < 100, progress);
  check("install: bytes so far and the total", /\d+ of 25 MB/.test(line), line);
  gate?.open();
  await shootAll("04-sign-in", "browser", 90_000);
  check("install: Claude Code is in OpenBots' own folder", fs.existsSync(path.join(binDir, "claude")));

  // cancel
  await driver.click("[data-testid=connect-claude-cancel]");
  await shootAll("05-sign-in-cancelled", "failed", 30_000);
  const cancelled = (await driver.evaluate("document.querySelector('[data-testid=connect-claude-failed]')?.innerText ?? ''")) as string;
  check("cancel: back to Try again", cancelled.includes("Signing in stopped.") && (await driver.evaluate("!!document.querySelector('[data-testid=connect-claude-retry]')")) === true, cancelled);

  // Settings › Models and usage, not signed in: the card is the one way in, the terminal way is behind its Try another way.
  const settingsPages = [pages[0]!, pages[3]!];
  // Settings names the Bots' folder (under --state, often in the person's home): its pictures say "~" for a home.
  const homes = [...new Set([realHome(), os.homedir()].flatMap((home) => [home, fs.realpathSync(home)]))];
  const shootSettings = (label: string) =>
    Promise.all(
      settingsPages.map(async ({ view, page }) => {
        await page.evaluate(`(() => { const homes = ${JSON.stringify(homes)}; const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT); for (let node; (node = walk.nextNode()); ) for (const home of homes) if (node.nodeValue.includes(home)) node.nodeValue = node.nodeValue.split(home).join("~"); return "ok"; })()`);
        await page.screenshot(path.join(shots, `${label}-${view.name}.png`));
      }),
    );
  const claudeRow = `http://127.0.0.1:${values["web-port"]}/settings?row=claude#usage`;
  for (const { page } of settingsPages) await page.goto(claudeRow);
  await Promise.all(settingsPages.map(({ page }) => page.waitFor("[data-testid=provider-claude] [data-testid=connect-claude]", { timeout: 60_000 })));
  await sleep(600);
  await shootSettings("s1-settings-signed-out");
  const signedOut = (await driver.evaluate("({ card: !!document.querySelector('[data-testid=provider-claude] [data-testid=connect-claude]'), loginRow: !!document.querySelector('[data-testid=check-bots-login]'), otherWay: !!document.querySelector('[data-testid=provider-claude] [data-testid=connect-claude-other-way]') })")) as { card: boolean; loginRow: boolean; otherWay: boolean };
  check("settings: not signed in, one way in (the card), the terminal way behind its Try another way", signedOut.card && !signedOut.loginRow && signedOut.otherWay, signedOut);
  for (const { page } of settingsPages) await page.goto(`http://127.0.0.1:${values["web-port"]}/welcome`);
  await driver.waitFor("[data-testid=connect-claude-retry]", { timeout: 60_000 });
  await driver.click("[data-testid=connect-claude-retry]");
  await driver.waitFor(when("document.querySelector('[data-testid=connect-claude]')?.getAttribute('data-step') === 'browser'"), { timeout: 30_000 });

  // Try another way: after a while on the sign-in page, Claude Code's own sign-in in a terminal.
  await driver.waitFor("[data-testid=connect-claude-other-way]", { timeout: 30_000 });
  await driver.click("[data-testid=connect-claude-other-way]");
  await sleep(400);
  await driver.screenshot(path.join(shots, "04b-try-another-way-1440-light.png"));
  check("another way: Try another way shows the terminal sign-in", (await driver.evaluate("!!document.querySelector('[data-testid=connect-claude-other] [data-testid=command-line]')")) === true);

  // connect
  await driver.evaluate(`(() => { const input = document.querySelector('[data-testid=connect-claude-code]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, 'qa-good-code-0001'); input.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
  await driver.click("[data-testid=connect-claude-code-send]");
  const after = await (async () => {
    for (let at = Date.now(); Date.now() - at < 90_000; ) {
      const step = await stepOf(driver);
      if (step === "connected" || step === "fix" || step.startsWith("/bots/")) return step;
      await sleep(300);
    }
    return await stepOf(driver);
  })();
  if (after === "fix") {
    // Something other than Claude blocks (this host has no sandbox for the Bots' commands): the same screen says that one thing.
    await shootAll("06-other-blocker", "fix", 10_000);
    const fix = (await driver.evaluate("document.querySelector('[data-testid=setup-fix]')?.innerText ?? ''")) as string;
    check("fix: the one other blocker in plain words", fix.length > 0 && !/bwrap|socat/.test(fix.split("\n")[0] ?? ""), fix);
    const optedOut = await control.setBotsProviderOptions({ sandbox: "optional" });
    check("fix: the owner's opt-out (this run only)", optedOut.ok, optedOut);
  }
  await shootAll("07-connected", "connected", 90_000);
  check("connect: the code typed in, then Connected", (await stepOf(driver)) === "connected");
  await driver.waitFor(when("location.pathname.startsWith('/bots/')"), { timeout: 60_000 });
  const composer = await driver.waitFor("[data-testid=composer-input]", { timeout: 30_000 }).then(() => true, () => false);
  await sleep(800);
  await driver.screenshot(path.join(shots, "08-first-bot-1440-light.png"));
  check("connect: the first Bot's chat shows its composer", composer, await driver.evaluate("({ main: document.querySelector('main')?.innerText?.slice(0, 200) ?? '', path: location.pathname, links: [...document.querySelectorAll('a[href^=\"/bots/\"]')].map((a) => a.getAttribute('href')).slice(0, 5) })"));
  if (!composer) {
    await driver.goto(`http://127.0.0.1:${values["web-port"]}${new URL(await driver.evaluate("location.href") as string).pathname}`);
    const again = await driver.waitFor("[data-testid=composer-input]", { timeout: 30_000 }).then(() => true, () => false);
    check("connect: after a reload the chat shows its composer", again, await driver.evaluate("document.querySelector('main')?.innerText?.slice(0, 200) ?? ''"));
    fs.writeFileSync(path.join(shots, "debug-bots.json"), JSON.stringify(await control.read("/v1/bots"), null, 1));
  }
  check("connect: the first Bot's chat opens by itself", ((await driver.evaluate("location.pathname")) as string).startsWith("/bots/"));
  const signedIn = fs.existsSync(path.join(state, "claude-bots", ".credentials.json"));
  check("connect: the sign-in lives in OpenBots' own store", signedIn);

  // Signed in: a refused turn's Sign in (this same link) opens the Claude row with its quiet Sign in
  // again focused, and that runs the launcher's sign-in again, in the row. No tab is opened here: the
  // card's own "Open the sign-in page" is the way then, and nothing reaches Claude's site.
  for (const { page } of settingsPages) await page.goto(claudeRow);
  await Promise.all(settingsPages.map(({ page }) => page.waitFor(when("document.querySelector('[data-testid=provider-claude]')?.getAttribute('data-open') === 'true' && /Signed in/.test(document.querySelector('[data-testid=provider-claude]')?.textContent ?? '')"), { timeout: 60_000 })));
  await sleep(800);
  await shootSettings("s2-settings-signed-in");
  const focusedAgain = (await driver.evaluate("document.activeElement?.getAttribute('data-testid') ?? ''")) as string;
  check("settings: signed in, the Claude row opens with Sign in again focused", focusedAgain === "provider-claude-sign-in-again", focusedAgain);
  for (const { page } of settingsPages) {
    await page.evaluate("window.open = () => null, 'noop'");
    await page.waitFor(when("!!document.querySelector('[data-testid=provider-claude-sign-in-again]:not([disabled])')"), { timeout: 10_000 });
    await page.click("[data-testid=provider-claude-sign-in-again]");
  }
  const browserInRow = when("document.querySelector('[data-testid=provider-claude] [data-testid=connect-claude]')?.getAttribute('data-step') === 'browser'");
  await Promise.all(settingsPages.map(({ page }) => page.waitFor(browserInRow, { timeout: 30_000 })));
  await sleep(500);
  await shootSettings("s3-sign-in-again");
  const againState = await control.claudeSetup.get();
  check("sign in again: the launcher's own sign-in runs again", againState.ok && againState.value.signIn.phase === "waiting", againState.ok ? againState.value.signIn.phase : againState);
  await driver.evaluate(`(() => { const input = document.querySelector('[data-testid=provider-claude] [data-testid=connect-claude-code]'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(input, 'qa-good-code-0002'); input.dispatchEvent(new Event('input', { bubbles: true })); return 'ok'; })()`);
  await driver.click("[data-testid=provider-claude] [data-testid=connect-claude-code-send]");
  const done = await driver.waitFor("[data-testid=provider-claude-signed-in-again]", { timeout: 60_000 }).then(() => true, () => false);
  await sleep(500);
  await shootSettings("s4-signed-in-again");
  check("sign in again: the code typed in, the row says so and the card is gone", done && (await driver.evaluate("!document.querySelector('[data-testid=provider-claude] [data-testid=connect-claude]')")) === true, await driver.evaluate("document.querySelector('[data-testid=provider-claude]')?.textContent?.slice(0, 300) ?? ''"));

  // home
  const touched = [".claude", ".codex", ".mcp.json", ".claude.json"].filter((name) => fs.existsSync(path.join(home, name)));
  check("home: no .claude, .codex or .mcp.json under the throwaway HOME", touched.length === 0, { touched });
  process.stdout.write(`     (the throwaway HOME now holds: ${JSON.stringify(fs.readdirSync(home).filter((name) => !homeBefore.includes(name)))})\n`);
  const errors = pages.flatMap(({ view, page }) => page.consoleErrors.map((error) => `${view.name}: ${error}`)).filter((error) => !/favicon|ERR_CONNECTION_REFUSED/.test(error));
  check("no page errors", errors.length === 0, errors.slice(0, 5));
} catch (error) {
  check("the run finished", false, String(error));
} finally {
  await chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  gate?.open();
  release.close();
  release.closeAllConnections();
  removeState(home);
  removeState(keyDir);
  if (scratchState) {
    // The launcher leaves parts of its runtime read-only: make them writable before removing them.
    try {
      execFileSync("chmod", ["-R", "u+w", state]);
    } catch {
      // nothing left to make writable
    }
    removeState(state);
  }
}
process.stdout.write(`${failed === 0 ? "PASS" : `FAIL (${failed})`}\n`);
process.exit(failed === 0 ? 0 : 1);
