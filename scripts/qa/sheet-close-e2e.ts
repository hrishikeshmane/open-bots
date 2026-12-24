#!/usr/bin/env node
// A phone sheet keeps its words while it closes (research 29 WP1, T3 #21960). Under 640px a Dialog
// is a bottom sheet. The file viewer takes its title and body from the file its close clears
// (`setCurrent(null)`), so before the dialog, sheet and alert-dialog copies moved to the pin it slid
// away blank; the roster's Tag sheet keeps its last prompt by hand and must stay right. On a PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own
// ports; the shared :4773 is never touched) with the fake provider, the launcher serving THIS
// checkout's build of bot-web, in headless Chrome at 390×844 with touch, in dark and in light:
//
//   1. a file a Bot linked opens the viewer as a bottom sheet ("q3-summary.md", its table);
//   2. with animations at a tenth of their speed, tap Close; every frame samples the closing sheet:
//      it stays on screen for a while, and its title and table are there in every frame until it goes;
//   3. the same for the Tag sheet (a long press on a roster row, Tag, tap Cancel: "Tag Scout");
//   4. shots open and mid-close (`<sheet>-open-390-<theme>.png`, `<sheet>-closing-390-<theme>.png`).
//
// Every open and close is a touch tap, as on a phone: an overlay opened or closed with no pointer
// press (a key, or a script's element.click()) is instant on purpose (theme.css, "Keyboard-driven
// opens and closes never animate"), so a click here would test that rule, not the sheet.
//
// No model call. Build first (`node scripts/ws.mjs build @open-bots/bot-web`), then:
//
//   node scripts/qa/sheet-close-e2e.ts [--web-port 5055 --t3-port 4655 --control-port 4656] [--out DIR] [--keep]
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
    "web-port": { type: "string", default: "5055" },
    "t3-port": { type: "string", default: "4655" },
    "control-port": { type: "string", default: "4656" },
    out: { type: "string", default: path.join(os.tmpdir(), "sheet-close-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared dev stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "sheet-close-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const TITLE = "Tag Scout";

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

  /** A Bot as the create flow makes one: folder, project, bot.json, pinned home chat, stored state. */
  async function makeBot(slug: string, name: string, color: string) {
    const workspaceRoot = path.join(listing.ok ? listing.value.root : "", slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "A Bot to tag.", avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa sheet-close" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const adopted = botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>;
    const state = { ...adopted, placement: { ...(adopted.placement as Record<string, unknown>), pinned: false }, generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    return { workspaceRoot, threadId };
  }
  const scout = await makeBot("scout", "Scout", "#0f9d8a");
  await makeBot("chief", "Chief of Staff", "#7c6cf2");
  // A file the Bot made, and its reply linking it (as files-e2e does).
  fs.mkdirSync(path.join(scout.workspaceRoot, "out"), { recursive: true });
  fs.writeFileSync(path.join(scout.workspaceRoot, "out", "q3-summary.md"), "# Q3 summary\n\n| Region | Sales |\n| --- | --- |\n| EMEA | 1.2M |\n| AMER | 2.4M |\n");
  const reply = { steps: [{ say: "Here's the summary: [Q3 summary](out/q3-summary.md)" }] };
  await withT3Script(t3(), (client) => client.send(scout.threadId, `/script ${JSON.stringify(reply)}`));
  for (const started = Date.now(); ; ) {
    const view = await withT3Script(t3(), (client) => client.thread(scout.threadId));
    if (!view.running && view.messages.some((message) => message.role === "assistant" && message.text.includes("q3-summary"))) break;
    if (Date.now() - started > 120_000) throw new Error("the fake agent's reply never finished");
    await new Promise((resolve) => setTimeout(resolve, 400));
  }

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const row = "[data-testid=roster-row][data-slug=scout]";
  /** What a closing frame must still show: its title, and for the viewer, the table. */
  const sheets = [
    { name: "file-viewer", selector: "[data-testid=file-viewer]", title: "q3-summary.md", body: "[data-testid=file-viewer-markdown] table", close: { tap: "[data-testid=file-viewer] button[aria-label=Close]" } },
    { name: "tag-sheet", selector: "[data-testid=tag-dialog]", title: TITLE, body: null, close: { tap: "[data-testid=tag-dialog] [data-slot=dialog-footer] button[type=button]" } },
  ] as const;
  // Every frame from the close on: is the sheet there, closing, and what does it still show.
  const sampler = (selector: string, body: string | null) => `(() => {
    window.__sheetFrames = [];
    const started = performance.now();
    const tick = () => {
      const popup = document.querySelector(${JSON.stringify(selector)});
      window.__sheetFrames.push(popup ? { title: popup.querySelector("[data-slot=dialog-title]")?.textContent ?? null, body: ${body === null ? "true" : `!!popup.querySelector(${JSON.stringify(body)})`}, ending: popup.hasAttribute("data-ending-style") || popup.hasAttribute("data-closed") } : null);
      if (performance.now() - started < 6000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    return "sampling";
  })()`;
  const opener = {
    "file-viewer": [{ goto: `${web}/bots/scout` }, { waitFor: "[data-testid=assistant-message] [data-testid=file-card-preview]" }, { sleep: 800 }, { tap: "[data-testid=assistant-message] [data-testid=file-card-preview]" }, { waitFor: "[data-testid=file-viewer-markdown] table" }],
    "tag-sheet": [{ goto: `${web}/` }, { waitFor: row }, { sleep: 600 }, { tap: row, holdMs: 750 }, { waitFor: "[data-testid=sheet-action-tag]" }, { sleep: 500 }, { tap: "[data-testid=sheet-action-tag]" }, { waitFor: "[data-testid=tag-dialog]" }],
  };
  for (const theme of ["dark", "light"] as const) {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const steps: Array<Record<string, unknown>> = [{ dark: theme === "dark" }, { goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, { viewport: [390, 844] }, { touch: true }];
    for (const sheet of sheets) {
      steps.push(
        { playbackRate: 1 },
        ...opener[sheet.name],
        { sleep: 900 },
        { eval: `JSON.stringify({ label: "${sheet.name}:open", title: document.querySelector(${JSON.stringify(`${sheet.selector} [data-slot=dialog-title]`)})?.textContent ?? null, bottom: Math.round(innerHeight - document.querySelector(${JSON.stringify(sheet.selector)}).getBoundingClientRect().bottom) })` },
        { screenshot: path.join(out, `${sheet.name}-open-390-${theme}.png`) },
        { playbackRate: 0.1 },
        { eval: sampler(sheet.selector, sheet.body) },
        sheet.close,
        { sleep: 700 },
        { screenshot: path.join(out, `${sheet.name}-closing-390-${theme}.png`) },
        { sleep: 5_600 },
        { eval: `JSON.stringify({ label: "${sheet.name}:closing", frames: window.__sheetFrames, modality: document.documentElement.dataset.modality ?? null, gone: !document.querySelector(${JSON.stringify(sheet.selector)}) })` },
      );
    }
    const stepsFile = path.join(scratch, `steps-${theme}.json`);
    fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
    let report: { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
    } catch (error) {
      report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
    }
    check(`${theme}: the browser run finished`, !report.error, report.error);
    check(`${theme}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
    const seen = new Map((report.evals ?? []).filter((value): value is string => typeof value === "string" && value.startsWith("{")).map((value) => JSON.parse(value) as { label: string } & Record<string, unknown>).map((entry) => [entry.label, entry]));
    fs.writeFileSync(path.join(out, `seen-${theme}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    for (const sheet of sheets) {
      const open = seen.get(`${sheet.name}:open`) as { title?: string | null; bottom?: number } | undefined;
      check(`${theme} ${sheet.name}: opens as a bottom sheet titled "${sheet.title}"`, open?.title === sheet.title && open.bottom === 0, open);
      const closing = seen.get(`${sheet.name}:closing`) as { frames?: ReadonlyArray<{ title: string | null; body: boolean; ending: boolean } | null>; modality?: string | null; gone?: boolean } | undefined;
      const frames = closing?.frames ?? [];
      const ending = frames.filter((frame): frame is { title: string | null; body: boolean; ending: boolean } => frame !== null && frame.ending);
      check(`${theme} ${sheet.name}: after its close it stays on screen while it slides away (${ending.length} closing frames)`, ending.length >= 5, { frames: frames.length, modality: closing?.modality });
      const blank = ending.filter((frame) => frame.title !== sheet.title || !frame.body);
      check(`${theme} ${sheet.name}: every closing frame still shows "${sheet.title}"${sheet.body ? " and its table" : ""}`, ending.length > 0 && blank.length === 0, blank.slice(0, 3));
      check(`${theme} ${sheet.name}: then it goes`, closing?.gone === true && frames.at(-1) === null, { gone: closing?.gone });
    }
  }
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
