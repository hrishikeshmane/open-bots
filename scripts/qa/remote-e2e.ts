#!/usr/bin/env node
// Remote access end to end (docs/hld/phone-loop.md §7; v0.4 M4's one origin), OFFLINE: no tailnet,
// no tailscaled, no model. A private throwaway stack (this checkout's launcher, a scratch state dir,
// ports of this run's own; never the shared :4773 and never 3773/3774), a fake `tailscale` CLI
// (fake-tailscale.mjs) and a fake Tailscale Serve (fake-serve.mjs: TLS with a throwaway CA's
// certificate for box.tail1234.ts.net on a high loopback port, the owner's Tailscale-User-Login,
// X-Forwarded-*). Chrome resolves the tailnet name to 127.0.0.1 (--host-resolver-rules) and
// trusts only that certificate (--ignore-certificate-errors-spki-list). The fake agent answers.
//
//   npm run build   (or: node scripts/ws.mjs build @open-bots/bot-web)
//   node scripts/qa/remote-e2e.ts [--t3-port 4851 --control-port 4852 --web-port 5251 --gate-port 4853 --router-port 4854]
//     [--serve-port 18651 --user-serve-port 18652] [--shots DIR] [--keep]
//   (the two Serve ports are the fake Serve's, on loopback: give a run its own so two runs never share them)
//
// Checks (each printed ok/FAIL; exit 1 on any failure):
//   url      `--no-apply` prints the one serve line and exits 2; a port the user's own server's
//            Tailscale HTTPS holds is a conflict with a clear message (no product name), not drift;
//            Funnel on the port refuses; other people's devices print the owner rule; `openbots url`
//            runs the line itself, the self-test passes through the tailnet name, and it prints the
//            URL, a terminal QR code and a one-use code; one Serve mapping is ours; `--plain`;
//   router   one origin: the server's paths through the gate, /v1 to the launcher, the rest to the
//            web app; dot segments (raw, encoded once and twice), encoded slashes, absolute-form,
//            case and encoded letters never reach the server outside the gate's allowlist; another
//            person's device and a Funnel request (no identity) are 403 on every destination;
//   static   /openbots.json names the one origin for the web app, the server and the launcher, with
//            CSP and HSTS; the master token is 403 local_only;
//   phone    the code from `pair --phone` → /pair/phone#code=… at 390: the code leaves the address
//            bar, Connect this phone, the push opt-in; same-origin reads with the device token; the phone
//            chats with the Bot and answers its card (no gate or router 404 for any phone flow); it
//            can't make a Bot (Change this on your computer);
//   computer Settings › Computer › Manage devices lists the phone; Add a phone shows a QR code and the code;
//   sign out Sign out this phone with the computer out of reach says it may still be signed in and keeps its
//            key; pressed again with the computer back, it is signed out on both; then it pairs again;
//   revoke   from the computer: the phone's launcher calls are 401, its server session is gone;
//   drift    the user's own server mapped on another port keeps remote on; Funnel switched on → a
//            check turns remote off and the router stops answering; `url off` removes its own mapping;
//   switch   Settings' switch: GET /v1/remote/setup says Tailscale is ready, POST /v1/remote/on runs the
//            same flow in the launcher (its steps in `turnOn`) and remote access is on at the same address;
//   stop     `stop` removes the mapping first (nothing points at a free router port), `start` brings
//            the phone URL back.
import "../lib/privateHome.mjs";

import { execFileSync, spawn, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as https from "node:https";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { launchChrome } from "./cdp.mjs";
import { makeCertificates } from "./fake-serve.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4851" },
    "control-port": { type: "string", default: "4852" },
    "web-port": { type: "string", default: "5251" },
    "gate-port": { type: "string", default: "4853" },
    "router-port": { type: "string", default: "4854" },
    "serve-port": { type: "string", default: "18651" },
    "user-serve-port": { type: "string", default: "18652" },
    shots: { type: "string" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"], values["gate-port"], values["router-port"], values["serve-port"], values["user-serve-port"]]) {
  if (["3773", "3774", "4773", "4776", "4778", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's T3; 4773/4776/4778/4779/5174 the shared stack)`);
}
const dist = path.join(repo, "apps", "bot-web", "dist");
if (!fs.existsSync(path.join(dist, "index.html"))) throw new Error("no built web app in apps/bot-web/dist: run `node scripts/ws.mjs build @open-bots/bot-web` first");

const HOST = "box.tail1234.ts.net";
const OWNER = "you@example.com";
/** The one Serve port (the fake Serve listens on it, on loopback), and another for the user's own server's mapping. */
const SERVE_PORT = Number(values["serve-port"]);
const USER_SERVER_PORT = Number(values["user-serve-port"]);
const REMOTE = `https://${HOST}:${SERVE_PORT}`;
const web = `http://127.0.0.1:${values["web-port"]}`;
const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "openbots-remote-e2e-")));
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

// ---- the fake tailnet ---------------------------------------------------------------------------
const certs = makeCertificates(path.join(scratch, "tls"), HOST);
const statePath = path.join(scratch, "tailscale-state.json");
const tailnet = {
  status: {
    BackendState: "Running",
    Self: { DNSName: `${HOST}.`, UserID: 1, Online: true, HostName: "box" },
    User: { 1: { ID: 1, LoginName: OWNER, DisplayName: "You" }, 2: { ID: 2, LoginName: "them@example.com", DisplayName: "Them" } },
    Peer: { "nodekey:phone": { UserID: 1, DNSName: "phone.tail1234.ts.net.", Online: true }, "nodekey:theirs": { UserID: 2, DNSName: "theirs.tail1234.ts.net.", Online: true } },
    CurrentTailnet: { Name: OWNER, MagicDNSSuffix: "tail1234.ts.net", MagicDNSEnabled: true },
    CertDomains: [HOST],
  },
  serve: {},
};
fs.writeFileSync(statePath, `${JSON.stringify(tailnet, null, 2)}\n`);
const tailscaleBin = path.join(scratch, "bin", "tailscale");
fs.mkdirSync(path.dirname(tailscaleBin), { recursive: true });
fs.writeFileSync(tailscaleBin, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(path.join(repo, "scripts/qa/fake-tailscale.mjs"))} ${JSON.stringify(statePath)} "$@"\n`, { mode: 0o755 });
type Serve = { TCP?: Record<string, unknown>; Web?: Record<string, unknown>; AllowFunnel?: Record<string, boolean> };
const editServe = (fn: (serve: Serve) => void) => {
  const state = JSON.parse(fs.readFileSync(statePath, "utf8")) as { serve: Serve };
  state.serve ??= {};
  fn(state.serve);
  fs.writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
};
const readServe = () => (JSON.parse(fs.readFileSync(statePath, "utf8")) as { serve: Serve }).serve;
/** A mapping someone else made: the user's own server's Tailscale HTTPS (the fake Serve never connects to 3773). */
const mapUserServer = (port: number) =>
  editServe((serve) => {
    serve.TCP = { ...serve.TCP, [String(port)]: { HTTPS: true } };
    serve.Web = { ...serve.Web, [`${HOST}:${port}`]: { Handlers: { "/": { Proxy: "http://127.0.0.1:3773" } } } };
  });
const unmap = (port: number) =>
  editServe((serve) => {
    delete serve.TCP?.[String(port)];
    delete serve.Web?.[`${HOST}:${port}`];
  });
// Its own process: this script's synchronous CLI calls would block a fake Serve in this event loop.
fs.writeFileSync(path.join(scratch, "tls", "serve-leaf.pem"), certs.cert);
fs.writeFileSync(path.join(scratch, "tls", "serve-leaf.key"), certs.key, { mode: 0o600 });
const serveLog = fs.openSync(path.join(scratch, "fake-serve.log"), "a");
const serve = spawn(process.execPath, [path.join(repo, "scripts/qa/fake-serve.mjs"), statePath, path.join(scratch, "tls", "serve-leaf.pem"), path.join(scratch, "tls", "serve-leaf.key")], { stdio: ["ignore", serveLog, serveLog] });

/** One HTTPS request through the fake Serve (the raw path as given, extra headers), trusting only the throwaway CA. */
function remoteRequest(target: string, { method = "GET", headers = {}, body, port = SERVE_PORT }: { method?: string; headers?: Record<string, string>; body?: string; port?: number } = {}): Promise<{ status: number; headers: Record<string, unknown>; text: string; json: unknown }> {
  return new Promise((resolve, reject) => {
    const rawPath = target.startsWith(REMOTE) ? target.slice(REMOTE.length) || "/" : target;
    const request = https.request({ host: "127.0.0.1", port, method, path: rawPath, servername: HOST, ca: certs.ca, headers: { host: `${HOST}:${port}`, ...headers, ...(body === undefined ? {} : { "content-length": Buffer.byteLength(body) }) }, agent: false }, (response) => {
      let text = "";
      response.setEncoding("utf8");
      response.on("data", (chunk: string) => (text += chunk));
      response.on("end", () => {
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }
        resolve({ status: response.statusCode ?? 0, headers: response.headers, text, json });
      });
    });
    request.on("error", reject);
    if (body !== undefined) request.write(body);
    request.end();
  });
}

// ---- the private stack --------------------------------------------------------------------------
const env = {
  ...process.env,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_SERVER_PORT: values["t3-port"]!,
  OPEN_BOTS_CONTROL_PORT: values["control-port"]!,
  OPEN_BOTS_WEB_PORT: values["web-port"]!,
  OPEN_BOTS_TAILSCALE: tailscaleBin,
  // The self-test's tailnet name resolves to loopback and trusts the throwaway CA (dev launchers only).
  OPEN_BOTS_DEV_TAILNET_ADDRESS: "127.0.0.1",
  OPEN_BOTS_DEV_TAILNET_CA: certs.caFile,
};
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_SERVER_HOME;
delete (env as Record<string, string | undefined>).OPEN_BOTS_T3_PORT;
const cliPath = path.join(repo, "apps/openbots/bin/openbots.mjs");
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [cliPath, "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
/** The CLI's exit code and output, for the commands expected to refuse. */
const openbotsRun = (...args: Array<string>) => {
  const result = spawnSync(process.execPath, [cliPath, "--dev", ...args], { encoding: "utf8", env });
  return { code: result.status, out: `${result.stdout}${result.stderr}` };
};
const startArgs = ["--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!, "--web-root", webRoot, "--service-worker"];
const urlArgs = ["url", "--https-port", String(SERVE_PORT), "--gate-port", values["gate-port"]!, "--router-port", values["router-port"]!];
const routerLine = `serve --bg --https=${SERVE_PORT} http://127.0.0.1:${values["router-port"]}`;
const t3 = () => ({ url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json")) as { token: string }).token });
const supervisorLog = () => {
  try {
    return fs.readFileSync(path.join(scratch, "logs", "supervisor.log"), "utf8");
  } catch {
    return "";
  }
};
const noProductName = (text: string) => !/\bT3\b|\bthreads?\b/i.test(text.replace(/openbots-remote-e2e-[^\s/]*/g, ""));

const shots = values.shots ? path.resolve(values.shots) : null;
if (shots) fs.mkdirSync(shots, { recursive: true });
const chrome = await launchChrome({ args: [`--host-resolver-rules=MAP ${HOST} 127.0.0.1`, `--ignore-certificate-errors-spki-list=${certs.spki}`] });
let stackUp = false;

async function shoot(page: Awaited<ReturnType<typeof chrome.newPage>>, name: string, { widths = [390, 1440] as ReadonlyArray<number>, scrollTo }: { widths?: ReadonlyArray<number>; scrollTo?: string } = {}) {
  if (!shots) return;
  for (const width of widths) {
    for (const dark of [false, true]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: width < 768 ? 844 : 900, deviceScaleFactor: width < 768 ? 3 : 1, mobile: width < 768 });
      await page.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: dark ? "dark" : "light" }] });
      await sleep(500);
      if (scrollTo) await page.evaluate(`document.querySelector(${JSON.stringify(scrollTo)})?.scrollIntoView({ block: "start" })`);
      await sleep(250);
      await page.screenshot(path.join(shots, `${name}-${width}-${dark ? "dark" : "light"}.png`));
    }
  }
}

try {
  say(`private stack: server :${values["t3-port"]}, launcher API :${values["control-port"]}, web :${values["web-port"]}, gate :${values["gate-port"]}, router :${values["router-port"]} (state ${scratch}); fake Serve on ${HOST}:${SERVE_PORT}`);
  openbots("start", ...startArgs);
  stackUp = true;
  const token = fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token });

  // A Bot on the fake agent, as in phone-loop-e2e.ts.
  const slug = "chief-of-staff";
  const workspaceRoot = path.join(scratch, "projects", slug);
  fs.mkdirSync(workspaceRoot, { recursive: true });
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Remote QA.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa" } };
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: "Chief of Staff" }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: "Chief of Staff", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  // The computer's own browser, paired on loopback (it stores the Bot's state through the launcher).
  const desk = await chrome.newPage({ width: 1440, height: 900 });
  const pairLink = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!pairLink) throw new Error("no pairing link");
  await desk.goto(pairLink);
  await desk.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await until("the Bot's state is stored", async () => (await control.botState(slug)).ok, (ok) => ok, 30_000).catch(() => false);

  // ---- openbots url ---------------------------------------------------------------------------
  const printed = openbotsRun(...urlArgs, "--no-apply");
  check("url --no-apply prints the one serve line and exits 2", printed.code === 2 && printed.out.includes(routerLine) && !fs.existsSync(path.join(scratch, "control", "remote.json")), printed.out);
  check("other people's devices on the tailnet: the owner rule names the one port", printed.out.includes(`"src":["${OWNER}"]`) && printed.out.includes(`${OWNER}:${SERVE_PORT}"`), printed.out);
  mapUserServer(SERVE_PORT);
  const taken = openbotsRun(...urlArgs);
  check("the user's own server's Tailscale HTTPS on the port: a conflict with a clear message, nothing changed", taken.code === 1 && new RegExp(`port ${SERVE_PORT} is taken: Tailscale Serve sends it to another app on this computer \\(127\\.0\\.0\\.1:3773`).test(taken.out) && /never changes a mapping it didn't make/.test(taken.out) && /--https-port \d+/.test(taken.out), taken.out);
  check("its message names no product", noProductName(taken.out), taken.out);
  check("the user's own mapping is untouched", JSON.stringify(readServe().Web?.[`${HOST}:${SERVE_PORT}`]).includes("127.0.0.1:3773"));
  unmap(SERVE_PORT);
  // From here on the user's own server keeps its Tailscale HTTPS on another port, beside ours.
  mapUserServer(USER_SERVER_PORT);
  editServe((state) => {
    state.AllowFunnel = { [`${HOST}:${SERVE_PORT}`]: true };
  });
  const funnel = openbotsRun(...urlArgs);
  check("Funnel on the port: url refuses", funnel.code === 1 && /Funnel/.test(funnel.out), funnel);
  editServe((state) => {
    delete state.AllowFunnel;
  });
  const shown = openbotsRun(...urlArgs, "--label", "Test phone");
  check("openbots url runs the serve line itself (no --apply), and the self-test passes through the tailnet name", shown.code === 0 && shown.out.includes(`ran: `) && shown.out.includes(routerLine) && /ok: launcher/.test(shown.out) && /ok: server/.test(shown.out) && /ok: web/.test(shown.out), shown.out);
  const code = /enter the code: ([0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4})/.exec(shown.out)?.[1] ?? null;
  check("it prints the URL, a terminal QR code and a one-use code", shown.out.includes(`Your phone URL: ${REMOTE} (private to your tailnet; checked just now)`) && /[█▀▄]{8}/u.test(shown.out) && code !== null && shown.out.includes(`${REMOTE}/pair/phone#code=${code}`), shown.out);
  check("url's output names no product", noProductName(shown.out), shown.out);
  if (shots) fs.writeFileSync(path.join(shots, "openbots-url.txt"), shown.out);
  const remoteJson = JSON.parse(fs.readFileSync(path.join(scratch, "control", "remote.json"), "utf8")) as { state: string; layout: string; hostHeader: string; owner: { login: string }; targets: { router: number } };
  check("remote.json: on, one origin, the owner's login, Serve's Host passed through", remoteJson.state === "on" && remoteJson.layout === "one-origin" && remoteJson.owner.login === OWNER && remoteJson.hostHeader === "preserved" && remoteJson.targets.router === Number(values["router-port"]), remoteJson);
  check("remote.json is 0600", (fs.statSync(path.join(scratch, "control", "remote.json")).mode & 0o777) === 0o600);
  const mapped = Object.entries(readServe().Web ?? {}).map(([hostPort, value]) => `${hostPort} ${JSON.stringify(value)}`);
  check("one Serve mapping is ours, to the router; the user's own one stands beside it", mapped.length === 2 && mapped.some((line) => line.startsWith(`${HOST}:${SERVE_PORT} `) && line.includes(`127.0.0.1:${values["router-port"]}`)) && mapped.some((line) => line.startsWith(`${HOST}:${USER_SERVER_PORT} `) && line.includes("127.0.0.1:3773")), mapped);
  const plain = openbotsRun("url", "--plain");
  check("url --plain prints only the URL", plain.code === 0 && plain.out === `${REMOTE}\n`, plain.out);

  // ---- the router, through Serve --------------------------------------------------------------
  const environment = await remoteRequest(`${REMOTE}/.well-known/t3/environment`);
  check("one origin: the server's environment, through the gate", environment.status === 200 && typeof (environment.json as { environmentId?: string })?.environmentId === "string", environment.status);
  const health = await remoteRequest(`${REMOTE}/v1/health/challenge?nonce=${"n".repeat(43)}`);
  check("one origin: /v1 is the launcher's (its challenge answers, naming the Host it saw)", health.status === 200 && (health.json as { host?: string })?.host === `${HOST}:${SERVE_PORT}`, health.json);
  const app = await remoteRequest(`${REMOTE}/`);
  check("one origin: the rest is the web app (never the server's own UI), under the remote CSP", app.status === 200 && /<div id="root"|<title>/.test(app.text) && /frame-ancestors 'none'/.test(String(app.headers["content-security-policy"])), app.status);
  for (const [label, target, expect] of [
    ["Fable's measured bypass, encoded once", "/api/orchestration/%2e%2e/hooks/x", [400]],
    [".%2e", "/api/orchestration/.%2e/hooks/x", [400]],
    ["encoded twice", "/api/orchestration/%252e%252e/hooks/x", [400]],
    ["a raw dot segment from the launcher's space", "/v1/../api/hooks/x", [400]],
    ["from the web app's space", "/bots/%2e%2e/api/hooks/x", [400]],
    ["an encoded slash", "/v1%2f..%2fapi/hooks/x", [400]],
    ["an encoded backslash", "/api%5chooks%5cx", [400]],
    ["a doubled slash", "//api/hooks/x", [400]],
    ["absolute-form", `http://${HOST}/api/hooks/x`, [400]],
    ["absolute-form to the launcher", `https://${HOST}/v1/health`, [400]],
    ["case", "/API/hooks/x", [404]],
    ["an encoded letter", "/%61pi/hooks/x", [404]],
    ["an encoded letter, twice", "/%2561pi/hooks/x", [404]],
    ["a trailing dot", "/api./hooks/x", [404]],
    ["the server's webhooks", "/api/hooks/x", [404]],
    ["the server's MCP", "/mcp", [404]],
  ] as const) {
    const answer = await remoteRequest(target, { headers: { authorization: "Bearer x" } });
    check(`never the server: ${label} (${target}) is ${expect.join("/")}`, (expect as ReadonlyArray<number>).includes(answer.status), answer.status);
  }
  check("cookie sign-in is 404 through the gate", (await remoteRequest(`${REMOTE}/api/auth/browser-session`, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status === 404);
  for (const [who, headers] of [["another person's device on the tailnet", { "x-e2e-as": "them@example.com" }], ["a Funnel request (no tailnet identity)", { "x-e2e-funnel": "1" }]] as const) {
    const statuses = await Promise.all(["/.well-known/t3/environment", "/v1/health", "/", "/openbots.json"].map(async (target) => (await remoteRequest(target, { headers })).status));
    check(`${who}: 403 at the gate, the launcher and the web app`, statuses.every((status) => status === 403), statuses);
  }
  check("no Authorization: 401 at the gate", (await remoteRequest(`${REMOTE}/api/orchestration/shell`)).status === 401);
  check("the user's own server's port is never ours (the fake Serve never connects to it)", (await remoteRequest("/v1/health", { port: USER_SERVER_PORT })).status === 502);

  // ---- the static server and the launcher ----------------------------------------------------
  const config = await remoteRequest(`${REMOTE}/openbots.json`);
  const remoteConfig = (config.json as { remote?: Record<string, string> } | null)?.remote;
  check("/openbots.json: one origin for the web app, the server and the launcher", remoteConfig?.web === REMOTE && remoteConfig?.server === REMOTE && remoteConfig?.launcher === REMOTE, config.json);
  check("the remote web app: CSP (no framing, connections to the one origin), HSTS", /frame-ancestors 'none'/.test(String(config.headers["content-security-policy"])) && String(config.headers["content-security-policy"]).includes(`connect-src 'self' ${REMOTE}`) && String(config.headers["strict-transport-security"]).startsWith("max-age="), config.headers);
  const master = await remoteRequest(`${REMOTE}/v1/health`, { headers: { authorization: `Bearer ${token}`, origin: REMOTE } });
  check("the master token over remote access: 403 local_only", master.status === 403 && (master.json as { code?: string })?.code === "local_only", master.json);

  // ---- the phone ----------------------------------------------------------------------------------
  const pairOut = openbots("pair", "--phone", "--label", "Test phone");
  const link = /https:\/\/\S+\/pair\/phone#code=[A-Z0-9-]+/.exec(pairOut)?.[0] ?? null;
  check("pair --phone prints the link, a QR code and the code (and turns nothing on)", link !== null && link.startsWith(`${REMOTE}/pair/phone#code=`) && /[█▀▄]{8}/u.test(pairOut), pairOut);
  const phone = await chrome.newPage({ width: 390, height: 844 });
  // An Android phone's platform too: on a Mac host the page would read "MacIntel" with touch, an iPad.
  await phone.send("Emulation.setUserAgentOverride", { userAgent: "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36", platform: "Linux armv8l" });
  const logBefore = supervisorLog().length;
  await phone.goto(link!);
  await phone.waitFor("[data-testid=pair-this-phone]", { timeout: 30_000 });
  const address = (await phone.evaluate("location.href")) as string;
  check("the code left the address bar at once", !address.includes("#code") && address.endsWith("/pair/phone"), address);
  const prefilled = (await phone.evaluate(`document.querySelector("[data-testid=pair-phone-code]")?.value ?? ""`)) as string;
  check("Connect this phone: the code is filled in", /^[A-Z0-9]{4}-[A-Z0-9]{4}-[A-Z0-9]{4}$/.test(prefilled), prefilled);
  await shoot(phone, "pair-phone", { widths: [390] });
  await phone.click("[data-testid=pair-phone-submit]");
  await phone.waitFor("[data-testid=phone-push-opt-in]", { timeout: 30_000 }).catch(async () => {
    throw new Error(`pairing didn't finish: ${await phone.evaluate(`document.querySelector("[data-testid=pair-phone-error]")?.textContent ?? "no error shown"`)}`);
  });
  check("paired: the push opt-in comes next", true);
  await shoot(phone, "phone-push-opt-in", { widths: [390] });
  const stored = (await phone.evaluate(`localStorage.getItem("openbots:launcher-control:v2")`)) as string;
  const entry = Object.values(JSON.parse(stored) as Record<string, { url: string; token: string; device?: boolean }>)[0];
  check("the phone keeps a device token for the launcher on the one origin (never the master token)", entry?.url === REMOTE && entry.device === true && entry.token.startsWith("obd_") && entry.token !== token, entry && { ...entry, token: entry.token.slice(0, 8) });
  const sameOrigin = (await phone.evaluate(`fetch("/v1/devices/self", { headers: { authorization: "Bearer ${entry!.token}" } }).then((r) => r.status)`)) as number;
  check("a same-origin read with the device token (no Origin header, the browser's Sec-Fetch-Site)", sameOrigin === 200, sameOrigin);
  const devices = JSON.parse(openbots("devices", "--json")) as Array<{ id: string; label: string }>;
  check("openbots devices lists the phone", devices.length === 1, devices);
  const sessions = openbots("sessions");
  check("openbots sessions marks the phone's server session", new RegExp(`phone ${devices[0]?.id}`).test(sessions), sessions);

  // The phone uses the Bot: its chat, a card answered through the gate.
  await phone.click("[data-testid=phone-push-done]");
  await phone.goto(`${REMOTE}/bots/${slug}`);
  await phone.waitFor("[data-testid=app-shell]", { timeout: 30_000 });
  await withT3Script(t3(), (client) => client.send(threadId, "/script approval"));
  await until("a card on the phone", () => phone.evaluate(`[...document.querySelectorAll('[data-row-key^="request:"] button')].some((button) => /Allow once/.test(button.textContent) && !button.disabled)`), (value) => value === true, 30_000).catch(async (error) => {
    if (shots) await phone.screenshot(path.join(shots, "debug-phone-card.png"));
    say(`phone page: ${String(await phone.evaluate("location.href"))}\n${String(await phone.evaluate("document.body.innerText")).slice(0, 1500)}\nconsole: ${JSON.stringify(phone.consoleErrors.slice(0, 10))}`);
    throw error;
  });
  await shoot(phone, "phone-card", { widths: [390] });
  // Every card the run asks, each as it comes (the next can take a while under load), until the run ends.
  const runEnded = async () => {
    const chat = await withT3Script(t3(), (client) => client.threadChat(threadId));
    return chat.pending.approvals.length === 0 && chat.runs.every((run) => run.status !== "running" && run.status !== "waiting" && run.status !== "queued");
  };
  for (let clicks = 0, started = Date.now(); clicks < 6 && Date.now() - started < 45_000 && !(await runEnded()); ) {
    const clicked = await phone.evaluate(`(() => { const b = [...document.querySelectorAll('[data-row-key^="request:"] button')].find((button) => /Allow once/.test(button.textContent) && !button.disabled); b?.click(); return !!b; })()`);
    if (clicked) clicks += 1;
    await sleep(clicked ? 1500 : 500);
  }
  const done = await until("the run ends", () => withT3Script(t3(), (client) => client.threadChat(threadId)), (chat) => chat.pending.approvals.length === 0 && chat.runs.every((run) => run.status !== "running" && run.status !== "waiting" && run.status !== "queued"), 30_000).then(() => true).catch(() => false);
  check("the phone answered the card through the one origin", done);
  const refusals = supervisorLog().slice(logBefore).split("\n").filter((line) => /(gate|router): 4\d\d /.test(line));
  check("no phone flow hit a path the router or the gate refuses (the allowlist covers the client)", refusals.length === 0, refusals.slice(0, 5));
  await phone.goto(`${REMOTE}/bots/new`);
  await phone.waitFor("[data-testid=local-only-page]", { timeout: 20_000 });
  check("a phone can't make a Bot: Change this on your computer.", /Change this on your computer\./.test((await phone.evaluate("document.body.innerText")) as string));
  await shoot(phone, "phone-local-only", { widths: [390] });
  const ensure = (await phone.evaluate(`fetch("/v1/bots-provider/ensure", { method: "POST", headers: { authorization: "Bearer ${entry!.token}", "content-type": "application/json" }, body: "{}" }).then((r) => r.status)`)) as number;
  check("the phone's token can't run Set up (403)", ensure === 403, ensure);
  await phone.goto(`${REMOTE}/settings#devices`);
  await phone.waitFor("[data-testid=this-phone]", { timeout: 20_000 });
  check("Settings on the phone: This phone, no Bots runtime", !((await phone.evaluate(`!!document.querySelector("[data-testid=settings-bots-runtime]")`)) as boolean));
  await shoot(phone, "phone-settings-devices", { widths: [390], scrollTo: "[data-testid=settings-devices]" });

  // ---- the computer's Settings › Computer › Manage devices --------------------------------------------------------
  await desk.goto(`${web}/settings#devices`);
  await desk.waitFor("[data-testid=device-row]:not([data-current])", { timeout: 20_000 });
  check("Settings › Computer › Manage devices on the computer lists the phone, remote access on at the one URL", (await desk.evaluate(`document.querySelector("[data-testid=remote-address]")?.textContent ?? ""`)) === REMOTE);
  await shoot(desk, "devices", { scrollTo: "[data-testid=settings-devices]" });
  await desk.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  await desk.click("[data-testid=add-phone]");
  await desk.waitFor("[data-testid=add-phone-panel]", { timeout: 20_000 });
  const shownCode = (await desk.evaluate(`document.querySelector("[data-testid=add-phone-code]")?.textContent ?? ""`)) as string;
  check("Add a phone: a QR code and the code, one use, 10 minutes", /^[0-9A-Z]{4}-[0-9A-Z]{4}-[0-9A-Z]{4}$/.test(shownCode) && ((await desk.evaluate(`!!document.querySelector("[data-testid=add-phone-panel] svg path")`)) as boolean), shownCode);
  await shoot(desk, "add-phone", { scrollTo: "[data-testid=settings-devices]" });
  // A second phone uses that code: the computer's panel goes and says so.
  const second = await remoteRequest(`${REMOTE}/v1/devices/claim`, { method: "POST", headers: { origin: REMOTE, "content-type": "application/json" }, body: JSON.stringify({ code: shownCode, label: "Second phone" }) });
  check("the shown code pairs a phone once", second.status === 200 && (second.json as { server?: { url?: string } })?.server?.url === REMOTE, second.status);
  const cleared = await until("the used code's panel goes", () => desk.evaluate(`({ panel: !!document.querySelector("[data-testid=add-phone-panel]"), message: document.querySelector("[data-testid=devices-message]")?.textContent ?? "" })`), (state) => !(state as { panel: boolean }).panel, 15_000).catch(() => null);
  check("Add a phone: the panel clears once its code is used", cleared !== null && /Second phone is connected/.test((cleared as { message: string }).message), cleared);
  openbots("devices", "--revoke", (second.json as { device: { id: string } }).device.id);

  // ---- Sign out this phone, first with the computer out of reach -------------------------------------
  const phoneListed = (id: string | undefined) => new RegExp(`phone ${id}`).test(openbots("sessions"));
  const signOutHere = async () => {
    await phone.click("[data-testid=phone-sign-out]");
    await phone.waitFor("[data-testid=phone-sign-out-confirm]", { timeout: 10_000 });
    await phone.click("[data-testid=phone-sign-out-confirm]");
  };
  await phone.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await signOutHere();
  await until("the sign-out settles", () => phone.evaluate(`!document.querySelector("[data-testid=phone-sign-out-confirm]")`), (gone) => gone === true, 30_000).catch(() => null);
  const saidOffline = (await phone.evaluate("document.body.innerText")) as string;
  const kept = Object.keys(JSON.parse(((await phone.evaluate(`localStorage.getItem("openbots:launcher-control:v2")`)) as string | null) ?? "{}")).length;
  check("Sign out this phone, computer out of reach: it says it may still be signed in, and it is", saidOffline.includes("This phone may still be signed in there. Try again, or sign it out on the computer") && phoneListed(devices[0]?.id), saidOffline.slice(0, 900));
  check("…and it keeps its key, which trying again needs", kept === 1, kept);
  await phone.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await signOutHere();
  const cleared2 = await until("the phone forgets its key", () => phone.evaluate(`Object.keys(JSON.parse(localStorage.getItem("openbots:launcher-control:v2") ?? "{}")).length`), (count) => count === 0, 30_000).then(() => true).catch(() => false);
  check("…pressed again with the computer back: signed out here and there", cleared2 && !phoneListed(devices[0]?.id));

  // ---- revoke (the phone paired again) ---------------------------------------------------------------
  const secondLink = /https:\/\/\S+\/pair\/phone#code=[A-Z0-9-]+/.exec(openbots("pair", "--phone", "--label", "Test phone"))![0];
  await phone.goto("about:blank");
  await phone.goto(secondLink);
  await phone.waitFor("[data-testid=pair-phone-submit]", { timeout: 30_000 });
  await phone.click("[data-testid=pair-phone-submit]");
  await phone.waitFor("[data-testid=phone-push-opt-in]", { timeout: 30_000 });
  const phoneToken = Object.values(JSON.parse((await phone.evaluate(`localStorage.getItem("openbots:launcher-control:v2")`)) as string) as Record<string, { token: string }>)[0]!.token;
  const pairedAgain = JSON.parse(openbots("devices", "--json")) as Array<{ id: string }>;
  check("the phone pairs again, with its session on the server", pairedAgain.length === 1 && phoneListed(pairedAgain[0]!.id), pairedAgain);
  const revokedSaid = openbots("devices", "--revoke", pairedAgain[0]!.id);
  check("devices --revoke says so from the server's answer", revokedSaid.includes("signed out of the launcher and the server"), revokedSaid);
  const after = await remoteRequest(`${REMOTE}/v1/devices/self`, { headers: { authorization: `Bearer ${phoneToken}`, origin: REMOTE } });
  check("revoked: the phone's launcher calls are 401", after.status === 401, after.status);
  check("revoked: its server session is gone", !phoneListed(pairedAgain[0]?.id));

  // ---- drift --------------------------------------------------------------------------------------
  const beside = await control.remote.check();
  check("the user's own server's Tailscale HTTPS on another port: a check keeps remote access on", beside.ok && beside.value.state === "on", beside);
  editServe((state) => {
    state.AllowFunnel = { [`${HOST}:${SERVE_PORT}`]: true };
  });
  const checked = await control.remote.check();
  check("Funnel switched on: the check turns remote access off and says why", checked.ok && checked.value.state === "off" && /Funnel/.test(checked.value.off?.reason ?? ""), checked);
  const stopped = await until("the router stops answering", async () => (await remoteRequest(`${REMOTE}/.well-known/t3/environment`).catch(() => ({ status: 0 }))).status, (status) => status === 503 || status === 502 || status === 0, 15_000).catch(() => -1);
  check("the router stopped answering (503)", stopped === 503, stopped);
  const remoteNow = await remoteRequest(`${REMOTE}/v1/health`, { headers: { origin: REMOTE } });
  check("the launcher refuses the remote name once off", remoteNow.status === 503 || remoteNow.status === 421 || remoteNow.status === 403, remoteNow.status);
  const off = openbots("url", "off");
  const servePorts = () => Object.keys(readServe().Web ?? {}).map((key) => Number(key.split(":").at(-1))).sort();
  check("url off removes the mapping it made, and only that one (the user's own stays)", off.includes(`removed this install's Tailscale Serve mapping on port ${SERVE_PORT}`) && JSON.stringify(servePorts()) === JSON.stringify([USER_SERVER_PORT]), { off, ports: servePorts() });
  check("no page errors on the phone (CSP violations included)", phone.consoleErrors.filter((line) => !/Failed to load resource|net::ERR|401|403/.test(line)).length === 0, phone.consoleErrors.slice(0, 5));

  // ---- Settings' switch: the same flow, started from the web app ---------------------------------
  const setup = await control.remote.setup();
  check("the switch first asks what Tailscale still needs: nothing", setup.ok && setup.value.ready === true && setup.value.owner === OWNER, setup);
  const started = await control.remote.on();
  check("the switch starts the launcher's own flow: running, and not on yet", started.ok && started.value.turnOn?.state === "running" && started.value.state !== "on", started);
  const turnedOn = await until("the switch's flow ends", () => control.remote.status(), (status) => status.ok && (status.value.turnOn?.state === "done" || status.value.turnOn?.state === "failed"), 90_000);
  check("…and remote access is on at the same address, with this install's one mapping", turnedOn.ok && turnedOn.value.state === "on" && turnedOn.value.turnOn?.state === "done" && turnedOn.value.urls?.web === REMOTE && JSON.stringify(servePorts()) === JSON.stringify([SERVE_PORT, USER_SERVER_PORT]), { status: turnedOn, ports: servePorts() });
  check("it answers through the one origin", (await remoteRequest(`${REMOTE}/.well-known/t3/environment`)).status === 200);
  if (shots) {
    await desk.goto(`${web}/settings#devices`);
    await desk.waitFor("[data-testid=remote-address]", { timeout: 20_000 });
    await shoot(desk, "remote-on-from-switch", { scrollTo: "[data-testid=remote-status]" });
  }

  // ---- stop and start ------------------------------------------------------------------------------
  const again = openbotsRun(...urlArgs, "--no-qr");
  check("url on an address that's on: the URL and a fresh code", again.code === 0 && again.out.includes(`Your phone URL: ${REMOTE}`), again.out);
  const stoppedOut = openbots("stop");
  const afterStop = JSON.parse(fs.readFileSync(path.join(scratch, "control", "remote.json"), "utf8")) as { state: string; resumeOnStart: boolean; managed: boolean };
  check("stop removes the mapping first: while stopped no Serve port points at the router's free port", stoppedOut.includes(`removed this install's Tailscale Serve mapping on port ${SERVE_PORT}`) && JSON.stringify(servePorts()) === JSON.stringify([USER_SERVER_PORT]) && afterStop.state === "off" && afterStop.resumeOnStart === true && afterStop.managed === false, { stoppedOut, afterStop, ports: servePorts() });
  stackUp = false;
  const startedOut = openbots("start", ...startArgs);
  stackUp = true;
  const afterStart = JSON.parse(fs.readFileSync(path.join(scratch, "control", "remote.json"), "utf8")) as { state: string; resumeOnStart: boolean; managed: boolean };
  check("start brings the phone URL back: the mapping, the self-test, on", /bringing the phone URL back/.test(startedOut) && startedOut.includes(routerLine) && afterStart.state === "on" && afterStart.managed === true && afterStart.resumeOnStart === false && JSON.stringify(servePorts()) === JSON.stringify([SERVE_PORT, USER_SERVER_PORT]), { startedOut: startedOut.slice(-1500), afterStart });
  check("and it answers through the one origin again", (await remoteRequest(`${REMOTE}/.well-known/t3/environment`)).status === 200);
} catch (error) {
  check(`run finished (${(error as Error).message})`, false);
} finally {
  chrome.close();
  serve.kill("SIGTERM");
  if (stackUp || fs.existsSync(path.join(scratch, "run"))) {
    try {
      openbots("stop");
    } catch {
      // already stopped
    }
  }
  if (!values.keep) removeState(scratch);
  else say(`kept ${scratch}`);
}
say(failures === 0 ? "remote e2e: all checks passed" : `remote e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
