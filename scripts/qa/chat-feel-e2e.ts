#!/usr/bin/env node
// How a chat with a Bot feels, measured and recorded on a PRIVATE stack with the fake agent, in
// headless Chrome against the built bot-web (docs/design/motion, the chat-feel unit):
//
//   pacing   one 600-character chunk arrives at once and the run keeps going: the reply's visible
//            text is sampled every frame. Paced, it takes about 0.7 s to show and grows in steps at
//            least 48 ms apart; unpaced, it shows in one frame. Under reduced motion it is unpaced.
//   arrival  a screencast (every frame the compositor makes) of send, wait and reply, twice: a fast
//            reply (the sent bubble, the typing hold, the reply growing in) and a slow one (the
//            pending row staging itself: the mark alone, then the words). Frames and a filmstrip
//            page (index.html) per case, at 1440 and 390 wide, light and dark, and reduced motion.
//
//   node scripts/qa/chat-feel-e2e.ts [--t3-port 5007 --control-port 5013 --web-port 5018] [--out DIR] [--keep]
//     [--only pacing,arrival] [--cases light-1440,dark-390,…]
//   --existing: use the stack this shell's env names (OPEN_BOTS_DEV_DIR and its ports, started with
//     `npm run openbots -- start`) instead of a scratch one; `--setup-only` makes the Bot and prints its chat.
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-expect-error plain JS helper
import { launchChrome } from "./cdp.mjs";
// @ts-ignore: plain JS helper
import { serverPortFromEnv } from "../lib/serverPort.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5018" },
    "t3-port": { type: "string", default: "5007" },
    "control-port": { type: "string", default: "5013" },
    out: { type: "string", default: path.join(os.tmpdir(), "chat-feel") },
    only: { type: "string", default: "pacing,arrival" },
    cases: { type: "string" },
    keep: { type: "boolean", default: false },
    existing: { type: "boolean", default: false },
    "setup-only": { type: "boolean", default: false },
  },
});
const ports = values.existing
  ? { web: process.env.OPEN_BOTS_WEB_PORT!, t3: serverPortFromEnv(process.env, ""), control: process.env.OPEN_BOTS_CONTROL_PORT! }
  : { web: values["web-port"]!, t3: values["t3-port"]!, control: values["control-port"]! };
for (const port of Object.values(ports)) {
  if (!port || ["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const state = values.existing ? path.resolve(process.env.OPEN_BOTS_DEV_DIR!) : fs.mkdtempSync(path.join(os.tmpdir(), "chat-feel-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: ports.t3, OPEN_BOTS_CONTROL_PORT: ports.control, OPEN_BOTS_WEB_PORT: ports.web };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "feel-check";
const out = path.resolve(values.out!);

/** A one-turn script for the fake agent (packages/fake-agent/README.md). */
const script = (steps: ReadonlyArray<unknown>, chunkMs = 0) => `/script ${JSON.stringify({ chunkMs, steps })}`;
/** About 600 characters, one paragraph: T3 delivers it as one chunk. */
const PARAGRAPH =
  "Here is the plan for the week, in one go so the chat has to pace it: the design review moves to Thursday, the vendor holds the venue until Friday, two offers are out and one is accepted, the expense report needs the October receipts from the out folder, the board deck review is on Monday with the Sunday draft, and nothing else in the inbox needs you. I will check the flights on Tuesday morning, when they are cheapest, and hold the hotel two blocks from the venue. Tell me if any of this should change and I will update the agenda and the invites before the end of the day today.";

let exitCode = 0;
try {
  if (!values.existing) openbots("start", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web);
  const t3Url = `http://127.0.0.1:${ports.t3}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${ports.control}`, token: fs.readFileSync(path.join(state, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  if (!listing.value.bots.some((bot: { readonly botId: string }) => bot.botId === SLUG)) {
    // The real path: T3 keeps a project's root resolved, and a symlinked $HOME would not match it.
    await control.createBotFolder(SLUG);
    const workspaceRoot = fs.realpathSync(path.join(listing.value.root, SLUG));
    const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Feel Check", description: "Keeps the week in order.", avatar: { shape: "squircle", color: "#4b7be5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa chat feel" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const botState = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(SLUG, botState as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  }
  say(`chat: /bots/${SLUG}`);
  if (values["setup-only"]) process.exit(0);

  const web = `http://127.0.0.1:${ports.web}`;
  const pairLink = () => {
    const found = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", ports.web))?.[0];
    if (!found) throw new Error("no pairing link");
    return found;
  };
  const chrome = await launchChrome();
  type Page = Awaited<ReturnType<typeof chrome.newPage>>;
  async function openChat(options: { readonly width: number; readonly height: number; readonly dark: boolean; readonly reduced: boolean }): Promise<Page> {
    const page = await chrome.newPage({ width: options.width, height: options.height, dark: options.dark });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: options.dark ? "dark" : "light" }, { name: "prefers-reduced-motion", value: options.reduced ? "reduce" : "no-preference" }] });
    await page.goto(pairLink());
    await page.waitFor("[data-testid=app-shell], [data-testid=composer-input]", { timeout: 30_000 }).catch(() => undefined);
    await sleep(1500);
    await page.goto(`${web}/bots/${SLUG}`);
    // A busy host's first read of bot.json can fail before the server connection is up and the
    // page then says there is no such Bot until the window is focused again (qa-fresh L-01).
    for (let tries = 0; tries < 20; tries += 1) {
      if (await page.evaluate(`!!document.querySelector("[data-testid=composer-input]")`)) break;
      await page.evaluate(`window.dispatchEvent(new Event("focus")), document.dispatchEvent(new Event("visibilitychange")), 'noop'`);
      await sleep(1000);
    }
    await page.waitFor("[data-testid=composer-input]", { timeout: 30_000 });
    await sleep(1500);
    return page;
  }
  async function send(page: Page, text: string) {
    await page.evaluate(`(() => { const el = document.querySelector("[data-testid=composer-input]"); el.focus(); el.select?.(); })()`);
    await page.send("Input.insertText", { text });
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: "\r" });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 });
  }
  const idle = async (page: Page, ms = 60_000) => {
    await sleep(1500);
    await page.waitFor(() => !document.querySelector('[data-row-key="pending"]'), { timeout: ms });
  };

  if (values.only!.includes("pacing")) {
    for (const reduced of [false, true]) {
      const page = await openChat({ width: 1440, height: 900, dark: false, reduced });
      // Every frame: how many characters the newest reply shows, from the send on.
      await page.evaluate(`(() => {
        const known = new Set([...document.querySelectorAll('[data-row="assistant"]')].map((row) => row.dataset.rowKey));
        window.__pace = [];
        const tick = (now) => {
          const row = [...document.querySelectorAll('[data-row="assistant"]')].findLast((row) => !known.has(row.dataset.rowKey));
          const length = row ? (row.querySelector('[data-find-text]')?.textContent ?? '').length : 0;
          const last = window.__pace.at(-1);
          if (!last || last.length !== length) window.__pace.push({ at: now, length });
          if (window.__pace.length < 2000) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        return 'noop';
      })()`);
      await send(page, script([{ say: PARAGRAPH }, { wait: 2500 }]));
      await idle(page);
      const samples = (await page.evaluate("JSON.stringify(window.__pace)")) as string;
      const pace = JSON.parse(samples) as Array<{ readonly at: number; readonly length: number }>;
      const shown = pace.filter((sample) => sample.length > 0);
      const full = Math.max(...shown.map((sample) => sample.length));
      const first = shown[0]!;
      const done = shown.find((sample) => sample.length === full)!;
      const steps = shown.length;
      const gaps = shown.slice(1).map((sample, index) => sample.at - shown[index]!.at);
      const result = { revealMs: Math.round(done.at - first.at), steps, minGapMs: gaps.length ? Math.round(Math.min(...gaps)) : null, firstChars: first.length, fullChars: full };
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, `pacing${reduced ? "-reduced" : ""}.json`), JSON.stringify({ ...result, samples: pace }, null, 2));
      if (reduced) check("reduced motion: the 600-character chunk shows at once (no pacing)", result.revealMs < 100, result);
      else check("the 600-character chunk takes about 0.7 s to show, in steps at least 40 ms apart", result.revealMs >= 450 && result.revealMs <= 1_100 && steps >= 8 && (result.minGapMs ?? 0) >= 40, result);
      await page.close();
    }
  }

  if (values.only!.includes("arrival")) {
    const CASES = {
      "light-1440": { width: 1440, height: 900, dark: false, reduced: false },
      "dark-1440": { width: 1440, height: 900, dark: true, reduced: false },
      "light-390": { width: 390, height: 844, dark: false, reduced: false },
      "dark-390": { width: 390, height: 844, dark: true, reduced: false },
      "reduced-1440": { width: 1440, height: 900, dark: false, reduced: true },
    } as const;
    const names = (values.cases?.split(",") ?? Object.keys(CASES)) as Array<keyof typeof CASES>;
    for (const name of names) {
      const options = CASES[name];
      const page = await openChat(options);
      for (const [take, message, recordMs] of [
        // Fast: the reply is there in a few hundred ms; it waits behind the pending row, then grows in.
        ["fast", script([{ say: "Sure. The review is on Thursday at ten, and the vendor holds the venue until Friday." }, { wait: 1200 }, { say: "I put both in your calendar." }], 25), 4500],
        // Slow: the pending row alone for a while: the mark first, then its words.
        ["slow", script([{ wait: 3200 }, { say: "Done. The agenda is in out/agenda.md." }], 25), 5200],
      ] as const) {
        const dir = path.join(out, "arrival", `${name}-${take}`);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir, { recursive: true });
        const frames: Array<{ readonly file: string; readonly at: number }> = [];
        const off = page.on((event: { readonly method?: string; readonly params?: { readonly data: string; readonly sessionId: number; readonly metadata: { readonly timestamp: number } } }) => {
          if (event.method !== "Page.screencastFrame" || !event.params) return;
          const file = `${String(frames.length).padStart(4, "0")}.jpg`;
          fs.writeFileSync(path.join(dir, file), Buffer.from(event.params.data, "base64"));
          frames.push({ file, at: event.params.metadata.timestamp * 1000 });
          void page.send("Page.screencastFrameAck", { sessionId: event.params.sessionId }).catch(() => undefined);
        });
        await page.send("Page.startScreencast", { format: "jpeg", quality: 80, everyNthFrame: 1 });
        await sleep(300);
        await send(page, message);
        await sleep(recordMs);
        await page.send("Page.stopScreencast");
        off();
        await idle(page);
        const start = frames[0]?.at ?? 0;
        const rows = frames.map((frame) => ({ ...frame, ms: Math.round(frame.at - start) }));
        const span = rows.at(-1)?.ms ?? 0;
        fs.writeFileSync(path.join(dir, "frames.json"), JSON.stringify(rows, null, 2));
        fs.writeFileSync(
          path.join(dir, "index.html"),
          `<!doctype html><meta charset="utf-8"><title>${name} ${take}</title><style>body{font:12px system-ui;background:#888;margin:8px}figure{display:inline-block;margin:4px}img{width:${options.width > 800 ? 480 : 200}px;display:block}</style>${rows.map((row) => `<figure><img src="${row.file}"><figcaption>${row.ms} ms</figcaption></figure>`).join("")}`,
        );
        const fps = span > 0 ? Math.round((rows.length - 1) / (span / 1000)) : 0;
        say(`${name} ${take}: ${rows.length} frames over ${span} ms (about ${fps} fps while it moved) in ${dir}`);
      }
      await page.close();
    }
  }
  await chrome.close();
} catch (error) {
  exitCode = 1;
  say(`FAIL ${error instanceof Error ? error.stack : String(error)}`);
} finally {
  if (!values.existing) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
    if (!values.keep) removeState(state);
  }
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
