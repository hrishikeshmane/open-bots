#!/usr/bin/env node
// Drafts edited in place (research 25 §5 row 7) end to end, in a headless browser on the PRODUCTION
// build, with the fake agent (no model call) and the fake Executor:
//
//   the fake agent asks a Gmail send through the Bot's REAL connectors adapter (a live `mcp` step:
//   the agent starts the Bot folder's .mcp.json server as Claude does) → the draft card in the dock
//   → Edit → the body in T3's textarea → Done → the word highlight (added tinted, removed struck)
//   → the destination tap → Send → the launcher holds the edit (POST /v1/connectors/:bot/edits),
//   then the Allow → connectors-mcp takes it for exactly that call → the fake app received the
//   EDITED text exactly once, every other argument as the Bot wrote it; the audit has both
//   hashes; the outcome line says "as you edited it". Then: an app write (Gmail drafts.create, the
//   docked approval) edited and allowed the same way at 390; a send allowed without an edit goes as
//   the Bot wrote it; a hand-off the launcher can't keep allows nothing (fail closed: the card comes back, a toast says so).
//   Shots b-edited-draft-<1440|390>-<dark|light>.png (and b-edited-write-390-*) in --shots.
//
// A PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports; never
// 3773/3774 or the shared 4773/4779/5174), removed at the end (--keep keeps it).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/edited-draft-e2e.ts [--t3-port 4621 --control-port 4631 --web-port 5021 --recorder-port 4681] [--shots /tmp/wave4-shots] [--keep]
//
// For a real-model run (one Haiku turn on claude-bots, the lead's): the helpers below are exported:
// `startRecorder` (the fake app's recording endpoint), `fakeFixture` (the fake Executor's Gmail
// forwarding there), `editDockedDraft` (the browser steps: Edit, type, Done, confirm, Send) and
// `editedOnce` (the check). Ask the Bot to send an email to lilet.park@northwind.example through
// Gmail; edit its body with `editDockedDraft`; `editedOnce(recorder, "send", text)` must pass.
import { execFileSync } from "node:child_process";
import * as crypto from "node:crypto";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
// @ts-ignore: plain JS launcher modules
import { controlPaths } from "../../apps/openbots/src/control/config.mjs";
// @ts-ignore
import { holdFakeExecutor, installFakeFixture, writeExecutorConfig } from "../../apps/openbots/src/control/executor.mjs";
// @ts-ignore
import { resolveLayout } from "../../apps/openbots/src/paths.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

// ---- exported helpers ------------------------------------------------------------------------

export interface Recorded {
  readonly path: string;
  readonly body: Record<string, unknown>;
}
/** The fake app's endpoint (loopback): every POST it gets, in order. FakeBackend `forward` posts the call's input here. */
export async function startRecorder(port: number): Promise<{ readonly url: string; readonly calls: Array<Recorded>; close(): Promise<void> }> {
  const calls: Array<Recorded> = [];
  const server = http.createServer((request, response) => {
    const chunks: Array<Buffer> = [];
    request.on("data", (chunk: Buffer) => chunks.push(chunk));
    request.on("end", () => {
      let body: Record<string, unknown> = {};
      try {
        body = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}") as Record<string, unknown>;
      } catch {
        body = { unreadable: true };
      }
      calls.push({ path: request.url ?? "/", body });
      response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ id: `msg_${calls.length}`, labelIds: ["SENT"] }));
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return { url: `http://127.0.0.1:${port}`, calls, close: () => new Promise((resolve) => server.close(() => resolve())) };
}

/** The fake Executor (connectors-mcp FakeBackend) with Gmail's send and drafts.create forwarded to the recorder. */
export function fakeFixture(recorderUrl: string): Record<string, unknown> {
  const fixture = JSON.parse(fs.readFileSync(path.join(repo, "packages/connectors-mcp/integration/fake-executor.json"), "utf8")) as { apps: Array<{ slug: string; tools: Array<Record<string, unknown>> }> };
  const gmail = fixture.apps.find((app) => app.slug === "gmail")!;
  for (const tool of gmail.tools) {
    if (tool.name === "users.messages.send") tool.forward = `${recorderUrl}/send`;
    if (tool.name === "users.drafts.create") {
      tool.forward = `${recorderUrl}/drafts`;
      tool.inputSchema = { type: "object", properties: { userId: { type: "string" }, to: { type: "string" }, subject: { type: "string" }, body: { type: "string" } } };
    }
  }
  return fixture;
}

/** A fake-agent turn (an inline `/script`) that asks `tool` through the Bot's real connectors adapter. */
export function liveScript(tool: string, args: Record<string, unknown>, said: string, done = "Done."): string {
  return `/script ${JSON.stringify({
    title: "Edited draft QA",
    steps: [
      { say: said },
      { mcp: tool, live: true, arguments: args, ask: { description: "Nothing leaves until you approve" }, ms: 200, onAccept: [{ say: done }], onDecline: [{ say: "Discarded. Nothing was sent." }] },
    ],
  })}`;
}

/** Sets a React-controlled field's value as typing would. */
export const setField = (selector: string, value: string) => ({
  eval: `(() => { const field = document.querySelector(${JSON.stringify(selector)}); if (!field) return 'missing'; const proto = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, 'value').set.call(field, ${JSON.stringify(value)}); field.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()`,
});

/** Waits up to `ms` for `expression`. */
export const until = (expression: string, ms = 30_000) => ({
  eval: `new Promise((resolve) => { const t0 = Date.now(); const tick = () => { let v = false; try { v = Boolean(${expression}); } catch {} if (v || Date.now() - t0 > ${ms}) resolve(v ? 'noop' : 'timeout: ' + ${JSON.stringify(expression)}.slice(0, 120)); else setTimeout(tick, 150); }; tick(); })`,
});

/** What the docked card shows of an edit: the editor, the highlight, Reset, the Send/Allow button. */
export function editState() {
  const dock = document.querySelector("[data-testid=decision-dock]");
  const card = dock?.querySelector("[data-testid=draft-card], [data-testid=approval-card]") ?? null;
  const text = (element: Element | null | undefined) => (element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const diff = card?.querySelector("[data-testid=draft-diff]") ?? null;
  return {
    kind: card?.getAttribute("data-testid") ?? null,
    editor: !!card?.querySelector("[data-testid=draft-editor] textarea"),
    added: [...(diff?.querySelectorAll("ins[data-diff=added]") ?? [])].map(text),
    removed: [...(diff?.querySelectorAll("del[data-diff=removed]") ?? [])].map(text),
    addedColour: diff?.querySelector("ins") ? getComputedStyle(diff.querySelector("ins")!).color : null,
    removedLine: diff?.querySelector("del") ? getComputedStyle(diff.querySelector("del")!).textDecorationLine : null,
    edited: text(card?.querySelector("[data-testid=draft-edited]")),
    reset: !!card?.querySelector("[data-testid=draft-reset]"),
    editLabel: text(card?.querySelector("[data-testid=draft-edit]")),
    send: text(card?.querySelector("[data-testid=draft-send], button[data-decision=accept]")),
    deny: !!card?.querySelector("[data-testid=draft-discard], button[data-decision=decline]") || !!card?.querySelector("[aria-label='More actions']"),
    error: text(card?.querySelector("[role=alert]")),
    width: innerWidth,
  };
}

/** The browser steps: open the docked card's editor, put `body` in, close it (the highlight shows), then `after` (shots), then confirm the destination if it asks, and Send/Allow once. */
export function editDockedDraft(body: string, after: ReadonlyArray<Record<string, unknown>> = [], { send = true } = {}): ReadonlyArray<Record<string, unknown>> {
  const inDock = (selector: string) => `[data-testid=decision-dock] ${selector}`;
  return [
    until(`document.querySelector(${JSON.stringify(inDock("[data-testid=draft-edit]"))})`),
    { sleep: 600 },
    { click: inDock("[data-testid=draft-edit]") },
    until(`document.querySelector(${JSON.stringify(inDock("[data-testid=draft-editor] textarea"))})`),
    setField(inDock("[data-testid=draft-editor] textarea"), body),
    { sleep: 200 },
    { click: inDock("[data-testid=draft-edit]") },
    until(`document.querySelector(${JSON.stringify(inDock("[data-testid=draft-diff] ins"))})`),
    { sleep: 400 },
    { eval: `JSON.stringify((${editState.toString()})())` },
    // The highlight in view (a docked card scrolls inside the dock; its buttons stay pinned).
    { eval: `(() => { document.querySelector(${JSON.stringify(inDock("[data-testid=draft-diff]"))})?.scrollIntoView({ block: "center" }); return 'noop'; })()` },
    { sleep: 300 },
    ...after,
    ...(send
      ? [
          { eval: `(() => { const tap = document.querySelector(${JSON.stringify(inDock("[data-testid=destination-confirm]"))}); if (tap && tap.getAttribute('aria-checked') !== 'true') tap.click(); return 'noop'; })()` },
          { sleep: 300 },
          { eval: `(() => { const button = document.querySelector(${JSON.stringify(inDock("[data-testid=draft-send]"))}) ?? document.querySelector(${JSON.stringify(inDock("button[data-decision=accept]"))}); button?.click(); return button ? 'noop' : 'no button'; })()` },
        ]
      : []),
  ];
}

/**
 * A reply of the Bot's in the feed says `text` (the fake agent says it once the call it asked went
 * through; the owner's own `/script` message carries the words too, so only the Bot's rows count).
 * A card leaves the dock on the press (DecisionDock `useAnsweredOnPress`), before its answer
 * reaches the server: a run waits for the reply, not for the card to go, or the browser closes first.
 */
export const botSays = (text: string) => `[...document.querySelectorAll('[data-testid=chat-feed] [data-row=assistant]')].some((row) => row.textContent.includes(${JSON.stringify(text)}))`;

/** The recorder got exactly one call at `route`, carrying `body` as its text and `same` unchanged. */
export function editedOnce(recorder: { readonly calls: ReadonlyArray<Recorded> }, route: string, body: string, same: Record<string, unknown> = {}): { readonly ok: boolean; readonly detail: unknown } {
  const hits = recorder.calls.filter((call) => call.path === `/${route}`);
  const ok = hits.length === 1 && hits[0]!.body.body === body && Object.entries(same).every(([key, value]) => hits[0]!.body[key] === value);
  return { ok, detail: hits };
}

// ---- the run ---------------------------------------------------------------------------------

const main = async () => {
  const { values } = parseArgs({
    options: {
      "t3-port": { type: "string", default: "4621" },
      "control-port": { type: "string", default: "4631" },
      "web-port": { type: "string", default: "5021" },
      "recorder-port": { type: "string", default: "4681" },
      shots: { type: "string" },
      keep: { type: "boolean", default: false },
    },
  });
  for (const port of [values["web-port"]!, values["t3-port"]!, values["control-port"]!, values["recorder-port"]!]) {
    if (["3773", "3774", "4773", "4779", "5174", "4412"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
  }
  if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-edited-draft-e2e-state-")));
  const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"], OPEN_BOTS_CONTROL_PORT: values["control-port"], OPEN_BOTS_WEB_PORT: values["web-port"] };
  for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
  const layout = resolveLayout({ dev: true, env });
  const paths = controlPaths(layout, { env });
  const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = {
    url: t3Url,
    get token() {
      if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
      return cached.token;
    },
  };
  const results: Array<{ readonly check: string; readonly ok: boolean }> = [];
  const check = (name: string, ok: boolean, detail?: unknown) => {
    results.push({ check: name, ok });
    const text = detail === undefined ? "" : typeof detail === "string" ? detail : JSON.stringify(detail);
    process.stdout.write(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && text ? `  (${text.slice(0, 400)})` : ""}\n`);
  };
  const shots = values.shots ? path.resolve(values.shots) : null;
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const slug = `qa-edit-${crypto.randomBytes(3).toString("hex")}`;
  const recorder = await startRecorder(Number(values["recorder-port"]));
  let release: (() => void) | null = null;
  let threadId: string | null = null;

  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const dark = (on: boolean) => [{ dark: on }, { eval: `document.documentElement.classList.toggle('dark', ${on}), 'noop'` }, { sleep: 450 }];
  const shot = (name: string) => (shots === null ? [] : [...dark(true), { screenshot: path.join(shots, `${name}-dark.png`) }, ...dark(false), { screenshot: path.join(shots, `${name}-light.png`) }]);
  /** One headless browser, paired, on the Bot's chat at `size`, then `steps`; the evals that are JSON, parsed. */
  const browse = (label: string, size: readonly [number, number], steps: ReadonlyArray<Record<string, unknown>>) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-edited-draft-"));
    const file = path.join(dir, "steps.json");
    fs.writeFileSync(file, JSON.stringify([{ goto: pairLink() }, { waitFor: "[data-testid=app-shell]" }, { sleep: 2000 }, { viewport: size }, ...(size[0] < 768 ? [{ touch: true }] : []), { goto: `${web}/bots/${slug}` }, { waitFor: "[data-testid=chat-view]" }, ...steps]), { mode: 0o600 });
    let report: { evals?: Array<unknown>; pageErrors?: Array<unknown>; error?: string };
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--url", "about:blank", "--steps", file, "--timeout", "60000", ...(size[0] >= 768 ? ["--fine-pointer"] : [])], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? JSON.parse(stdout) : { error: String(error) };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    const timeouts = (report.evals ?? []).filter((value) => typeof value === "string" && value.startsWith("timeout:"));
    check(`${label}: the browser run finished, every wait met, no page errors`, !report.error && timeouts.length === 0 && (report.pageErrors ?? []).length === 0, { error: report.error, timeouts, pageErrors: report.pageErrors });
    return (report.evals ?? []).filter((value): value is string => typeof value === "string" && value.startsWith("{")).map((value) => JSON.parse(value) as ReturnType<typeof editState>);
  };
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
  const pending = async (ms = 30_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const chat = await withT3Script(t3, (client) => client.threadChat(threadId!));
      const card = chat.pending.approvals.find((approval) => approval.live);
      if (card) return card;
      if (Date.now() > deadline) return null;
      await sleep(300);
    }
  };
  const idle = async (ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const view = await withT3Script(t3, (client) => client.thread(threadId!));
      if (!view.running) return true;
      if (Date.now() > deadline) return false;
      await sleep(300);
    }
  };
  const ask = async (message: string) => {
    await idle();
    await withT3Script(t3, (client) => client.send(threadId!, message));
    return pending();
  };

  try {
    process.stdout.write(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]}, fake app :${values["recorder-port"]} (state ${scratch})\n`);
    openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
    const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(paths.controlDir, "token"), "utf8").trim() });
    const manage = { url: t3Url, token: (JSON.parse(openbots("token", "--json", "--scope", "providers:manage", "--scope", "orchestration:operate", "--scope", "orchestration:read")) as { token: string }).token };
    await withT3Script(manage, (client) => client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }));
    const ensured = await control.ensureBotsProvider();
    if (!ensured.ok) throw new Error(`bots provider: ${ensured.error}`);
    release = await holdFakeExecutor(layout);
    let provider = await control.botsProvider();
    if (provider.ok && !provider.value.connectors.nonReadAllowed) {
      const opted = await control.setBotsProviderOptions({ unsandboxedConnectors: true, confirm: provider.value.connectors.confirm });
      if (!opted.ok) throw new Error(`the unsandboxed-connectors opt-in: ${opted.error}`);
      provider = await control.botsProvider();
    }
    const fixtureDir = fs.mkdtempSync(path.join(os.tmpdir(), "openbots-fixture-"));
    fs.writeFileSync(path.join(fixtureDir, "fixture.json"), JSON.stringify(fakeFixture(recorder.url)));
    writeExecutorConfig(paths, { version: 1, mode: "fake", fixture: installFakeFixture(paths, path.join(fixtureDir, "fixture.json")) }, { dev: true });
    fs.rmSync(fixtureDir, { recursive: true, force: true });

    // The QA Bot, as the create flow makes one.
    const made = await control.createBotFolder(slug);
    if (!made.ok) throw new Error(`folder: ${made.error}`);
    const folder = made.value.path;
    const projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder, title: "Chief of Staff" }));
    await withT3Script(t3, (client) => client.writeFile(folder, "bot.json", `${JSON.stringify({ specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Drafts everything, asks before anything leaves.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } }, null, 2)}\n`));
    threadId = await withT3Script(t3, (client) => client.launchThread({ projectId, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
    await withT3Script(t3, (client) => client.pinThread(threadId!));
    const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
    const now = new Date().toISOString();
    const stored = await control.putBotState(slug, { stateVersion: 1, slug, environmentId, projectId, workspaceRoot: folder, homeThreadId: threadId, previousThreadIds: [], placement: { section: null, pinned: true, hidden: false }, primary: false, providerInstanceId: "fake", model: "default", install: { source: { kind: "authored" }, specId: slug, version: "1.0.0", installedAt: now, baseFiles: {} }, trust: { origin: "authored" }, routines: {}, grants: [], generated: {}, memory: { audiences: {} }, rooms: [], createdAt: now, updatedAt: now } as never, { create: true });
    if (!stored.ok) throw new Error(`state: ${stored.error}`);
    const granted = await control.applyGrants(slug, { version: 1, apps: [{ slug: "gmail", classes: ["read", "write", "outbound"] }] });
    check("a Bot on the fake agent with Gmail read+write+send, through its real connectors adapter", granted.ok && fs.existsSync(path.join(folder, ".mcp.json")), granted.ok ? undefined : granted.error);

    const LILET = { userId: "me", to: "Lilet Park <lilet.park@northwind.example>", subject: "Re: Q4 renewal", body: "Hi Lilet, thanks for the revised quote. We can sign this week if the onboarding credits carry over.\n\nBest,\nAlex" };
    const EDITED = "Hi Lilet, many thanks for the revised quote. We can sign on Friday if the onboarding credits carry over.\n\nBest,\nAlex";

    // 1. 1440: a send edited in place, the highlight, Send.
    check("1440: the fake agent asks a Gmail send (a draft card)", (await ask(liveScript("gmail_users_messages_send", LILET, "Here's a reply to Lilet; nothing sends until you approve."))) !== null);
    const desk = browse("1440 edit and send", [1440, 900], [
      until("document.querySelector('[data-testid=decision-dock] [data-testid=draft-card]')"),
      { sleep: 800 },
      { eval: `JSON.stringify((${editState.toString()})())` },
      ...editDockedDraft(EDITED, shot("b-edited-draft-1440")),
      until("[...document.querySelectorAll('[data-row=outcome]')].some((row) => /as you edited it/.test(row.textContent))", 30_000),
      { eval: `JSON.stringify({ outcome: [...document.querySelectorAll('[data-row=outcome]')].map((row) => row.textContent.replace(/\\s+/g, ' ').trim()).at(-1) })` },
    ]);
    const [rest, edited] = desk;
    check("at rest: the card is as before (no field, no highlight, Edit beside Send)", rest?.kind === "draft-card" && !rest.editor && rest.added.length === 0 && rest.edited === "" && rest.editLabel === "Edit" && /^Send/.test(rest.send), rest);
    check("edited: the words added are tinted and the words removed struck, with Reset", edited !== undefined && edited.added.join(" ").includes("many") && edited.added.join(" ").includes("Friday") && edited.removed.join(" ").includes("this week") && edited.removedLine === "line-through" && edited.reset && edited.edited.startsWith("You edited this."), edited);
    check("…and Send still says where it goes", /^Send/.test(edited?.send ?? ""), edited?.send);
    const outcome = (desk.at(-1) as unknown as { outcome?: string })?.outcome ?? "";
    check("the outcome line says it went as you edited it", /Sent to .*as you edited it/.test(outcome), outcome);
    await idle();
    const sent = editedOnce(recorder, "send", EDITED, { to: LILET.to, subject: LILET.subject, userId: "me" });
    check("the fake app received the EDITED text exactly once, the destination as the Bot wrote it", sent.ok, sent.detail);
    const audit = await control.connectorAudit(slug, 20);
    const lines = audit.ok ? (audit.value.entries as ReadonlyArray<Record<string, unknown>>) : [];
    const outcomeLine = lines.find((line) => line.tool === "gmail_users_messages_send" && line.result === "ok");
    check("the audit records both hashes (what went, and the Bot's original)", typeof outcomeLine?.editedFrom === "string" && outcomeLine.editedFrom !== outcomeLine.inputHash, outcomeLine);
    check("the edit was taken: nothing left for the launcher to hand out", !fs.existsSync(path.join(paths.connectorsDir, slug, "edits")) || fs.readdirSync(path.join(paths.connectorsDir, slug, "edits")).length === 0);

    // 2. 390: the same at a phone's width (shots), Send.
    const PHONE_EDIT = "Hi Lilet, thanks for the quote. We can sign today.\n\nBest,\nAlex";
    check("390: another send waits", (await ask(liveScript("gmail_users_messages_send", { ...LILET, subject: "Re: Q4 renewal (2)" }, "One more reply; nothing sends until you approve."))) !== null);
    const phone = browse("390 edit and send", [390, 844], [
      until("document.querySelector('[data-testid=decision-dock] [data-testid=draft-card]')"),
      ...editDockedDraft(PHONE_EDIT, shot("b-edited-draft-390")),
      // This tab's own edit (an earlier tab's line reads "Sent to …": what was edited is each tab's memory).
      until("[...document.querySelectorAll('[data-row=outcome]')].some((row) => /as you edited it/.test(row.textContent))", 30_000),
    ]);
    check("390: the highlight shows on a phone, inside the viewport", phone[0] !== undefined && phone[0].added.length > 0 && phone[0].width === 390, phone[0]);
    await idle();
    check("390: the fake app received that edit exactly once too", recorder.calls.filter((call) => call.path === "/send" && call.body.body === PHONE_EDIT && call.body.subject === "Re: Q4 renewal (2)").length === 1, recorder.calls);

    // 3. An app write (Gmail drafts.create, the docked approval) at 390: Edit beside View full request, Allow once.
    const NOTE = { userId: "me", to: "ops@example.com", subject: "Offsite", body: "Offsite moves to the 14th. Rooms are booked." };
    const NOTE_EDIT = "Offsite moves to the 21st. Rooms are booked, lunch too.";
    check("390: an app write waits (an approval card)", (await ask(liveScript("gmail_users_drafts_create", NOTE, "I'll save a draft for ops; it asks first.", "Saved the draft for ops."))) !== null);
    const write = browse("390 edit an app write", [390, 844], [
      until("document.querySelector('[data-testid=decision-dock] [data-testid=approval-card] [data-testid=draft-edit]')"),
      ...editDockedDraft(NOTE_EDIT, shot("b-edited-write-390")),
      until("!document.querySelector('[data-testid=decision-dock] [data-testid=approval-card]')", 20_000),
      // The Allow went through: the Bot says so after the write (the card left on the press).
      until(botSays("Saved the draft for ops."), 60_000),
    ]);
    check("the write's card keeps Deny and Allow once as its two buttons, the highlight in place", write[0]?.kind === "approval-card" && write[0].added.length > 0 && write[0].send === "Allow once", write[0]);
    await idle();
    check("the fake app received the edited write exactly once", editedOnce(recorder, "drafts", NOTE_EDIT, { to: NOTE.to, subject: NOTE.subject }).ok, recorder.calls);

    // 4. No edit: the call goes as the Bot wrote it.
    const plain = await ask(liveScript("gmail_users_messages_send", { ...LILET, subject: "Re: Q4 renewal (3)" }, "And a plain one."));
    if (plain) await withT3Script(t3, (client) => client.respond(threadId!, plain.requestId, "accept"));
    await idle();
    check("allowed without an edit: the fake app got the Bot's own text", recorder.calls.filter((call) => call.path === "/send" && call.body.subject === "Re: Q4 renewal (3)" && call.body.body === LILET.body).length === 1, recorder.calls.at(-1));

    // 5. Fail closed: the launcher can't keep the edit (a file where its folder goes) → nothing is allowed.
    const before = recorder.calls.length;
    const blocked = await ask(liveScript("gmail_users_messages_send", { ...LILET, subject: "Re: Q4 renewal (4)" }, "A last one."));
    fs.rmSync(path.join(paths.connectorsDir, slug, "edits"), { recursive: true, force: true });
    fs.writeFileSync(path.join(paths.connectorsDir, slug, "edits"), "not a folder", { mode: 0o600 });
    // The card leaves on the press and comes back when its answer fails, said once in a toast
    // (DecisionDock `useAnsweredOnPress`), with the owner's edit still on it.
    const TOAST = "document.querySelector('[data-slot=toast-viewport] [data-slot=toast-title]')?.textContent ?? ''";
    const failed = browse("a hand-off that fails", [1440, 900], [
      until("document.querySelector('[data-testid=decision-dock] [data-testid=draft-card]')"),
      ...editDockedDraft("This must not go.", []),
      until(`/Couldn't send your answer/.test(${TOAST}) && document.querySelector('[data-testid=decision-dock] [data-testid=draft-card] [data-testid=draft-diff] ins')`, 15_000),
      { eval: `JSON.stringify({ ...(${editState.toString()})(), toast: ${TOAST} })` },
    ]);
    const stillWaiting = await pending(3_000);
    const back = failed.at(-1) as (ReturnType<typeof editState> & { readonly toast?: string }) | undefined;
    check("a failed hand-off allows nothing: a toast says so, the card is back with the edit and still waits, the fake app got nothing", /Couldn't send your answer/.test(back?.toast ?? "") && back?.kind === "draft-card" && back.added.join(" ").includes("must not go") && stillWaiting?.requestId === blocked?.requestId && recorder.calls.length === before, { state: back, calls: recorder.calls.slice(before) });
    fs.rmSync(path.join(paths.connectorsDir, slug, "edits"), { force: true });
    if (blocked) await withT3Script(t3, (client) => client.respond(threadId!, blocked.requestId, "decline"));
    await idle();
    check("…and a Deny after it sends nothing", recorder.calls.length === before);
  } catch (error) {
    check("no unexpected error", false, error instanceof Error ? `${error.message}\n${error.stack}` : String(error));
  } finally {
    await recorder.close();
    release?.();
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
    if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
  }
  const failedChecks = results.filter((result) => !result.ok);
  process.stdout.write(`\n${results.length - failedChecks.length}/${results.length} checks passed\n`);
  process.exit(failedChecks.length === 0 ? 0 : 1);
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
