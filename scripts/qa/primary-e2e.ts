#!/usr/bin/env node
// The primary Bot (research 25 §6.4 M1; bot-kit bots/primary.ts) end to end on a PRIVATE throwaway
// stack (this checkout's launcher, a scratch state dir, its own ports; the shared :4773 and the
// user's 3773/3774 are never touched) with the fake agent (no model call), in headless Chrome
// against this checkout's production build (`node scripts/ws.mjs build @open-bots/bot-web` first).
// The owner (install and browser) is in New York; the server runs on this host's zone.
//   - Make primary in a roster row's menu stars the Bot (the star by its name, BotState.primary);
//   - its home chat shows OpenBots' own offer bubble with the Look ahead routine card (weekdays at
//     8:30 AM, in its chat, "1 run a day of your 48"), and T3 has no message in it: zero model turns;
//   - Create routine makes one T3 scheduled task bound to the home chat, on the server's wall clock
//     for 8:30 AM New York, kept by the launcher with the offer's card as its source;
//   - Remove as primary turns that routine off (setEnabled, not a delete);
//   - starring a second Bot moves the star; Not now there is kept in its state (the offer ledger)
//     and the offer doesn't come back after a reload;
//   - starring the first Bot again takes the star from the second without turning its routine on;
//     the offer comes back and its Create turns that same routine on (no second task).
// Screenshots at 1440x900 and 390x844, light and dark.
//
//   node scripts/qa/primary-e2e.ts --t3-port 4711 --control-port 4712 --web-port 5111 [--out /tmp/primary-shots] [--keep]
import "../lib/privateHome.mjs";

import { execFileSync, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { adoptBotState, botStateJson } from "../../packages/bot-kit/src/bots/plan.ts";
import { lookAheadSource, PRIMARY_OFFER_COPY } from "../../packages/bot-kit/src/bots/primary.ts";
import { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { integrityOf } from "../../packages/bot-kit/src/domain/index.ts";
import { serverScheduleFor } from "../../packages/bot-kit/src/routines/clock.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5111" },
    "t3-port": { type: "string", default: "4711" },
    "control-port": { type: "string", default: "4712" },
    out: { type: "string", default: path.join(os.tmpdir(), "primary-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const OWNER_ZONE = "America/New_York";
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "primary-e2e-state-"));
const env: Record<string, string | undefined> = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]! };
// No model routing: Bots run on the fake agent only.
for (const key of Object.keys(env)) if (/^(OPEN_BOTS_(T3_HOME|SERVER_HOME|SERVER_PORT)$|ANTHROPIC_|CLAUDE_CODE_USE_|AWS_)/.test(key)) delete env[key];
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const FAKE = { instanceId: "fake", model: "default" };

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
  await withT3Script(t3("providers:manage", "orchestration:operate", "orchestration:read"), (client) =>
    client.upsertLocalAcpInstance({ instanceId: "fake", displayName: "Fake agent", commandPath: process.execPath, commandArgs: [path.join(repo, "packages/fake-agent/src/main.ts")] }),
  );
  const environmentId = ((await (await fetch(`${t3Url}/.well-known/t3/environment`)).json()) as { environmentId: string }).environmentId;
  const listing = await control.listBots();
  if (!listing.ok) throw new Error(`private control API: ${listing.error}`);
  const zoneSet = await control.setRoutineZone(OWNER_ZONE);
  if (!zoneSet.ok) throw new Error(`routine clock: ${zoneSet.error}`);
  const serverZone = zoneSet.value.serverTimeZone;

  // Two Bots on the fake agent, neither starred.
  const homes = new Map<string, string>();
  for (const [slug, name] of [["chief", "Chief of Staff"], ["scout", "Scout"]] as const) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description: "Keeps the week in order.", avatar: { shape: "squircle", color: slug === "chief" ? "#7c6cf2" : "#4b9cf5" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa primary" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: spec.name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: spec.name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    homes.set(slug, threadId);
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
  }

  const out = path.resolve(values.out!);
  fs.mkdirSync(out, { recursive: true });
  const web = `http://127.0.0.1:${values["web-port"]}`;
  const json = (label: string, body: string) => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const waitFor = (expression: string, ms = 20_000) => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { if (${expression}) resolve('noop'); else if (Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  const theme = (dark: boolean) => [{ dark }, { eval: `document.documentElement.classList.toggle('dark', ${dark}), 'noop'` }];
  const menuOf = (slug: string) => ({
    eval: `(() => { const row = document.querySelector('[data-testid=roster-row][data-slug="${slug}"]'); const r = row.getBoundingClientRect(); row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: r.left + 40, clientY: r.top + 20, button: 2 })); return "noop"; })()`,
  });
  const starOf = (slug: string) => `!!document.querySelector('[data-testid=roster-row][data-slug="${slug}"] [data-testid=roster-primary-star]')`;
  const offer = `document.querySelector('[data-testid=primary-offer]')`;
  const offerView = (label: string) =>
    json(
      label,
      `const node = ${offer}; if (!node) return null; const card = node.querySelector('[data-testid=proposal-card]');
       return {
         bubble: node.querySelector('[data-testid=primary-offer-bubble]')?.textContent ?? null,
         state: card?.getAttribute('data-state') ?? null,
         title: card?.querySelector('[data-testid=proposal-title]')?.textContent ?? null,
         when: card?.querySelector('[data-testid=proposal-when]')?.textContent ?? null,
         perDay: card?.querySelector('[data-testid=proposal-per-day]')?.textContent ?? null,
         summary: card?.querySelector('[data-testid=proposal-summary]')?.textContent ?? null,
         promptFolded: card?.querySelector('[data-testid=proposal-details]:not([open]) [data-testid=proposal-prompt]') != null,
         prompt: card?.querySelector('[data-testid=proposal-prompt]')?.textContent ?? null,
         notNow: !!card?.querySelector('[data-testid=proposal-not-now]'),
         bubbleButtons: node.querySelectorAll('[data-testid=primary-offer-bubble] button').length,
         more: !!card?.querySelector('[data-testid=proposal-more]'),
         dontOfferShown: (node.textContent ?? '').includes("Don't offer again"),
         last: [...document.querySelectorAll('[data-testid=chat-feed] [data-row-key]')].at(-1)?.getAttribute('data-row-key') ?? null,
       };`,
    );
  const toOffer = { eval: `${offer}?.scrollIntoView({ block: 'center' }), 'noop'` };

  async function browse(steps: ReadonlyArray<Record<string, unknown>>, name: string) {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const all = [{ timezone: OWNER_ZONE }, { viewport: [1440, 900] }, { goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1_200 }, ...steps];
    const stepsFile = path.join(scratch, `${name}.json`);
    fs.writeFileSync(stepsFile, JSON.stringify(all), { mode: 0o600 });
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
  }
  const turnsIn = async (slug: string) => (await withT3Script(t3(), (client) => client.thread(homes.get(slug)!))).messages.length;
  const stateOf = async (slug: string) => {
    const read = await control.botState(slug);
    return read.ok ? (read.value as { primary?: boolean; offers?: ReadonlyArray<{ offer: string; outcome: string }> }) : null;
  };

  // ---- 1. Make primary, the offer, Create routine, Remove as primary; a second Bot's Not now -------
  const first = await browse(
    [
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=roster-row][data-slug=chief]" },
      { sleep: 1_500 },
      json("before", `return { offer: !!${offer}, star: ${starOf("chief")} };`),
      menuOf("chief"),
      { waitFor: "[data-testid=row-action-primary]" },
      json("menu-word", "return document.querySelector('[data-testid=row-action-primary]')?.textContent ?? null;"),
      { click: "[data-testid=row-action-primary]" },
      waitFor(`!!${offer}`),
      waitFor(starOf("chief")),
      { sleep: 1_000 },
      offerView("offer"),
      json("star", `return { chief: ${starOf("chief")}, scout: ${starOf("scout")} };`),
      ...theme(false),
      toOffer,
      { sleep: 600 },
      { screenshot: path.join(out, "01-offer-1440-light.png") },
      ...theme(true),
      { sleep: 400 },
      { screenshot: path.join(out, "02-offer-1440-dark.png") },
      { click: `[data-testid=primary-offer] [data-testid=proposal-create]` },
      waitFor(`${offer}?.querySelector('[data-testid=proposal-card]')?.getAttribute('data-state') === 'created'`),
      { sleep: 800 },
      offerView("created"),
      { screenshot: path.join(out, "03-created-1440-dark.png") },
      menuOf("chief"),
      { waitFor: "[data-testid=row-action-primary]" },
      json("menu-word-after", "return document.querySelector('[data-testid=row-action-primary]')?.textContent ?? null;"),
      { click: "[data-testid=row-action-primary]" },
      waitFor(`!${starOf("chief")}`),
      { sleep: 2_000 },
      json("removed", `return { star: ${starOf("chief")} };`),
      // Scout: Make primary, then its offer at 390 and Not now.
      menuOf("scout"),
      { waitFor: "[data-testid=row-action-primary]" },
      { click: "[data-testid=row-action-primary]" },
      waitFor(starOf("scout")),
      { sleep: 1_000 },
      { viewport: [390, 844] },
      { goto: `${web}/bots/scout` },
      waitFor(`!!${offer}`),
      { sleep: 1_200 },
      offerView("scout-offer"),
      ...theme(true),
      toOffer,
      { sleep: 600 },
      { screenshot: path.join(out, "04-offer-390-dark.png") },
      ...theme(false),
      { sleep: 400 },
      { screenshot: path.join(out, "05-offer-390-light.png") },
      // Don't offer again waits in the card's ⋯: a 44 px target on a phone, as is its item.
      { click: `[data-testid=primary-offer] [data-testid=proposal-more]` },
      waitFor(`!!document.querySelector('[data-testid=proposal-dont-offer]')`, 5_000),
      { sleep: 300 },
      json(
        "scout-more",
        `const size = (el) => el ? (({ width, height }) => [Math.round(width), Math.round(height)])(el.getBoundingClientRect()) : null;
         const item = document.querySelector('[data-testid=proposal-dont-offer]');
         return { more: size(document.querySelector('[data-testid=primary-offer] [data-testid=proposal-more]')), item: size(item), label: item?.textContent ?? null };`,
      ),
      { screenshot: path.join(out, "05b-offer-menu-390-light.png") },
      { press: "Escape" },
      { sleep: 400 },
      { click: `[data-testid=primary-offer] [data-testid=proposal-not-now]` },
      waitFor(`!${offer}`),
      { sleep: 1_500 },
      json("not-now", `return { offer: !!${offer} };`),
      { goto: `${web}/bots/scout` },
      { waitFor: "[data-testid=chat-feed], [data-testid=chat-empty]" },
      { sleep: 3_000 },
      json("not-now-reload", `return { offer: !!${offer} };`),
      { viewport: [1440, 900] },
      { goto: `${web}/bots/scout` },
      { waitFor: "[data-testid=roster-row][data-slug=scout]" },
      { sleep: 1_500 },
      json("scout-star", `return { scout: ${starOf("scout")}, chief: ${starOf("chief")} };`),
      ...theme(false),
      { screenshot: path.join(out, "06-roster-star-1440-light.png") },
    ],
    "first",
  );
  check("a Bot that isn't primary shows no offer and no star", JSON.stringify(first.get("before")) === JSON.stringify({ offer: false, star: false }), first.get("before"));
  check("its row menu says Make primary", first.get("menu-word") === "Make primary", first.get("menu-word"));
  check("Make primary stars it by its name, and only it", JSON.stringify(first.get("star")) === JSON.stringify({ chief: true, scout: false }), first.get("star"));
  type Offer = { bubble: string | null; state: string | null; title: string | null; when: string | null; perDay: string | null; summary: string | null; promptFolded: boolean; prompt: string | null; notNow: boolean; bubbleButtons: number; more: boolean; dontOfferShown: boolean; last: string | null };
  const shown = first.get("offer") as Offer | null;
  check("its home chat shows OpenBots' offer bubble", shown?.bubble === PRIMARY_OFFER_COPY.bubble, shown?.bubble);
  check("…with the Look ahead routine card: weekdays at 8:30 AM, what it does in one plain line, no runs line", shown?.state === "ready" && shown.title === "Look ahead" && shown.when === "WhenWeekdays at 8:30 AM" && shown.perDay === null && shown.summary?.startsWith("Looks over your day") === true && shown.notNow, shown);
  check("…whose prompt, folded behind its disclosure, looks ahead and answers NO_REPLY on a quiet day", shown?.promptFolded === true && /^Look ahead at my day\./.test(shown?.prompt ?? "") && (shown?.prompt ?? "").includes("reply with just NO_REPLY") && (shown?.prompt ?? "").includes("Your teammates: Scout."), shown?.prompt);
  check("…after the chat's rows", shown?.last === "offer:look-ahead", shown?.last);
  check("…one way out on the card, Not now: no × on the bubble, Don't offer again only in the card's ⋯", shown?.notNow === true && shown.bubbleButtons === 0 && shown.more && !shown.dontOfferShown, shown);
  check("Create routine: the card says it was created", (first.get("created") as Offer | null)?.state === "created", first.get("created"));
  check("the menu then says Remove as primary", first.get("menu-word-after") === "Remove as primary", first.get("menu-word-after"));
  check("Remove as primary takes the star away", (first.get("removed") as { star?: boolean } | null)?.star === false, first.get("removed"));
  const scoutOffer = first.get("scout-offer") as Offer | null;
  // Teammates by name alone (a handoff's "to" takes a name; the id only beside a shared name: bot-kit bots/primary.ts teamLine).
  check("a second Bot made primary offers Look ahead too (390)", scoutOffer?.state === "ready" && scoutOffer.title === "Look ahead" && (scoutOffer.prompt ?? "").includes("Your teammates: Chief of Staff."), scoutOffer);
  const more = first.get("scout-more") as { more: [number, number] | null; item: [number, number] | null; label: string | null } | null;
  check("on a phone, ⋯ opens Don't offer again; both are 44 px targets", more?.label === "Don't offer again" && (more.more?.every((side) => side >= 44) ?? false) && (more.item?.[1] ?? 0) >= 44, more);
  check("Not now hides the offer", (first.get("not-now") as { offer?: boolean } | null)?.offer === false, first.get("not-now"));
  check("…and it doesn't come back after a reload", (first.get("not-now-reload") as { offer?: boolean } | null)?.offer === false, first.get("not-now-reload"));
  check("the star sits on the second Bot alone", JSON.stringify(first.get("scout-star")) === JSON.stringify({ scout: true, chief: false }), first.get("scout-star"));

  const tasks = await withT3Script(t3(), (client) => client.listScheduledTasks);
  const lookAhead = tasks.filter((task) => task.title === "Look ahead");
  const expected = serverScheduleFor({ kind: "daily", time: "08:30", weekdays: [1, 2, 3, 4, 5] }, OWNER_ZONE, serverZone, Date.now());
  const made = lookAhead[0];
  check("Create routine made one T3 scheduled task, in the home chat", lookAhead.length === 1 && made?.threadId === homes.get("chief"), lookAhead.map((task) => ({ threadId: task.threadId, title: task.title })));
  check(
    `…at 8:30 AM New York on weekdays, on the server's clock (${expected?.timeOfDay} ${serverZone})`,
    made?.schedule.type === "daily" && made.schedule.timeOfDay === expected?.timeOfDay && JSON.stringify(made.schedule.weekdays ?? null) === JSON.stringify(expected?.weekdays ?? null),
    { schedule: made?.schedule, expected },
  );
  check("…with the look-ahead prompt", (made?.prompt ?? "").startsWith("Look ahead at my day.") && (made?.prompt ?? "").includes("NO_REPLY"), made?.prompt);
  const clock = await control.routineClock();
  const entry = clock.ok && made ? clock.value.routines[made.id] : undefined;
  check("the launcher keeps it on the owner's clock, with the offer's card as its source", entry?.timeZone === OWNER_ZONE && entry.source === lookAheadSource("chief") && entry.botId === "chief", entry);
  check("Remove as primary turned it off (not deleted)", made !== undefined && made.enabled === false, made?.enabled);
  check("zero model turns: T3 has no message in either chat", (await turnsIn("chief")) === 0 && (await turnsIn("scout")) === 0, { chief: await turnsIn("chief"), scout: await turnsIn("scout") });
  const chiefState = await stateOf("chief");
  const scoutState = await stateOf("scout");
  check("BotState: the star moved to the second Bot", chiefState?.primary === false && scoutState?.primary === true, { chief: chiefState?.primary, scout: scoutState?.primary });
  check("BotState: Not now is in the second Bot's offer ledger", JSON.stringify(scoutState?.offers?.map((mark) => [mark.offer, mark.outcome])) === JSON.stringify([["look-ahead", "not-now"]]), scoutState?.offers);
  const again = await control.claimProposal(lookAheadSource("chief"));
  check("the offer can't make a second routine (the launcher answers created)", !again.ok && again.code === "created" && again.reason === made?.id, again);

  // ---- 2. Star the first Bot again: the star moves back, the offer comes back; Create turns the same routine on
  const second = await browse(
    [
      { goto: `${web}/bots/chief` },
      { waitFor: "[data-testid=roster-row][data-slug=chief]" },
      { sleep: 1_500 },
      menuOf("chief"),
      { waitFor: "[data-testid=row-action-primary]" },
      { click: "[data-testid=row-action-primary]" },
      waitFor(`${starOf("chief")} && !${starOf("scout")}`),
      waitFor(`!!${offer}`),
      { sleep: 2_500 },
      json("back", `return { chief: ${starOf("chief")}, scout: ${starOf("scout")}, offer: !!${offer} };`),
      offerView("again"),
      ...theme(true),
      toOffer,
      { sleep: 400 },
      { screenshot: path.join(out, "07-offer-again-1440-dark.png") },
      { click: `[data-testid=primary-offer] [data-testid=proposal-create]` },
      waitFor(`${offer}?.querySelector('[data-testid=proposal-card]')?.getAttribute('data-state') === 'created'`),
      { sleep: 1_000 },
      offerView("again-created"),
    ],
    "second",
  );
  check("starring the first Bot again moves the star back and offers Look ahead again", JSON.stringify(second.get("back")) === JSON.stringify({ chief: true, scout: false, offer: true }), second.get("back"));
  check("…ready to turn on", (second.get("again") as Offer | null)?.state === "ready" && (second.get("again") as Offer | null)?.title === "Look ahead", second.get("again"));
  check("Create then says it's on", (second.get("again-created") as Offer | null)?.state === "created", second.get("again-created"));
  const after = (await withT3Script(t3(), (client) => client.listScheduledTasks)).filter((task) => task.title === "Look ahead");
  check("…the same routine is on again, and no second task was made", after.length === 1 && after[0]?.id === made?.id && after[0]?.enabled === true, after.map((task) => ({ id: task.id, enabled: task.enabled })));
  check("BotState: one primary Bot", (await stateOf("chief"))?.primary === true && (await stateOf("scout"))?.primary === false);
  check("zero model turns still", (await turnsIn("chief")) === 0 && (await turnsIn("scout")) === 0);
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
