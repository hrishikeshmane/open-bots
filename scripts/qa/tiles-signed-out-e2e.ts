#!/usr/bin/env node
// New Bot's tiles while the Bots aren't signed in (v0.5 QA bug 9), on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, its own ports; never 3773/3774 or the shared 4773/4779/5174)
// against the PRODUCTION build of bot-web (`node scripts/ws.mjs build @open-bots/bot-web` first). No
// model call. A dev launcher lets Bots run on the fake agent, so the page's `/openbots.json` is served
// as a release launcher's (no allowAnyBotProvider) through DevTools' Fetch: Bots (Claude), registered
// off as a dev stack's Set up leaves it, is then the only provider, and it can't run one. The tiles must look unavailable (faded,
// disabled) and say what to do in one line with Sign in; shots at 1440 and 390, dark and light.
//
//   node scripts/qa/tiles-signed-out-e2e.ts [--t3-port 6741 --control-port 6742 --web-port 6743] [--out /tmp/v05-ui-shots/tiles]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "6743" },
    "t3-port": { type: "string", default: "6741" },
    "control-port": { type: "string", default: "6742" },
    out: { type: "string", default: path.join(os.tmpdir(), "tiles-signed-out-shots") },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tiles-e2e-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 800)}`}\n`);
};

let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  // Bots (Claude) registered as Set up leaves it on a dev stack (off), so it is the one Bots provider here.
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await control.ensureBotsProvider();
  const web = `http://127.0.0.1:${values["web-port"]}`;
  chrome = await launchChrome();
  const shoot = async (width: number, height: number, name: string) => {
    const page = await chrome!.newPage({ width, height });
    // As a release launcher serves it: Bots may run only on the Bots instances.
    await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/openbots.json", requestStage: "Response" }] });
    page.on((message: { method?: string; params?: { requestId: string; responseStatusCode?: number } }) => {
      if (message.method !== "Fetch.requestPaused" || !message.params) return;
      const { requestId } = message.params;
      void (async () => {
        const body = (await page.send("Fetch.getResponseBody", { requestId })) as { body: string; base64Encoded: boolean };
        const config = JSON.parse(body.base64Encoded ? Buffer.from(body.body, "base64").toString("utf8") : body.body) as Record<string, unknown>;
        delete config.allowAnyBotProvider;
        await page.send("Fetch.fulfillRequest", { requestId, responseCode: 200, responseHeaders: [{ name: "content-type", value: "application/json" }], body: Buffer.from(JSON.stringify(config)).toString("base64") });
      })();
    });
    // A pairing link works once: one per page.
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    await page.goto(link);
    await page.waitFor("[data-testid=app-shell]");
    await new Promise((resolve) => setTimeout(resolve, 1500));
    await page.goto(`${web}/bots/new`);
    await page.waitFor("[data-testid=template-tiles]");
    await page.waitFor("[data-testid=no-provider]", { timeout: 20_000 }).catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 800));
    const seen = (await page.evaluate(`(() => {
      const tiles = document.querySelector('[data-testid=template-tiles]');
      const tile = document.querySelector('[data-testid^=template-create-]');
      return {
        unavailable: tiles?.getAttribute('data-unavailable') ?? null,
        disabled: tile?.disabled ?? null,
        opacity: tile ? getComputedStyle(tile).opacity : null,
        line: document.querySelector('[data-testid=no-provider]')?.textContent ?? null,
        signIn: document.querySelector('[data-testid=no-provider-sign-in]')?.getAttribute('href') ?? null,
        tap: document.querySelector('[data-testid=no-provider-sign-in]')?.getBoundingClientRect().height ?? 0,
        lineBox: (() => { const line = document.querySelector('[data-testid=no-provider]'); return line ? { height: line.getBoundingClientRect().height, lineHeight: parseFloat(getComputedStyle(line).lineHeight) } : null; })(),
        tone: document.querySelector('[data-testid=no-provider]')?.className.includes('text-muted-foreground') ?? false,
        inView: (() => { const box = document.querySelector('[data-testid=no-provider]')?.getBoundingClientRect(); return box ? box.top >= 0 && box.bottom <= window.innerHeight : false; })(),
      };
    })()`)) as { unavailable: string | null; disabled: boolean | null; opacity: string | null; line: string | null; signIn: string | null; inView: boolean; tap: number; lineBox: { height: number; lineHeight: number } | null; tone: boolean };
    for (const dark of [true, false]) {
      await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'noop'`);
      await new Promise((resolve) => setTimeout(resolve, 500));
      await page.screenshot(path.join(out, `${name}-${dark ? "dark" : "light"}.png`));
    }
    await page.close();
    return seen;
  };
  for (const [width, height, name] of [
    [1440, 900, "09-tiles-signed-out-1440"],
    [390, 844, "09b-tiles-signed-out-390"],
  ] as const) {
    const seen = await shoot(width, height, name);
    check(`${width}: the tiles look unavailable (faded, disabled) while the Bots aren't signed in`, seen.unavailable === "true" && seen.disabled === true && Number(seen.opacity) < 0.7, seen);
    // A release with Bots (Claude) listed says it isn't signed in (the render test); a dev stack may list no Bots provider at all.
    const lines = ["Claude Code isn't signed in on your computer yet, so a tap can't make a Bot. Sign in", "Bots can't run here yet: sign in to Claude Code on your computer first. Sign in"];
    // Quiet (muted), and the link inline: on a phone a 44px tap from its padding, the line no taller than its text (v0.5 review nit).
    const lineCount = seen.lineBox ? Math.round(seen.lineBox.height / seen.lineBox.lineHeight) : 0;
    check(`${width}: the line is muted, its Sign in inline${width < 768 ? " with a 44px tap" : ""}`, seen.tone && seen.lineBox !== null && Math.abs(seen.lineBox.height - lineCount * seen.lineBox.lineHeight) < 2 && (width >= 768 || seen.tap >= 44), seen);
    check(`${width}: one line in view says what to do, with Sign in to the setup`, lines.includes(seen.line ?? "") && seen.signIn === "/welcome" && seen.inView, seen);
  }
} catch (error) {
  check("the run finished", false, String(error));
} finally {
  await chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  removeState(scratch);
}
process.stdout.write(`${failed === 0 ? "PASS" : `FAIL (${failed})`}\n`);
process.exit(failed === 0 ? 0 : 1);
