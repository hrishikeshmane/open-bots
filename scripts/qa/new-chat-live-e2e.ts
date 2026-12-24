#!/usr/bin/env node
// A new chat's first reply shows live, in the tab that sent it, end to end on a PRIVATE throwaway
// server (this checkout's launcher, a scratch state dir, its own ports) with the fake agent (no
// model call), in headless Chrome against the built web app on --web-port:
//   H. a Bot's home chat that has never run: its first message's reply streams in, no reload;
//   S. the title menu's New chat starts a side chat: its first message's reply streams in, no reload;
//   T. the same side chat's second message too.
// --codex: the same on a codex-bots Bot (the native Codex binary, `model_provider` at a loopback
// Responses stub in this process: no model call, no credentials), set up and created in bot-web.
// The browser runs as an awaited child (lib/browserRun.mjs): a blocking run holds the stub's
// answers until it ends, which once read as "a new Codex side chat never shows its reply live".
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/new-chat-live-e2e.ts [--codex] --web-port 5291 [--t3-port 4891 --control-port 4892] [--keep]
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
import { devRoot } from "../lib/ownHome.mjs";
import { codexOlderThan, findNativeCodex, freePort, SERVER_CODEX_VERSION, startResponsesStub } from "../lib/codexOffline.mjs";
import { ownFolder, reapOwnProcesses } from "../lib/ownProcesses.mjs";
import { runBrowser } from "../lib/browserRun.mjs";
import { recordCarriedTools } from "../lib/privateStack.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5291" },
    "t3-port": { type: "string", default: "4891" },
    "control-port": { type: "string", default: "4892" },
    keep: { type: "boolean", default: false },
    codex: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratchRoot = path.join(devRoot(), "scratch");
fs.mkdirSync(scratchRoot, { recursive: true });
const scratch = ownFolder(path.join(scratchRoot, "new-chat-live-"));
const codex = values.codex === true;
// OpenBots' own bwrap, as on an install: Codex Bots are stopped on Codex's bundled one.
if (codex) recordCarriedTools(path.join(scratch, "tools"));
const native = codex ? (findNativeCodex({}) as { bin: string; version: string } | null) : null;
if (codex && native === null) {
  console.log("no native Codex here: nothing to check");
  process.exit(2);
}
if (native !== null && codexOlderThan(native.version)) {
  // The app says this Codex is too old for Bots (control/codexFloor.mjs) and never sets it up as ready.
  console.log(`this host's Codex ${native.version} (${native.bin}) is older than Codex Bots need (${SERVER_CODEX_VERSION}): run with a current Codex (OPEN_BOTS_CODEX_NATIVE=<path>)`);
  process.exit(2);
}
const env = { ...process.env, ...(native ? { PATH: `${path.dirname(native.bin)}${path.delimiter}${process.env.PATH ?? ""}` } : {}), OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "CODEX_HOME"]) delete (env as Record<string, string | undefined>)[name];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${detail === undefined ? "" : `  (${(typeof detail === "string" ? detail : JSON.stringify(detail)).slice(0, 600)})`}`);
};
const FAKE = { instanceId: "fake", model: "default" };

type Step = Record<string, unknown>;
const press = (target: string): Step => ({
  eval: `(() => { const el = ${target}; if (!el) return 'noop'; const o = { bubbles: true, cancelable: true, button: 0, pointerType: 'mouse', isPrimary: true }; for (const [C, t] of [[PointerEvent, 'pointerdown'], [MouseEvent, 'mousedown'], [PointerEvent, 'pointerup'], [MouseEvent, 'mouseup'], [MouseEvent, 'click']]) el.dispatchEvent(new C(t, o)); return 'noop'; })()`,
});
const until = (label: string, expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v; try { v = (${expression}); } catch { v = false; } if (v || Date.now() - t0 > ${ms}) resolve(JSON.stringify({ label: ${JSON.stringify(label)}, value: v ? { ms: Date.now() - t0, value: v } : false })); else setTimeout(tick, 200); }; tick(); })`,
});
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const compose = (text: string): Array<Step> => [{ waitFor: "[data-testid=composer-input]" }, { type: ["[data-testid=composer-input]", text] }, { press: "Enter" }];
/** The reply to `text` (the fake agent's echo, or the stub's), in this tab's chat feed. */
const replied = (text: string) => `(document.querySelector('[data-testid=chat-feed]')?.innerText ?? '').includes(${JSON.stringify(`You said "${text}`)})`;
const feedTail = (label: string) => json(label, "return (document.querySelector('[data-testid=chat-feed]')?.innerText ?? '').slice(-300);");

async function browse(name: string, steps: ReadonlyArray<Step>): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${name}.json`);
  fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
  const report = (await runBrowser(["--steps", file, "--timeout", "90000"])) as { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
  check(`${name}: browser run finished`, !report.error, report.error);
  check(`${name}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
  return new Map(
    (report.evals ?? []).flatMap((value) => {
      try {
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        return typeof parsed.label === "string" ? [[parsed.label, parsed.value] as const] : [];
      } catch {
        return [];
      }
    }),
  );
}

const message = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "output_text", text }] });
/** The stub model: as the fake agent, it says what it was sent (the owner's last message). */
const echo = (body: { input?: ReadonlyArray<{ role?: string; content?: ReadonlyArray<{ text?: string }> }> }) => {
  const sent = (body.input ?? []).filter((item) => item.role === "user").at(-1)?.content?.map((part) => part.text ?? "").join("") ?? "";
  const owner = /(home first|side first|side second)/.exec(sent)?.[1] ?? "nothing";
  return [message(`Stub here. You said "${owner}".`)];
};
const stub = codex ? await startResponsesStub({ port: await freePort(), turns: Array.from({ length: 50 }, () => echo) }) : null;
const rowAction = (row: string, button: string) =>
  `(async () => { const r = document.querySelector('[data-testid=check-${row}]'); if (!r) return 'no row'; let b = r.querySelector('[data-testid=${button}]'); if (!b) { r.querySelector('[data-check-toggle]')?.click(); await new Promise((s) => setTimeout(s, 400)); b = r.querySelector('[data-testid=${button}]'); } if (!b) return 'no button (' + r.dataset.status + ')'; b.click(); return 'clicked'; })()`;
const q = (selector: string) => `document.querySelector(${JSON.stringify(selector)})`;

let exitCode = 0;
try {
  if (stub) {
    const codexHome = path.join(scratch, "codex-bots");
    fs.mkdirSync(codexHome, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(codexHome, "config.toml"),
      `model = "stub-model"\nmodel_provider = "stub"\n\n[model_providers.stub]\nname = "stub"\nbase_url = "http://127.0.0.1:${stub.port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`,
      { mode: 0o600 },
    );
  }
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, ...(codex ? ["--with-codex"] : []));
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  const web = `http://127.0.0.1:${values["web-port"]}`;
  let slug = "scout";
  if (!codex) {
    // A Bot whose home chat has never run.
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Scout", description: "Answers at once.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa new chat live" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const homeId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(homeId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: homeId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  } else {
    const setup = await browse("setup", [
      { goto: `${web}/settings#codex` },
      { waitFor: "[data-testid=provider-codex-checks]" },
      { sleep: 2000 },
      { eval: rowAction("codex-bots-instance", "readiness-setup-codex-bots") },
      until("setup", `document.querySelector('[data-testid=check-codex-bots-instance]')?.dataset.status === 'ok'`, 45_000),
    ]);
    check("setup: codex-bots set up in bot-web", Boolean(setup.get("setup")));
    const made = await browse("create", [
      { goto: `${web}/bots/new/blank` },
      { waitFor: "[data-testid=bot-name]" },
      { sleep: 900 },
      { type: ["[data-testid=bot-name]", "Scout"] },
      { type: ["[data-testid=bot-description]", "Answers at once."] },
      { click: "[data-testid=more-options-toggle]" },
      { waitFor: "[data-testid=bot-provider]" },
      { sleep: 300 },
      press(q("[data-testid=bot-provider]")),
      { sleep: 500 },
      press(`[...document.querySelectorAll('[role=option]')].find((o) => o.textContent.startsWith('Bots (Codex)'))`),
      { sleep: 700 },
      press(q("[data-testid=skip-intro]")),
      { sleep: 300 },
      { click: "[data-testid=create-bot]" },
      until("slug", `/^\\/bots\\/[a-z0-9-]+$/.test(location.pathname) && location.pathname.split('/')[2]`),
    ]);
    slug = String((made.get("slug") as { value?: string } | false || {}).value ?? "");
    check("create: a Bot on codex-bots", slug !== "", made.get("slug"));
  }
  const seen = await browse("live", [
    { goto: `${web}/bots/${slug}` },
    // The home chat's header is the Bot's pill (shell-s2): the chats live in its panel.
    { waitFor: "[data-testid=chat-header] [data-testid=chat-pill-toggle]" },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1_000 },
    // H. the home chat's first message.
    ...compose("home first"),
    until("h", replied("home first")),
    feedTail("h.feed"),
    // S. a new side chat's first message: the panel's Details › Chats › New chat (shell-s3: with the
    // panel's ⌄ gone, that is where a home chat starts another).
    press("document.querySelector('[data-testid=chat-header] [data-testid=chat-pill-toggle]')"),
    { waitFor: "[data-testid=details-pane] [data-testid=library-chats]" },
    { sleep: 500 },
    press("document.querySelector('[data-testid=details-pane] [data-testid=library-chats]')"),
    { waitFor: "[data-testid=details-pane] [data-testid=details-chats] [data-testid=chat-new]" },
    { sleep: 400 },
    press("document.querySelector('[data-testid=details-pane] [data-testid=details-chats] [data-testid=chat-new]')"),
    until("s.open", "location.pathname.includes('/chats/') && /^Chat(?:, .+)?$/.test(document.querySelector('[data-testid=side-chat-title]')?.textContent ?? '')"),
    { sleep: 800 },
    ...compose("side first"),
    until("s", replied("side first")),
    feedTail("s.feed"),
    // T. its second message.
    ...compose("side second"),
    until("t", replied("side second")),
    feedTail("t.feed"),
  ]);
  check("H: the home chat's first reply shows live", Boolean(seen.get("h")), seen.get("h") || seen.get("h.feed"));
  check("S: a new side chat's first reply shows live", Boolean(seen.get("s")), seen.get("s") || seen.get("s.feed"));
  check("T: its second reply shows live", Boolean(seen.get("t")), seen.get("t") || seen.get("t.feed"));
} catch (error) {
  exitCode = 1;
  say(`ERROR ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  try {
    openbots("stop");
  } catch (error) {
    say(`stop: ${String(error)}`);
  }
  if (codex) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    reapOwnProcesses(scratch);
    await stub?.close();
    say(`stub model requests: ${stub?.modelRequests().length ?? 0}`);
  }
  if (values.keep) say(`state kept: ${scratch}`);
  else removeState(scratch);
}
say(failures === 0 && exitCode === 0 ? "new-chat-live-e2e: all passed" : `new-chat-live-e2e: ${failures} failed`);
process.exit(failures === 0 && exitCode === 0 ? 0 : 1);
