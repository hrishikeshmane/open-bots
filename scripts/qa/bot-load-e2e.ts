#!/usr/bin/env node
// A Bot's chat opens on every page load (qa-fresh L-01), on a PRIVATE throwaway stack (this
// checkout's launcher, a scratch state dir, its own ports; never 3773/3774 or the shared
// 4773/4779/5174) against the PRODUCTION build of bot-web (`node scripts/ws.mjs build
// @open-bots/bot-web` first), on the fake agent. No model call.
//
// The bug: a reload paints from the cached shell and the launcher's listing before the server's
// WebSocket is up, so the Bot's bot.json was read while "not connected", and that failure was
// kept as "this folder has no bot.json": "There's no Bot called …" until a focus event. A busy
// machine made it likely; here it is made certain. An init script holds the server socket's
// events (open, messages, close) for `--delay-ms` after it opens, so every forced load reads
// before the connection is ready. Each load must show the chat (the composer) by itself, never
// the not-found page, never a slug where the Bot's name belongs: no focus or visibility event
// reaches the app (they are swallowed), so nothing but the connection can wake it.
//
//   node scripts/qa/bot-load-e2e.ts [--runs 10] [--delay-ms 2500] [--plain 0]
//     [--t3-port 5063 --control-port 5069 --web-port 5074] [--out DIR] [--keep]
//
// --runs: forced-race reloads. --plain N: then N fresh tabs and N reloads with no delay.
import "../lib/privateHome.mjs";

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
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5074" },
    "t3-port": { type: "string", default: "5063" },
    "control-port": { type: "string", default: "5069" },
    runs: { type: "string", default: "10" },
    "delay-ms": { type: "string", default: "2500" },
    plain: { type: "string", default: "0" },
    out: { type: "string", default: path.join(os.tmpdir(), "bot-load-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
const runs = Number(values.runs);
const delayMs = Number(values["delay-ms"]);
const plain = Number(values.plain);

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "bot-load-state-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
delete env.OPEN_BOTS_T3_HOME;
delete env.OPEN_BOTS_SERVER_HOME;
delete env.OPEN_BOTS_T3_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failed = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failed += 1;
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail).slice(0, 800)}`}\n`);
};
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "trip-bot";
const NAME = "Marlow";

/**
 * Before any page script: swallow (and count) window focus and visibility events, and (when `delay` > 0) hold every event of
 * the server's socket (`…/ws`) until `delay` ms after it was made, in order. Until then it reads
 * as CONNECTING, so the app sees the connection as not up yet, exactly as on a slow machine.
 */
const initScript = (delay: number) => `(() => {
  // Focus and visibility changes never reach the app: a load must settle by itself. (Chrome may send
  // one as a tab opens; it is counted, not delivered.) An element's own focus still goes through.
  if (window.__qaFocus === undefined) {
    window.__qaFocus = 0;
    const swallow = (event) => {
      if (event.target !== window && event.target !== document) return;
      window.__qaFocus += 1;
      event.stopImmediatePropagation();
    };
    window.addEventListener("focus", swallow, true);
    window.addEventListener("visibilitychange", swallow, true);
  }
  const DELAY = ${delay};
  if (DELAY <= 0) return;
  const Real = window.WebSocket;
  const HELD = new Set(["open", "message", "close", "error"]);
  window.WebSocket = new Proxy(Real, {
    construct(Target, args) {
      const socket = Reflect.construct(Target, args);
      if (!/\\/ws(?:[?#]|$)/.test(new URL(String(args[0]), location.href).pathname)) return socket;
      const until = Date.now() + DELAY;
      const queue = [];
      let flushing = false;
      const flush = () => { flushing = false; while (queue.length > 0) queue.shift()(); };
      const later = (run) => {
        const wait = until - Date.now();
        if (wait <= 0 && queue.length === 0) return run();
        queue.push(run);
        if (!flushing) { flushing = true; setTimeout(flush, Math.max(0, wait)); }
      };
      const handlers = {};
      const wrapped = new Map();
      for (const type of HELD) socket.addEventListener(type, (event) => later(() => handlers[type]?.call(proxy, event)));
      const proxy = new Proxy(socket, {
        get(target, key) {
          if (key === "readyState" && Date.now() < until && target.readyState === 1) return 0;
          if (key === "readyState" && queue.length > 0 && target.readyState === 1) return 0;
          if (typeof key === "string" && key.startsWith("on") && HELD.has(key.slice(2))) return handlers[key.slice(2)] ?? null;
          if (key === "addEventListener") return (type, listener, options) => {
            if (!HELD.has(type)) return target.addEventListener(type, listener, options);
            const inner = (event) => later(() => (typeof listener === "function" ? listener.call(proxy, event) : listener.handleEvent(event)));
            wrapped.set(listener, inner);
            target.addEventListener(type, inner, options);
          };
          if (key === "removeEventListener") return (type, listener, options) => target.removeEventListener(type, wrapped.get(listener) ?? listener, options);
          const value = Reflect.get(target, key, target);
          return typeof value === "function" ? value.bind(target) : value;
        },
        set(target, key, value) {
          if (typeof key === "string" && key.startsWith("on") && HELD.has(key.slice(2))) { handlers[key.slice(2)] = value; return true; }
          return Reflect.set(target, key, value, target);
        },
      });
      return proxy;
    },
  });
})()`;

/** What the page shows now: the chat, the not-found line, loading, and what the sidebar calls the Bot. */
const READ = `(() => {
  const row = document.querySelector('[data-testid=roster-row][data-slug="${SLUG}"]');
  return {
    chat: !!document.querySelector('[data-testid=main-pane] [data-testid=composer-input]'),
    missing: document.querySelector('[data-testid=chat-missing]')?.textContent ?? null,
    loading: !!document.querySelector('[data-testid=chat-loading], [data-testid=chat-away]'),
    row: row?.textContent ?? null,
    title: document.querySelector('[data-testid=main-pane] h1, [data-testid=main-pane] [data-testid=page-title]')?.textContent ?? null,
    focus: window.__qaFocus ?? null,
  };
})()`;
interface Seen {
  readonly chat: boolean;
  readonly missing: string | null;
  readonly loading: boolean;
  readonly row: string | null;
  readonly title: string | null;
  readonly focus: number | null;
}

let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // A Bot as the create flow makes one: folder, project, bot.json, pinned home chat, stored state.
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: NAME, description: "Plans trips.", avatar: { shape: "squircle", color: "#0f9d8a" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa bot-load" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: NAME }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: NAME, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const adopted = botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
  const saved = await control.putBotState(SLUG, { ...adopted, generated: { "bot.json": integrityOf(botJson) } } as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const web = `http://127.0.0.1:${values["web-port"]}`;
  const chat = `${web}/bots/${SLUG}`;
  chrome = await launchChrome();

  /**
   * One load of the chat (a reload of `page`, or a fresh tab): samples what it shows every 100 ms
   * until the chat has shown for a second, or `deadline` ms. Never sends a focus event.
   */
  const load = async (page: Awaited<ReturnType<NonNullable<typeof chrome>["newPage"]>>, deadline: number, shot?: (at: number) => string | null) => {
    let readFailures = 0;
    const stop = page.on((message: { method?: string; params?: { args?: Array<{ value?: unknown }> } }) => {
      if (message.method === "Runtime.consoleAPICalled" && String(message.params?.args?.[0]?.value ?? "").includes("files:read failed")) readFailures += 1;
    });
    await page.goto(chat, { wait: false });
    const started = Date.now();
    const samples: Array<Seen & { readonly at: number }> = [];
    let chatSince: number | null = null;
    const shots = new Set<string>();
    while (Date.now() - started < deadline) {
      await sleep(100);
      const seen = (await page.evaluate(READ).catch(() => null)) as Seen | null;
      if (seen === null) continue;
      const at = Date.now() - started;
      samples.push({ ...seen, at });
      const file = shot?.(at);
      if (file && !shots.has(file)) {
        shots.add(file);
        await page.screenshot(file);
      }
      if (seen.chat && chatSince === null) chatSince = at;
      if (chatSince !== null && at - chatSince > 1000) break;
    }
    const last = samples.at(-1) ?? null;
    // What the page logged about failed file reads (bot-web's runCommand warns on each).
    stop();
    return {
      readFailures,
      chatAt: chatSince,
      everMissing: samples.find((sample) => sample.missing !== null)?.missing ?? null,
      missingAt: samples.find((sample) => sample.missing !== null)?.at ?? null,
      sawLoading: samples.some((sample) => sample.loading),
      // The Bot's name where the sidebar shows it, once the chat is up.
      rowAtChat: samples.find((sample) => sample.chat)?.row ?? last?.row ?? null,
      focus: last?.focus ?? null,
      last,
    };
  };

  // A paired tab that has opened the chat once: the next load paints from its cached shell.
  const page = await chrome.newPage({ width: 1440, height: 900 });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]");
  {
    const plainScript = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(0) })) as { identifier: string };
    const first = await load(page, 20_000, (at) => (at > 5000 ? path.join(out, "first-open-1440-light.png") : null));
    check("the first open after pairing shows the chat by itself", first.chatAt !== null && first.everMissing === null, first);
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: plainScript.identifier });
  }

  // Forced race: every reload's socket is held `delayMs`.
  const script = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(delayMs) })) as { identifier: string };
  let forcedOk = 0;
  for (let run = 1; run <= runs; run += 1) {
    const result = await load(page, delayMs + 8000, run === 1 ? (at) => (at > delayMs * 0.6 && at < delayMs * 0.9 ? path.join(out, "forced-while-connecting-1440-light.png") : at > delayMs + 3000 ? path.join(out, "forced-settled-1440-light.png") : null) : undefined);
    const ok = result.chatAt !== null && result.everMissing === null && (result.rowAtChat ?? "").includes(NAME) && !(result.rowAtChat ?? "").includes(SLUG);
    if (ok) forcedOk += 1;
    check(`forced race ${run}/${runs} (socket held ${delayMs} ms): the chat shows by itself, never "no Bot called"`, ok, result);
  }
  process.stdout.write(`forced race: ${forcedOk}/${runs} loads showed the chat\n`);
  await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script.identifier });

  if (plain > 0) {
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(0) });
    let reloads = 0;
    const times: Array<number> = [];
    for (let run = 1; run <= plain; run += 1) {
      const result = await load(page, 20_000);
      const ok = result.chatAt !== null && result.everMissing === null;
      if (ok) reloads += 1;
      if (result.chatAt !== null) times.push(result.chatAt);
      if (!ok) check(`plain reload ${run}/${plain}`, false, result);
    }
    check(`plain reloads: ${reloads}/${plain} showed the chat (no focus event reached the app)`, reloads === plain);
    let fresh = 0;
    for (let run = 1; run <= plain; run += 1) {
      const tab = await chrome.newPage({ width: 1440, height: 900 });
      await tab.send("Page.addScriptToEvaluateOnNewDocument", { source: initScript(0) });
      const result = await load(tab, 20_000);
      await tab.close();
      const ok = result.chatAt !== null && result.everMissing === null;
      if (ok) fresh += 1;
      if (result.chatAt !== null) times.push(result.chatAt);
      if (!ok) check(`plain fresh tab ${run}/${plain}`, false, result);
    }
    check(`plain fresh tabs: ${fresh}/${plain} showed the chat (no focus event reached the app)`, fresh === plain);
    const sorted = times.toSorted((a, b) => a - b);
    process.stdout.write(`plain loads: chat shown after median ${sorted[Math.floor(sorted.length / 2)] ?? "?"} ms, worst ${sorted.at(-1) ?? "?"} ms\n`);
  }
  // Only a confirmed absence says a Bot is gone: a slug with no Bot, once the server answered.
  {
    await page.goto(`${web}/bots/no-such-bot`, { wait: false });
    const gone = await page.waitFor("[data-testid=chat-missing]", { timeout: 20_000 }).then(() => true, () => false);
    check("a slug with no Bot still says there's no Bot called it", gone);
  }
  // A bot.json that can't be read (no permission) never says "no Bot called". A browser that read it
  // before paints from the copy it kept (lib/bots/directorySnapshot.ts, perf: a failed re-read leaves
  // the copy); with no copy it says so in one line with Retry; Retry opens it once it reads.
  {
    const file = path.join(workspaceRoot, "bot.json");
    fs.chmodSync(file, 0o000);
    await page.goto(chat, { wait: false });
    const kept = await page.waitFor("[data-testid=main-pane] [data-testid=composer-input]", { timeout: 20_000 }).then(() => true, () => false);
    await new Promise((resolve) => setTimeout(resolve, 3_000));
    const keptSeen = (await page.evaluate(READ)) as Seen;
    check("an unreadable bot.json, in a browser that kept a copy: the chat still shows, never that the Bot is gone", kept && keptSeen.missing === null, keptSeen);
    // This browser's kept directory goes before the app reads it (a browser that never read this Bot).
    const forget = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: "for (const key of Object.keys(localStorage)) if (key.startsWith('openbots:bot-directory:')) localStorage.removeItem(key);" })) as { identifier: string };
    await page.goto(chat, { wait: false });
    const shown = await page.waitFor("[data-testid=chat-unreadable] [data-testid=bot-read-retry]", { timeout: 20_000 }).then(() => true, () => false);
    const seen = (await page.evaluate(READ)) as Seen;
    await page.screenshot(path.join(out, "unreadable-1440-light.png"));
    await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier: forget.identifier });
    check("an unreadable bot.json, with no copy kept, says so in one line with Retry, not that the Bot is gone", shown && seen.missing === null, seen);
    fs.chmodSync(file, 0o600);
    await page.click("[data-testid=chat-unreadable] [data-testid=bot-read-retry]").catch(() => undefined);
    const opened = await page.waitFor("[data-testid=main-pane] [data-testid=composer-input]", { timeout: 10_000 }).then(() => true, () => false);
    check("Retry opens the chat once bot.json reads", opened);
  }
  await page.screenshot(path.join(out, "settled-1440-light.png"));
} catch (error) {
  check("the run finished", false, String(error));
} finally {
  await chrome?.close();
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
process.stdout.write(`${failed === 0 ? "PASS" : `FAIL (${failed})`}\n`);
process.exit(failed === 0 ? 0 : 1);
