#!/usr/bin/env node
// Fresh start (research 25 §6.2), end to end on a PRIVATE throwaway server (this checkout's
// launcher, a scratch state dir, its own ports; the shared :4773 and the user's 3773/3774 are never
// touched) with this checkout's fake agent (no model call), in headless Chrome against the built
// web app the launcher serves (`node scripts/ws.mjs build @open-bots/bot-web` first).
//   - the ring: the fake agent reports 150k of 200k, the composer's ring shows 75%, its popover
//     "75% · 150k/200k", what loads each turn (who they are, memory, the chat) and Tidy up;
//   - Tidy up sends T3's own `/compact` (a turn of its own) and the chat shows "You tidied up this
//     chat", never a bubble. T3 can't compact on an ACP agent (adapter providers.ts `supportsCompact`),
//     so the dev launcher offers it on the fake agent for this check only (OPEN_BOTS_DEV_FAKE_COMPACT)
//     and T3 fails that turn; the provider's own summary (the fake's `compact` step, as Claude's
//     auto-compaction) then shows as "Tidied up" and the popover says "Summarised once";
//   - T3's resume question ("… Compact it before continuing?") shows in OpenBots' words (Tidy up /
//     Keep everything); on a routine's run the launcher answers Keep everything by itself;
//   - Start fresh (ring popover → confirm): a new, empty home chat, pinned; the old one unpinned and
//     renamed "Before <day>", kept, its delete refused; the home-bound routines moved (a paused one
//     still paused), the fresh-chat one left alone; memory kept; `/recall` in the new chat shows
//     nothing of before;
//   - the route itself: the same request again is the same result.
// Screenshots at 1440x900 and 390x844, dark and light.
//
//   node scripts/qa/fresh-start-e2e.ts --t3-port 4701 --control-port 4702 --web-port 5101 [--out /tmp/changelog-wave1-shots/fresh-start]
import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { renderPersonaFiles } from "../../packages/bot-kit/src/bots/persona.ts";
import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { decodeBotSpec, integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5101" },
    "t3-port": { type: "string", default: "4701" },
    "control-port": { type: "string", default: "4702" },
    out: { type: "string", default: "/tmp/changelog-wave1-shots/fresh-start" },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "fresh-start-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_T3_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_FAKE_STATE_DIR: path.join(scratch, "fake-sessions"), OPEN_BOTS_DEV_FAKE_COMPACT: "1" };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
/** T3's own resume question (ClaudeAdapterV2 onUserDialog), asked here by the fake agent's question card. */
const T3_QUESTION = "This session is 2h 5m old and uses 150,000 tokens. Compact it before continuing?";
const resumeScript = (tag: string) =>
  `/script ${JSON.stringify({
    steps: [
      {
        question: T3_QUESTION,
        fields: [{ id: "resume", title: T3_QUESTION, description: T3_QUESTION, options: ["Compact and continue", "Keep full history", "Don't ask again"] }],
        branch: "resume",
        on: { "Keep full history": [{ say: `Kept everything (${tag}).` }], "Compact and continue": [{ say: `Tidied up first (${tag}).` }], "*": [{ say: `Other answer (${tag}): {{answers.resume}}` }] },
      },
    ],
  })}`;

let exitCode = 0;
try {
  openbots("start", "--port", values["t3-port"]!, "--control-port", values["control-port"]!, "--web-port", values["web-port"]!);
  const t3Url = `http://127.0.0.1:${values["t3-port"]}`;
  let cached: { readonly token: string; readonly at: number } | null = null;
  const t3 = (...scopes: Array<string>) => {
    if (scopes.length > 0) return { url: t3Url, token: (JSON.parse(openbots("token", "--json", ...scopes.flatMap((scope) => ["--scope", scope]))) as { token: string }).token };
    if (cached === null || Date.now() - cached.at > 10 * 60_000) cached = { token: (JSON.parse(openbots("token", "--json")) as { token: string }).token, at: Date.now() };
    return { url: t3Url, token: cached.token };
  };
  const control = makeControlClient({ url: `http://127.0.0.1:${values["control-port"]}`, token: fs.readFileSync(path.join(scratch, "control", "token"), "utf8").trim() });
  // This checkout's fake agent, keeping conversations across a resume like Claude (`/recall`).
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts"), "--resume"] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);

  // A Bot: its folder, bot.json, a memory file, the project, its pinned home chat, its state.
  const slug = "tofu";
  const workspaceRoot = path.join(listing.value.root, slug);
  await control.createBotFolder(slug);
  const spec = { specVersion: 1, id: slug, version: "1.0.0", name: "Tofu", description: "Keeps the week in order.", avatar: { shape: "squircle", color: "#7c6cf2" }, persona: { soul: "Warm and brief.", rules: "Be brief. Ask before anything leaves." }, provenance: { createdWith: "open-bots qa fresh-start" } };
  const botJson = `${JSON.stringify(spec, null, 2)}\n`;
  const memory = `# Memory\n\n- The owner's offsite is in Lisbon, Nov 12-14.\n${"- A remembered detail about the week.\n".repeat(120)}`;
  const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
  await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", memory));
  // Who the Bot is, as OpenBots writes it for a new Bot (CLAUDE.md, AGENTS.md, SOUL.md…).
  for (const [file, contents] of Object.entries(renderPersonaFiles(decodeBotSpec(spec)))) await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, file, contents));
  const oldHome = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
  await withT3Script(t3(), (client) => client.pinThread(oldHome));
  const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: oldHome, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
  const saved = await control.putBotState(slug, state as never, { create: true });
  if (!saved.ok) throw new Error(`BotState: ${saved.error}`);

  const lastAssistant = (view: { messages: ReadonlyArray<{ role: string; text: string }> }) => view.messages.findLast((message) => message.role === "assistant")?.text ?? "";
  async function idle(threadId: string, until: (view: Awaited<ReturnType<typeof threadView>>) => boolean, ms = 120_000) {
    const started = Date.now();
    for (;;) {
      const view = await threadView(threadId);
      if (!view.running && until(view)) return view;
      if (Date.now() - started > ms) throw new Error(`not idle after ${ms / 1000}s (newest reply ${JSON.stringify(lastAssistant(view).slice(0, 120))})`);
      await sleep(400);
    }
  }
  const threadView = (threadId: string) => withT3Script(t3(), (client) => client.thread(threadId));
  const send = async (threadId: string, text: string) => {
    await withT3Script(t3(), (client) => client.send(threadId, text));
    return idle(threadId, (view) => view.messages.findLast((message) => message.role === "user")?.text === text);
  };

  // The fake agent reports 150k of a 200k window, like Claude's usage after each block.
  await send(oldHome, `/script ${JSON.stringify({ steps: [{ usage: { used: 150_000, size: 200_000 } }, { say: "Noted. Hello one." }] })}`);
  await send(oldHome, "hello one");
  const recallBefore = lastAssistant(await send(oldHome, "/recall"));
  check("the fake agent's conversation carries on in the old home chat (/recall shows hello one)", recallBefore.includes("hello one"), recallBefore.slice(0, 200));

  // Routines: two bound to the home chat (one paused), one that runs in a fresh chat each time.
  const routine = (title: string, prompt: string, enabled: boolean, threadId: string | null) =>
    withT3Script(t3(), (client) => client.upsertRoutine({ title, prompt, enabled, schedule: { type: "interval", everyMs: 6 * 3_600_000 }, projectId: projectId as never, threadId: threadId as never, model: FAKE }));
  const resumeRoutine = await routine("Resume check", resumeScript("routine"), false, oldHome);
  const pausedRoutine = await routine("Paused brief", "Brief me.", false, oldHome);
  const freshRoutine = await routine("Fresh-chat sweep", "Sweep the inbox.", false, null);

  // T3's resume question on a routine's run: nobody taps, the launcher answers Keep everything.
  await withT3Script(t3(), (client) => client.runRoutineNow(resumeRoutine.id));
  let routineReply = "";
  try {
    routineReply = lastAssistant(await idle(oldHome, (view) => lastAssistant(view).includes("(routine)"), 60_000));
  } catch (error) {
    routineReply = String((error as Error).message);
  }
  check("a routine's run that hits the resume question goes on: the launcher answered Keep everything", routineReply.includes("Kept everything (routine)."), routineReply.slice(0, 200));

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const pairLink = () => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    return link;
  };
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const waitFor = (expression: string, ms = 20_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { if (${expression}) resolve('noop'); else if (Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const openRing = [{ click: "[data-testid=context-ring]" }, { waitFor: "[data-testid=context-popover]" }, { sleep: 500 }];
  const closeRing = [{ press: "Escape" }, { sleep: 300 }];
  const ringState = (label: string) =>
    json(
      label,
      `const ring = document.querySelector('[data-testid=context-ring]'); const pop = document.querySelector('[data-testid=context-popover]');
       return { percent: ring?.getAttribute('data-percent') ?? null, aria: ring?.getAttribute('aria-label') ?? null,
         label: pop?.querySelector('[data-testid=context-label]')?.textContent ?? null,
         lines: [...(pop?.querySelectorAll('[data-testid=context-line]') ?? [])].map((line) => line.textContent),
         summarised: pop?.querySelector('[data-testid=context-summarised]')?.textContent ?? null,
         tidy: pop?.querySelector('[data-testid=context-tidy-up]') ? !pop.querySelector('[data-testid=context-tidy-up]').disabled : null,
         fresh: pop?.querySelector('[data-testid=context-start-fresh]') !== null && pop !== null,
         text: pop?.textContent ?? null };`,
    );
  const runBrowser = async (name: string, steps: Array<Record<string, unknown>>) => {
    const stepsFile = path.join(scratch, `${name}.json`);
    fs.writeFileSync(stepsFile, JSON.stringify(steps), { mode: 0o600 });
    const stdout = await new Promise<string>((resolve) => {
      const child = spawn(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", stepsFile, "--timeout", "60000", "--fine-pointer"], { stdio: ["ignore", "pipe", "inherit"] });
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
    check(`${name}: the browser run finished`, !report.error, report.error);
    check(`${name}: no page errors`, (report.pageErrors ?? []).length === 0, report.pageErrors);
    const seen = new Map(
      (report.evals ?? [])
        .filter((value) => value !== "noop")
        .map((value) => {
          const parsed = JSON.parse(value) as { label: string; value: unknown };
          return [parsed.label, parsed.value] as const;
        }),
    );
    fs.writeFileSync(path.join(out, `${name}-seen.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    return seen;
  };
  type Ring = { percent: string | null; aria: string | null; label: string | null; lines: Array<string>; summarised: string | null; tidy: boolean | null; fresh: boolean; text: string | null };

  // ---- 1. the ring, Tidy up, the resume card ------------------------------------------------------
  const first = await runBrowser("ring", [
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { viewport: [1440, 900] },
    ...theme(true),
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=context-ring]" },
    { sleep: 1_000 },
    ...openRing,
    ringState("ring"),
    { screenshot: path.join(out, "01-ring-popover-1440-dark.png") },
    ...closeRing,
    ...theme(false),
    ...openRing,
    { screenshot: path.join(out, "02-ring-popover-1440-light.png") },
    ...closeRing,
    { viewport: [390, 844] },
    { sleep: 600 },
    ...openRing,
    { screenshot: path.join(out, "03-ring-popover-390-light.png") },
    ...closeRing,
    ...theme(true),
    ...openRing,
    { screenshot: path.join(out, "04-ring-popover-390-dark.png") },
    ...closeRing,
  ]);
  const ring = first.get("ring") as Ring | undefined;
  check("the ring shows 75% for 150k of 200k", ring?.percent === "75" && ring.aria === "Chat context 75% used", ring);
  check("its popover reads 75% · 150k/200k", ring?.label === "75% · 150k/200k", ring?.label);
  check("…and lists what loads each turn: who they are, memory (estimates, ~), the chat", (ring?.lines ?? []).length === 3 && /^Who they are~\d/.test(ring?.lines[0] ?? "") && /^Memory~\d/.test(ring?.lines[1] ?? "") && ring?.lines[2] === "This chat and toolsthe rest", ring?.lines);
  check("…with Tidy up (offered on the fake agent by this dev launcher only) and Start fresh…", ring?.tidy === true && ring.fresh === true, ring);
  check("no 'compact' or 'thread' in what the popover says", !/compact|thread|\bT3\b/i.test(ring?.text ?? ""), ring?.text);
  // The provider summarising by itself (Claude's auto-compaction; the fake's `compact` step), then a smaller report.
  await send(oldHome, `/script ${JSON.stringify({ steps: [{ compact: "Kept: the Lisbon offsite, Nov 12-14.", ms: 300 }, { usage: { used: 8_000, size: 200_000 } }, { say: "All caught up." }] })}`);

  // The resume question on the owner's own turn: the card in OpenBots' words, the owner's tap.
  await withT3Script(t3(), (client) => client.send(oldHome, resumeScript("owner")));
  const second = await runBrowser("resume-card", [
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { viewport: [1440, 900] },
    ...theme(true),
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=context-ring]" },
    waitFor("document.querySelector('[data-testid=context-ring]')?.getAttribute('data-percent') === '4'"),
    ...openRing,
    ringState("summarised"),
    { screenshot: path.join(out, "05b-summarised-1440-dark.png") },
    ...closeRing,
    { waitFor: "[data-testid=question-card]" },
    { sleep: 800 },
    json("card", "const card = document.querySelector('[data-testid=question-card]'); return { text: card?.textContent ?? null, buttons: [...(card?.querySelectorAll('button') ?? [])].map((button) => button.textContent.trim()).filter(Boolean) };"),
    { screenshot: path.join(out, "06-resume-card-1440-dark.png") },
    ...theme(false),
    { viewport: [390, 844] },
    { sleep: 600 },
    { screenshot: path.join(out, "07-resume-card-390-light.png") },
    { eval: "[...document.querySelectorAll('[data-testid=question-card] button')].find((button) => button.textContent.includes('Keep everything'))?.click(), 'noop'" },
    waitFor("document.querySelector('[data-testid=chat-feed]')?.textContent.includes('Kept everything (owner).')", 30_000),
    json("answered", "return document.querySelector('[data-testid=chat-feed]')?.textContent.includes('Kept everything (owner).') ?? false;"),
    // Last in this chat (on the fake agent T3 fails the turn, and the chat's next session can't take its history back).
    { viewport: [1440, 900] },
    ...theme(true),
    { sleep: 600 },
    // Tidy up: T3's /compact through the chat's send.
    ...openRing,
    { click: "[data-testid=context-tidy-up]" },
    waitFor("[...document.querySelectorAll('[data-testid=event-chip]')].some((chip) => chip.textContent.includes('You tidied up this chat'))"),
    { sleep: 1_500 },
    ...closeRing,
    json("chip", "return [...document.querySelectorAll('[data-testid=event-chip]')].map((chip) => chip.textContent).filter((text) => /tidied/i.test(text));"),
    json("bubbles", "return [...document.querySelectorAll('[data-testid=chat-feed] *')].some((node) => node.childElementCount === 0 && node.textContent.trim() === '/compact');"),
    { screenshot: path.join(out, "05-tidy-up-sent-1440-dark.png") },
  ]);
  const summarised = second.get("summarised") as Ring | undefined;
  check("after the provider's summary the ring reads the smaller context and 'Summarised once'", summarised?.label === "4% · 8k/200k" && /^Summarised once, last \d{1,2} [A-Z][a-z]{2}\. Details from before then are summaries now\.$/.test(summarised?.summarised ?? ""), summarised);
  const card = second.get("card") as { text: string | null; buttons: Array<string> } | undefined;
  check("the resume card says 'This chat is long. Tidy it up first?' with Tidy up / Keep everything", (card?.text ?? "").includes("This chat is long. Tidy it up first?") && (card?.buttons ?? []).some((text) => text.includes("Tidy up")) && (card?.buttons ?? []).some((text) => text.includes("Keep everything")), card);
  check("…and none of T3's words (compact, session, tokens)", !/compact|session|tokens/i.test(card?.text ?? ""), card?.text);
  check("Keep everything answers it (T3's Keep full history)", second.get("answered") === true);
  check("Tidy up shows as a chip, never a /compact bubble", ((second.get("chip") as Array<string> | undefined) ?? []).some((text) => text.includes("You tidied up this chat")) && second.get("bubbles") === false, { chip: second.get("chip"), bubble: second.get("bubbles") });
  const afterTidy = await idle(oldHome, () => true);
  check("T3 got exactly /compact as a message of its own", afterTidy.messages.some((message) => message.role === "user" && message.text === "/compact"));

  // ---- 2. Start fresh -------------------------------------------------------------------------------
  const third = await runBrowser("start-fresh", [
    { goto: pairLink() },
    { waitFor: "[data-testid=app-shell]" },
    { sleep: 1_200 },
    { viewport: [390, 844] },
    ...theme(false),
    { goto: `${web}/bots/${slug}` },
    { waitFor: "[data-testid=context-ring]" },
    { sleep: 800 },
    ...openRing,
    { click: "[data-testid=context-start-fresh]" },
    { waitFor: "[data-testid=fresh-start-dialog]" },
    { sleep: 600 },
    { screenshot: path.join(out, "08-fresh-start-dialog-390-light.png") },
    { viewport: [1440, 900] },
    ...theme(true),
    { sleep: 600 },
    json("dialog", "return document.querySelector('[data-testid=fresh-start-dialog]')?.textContent ?? null;"),
    { screenshot: path.join(out, "09-fresh-start-dialog-1440-dark.png") },
    { click: "[data-testid=fresh-start-confirm]" },
    waitFor("document.querySelector('[data-testid=fresh-start-hint]') !== null", 30_000),
    { sleep: 1_200 },
    json("new-home", "return { hint: document.querySelector('[data-testid=fresh-start-hint]')?.textContent ?? null, empty: document.querySelector('[data-testid=chat-empty]') !== null, ring: document.querySelector('[data-testid=context-ring]') !== null, path: location.pathname };"),
    { screenshot: path.join(out, "10-new-home-1440-dark.png") },
    // Bot settings › Chats (Chats left the panel, shell design §5): the home chat's menu, the
    // earlier one "Before <day>" with no Delete.
    { goto: `${web}/bots/${slug}/edit?section=chats` },
    { waitFor: "[data-testid=bot-settings][data-section=chats] [data-testid=details-chats]" },
    waitFor("document.querySelectorAll('[data-testid=bot-settings] [data-testid=details-chats] [data-testid=chat-row]').length >= 2"),
    { sleep: 1_000 },
    { eval: "document.querySelector('[data-testid=bot-settings] [data-testid=details-chats]')?.scrollIntoView({ block: 'center' }), 'noop'" },
    json("chats", "return [...document.querySelectorAll('[data-testid=bot-settings] [data-testid=details-chats] [data-testid=chat-row]')].map((row) => ({ home: row.hasAttribute('data-home'), thread: row.getAttribute('data-thread'), text: row.textContent }));"),
    { click: "[data-testid=bot-settings] [data-testid=home-chat-menu]" },
    { sleep: 500 },
    json("home-menu", "return [...document.querySelectorAll('[role=menuitem]')].map((item) => item.textContent.trim());"),
    { screenshot: path.join(out, "11-chats-home-menu-1440-dark.png") },
    { press: "Escape" },
    ...theme(false),
    { sleep: 400 },
    { eval: "[...document.querySelectorAll('[data-testid=bot-settings] [data-testid=details-chats] [data-testid=chat-row]')].find((row) => /Before/.test(row.textContent))?.querySelector('[data-testid=chat-menu]')?.click(), 'noop'" },
    { sleep: 500 },
    json("earlier-menu", "return [...document.querySelectorAll('[role=menuitem]')].map((item) => item.textContent.trim());"),
    { screenshot: path.join(out, "12-chats-earlier-menu-1440-light.png") },
  ]);
  const dialogText = String(third.get("dialog") ?? "");
  check("the confirm says what stays and what's new, calmly", /Start fresh with Tofu\?/.test(dialogText) && /new, empty chat/.test(dialogText) && /memory, routines and apps all stay/.test(dialogText) && /“Before \d{1,2} [A-Z][a-z]{2}”/.test(dialogText) && /Nothing is deleted/.test(dialogText) && !/compact|thread/i.test(dialogText), dialogText);
  const newHome = third.get("new-home") as { hint: string | null; empty: boolean; ring: boolean; path: string } | undefined;
  check("the new home chat opens empty and says where the earlier one went", newHome?.empty === true && /earlier chat is in Chats/.test(newHome.hint ?? "") && newHome.path === `/bots/${slug}`, newHome);

  const stored = await control.botState(slug);
  const after = stored.ok ? (stored.value as { homeThreadId: string; previousThreadIds: Array<string> }) : null;
  const newHomeId = after?.homeThreadId ?? "";
  check("the state names the new home and keeps the old one as earlier", after !== null && newHomeId !== oldHome && after.previousThreadIds.includes(oldHome), after && { home: after.homeThreadId, previous: after.previousThreadIds });
  const threads = await withT3Script(t3(), (client) => client.listThreads);
  const oldRow = threads.find((thread) => String(thread.id) === oldHome);
  const newRow = threads.find((thread) => String(thread.id) === newHomeId);
  check("the old chat is kept, unpinned and renamed Before <day>", oldRow !== undefined && oldRow.pinnedAt === null && /^Before \d{1,2} [A-Z][a-z]{2}$/.test(oldRow.title), oldRow && { title: oldRow.title, pinnedAt: oldRow.pinnedAt });
  check("the new chat is the Bot's, pinned", newRow !== undefined && newRow.projectId === projectId && newRow.pinnedAt !== null, newRow && { project: newRow.projectId, pinnedAt: newRow.pinnedAt });
  const chatsListed = (third.get("chats") as Array<{ home: boolean; thread: string; text: string }> | undefined) ?? [];
  check("Bot settings › Chats lists the new home and the earlier one", chatsListed.some((row) => row.home && row.thread === newHomeId) && chatsListed.some((row) => row.thread === oldHome && /Before/.test(row.text)), chatsListed);
  const homeMenu = (third.get("home-menu") as Array<string> | undefined) ?? [];
  check("the home chat's menu has Tidy up and Start fresh…", homeMenu.includes("Tidy up") && homeMenu.includes("Start fresh…"), homeMenu);
  const earlierMenu = (third.get("earlier-menu") as Array<string> | undefined) ?? [];
  check("the earlier chat's menu has no Delete", earlierMenu.length > 0 && !earlierMenu.some((item) => /Delete/.test(item)), earlierMenu);
  const deleteOld = await control.deleteBotChat(slug, oldHome);
  check("the launcher refuses to delete the earlier chat", !deleteOld.ok && deleteOld.status === 409, deleteOld);

  const routines = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const byId = (id: string) => routines.find((candidate) => candidate.id === id);
  check("home-bound routines now run in the new home chat, a paused one still paused", byId(resumeRoutine.id)?.threadId === newHomeId && byId(pausedRoutine.id)?.threadId === newHomeId && byId(pausedRoutine.id)?.enabled === false, routines.map((candidate) => [candidate.title, candidate.threadId, candidate.enabled]));
  check("the fresh-chat routine is left alone", byId(freshRoutine.id)?.threadId === null, byId(freshRoutine.id)?.threadId);
  const memoryAfter = await control.memoryFile(slug, "MEMORY.md");
  check("memory stays", memoryAfter.ok && memoryAfter.value.contents === memory);
  const recallNew = lastAssistant(await send(newHomeId, "/recall"));
  check("the new home chat starts clean (/recall shows nothing of before)", recallNew.includes("nothing came before"), recallNew.slice(0, 200));
  const persona = lastAssistant(await send(newHomeId, "/persona"));
  check("…and its session reads who the Bot is again", /AGENTS\.md|CLAUDE\.md/.test(persona), persona.slice(0, 200));

  // The route itself: the same request again is the same result (a lost answer, a retry).
  const again = await control.freshStart(slug, { expectHome: oldHome, newThreadId: newHomeId });
  check("the same Start fresh request again is the same result", again.ok && again.value.homeThreadId === newHomeId && again.value.alreadyDone === true, again);
  const stale = await control.freshStart(slug, { expectHome: oldHome, newThreadId: "f2b9f1a2-0000-4000-8000-000000000001" });
  check("a second switch from a tab that still shows the old home is refused (409)", !stale.ok && stale.status === 409, stale);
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
  if (!values.keep) fs.rmSync(scratch, { recursive: true, force: true });
}
const failed = checks.filter((entry) => !entry.ok).length;
say(JSON.stringify({ checks: checks.length, failed }));
process.exit(failed > 0 || exitCode !== 0 ? 1 : 0);
