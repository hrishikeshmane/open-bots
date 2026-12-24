#!/usr/bin/env node
// "T3 code is internal abstraction" (the user, 2026-10-16; docs/build/PLAN.md): every screen a user
// reaches, checked for the word in what it shows (visible text, titles, aria labels, placeholders),
// on a PRIVATE throwaway T3 (this checkout's launcher, a scratch state dir, its own ports; the
// shared :4773 is never touched) with the fake provider, in headless Chrome against the web app the
// launcher serves from this checkout's build (`npm run build` first) on --web-port. Dark
// screenshots at 1440x900 and 390x844 of each screen. No model call.
//
//   node scripts/qa/hide-t3-screens.ts --web-port 5195 [--t3-port 4811 --control-port 4812] --out /tmp/hide-t3-shots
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
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5195" },
    "t3-port": { type: "string", default: "4811" },
    "control-port": { type: "string", default: "4812" },
    out: { type: "string", default: path.join(os.tmpdir(), "hide-t3-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779 the shared server)`);
}

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "hide-t3-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };
const WORD = /\bT3\b/;

let exitCode = 0;
try {
  const started = openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  check("the launcher's start output names no T3", !WORD.test(started), started.split("\n").filter((line) => WORD.test(line)));
  const status = openbots("status");
  check("…nor its status", !WORD.test(status), status.split("\n").filter((line) => WORD.test(line)));
  const help = openbots("help");
  check("…nor its help", !WORD.test(help.replace(/OPEN_BOTS_T3_\w+/g, "")), help.split("\n").filter((line) => WORD.test(line.replace(/OPEN_BOTS_T3_\w+/g, ""))));
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  const t3 = (...scopes: Array<string>) => ({ url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token });
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );

  // A Bot that has chatted, so its chat, details and delete page have something to show.
  const slug = "chief";
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Chief of Staff", description: "Keeps the week in order.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa hide-t3" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
  const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(threadId));
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  check("BotState saved", saved.ok, saved.ok ? undefined : saved.error);

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
  if (!link) throw new Error("no pairing link");
  const web = `http://127.0.0.1:${values["web-port"]}`;
  // Everything a user can read on the page: text, and the words in titles, labels and placeholders.
  const read = (label: string) => ({
    eval: `JSON.stringify({
      label: ${JSON.stringify(label)},
      found: (() => {
        const hits = [];
        const word = /\\bT3\\b/;
        const text = document.body.innerText;
        for (const line of text.split("\\n")) if (word.test(line)) hits.push(line.trim().slice(0, 160));
        for (const element of document.querySelectorAll("[title], [aria-label], [placeholder]")) {
          for (const name of ["title", "aria-label", "placeholder"]) {
            const value = element.getAttribute(name);
            if (value && word.test(value)) hits.push(name + ": " + value.slice(0, 160));
          }
        }
        if (word.test(document.title)) hits.push("document.title: " + document.title);
        return hits;
      })(),
    })`,
  });
  const dark = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
  const screen = (name: string, url: string, waitFor: string, more: ReadonlyArray<Record<string, unknown>> = []) => [
    { viewport: [1440, 900] },
    { goto: url },
    { waitFor },
    ...dark,
    { sleep: 1_500 },
    ...more,
    read(`${name}-1440`),
    { screenshot: path.join(out, `${name}-1440-dark.png`) },
    { viewport: [390, 844] },
    { sleep: 900 },
    ...more,
    read(`${name}-390`),
    { screenshot: path.join(out, `${name}-390-dark.png`) },
  ];
  const toSection = (id: string) => ({ eval: `document.getElementById(${JSON.stringify(id)})?.scrollIntoView({ block: "start" }), 'noop'` });
  const steps = [
    { goto: link },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_500 },
    ...screen("01-home", `${web}/`, "[data-testid=app-shell]"),
    ...screen("02-get-ready", `${web}/welcome`, "[data-testid=app-shell]"),
    ...screen("03-settings-advanced", `${web}/settings`, "[data-testid=settings]", [toSection("advanced"), { sleep: 400 }]),
    ...screen("04-settings-servers", `${web}/settings`, "[data-testid=settings]", [toSection("servers"), { sleep: 400 }]),
    ...screen("05-connect", `${web}/connect`, "[data-testid=app-shell]"),
    ...screen("06-account", `${web}/account`, "[data-testid=app-shell]"),
    ...screen("07-chat", `${web}/bots/${slug}`, "[data-testid=composer-input]"),
    ...screen("08-delete", `${web}/bots/${slug}/delete`, "[data-testid=app-shell]"),
    ...screen("09-computer", `${web}/bots/${slug}/computer`, "[data-testid=app-shell]"),
    ...screen("10-new-bot", `${web}/bots/new/blank`, "[data-testid=bot-form]"),
  ];
  const stepsFile = path.join(scratch, "steps.json");
  fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
  let report: { readonly evals?: ReadonlyArray<string>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string>; readonly console?: ReadonlyArray<string> } = {};
  try {
    report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "45000"], { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }));
  } catch (error) {
    report = JSON.parse((error as { stdout?: string }).stdout ?? "{}");
  }
  check("the browser run finished", !report.error, report.error);
  check("no page errors", (report.pageErrors ?? []).length === 0, report.pageErrors);
  const seen = (report.evals ?? []).filter((value) => value !== "noop").map((value) => JSON.parse(value) as { label: string; found: Array<string> });
  fs.writeFileSync(path.join(out, "seen.json"), JSON.stringify(seen, null, 2));
  for (const entry of seen) check(`${entry.label}: no T3 on screen`, entry.found.length === 0, entry.found);
  check("every screen was read", seen.length === 20, seen.length);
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
