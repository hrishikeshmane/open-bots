#!/usr/bin/env node
// Taps and long presses on a phone against the PRODUCTION build (post-MVP QA 2, B1): the minified
// CSS spells `--duration-hold: 480ms` as `.48s`, which `holdMs()` once read as 0.48 ms, so every
// tap on a pin, a roster row or a message opened the actions sheet. Dev builds keep `480ms`, so
// only the built bundle shows it. On a PRIVATE throwaway stack (this checkout's launcher, a scratch
// state dir, its own ports; the shared :4773 is never touched) with the fake provider, the launcher
// serving THIS checkout's build of bot-web, in headless Chrome at 390×844 with touch emulation and
// real touches (CDP Input.dispatchTouchEvent):
//
//   1. the page is the built bundle (hashed entry, no Vite client) and says what --duration-hold reads;
//   2. a tap on a roster row and on a pin opens the Bot's chat, with no actions sheet;
//   3. a 250 ms press is still a tap;
//   4. a long press (750 ms) on a row and on a pin opens the actions sheet and stays home;
//   5. in a chat: a tap on a message opens nothing, a long press opens the message sheet.
//
// No model call. Build first (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/hold-tap-e2e.ts [--web-port 5271 --t3-port 4871 --control-port 4872] [--out DIR] [--keep]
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
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5271" },
    "t3-port": { type: "string", default: "4871" },
    "control-port": { type: "string", default: "4872" },
    out: { type: "string", default: path.join(os.tmpdir(), "hold-tap-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hold-tap-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
/** Comfortably past --duration-hold (480 ms), and the 250 ms press comfortably short of it. */
const LONG_MS = 750;
const SHORT_MS = 250;
const MESSAGE = "Hold on to this message.";

let exitCode = 0;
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

  /** A Bot as the create flow makes one: folder, project, bot.json, pinned home thread, stored state. */
  async function makeBot(slug: string, name: string, color: string, pinned: boolean) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "A Bot to press on.", avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa hold-tap" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
    const state = { ...adopted, placement: { ...(adopted.placement as Record<string, unknown>), pinned }, generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { slug, threadId };
  }
  const chief = await makeBot("chief", "Chief of Staff", "#7c6cf2", true);
  const scout = await makeBot("scout", "Scout", "#0f9d8a", false);
  // A second pin: the phone home shows the pins grid from two pins on (a lone pin is a list row).
  await makeBot("inbox", "Inbox Triage", "#e8590c", true);
  // One echoed turn, so the chat has a message to press on.
  await withT3Script(t3(), (client) => client.send(chief.threadId, MESSAGE));
  for (const started = Date.now(); ; ) {
    const view = await withT3Script(t3(), (client) => client.thread(chief.threadId));
    if (!view.running && view.messages.some((message) => message.role === "assistant")) break;
    if (Date.now() - started > 120_000) throw new Error("the fake agent's echo never finished");
    await sleep(400);
  }

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const row = `[data-testid=roster-row][data-slug=${scout.slug}]`;
  const pin = `[data-testid=roster-pin][data-slug=${chief.slug}]`;
  const bubble = "[data-testid=user-message] [data-message-target]";
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  /** Where the page is and which sheet is open, a moment after a press. */
  const after = (label: string) => [
    { sleep: 900 },
    json(label, "return { path: location.pathname, rowSheet: !!document.querySelector('[data-testid=row-sheet]'), messageSheet: !!document.querySelector('[data-testid=message-sheet]') };"),
    { screenshot: path.join(out, `${label}-390.png`) },
  ];
  const home = [{ goto: `${web}/` }, { waitFor: row }, { waitFor: pin }, { sleep: 600 }];
  const chat = [{ goto: `${web}/bots/${chief.slug}` }, { waitFor: bubble }, { sleep: 1_000 }];
  const steps = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    { viewport: [390, 844] },
    { touch: true },
    ...home,
    json(
      "bundle",
      "const scripts = [...document.querySelectorAll('script[src]')].map((script) => script.getAttribute('src')); return { hold: getComputedStyle(document.documentElement).getPropertyValue('--duration-hold').trim(), vite: scripts.some((src) => src.includes('@vite')), entry: scripts.find((src) => /^\\/assets\\/index-[\\w-]+\\.js$/.test(src)) ?? null };",
    ),
    { tap: row },
    ...after("row-tap"),
    ...home,
    { tap: pin },
    ...after("pin-tap"),
    ...home,
    { tap: row, holdMs: SHORT_MS },
    ...after("row-short-press"),
    ...home,
    { tap: row, holdMs: LONG_MS },
    ...after("row-long-press"),
    ...home,
    { tap: pin, holdMs: LONG_MS },
    ...after("pin-long-press"),
    ...chat,
    { tap: bubble },
    ...after("message-tap"),
    // Afresh, so a sheet the tap opened can't swallow the long press.
    ...chat,
    { tap: bubble, holdMs: LONG_MS },
    ...after("message-long-press"),
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map((report.evals ?? []).map((value) => JSON.parse(value) as { label: string; value: Record<string, unknown> }).map((entry) => [entry.label, entry.value]));
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));

  const bundle = seen.get("bundle") as { hold?: string; vite?: boolean; entry?: string | null } | undefined;
  check(`the page is the production build (entry ${bundle?.entry ?? "none"}, --duration-hold reads ${JSON.stringify(bundle?.hold ?? null)})`, bundle?.vite === false && typeof bundle.entry === "string", bundle);
  type Seen = { readonly path?: string; readonly rowSheet?: boolean; readonly messageSheet?: boolean } | undefined;
  const opened = (label: string, slug: string) => {
    const value = seen.get(label) as Seen;
    return value?.path === `/bots/${slug}` && value.rowSheet === false;
  };
  const sheet = (label: string) => {
    const value = seen.get(label) as Seen;
    return value?.path === "/" && value.rowSheet === true;
  };
  check("a tap on a roster row opens its chat, no actions sheet", opened("row-tap", scout.slug), seen.get("row-tap"));
  check("a tap on a pin opens its chat, no actions sheet", opened("pin-tap", chief.slug), seen.get("pin-tap"));
  check(`a ${SHORT_MS} ms press on a row is still a tap`, opened("row-short-press", scout.slug), seen.get("row-short-press"));
  check(`a ${LONG_MS} ms long press on a row opens the actions sheet and stays home`, sheet("row-long-press"), seen.get("row-long-press"));
  check(`a ${LONG_MS} ms long press on a pin opens the actions sheet and stays home`, sheet("pin-long-press"), seen.get("pin-long-press"));
  const messageTap = seen.get("message-tap") as Seen;
  check("a tap on a message opens no sheet", messageTap?.path === `/bots/${chief.slug}` && messageTap.messageSheet === false, messageTap);
  const messageHold = seen.get("message-long-press") as Seen;
  check(`a ${LONG_MS} ms long press on a message opens the message sheet`, messageHold?.messageSheet === true, messageHold);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
