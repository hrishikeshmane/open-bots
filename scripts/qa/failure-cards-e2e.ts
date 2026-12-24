#!/usr/bin/env node
// A failed reply names the ONE thing to tap (bot-kit chat `failureAction`, bot-web FailureCard), end
// to end on a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports;
// the shared :4773 and the user's 3773/3774 are never touched) with the fake agent (no model call), in
// headless Chrome against the web app the launcher serves from this checkout's PRODUCTION build
// (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port.
//
// One Bot per cause; each sends the fake agent's `/fail <cause>`, which fails the turn the way a real
// provider's agent words it. Each card must carry its action (`data-action`), one plain sentence, and
// exactly one primary button: Sign in (opens Settings › Usage & providers), the model's Switch to,
// See usage (opens the plan's usage), Try again (a plain failure, a dropped connection). Screenshots per
// cause at 1440 light, plus the sign-in card at 1440 dark and the usage card at 390.
//
//   node scripts/qa/failure-cards-e2e.ts --web-port 5016 --t3-port 5005 --control-port 5011 --out /tmp/failure-cards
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
    "web-port": { type: "string", default: "5341" },
    "t3-port": { type: "string", default: "4941" },
    "control-port": { type: "string", default: "4942" },
    out: { type: "string", default: path.join(os.tmpdir(), "failure-cards") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "failure-cards-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_WEB_PORT: values["web-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };

/** Each cause: its Bot, what it sends, and what its card must offer (the primary button's test id). */
const CAUSES = [
  { cause: "auth", slug: "sign-in", name: "Chief of Staff", color: "#7c6cf2", action: "sign-in", primary: "error-sign-in", label: "Sign in" },
  { cause: "model", slug: "model", name: "Research Scout", color: "#2f9e72", action: "switch-model", primary: "model-switch", label: "Switch to" },
  { cause: "usage", slug: "usage", name: "Inbox Triage", color: "#e5534b", action: "see-usage", primary: "error-see-usage", label: "See usage" },
  { cause: "network", slug: "network", name: "Travel Desk", color: "#d4a017", action: "check-connection", primary: "error-retry", label: "Try again" },
  { cause: "", slug: "plain", name: "Writer", color: "#3b82f6", action: "retry", primary: "error-retry", label: "Try again" },
] as const;

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const admin = t3();
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // One Bot per cause, its home chat failed by the fake agent.
  for (const entry of CAUSES) {
    const workspaceRoot = path.join(listing.value.root, entry.slug);
    await control.createBotFolder(entry.slug);
    const spec = { specVersion: 1, id: entry.slug, version: "1.0.0", name: entry.name, description: "Failure card QA.", avatar: { shape: "squircle", color: entry.color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa failure cards" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(admin, (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(admin, (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(admin, (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(admin, (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug: entry.slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(entry.slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${entry.slug}: ${saved.error}`);
    const text = `/fail${entry.cause ? ` ${entry.cause}` : ""}`;
    await withT3Script(admin, (client) => client.send(threadId, text));
    const started = Date.now();
    for (;;) {
      const view = await withT3Script(admin, (client) => client.thread(threadId));
      if (!view.running && view.messages.some((message) => message.role === "user")) {
        say(`${entry.slug}: ${text} → run ${view.runStatus}; ${JSON.stringify(view.items.map((item) => (item as { type?: string; kind?: string }).type ?? (item as { kind?: string }).kind))}`);
        break;
      }
      if (Date.now() - started > 120_000) throw new Error(`${entry.slug}: still running after 2 min`);
      await sleep(400);
    }
  }

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const pairLink = () => {
    const found = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!found) throw new Error("no pairing link");
    return found;
  };
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string) => ({ eval: `Promise.resolve((async () => { ${body} })()).then((value) => JSON.stringify({ label: ${JSON.stringify(label)}, value }))` });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  // What a card shows: its action, title, sentence, and its buttons (label and tone), in order.
  const readCard = `const card = document.querySelector('[data-testid=error-card]'); if (!card) return null; return { action: card.getAttribute('data-action'), title: card.querySelector('h3, [data-slot=title]')?.textContent?.trim() ?? null, text: card.textContent.replace(/\\s+/g, ' ').trim(), buttons: [...card.querySelectorAll('a, button')].filter((el) => el.getAttribute('data-testid') !== 'error-details-toggle').map((el) => ({ id: el.getAttribute('data-testid'), label: el.textContent.trim(), tone: el.getAttribute('data-tone'), href: el.getAttribute('href') })) };`;
  // A focus event after the load: on a busy host the page's first bot.json read can fail before the
  // server connection is up and only a focus or visibility change reads it again (takeover QA L-01).
  const openChat = (slug: string) => [{ goto: `${web}/bots/${slug}` }, { sleep: 1_500 }, { eval: "window.dispatchEvent(new Event('focus')), 'noop'" }, { waitFor: "[data-testid=error-card]" }, { sleep: 1_200 }];
  const steps: Array<Record<string, unknown>> = [
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_000 },
    { viewport: [1440, 900] },
    ...theme(false),
    ...CAUSES.flatMap((entry) => [...openChat(entry.slug), ...theme(false), { sleep: 300 }, json(entry.slug, readCard), { screenshot: path.join(out, `${entry.slug}-1440-light.png`) }]),
    // The sign-in card in dark.
    ...openChat("sign-in"),
    ...theme(true),
    { sleep: 400 },
    { screenshot: path.join(out, "sign-in-1440-dark.png") },
    ...theme(false),
    // Sign in opens the chat's provider's row; See usage the plan's usage.
    { click: "[data-testid=error-sign-in]" },
    { waitFor: "[data-testid=settings]" },
    { sleep: 800 },
    json("after-sign-in", "return { path: location.pathname, hash: location.hash, row: new URLSearchParams(location.search).get('row'), section: document.querySelector('[data-testid=settings]')?.getAttribute('data-section') ?? null, claudeOpen: document.querySelector('[data-testid=provider-claude]')?.getAttribute('data-open') ?? null };"),
    ...openChat("usage"),
    { click: "[data-testid=error-see-usage]" },
    { waitFor: "[data-testid=settings]" },
    { sleep: 800 },
    json("after-see-usage", "return { path: location.pathname, hash: location.hash, section: document.querySelector('[data-testid=settings]')?.getAttribute('data-section') ?? null };"),
    // The phone.
    { viewport: [390, 844] },
    ...openChat("usage"),
    ...theme(false),
    { sleep: 400 },
    json("phone", readCard),
    { screenshot: path.join(out, "usage-390-light.png") },
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps));
  const stdout = await new Promise<string>((resolve) => {
    const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000"], { stdio: ["ignore", "pipe", "inherit"] });
    let text = "";
    child.stdout.on("data", (chunk) => (text += chunk));
    child.on("close", () => resolve(text));
  });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(stdout);
  } catch {
    report = { error: `unreadable browser report: ${stdout.slice(0, 400)}` };
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = new Map(
    (report.evals ?? [])
      .filter((value) => value !== "noop")
      .map((value) => {
        const parsed = JSON.parse(value) as { label: string; value: unknown };
        return [parsed.label, parsed.value] as const;
      }),
  );
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(Object.fromEntries(seen), null, 2));

  type Card = { action: string | null; text: string; buttons: Array<{ id: string | null; label: string; tone: string | null; href: string | null }> } | null;
  for (const entry of CAUSES) {
    const card = seen.get(entry.slug) as Card | undefined;
    const primary = card?.buttons.filter((button) => button.tone === "primary") ?? [];
    const own = card?.buttons.find((button) => button.id === entry.primary);
    check(`/fail ${entry.cause || "(plain)"}: the card asks for ${entry.action}, with ${entry.label} as its one action`, card?.action === entry.action && own?.label.startsWith(entry.label) === true && primary.length <= 1 && (primary.length === 0 || primary[0]!.id === entry.primary), card);
  }
  const signIn = seen.get("sign-in") as Card | undefined;
  check("the sign-in card keeps Try again as a quiet second tap, never a second primary", signIn?.buttons.map((button) => `${button.label}:${button.tone}`).join(",") === "Try again:ghost,Sign in:primary", signIn?.buttons);
  const usage = seen.get("usage") as Card | undefined;
  check("the usage card offers no Try again", usage !== undefined && usage !== null && !usage.buttons.some((button) => button.label === "Try again"), usage?.buttons);
  const afterSignIn = seen.get("after-sign-in") as { section: string | null; row: string | null; claudeOpen: string | null } | undefined;
  check("Sign in opens Settings › Models and usage at the chat's provider's row, open", afterSignIn?.section === "usage" && afterSignIn.row === "claude" && afterSignIn.claudeOpen === "true", afterSignIn);
  check("See usage opens Settings › Usage & providers", (seen.get("after-see-usage") as { section: string | null } | undefined)?.section === "usage", seen.get("after-see-usage"));
  check("the phone shows the same one action", (seen.get("phone") as Card | undefined)?.action === "see-usage", seen.get("phone"));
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
  if (!values.keep) removeState(scratch);
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
