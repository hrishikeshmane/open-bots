#!/usr/bin/env node
// Pictures, and the checks behind them, of a computer whose `codex` is a wrapper that can't start with
// the Bots' own home (it looks for its files in the person's): what Settings' Codex row says and links,
// that a Codex Bot's message is refused with the same words, and that a Claude Bot still answers. The
// wrapper is a stand-in; Claude Code is the real one on a loopback stub model; no sign-in, no model.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/codex-wrapper-shots.ts --out DIR [--claude <native binary>] [--t3-port 4893 --control-port 4894 --web-port 5293]
//
// DIR/<settings-closed|settings|codex-bot|claude-bot>-<1440|390>-<light|dark>.png. Everything runs in a sealed
// namespace (fixtures/offline-namespace.mjs), in a scratch state and home. Exit 1: a check failed.
import "../lib/privateHome.mjs";

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { connectFirstBot, enterStubStack, removeRoot, serverToken, sleep, startStubStack, textIn, until, writeInChat, type Page } from "./fixtures/claude-stub-stack.ts";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    out: { type: "string" },
    claude: { type: "string" },
    "t3-port": { type: "string", default: "4893" },
    "control-port": { type: "string", default: "4894" },
    "web-port": { type: "string", default: "5293" },
  },
});
if (!values.out) throw new Error("--out <dir> is required");
const { native } = enterStubStack(self, values.claude);
const out = path.resolve(values.out);
fs.mkdirSync(out, { recursive: true });
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${JSON.stringify(detail).slice(0, 900)})`}\n`);
};

const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obcw-")));
const ports = { t3: values["t3-port"]!, control: values["control-port"]!, web: values["web-port"]! };
const stack = await startStubStack({ repo, root, ports, native: native.path });
try {
  // The person's `codex`, in a usual install folder: a wrapper that only knows its files by $HOME.
  const bin = path.join(stack.home, ".local", "bin");
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(path.join(bin, "codex"), '#!/bin/sh\n[ -e "$HOME/.corp-tool/codex" ] || { echo "corp-tool: no install in ~/.corp-tool" >&2; exit 9; }\nexec "$HOME/.corp-tool/codex" "$@"\n', { mode: 0o755 });
  stack.openbots("restart", "--port", ports.t3, "--control-port", ports.control, "--web-port", ports.web, "--with-claude", "--with-codex");
  const found = await until(async () => {
    const answer = await stack.control.codexBots();
    return answer.ok && answer.value.sandbox.available === false;
  }, 120_000);
  const answer = await stack.control.codexBots();
  check("the launcher says the wrapper can't start, in its own words", found && answer.ok && answer.value.sandbox.wrapperStuck === true && /corp-tool: no install/.test(answer.value.sandbox.problem ?? ""), answer.ok ? answer.value.sandbox : answer.error);

  const page = await stack.open({ name: "1440-light", width: 1440, height: 900, dark: false });
  try {
    await connectFirstBot(stack, page);
  } catch (error) {
    await page.screenshot(path.join(out, "failed-first-steps.png"));
    throw new Error(`the first steps stopped at ${await page.evaluate("location.href")}: ${await textIn(page, "body")}`, { cause: error });
  }
  const claudeBot = (await page.evaluate("location.pathname")) as string;
  // A Bot on Codex, as one made before the wrapper was there.
  const model = { instanceId: "codex-bots", model: "gpt-5.5" };
  const slug = "on-codex";
  const made = await stack.control.createBotFolder(slug);
  if (!made.ok) throw new Error(made.error);
  const t3 = serverToken(stack);
  const environmentId = ((await (await fetch(`${stack.t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "On Codex", description: "A Bot on Codex.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa codex wrapper" } };
  const projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: made.value.path, title: spec.name }));
  fs.writeFileSync(path.join(made.value.path, "bot.json"), `${JSON.stringify(spec, null, 2)}\n`);
  const homeThreadId = await withT3Script(t3, (client) => client.launchThread({ projectId, title: spec.name, model, runtimeMode: "approval-required" }));
  const saved = await stack.control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: made.value.path, homeThreadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
  if (!saved.ok) throw new Error(saved.error);

  const shown = async (at: Page, view: { readonly width: number; readonly height: number }, dark: boolean, name: string) => {
    await at.send("Emulation.setDeviceMetricsOverride", { width: view.width, height: view.height, deviceScaleFactor: view.width < 768 ? 2 : 1, mobile: view.width < 768 });
    await at.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'noop'`);
    await sleep(900);
    const over = (await at.evaluate("document.scrollingElement.scrollWidth - document.documentElement.clientWidth")) as number;
    check(`${name} at ${view.width}, ${dark ? "dark" : "light"}: no wider than its window`, over <= 0, over);
    await at.screenshot(path.join(out, `${name}-${view.width}-${dark ? "dark" : "light"}.png`));
  };
  for (const view of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    await page.send("Emulation.setDeviceMetricsOverride", { width: view.width, height: view.height, deviceScaleFactor: 1, mobile: view.width < 768 });
    // The Codex card closed, as Settings opens: its line whole beside Re-check.
    await page.goto(`${stack.web}/settings#usage`);
    await page.waitFor("[data-testid=provider-codex]", { timeout: 60_000 });
    await until(async () => /can't start/.test(await textIn(page, "[data-testid=provider-codex]")), 30_000);
    await page.evaluate("(() => { document.querySelector('[data-testid=provider-codex]').scrollIntoView({ block: 'center' }); return 'ok'; })()");
    const closed = (await page.evaluate("(() => { const card = document.querySelector('[data-testid=provider-codex]'); const line = card.querySelector('[data-slot=provider-headline]'); return { open: card.dataset.open, says: line.textContent, cut: line.scrollHeight > line.clientHeight + 1 }; })()")) as { open: string; says: string; cut: boolean };
    check(`the closed Codex card at ${view.width}: its whole line shows`, closed.open === "false" && !closed.cut && closed.says === "Needs attention · Codex can't start", closed);
    for (const dark of [false, true]) await shown(page, view, dark, "settings-closed");

    await page.goto(`${stack.web}/settings?row=codex#usage`);
    await page.waitFor("[data-testid=check-codex-sandbox]", { timeout: 60_000 });
    await page.evaluate("(() => { const row = document.querySelector('[data-testid=check-codex-sandbox]'); if (!row.querySelector('[data-testid=check-codex-sandbox-detail]')) row.querySelector('[data-check-toggle]').click(); row.scrollIntoView({ block: 'center' }); return 'ok'; })()");
    await page.waitFor("[data-testid=check-codex-sandbox-guide]", { timeout: 10_000 });
    const row = await textIn(page, "[data-testid=check-codex-sandbox]");
    const summary = await textIn(page, "[data-testid=check-codex-sandbox] [data-check-toggle]");
    check(`settings at ${view.width}: the row in plain words`, /Your Codex needs one more setting before Bots can use it/.test(summary) && !/OPEN_BOTS|corp-tool/.test(summary), summary);
    check(`settings at ${view.width}, opened: what to do, the wrapper's words, the guide`, /Codex can't start/.test(row) && /OPEN_BOTS_HOME_POINTERS/.test(row) && /corp-tool: no install/.test(row) && /See the steps in the guide/.test(row), row);
    const link = (await page.evaluate("(() => { const r = document.querySelector('[data-testid=check-codex-sandbox-guide]').getBoundingClientRect(); return { height: Math.round(r.height), width: Math.round(r.width) }; })()")) as { height: number };
    if (view.width < 768) check("settings at 390: the guide's link is 44 px tall", link.height >= 44, link);
    for (const dark of [false, true]) await shown(page, view, dark, "settings");

    await page.goto(`${stack.web}/bots/${slug}`);
    await page.waitFor("[data-testid=codex-blocked]", { timeout: 60_000 });
    const pressed = await writeInChat(page, "Hello?");
    await sleep(1500);
    const chat = await textIn(page, "[data-testid=chat-view], [data-testid=app-shell]");
    // The toast is in a layer of its own, not in the chat.
    const toast = (await page.evaluate("document.querySelector('[data-slot=toast-viewport] [data-slot=toast-title]')?.textContent ?? null")) as string | null;
    const banner = await textIn(page, "[data-testid=codex-blocked]");
    check(`a Codex Bot at ${view.width}: the banner says it once, in one line`, banner.replace(/\s+/g, " ").trim() === "Codex can't start Your Codex needs one more setting before Bots can use it. See Settings › Models and usage › Codex.", banner);
    const runs = (await withT3Script(t3, (client) => client.threadChat(homeThreadId))).runs.length;
    check(`a Codex Bot at ${view.width}: its message is refused with what to do, and nothing runs`, toast === "Not sent: Codex can't start. See Settings › Models and usage › Codex." && !/OPEN_BOTS|corp-tool/.test(chat) && runs === 0, { pressed, runs, toast, chat: chat.slice(-700) });
    for (const dark of [false, true]) await shown(page, view, dark, "codex-bot");

    await page.goto(`${stack.web}${claudeBot}`);
    await page.waitFor("[data-testid=composer-input]", { timeout: 60_000 });
    const before = stack.stub.turns.length;
    const sent = await writeInChat(page, `Still there at ${view.width}?`);
    const replied = await until(() => stack.stub.turns.length > before, 60_000);
    await sleep(2500);
    check(`a Claude Bot at ${view.width} still answers`, sent && replied && (await page.evaluate("!document.querySelector('[data-testid=codex-blocked]')")) === true, { sent, turns: stack.stub.turns.length - before });
    for (const dark of [false, true]) await shown(page, view, dark, "claude-bot");
  }
} finally {
  await stack.stop();
  removeRoot(root);
}
process.stdout.write(`${failures === 0 ? "every check passed" : `${failures} failed`}; pictures in ${out}\n`);
process.exit(failures === 0 ? 0 : 1);
