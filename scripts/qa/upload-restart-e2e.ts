#!/usr/bin/env node
// A restart of OpenBots in the middle of an upload (PR #180: Retry on a file whose upload the
// computer didn't answer; bot-web Composer.tsx `retry`, lib/files.ts `uploadToInbox`), live on a
// PRIVATE throwaway stack (this checkout's launcher, a scratch state dir, its own ports; the shared
// :4773 and the user's 3773/3774 are never touched) with the fake agent (no model call), in headless
// Chrome against this checkout's PRODUCTION build (`node scripts/ws.mjs build @open-bots/bot-web`
// first). The launcher sees none of this host's own CLIs or home (privateStack.mjs `hostFreeEnv`).
//
// The person attaches two files in a Bot's chat (a small note, then a 3 MB CSV), writes a line and
// sends. The browser's traffic goes through a loopback proxy of this script (--proxy-port) that
// forwards everything as is and sends the upload's body on at 64 KB/s, so the CSV is part way over
// the wire when it is cut. (DevTools' own upload throttle, `Network.emulateNetworkConditions`, holds
// the whole request back instead: a restart then meets a refused connection, never a cut body.)
// Once the page says "Uploading 2 of 2" and the launcher has 256 KB of the CSV's body, `openbots
// restart` runs. Then:
//   - the cut upload says "…didn't answer." with Retry; the words and both files stay in the composer;
//     the note is in the Bot's inbox/, the CSV is not;
//   - nothing goes again by itself: with the computer back (and the page reconnected) and 10 s more,
//     still no message in the chat and no CSV in inbox/;
//   - one tap on Retry sends the words and both files: the CSV lands byte for byte, the note is not
//     uploaded a second time (inbox/ holds exactly the two), and the chat has exactly one message,
//     naming both files.
// Every listener (the proxy too) binds 127.0.0.1. Screenshots: the cut upload (1440 light, 390 light), after Retry (1440 light).
//
//   node scripts/qa/upload-restart-e2e.ts --t3-port 4731 --control-port 4732 --web-port 5131 --proxy-port 5132 [--out /tmp/upload-restart] [--keep]
import "../lib/privateHome.mjs";

import { execFile, execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { hostFreeEnv } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5131" },
    "t3-port": { type: "string", default: "4731" },
    "control-port": { type: "string", default: "4732" },
    "proxy-port": { type: "string", default: "5132" },
    out: { type: "string", default: path.join(os.tmpdir(), "upload-restart") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"], values["proxy-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "upload-restart-"));
const isolated = hostFreeEnv(scratch);
const env: Record<string, string | undefined> = { ...isolated.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const launcher = [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev"];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [...launcher, ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const openbotsLater = promisify(execFile);
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "desk";
const WORDS = "Can you sum up these two?";
const NOTE = { name: "notes.md", type: "text/markdown", bytes: Buffer.from("# Notes\n\nQ3 went well.\n") };
// 3 MB of CSV rows: at 64 KB/s about 47 s on the wire, so the restart lands inside it.
const CSV = { name: "sales.csv", type: "text/csv", bytes: Buffer.from(`region,month,amount\n${Array.from({ length: 330_000 }, (_, index) => `r${index % 7},m${index % 12},${(index * 37) % 1000}`).join("\n")}\n`.slice(0, 3 * 1024 * 1024)) };
const UP_BYTES_PER_SECOND = 64 * 1024;

type Page = {
  goto: (url: string) => Promise<unknown>;
  waitFor: (selector: string, options?: { timeout?: number }) => Promise<boolean>;
  evaluate: (expression: string) => Promise<unknown>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  on: (listener: (message: { method?: string; params?: Record<string, unknown> }) => void) => () => void;
  screenshot: (file: string) => Promise<string>;
  consoleErrors: Array<string>;
  close: () => Promise<void>;
};
type Chrome = { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void };

/**
 * A loopback HTTP proxy for the browser: plain requests forwarded as they are, CONNECT (the page's
 * WebSockets) piped, and an inbox upload's body sent on at UP_BYTES_PER_SECOND. `upstreamBytes`:
 * how much of the CSV's body has gone on to the launcher; `cut`: how its upload ended.
 */
const relay = { upstreamBytes: 0, cut: null as string | null, puts: [] as Array<string> };
const proxy = http.createServer((request, response) => {
  const target = new URL(request.url ?? "/");
  // Only the CSV's upload until its first cut: a Retry after the restart goes at full speed.
  const csvUpload = request.method === "PUT" && target.pathname.includes(`/files/inbox/${encodeURIComponent(CSV.name)}`);
  const throttled = csvUpload && relay.cut === null;
  const upstream = http.request({ host: "127.0.0.1", port: Number(target.port), method: request.method, path: `${target.pathname}${target.search}`, headers: request.headers, agent: false }, (answer) => {
    if (csvUpload) relay.puts.push(throttled ? `answered ${answer.statusCode} after ${relay.upstreamBytes} bytes` : `answered ${answer.statusCode} (full speed)`);
    response.writeHead(answer.statusCode ?? 502, answer.headers);
    answer.pipe(response);
  });
  upstream.on("error", (error) => {
    if (!csvUpload) return void response.socket?.destroy();
    const how = `upstream ${(error as NodeJS.ErrnoException).code ?? error.message} after ${relay.upstreamBytes} bytes`;
    relay.puts.push(how);
    relay.cut ??= how;
    response.socket?.destroy();
  });
  if (!throttled) {
    request.pipe(upstream);
    return;
  }
  relay.upstreamBytes = 0;
  request.on("data", (chunk: Buffer) => {
    request.pause();
    let at = 0;
    const next = () => {
      if (at >= chunk.length) return void request.resume();
      const piece = chunk.subarray(at, at + 8 * 1024);
      at += piece.length;
      upstream.write(piece, () => {
        relay.upstreamBytes += piece.length;
        setTimeout(next, (piece.length / UP_BYTES_PER_SECOND) * 1000);
      });
    };
    next();
  });
  request.on("end", () => upstream.end());
});
proxy.on("connect", (request, socket, head) => {
  const [host, port] = (request.url ?? "").split(":");
  if (host !== "127.0.0.1") return void socket.destroy();
  const upstream = net.connect(Number(port), "127.0.0.1", () => {
    socket.write("HTTP/1.1 200 Connection Established\r\n\r\n");
    if (head.length > 0) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
});

let chrome: Chrome | null = null;
let running = false;
let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  running = true;
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = () => makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control().listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control().createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Desk", description: "Upload restart QA.", avatar: { shape: "squircle", color: "#2f9e72" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa upload restart" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const admin = t3();
  const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(admin, (client) => client.pinThread(threadId));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control().putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  const inboxDir = path.join(workspaceRoot, "inbox");
  const inbox = () => (fs.existsSync(inboxDir) ? fs.readdirSync(inboxDir).sort() : []);
  const userMessages = async () => (await withT3Script(t3(), (client) => client.thread(threadId))).messages.filter((message) => message.role === "user");

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  await new Promise<void>((resolve, reject) => proxy.once("error", reject).listen(Number(values["proxy-port"]), "127.0.0.1", () => resolve()));
  // Loopback too goes through the proxy (`<-loopback>` takes Chrome's own loopback bypass away).
  chrome = (await launchChrome({ args: [`--proxy-server=http://127.0.0.1:${values["proxy-port"]}`, "--proxy-bypass-list=<-loopback>"] })) as Chrome;
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const page = await chrome.newPage({ width: 1440, height: 900 });
  await page.goto(link);
  await page.waitFor("[data-testid=app-shell]", { timeout: 60_000 });
  await page.goto(`${web}/bots/${SLUG}`);
  // Open, not only there: while it says "Loading…" the box is shut, takes no focus, and what is written goes nowhere.
  await page.waitFor("[data-testid=composer-input]:not(:disabled)", { timeout: 60_000 });

  // The page's own record of the CSV's PUT going out (its request id), from DevTools' network events.
  await page.send("Network.enable");
  let csvPut: { readonly id: string; readonly at: number } | null = null;
  let csvPutEnded: string | null = null;
  page.on((message) => {
    const params = message.params as { requestId?: string; request?: { url?: string; method?: string }; errorText?: string; response?: { status?: number } } | undefined;
    if (message.method === "Network.requestWillBeSent" && params?.request?.method === "PUT" && params.request.url?.includes(`/files/inbox/${encodeURIComponent(CSV.name)}`)) csvPut ??= { id: params.requestId!, at: Date.now() };
    if (csvPut !== null && params?.requestId === csvPut.id && message.method === "Network.loadingFailed") csvPutEnded = `failed: ${params.errorText}`;
    if (csvPut !== null && params?.requestId === csvPut.id && message.method === "Network.responseReceived") csvPutEnded = `answered ${params.response?.status}`;
  });
  const composer = async () =>
    (await page.evaluate(
      `(() => { const error = document.querySelector('[data-testid=composer-attach-error]'); return { text: document.querySelector('[data-testid=composer-input]')?.value ?? null, files: [...document.querySelectorAll('[data-testid=composer-file]')].map((node) => node.textContent?.trim() ?? ''), uploading: document.querySelector('[data-testid=composer-uploading]')?.textContent ?? null, error: error?.textContent ?? null, retry: !!document.querySelector('[data-testid=composer-attach-retry]') }; })()`,
    )) as { text: string | null; files: Array<string>; uploading: string | null; error: string | null; retry: boolean };

  // Attach both, write the line, slow the upload, send.
  await page.evaluate(`(() => {
    const input = document.querySelector('[data-testid=composer-file-input]');
    const transfer = new DataTransfer();
    for (const file of ${JSON.stringify([NOTE, CSV].map((file) => ({ name: file.name, type: file.type, data: file.bytes.toString("base64") })))}) {
      const bytes = Uint8Array.from(atob(file.data), (char) => char.charCodeAt(0));
      transfer.items.add(new File([bytes], file.name, { type: file.type }));
    }
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return 'noop';
  })()`);
  await page.evaluate(`document.querySelector('[data-testid=composer-input]').focus(), 'noop'`);
  await page.send("Input.insertText", { text: WORDS });
  await sleep(400);
  const before = await composer();
  check("the composer holds the words and both files", before.text === WORDS && before.files.length === 2, before);
  check("send pressed", (await page.evaluate(`(() => { const button = document.querySelector('[data-testid=composer-send]'); if (!button || button.disabled) return false; button.click(); return true; })()`)) === true);

  // Mid-upload: the page says "Uploading 2 of 2", the CSV's PUT is out and unanswered, and 256 KB of its body reached the launcher.
  let midway: { uploading: string | null; inbox: Array<string>; msInFlight: number; upstreamBytes: number } | null = null;
  for (const started = Date.now(); Date.now() - started < 60_000 && midway === null; await sleep(100)) {
    const facts = await composer();
    if (csvPut !== null && csvPutEnded === null && relay.upstreamBytes >= 256 * 1024 && facts.uploading?.includes("2 of 2")) midway = { uploading: facts.uploading, inbox: inbox(), msInFlight: Date.now() - (csvPut as { at: number }).at, upstreamBytes: relay.upstreamBytes };
  }
  check("mid-upload: the page says Uploading 2 of 2, the CSV's PUT is out, the note is in inbox/", midway !== null && JSON.stringify(midway.inbox) === JSON.stringify([NOTE.name]), midway ?? { csvPut, csvPutEnded, inbox: inbox() });
  if (midway === null) throw new Error("never mid-upload");
  say(`restarting OpenBots ${midway.msInFlight} ms into the CSV's upload, ${midway.upstreamBytes} of ${CSV.bytes.length} bytes sent on`);
  const restartStarted = Date.now();
  const restart = openbotsLater(process.execPath, [...launcher, "restart"], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });

  // The cut upload: its line and Retry, the words and files kept.
  let cut = null as Awaited<ReturnType<typeof composer>> | null;
  for (const started = Date.now(); Date.now() - started < 90_000; await sleep(200)) {
    const facts = await composer();
    if (facts.error !== null) {
      cut = facts;
      break;
    }
  }
  say(`the CSV's PUT: ${csvPutEnded ?? "no end seen"}; at the proxy: ${relay.cut ?? "no cut seen"}`);
  check("the CSV's upload was cut part way, on an open connection (never answered)", csvPutEnded !== null && (csvPutEnded as string).startsWith("failed") && relay.cut !== null && relay.upstreamBytes < CSV.bytes.length, { csvPutEnded, cut: relay.cut });
  check("the cut upload says the computer didn't answer, with Retry", cut !== null && /sales\.csv: OpenBots on your computer didn't answer\./.test(cut.error ?? "") && cut.retry, cut);
  check("the words and both files stay in the composer", cut !== null && cut.text === WORDS && cut.files.length === 2, cut);
  await page.screenshot(path.join(out, "cut-1440-light.png"));
  await restart;
  say(`openbots restart took ${Date.now() - restartStarted} ms`);
  check("after the restart: the note is in inbox/, the CSV is not", JSON.stringify(inbox()) === JSON.stringify([NOTE.name]), inbox());

  // Nothing goes again by itself: the page reconnects (the launcher answers it), then 10 s more.
  let back = false;
  let banner: unknown = null;
  for (const started = Date.now(); Date.now() - started < 60_000 && !back; await sleep(500)) {
    banner = await page.evaluate("document.documentElement.hasAttribute('data-reach-banner') ? (document.querySelector('[data-testid=reach-banner]')?.textContent ?? 'banner') : null");
    const health = await fetch(`http://127.0.0.1:${values["control-port"]}/v1/health`).then(() => true, () => false);
    back = health && banner === null;
  }
  check("the page is back in touch with the computer (no reach banner)", back, { banner });
  await sleep(10_000);
  const waited = await composer();
  check("nothing was sent again by itself: no message, no CSV, the composer as it was", (await userMessages()).length === 0 && JSON.stringify(inbox()) === JSON.stringify([NOTE.name]) && waited.text === WORDS && waited.files.length === 2 && waited.retry, { waited, inbox: inbox() });
  await page.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 3, mobile: true });
  await sleep(600);
  await page.screenshot(path.join(out, "cut-390-light.png"));
  await page.send("Emulation.clearDeviceMetricsOverride");
  await sleep(400);

  // One tap on Retry: the words and both files, the note not uploaded twice.
  check("Retry tapped", (await page.evaluate(`(() => { const button = document.querySelector('[data-testid=composer-attach-retry]'); if (!button) return false; button.click(); return true; })()`)) === true);
  let sent: Array<{ text: string }> = [];
  for (const started = Date.now(); Date.now() - started < 60_000 && sent.length === 0; await sleep(400)) sent = (await userMessages()) as Array<{ text: string }>;
  await sleep(2_000);
  sent = (await userMessages()) as Array<{ text: string }>;
  check("the chat has exactly one message, with the words and both files", sent.length === 1 && sent[0]!.text.startsWith(WORDS) && sent[0]!.text.includes(`[file] inbox/${NOTE.name}`) && sent[0]!.text.includes(`[file] inbox/${CSV.name}`), sent.map((message) => message.text));
  check("inbox/ holds exactly the two (the note was not uploaded again)", JSON.stringify(inbox()) === JSON.stringify([NOTE.name, CSV.name].sort()), inbox());
  check("the CSV is in inbox/ byte for byte", fs.existsSync(path.join(inboxDir, CSV.name)) && fs.readFileSync(path.join(inboxDir, CSV.name)).equals(CSV.bytes));
  say(`the CSV's PUTs at the proxy: ${JSON.stringify(relay.puts)}`);
  const after = await composer();
  check("the composer is empty again, with no error line", after.text === "" && after.files.length === 0 && after.error === null, after);
  await sleep(800);
  await page.screenshot(path.join(out, "sent-1440-light.png"));
  // A page error from the cut request itself is expected; anything else is not.
  const unexpected = page.consoleErrors.filter((line) => !/Failed to load resource|ERR_CONNECTION|net::|fetch/i.test(line));
  check("no page errors beyond the cut request", unexpected.length === 0, unexpected);
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  chrome?.close();
  proxy.close();
  proxy.closeAllConnections();
  if (running) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) for (const dir of [scratch, isolated.home, isolated.bin]) removeState(dir);
}
const failedCount = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed: failedCount }));
process.exit(failedCount > 0 || exitCode !== 0 ? 1 : 0);
