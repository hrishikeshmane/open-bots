#!/usr/bin/env node
// Continue on a chat's app card while the Bot's chat still has to restart for the app, on a PRIVATE throwaway
// stack with the built web app, the fake agent and the fake Executor (no model call, no real sign-in). A
// message sent as the restart lands is cut off, so each case holds the restart back and presses Continue the
// moment it can be pressed.
//
//   tab     two tabs on one chat, signed in to the app in the second and saved in the first: Continue in the
//           second while the first tab's restart is on its way
//   sooner  the same, Continue before the first tab has asked for the restart
//   busy    the chat was busy at Save: Continue the moment it is quiet, before the restart kept for it has run
//   during  Continue while the chat is still busy: not sent, the card says so; pressed again once quiet, it goes
//   refused the restart fails, at Save and at Continue: not sent, the card says so; pressed again once it works, it goes
//
// Each: the message is sent once, answered whole, and by a session started after Save (an older one has no app).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/continue-restart-e2e.ts [--t3-port 4965 --control-port 4966 --web-port 5365] [--only tab,busy] [--dist DIR] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4965" }, "control-port": { type: "string", default: "4966" }, "web-port": { type: "string", default: "5365" }, only: { type: "string" }, dist: { type: "string" }, keep: { type: "boolean", default: false } } });
const wanted = (name: string) => values.only === undefined || values.only.split(",").includes(name);
const dist = path.resolve(values.dist ?? path.join(repo, "apps/bot-web/dist"));
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app: run `node scripts/ws.mjs build @open-bots/bot-web` first");
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-continue-")));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT"]) delete env[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env: env as NodeJS.ProcessEnv, maxBuffer: 16 * 1024 * 1024 });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (label: string, ok: boolean, detail?: unknown) => {
  process.stdout.write(`${ok ? "ok  " : "FAIL"} ${label}${ok || detail === undefined ? "" : `\n     ${JSON.stringify(detail).slice(0, 900)}`}\n`);
  if (!ok) failures += 1;
};

const chrome = await launchChrome();
type Page = Awaited<ReturnType<typeof chrome.newPage>>;
let up = false;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", dist);
  up = true;
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>> };
  const gmailApp = fixture.apps.find((app) => app.slug === "gmail")!;
  gmailApp.failWith = "AccountRequired";
  gmailApp.accounts = {};
  fs.writeFileSync(path.join(scratch, "fixture.json"), JSON.stringify(fixture));
  openbots("executor", "setup", "--fake", "--fixture", path.join(scratch, "fixture.json"));
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`http://127.0.0.1:${values["t3-port"]}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const t3 = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token };
  const model = { instanceId: "fake", model: "default" };
  const makeBot = async (slug: string, name: string) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(made.error);
    const folder = made.value.path;
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Continue QA.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa continue" } };
    const projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3, (client) => client.writeFile(folder, "bot.json", JSON.stringify(spec)));
    const threadId = await withT3Script(t3, (client) => client.launchThread({ projectId, title: name, model, runtimeMode: "approval-required" }));
    await withT3Script(t3, (client) => client.pinThread(threadId));
    const stored = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
    if (!stored.ok) throw new Error(stored.error);
    return { slug, threadId };
  };
  const send = (threadId: string, steps: Array<unknown>) => withT3Script(t3, (client) => client.send(threadId, `/script ${JSON.stringify({ title: "continue", steps })}`));
  const ASK = { say: 'I need your mail.\n\n```openbots-app\n{"app": "gmail", "why": "To read your unread mail.", "access": ["read"]}\n```' };

  let link: string | null = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0] ?? null;
  /** A page on a Bot's chat whose restarts of a chat reach the server `holdMs` late, as on a slow connection. */
  const open = async (slug: string, holdMs = 0): Promise<Page> => {
    const page = await chrome.newPage({ width: 1440, height: 900 });
    await page.send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(() => { const send = WebSocket.prototype.send; window.__held = 0; window.__refuse = false; WebSocket.prototype.send = function (data) { if (window.__refuse && typeof data === "string" && data.includes("provider-session.detach")) { window.__held += 1; data = data.replace("provider-session.detach", "provider-session.none"); } if (${holdMs} > 0 && /detach/i.test(typeof data === "string" ? data : new TextDecoder().decode(data))) { window.__held += 1; setTimeout(() => send.call(this, data), ${holdMs}); return; } send.call(this, data); }; })()`,
    });
    if (link !== null) {
      await page.goto(link);
      link = null;
      await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
      await sleep(1_000);
    }
    await page.goto(`${web}/bots/${slug}`);
    await page.waitFor("[data-testid=app-request-card]", { timeout: 30_000 });
    return page;
  };
  /** Presses Continue in the frame it can be pressed; how long that took. */
  const continueAtOnce = (page: Page) =>
    page.evaluate(`new Promise((resolve, reject) => { const began = performance.now(); const look = setInterval(() => { const button = document.querySelector("[data-testid=app-request-continue]"); if (button && !button.disabled && button.getAttribute("aria-disabled") !== "true") { clearInterval(look); button.click(); resolve(Math.round(performance.now() - began)); } else if (performance.now() - began > 30000) { clearInterval(look); reject(new Error("no Continue in 30 s: " + document.querySelector("[data-testid=app-request-card]")?.innerText)); } }, 4); })`);
  const openEditor = async (page: Page) => {
    await page.waitFor("[data-testid=app-request-give]", { timeout: 20_000 });
    await page.click("[data-testid=app-request-give]");
    await page.waitFor("[data-testid=app-grant-editor]");
  };
  const signIn = async (page: Page) => {
    await page.click("[data-testid=app-grant-sign-in-button]");
    await page.waitFor(() => /Signed in/.test(document.querySelector("[data-testid=app-grant-sign-in]")?.textContent ?? "") || !document.querySelector("[data-testid=app-grant-sign-in]"), { timeout: 20_000 });
  };
  /** What came of the Continue: its message, and whether the Bot answered it whole. */
  const outcome = async (threadId: string) => {
    type Item = { readonly kind: string; readonly text?: string; readonly message?: string; readonly runId?: string | null; readonly status?: string };
    let last: ReadonlyArray<Item> = [];
    for (const until = Date.now() + 25_000; Date.now() < until; await sleep(300)) {
      const chat = await withT3Script(t3, (client) => client.threadChat(threadId as never));
      const items = chat.items as unknown as ReadonlyArray<Item>;
      const from = items.findIndex((item) => item.kind === "user" && item.text?.startsWith("I gave you access to Gmail (read). Please go on.") === true);
      last = from < 0 ? [] : items.slice(from);
      if (last.some((item) => item.kind === "error") || last.some((item) => item.kind === "assistant" && (item.text ?? "").length > 0)) break;
    }
    await sleep(1_500);
    const answer = last.find((item) => item.kind === "assistant");
    const session = (await attempts(threadId)).find((attempt) => attempt.runId === answer?.runId)?.nativeThreadId ?? null;
    const shown = last.map((item) => `${item.kind}: ${(item.text ?? item.message ?? "").slice(0, 90)}`);
    return { answered: last.some((item) => item.kind === "assistant") && !last.some((item) => item.kind === "error"), sent: last.filter((item) => item.kind === "user").length, session, shown };
  };
  /** The agent's own session behind each run: a restart keeps the chat's session id and starts a new one of these. */
  type Projection = { readonly attempts: ReadonlyArray<{ readonly runId: string; readonly nativeThreadId?: string | null }> };
  const attempts = async (threadId: string) => ((await withT3Script(t3, (client) => client.projection(threadId as never))) as unknown as Projection).attempts;
  const sessions = async (threadId: string) => (await attempts(threadId)).map((attempt) => attempt.nativeThreadId ?? "");
  const idle = async (threadId: string) => {
    for (const until = Date.now() + 25_000; Date.now() < until; await sleep(100)) {
      const projection = (await withT3Script(t3, (client) => client.projection(threadId as never))) as unknown as { readonly runs: ReadonlyArray<{ readonly status: string }> };
      if (projection.runs.length > 0 && !projection.runs.some((run) => /preparing|starting|running|waiting|queued/.test(run.status))) return;
    }
    throw new Error("the chat never got quiet");
  };

  const verdict = (name: string, said: Awaited<ReturnType<typeof outcome>>, before: ReadonlyArray<string>) => {
    check(`${name}: Continue is answered whole, once`, said.answered && said.sent === 1, said);
    check(`${name}: by a session that has the app (started after Save)`, said.session !== null && !before.includes(said.session), { before, said });
  };

  // ---- tab, sooner
  for (const name of (["tab", "sooner"] as const).filter(wanted)) {
    const bot = await makeBot(name, name === "tab" ? "Relay" : "Sooner");
    await send(bot.threadId, [ASK]);
    await idle(bot.threadId);
    const before = await sessions(bot.threadId);
    const first = await open(name, name === "tab" ? 900 : 0);
    const second = await open(name);
    await openEditor(second);
    // Signed in once is signed in for every Bot: the second time around, the second tab signs in again.
    await signIn(second);
    await second.evaluate(`[...document.querySelectorAll("[data-testid=app-grant-dialog] button")].find((el) => el.textContent.trim() === "Cancel").click()`);
    await openEditor(first);
    if (name === "sooner") {
      const pressed = continueAtOnce(second);
      await first.click("[data-testid=app-grant-save]");
      await pressed;
    } else {
      await first.click("[data-testid=app-grant-save]");
      await first.waitFor(() => (window as unknown as { __held: number }).__held > 0, { timeout: 20_000 });
      await continueAtOnce(second);
    }
    verdict(name, await outcome(bot.threadId), before);
    await first.close();
    await second.close();
    // Gmail signed out again, for the next.
    const listed = await control.executorCatalog({ fresh: true });
    const gmail = listed.ok ? listed.value.apps.find((app) => app.slug === "gmail") : undefined;
    if (gmail?.accounts[0] && name === "tab") await control.disconnectAccount({ app: gmail.id, requirement: gmail.requirements[0]!.name, account: gmail.accounts[0].id });
  }

  // ---- busy, during
  for (const name of (["busy", "during"] as const).filter(wanted)) {
    const bot = await makeBot(name, name === "busy" ? "Busy" : "During");
    await send(bot.threadId, [ASK]);
    await idle(bot.threadId);
    const before = await sessions(bot.threadId);
    const page = await open(name, 900);
    await openEditor(page);
    if (await page.evaluate(`document.querySelector("[data-testid=app-grant-sign-in-button]") !== null`)) await signIn(page);
    await send(bot.threadId, [{ say: "On it." }, { wait: 5_000 }, { say: "Done with that." }]);
    await page.waitFor(() => /On it\./.test(document.querySelector("[data-testid=chat-feed]")?.textContent ?? ""), { timeout: 20_000 });
    await page.click("[data-testid=app-grant-save]");
    // The dialog goes as the grant arrives; Continue can be pressed once Save has asked for the restart.
    await page.waitFor(() => /once its chat is quiet/.test(document.querySelector("[data-testid=app-request-card]")?.textContent ?? ""), { timeout: 20_000 }).catch(() => undefined);
    const card = (await page.evaluate(`document.querySelector("[data-testid=app-request-card]").innerText`)) as string;
    check(`${name}: saved while the chat is busy, the card says it picks the app up once quiet`, /once its chat is quiet/.test(card), card);
    if (name === "during") {
      await continueAtOnce(page);
      await page.waitFor(() => /still busy/.test(document.querySelector("[data-testid=app-request-card]")?.textContent ?? ""), { timeout: 10_000 });
      check("during: nothing is sent into the session without the app, and the card says why", !JSON.stringify((await withT3Script(t3, (client) => client.threadChat(bot.threadId as never))).items).includes("I gave you access"));
    }
    await idle(bot.threadId);
    await continueAtOnce(page);
    verdict(name, await outcome(bot.threadId), before);
    if (name === "busy") {
      // The restart kept for the chat runs once it has been quiet for 2 s: it cuts nothing.
      await sleep(3_500);
      check("busy: and still is after the kept restart", (await outcome(bot.threadId)).answered);
    }
    await page.close();
  }

  // ---- refused
  if (wanted("refused")) {
    const bot = await makeBot("refused", "Refused");
    await send(bot.threadId, [ASK]);
    await idle(bot.threadId);
    const before = await sessions(bot.threadId);
    const page = await open("refused");
    await openEditor(page);
    if (await page.evaluate(`document.querySelector("[data-testid=app-grant-sign-in-button]") !== null`)) await signIn(page);
    await page.evaluate("window.__refuse = true");
    await page.click("[data-testid=app-grant-save]");
    await continueAtOnce(page);
    const said = await page.waitFor(() => /couldn't start again/.test(document.querySelector("[data-testid=app-request-card]")?.textContent ?? ""), { timeout: 10_000 }).then(() => true, () => false);
    await sleep(1_000);
    const items = JSON.stringify((await withT3Script(t3, (client) => client.threadChat(bot.threadId as never))).items);
    check("refused: the restart was asked for and failed", ((await page.evaluate("window.__held")) as number) > 0);
    check("refused: nothing is sent into the session without the app, and the card says why", said && !items.includes("I gave you access"), { said, card: await page.evaluate(`document.querySelector("[data-testid=app-request-card]").innerText`), before, after: await sessions(bot.threadId) });
    await page.evaluate("window.__refuse = false");
    if (said) await continueAtOnce(page);
    verdict("refused", await outcome(bot.threadId), before);
    await page.close();
  }
} catch (error) {
  failures += 1;
  process.stdout.write(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`);
} finally {
  await chrome.close();
  if (up) {
    try {
      openbots("stop");
    } catch {
      // not running
    }
  }
  if (values.keep) process.stdout.write(`kept ${scratch}\n`);
  else removeState(scratch);
}
process.stdout.write(failures === 0 ? "all checks passed\n" : `${failures} failed\n`);
process.exit(failures === 0 ? 0 : 1);
