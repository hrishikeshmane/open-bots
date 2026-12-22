#!/usr/bin/env node
// Codex honesty (v0.6 V5) end to end through REAL T3 with a STUB model: no model call, no
// credentials. A private throwaway T3 (this checkout's launcher, a scratch state dir under the dev
// root, T3 on --t3-port, control API on --control-port; never 3773/3774 or the shared 4773/4779)
// runs codex-bots on the native Codex binary with `model_provider` at a loopback Responses stub.
// In one Codex Bot's chat:
//   U. a plain reply (the stub reports usage, as the Responses API does): T3 records the turn's
//      tokens, and bot-web's Bot settings › Notifications shows them (not "no tokens");
//   M. the chat moved to another model T3 lists for codex-bots, which the stub refuses as the
//      OpenAI API does (404 `model_not_found`): the run fails at once, and bot-web's chat shows the
//      "This model isn't available" card, never silence. Codex can't move that chat to another model
//      (it compacts on the refused one first), so the card offers "Start fresh on <model>";
//   F. Start fresh: the Bot moves, a new chat opens on that model with the failed message in its
//      composer (not sent); sending it gets a reply, shown live in that tab.
// --dump DIR writes T3's projections after each step (unit-test fixtures).
// --real: the same two turns on REAL Codex (the host's own sign-in, as codex-bots-real.ts), exactly
// three tiny model calls: U on the smallest model listed, M on --bad-model (the gpt-6-luna
// observation, PLAN.md), F's reply in the fresh chat; no stub, nothing refused by us.
//
//   node scripts/ws.mjs build @open-bots/bot-web                              # the production build (B1)
//   OPEN_BOTS_WEB_PORT=5241 npm run preview:web &
//   node scripts/qa/codex-honesty-e2e.ts --web-port 5241 [--t3-port 4841 --control-port 4842] [--shots DIR] [--dump DIR] [--keep]
//   node scripts/qa/codex-honesty-e2e.ts --real --skip-u --bad-model openai.gpt-9-nope --web-port 5241   # two model calls
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { lightestModel } from "../../packages/bot-kit/src/prefs/index.ts";
import { CODEX_BOTS_INSTANCE_ID } from "../../packages/t3-adapter/src/codexBots.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS helpers
import { findNativeCodex, freePort, oldCodexGap, reapProcessesUnder, startResponsesStub } from "../lib/codexOffline.mjs";
// @ts-ignore: plain JS helpers
import { runBrowser } from "../lib/browserRun.mjs";
// @ts-ignore: plain JS helpers
import { recordCarriedTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5241" },
    "t3-port": { type: "string", default: "4841" },
    "control-port": { type: "string", default: "4842" },
    shots: { type: "string" },
    dump: { type: "string" },
    keep: { type: "boolean", default: false },
    real: { type: "boolean", default: false },
    "bad-model": { type: "string", default: "openai.gpt-6-luna" },
    // --real only: no U reply (one model call fewer); M's --bad-model need not be listed, and the
    // fresh start then offers the lightest model.
    "skip-u": { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4779/5174 the shared server)`);
}
const native = findNativeCodex({}) as { bin: string; version: string } | null;
if (native === null) {
  console.log("no native Codex here: nothing to check");
  process.exit(2);
}
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratchRoot = path.join(os.homedir(), "opne-bots-dev", "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(scratchRoot, "codex-honesty-")));
fs.chmodSync(scratch, 0o700);
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
recordCarriedTools(path.join(scratch, "tools"));
const real = values.real === true;
// The native Codex first on the server's PATH: the launcher resolves it, not a wrapper (a real run
// keeps the PATH: the wrapper's provider is the host's sign-in).
const env = {
  ...process.env,
  ...(real ? {} : { PATH: `${path.dirname(native.bin)}${path.delimiter}${process.env.PATH ?? ""}` }),
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
};
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "CODEX_HOME"]) delete (env as Record<string, string | undefined>)[name];
const openbots = (...args: Array<string>) =>
  execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const serverArgs = ["--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--with-codex"];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
// Set when the run failed because this host's Codex is too old to run codex-bots (oldCodexGap): exit 2.
let hostGap: string | null = null;
let providerMessage: string | null = null;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail));
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
};
const info = (name: string, detail: unknown) => say(`INFO  ${name}  (${(typeof detail === "string" ? detail : (JSON.stringify(detail) ?? String(detail))).slice(0, 1500)})`);

// ---- browser runs (scripts/qa/browser.mjs, a fresh profile each time) ---------------------------
type Step = Record<string, unknown>;
const probe = (name: string, expression: string): Step => ({ eval: `(async () => JSON.stringify({ name: ${JSON.stringify(name)}, value: await (${expression}) }))()` });
const until = (name: string, expression: string, ms = 25_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ name: ${JSON.stringify(name)}, value: v || false })); else setTimeout(tick, 200); }; tick(); })`,
});
const pointer = (target: string) =>
  `(() => { const el = ${target}; if (!el) return false; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return true; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const rowStatus = (row: string) => `document.querySelector('[data-testid=check-${row}]')?.dataset.status`;
/**
 * Screenshots at 1440 and 390 wide, dark and light (the theme is the `.dark` class on <html>).
 * `phone`: steps that bring the subject back at 390 (the Bot panel is a drawer there).
 */
const shots = (name: string, phone: ReadonlyArray<Step> = []): ReadonlyArray<Step> =>
  values.shots
    ? ([[1440, 900], [390, 844]] as const).flatMap(([w, h]) =>
        (["dark", "light"] as const).flatMap((theme): ReadonlyArray<Step> => [
          { viewport: [w, h] },
          ...(w === 390 ? phone : []),
          { eval: `(() => { document.documentElement.classList.toggle('dark', ${theme === "dark"}); return true; })()` },
          { sleep: 600 },
          { screenshot: path.join(values.shots!, `${name}-${w}-${theme}.png`) },
        ]),
      )
    : [];

interface Report {
  readonly evals: ReadonlyArray<unknown>;
  readonly pageErrors: ReadonlyArray<unknown>;
  readonly error?: string;
}
async function browse(label: string, steps: ReadonlyArray<Step>, timeoutMs = 30_000): Promise<Map<string, unknown>> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-codex-honesty-steps-"));
  const seen = new Map<string, unknown>();
  try {
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
    // Awaited, never execFileSync: the stub model answers from this process (lib/browserRun.mjs).
    const report = (await runBrowser(["--url", "about:blank", "--steps", file, "--timeout", String(timeoutMs)])) as Report;
    for (const value of report.evals) {
      if (typeof value !== "string" || !value.startsWith('{"name"')) continue;
      const parsed = JSON.parse(value) as { name: string; value: unknown };
      seen.set(parsed.name, parsed.value);
    }
    check(`${label}: browser run finished`, report.error === undefined, report.error);
    check(`${label}: no page errors`, report.pageErrors.length === 0, report.pageErrors);
  } finally {
    removeState(dir);
  }
  await sleep(300);
  return seen;
}
const pairing = (): ReadonlyArray<Step> => {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  return [{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2500 }, { viewport: [1440, 900] }];
};

// ---- the stub model ---------------------------------------------------------------------------
type Body = { model?: string };
const message = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
/** The models the stub refuses, as the OpenAI API refuses one it doesn't offer this account. */
const refused = new Set<string>();
const respond = (body: Body) =>
  body.model !== undefined && refused.has(body.model)
    ? { httpError: { status: 404, body: { error: { message: `The model \`${body.model}\` does not exist or you do not have access to it.`, type: "invalid_request_error", param: null, code: "model_not_found" } } } }
    : [message("Hello from the stub.")];

// ---- run --------------------------------------------------------------------------------------
const stubPort = await freePort();
const stub = await startResponsesStub({ port: stubPort, turns: Array.from({ length: 200 }, () => (body: Body) => respond(body)) });
let t3Token = "";
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: t3Token });
const dump = (name: string, value: unknown) => {
  if (!values.dump) return;
  fs.mkdirSync(values.dump, { recursive: true });
  fs.writeFileSync(path.join(values.dump, `${name}.json`), `${JSON.stringify(value, null, 2)}\n`);
};

try {
  if (values.shots) fs.mkdirSync(values.shots, { recursive: true });
  say(`private T3 on :${values["t3-port"]}, control API :${values["control-port"]}, stub model :${stubPort}, Codex ${native.version} (${native.bin}); state ${scratch}`);
  const codexHome = path.join(scratch, "codex-bots");
  fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
  if (!real) fs.writeFileSync(
    path.join(codexHome, "config.toml"),
    `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${stubPort}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
    { mode: 0o600 },
  );
  openbots("start", ...serverArgs);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  t3Token = (JSON.parse(openbots("token", "--json")) as { token: string }).token;

  const setup = await browse(
    "setup",
    [
      ...pairing(),
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      probe("s.codexSetup", rowAction("codex-bots-instance", "readiness-setup-codex-bots")),
      until("s.codexInstance", `${rowStatus("codex-bots-instance")} === 'ok'`, 45_000),
      ...(real ? [until("s.codexLogin", `${rowStatus("codex-bots-login")} === 'ok'`, 90_000)] : []),
    ],
    150_000,
  );
  check("setup: Set up codex-bots in bot-web", setup.get("s.codexInstance") === true, setup.get("s.codexSetup"));
  if (real) check("setup: T3 reports codex-bots logged in (no model call)", setup.get("s.codexLogin") === true);
  if (real && setup.get("s.codexLogin") !== true) throw new Error("codex-bots isn't logged in: no real turn");

  const made = await browse(
    "create",
    [
      ...pairing(),
      { goto: `${web}/bots/new/blank` },
      { waitFor: "[data-testid=bot-name]" },
      { sleep: 900 },
      { type: ["[data-testid=bot-name]", "Honest Codex"] },
      { type: ["[data-testid=bot-description]", "Checks Codex usage and model errors."] },
      { click: "[data-testid=more-options-toggle]" },
      { waitFor: "[data-testid=bot-provider]" },
      { sleep: 300 },
      { eval: pointer(q("[data-testid=bot-provider]")) },
      { sleep: 500 },
      { eval: pointer(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Bots (Codex)'))`) },
      { sleep: 700 },
      { eval: pointer(q("[data-testid=skip-intro]")) },
      { sleep: 300 },
      { click: "[data-testid=create-bot]" },
      until("b.chat", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname)`),
      probe("b.slug", `location.pathname.split('/')[2]`),
    ],
    60_000,
  );
  const slug = String(made.get("b.slug") ?? "");
  check("create: a Bot on codex-bots", made.get("b.chat") === true, slug);
  let state = await control.botState(slug);
  for (let tries = 0; tries < 10 && !state.ok; tries += 1) {
    await sleep(1000);
    state = await control.botState(slug);
  }
  if (!state.ok) throw new Error(`no BotState for ${slug}`);
  const stored = state.value as { homeThreadId: string; providerInstanceId: string };
  const threadId = stored.homeThreadId;
  check("create: BotState is on codex-bots", stored.providerInstanceId === CODEX_BOTS_INSTANCE_ID, stored.providerInstanceId);

  const runEnded = async (sinceRuns: number, ms = 60_000) => {
    const deadline = Date.now() + ms;
    while (Date.now() < deadline) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
      const run = chat.runs.length > sinceRuns ? chat.runs.at(-1) : undefined;
      if (run && ["completed", "interrupted", "failed", "cancelled"].includes(run.status)) return { chat, run };
      await sleep(700);
    }
    return null;
  };
  const runsNow = async () => (await withT3Script(t3(), (client) => client.threadChat(threadId))).runs.length;

  const providers = await withT3Script(t3(), (client) => client.providers);
  const codex = providers.find((provider) => provider.instanceId === CODEX_BOTS_INSTANCE_ID);
  info("setup: codex-bots models", codex?.models.map((model) => model.slug));
  info("setup: codex-bots auth", { status: codex?.authStatus, type: codex?.authType, label: codex?.authLabel });
  info("setup: codex-bots status", { status: codex?.status, installed: codex?.installed, message: codex?.message });
  // Its probe's refusal is said only here, not in the server log (oldCodexGap).
  providerMessage = codex?.message ?? null;
  // Real: the smallest tier offered, as codex-bots-real.ts picks it. Stub: the last listed, so
  // the card's switch can't offer it by being next in the list.
  const small = real
    ? (codex?.models.find((model) => model.slug === "openai.gpt-5.6-luna") ?? codex?.models.find((model) => /luna|mini|nano/i.test(model.slug) && model.slug !== values["bad-model"]) ?? null)
    : (codex?.models.filter((model) => model.slug !== "default").at(-1) ?? null);
  if (small === null) throw new Error("no Codex model to reply on");
  info("U: the reply runs on", small.slug);
  await withT3Script(t3(), (client) => client.setThreadModel(threadId, { instanceId: CODEX_BOTS_INSTANCE_ID, model: small.slug }));

  // U. one plain reply: T3 records its tokens, Bot settings › usage shows them.
  const skipU = real && values["skip-u"] === true;
  let u: Awaited<ReturnType<typeof runEnded>> = null;
  if (!skipU) {
  const before = await runsNow();
  await withT3Script(t3(), (client) => client.send(threadId, real ? "Reply with the single word: hello" : "Say hello."));
  u = await runEnded(before);
  check("U: the reply completed", u?.run.status === "completed", u?.run.status);
  const uRaw = await withT3Script(t3(), (client) => client.threadProjectionJson(threadId));
  dump(`usage-projection${real ? "-real" : ""}`, uRaw);
  const turns = (uRaw as { providerTurns: ReadonlyArray<{ turnTokenUsage?: unknown; tokenUsage?: unknown; status: string }> }).providerTurns;
  info("U: T3's provider turns", turns.map((turn) => ({ status: turn.status, turnTokenUsage: turn.turnTokenUsage, tokenUsage: turn.tokenUsage })));
  // Usage lives in the Bot panel's Advanced › Notifications sub-page (the old `section=usage` link
  // opens it): the same `details-usage` row.
  const usagePage = `${web}/bots/${slug}/edit?section=usage`;
  const usageRow = "[data-testid=bot-panel-subpage][data-page=notifications] [data-testid=details-usage]";
  const usage = await browse("U: Bot settings › usage", [
    ...pairing(),
    { goto: usagePage },
    { waitFor: usageRow },
    { sleep: 400 },
    until("u.subtitle", `(() => { const t = ${q(usageRow)}?.textContent ?? ''; return /tokens/.test(t) ? t : false; })()`, 20_000),
    probe("u.row", `${q(usageRow)}?.textContent ?? null`),
    { click: usageRow },
    { waitFor: "[data-testid=usage-tokens]" },
    { sleep: 500 },
    probe("u.tokens", `${q("[data-testid=usage-tokens]")}?.textContent ?? null`),
    ...shots(`codex-usage${real ? "-real" : ""}`, [
      // Load the page again at 390, as a phone opens it: resized in place from 1440, headless
      // Chrome's mobile viewport can stay as wide as the desktop layout.
      { goto: usagePage },
      { waitFor: "[data-testid=app-shell][data-layout=phone]" },
      { waitFor: usageRow },
      { sleep: 700 },
      { eval: `(() => { if (document.querySelector('[data-testid=usage-tokens]')) return 'shown'; ${q(usageRow)}?.click(); return 'clicked'; })()` },
      { waitFor: "[data-testid=usage-tokens]" },
    ]),
  ]);
  check("U: Bot settings › usage shows the reply's tokens", typeof usage.get("u.subtitle") === "string" && !/^—/.test(String(usage.get("u.tokens") ?? "—").replace(/^Tokens/, "")), { row: usage.get("u.row"), tokens: usage.get("u.tokens") });
  }
  // The fresh start's model: the one that replied in this chat, else the lightest listed.
  const freshModel = u?.run.model ?? lightestModel(codex?.models ?? []);

  // M. the chat on a model the provider refuses: the run fails at once, the chat says so.
  const bad = real
    ? skipU
      ? values["bad-model"]!
      : (codex?.models.find((model) => model.slug === values["bad-model"])?.slug ?? null)
    : (codex?.models.find((model) => model.slug !== small.slug && model.slug !== "default")?.slug ?? null);
  check(skipU ? `M: refuses ${bad} (not listed: the provider can't know it)` : `M: codex-bots lists ${real ? values["bad-model"] : "another model"}`, bad !== null, codex?.models.map((model) => model.slug));
  if (bad === null) throw new Error("no model for M");
  if (!real) refused.add(bad);
  await withT3Script(t3(), (client) => client.setThreadModel(threadId, { instanceId: CODEX_BOTS_INSTANCE_ID, model: bad }));
  const mBefore = await runsNow();
  const sentAt = Date.now();
  await withT3Script(t3(), (client) => client.send(threadId, real ? "Reply with the single word: again" : "Say hello again."));
  const m = await runEnded(mBefore, 90_000);
  info("M: the run", { status: m?.run.status, seconds: Math.round((Date.now() - sentAt) / 1000), model: bad, requests: stub.modelRequests().filter((r: { body?: Body }) => r.body?.model === bad).length });
  check(`M: the run on the ${real ? "unavailable" : "refused"} model failed`, m?.run.status === "failed", m?.run.status);
  const mRaw = await withT3Script(t3(), (client) => client.threadProjectionJson(threadId));
  dump(`model-projection${real ? "-real" : ""}`, mRaw);
  const errors = (mRaw as { turnItems: ReadonlyArray<{ type: string; status: string; failure?: unknown; runId: string | null }> }).turnItems.filter((item) => item.type === "error");
  info("M: T3's error items", errors);
  info("M: T3's runs", (mRaw as { runs: ReadonlyArray<unknown> }).runs.slice(-1));
  const card = await browse("M: chat", [
    ...pairing(),
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=composer]" },
    until("m.card", `(() => { const b = ${q("[data-testid=model-start-fresh]")}; return b ? b.textContent : false; })()`, 20_000),
    probe("m.switch", `${q("[data-testid=model-switch]")} !== null`),
    probe("m.text", `${q("[data-testid=chat-feed]")}?.innerText?.slice(-1200) ?? null`),
    ...shots(`codex-model-card${real ? "-real" : ""}`),
  ]);
  check("M: the chat shows the model card with a one-click fresh start", typeof card.get("m.card") === "string", { button: card.get("m.card"), text: card.get("m.text") });
  // It offers the model that just replied in this chat, never the first listed (the priciest).
  const ranName = codex?.models.find((model) => model.slug === freshModel)?.name ?? freshModel ?? null;
  check(`M: the fresh start offers ${u ? "the model that replied in this chat" : "the lightest model"}`, ranName !== null && card.get("m.card") === `Start fresh on ${ranName}`, { button: card.get("m.card"), offered: freshModel });
  check("M: no switch of this chat is offered (Codex can't change its model)", card.get("m.switch") === false, card.get("m.switch"));

  // F. Start fresh: a new chat on that model, the failed message in its composer, unsent; then sent.
  const failedText = real ? "Reply with the single word: again" : "Say hello again.";
  const fresh = await browse(
    "F: start fresh",
    [
      ...pairing(),
      { goto: `${web}/bots/${slug}` },
      { waitFor: "[data-testid=model-start-fresh]" },
      { sleep: 500 },
      { click: "[data-testid=model-start-fresh]" },
      until("f.chat", `/^\\/bots\\/${slug}\\/chats\\/.+/.test(location.pathname) ? location.pathname : false`, 20_000),
      until("f.draft", `(() => { const v = ${q("[data-testid=composer-input]")}?.value; return typeof v === 'string' && v !== '' ? v : false; })()`, 20_000),
      { sleep: 400 },
      probe("f.before", `(${q("[data-testid=chat-feed]")}?.innerText ?? '').includes(${JSON.stringify(failedText)})`),
      { click: "[data-testid=composer-input]" },
      { press: "Enter" },
      until("f.sent", `!${q("[data-testid=composer-input]")}?.value`, 10_000),
      // The reply streams into this tab, no reload (stub: its text; real: the run ending).
      until("f.live", `(() => { const t = ${q("[data-testid=chat-feed]")}?.innerText ?? ''; return ${real ? "/again/i.test(t.split('Reply with the single word: again').at(-1) ?? '') && !/Working/.test(t)" : "t.includes('Hello from the stub.') && !/Working/.test(t)"} ? t.slice(-300) : false; })()`, real ? 90_000 : 30_000),
      probe("f.feed", `${q("[data-testid=chat-feed]")}?.innerText?.slice(-300) ?? null`),
      ...shots(`codex-fresh${real ? "-real" : ""}`),
    ],
    90_000,
  );
  check("F: Start fresh opens a new chat of the Bot", typeof fresh.get("f.chat") === "string", fresh.get("f.chat"));
  check("F: its composer holds the failed message, unsent", fresh.get("f.draft") === failedText && fresh.get("f.before") === false, { draft: fresh.get("f.draft"), sentBefore: fresh.get("f.before") });
  check("F: the composer sent it", fresh.get("f.sent") === true);
  // The reply, as the server has it: the new chat's run completed on the new model with a reply.
  const freshThread = decodeURIComponent(String(fresh.get("f.chat") ?? "").split("/").at(-1) ?? "");
  let freshRun: { status: string; model?: string | null } | undefined;
  let freshReply: string | null = null;
  for (const deadline = Date.now() + (real ? 120_000 : 60_000); freshThread !== "" && Date.now() < deadline; ) {
    const view = await withT3Script(t3(), (client) => client.threadChat(freshThread));
    freshRun = view.runs.at(-1);
    freshReply = (view.items.findLast((item) => item.kind === "assistant" && !item.streaming) as { text?: string } | undefined)?.text ?? null;
    if (freshRun?.status === "completed" && freshReply !== null) break;
    await sleep(1000);
  }
  check("F: sending it gets a reply on the new model", freshRun?.status === "completed" && freshRun.model === freshModel && freshReply !== null && (real ? /again/i.test(freshReply) : freshReply === "Hello from the stub."), { run: freshRun?.status, model: freshRun?.model, reply: freshReply });
  check("F: the sending tab shows the reply live", typeof fresh.get("f.live") === "string", fresh.get("f.live") || fresh.get("f.feed"));
  const moved = await control.botState(slug);
  check("F: the Bot is on that model now", moved.ok && (moved.value as { model?: string }).model === freshModel, moved.ok ? (moved.value as { model?: string }).model : moved);
  if (!real) check("after: only the stub answered (no model call)", stub.modelRequests().length > 0, stub.modelRequests().length);
} catch (error) {
  check("run", false, error instanceof Error ? (error.stack ?? error.message) : String(error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  hostGap = failures > 0 ? oldCodexGap(native, scratch, providerMessage) : null;
  await sleep(1000);
  const reaped = reapProcessesUnder(scratch) as Array<number>;
  if (reaped.length > 0) info("stopped this run's leftover processes", reaped);
  await stub.close();
  if (!values.keep) removeState(scratch);
  else say(`kept ${scratch}`);
}
if (hostGap !== null) {
  // This host's Codex can't run codex-bots at all: the checks above say nothing about OpenBots.
  say(`SKIP  ${hostGap}`);
  process.exit(2);
}
say(failures === 0 ? "all checks passed" : `${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
