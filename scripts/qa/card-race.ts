#!/usr/bin/env node
// Two tabs answer one question card at the same moment, on a PRIVATE throwaway server
// (this checkout's launcher, a scratch state dir, its own ports; 3773/3774 and the shared stack are
// never touched) with the fake agent (no model call), in two headless Chromes against the web app
// the launcher serves from this checkout's build (`node scripts/ws.mjs build @open-bots/bot-web`).
// Tab A (1440) picks Lisbon, tab B (390) picks Porto, both at one agreed instant. Checks: the server
// takes one answer, once; the tab whose pick was not used says "Answered elsewhere first" with the
// answer used, in view; the tab whose pick was used says no such thing; neither shows a refusal.
//
//   node scripts/qa/card-race.ts --web-port 6776 --t3-port 6765 --control-port 6771 [--rounds 3] --out /tmp/card-race
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5371" },
    "t3-port": { type: "string", default: "4971" },
    "control-port": { type: "string", default: "4972" },
    rounds: { type: "string", default: "3" },
    out: { type: "string", default: path.join(os.tmpdir(), "card-race-shots") },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "card-race-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const SLUG = "planner";
const out = path.resolve(values.out!);
fs.mkdirSync(out, { recursive: true });
const ONE = { steps: [{ question: "One thing first.", fields: [{ id: "venue", title: "Venue", options: ["Lisbon", "Porto"] }] }, { say: "Holding it." }] };

type Step = Record<string, unknown>;
type Report = { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
const waitUntil = (expression: string, ms = 20_000): Step => ({
  eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = Boolean(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 20); }; tick(); })`,
});
const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
const DOCKED = "document.querySelector('[data-testid=decision-dock] [data-testid=question-card]')";

/** One tab's run, started now, waiting for the agreed instant `at` (epoch ms) to pick `pick`. */
function tab(label: string, width: number, height: number, bot: string, pick: string, at: number): Promise<Map<string, unknown>> {
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const file = path.join(scratch, `steps-${label}.json`);
  const steps: ReadonlyArray<Step> = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { viewport: [width, height] },
    { goto: bot },
    waitUntil(DOCKED, 60_000),
    // Every refusal or error line the card shows from here on, and the moment of the pick.
    { eval: "window.__seen = []; new MutationObserver(() => { for (const alert of document.querySelectorAll('[data-testid=decision-dock] [role=alert]')) window.__seen.push(alert.textContent); }).observe(document.body, { subtree: true, childList: true, characterData: true }); 'noop'" },
    waitUntil(`Date.now() >= ${at}`, 120_000),
    json("picked", `const option = [...document.querySelectorAll('[data-testid=decision-dock] [data-testid=question-option]')].find((node) => node.textContent.includes(${JSON.stringify(pick)})); if (!option) return null; option.click(); return Date.now();`),
    waitUntil(`!${DOCKED}`, 20_000),
    // The turn goes on and ends: what is in view then.
    { sleep: 3_000 },
    json("after", "const feed = document.querySelector('[data-testid=chat-feed]'); const lines = [...(feed?.querySelectorAll('[data-testid=outcome-line]') ?? [])].filter((node) => node.checkVisibility()).map((node) => node.textContent.replace(/\\s+/g, ' ').trim()); return { dock: !!document.querySelector('[data-testid=decision-dock] [data-testid=question-card]'), lines, alerts: window.__seen, toasts: [...document.querySelectorAll('[data-slot=toast-title]')].map((node) => node.textContent) };"),
    { screenshot: path.join(out, `${label}.png`) },
  ];
  fs.writeFileSync(file, JSON.stringify(steps), { mode: 0o600 });
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "150000", "--fine-pointer"], { stdio: ["ignore", "pipe", "inherit"] });
    let stdout = "";
    child.stdout.on("data", (chunk: Buffer) => (stdout += chunk.toString()));
    child.on("close", () => {
      let report: Report;
      try {
        report = JSON.parse(stdout) as Report;
      } catch {
        report = { error: `unreadable browser report: ${stdout.slice(0, 300)}` };
      }
      check(`${label}: the browser run finished with no page errors`, !report.error && (report.pageErrors ?? []).length === 0, report.error ?? report.pageErrors);
      const seen = new Map<string, unknown>();
      for (const value of report.evals ?? []) {
        if (typeof value !== "string" || !value.startsWith('{"label"')) continue;
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        seen.set(parsed.label, parsed.value);
      }
      resolve(seen);
    });
  });
}

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, SLUG);
  await control.createBotFolder(SLUG);
  const spec = { specVersion: 1, id: SLUG, version: "1.0.0", name: "Trip Planner", description: "Plans the offsite.", avatar: { shape: "squircle", color: "#2f80ed" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa card race" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
  const home = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(home));
  const state = { ...(botStateJson(adoptBotState({ slug: SLUG, environmentId, projectId, workspaceRoot, homeThreadId: home, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(SLUG, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);
  await control.ensureBotsProvider();
  const chatNow = () => withT3Script(t3(), (client) => client.threadChat(home));
  const until = async (what: string, ok: (chat: Awaited<ReturnType<typeof chatNow>>) => boolean, ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const chat = await chatNow();
      if (ok(chat)) return chat;
      if (Date.now() > deadline) throw new Error(`${what}: not after ${ms} ms`);
      await sleep(300);
    }
  };
  const web = `http://127.0.0.1:${values["web-port"]}`;
  for (let round = 1; round <= Number(values.rounds); round += 1) {
    await until("idle", (chat) => !chat.activity.working);
    await withT3Script(t3(), (client) => client.send(home, `/script ${JSON.stringify(ONE)}`));
    const asked = await until("a question", (chat) => chat.pending.questions.length > 0);
    const requestId = asked.pending.questions[0]!.requestId;
    // Both Chromes start now; both pick at one instant well after they have the card.
    const at = Date.now() + 45_000;
    const [a, b] = await Promise.all([tab(`r${round}-a-1440`, 1440, 900, `${web}/bots/${SLUG}`, "Lisbon", at), tab(`r${round}-b-390`, 390, 844, `${web}/bots/${SLUG}`, "Porto", at)]);
    const chat = await until("answered", (view) => view.pending.questions.length === 0 && !view.activity.working);
    const items = chat.items.filter((item) => item.kind === "question" && item.requestId === requestId) as ReadonlyArray<{ readonly answers: Readonly<Record<string, unknown>> | null }>;
    const used = items[0]?.answers?.venue ?? null;
    const picks = { a: a.get("picked"), b: b.get("picked") };
    const gap = typeof picks.a === "number" && typeof picks.b === "number" ? Math.abs(picks.a - picks.b) : null;
    check(`round ${round}: both tabs picked, within 100 ms`, gap !== null && gap <= 100, { gap });
    check(`round ${round}: the server took one answer, once`, items.length === 1 && (used === "Lisbon" || used === "Porto"), { used, items: items.length });
    const winner = used === "Lisbon" ? a : b;
    const loser = used === "Lisbon" ? b : a;
    const linesOf = (seen: Map<string, unknown>) => ((seen.get("after") as { lines?: ReadonlyArray<string> } | undefined)?.lines ?? []);
    const alertsOf = (seen: Map<string, unknown>) => ((seen.get("after") as { alerts?: ReadonlyArray<string> } | undefined)?.alerts ?? []);
    check(`round ${round}: the tab whose pick wasn't used says so, with the answer used, in view`, linesOf(loser).some((line) => line.startsWith("Answered elsewhere first") && line.includes(String(used))), linesOf(loser));
    check(`round ${round}: the tab whose pick was used says no such thing`, !linesOf(winner).some((line) => line.startsWith("Answered elsewhere")), linesOf(winner));
    check(`round ${round}: neither card showed a refusal`, alertsOf(a).length === 0 && alertsOf(b).length === 0, { a: alertsOf(a), b: alertsOf(b) });
  }
  say(`screenshots in ${out}`);
} catch (error) {
  exitCode = 1;
  check("the run", false, String((error as Error)?.stack ?? error));
} finally {
  try {
    openbots("stop");
  } catch {
    // already stopped
  }
  removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
