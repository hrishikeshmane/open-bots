#!/usr/bin/env node
// The chat fixes from real-Claude QA round 1, end to end on a PRIVATE throwaway T3 (this checkout's
// launcher, a scratch state dir, T3 on --t3-port, its control API on --control-port, no web; the
// shared :4773 is never touched) with the fake provider repointed at THIS checkout's agent, in
// headless Chrome against this checkout's production build of bot-web on --web-port (start it
// first: `node scripts/ws.mjs build @open-bots/bot-web`, then `OPEN_BOTS_WEB_PORT=<port>
// OPEN_BOTS_DEFAULT_SERVER_URL=http://127.0.0.1:<t3-port> npm run
// preview:web`). Through the composer, as a user would:
//
//   1. `/script memory-edit`: the file-change card says the server sent no content; "View full
//      request" at 390 (RC-10, RC-15);
//   2. Stop while it waits: no card, no "Needs you", "Stopped before you answered" (RC-05);
//   3. `/script memory-edit` + Deny: "Denied · Edit MEMORY.md" outside the fold (RC-14);
//   4. `/script stale-approval`: a run whose agent crashes while its card waits: no card, "Not answered",
//      the roster row isn't waiting (RC-05);
//   5. a thought, then a slowly written reply: the pending row says "Writing" (RC-04);
//   6. single line breaks kept (RC-13);
//   7. an image goes through the adapter's upload step, then the send;
//   8. the same message and command id again (Retry) is replayed, not run twice.
//
// Steps 7 and 8 drive the app's own client from the page (`import('/src/connection/client.ts')`),
// which only Vite dev serves, so the script starts a dev server of this checkout on --dev-port
// (default 5197), pairs it, runs them there, and stops it by its process group. Steps 1-6 stay on
// the production build. Screenshots at 1440x900 and 390x844 in light and dark, then it stops the
// private server and deletes its state.
//
//   node scripts/qa/chat-claude-fixes-e2e.ts --web-port 5193 [--t3-port 4801 --control-port 4802 --dev-port 5197] --out /tmp/rc-chat-shots
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";
import { signalGroup } from "../lib/ownProcesses.mjs";
import { onInterrupt } from "../lib/onInterrupt.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5193" },
    "t3-port": { type: "string", default: "4801" },
    "control-port": { type: "string", default: "4802" },
    // Steps 7 and 8 call the app's own modules in the page, which only Vite dev serves: a dev server of this checkout on its own port.
    "dev-port": { type: "string", default: "5197" },
    out: { type: "string", default: path.join(os.tmpdir(), "rc-chat-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"], values["dev-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "rc-chat-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };

let exitCode = 0;
// The Vite dev server for steps 7 and 8 (its own process group), stopped in `finally`.
let devServer: ReturnType<typeof spawn> | null = null;
onInterrupt(() => {
  if (devServer !== null) signalGroup(devServer);
  openbots("stop");
});
try {
  say(`private T3 on :${values["t3-port"]} (state ${scratch})`);
  openbots("start", "--no-web", "--port", values["t3-port"]!, "--control-port", values["control-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });

  // The default level ("important", bot-kit permissions) runs a file edit without asking: these
  // checks are about the cards an edit asks with, so this run's Bots ask every time (as dock-e2e's).
  const level = await control.permissions.setDefault("ask");
  if (!level.ok) throw new Error(`permissions: ${level.error}`);

  // ---- this checkout's fake agent (its scripts and `ask.leaveOpen`) as the private `fake` -----
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );

  // ---- a Bot -----------------------------------------------------------------------------------
  const slug = "stop-qa";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Stop QA", description: "QA Bot for the real-Claude chat fixes.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa chat-claude-fixes" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })), { create: true });
  check("BotState saved", saved.ok, saved.ok ? undefined : saved.error);

  // ---- the browser -------------------------------------------------------------------------------
  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const shots = (name: string) => [{ screenshot: path.join(out, `${name}-light.png`) }, ...theme(true), { sleep: 400 }, { screenshot: path.join(out, `${name}-dark.png`) }, ...theme(false), { sleep: 300 }];
  const send = (text: string) => [{ type: ["[data-testid=composer-input]", text] }, { press: "Enter" }];
  const toBottom = { eval: "document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 1e9 }), 'noop'" };
  // What the feed shows now, for the checks.
  const read = (label: string) => ({
    eval: `JSON.stringify({
      label: ${JSON.stringify(label)},
      cards: [...document.querySelectorAll('[data-testid=approval-card]')].map((card) => ({
        note: card.querySelector('[data-testid=approval-note]')?.textContent ?? null,
        view: (() => { const button = card.querySelector('[data-testid=approval-view-request]'); if (!button) return null; const box = button.getBoundingClientRect(); return { width: Math.round(box.width), height: Math.round(box.height), text: button.textContent }; })(),
        request: card.querySelector('[data-testid=approval-request]')?.textContent ?? null,
        widths: [card, card.querySelector('[data-decision=decline]'), card.querySelector('[data-decision=accept]')].map((element) => (element ? Math.round(element.getBoundingClientRect().width) : 0)),
      })),
      outcomes: [...document.querySelectorAll('[data-testid=outcome-line]')].map((line) => line.textContent.replace(/\\s+/g, ' ').trim()),
      worked: [...document.querySelectorAll('[data-testid=worked-toggle]')].map((line) => line.textContent.replace(/\\s+/g, ' ').trim()),
      status: document.querySelector('[data-testid=chat-status]')?.textContent.trim() ?? null,
      pending: document.querySelector('[data-testid=pending-row]')?.textContent.replace(/\\s+/g, ' ').trim() ?? null,
      row: document.querySelector('[data-testid=roster-row][data-slug=${slug}]')?.dataset.status ?? null,
      replies: [...document.querySelectorAll('[data-testid=assistant-message] [data-testid=bot-markdown]')].map((body) => ({ text: body.textContent.slice(0, 80), breaks: body.querySelectorAll('br').length })),
      chips: [...document.querySelectorAll('[data-testid=event-chip]')].map((chip) => chip.textContent.replace(/\\s+/g, ' ').trim()),
    })`,
  });
  const steps = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    { goto: `http://127.0.0.1:${values["web-port"]}/bots/${slug}` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1_000 },
    // 1. the file-change card
    ...send("/script memory-edit"),
    { waitFor: "[data-testid=approval-card]" },
    { sleep: 1_200 },
    read("card-desktop"),
    ...shots("01-file-card-1440"),
    { viewport: [390, 844] },
    { sleep: 800 },
    toBottom,
    // On a phone, View full request is the card's 44px row (approval-target-toggle) holding the words.
    { eval: "JSON.stringify({ label: 'card-phone-toggle', height: Math.round(document.querySelector('[data-testid=approval-target-toggle]')?.getBoundingClientRect().height ?? 0) })" },
    read("card-phone"),
    ...shots("01-file-card-390"),
    { click: "[data-testid=approval-view-request]" },
    { sleep: 500 },
    toBottom,
    read("card-phone-full"),
    ...shots("02-full-request-390"),
  ];
  // 2. Stop while it waits. The chat offers no Stop then (the composer shows Stop only while the Bot
  //    works, not while a card waits: the card has Deny; 4befce03), so the Stop comes from outside
  //    the chat (the Tasks page, another device) as T3's run.interrupt, between two browser runs.
  const stepsAfterStop = (link2: string) => [
    { goto: link2 },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    { viewport: [390, 844] },
    { goto: `http://127.0.0.1:${values["web-port"]}/bots/${slug}` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 2_500 },
    toBottom,
    read("stopped-phone"),
    ...shots("03-stopped-390"),
    { viewport: [1440, 900] },
    { sleep: 800 },
    read("stopped-desktop"),
    ...shots("03-stopped-1440"),
    // 3. Deny
    ...send("/script memory-edit"),
    { waitFor: "[data-testid=approval-card]" },
    { sleep: 1_000 },
    { click: "[data-testid=approval-card] [data-decision=decline]" },
    { sleep: 2_500 },
    read("denied"),
    ...shots("04-denied-1440"),
    // 4. a run whose agent crashes while its card waits
    ...send("/script stale-approval"),
    // Its run ends with the request still open: wait for that run's outcome line (a fixed 4 s read the
    // feed before it, on a loaded host), then read whatever is there.
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const lines = [...document.querySelectorAll('[data-testid=outcome-line]')].map((line) => line.textContent); if (lines.some((text) => /^\\s*Not answered/.test(text)) || Date.now() - t0 > 20000) resolve('noop'); else setTimeout(tick, 200); }; tick(); })" },
    { sleep: 1_000 },
    read("stale"),
    // The page's own record of that chat then (its requests, the approval items and their runs), for a missing line.
    {
      // The dev server only (the production build has no /src modules): there it says so.
      eval: `(async () => {
        const loaded = await Promise.all([import('/src/connection/client.ts'), import('/src/lib/atomRegistry.ts')]).catch((error) => String(error));
        if (typeof loaded === 'string') return JSON.stringify({ label: 'stale-state', error: loaded.slice(0, 120) });
        const [{ t3 }, { appAtomRegistry }] = loaded;
        const chat = appAtomRegistry.get(t3.thread.chatAtom(${JSON.stringify(environmentId)}, ${JSON.stringify(threadId)}));
        const tail = (id) => String(id ?? '').slice(-10);
        return JSON.stringify({ label: 'stale-state', requests: (chat?.requests ?? []).map((request) => ({ id: tail(request.id), decision: request.decision ?? null, status: request.status ?? null })), approvals: (chat?.items ?? []).filter((item) => item.kind === 'approval').map((item) => ({ requestId: tail(item.requestId), runId: tail(item.runId), status: item.status ?? null })), runs: (chat?.runs ?? []).map((run) => ({ id: tail(run.id), status: run.status })), pending: (chat?.pendingApprovals ?? []).length });
      })()`,
    },
    ...shots("05-stale-1440"),
    // 5. Writing: a thought, then a reply written slowly
    ...send(`/script ${JSON.stringify({ steps: [{ think: "Weighing the venues against the budget." }, { say: "Lisbon fits the budget and the dates, and Porto is the backup if the team prefers a smaller venue closer to the airport for the arrivals on Monday morning.", chunkMs: 350 }] })}`),
    // The thought ends before the slow reply starts: wait for the pending row to say so (not a fixed sleep; this host is loaded).
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const text = document.querySelector('[data-testid=pending-row]')?.textContent ?? ''; if (text.startsWith('Writing') || Date.now() - t0 > 20000) resolve('noop'); else setTimeout(tick, 100); }; tick(); })" },
    read("writing"),
    ...shots("06-writing-1440"),
    // The slow reply has finished (its last words are in, no pending row) before the next message.
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const done = [...document.querySelectorAll('[data-testid=assistant-message]')].some((node) => node.textContent.includes('Monday morning')) && !document.querySelector('[data-testid=pending-row]'); if (done || Date.now() - t0 > 60000) resolve('noop'); else setTimeout(tick, 200); }; tick(); })" },
    { sleep: 500 },
    // 6. single line breaks
    ...send(`/script ${JSON.stringify({ steps: [{ say: "Counting:\n1\n2\n3\n\nSend it to:\nLilet Park\n12 Rua Augusta\nLisbon", chunkMs: 10 }] })}`),
    { eval: "new Promise((resolve) => { const t0 = Date.now(); const tick = () => { const done = [...document.querySelectorAll('[data-testid=assistant-message]')].some((node) => node.textContent.includes('Rua Augusta')) && !document.querySelector('[data-testid=pending-row]'); if (done || Date.now() - t0 > 30000) resolve('noop'); else setTimeout(tick, 200); }; tick(); })" },
    { sleep: 500 },
    read("breaks-desktop"),
    ...shots("07-breaks-1440"),
    { viewport: [390, 844] },
    { sleep: 800 },
    toBottom,
    ...shots("07-breaks-390"),
  ];
  // Steps 7 and 8 call the app's own modules in the page (`/src/…`), which the production build
  // doesn't serve: they run in a second session against a Vite dev server of this checkout on
  // --dev-port, started here and stopped after.
  const devSteps = [
    // 7. an image goes through the adapter's own upload step, then the send (the fake agent offers
    //    no attach button, so through the app's own client, in the page)
    {
      eval: `(async () => {
        const { t3 } = await import('/src/connection/client.ts');
        const { runCommand } = await import('/src/lib/commands.ts');
        const { appAtomRegistry } = await import('/src/lib/atomRegistry.ts');
        const target = { environmentId: ${JSON.stringify(environmentId)}, threadId: ${JSON.stringify(threadId)} };
        const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        const result = await runCommand(t3.thread.send, { ...target, text: 'With a picture', dispatchMode: 'start', images: [{ name: 'dot.png', mimeType: 'image/png', sizeBytes: 68, dataUrl: dot }] });
        let attachments = null;
        for (let tries = 0; tries < 40 && attachments === null; tries += 1) {
          const chat = appAtomRegistry.get(t3.thread.chatAtom(target.environmentId, target.threadId));
          const message = chat?.items.find((item) => item.kind === 'user' && item.text === 'With a picture');
          if (message) attachments = message.attachments.length;
          else await new Promise((resolve) => setTimeout(resolve, 250));
        }
        return JSON.stringify({ label: 'image-send', ok: result.ok, error: result.ok ? null : result.error, attachments });
      })()`,
    },
    // 8. what Retry relies on: the same message and command id again (images re-uploaded) is
    //    replayed by T3, not run twice
    { sleep: 4_000 },
    {
      eval: `(async () => {
        const { t3 } = await import('/src/connection/client.ts');
        const { runCommand } = await import('/src/lib/commands.ts');
        const { appAtomRegistry } = await import('/src/lib/atomRegistry.ts');
        const target = { environmentId: ${JSON.stringify(environmentId)}, threadId: ${JSON.stringify(threadId)} };
        const dot = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        const same = { ...target, text: 'Sent twice, run once', dispatchMode: 'start', messageId: crypto.randomUUID(), commandId: crypto.randomUUID(), images: [{ name: 'dot.png', mimeType: 'image/png', sizeBytes: 68, dataUrl: dot }] };
        const first = await runCommand(t3.thread.send, same);
        await new Promise((resolve) => setTimeout(resolve, 1500));
        const again = await runCommand(t3.thread.send, same);
        await new Promise((resolve) => setTimeout(resolve, 2500));
        const chat = appAtomRegistry.get(t3.thread.chatAtom(target.environmentId, target.threadId));
        const copies = chat?.items.filter((item) => item.kind === 'user' && item.text === 'Sent twice, run once') ?? [];
        const runs = chat?.runs.filter((run) => run.userMessageId === same.messageId).length ?? null;
        return JSON.stringify({ label: 'replay', first: first.ok, again: again.ok, againError: again.ok ? null : again.error, copies: copies.length, attachments: copies[0]?.attachments.length ?? null, runs });
      })()`,
    },
  ];
  type Report = { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly console?: ReadonlyArray<string>; readonly pageErrors?: ReadonlyArray<string> };
  const browse = (name: string, list: ReadonlyArray<unknown>, timeoutMs = 45_000): Report => {
    const file = path.join(scratch, `steps-${name}.json`);
    fs.writeFileSync(file, JSON.stringify(list), { mode: 0o600 });
    try {
      return JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", String(timeoutMs)], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
    } catch (error) {
      return JSON.parse((error as { stdout?: string }).stdout ?? "{}");
    }
  };
  const before = browse("build", steps);
  // The Stop, from outside the chat, while the card waits.
  const waiting = await withT3Script(t3(), (client) => client.threadChat(threadId));
  const live = waiting.runs.find((run) => !["completed", "failed", "cancelled", "interrupted", "rolled_back"].includes(run.status));
  check("the file-change card's run waits when it is stopped", live !== undefined && waiting.pending.approvals.some((approval) => approval.live), { runs: waiting.runs.map((run) => run.status) });
  if (live) await withT3Script(t3("orchestration:operate"), (client) => client.interruptRun(threadId, live.id));
  const link2 = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link2) throw new Error("no second pairing link");
  const after = before.error ? ({ error: "not run: the first browser run failed" } as Report) : browse("build-after-stop", stepsAfterStop(link2));
  const failure = before.error ?? after.error;
  const built: Report = { ...(failure === undefined ? {} : { error: failure }), evals: [...(before.evals ?? []), ...(after.evals ?? [])], console: [...(before.console ?? []), ...(after.console ?? [])], pageErrors: [...(before.pageErrors ?? []), ...(after.pageErrors ?? [])] };
  fs.writeFileSync(path.join(out, "console.json"), JSON.stringify({ console: built.console ?? [], pageErrors: built.pageErrors ?? [] }, null, 2));
  check("the browser run on the production build finished", !built.error, built.error);
  check("no page errors", (built.pageErrors ?? []).length === 0, built.pageErrors);

  // Vite dev for steps 7 and 8, in its own process group (stopped below, by that group).
  const devPort = values["dev-port"]!;
  // Its output to a file in the scratch state (with no stdout at all `vp dev` doesn't come up).
  const devLog = fs.openSync(path.join(scratch, "vite-dev.log"), "w");
  devServer = spawn("nice", ["-n", "10", process.execPath, path.join(repo, "scripts/ws.mjs"), "dev", "@open-bots/bot-web"], {
    cwd: repo,
    // No file watcher: it serves the sources once, and a host short of inotify instances would fail it (EMFILE).
    env: { ...process.env, OPEN_BOTS_WEB_PORT: devPort, OPEN_BOTS_DEFAULT_SERVER_URL: `http://127.0.0.1:${values["t3-port"]}`, OPEN_BOTS_VITE_WATCH: "0" },
    detached: true,
    stdio: ["ignore", devLog, devLog],
  });
  const devUrl = `http://127.0.0.1:${devPort}`;
  for (const started = Date.now(); ; await new Promise((resolve) => setTimeout(resolve, 500))) {
    const up = await fetch(`${devUrl}/`).then((response) => response.ok, () => false);
    if (up) break;
    if (Date.now() - started > 90_000) throw new Error(`the Vite dev server didn't answer on ${devUrl}`);
  }
  const devLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", devPort))?.[0];
  if (!devLink) throw new Error("no pairing link for the dev server");
  const dev = browse("dev", [
    { goto: devLink },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    { goto: `${devUrl}/bots/${slug}` },
    { waitFor: "[data-testid=composer-input]" },
    { sleep: 1_000 },
    ...devSteps,
    // Vite dev compiles each module on its first request: on a loaded host the first page takes minutes.
  ], 150_000);
  check("the browser run on the dev server (steps 7 and 8) finished", !dev.error, dev.error);
  const report: Report = { ...built, evals: [...(built.evals ?? []), ...(dev.evals ?? [])] };
  type Seen = {
    label: string;
    cards: Array<{ note: string | null; view: { width: number; height: number; text: string } | null; request: string | null; widths: Array<number> }>;
    outcomes: Array<string>;
    worked: Array<string>;
    status: string | null;
    pending: string | null;
    row: string | null;
    replies: Array<{ text: string; breaks: number }>;
    chips: Array<string>;
  };
  const seen = new Map((report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as Seen).map((entry) => [entry.label, entry]));
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));
  // The server's own record of the chat (its requests and runs, in its order), for a line that is missing.
  const projected = await withT3Script(t3(), (client) => client.projection(threadId)).catch((error: unknown) => ({ error: String(error) }));
  fs.writeFileSync(path.join(out, "projection.json"), JSON.stringify(projected, null, 2));
  const at = (label: string) => seen.get(label);
  // The note sits under View full request since simplify-v04 §1.7 (explainer text out of the card).
  check("the file-change card says the server sent no content (under View full request)", at("card-desktop")?.cards[0]?.note === null && at("card-phone-full")?.cards[0]?.request?.includes("The server doesn't send the file's new content with this request, so it can't be shown here.") === true, { desktop: at("card-desktop")?.cards, opened: at("card-phone-full")?.cards });
  check("…and the header says Needs you while it waits", at("card-desktop")?.status?.includes("Needs you") === true, at("card-desktop")?.status);
  const phoneView = at("card-phone")?.cards[0]?.view;
  const phoneToggle = (seen.get("card-phone-toggle") as unknown as { height: number } | undefined)?.height ?? 0;
  check("View full request shows at 390, a 44px target", phoneView !== null && phoneView !== undefined && phoneView.width > 0 && Math.max(phoneView.height, phoneToggle) >= 44, { phoneView, phoneToggle });
  const [cardWidth = 0, denyWidth = 0, allowWidth = 0] = at("card-phone")?.cards[0]?.widths ?? [];
  check("bug 5: at 390 Deny is as wide as Allow once, each the card's full width", denyWidth > 0 && denyWidth === allowWidth && denyWidth >= cardWidth * 0.8, { card: cardWidth, deny: denyWidth, allow: allowWidth });
  check("…and opens the request (Files)", at("card-phone-full")?.cards[0]?.request?.includes("MEMORY.md") === true, at("card-phone-full")?.cards[0]?.request);
  const stopped = at("stopped-desktop");
  // At rest the header has no status word at all (simplify-v04 change 2), so an absent one counts.
  check("after Stop: no card, nothing needs you", stopped?.cards.length === 0 && (stopped.status ?? "").includes("Needs you") === false, stopped);
  check("…and 'Stopped before you answered · Edit MEMORY.md' where the card was", stopped?.outcomes.some((line) => line.startsWith("Stopped before you answered") && line.includes("Edit MEMORY.md")) === true, stopped?.outcomes);
  // Said once: as "Denied · Edit MEMORY.md", or, when the declined edit was the run's only work, by its
  // fold line ("Worked for … · Declined …", feed.ts FLOW-WALK A11), as dock-e2e reads it.
  const denied = at("denied");
  const deniedLines = [...(denied?.outcomes ?? []).filter((line) => line.startsWith("Denied") && line.includes("MEMORY.md")), ...(denied?.worked ?? []).filter((line) => /\bDeclined\b/.test(line))];
  check("a Deny leaves one line that says so ('Denied · Edit MEMORY.md' or the fold's 'Declined …')", deniedLines.length === 1, { outcomes: denied?.outcomes, worked: denied?.worked });
  const stale = at("stale");
  check("a card its run left unanswered: no card, not 'Needs you'", stale?.cards.length === 0 && (stale.status ?? "").includes("Needs you") === false, stale);
  check("…it reads 'Not answered'", stale?.outcomes.some((line) => line.startsWith("Not answered")) === true, { outcomes: stale?.outcomes, page: seen.get("stale-state") });
  check("…and the roster row doesn't need you", stale?.row !== null && stale?.row !== undefined && stale.row !== "needs-you", stale?.row);
  check("no edit that nobody allowed says 'Memory updated'", stale?.chips.some((chip) => chip.includes("Memory updated")) === false, stale?.chips);
  check("the pending row says Writing once the thought ends", at("writing")?.pending?.startsWith("Writing") === true, at("writing")?.pending);
  check("…and while that later run works, the roster row doesn't need you either", typeof at("writing")?.row === "string" && at("writing")?.row !== "needs-you", at("writing")?.row);
  const breaks = at("breaks-desktop")?.replies.at(-1);
  check("single line breaks are kept (1, 2, 3 and the address)", breaks !== undefined && breaks.breaks === 6, breaks);
  const image = (report.evals ?? []).map((value) => (value.startsWith('{"label":"image-send"') ? (JSON.parse(value) as { ok: boolean; error: string | null; attachments: number | null }) : null)).find((value) => value !== null);
  check("a message with an image is sent and shows its attachment", image?.ok === true && image.attachments === 1, image);
  const replay = (report.evals ?? []).map((value) => (value.startsWith('{"label":"replay"') ? (JSON.parse(value) as { first: boolean; again: boolean; copies: number; attachments: number | null; runs: number | null }) : null)).find((value) => value !== null);
  check("the same message and command id again (Retry after a lost answer) is replayed: one copy, one run", replay?.first === true && replay.again === true && replay.copies === 1 && replay.attachments === 1 && replay.runs === 1, replay);
  // In T3: the Stop's card is closed (bot-web's `cancel`, or the ACP adapter's own cancel if it got
  // there first), and so is the one the stale script left unanswered: the server closes it as the
  // run fails (from v0.1.18), or the chat that saw it does (`closeLeftOpen`). Nobody's answer either way.
  // Once more on a network error: after the browser run, fetch may reuse a keep-alive socket the
  // server has closed ("fetch failed" on the ticket POST).
  const readThread = () => withT3Script(t3(), (client) => client.thread(threadId));
  const requests = (await readThread().catch(() => readThread())).requests;
  say(`T3's requests: ${JSON.stringify(requests.map((request) => ({ status: request.status, decision: request.decision ?? null })))}`);
  check("in T3 the stopped run's request is closed", requests[0] !== undefined && requests[0].status !== "pending", requests[0]);
  check("…and the one its failed run left, with nobody's answer", (requests[2]?.status === "cancelled" && (requests[2].decision ?? null) === null) || (requests[2]?.status === "resolved" && requests[2].decision === "cancel"), requests[2]);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  // Only the dev server this run started, by its process group (never by name).
  if (devServer !== null) signalGroup(devServer);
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
