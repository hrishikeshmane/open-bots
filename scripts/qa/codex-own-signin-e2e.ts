#!/usr/bin/env node
// A person whose own Codex is signed in makes a Codex Bot, and it answers with no second sign-in: the
// real server and native Codex, a made-up ChatGPT login in a scratch home, a local stub for the model
// (no real sign-in, no model call), everything in a sealed namespace (fixtures/offline-namespace.mjs).
//   shared   the Bots' sign-in is a link to the person's; the server says signed in; a turn is answered
//            with the person's token, which Codex renewed first, through the link, in the person's file;
//   screens  Settings says whose sign-in it is, and the first screen asks for none;
//   out      the person signs out: the Bots are signed out within a look, and Settings gives the Bots' own command;
//   in       the person signs in again, Re-check is pressed: a turn is answered.
// --other-account signs in to another account at the end instead of stopping: a chat just in use is
// refused by Codex, and answered again once its Codex has been idle (about 4 minutes more).
//
//   node scripts/ws.mjs build @open-bots/bot-web
//   node scripts/qa/codex-own-signin-e2e.ts [--codex <native binary>] [--t3-port 4911 --control-port 4912 --web-port 4913] [--shots DIR] [--other-account] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as http from "node:http";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig } from "../../packages/t3-adapter/src/botsInstance.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { realHome } from "../lib/ownHome.mjs";
import { findNativeCodex } from "../lib/codexOffline.mjs";
import { recordCarriedTools } from "../lib/privateStack.mjs";
import { launchChrome } from "./cdp.mjs";
import { serverEnvironment } from "./fixtures/claude-stub-stack.ts";
import { AGENT_DIRS, enterOfflineNamespace, sealOfflineNamespace } from "./fixtures/offline-namespace.mjs";
import { removeState } from "./removeState.mjs";

const self = fileURLToPath(import.meta.url);
const repo = path.resolve(path.dirname(self), "../..");
const { values } = parseArgs({
  options: {
    "t3-port": { type: "string", default: "4911" },
    "control-port": { type: "string", default: "4912" },
    "web-port": { type: "string", default: "4913" },
    codex: { type: "string" },
    shots: { type: "string" },
    "other-account": { type: "boolean", default: false },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["t3-port"], values["control-port"], values["web-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
const say = (text: string) => process.stdout.write(`${text}\n`);
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
let failures = 0;
const check = (name: string, ok: boolean, detail?: unknown) => {
  if (!ok) failures += 1;
  const text = detail === undefined ? "" : typeof detail === "string" ? detail : (JSON.stringify(detail) ?? "");
  say(`${ok ? "PASS" : "FAIL"}  ${name}${text ? `  (${text.slice(0, 900)})` : ""}`);
};
/** Waits until `read` answers truthy; what it last answered. */
const until = async <A>(read: () => A | Promise<A>, ms: number, every = 100): Promise<A> => {
  const deadline = Date.now() + ms;
  let last = await read();
  while (!last && Date.now() < deadline) {
    await sleep(every);
    last = await read();
  }
  return last;
};

if (process.env.OPEN_BOTS_QA_OFFLINE_INSIDE !== "1") {
  if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");
  const native = findNativeCodex({ explicit: values.codex }) as { bin: string } | null;
  // The namespace covers the person's own agent folders: a Codex kept in one is not there to run.
  const covered = native !== null && AGENT_DIRS.some((name) => native.bin.startsWith(`${fs.realpathSync(realHome())}${path.sep}${name}${path.sep}`));
  const skip = native === null ? "no native Codex to run" : covered ? "the native Codex found is in the person's own .codex, which this run covers" : null;
  const entered =
    native === null || skip !== null
      ? { skip: `${skip}: pass --codex <a native Codex binary>, or name it in OPEN_BOTS_CODEX_NATIVE` }
      : (enterOfflineNamespace(self, { env: { OPEN_BOTS_QA_NATIVE_CODEX: native.bin, ...serverEnvironment() } }) as { skip: string });
  say(`SKIP ${entered.skip}`);
  process.exit(2);
}
sealOfflineNamespace();
const codex = process.env.OPEN_BOTS_QA_NATIVE_CODEX!;

const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obco-")));
const scratchHome = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "obcoh-")));
for (const dir of [scratch, scratchHome]) fs.chmodSync(dir, 0o700);
recordCarriedTools(path.join(scratch, "tools"));

// ---- the person's own Codex: installed, and signed in (made up) ----------------------------------
const installed = path.join(scratchHome, ".local", "bin");
fs.mkdirSync(installed, { recursive: true });
fs.symlinkSync(codex, path.join(installed, "codex"));
const own = path.join(scratchHome, ".codex", "auth.json");
fs.mkdirSync(path.dirname(own), { mode: 0o700 });
let serial = 0;
const token = (account: string, expires: number) => {
  const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${part({ alg: "none", typ: "JWT" })}.${part({ jti: `made-up-${++serial}`, email: `${account}@example.invalid`, exp: expires, "https://api.openai.com/auth": { chatgpt_plan_type: "plus", chatgpt_account_id: account, chatgpt_user_id: `user_${account}` } })}.c3R1Yg`;
};
const LATER = 4_102_444_800;
let accepted = "";
const signIn = (account: string, expires = LATER) => {
  accepted = token(account, expires);
  fs.writeFileSync(own, JSON.stringify({ auth_mode: "chatgpt", OPENAI_API_KEY: null, tokens: { id_token: token(account, expires), access_token: accepted, refresh_token: "made-up-1", account_id: account }, last_refresh: new Date().toISOString() }), { mode: 0o600 });
};
signIn("acct_one", 1_000_000_000); // run out: Codex renews it before its first use
let renewed = 0;

// ---- the stub model and token endpoint -----------------------------------------------------------
const answered: Array<boolean> = [];
const front = http.createServer((request, response) => {
  request.resume();
  request.on("end", () => {
    const json = (status: number, body: unknown) => (response.writeHead(status, { "content-type": "application/json" }), response.end(JSON.stringify(body)));
    if (request.url === "/oauth/token") {
      renewed += 1;
      accepted = token("acct_one", LATER);
      return json(200, { id_token: token("acct_one", LATER), access_token: accepted, refresh_token: "made-up-2" });
    }
    // What Codex asks before it says who is signed in: the account's workspace, and where its backend is.
    if (request.url === "/backend-api/wham/accounts/check") return json(200, { accounts: ["acct_one", "acct_two"].map((id) => ({ id, account_id: id, workspace_id: id, plan_type: "plus", workspace_backend_origin: "https://stub.invalid", account_routing_override: "us" })) });
    if (!request.url?.includes("/responses")) return json(404, {});
    const good = request.headers.authorization === `Bearer ${accepted}`;
    answered.push(good);
    if (!good) return json(401, {});
    response.writeHead(200, { "content-type": "text/event-stream" });
    const event = (type: string, body: object) => response.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...body })}\n\n`);
    event("response.created", { response: { id: "r" } });
    event("response.output_item.done", { output_index: 0, item: { type: "message", role: "assistant", id: "m", content: [{ type: "output_text", text: "hello from the stub" }] } });
    event("response.completed", { response: { id: "r", usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
    return response.end();
  });
});
await new Promise<void>((resolve) => front.listen(0, "127.0.0.1", resolve));
const stubUrl = `http://127.0.0.1:${(front.address() as { port: number }).port}`;

// ---- a private launcher and server ---------------------------------------------------------------
const codexHome = path.join(scratch, "codex-bots");
fs.mkdirSync(codexHome, { mode: 0o700 });
fs.writeFileSync(path.join(codexHome, "config.toml"), `chatgpt_base_url = "${stubUrl}/backend-api/"\nopenai_base_url = "${stubUrl}/v1"\n`, { mode: 0o600 });
const env: Record<string, string | undefined> = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|AWS|OPENAI|CODEX|OPEN_BOTS)_/.test(name)));
Object.assign(env, {
  HOME: scratchHome,
  PATH: [path.dirname(process.execPath), "/usr/local/bin", "/usr/bin", "/bin"].join(path.delimiter),
  CODEX_REFRESH_TOKEN_URL_OVERRIDE: `${stubUrl}/oauth/token`,
  OPEN_BOTS_DEV: "1",
  OPEN_BOTS_DEV_DIR: scratch,
  OPEN_BOTS_CLAUDE_SETTINGS: path.join(scratchHome, "no-claude-settings.json"),
  OPEN_BOTS_SERVER_PORT: values["t3-port"],
  OPEN_BOTS_CONTROL_PORT: values["control-port"],
  OPEN_BOTS_WEB_PORT: values["web-port"],
  OPEN_BOTS_CACHE_DIR: process.env.OPEN_BOTS_CACHE_DIR,
  OPEN_BOTS_GLIBC_DIR: process.env.OPEN_BOTS_GLIBC_DIR,
  OPEN_BOTS_PATCHELF: process.env.OPEN_BOTS_PATCHELF,
});
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const link = () => {
  try {
    return fs.readlinkSync(path.join(codexHome, "auth.json"));
  } catch {
    return fs.existsSync(path.join(codexHome, "auth.json")) ? "a file" : "none";
  }
};
let chrome: Awaited<ReturnType<typeof launchChrome>> | null = null;
try {
  openbots("start", "--with-claude", "--with-codex", "--port", values["t3-port"], "--control-port", values["control-port"], "--web-port", values["web-port"]);
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  const report = async () => {
    const answer = await control.codexBots();
    return answer.ok ? answer.value : null;
  };
  await until(async () => (await report())?.sharedSignIn === true, 60_000, 500);
  check("shared: the Bots' sign-in is a link to the person's, by itself", link() === own, link().replace(scratchHome, "~"));

  // Claude Bots as setup leaves them on a computer with no Claude Code: registered, nothing to run.
  const t3 = { url: `http://127.0.0.1:${values["t3-port"]}`, token: (JSON.parse(openbots("token", "--json", ...["orchestration:read", "orchestration:operate", "providers:manage", "filesystem:read", "filesystem:write"].flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
  const claude = await control.ensureBotsProvider();
  if (!claude.ok) throw new Error(claude.error);
  await withT3Script(t3, (client) => client.upsertProviderInstance(BOTS_PROVIDER_INSTANCE_ID, botsProviderInstanceConfig(claude.value.configDir, claude.value.providerEnvironment, true)));

  chrome = await launchChrome({ args: ["--no-sandbox"] });
  const page = await chrome.newPage({ width: 1440, height: 900 });
  const pairing = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]))?.[0];
  if (!pairing) throw new Error("no pairing link");
  await page.goto(pairing);
  await page.waitFor("[data-testid=app-shell], [data-testid=setup-wizard]", { timeout: 60_000 });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const says = (selector: string) => page.evaluate(`document.querySelector(${JSON.stringify(selector)})?.innerText.replace(/\\s+/g, " ") ?? ""`) as Promise<string>;
  const shots = async (name: string) => {
    if (!values.shots) return;
    fs.mkdirSync(values.shots, { recursive: true });
    for (const width of [1440, 390]) for (const dark of [false, true]) {
      await page.send("Emulation.setDeviceMetricsOverride", { width, height: width === 390 ? 844 : 900, deviceScaleFactor: 1, mobile: width === 390 });
      await page.evaluate(`document.documentElement.classList.toggle('dark', ${dark}), 'ok'`);
      await sleep(700);
      await page.screenshot(path.join(values.shots, `${name}-${width}-${dark ? "dark" : "light"}.png`));
    }
    await page.send("Emulation.setDeviceMetricsOverride", { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false });
  };

  // ---- the first screen (no Claude Code here) ----------------------------------------------------
  await page.goto(`${web}/welcome`);
  await page.waitFor("[data-testid=setup-codex-toggle]", { timeout: 25_000 }).catch(async (error: Error) => {
    throw new Error(`no line about Codex on ${await page.evaluate("location.pathname")}: ${(await says("body")).slice(0, 300)}`, { cause: error });
  });
  await page.click("[data-testid=setup-codex-toggle]");
  await until(async () => /Codex is signed in, and your Bots can use that\./.test(await says("[data-testid=setup-codex-steps]")), 20_000);
  const steps = await says("[data-testid=setup-codex-steps]");
  check("screens: the first screen asks for no sign-in", /Codex is signed in/.test(steps) && !/codex login/.test(steps), steps);
  await shots("first-screen");

  // ---- a Codex Bot, and its first reply ------------------------------------------------------------
  const environmentId = ((await (await fetch(`${t3.url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const model = { instanceId: "codex-bots", model: "gpt-5.5" };
  const slug = "on-codex";
  const made = await control.createBotFolder(slug);
  if (!made.ok) throw new Error(made.error);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "On Codex", description: "A Bot on Codex.", avatar: { shape: "squircle", color: "#e5484d" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa codex own sign-in" } };
  const projectId = await withT3Script(t3, (client) => client.ensureProject({ workspaceRoot: made.value.path, title: spec.name }));
  await withT3Script(t3, (client) => client.writeFile(made.value.path, "bot.json", `${JSON.stringify(spec, null, 2)}\n`));
  const threadId = await withT3Script(t3, (client) => client.launchThread({ projectId, title: spec.name, model, runtimeMode: "approval-required" }));
  const saved = await control.putBotState(slug, botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot: made.value.path, homeThreadId: threadId, spec: spec as never, model, now: new Date().toISOString() })), { create: true });
  if (!saved.ok) throw new Error(saved.error);
  const turn = async () => {
    const chat = () => withT3Script(t3, (client) => client.threadChat(threadId));
    const runs = (await chat()).runs.length;
    await withT3Script(t3, (client) => client.send(threadId, "Say hello."));
    const done = await until(async () => {
      const now = await chat();
      return now.runs.length > runs && !now.activity.working && ["completed", "failed", "interrupted", "cancelled"].includes(now.runs.at(-1)?.status ?? "") ? now : null;
    }, 60_000, 400);
    return done?.runs.at(-1)?.status ?? "none";
  };
  const first = await turn();
  const kept = fs.readFileSync(own, "utf8");
  check("shared: the Bot answers, with no second sign-in", first === "completed" && answered.at(-1) === true, { first, answered });
  check("shared: Codex renewed the sign-in once, in the person's own file, and the link stays", renewed === 1 && kept.includes("made-up-2") && link() === own, { renewed });

  // ---- Settings --------------------------------------------------------------------------------------
  const LOGIN = "[data-testid=check-codex-bots-login]";
  const settings = async (wanted: RegExp) => {
    await page.goto("about:blank");
    await page.goto(`${web}/settings?row=codex#usage`);
    await page.waitFor(LOGIN, { timeout: 60_000 });
    await until(async () => wanted.test(await says(LOGIN)), 60_000, 300);
    if ((await page.evaluate(`document.querySelector(${JSON.stringify(`${LOGIN} [data-check-toggle]`)})?.getAttribute("aria-expanded") === "false"`)) === true) await page.click(`${LOGIN} [data-check-toggle]`);
    await page.evaluate(`document.querySelector(${JSON.stringify(LOGIN)}).scrollIntoView({ block: "center" }), "ok"`);
    return says(LOGIN);
  };
  const signedIn = await settings(/shared with your Bots/);
  check("screens: Settings says it is the person's own sign-in", /Your own Codex sign-in, shared with your Bots\./.test(signedIn), signedIn);
  await shots("settings-signed-in");

  // ---- out, and in again ---------------------------------------------------------------------------
  fs.rmSync(own); // what `codex logout` does
  const gone = await until(() => link() === "none", 45_000, 250);
  const signedOut = await settings(/isn't signed in for your Bots/);
  check("out: the link goes within a look, and Settings gives the Bots' own command", gone && /isn't signed in for your Bots/.test(signedOut) && signedOut.includes("codex-bots codex login"), signedOut);
  await shots("settings-signed-out");
  signIn("acct_one");
  await page.click(`${LOGIN} [data-testid=readiness-recheck-codex]`);
  const back = await until(async () => /shared with your Bots/.test(await says(LOGIN)), 20_000, 200);
  check("in: Re-check finds the person's new sign-in at once", back && link() === own, await says(LOGIN));
  check("in: the Bot answers", (await turn()) === "completed" && answered.at(-1) === true);

  if (values["other-account"]) {
    signIn("acct_two");
    say(`      other account: right away ${await turn()}`);
    await sleep(200_000);
    const later = await turn();
    check("other account: the same chat is answered after its Codex was idle", later === "completed" && answered.at(-1) === true, later);
  }
} catch (error) {
  check("the run went through", false, (error as Error).stack ?? String(error));
} finally {
  await Promise.resolve(chrome?.close()).catch(() => undefined);
  try {
    openbots("stop");
  } catch {
    // not running
  }
  front.close();
  front.closeAllConnections();
  if (values.keep) say(`kept ${scratch} and ${scratchHome}`);
  else for (const dir of [scratch, scratchHome]) removeState(dir);
}
say(failures === 0 ? "every check passed" : `${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
