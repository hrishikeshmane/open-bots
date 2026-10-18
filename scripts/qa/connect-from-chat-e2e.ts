#!/usr/bin/env node
// Connect an app from the chat end to end (docs/hld/connect-from-chat.md), on a PRIVATE throwaway
// stack: this checkout's launcher, a scratch state dir, the server on --t3-port, its launcher API
// on --control-port, this checkout's built web app on --web-port; never 3773/3774 or the shared
// 4773/4779. The fake agent answers and the fake Executor holds the apps: no model call, no real
// sign-in. A headless browser drives bot-web.
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/connect-from-chat-e2e.ts [--t3-port 4861 --control-port 4862 --web-port 5261] [--shots DIR] [--keep]
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   request   `/script app-request`: the reply's openbots-app block is a card (the Bot's reason
//             quoted, what it asks for), no raw block in the text; "Give Scout Gmail…" opens the
//             grant editor for Gmail only, read on and nothing else; a block asking to send still
//             opens at read only; Sign in (fake Executor) signs Gmail in; Save gives read only
//             (the launcher's allowlist), the card says so, Continue sends one plain message and
//             the Bot answers it;
//   reconnect `/script app-reconnect`: a Slack call that failed for an expired sign-in shows
//             "Slack needs signing in again" with Reconnect; Reconnect signs it in again and the
//             card says so;
//   ceiling   an imported Bot that didn't ask for Gmail: the card says it can't have it, no button;
//   copy      no "T3" in any card or the dialog.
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

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4861" },
    "control-port": { type: "string", default: "4862" },
    "web-port": { type: "string", default: "5261" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's; 4773/4779/5174 the shared stack)`);
}
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-connect-e2e-")));
const webRoot = path.join(scratch, "web");
fs.cpSync(dist, webRoot, { recursive: true });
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

const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_PORT;
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const shots = values.shots ? path.resolve(values.shots) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });

/** The fake Executor: Gmail never signed in, Slack signed in (or, `slackExpired`, its sign-in expired). */
function fakeExecutor(slackExpired: boolean) {
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<Record<string, unknown>>; accountInfo: Record<string, unknown> };
  const gmail = fixture.apps.find((app) => app.slug === "gmail")!;
  gmail.failWith = "AccountRequired";
  gmail.accounts = {};
  const slack = fixture.apps.find((app) => app.slug === "slack")!;
  slack.accounts = { slack: ["acc_fake_acme_slack"] };
  fixture.accountInfo.acc_fake_acme_slack = { label: "Acme workspace", provider: "prv_fake_slack", method: "oauth", createdAt: "2026-10-16T09:00:00.000Z" };
  if (slackExpired) slack.failWith = "OAuthReconnectRequired";
  else delete slack.failWith;
  const file = path.join(scratch, `fixture-${slackExpired ? "expired" : "ok"}.json`);
  fs.writeFileSync(file, JSON.stringify(fixture));
  openbots("executor", "setup", "--fake", "--fixture", file);
}

/** A bundled fake-agent script as an inline `/script {…}` (the fake instance may run another checkout's agent). */
const inline = (name: string) => {
  const script = JSON.parse(fs.readFileSync(path.join(repo, "packages/fake-agent/scripts", `${name}.json`), "utf8")) as { title: string; steps: unknown };
  return `/script ${JSON.stringify({ title: script.title, steps: script.steps })}`;
};

const chrome = await launchChrome();
let stackUp = false;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]} (state ${scratch})`);
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot);
  stackUp = true;
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const environmentId = ((await (await fetch(`http://127.0.0.1:${values["t3-port"]}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  fakeExecutor(false);

  /** A Bot on the fake agent as the create flow makes one: folder, project, bot.json, pinned home thread, stored state. */
  const MODEL = { instanceId: "fake", model: "default" };
  const makeBot = async (slug: string, name: string, { imported = false } = {}) => {
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(`folder ${slug}: ${made.error}`);
    const folder = made.value.path;
    const spec = {
      specVersion: 1,
      id: slug,
      version: "1.0.0",
      name,
      description: "Connect-from-chat QA.",
      avatar: { shape: "squircle", color: "#7c6cf2" },
      persona: { soul: "", rules: "Be brief." },
      provenance: { createdWith: "open-bots qa connect-from-chat" },
      ...(imported ? { requiredConnectors: [{ app: "slack", classes: ["read"], reason: "Reads #team-ops" }] } : {}),
    };
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot: folder, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(folder, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: MODEL, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = adoptBotState({ slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, spec: spec as never, model: MODEL, now: new Date().toISOString() });
    const stored = await control.putBotState(slug, botStateJson(imported ? { ...state, trust: { origin: "imported" } } : state), { create: true });
    if (!stored.ok) throw new Error(`state ${slug}: ${stored.error}`);
    return { slug, threadId, folder };
  };
  const scout = await makeBot("scout", "Scout");
  const guest = await makeBot("guest-bot", "Guest", { imported: true });
  // Scout reads Slack already (granted while Slack was signed in), then Slack's sign-in expires.
  const slackGrant = await control.applyGrants("scout", { version: 1, apps: [{ slug: "slack", classes: ["read"] }] });
  check("setup: Scout may read Slack", slackGrant.ok, slackGrant.ok ? undefined : slackGrant.error);
  fakeExecutor(true);
  const catalog = await control.executorCatalog({ fresh: true });
  check(
    "setup: the fake Executor has Gmail not signed in and Slack's sign-in expired",
    catalog.ok && catalog.value.apps.find((app) => app.slug === "gmail")?.state === "not_connected" && catalog.value.apps.find((app) => app.slug === "slack")?.state === "unhealthy",
    catalog.ok ? catalog.value.apps.map((app) => `${app.slug}:${app.state}:${app.reason ?? ""}`) : catalog.error,
  );

  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await page.goto(pairLink);
  await page.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await sleep(1500);
  const shoot = async (name: string, selector: string) => {
    if (!shots) return;
    for (const [width, height, size] of [[1440, 900, "desktop-1440x900"], [390, 844, "phone-390x844"]] as const) {
      for (const dark of [false, true]) {
        await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
        await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
        await sleep(500);
        await page.evaluate(`${q(selector)}?.scrollIntoView({ block: "center" })`);
        await sleep(300);
        await page.screenshot(path.join(shots, `${name}-${size}-${dark ? "dark" : "light"}.png`));
      }
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
    await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  };
  const cardText = (selector = "[data-testid=app-request-card]") => page.evaluate(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((el) => el.textContent).join(" | ")`) as Promise<string>;

  // ---- request: the card, the editor at read only, sign in, save, Continue ----------------------
  await page.goto(`${web}/bots/${scout.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  await withT3Script(t3(), (client) => client.send(scout.threadId, inline("app-request")));
  await page.waitFor("[data-testid=app-request-card][data-state=ask]", { timeout: 30_000 }).catch(async (error) => {
    // What the chat shows instead (the card's state and words), for the failure line.
    const seen = await page.evaluate(`JSON.stringify({ cards: [...document.querySelectorAll("[data-testid=app-request-card]")].map((el) => [el.dataset.state, el.textContent]), chat: document.querySelector("[data-testid=chat-view]")?.innerText.slice(-1500) })`);
    throw new Error(`${(error as Error).message}: ${seen}`);
  });
  const asked = await cardText();
  check("request: the reply's block is a card: Scout asks for Gmail, its reason quoted, what it asks for", /Scout asks for Gmail/.test(asked) && /To read your unread mail and summarize it/.test(asked) && /It asks to: read/.test(asked), asked);
  const replyText = (await page.evaluate(`[...document.querySelectorAll("[data-testid=assistant-message]")].map((el) => el.textContent).join(" | ")`)) as string;
  check("request: the reply's text keeps its words and drops the raw block", /I can't reach Gmail yet/.test(replyText) && !/openbots-app/.test(replyText), replyText.slice(0, 300));
  check("request: the card says Scout has no access, and only the owner can give it", /Scout has no access to Gmail/.test(asked) && /Only you can give a Bot an app/.test(asked), asked);
  await shoot("app-request", "[data-testid=app-request-card]");
  await page.click("[data-testid=app-request-give]");
  await page.waitFor("[data-testid=app-grant-editor]"); // the editor mounts once the grant was read again
  const editor = (await page.evaluate(`(() => {
    const dialog = ${q("[data-testid=app-grant-dialog]")};
    const cards = [...dialog.querySelectorAll("[data-testid=grant-card]")].map((el) => el.dataset.app);
    const on = [...dialog.querySelectorAll("[role=switch]")].filter((el) => el.getAttribute("aria-checked") === "true").map((el) => el.dataset.testid);
    return { cards, on, read: !!dialog.querySelector("[data-testid=grant-read]"), remove: !!dialog.querySelector("[data-testid=remove-app]"), text: dialog.textContent };
  })()`)) as { cards: Array<string>; on: Array<string>; read: boolean; remove: boolean; text: string };
  check("request: the dialog is the grant editor for Gmail alone: read on, write, send and delete off, no Remove", JSON.stringify(editor.cards) === '["gmail"]' && editor.read && editor.on.length === 0 && !editor.remove, editor);
  check("request: Gmail isn't signed in yet: the dialog offers Sign in", /Nobody is signed in to Gmail yet/.test(editor.text) && !!(await page.evaluate(`!!${q("[data-testid=app-grant-sign-in-button]")}`)), editor.text.slice(0, 300));
  await shoot("app-grant-dialog", "[data-testid=app-grant-dialog]");
  await page.click("[data-testid=app-grant-sign-in-button]");
  await page.waitFor(() => /Signed in/.test(document.querySelector("[data-testid=app-grant-sign-in]")?.textContent ?? "") || !document.querySelector("[data-testid=app-grant-sign-in]"), { timeout: 20_000 });
  check("request: Sign in (the fake Executor) signs Gmail in", true);
  await page.click("[data-testid=app-grant-save]");
  await page.waitFor("[data-testid=app-request-card][data-state=done]", { timeout: 20_000 });
  const grant = await control.connectors("scout");
  const gmail = grant.ok ? grant.value.allowlist?.apps.find((app) => app.slug === "gmail") : null;
  check("request: Save gave Scout Gmail at read only (the launcher's allowlist), Slack kept", JSON.stringify(gmail?.classes) === '["read"]' && (grant.ok && grant.value.allowlist?.apps.some((app) => app.slug === "slack")) === true, grant.ok ? grant.value.allowlist : grant.error);
  const done = await cardText();
  check("request: the card says Scout can read Gmail now, with Continue", /Scout can read in Gmail/.test(done) && !!(await page.evaluate(`!!${q("[data-testid=app-request-continue]")}`)), done);
  await shoot("app-request-granted", "[data-testid=app-request-card][data-state=done]");
  await page.click("[data-testid=app-request-continue]");
  const continued = await until(
    "the Continue message and an answer",
    async () => (await withT3Script(t3(), (client) => client.threadChat(scout.threadId))) as { items: Array<{ kind: string; text?: string }> },
    (chat) => {
      const index = chat.items.findIndex((item) => item.kind === "user" && item.text === "I gave you access to Gmail (read). Please go on.");
      return index >= 0 && chat.items.slice(index + 1).some((item) => item.kind === "assistant");
    },
    30_000,
  );
  check("request: Continue sends one plain message, and the Bot answers it", continued.items.filter((item) => item.kind === "user" && item.text?.startsWith("I gave you access to Gmail")).length === 1);
  check("request: the card has no Continue once used", !(await page.evaluate(`!!${q("[data-testid=app-request-continue]")}`)));

  // A Bot asking to send: the editor still opens at read only.
  const SEND = `/script ${JSON.stringify({ title: "App request asking to send", steps: [{ say: "I need to send from Gmail.\n\n```openbots-app\n{\"app\": \"google-calendar\", \"why\": \"To invite Sam.\", \"access\": [\"read\", \"send\"]}\n```" }] })}`;
  await withT3Script(t3(), (client) => client.send(scout.threadId, SEND));
  await page.waitFor(() => [...document.querySelectorAll("[data-testid=app-request-card][data-state=ask]")].some((el) => /Google Calendar/.test(el.textContent ?? "")), { timeout: 30_000 });
  const askSend = await cardText("[data-testid=app-request-card][data-state=ask]");
  check("request: a block asking to send shows it (read and send), as words only", /It asks to: read and send/.test(askSend), askSend);
  await page.evaluate(`[...document.querySelectorAll("[data-testid=app-request-card][data-state=ask]")].find((el) => /Google Calendar/.test(el.textContent)).querySelector("[data-testid=app-request-give]").click()`);
  await page.waitFor("[data-testid=app-grant-editor]"); // the editor mounts once the grant was read again
  const sendEditor = (await page.evaluate(`(() => { const d = ${q("[data-testid=app-grant-dialog]")}; return { on: [...d.querySelectorAll("[role=switch]")].filter((el) => el.getAttribute("aria-checked") === "true").length, text: d.textContent }; })()`)) as { on: number; text: string };
  check("request: ...and the editor opens with only read on; send is the owner's to turn on", sendEditor.on === 0 && /only read is on to start/.test(sendEditor.text), sendEditor);
  await page.evaluate(`[...document.querySelectorAll("[data-testid=app-grant-dialog] button")].find((el) => el.textContent.trim() === "Cancel").click()`);
  await sleep(500);

  // ---- reconnect: a failed Slack call, Slack's sign-in expired ---------------------------------
  await withT3Script(t3(), (client) => client.send(scout.threadId, inline("app-reconnect")));
  await page.waitFor("[data-testid=app-request-card][data-state=attention]", { timeout: 30_000 });
  const expired = await cardText("[data-testid=app-request-card][data-state=attention]");
  check("reconnect: a failed Slack call shows \"Slack needs signing in again\", with Reconnect", /Slack needs signing in again/.test(expired) && !!(await page.evaluate(`!!${q("[data-testid=app-request-reconnect]")}`)), expired);
  await shoot("app-reconnect", "[data-testid=app-request-card][data-state=attention]");
  await page.click("[data-testid=app-request-reconnect]");
  await page.waitFor(() => [...document.querySelectorAll("[data-testid=app-request-card]")].some((el) => /Slack is signed in/.test(el.textContent ?? "")), { timeout: 30_000 });
  check("reconnect: Reconnect signs Slack in again and the card says so", true);

  // ---- ceiling: an imported Bot that didn't ask for Gmail ----------------------------------------
  await page.goto(`${web}/bots/${guest.slug}`);
  await page.waitFor("[data-testid=chat-view]", { timeout: 30_000 });
  await withT3Script(t3(), (client) => client.send(guest.threadId, inline("app-request")));
  await page.waitFor("[data-testid=app-request-card][data-state=blocked]", { timeout: 30_000 });
  const ceiling = await cardText("[data-testid=app-request-card][data-state=blocked]");
  check("ceiling: an imported Bot that didn't ask for Gmail can't have it, and the card offers nothing", /imported Bot that didn't ask for Gmail/.test(ceiling) && !(await page.evaluate(`!!${q("[data-testid=app-request-give]")}`)), ceiling);
  await shoot("app-request-ceiling", "[data-testid=app-request-card][data-state=blocked]");
  const guestGrant = await control.connectors("guest-bot");
  check("ceiling: nothing was granted to it", !guestGrant.ok || guestGrant.value.allowlist === null || guestGrant.value.allowlist.apps.length === 0, guestGrant.ok ? guestGrant.value.allowlist : guestGrant.error);

  check("copy: no \"T3\" on any card", !/\bT3\b/.test(`${asked} ${done} ${askSend} ${expired} ${ceiling} ${editor.text} ${sendEditor.text}`));
  check("no page errors", page.consoleErrors.filter((line) => !/favicon|ResizeObserver/.test(line)).length === 0, page.consoleErrors.slice(0, 5));
} catch (error) {
  failures += 1;
  say(`FAIL ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  await chrome.close();
  if (stackUp) {
    try {
      openbots("stop");
    } catch {
      // not running
    }
  }
  if (values.keep) say(`kept ${scratch}`);
  else fs.rmSync(scratch, { recursive: true, force: true });
}
say(failures === 0 ? "connect-from-chat e2e: all checks passed" : `connect-from-chat e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
