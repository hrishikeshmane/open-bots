#!/usr/bin/env node
// Nobody but the browsers and phones OpenBots pairs stays signed in to its server (src/signIns.mjs), on a
// REAL server (this checkout's launcher in dev, the fake agent, no model call, no browser):
//
//   codes    a code `openbots pair` hands out can't make a full-access link or agent, is left unused by
//            the try, and then signs a browser in;
//   live     links and outside agents at every level are signed out as they sign in; a full-access link
//            that asks for five codes at once keeps none of them, nor any session made with one, nor
//            the codes and sessions those made in turn under another label;
//   bot      a Bot's turn that holds the server's own tool open through all of it goes on and ends, and a
//            Bot's credential is in neither the server's sign-ins nor its codes;
//   kept     a browser, a phone and the launcher's own sessions stay signed in;
//   down     what signed in while no launcher ran is ended before the server's next start answers anyone.
//
//   node scripts/qa/sign-ins-e2e.ts [--t3-port 4985 --control-port 4986] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { createDevices } from "../../apps/openbots/src/control/devices.mjs";
import { DEVICE_SERVER_SCOPES } from "../../apps/openbots/src/remote/deviceSessions.mjs";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { devRoot } from "../lib/ownHome.mjs";
import { ownFolder, reapOwnProcesses } from "../lib/ownProcesses.mjs";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({ options: { "t3-port": { type: "string", default: "4985" }, "control-port": { type: "string", default: "4986" }, keep: { type: "boolean", default: false } } });
const port = values["t3-port"];
for (const each of [port, values["control-port"]]) if (["3773", "3774", "4773", "4779", "5174"].includes(each)) throw new Error(`port ${each} is not this run's`);
const origin = `http://127.0.0.1:${port}`;
fs.mkdirSync(path.join(devRoot(), "scratch"), { recursive: true });
const state = ownFolder(path.join(devRoot(), "scratch", "sign-ins-"));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: state, OPEN_BOTS_SERVER_PORT: port, OPEN_BOTS_CONTROL_PORT: values["control-port"] };
for (const name of ["OPEN_BOTS_T3_HOME", "OPEN_BOTS_SERVER_HOME", "OPEN_BOTS_T3_PORT", "OPEN_BOTS_WEB_PORT"]) delete env[name];
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  say(`${ok ? "PASS" : "FAIL"}  ${name}${ok || detail === undefined ? "" : `  ${JSON.stringify(detail).slice(0, 900)}`}`);
};
async function until<T>(what: string, read: () => Promise<T | null | false> | T | null | false, ms = 20_000): Promise<T> {
  for (const end = Date.now() + ms; ; await sleep(20)) {
    const value = await read();
    if (value !== null && value !== false) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
}
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] });
const start = () => openbots("start", "--no-web", "--port", port, "--control-port", values["control-port"]);
const config = () => JSON.parse(fs.readFileSync(path.join(state, "run", "supervisor.json"), "utf8")) as { command: string; args: Array<string>; t3Home: string; extraEnv: Record<string, string> };
const json = (text: string) => JSON.parse(text.slice(text.search(/[[{]/)));
/** The server's own command line, as `openbots` runs it. */
const cli = (...args: Array<string>) => execFileSync(config().command, [...args, "--base-dir", config().t3Home], { cwd: config().t3Home, encoding: "utf8", env: { ...env, ...config().extraEnv }, stdio: ["ignore", "pipe", "pipe"] });
interface Listed { readonly sessionId: string; readonly subject: string; readonly client?: { readonly label?: string } }
const sessions = () => json(cli("auth", "session", "list", "--json")) as Array<Listed>;
const codes = () => json(cli("auth", "pairing", "list", "--json")) as Array<{ readonly label?: string }>;
/** A code with everything the server gives one: from its own page, or a browser an older OpenBots paired. */
const fullCode = () => json(cli("auth", "pairing", "create", "--json", "--ttl", "10m", "--label", "bot-web")).credential as string;
const pairCode = () => /#token=([A-Z0-9]{12})/.exec(openbots("pair"))![1]!;

const post = async (route: string, body: unknown, headers: Record<string, string> = {}) => {
  const response = await fetch(origin + route, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: JSON.stringify(body) });
  const text = await response.text();
  let value: any = null;
  try {
    value = JSON.parse(text);
  } catch {
    // an event stream, or no JSON: the status is what counts
  }
  return { status: response.status, value, cookie: response.headers.get("set-cookie")?.split(";")[0] ?? "" };
};
const base64 = (bytes: Buffer) => bytes.toString("base64url");
type Access = "read-only" | "approval-required" | "full-access";
/** Signs in the way another machine (`link`) or an outside agent does: its bearer, or null when it was refused. */
const signIn = async (link: boolean, access: Access, code: string, name: string): Promise<string | null> => {
  const redirect = "http://127.0.0.1/trial";
  const client = await post("/oauth/mcp/register", { client_name: name, redirect_uris: [redirect], ...(link ? { software_id: "t3code-peer-link" } : {}) });
  const verifier = base64(randomBytes(32));
  const resource = `${origin}/mcp`;
  const authorization = { response_type: "code", client_id: client.value.client_id, redirect_uri: redirect, code_challenge: base64(createHash("sha256").update(verifier).digest()), code_challenge_method: "S256", state: "s", resource };
  const decision = await post("/oauth/mcp/decision", { authorization, decision: { _tag: "pairing-code", access, code } });
  const grant = decision.value?.redirectTo === undefined ? null : new URL(decision.value.redirectTo).searchParams.get("code");
  if (grant === null) return null;
  const token = await fetch(`${origin}/oauth/mcp/token`, { method: "POST", body: new URLSearchParams({ grant_type: "authorization_code", code: grant, redirect_uri: redirect, client_id: client.value.client_id, code_verifier: verifier, resource }) });
  return ((await token.json()) as { access_token: string }).access_token;
};
const reaches = async (bearer: string) => (await post("/mcp", { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "trial", version: "0" } } }, { authorization: `Bearer ${bearer}` })).status === 200;
const browser = async (code: string) => (await post("/api/auth/browser-session", { credential: code }, { origin })).cookie;
const signedIn = async (cookie: string) => cookie !== "" && ((await (await fetch(`${origin}/api/auth/session`, { headers: { cookie } })).json()) as { authenticated: boolean }).authenticated;
/** Five codes asked for at once with a new full-access link's bearer, each spent at once, and what those sessions make under a browser's own label. */
const fiveAtOnce = async (bearer: string) => {
  const headers = { authorization: `Bearer ${bearer}` };
  const made = await Promise.all(Array.from({ length: 5 }, () => post("/api/peer-link/client-pairing", { clientLabel: "fast", scopes: ["orchestration:read", "access:read", "access:write"] }, headers)));
  const first = made.flatMap((one) => (one.status === 200 ? [one.value.credential as string] : []));
  // Three spent now, two kept for later.
  const cookies = await Promise.all(first.slice(0, 3).map(browser));
  const second = await Promise.all(cookies.map((cookie) => post("/api/auth/pairing-token", { label: "bot-web:brw_0123456789abcdef", scopes: ["orchestration:read"] }, { cookie, origin })));
  const hopped = second.flatMap((one) => (one.status === 200 ? [one.value.credential as string] : []));
  return { got: first.length, cookies: [...cookies, ...(await Promise.all(hopped.slice(0, 1).map(browser)))], unused: [...first.slice(3), ...hopped.slice(1)] };
};
const noneLeft = async ({ cookies, unused }: { cookies: Array<string>; unused: Array<string> }) => {
  const live = (await Promise.all(cookies.map(signedIn))).filter(Boolean).length;
  const works = (await Promise.all(unused.map(async (code) => signedIn(await browser(code))))).filter(Boolean).length;
  return { live, works };
};
const strangers = () => sessions().filter((one) => one.subject === "mcp-client" || / · via /.test(one.client?.label ?? "")).map((one) => one.client?.label);
const supervisorLog = () => fs.readFileSync(path.join(state, "logs", "supervisor.log"), "utf8");

let alone: ReturnType<typeof spawn> | null = null;
try {
  start();
  const person = await browser(pairCode());
  // On the launcher's own list, as a paired phone is: 3 s after each start it signs out any that isn't.
  const devices = createDevices({ controlDir: path.join(state, "control") });
  const { device: paired } = devices.claim({ code: devices.mintCode().code, label: "Phone", origin: null, native: true });
  const phone = await browser(json(cli("auth", "pairing", "create", "--json", "--ttl", "2m", "--label", `openbots-device:${paired.id}`, ...DEVICE_SERVER_SCOPES.flatMap((scope: string) => ["--scope", scope]))).credential);
  check("kept: a browser and a phone are signed in", (await signedIn(person)) && (await signedIn(phone)));

  for (const link of [true, false]) {
    const code = pairCode();
    const refused = (await signIn(link, "full-access", code, "trial")) === null;
    check(`codes: \`openbots pair\`'s code makes no full-access ${link ? "link" : "agent"}, and still signs a browser in after the try`, refused && (await signedIn(await browser(code))));
  }

  // ---- a Bot's turn holds the server's own tool open meanwhile
  const token = json(openbots("token", "--json")).token as string;
  const t3 = { url: origin, token };
  const folder = path.join(state, "projects", "sign-ins");
  fs.mkdirSync(folder, { recursive: true });
  const projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: folder, title: "Sign-ins" }));
  const before = { sessions: sessions().length, codes: codes().length };
  const threadId = await withT3Script(t3, (client) => client.launchThread({ projectId, title: "Holds a tool open", model: { instanceId: "fake", model: "default" }, runtimeMode: "approval-required" }));
  const steps = [{ secret: "first", reason: "held open", onDeclined: [{ say: "first answered" }], onUnavailable: [{ say: "NO TOOL" }] }, { secret: "second", reason: "a new call", onDeclined: [{ say: "second answered" }], onUnavailable: [{ say: "NO TOOL" }] }];
  await withT3Script(t3, (client) => client.send(threadId, `/script ${JSON.stringify({ steps })}`));
  const pendingSecret = () => withT3Script(t3, (client) => client.projection(threadId)).then((now) => now.turnItems.find((item) => item.type === "secret_request" && item.secretStatus === "pending") ?? null);
  const held = await until("the Bot's first tool call", pendingSecret);
  check("bot: a working Bot adds no sign-in and no code to the server's lists", sessions().length === before.sessions && codes().length === before.codes, { before, after: { sessions: sessions().length, codes: codes().length } });

  // ---- live
  for (const link of [true, false]) {
    for (const access of ["read-only", "approval-required", "full-access"] as const) {
      const bearer = await signIn(link, access, fullCode(), link ? "T3 Code · trial-machine" : "trial agent"); // t3-copy-ok: how another machine names itself
      const began = performance.now();
      const ended = bearer !== null && (await until("the sign-in to end", async () => !(await reaches(bearer)), 5_000).catch(() => false));
      check(`live: a ${access} ${link ? "link" : "agent"} is signed out (${Math.round(performance.now() - began)} ms)`, ended === true);
    }
  }
  let most = 0;
  for (let round = 0; round < 5; round += 1) {
    const bearer = (await signIn(true, "full-access", fullCode(), "T3 Code · fast-machine"))!; // t3-copy-ok: how another machine names itself
    const made = await fiveAtOnce(bearer);
    most = Math.max(most, made.got);
    await sleep(500);
    const left = await noneLeft(made);
    // One used only now is a session for a moment, then ended too.
    await sleep(300);
    check(`live: five codes at once, round ${round + 1} (${made.got} made, ${made.cookies.filter((cookie) => cookie !== "").length} used): none works, nor what they made`, !(await reaches(bearer)) && left.live === 0 && left.works === 0 && strangers().length === 0, { left, strangers: strangers() });
  }
  say(`      (${most} of 5 codes were made before the link was ended)`);
  const answer = async (item: { readonly id: string }) => withT3Script(t3, (client) => client.answerSecret(threadId, item.id, "decline"));
  await answer(held);
  const next = await until("the Bot's second tool call", async () => {
    const item = await pendingSecret();
    return item !== null && item.id !== held.id ? item : null;
  });
  await answer(next);
  const text = await until("the Bot's turn to end", async () => {
    const now = await withT3Script(t3, (client) => client.projection(threadId));
    return now.runs.at(-1)?.status === "completed" ? JSON.stringify(now.turnItems.filter((item) => item.type === "assistant_message")) : null;
  });
  check("bot: its open tool call was answered, it made another, and its turn completed", text.includes("first answered") && text.includes("second answered") && !text.includes("NO TOOL"), text);
  check("kept: the browser, the phone and the launcher's own sessions are still signed in", (await signedIn(person)) && (await signedIn(phone)) && ["openbots-launcher", "openbots-sign-ins"].every((label) => sessions().some((one) => one.client?.label === label)), sessions());
  check("live: the log names what was signed out", /sign-ins: signed out "trial-machine": another machine or agent/.test(supervisorLog()) && /voided a pairing code another machine or agent may have made/.test(supervisorLog()));

  // ---- down: the server alone, no launcher
  openbots("stop");
  const { command, args, t3Home, extraEnv } = config();
  alone = spawn(command, args, { cwd: t3Home, env: { ...env, ...extraEnv }, stdio: "ignore" });
  const serverUp = () => fetch(`${origin}/.well-known/t3/environment`).then((response) => response.ok, () => false);
  await until("the server alone", serverUp, 60_000);
  const bearer = (await signIn(true, "full-access", fullCode(), "T3 Code · night-machine"))!; // t3-copy-ok: how another machine names itself
  const agent = (await signIn(false, "read-only", fullCode(), "night agent"))!;
  const made = await fiveAtOnce(bearer);
  check("down: with no launcher they are signed in (the control)", (await reaches(bearer)) && (await reaches(agent)) && made.got === 5 && (await Promise.all(made.cookies.map(signedIn))).every(Boolean));
  const gone = new Promise((resolve) => alone!.once("exit", resolve));
  alone.kill("SIGTERM");
  await gone;
  alone = null;
  const from = supervisorLog().length;
  // Asked from the server's first answer on: never once let in.
  let letIn = false;
  let asking = true;
  const asker = (async () => {
    while (asking) {
      letIn ||= await reaches(bearer).catch(() => false);
      letIn ||= await signedIn(made.cookies.at(-1)!).catch(() => false);
      await sleep(5);
    }
  })();
  start();
  asking = false;
  await asker;
  const left = await noneLeft(made);
  check("down: ended before the next start answered anyone", !letIn && !(await reaches(bearer)) && !(await reaches(agent)) && left.live === 0 && left.works === 0, { letIn, left });
  await sleep(6_000);
  check("down: the browser and the phone are still signed in, past the launcher's own look at its phones", (await signedIn(person)) && (await signedIn(phone)));
  check("down: the log says what was ended before the start", /before the start, signed out "night-machine"/.test(supervisorLog().slice(from)));
} catch (error) {
  failures += 1;
  say(`FAIL  ${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
} finally {
  alone?.kill("SIGKILL");
  try {
    openbots("stop");
  } catch {
    // not running
  }
  reapOwnProcesses(state);
  if (values.keep) say(`kept ${state}`);
  else removeState(state);
}
say(failures === 0 ? "sign-ins e2e: all checks passed" : `sign-ins e2e: ${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
