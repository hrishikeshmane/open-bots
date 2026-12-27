#!/usr/bin/env node
// The decisions dock and the folded turn (docs/design/simplify-v04.md changes 5 and 6) end to end on
// a PRIVATE throwaway server (this checkout's launcher, a scratch state dir, its own ports; the shared
// :4773/:4779/:5174 and the user's 3773/3774 are never touched) with the fake agent (no model call),
// in headless Chrome against the web app the launcher serves from this checkout's PRODUCTION build
// (`node scripts/ws.mjs build @open-bots/bot-web` first) on --web-port.
//
// Three Bots: Research Scout waits on a file edit (memory-edit), Chief of Staff on a handoff AND an
// approval (two decisions in one chat), Inbox Triage has finished a turn with many tool steps. The
// binding invariants (docs/build/v04-plan.md §5, simplify §6), each an explicit check at 1440 and 390:
//   I1 every pending approval shows its target, Deny and Allow once without scrolling (both cards of
//      a stack too, once in front or expanded);
//   I2 Deny is never in "⋯";
//   I3 Enter never means Always allow (nothing in the dock takes the focus, Enter in the composer
//      answers nothing, Enter on "⋯" opens a menu and answers nothing);
//   I4 Always allow names its exact scope in its label;
//   I5 the "Asks first" line stays one glance away (in the panel, not the header: its foot,
//      `details-safety`, or the Advanced tab's Permissions row `advanced-permissions`, at Ask
//      every time; opened beside a waiting decision, which stays in view at 1440);
//   I6 decisions are never folded or auto-dismissed (out of the feed, in the dock, still there after
//      the feed scrolls and time passes; gone only once answered);
// and change 5's other promises (the composer stays usable, several stack with 1/N) and change 6's
// (a finished turn is one "Worked for" line; "Allowed once" and your answer fold, a deny never;
// consecutive steps get T3's one summary line). Shots at 1440 and 390, dark and light.
//
//   node scripts/qa/dock-e2e.ts [--web-port 5361 --t3-port 4961 --control-port 4962] --out /tmp/v04-m5a-shots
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
import { PERMISSION_LEVEL_COPY } from "../../packages/bot-kit/src/permissions/index.ts";
import type { HandoffRecord } from "../../packages/bot-kit/src/handoffs/record.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import { removeState } from "./removeState.mjs";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const { values } = parseArgs({
  options: {
    "web-port": { type: "string", default: "5361" },
    "t3-port": { type: "string", default: "4961" },
    "control-port": { type: "string", default: "4962" },
    out: { type: "string", default: path.join(os.tmpdir(), "v04-m5a-shots") },
    keep: { type: "boolean", default: false },
  },
});
for (const port of [values["web-port"], values["t3-port"], values["control-port"]]) {
  if (["3773", "3774", "4773", "4779", "5174"].includes(port!)) throw new Error(`port ${port} is not this run's (3773/3774 are the user's own; 4773/4779/5174 the shared stack)`);
}
if (!fs.existsSync(path.join(repo, "apps/bot-web/dist/index.html"))) throw new Error("build the web app first: node scripts/ws.mjs build @open-bots/bot-web");

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "dock-e2e-state-"));
const env = { ...process.env, OPEN_BOTS_DEV: "1", OPEN_BOTS_DEV_DIR: scratch, OPEN_BOTS_SERVER_PORT: values["t3-port"]!, OPEN_BOTS_CONTROL_PORT: values["control-port"]!, OPEN_BOTS_DEV_FAKE_RULE_OFFERS: "1" };
const openbots = (...args: Array<string>) => execFileSync(process.execPath, [path.join(repo, "apps/openbots/bin/openbots.mjs"), "--dev", ...args], { encoding: "utf8", env, maxBuffer: 16 * 1024 * 1024 });
const say = (text: string) => process.stdout.write(`${text}\n`);
const checks: Array<{ readonly name: string; readonly ok: boolean }> = [];
const check = (name: string, ok: boolean, detail?: unknown) => {
  checks.push({ name, ok });
  say(`${ok ? "ok  " : "FAIL"} ${name}${ok || detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`);
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const FAKE = { instanceId: "fake", model: "default" };
const CHIEF = "chief";
const INBOX = "inbox";
const SCOUT = "scout";
const OFFICE = "office";
const waveShots = "/tmp/wave3-shots";
fs.mkdirSync(waveShots, { recursive: true });
const out = path.resolve(values.out!);
const shotsDir = path.join(out, "dock");
fs.mkdirSync(shotsDir, { recursive: true });

// ---- page functions (plain JS: serialized with toString and run in the page) ------------------

/** A toast on screen (T3's: top-right, a phone across the top) against the dock, the composer and the chat header's controls (the title and the panel toggle). */
function toastPlacement() {
  const box = (element: Element | null) => (element ? element.getBoundingClientRect() : null);
  const overlaps = (a: DOMRect | null, b: DOMRect | null) => a !== null && b !== null && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top);
  const round = (r: { left: number; top: number; right: number; bottom: number } | null): [left: number, top: number, right: number, bottom: number] | null => (r ? [Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)] : null);
  const toast = box(document.querySelector("[data-slot=toast-viewport] > [data-position]"));
  const dock = box(document.querySelector("[data-testid=decision-dock]"));
  const composer = box(document.querySelector("[data-testid=composer]"));
  // The header's controls: on a desktop the Bot's pill (it toggles the panel) and its chats ⌄, on a
  // phone the floating Back, title and panel toggle.
  const visible = (element: Element) => element.checkVisibility() && element.getBoundingClientRect().width > 1;
  const controls = [...document.querySelectorAll("[data-testid=chat-title], [data-testid=chat-pill-toggle], [data-testid=details-toggle], [data-testid=chat-back]")].filter(visible).map((element) => element.getBoundingClientRect());
  const pill = controls.length === 0 ? null : { left: Math.min(...controls.map((r) => r.left)), top: Math.min(...controls.map((r) => r.top)), right: Math.max(...controls.map((r) => r.right)), bottom: Math.max(...controls.map((r) => r.bottom)) };
  return {
    text: document.querySelector("[data-slot=toast-viewport] [data-slot=toast-title]")?.textContent ?? null,
    toast: round(toast),
    width: innerWidth,
    overDock: overlaps(toast, dock),
    overComposer: overlaps(toast, composer),
    overPill: controls.some((control) => overlaps(toast, control)),
    pill: round(pill),
  };
}

/** What the checks read about the dock, the feed and the composer. */
function dockState() {
  const q = <E extends HTMLElement>(selector: string) => document.querySelector<E>(selector);
  const all = (selector: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>(selector)];
  const vis = (element: Element | null | undefined): element is Element => !!element && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().width > 1 && element.getBoundingClientRect().height > 1;
  // In view: inside the viewport and below the phone header's solid part (it floats over the chat).
  const phoneHeader = q("[data-testid=chat-phone-header]");
  const top = phoneHeader ? phoneHeader.getBoundingClientRect().bottom - 18 : 0;
  const inView = (element: Element | null) => {
    if (!vis(element)) return false;
    const box = element.getBoundingClientRect();
    return box.top >= top && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1;
  };
  const text = (element: HTMLElement | null) => (element?.innerText ?? element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const inMenu = (element: Element) => !!element.closest("[role=menu], [data-slot=menu-popup]");
  const buttons = (scope: ParentNode, selector: string) => all(selector, scope).map((element) => ({ text: text(element), visible: vis(element), inView: inView(element), inMenu: inMenu(element), disabled: element.matches(':disabled'), tone: element.getAttribute("data-tone") }));
  const dock = q("[data-testid=decision-dock]");
  const feed = q("[data-testid=chat-feed]");
  const input = q<HTMLTextAreaElement>("[data-testid=composer-input]");
  return {
    path: location.pathname,
    // The composer and the docked card against the viewport (QA MVP: Stop's 44px hit area, an unpositioned
    // ::after, pushed the composer 160px wide and the page to 537 at 390). Measured on the composer itself:
    // the app shell's overflow-x-clip keeps the page's own width at the viewport's whatever is inside.
    width: (() => {
      const composer = q("[data-testid=composer]");
      const box = composer?.getBoundingClientRect() ?? null;
      const dockBox = dock?.getBoundingClientRect() ?? null;
      return {
        inner: innerWidth,
        composerRight: box === null ? null : Math.round(box.right),
        composerOverflow: composer === null ? null : composer.scrollWidth - composer.clientWidth,
        dockRight: dockBox === null ? null : Math.round(dockBox.right),
        cardsRight: all("[data-testid=decision-dock] [data-dock-item]").reduce((most, item) => Math.max(most, Math.round(item.getBoundingClientRect().right)), 0),
      };
    })(),
    dock: dock ? { count: Number(dock.getAttribute("data-count")), inView: inView(dock) } : null,
    cards: all("[data-testid=decision-dock] [data-dock-item]").map((item) => {
      const target = item.querySelector<HTMLElement>("[data-testid=approval-target]");
      return {
        kind: item.getAttribute("data-dock-item"),
        key: item.getAttribute("data-row-key"),
        front: !!item.closest("[data-composer-banner-drawer]"),
        visible: vis(item),
        target: target ? { text: text(target), inView: inView(target) } : null,
        deny: buttons(item, "[data-decision=decline], [data-action=decline]"),
        allow: buttons(item, "[data-decision=accept], [data-action=send]"),
        always: buttons(item, "[data-decision=always], [data-action=always]"),
        more: buttons(item, "[data-testid=approval-more], [data-testid=handoff-more]"),
        count: text(item.querySelector("[data-testid=dock-count]")) || null,
        // Its number as written (only the front card mounts).
        countText: item.querySelector("[data-testid=dock-count]")?.textContent?.trim() ?? null,
        // A question: its header row and Answer (or, for one tap, its first option) in view.
        question: item.querySelector("[data-testid=question-card]") ? { header: inView(item.querySelector("[data-pending-user-input-toggle]")), answer: inView(item.querySelector("[data-testid=question-submit]") ?? item.querySelector("[data-testid=question-option]")) } : null,
        title: text(item.querySelector("[data-testid=handoff-title]")) || null,
      };
    }),
    // The rest are said in words above the one card (research 29 WP4: T3 deleted the peeking stack).
    also: vis(q("[data-testid=dock-also-waiting]")) ? text(q("[data-testid=dock-also-waiting-text]")) : null,
    alsoShow: vis(q("[data-testid=dock-also-waiting-show]")) ? { inView: inView(q("[data-testid=dock-also-waiting-show]")), height: Math.round(q("[data-testid=dock-also-waiting]")!.getBoundingClientRect().height) } : null,
    stackParts: all("[data-slot=composer-banner-peek], [data-composer-banner-stack-expanded-items]").length,
    // Decisions never sit (or fold) in the feed while they wait.
    feedDecisions: feed ? all("[data-testid=approval-card], [data-testid=question-card], [data-testid=draft-card], [data-testid=secret-card]", feed).length + all("[data-testid=handoff-card]", feed).filter((card) => card.querySelector("[data-action=send]")).length : null,
    composer: input ? { disabled: input.disabled === true || input.getAttribute("aria-disabled") === "true", focused: document.activeElement === input, value: input.value ?? input.textContent ?? "", placeholder: input.getAttribute("placeholder"), hint: text(q("[data-testid=composer-redirect-hint]")) || null } : null,
    focusInDock: !!dock && dock.contains(document.activeElement),
    firstTab: (() => {
      const first = dock?.querySelector("button[data-decision]:not(:disabled), button[data-action]:not(:disabled)");
      return first ? first.getAttribute("data-decision") ?? first.getAttribute("data-action") ?? first.getAttribute("data-testid") ?? first.getAttribute("aria-label") : null;
    })(),
    // The panel foot's line (G2): in the viewport (the header-aware inView is for what sits under it).
    safety: all("[data-testid=details-safety], [data-testid=advanced-permissions]").filter(vis).map((element) => ({ text: text(element), permissions: element.dataset.testid === "advanced-permissions", asksFirst: element.hasAttribute("data-asks-first"), inView: element.getBoundingClientRect().top >= 0 && element.getBoundingClientRect().bottom <= innerHeight })),
    // G2: no shield left in a Bot chat's header (raw chats keep theirs).
    headerShield: all("[data-testid=chat-header] [data-testid=chat-access], [data-testid=chat-phone-header] [data-testid=chat-access]").length,
    worked: all("[data-testid=worked-toggle]").filter(vis).map((element) => ({ text: text(element), expanded: element.getAttribute("aria-expanded") })),
    outcomes: feed ? all("[data-row=outcome]", feed).filter(vis).map(text) : [],
    // Every line in the feed that says a Deny, folded or not: the outcome row, the fold line, a step.
    declines: feed ? all("[data-row=outcome], [data-testid=worked-toggle], [data-testid=step-list] [data-status]", feed).filter(vis).map((element) => ({ text: text(element), inView: inView(element) })).filter((line) => /\b(Denied|Declined)\b/.test(line.text)) : [],
    chips: feed ? all("[data-testid=event-chip]", feed).filter(vis).map(text) : [],
    stepGroups: all("[data-testid=step-group]").filter(vis).map(text),
    stepRows: all("[data-testid=step-list] [data-status]").filter(vis).length,
    failedSteps: all("[data-testid=step-list] [data-status=fail]").filter(vis).length,
    menu: all("[role=menu] [role=menuitem]").filter(vis).map((element) => ({
      decision: element.getAttribute("data-decision") ?? element.getAttribute("data-action"),
      label: text(element.querySelector("[data-testid=always-allow-label]")) || text(element),
      title: element.getAttribute("title"),
      highlighted: element.hasAttribute("data-highlighted"),
    })),
  };
}

/** The batch cards in the dock (research 25 §5 #8): rows, their targets and results, the two buttons. */
function batchState() {
  const all = (selector: string, scope: ParentNode = document) => [...scope.querySelectorAll<HTMLElement>(selector)];
  const vis = (element: Element | null | undefined): element is Element => !!element && element.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && element.getBoundingClientRect().width > 1 && element.getBoundingClientRect().height > 1;
  const phoneHeader = document.querySelector("[data-testid=chat-phone-header]");
  const top = phoneHeader ? phoneHeader.getBoundingClientRect().bottom - 18 : 0;
  const inView = (element: Element | null) => {
    if (!vis(element)) return false;
    const box = element.getBoundingClientRect();
    return box.top >= top && box.bottom <= innerHeight + 1 && box.left >= 0 && box.right <= innerWidth + 1;
  };
  const text = (element: HTMLElement | null) => (element?.innerText ?? element?.textContent ?? "").replace(/\s+/g, " ").trim();
  const button = (element: HTMLElement | null) => (element ? { text: text(element), inView: inView(element), inMenu: !!element.closest("[role=menu], [data-slot=menu-popup]"), disabled: element.matches(":disabled") } : null);
  const dock = document.querySelector("[data-testid=decision-dock]");
  const feed = document.querySelector("[data-testid=chat-feed]");
  return {
    dock: dock ? { count: Number(dock.getAttribute("data-count")), cards: Number(dock.getAttribute("data-cards")) } : null,
    cards: all("[data-testid=decision-dock] [data-testid=batch-card]").map((card) => ({
      count: Number(card.getAttribute("data-batch-count")),
      phase: card.getAttribute("data-phase"),
      front: !!card.closest("[data-composer-banner-drawer]"),
      title: text(card.querySelector("[id]")),
      plan: text(card.querySelector("[data-testid=batch-plan]")) || null,
      summary: text(card.querySelector("[data-testid=batch-summary]")) || null,
      deny: button(card.querySelector("[data-testid=batch-deny-all]")),
      allow: button(card.querySelector("[data-testid=batch-allow-all]")),
      done: button(card.querySelector("[data-testid=batch-done]")),
      rows: all("[data-testid=batch-row]", card).map((row) => ({
        requestId: row.getAttribute("data-request-id"),
        included: row.getAttribute("data-included"),
        result: row.getAttribute("data-result"),
        resultText: text(row.querySelector("[data-testid=batch-row-result]")),
        target: text(row.querySelector("[data-testid=batch-row-target]")),
        targetInView: inView(row.querySelector("[data-testid=batch-row-target]")),
        flags: text(row.querySelector("[data-testid=batch-row-flags]")) || null,
      })),
    })),
    singles: all("[data-testid=decision-dock] [data-dock-item]").filter((item) => item.getAttribute("data-dock-item") !== "batch").length,
    also: text(document.querySelector("[data-testid=decision-dock] [data-testid=dock-also-waiting-text]")) || null,
    feedDecisions: feed ? all("[data-testid=approval-card], [data-testid=draft-card], [data-testid=batch-card]", feed).length : null,
    focusInDock: !!dock && dock.contains(document.activeElement),
    safety: all("[data-testid=details-safety], [data-testid=advanced-permissions]").filter(vis).map((element) => ({ text: text(element), permissions: element.dataset.testid === "advanced-permissions", asksFirst: element.hasAttribute("data-asks-first"), inView: element.getBoundingClientRect().top >= 0 && element.getBoundingClientRect().bottom <= innerHeight })),
    // G2: no shield left in a Bot chat's header (raw chats keep theirs).
    headerShield: all("[data-testid=chat-header] [data-testid=chat-access], [data-testid=chat-phone-header] [data-testid=chat-access]").length,
    width: { inner: innerWidth, dockRight: dock ? Math.round(dock.getBoundingClientRect().right) : null },
  };
}

// ---- the run --------------------------------------------------------------------------------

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
  // The decisions under test wait for the owner: Settings › Permissions "Ask every time". The default
  // ("Ask for important things") lets an edit in the Bot's own folder run without a card.
  const level = await control.permissions.setDefault("ask");
  if (!level.ok) throw new Error(`permissions: ${level.error}`);

  const homes: Record<string, string> = {};
  for (const [slug, name, color, description] of [
    [CHIEF, "Chief of Staff", "#7c6cf2", "Keeps the week in order."],
    [INBOX, "Inbox Triage", "#0f9d8a", "Sorts mail so you don't have to."],
    [SCOUT, "Research Scout", "#e8590c", "Finds what you need to know."],
    [OFFICE, "Office Manager", "#2f80ed", "Keeps notes and replies moving."],
  ] as const) {
    const workspaceRoot = path.join(listing.value.root, slug);
    await control.createBotFolder(slug);
    const spec = { specVersion: 1, id: slug, version: "1.0.0", name, description, avatar: { shape: "squircle", color }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "open-bots qa dock" } };
    const botJson = `${JSON.stringify(spec, null, 2)}\n`;
    const projectId = await withT3Script(t3(), (client) => client.ensureProject({ workspaceRoot, title: name }));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "bot.json", botJson));
    await withT3Script(t3(), (client) => client.writeFile(workspaceRoot, "MEMORY.md", "# Memory\n"));
    const threadId = await withT3Script(t3(), (client) => client.launchThread({ projectId, title: name, model: FAKE, runtimeMode: "approval-required" }));
    await withT3Script(t3(), (client) => client.pinThread(threadId));
    const state = { ...(botStateJson(adoptBotState({ slug, environmentId, projectId, workspaceRoot, homeThreadId: threadId, spec: spec as never, model: FAKE, now: new Date().toISOString() })) as Record<string, unknown>), generated: { "bot.json": integrityOf(botJson) } };
    const saved = await control.putBotState(slug, state as never, { create: true });
    if (!saved.ok) throw new Error(`BotState ${slug}: ${saved.error}`);
    homes[slug] = threadId;
  }
  await control.ensureBotsProvider();
  const handoffSettings = path.join(scratch, "control", "handoffs", "settings.json");
  for (let tries = 0; tries < 60 && !fs.existsSync(handoffSettings); tries += 1) await sleep(500);
  check("four Bots on the private server, and its handoff worker runs", fs.existsSync(handoffSettings));

  const idle = async (slug: string, ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const view = await withT3Script(t3(), (client) => client.thread(homes[slug]!));
      if (!view.running) return view;
      if (Date.now() > deadline) throw new Error(`${slug} not idle after ${ms} ms`);
      await sleep(300);
    }
  };
  const ownerSend = async (slug: string, text: string) => {
    await idle(slug);
    await withT3Script(t3(), (client) => client.send(homes[slug]!, text));
    await sleep(400);
    await idle(slug);
  };
  const waitRecord = async (slug: string, find: (record: HandoffRecord) => boolean, ms = 60_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const list = await control.handoffs.list(slug);
      const found = (list.ok ? list.value.records : []).find(find);
      if (found) return found;
      if (Date.now() > deadline) return null;
      await sleep(400);
    }
  };
  const pendingCard = async (slug: string, ms = 30_000) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(homes[slug]!));
      const card = chat.pending.approvals.find((approval) => approval.live);
      if (card) return card;
      if (Date.now() > deadline) return null;
      await sleep(300);
    }
  };

  await ownerSend(INBOX, "/script tools");
  await ownerSend(CHIEF, "/script handoff inbox");
  const r1 = await waitRecord(CHIEF, (record) => record.source.botId === CHIEF && record.state === "awaiting-owner");
  check("Chief's handoff to Inbox Triage waits for the owner", r1 !== null, r1);
  await withT3Script(t3(), (client) => client.send(homes[CHIEF]!, "/approve publish the notes"));
  check("…and an approval waits in the same chat: two decisions", (await pendingCard(CHIEF)) !== null);
  const onlyQuestion = process.env.DOCK_E2E_ONLY === "question";
  if (!onlyQuestion) {
    await withT3Script(t3(), (client) => client.send(homes[SCOUT]!, "/script memory-edit"));
    check("Research Scout waits on a file edit", (await pendingCard(SCOUT)) !== null);
  }

  const web = `http://127.0.0.1:${values["web-port"]}`;
  type Step = Record<string, unknown>;
  type Report = { readonly evals?: ReadonlyArray<unknown>; readonly error?: string; readonly pageErrors?: ReadonlyArray<string> };
  const json = (label: string, body: string): Step => ({ eval: `JSON.stringify({ label: ${JSON.stringify(label)}, value: (() => { ${body} })() })` });
  const state = (label: string) => json(label, `return (${dockState.toString()})();`);
  // A toast over a docked approval (the owner, 2026-10-20: toasts sat on the dock and the composer):
  // a long press on a message, Copy, and the toast it shows, measured and shot.
  const toastOverDock = (size: string): ReadonlyArray<Step> => [
    { touch: true },
    { tap: "[data-testid=chat-feed] [data-hold]", holdMs: 700 },
    waitUntil("document.querySelector('[data-testid=sheet-message-copy]')", 5_000),
    { sleep: 500 },
    { tap: "[data-testid=sheet-message-copy]" },
    waitUntil("document.querySelector('[data-slot=toast-viewport] > [data-position]') && !document.querySelector('[data-testid=message-sheet]')", 8_000),
    { sleep: 700 },
    json(`toast-${size}`, `return (${toastPlacement.toString()})();`),
    ...shots(`01b-toast-over-dock-${size}`),
  ];
  const waitUntil = (expression: string, ms = 20_000): Step => ({
    eval: `new Promise((resolve) => { const started = Date.now(); const tick = () => { let ok = false; try { ok = Boolean(${expression}); } catch {} if (ok || Date.now() - started > ${ms}) resolve('noop'); else setTimeout(tick, 200); }; tick(); })`,
  });
  const dark: ReadonlyArray<Step> = [{ dark: true }, { eval: "document.documentElement.classList.toggle('dark', true), 'noop'" }];
  const light: ReadonlyArray<Step> = [{ dark: false }, { eval: "document.documentElement.classList.toggle('dark', false), 'noop'" }];
  const shots = (name: string): ReadonlyArray<Step> => [...dark, { sleep: 450 }, { screenshot: path.join(shotsDir, `${name}-dark.png`) }, ...light, { sleep: 450 }, { screenshot: path.join(shotsDir, `${name}-light.png`) }, ...dark];
  const settle = (selector: string, ms = 1_500): ReadonlyArray<Step> => [{ waitFor: selector }, ...dark, { sleep: ms }];
  const questionStep = (step: number) => `document.querySelector('[data-testid=decision-dock] [data-testid=question-card]')?.dataset.step === '${step}'`;
  const dockOf = (count: number) => `document.querySelector('[data-testid=decision-dock]')?.getAttribute('data-count') === '${count}'`;
  const press = (key: string): Step => ({ eval: `(() => { const target = document.activeElement ?? document.body; for (const type of ['keydown', 'keypress', 'keyup']) target.dispatchEvent(new KeyboardEvent(type, { key: ${JSON.stringify(key)}, code: ${JSON.stringify(key)}, bubbles: true, cancelable: true })); return 'noop'; })()` });
  // I5: the safety line is in the panel (`details-safety`, or the Advanced tab's `advanced-permissions` row), not a header
  // shield. Open the panel beside the waiting decision (a column at 1440, the sheet on a phone), read the
  // state, shoot, and close it again so the rest of the run sees the chat at rest.
  const withPanel = (label: string, phone: boolean, read: (label: string) => Step, shot: string): ReadonlyArray<Step> => [
    // The phone header's pill opens the panel sheet (it has no separate toggle).
    phone ? { tap: "[data-testid=chat-phone-header] [data-testid=chat-pill-toggle]" } : { click: "[data-testid=chat-pill-toggle]" },
    // The Bot panel names the level on its Advanced tab's Permissions row (shell design §4).
    waitUntil("document.querySelector('[data-testid=bot-panel-tab-advanced]')?.checkVisibility()", 10_000),
    // The sheet slides up first: tap the tab once it has settled.
    { sleep: 800 },
    phone ? { tap: "[data-testid=bot-panel-tab-advanced]" } : { click: "[data-testid=bot-panel-tab-advanced]" },
    waitUntil("document.querySelector('[data-testid=details-safety], [data-testid=advanced-permissions]')?.checkVisibility()", 10_000),
    { sleep: 700 },
    read(label),
    ...shots(shot),
    phone ? { tap: "[data-testid=details-drawer] [data-testid=sheet-done]" } : { click: "[data-testid=details-close]" },
    waitUntil("!document.querySelector('[data-testid=details-safety], [data-testid=advanced-permissions]')?.checkVisibility()", 10_000),
    { sleep: 500 },
  ];

  const browse = (label: string, steps: ReadonlyArray<Step>): Map<string, unknown> => {
    const link = /http:\/\/127\.0\.0\.1:\d+\/pair\?\S+/.exec(openbots("pair", "--web-port", values["web-port"]!))?.[0];
    if (!link) throw new Error("no pairing link");
    const file = path.join(scratch, `steps-${label}.json`);
    fs.writeFileSync(file, JSON.stringify([{ goto: link }, { waitFor: "[data-testid=app-shell]" }, { sleep: 1500 }, { viewport: [1440, 900] }, ...steps]), { mode: 0o600 });
    let report: Report;
    try {
      report = JSON.parse(execFileSync(process.execPath, [path.join(repo, "scripts/qa/browser.mjs"), "--steps", file, "--timeout", "60000", "--fine-pointer"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })) as Report;
    } catch (error) {
      const stdout = (error as { stdout?: string }).stdout;
      report = stdout ? (JSON.parse(stdout) as Report) : { error: String(error) };
    }
    check(`${label}: the browser run finished with no page errors`, !report.error && (report.pageErrors ?? []).length === 0, report.error ?? report.pageErrors);
    const seen = new Map<string, unknown>();
    for (const value of report.evals ?? []) {
      if (typeof value !== "string" || !value.startsWith('{"label"')) continue;
      const parsed = JSON.parse(value) as { label: string; value: unknown };
      seen.set(parsed.label, parsed.value);
    }
    fs.writeFileSync(path.join(shotsDir, `seen-${label}.json`), JSON.stringify(Object.fromEntries(seen), null, 2));
    return seen;
  };
  type State = ReturnType<typeof dockState>;
  // The panel says the Bot asks first: the safety line ("Asks first · …", `data-asks-first`), or the
  // Advanced tab's Permissions row (`advanced-permissions`) naming this run's level, Ask every time.
  const asksFirstRow = (row: State["safety"][number]) =>
    row.permissions ? row.text.includes(PERMISSION_LEVEL_COPY.ask.line) : row.text.startsWith("Asks first") && row.asksFirst;
  type Card = State["cards"][number];

  if (!onlyQuestion) {
  // ---- at rest with decisions waiting: 1440, then 390 -------------------------------------------
  const scoutDock = `${dockOf(1)} && document.querySelector('[data-testid=decision-dock] [data-testid=approval-card]')`;
  const chiefDock = `${dockOf(2)}`;
  const show: Step = { click: "[data-testid=decision-dock] [data-testid=dock-also-waiting-show]" };
  const waiting = browse("waiting", [
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil(scoutDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("scout-1440"),
    ...shots("01-approval-docked-1440"),
    ...withPanel("scout-1440-panel", false, state, "01c-approval-docked-panel-1440"),
    ...toastOverDock("1440"),
    { touch: false },
    // Scrolled to the top: the decision can't scroll away.
    { eval: "document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 0 }), 'noop'" },
    { sleep: 600 },
    state("scout-1440-scrolled"),
    { sleep: 8_000 },
    state("scout-1440-later"),
    // I3: the composer keeps the focus; Enter there answers nothing.
    { eval: "document.querySelector('[data-testid=composer-input]')?.focus(), 'noop'" },
    { sleep: 200 },
    press("Enter"),
    { sleep: 1_200 },
    state("scout-1440-enter"),
    // The composer stays usable while a decision waits ("no, do X instead"): it takes text.
    { type: ["[data-testid=composer-input]", "no, do X instead"] },
    { sleep: 300 },
    state("scout-1440-typed"),
    { eval: "(() => { const input = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); return 'noop'; })()" },
    // "⋯" from the keyboard: Enter opens the menu and answers nothing. (A keyboard activation is a
    // click with detail 0 on the focused button: browser.mjs's press sends Enter without a key code.)
    { eval: "(() => { const more = document.querySelector('[data-testid=decision-dock] [data-testid=approval-more]'); more?.focus(); more?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); return 'noop'; })()" },
    { sleep: 600 },
    state("scout-1440-menu-key"),
    press("Escape"),
    { sleep: 400 },
    { click: "[data-testid=decision-dock] [data-testid=approval-more]" },
    { sleep: 600 },
    state("scout-1440-menu"),
    ...shots("02-approval-menu-1440"),
    press("Escape"),
    { sleep: 400 },
    { goto: `${web}/bots/${CHIEF}` },
    waitUntil(chiefDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("chief-1440"),
    json("chat-live", "return [...document.querySelectorAll('[data-testid=chat-view] > [aria-live=polite]')].map((element) => element.textContent);"),
    json("sr-labels", "return { show: document.querySelector('[data-testid=decision-dock] [data-testid=dock-also-waiting-show]')?.getAttribute('aria-label') ?? null, also: document.querySelector('[data-testid=decision-dock] [data-testid=dock-also-waiting-text]')?.textContent ?? null, live: document.querySelector('[data-testid=dock-announcement]')?.textContent ?? null };"),
    // No hover-expand (T3 removed it, #25401): a pointer over the dock changes nothing.
    { eval: "(() => { const dock = document.querySelector('[data-testid=decision-dock]'); for (const type of ['pointerover', 'pointerenter', 'mouseover', 'mouseenter']) dock?.dispatchEvent(new PointerEvent(type, { bubbles: type.endsWith('over'), pointerType: 'mouse' })); return 'noop'; })()" },
    { sleep: 500 },
    state("chief-1440-hover"),
    ...shots("03-two-decisions-1440"),
    show,
    { sleep: 700 },
    state("chief-1440-expanded"),
    ...shots("04-next-decision-shown-1440"),
    // The handoff's own "⋯": Always allow A → B. Opened from the keyboard, its one item is the
    // highlighted one; Enter on it does nothing (I3). Show again first: it brings the handoff back.
    show,
    { sleep: 700 },
    { sleep: 500 },
    { eval: "(() => { const more = document.querySelector('[data-testid=decision-dock] [data-testid=handoff-more]'); more?.focus(); more?.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 })); return 'noop'; })()" },
    { sleep: 600 },
    state("chief-1440-handoff-menu"),
    { eval: "document.querySelector('[data-testid=handoff-always]')?.focus(), 'noop'" },
    press("Enter"),
    { sleep: 2_000 },
    state("chief-1440-handoff-enter"),
    press("Escape"),
    { sleep: 400 },
    { viewport: [390, 844] },
    { touch: true },
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil(scoutDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("scout-390"),
    ...shots("05-approval-docked-390"),
    ...withPanel("scout-390-panel", true, state, "05c-approval-docked-panel-390"),
    ...toastOverDock("390"),
    // NIT 9: on a phone "View full request" is one 44px control under the target (research 29 #11: the target is a selectable block, not the button), no second one (QA v0.4 bug 5 wants the words shown).
    json("phone-link", "const link = document.querySelector('[data-testid=decision-dock] [data-testid=approval-view-request]'); return link ? (link.checkVisibility() && !link.closest('[data-testid=approval-target-toggle]')) : null;"),
    { tap: "[data-testid=decision-dock] [data-testid=approval-target-toggle]" },
    { sleep: 600 },
    json("phone-full", "return !!document.querySelector('[data-testid=decision-dock] [data-testid=approval-request]');"),
    { tap: "[data-testid=decision-dock] [data-testid=approval-target-toggle]" },
    { sleep: 400 },
    { tap: "[data-testid=decision-dock] [data-testid=approval-more]" },
    { sleep: 700 },
    state("scout-390-menu"),
    ...shots("06-approval-menu-390"),
    press("Escape"),
    { sleep: 400 },
    { goto: `${web}/bots/${CHIEF}` },
    waitUntil(chiefDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("chief-390"),
    ...shots("07-two-decisions-390"),
    { tap: "[data-testid=decision-dock] [data-testid=dock-also-waiting-show]" },
    { sleep: 800 },
    state("chief-390-expanded"),
    ...shots("08-next-decision-shown-390"),
    // A short phone (or the keyboard up): 390×500, collapsed and with the next card brought forward.
    { viewport: [390, 500] },
    { goto: `${web}/bots/${CHIEF}` },
    waitUntil(chiefDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("chief-500"),
    ...shots("15-two-decisions-390x500"),
    { tap: "[data-testid=decision-dock] [data-testid=dock-also-waiting-show]" },
    { sleep: 900 },
    state("chief-500-expanded"),
    ...shots("16-next-decision-390x500"),
    // The keyboard up: the composer focused with words in it, at 390×500 (the visual viewport a phone keeps).
    { tap: "[data-testid=composer-input]" },
    { type: ["[data-testid=composer-input]", "no, do X instead"] },
    { sleep: 600 },
    state("chief-500-keyboard"),
    ...shots("16b-keyboard-up-390x500"),
    { eval: "(() => { const input = document.querySelector('[data-testid=composer-input]'); const set = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set; set.call(input, ''); input.dispatchEvent(new Event('input', { bubbles: true })); input.blur(); return 'noop'; })()" },
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil(scoutDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    state("scout-500"),
    { touch: false },
    { reducedMotion: true },
    { sleep: 300 },
    json("reduced-motion", "const moving = [...document.querySelectorAll('[data-testid=decision-dock] *')].filter((element) => { const style = getComputedStyle(element); return (style.transitionProperty !== 'opacity' && style.transitionProperty !== 'all' && style.transitionDuration !== '0s') || (style.translate !== 'none' && style.translate !== '') ; }); return moving.length;"),
    { reducedMotion: false },
  ]);
  const w = (label: string) => (waiting.get(label) ?? null) as State | null;
  for (const size of ["1440", "390"]) {
    const placed = waiting.get(`toast-${size}`) as ReturnType<typeof toastPlacement> | undefined;
    const [left, top, right] = placed?.toast ?? [0, 0, 0];
    const inset = size === "1440" ? 32 : 16;
    check(
      `toasts (${size}): a toast over a docked approval sits at the top${size === "1440" ? " right" : ""}, under the chat header's title and toggle, clear of the dock and the composer`,
      placed !== undefined && placed.toast !== null && !placed.overDock && !placed.overComposer && !placed.overPill && Math.abs(placed.width - right - inset) <= 1 && (size === "1440" || Math.abs(left - inset) <= 1) && top >= (placed.pill?.[3] ?? 0),
      placed,
    );
  }
  const approvalIn = (value: State | null) => value?.cards.find((card) => card.kind === "approval") ?? null;
  const shown = (card: Card | null) => card !== null && card.target?.inView === true && card.deny.length === 1 && card.deny[0]!.inView && !card.deny[0]!.inMenu && !card.deny[0]!.disabled && card.allow.length === 1 && card.allow[0]!.inView && !card.allow[0]!.inMenu;
  for (const size of ["1440", "390"]) {
    const scout = w(`scout-${size}`);
    check(`I1 (${size}): the pending approval shows its target, Deny and Allow once without scrolling, in the dock`, scout?.dock?.count === 1 && shown(approvalIn(scout)), scout && { dock: scout.dock, card: approvalIn(scout) });
    check(`I6 (${size}): …and not in the feed`, scout?.feedDecisions === 0, scout?.feedDecisions);
    const scoutPanel = w(`scout-${size}-panel`);
    check(`I5 (${size}): no shield in the chat header; opened beside the waiting decision, the panel's foot says "Asks first"${size === "1440" ? " and the approval stays shown in the dock" : ""}`, scout?.headerShield === 0 && scoutPanel?.safety.length === 1 && asksFirstRow(scoutPanel.safety[0]!) && scoutPanel.safety[0]!.inView && (size !== "1440" || shown(approvalIn(scoutPanel))), scoutPanel && { shield: scout?.headerShield, safety: scoutPanel.safety, card: size === "1440" ? approvalIn(scoutPanel) : undefined });
    check(`I3 (${size}): nothing in the dock took the focus`, scout !== null && !scout.focusInDock, scout?.focusInDock);
    check(`I2 (${size}): Deny comes before Allow once in the tab order, Always allow is no button on the card`, scout?.firstTab === "decline" && approvalIn(scout)?.always.length === 0, scout && { first: scout.firstTab, always: approvalIn(scout)?.always });
    const chief = w(`chief-${size}`);
    const front = chief?.cards.find((card) => card.front) ?? null;
    const widths = [scout?.width, chief?.width, w(`chief-${size}-expanded`)?.width];
    check(
      `I7 (${size}): with decisions docked (Stop showing) the composer and the card stay inside the viewport, nothing spilling out of the composer`,
      widths.every((width) => width !== undefined && width.inner === Number(size) && width.composerRight !== null && width.composerRight <= width.inner && width.composerOverflow !== null && width.composerOverflow <= 1 && width.dockRight !== null && width.dockRight <= width.inner && width.cardsRight <= width.inner),
      widths,
    );
    check(`several (${size}): two decisions, ONE card in front with "1 of 2", the other named on the Also waiting line, no peek or stack (B6, WP4)`, chief?.dock?.count === 2 && chief.cards.length === 1 && front !== null && front.count === "1 of 2" && /^Also waiting: \S/.test(chief.also ?? "") && !/ and \d+ more$/.test(chief.also ?? "") && chief.alsoShow?.inView === true && chief.stackParts === 0, chief && { dock: chief.dock, cards: chief.cards.map((card) => [card.kind, card.front, card.count, card.countText]), also: chief.also, show: chief.alsoShow, stack: chief.stackParts });
    const shownNext = w(`chief-${size}-expanded`);
    check(`Show (${size}): the approval comes to the front, "2 of 2", and the line names the handoff`, shownNext?.cards.length === 1 && shownNext.cards[0]?.kind === "approval" && shownNext.also === "Also waiting: A handoff", shownNext && { cards: shownNext.cards.map((card) => [card.kind, card.count]), also: shownNext.also });
    check(`I2 (${size}): the handoff in front shows Send once and Don't send, both visible, Don't send not in "⋯"`, front?.kind === "handoff" && front.allow[0]?.inView === true && front.deny[0]?.inView === true && front.deny[0]?.inMenu === false && front.always.length === 0, front);
    const expanded = w(`chief-${size}-expanded`);
    check(`I1 (${size}): expanded, the approval behind it shows its target, Deny and Allow once without scrolling`, shown(approvalIn(expanded)), approvalIn(expanded));
    check(`I6 (${size}): neither decision is in the feed`, chief?.feedDecisions === 0, chief?.feedDecisions);
  }
  const short = w("chief-500");
  const shortFront = short?.cards.find((card) => card.front) ?? null;
  check("MUST 3 (390×500): the handoff in front keeps Send once and Don't send in view (its card scrolls, its actions don't)", shortFront?.kind === "handoff" && shortFront.allow[0]?.inView === true && shortFront.deny[0]?.inView === true, shortFront);
  check("MUST 3/I1 (390×500): the approval brought forward shows its target, Deny and Allow once in view", shown(approvalIn(w("chief-500-expanded"))) && approvalIn(w("chief-500-expanded"))!.front, approvalIn(w("chief-500-expanded")));
  check("MUST 3/I1 (390×500): a lone approval shows its target, Deny and Allow once in view", shown(approvalIn(w("scout-500"))), approvalIn(w("scout-500")));
  check("NIT 9 (390): one 'View full request' control on the phone (the 44px line under the target, ⋯ at its end); a tap on it opens the full request", waiting.get("phone-link") === false && waiting.get("phone-full") === true, { link: waiting.get("phone-link"), full: waiting.get("phone-full") });
  const unknown = approvalIn(w("chief-1440-expanded"));
  // v0.7 §0: Allow once is always the primary, and a card with no command line still names what it is
  // about: from v0.1.18 the server passes on the agent's own title for the step.
  check("v0.7: when the provider didn't share the command line, the card shows the agent's own words for it and Allow once stays the primary", unknown?.target?.text === "Fake action: publish the notes" && unknown?.allow[0]?.tone === "primary" && unknown.deny[0]?.tone === "secondary", unknown);
  const labels = waiting.get("sr-labels") as { show: string | null; also: string | null; live: string | null } | undefined;
  check("SHOULD 8: screen readers hear what Show brings ('Show next decision: …', the name the line shows)", labels?.show !== null && labels?.show !== undefined && labels.show === `Show next decision: ${(labels.also ?? "").replace(/^Also waiting: /, "")}`, labels);
  check("WP4 r1: a handoff in front, an approval behind: the hint says a send denies 1 of the 2 waiting", w("chief-1440")?.composer?.placeholder === "Deny 1 of 2 and redirect Chief of Staff…", w("chief-1440")?.composer);
  check("WP4 r1 (390×500): once words are typed, the line names the request a send denies", /^Sending denies \S/.test(w("chief-500-keyboard")?.composer?.hint ?? "") && w("chief-500-keyboard")?.composer?.hint !== "Sending denies the waiting request", w("chief-500-keyboard")?.composer);
  const hovered = w("chief-1440-hover");
  check("WP4: no hover-expand: a pointer over the dock still shows one card", hovered?.cards.length === 1 && hovered.stackParts === 0, hovered && { cards: hovered.cards.length, stack: hovered.stackParts });
  const keyboard = w("chief-500-keyboard");
  check("WP4 (390×500, keyboard up): the Also waiting line, its Show and the front card's actions stay in view while you type", keyboard?.composer?.focused === true && keyboard.alsoShow?.inView === true && (keyboard.alsoShow?.height ?? 99) <= 24 && (keyboard.cards[0]?.allow[0]?.inView ?? false) && (keyboard.cards[0]?.deny[0]?.inView ?? false), keyboard && { composer: keyboard.composer, show: keyboard.alsoShow, card: keyboard.cards[0] && { allow: keyboard.cards[0].allow, deny: keyboard.cards[0].deny } });
  // When the approval lands behind the handoff while the page is open, the region also names it
  // (bot-kit dockAnnouncement: "… Also waiting: Run a command"); which comes first is the server's timing.
  check("NIT 10: the dock's live region says what and the count ('Waiting on you: A handoff (1 of 2)')", /^Waiting on you: A handoff \(1 of 2\)(\. Also waiting: Run a command)?$/.test(labels?.live ?? ""), labels?.live);
  // The words ("Chief of Staff needs you: A handoff (1 of 2)") are spoken on a change only; opening
  // the chat is the announcer's silent baseline (research 29 #16; bot-kit nextChatAnnouncement's tests).
  check("NIT 10: the chat's live region is there and silent on open (one region, no role=status)", JSON.stringify(waiting.get("chat-live")) === JSON.stringify([""]), waiting.get("chat-live"));
  check("SHOULD 7: under reduced motion nothing in the dock slides (only fades)", waiting.get("reduced-motion") === 0, waiting.get("reduced-motion"));
  const scrolled = w("scout-1440-scrolled");
  check("I6: scrolled to the top of the chat, the decision is still in view", shown(approvalIn(scrolled)) && scrolled?.dock?.inView === true, approvalIn(scrolled));
  check("I6: …and 8 s later it is still there (never auto-dismissed)", shown(approvalIn(w("scout-1440-later"))), approvalIn(w("scout-1440-later")));
  const entered = w("scout-1440-enter");
  check("I3: Enter in the empty composer answers nothing (the card still waits)", entered?.dock?.count === 1 && shown(approvalIn(entered)) && entered.composer?.focused === true, entered && { dock: entered.dock, composer: entered.composer });
  const typed = w("scout-1440-typed");
  check("change 5: the composer stays usable while a decision waits (it takes 'no, do X instead')", typed?.composer?.disabled === false && /no, do X instead/.test(typed.composer.value), typed?.composer);
  const keyMenu = w("scout-1440-menu-key");
  check("I3: Enter on \"⋯\" opens the menu and answers nothing", keyMenu?.dock?.count === 1 && (keyMenu?.menu.length ?? 0) > 0, keyMenu && { dock: keyMenu.dock, menu: keyMenu.menu });
  const menu = w("scout-1440-menu");
  check("I2: \"⋯\" never holds Deny (1440)", menu !== null && menu.menu.length > 0 && menu.menu.every((item) => item.decision !== "decline"), menu?.menu);
  // The launcher's real offer for the fake agent's edit (OPEN_BOTS_DEV_FAKE_RULE_OFFERS, offers only),
  // through bot-web's ruleOfferFor → alwaysAllowLabel: exactly one Always allow, its scope named.
  const memoryPath = (title: string | null) => /^Saves a rule for exactly: \/\S*\/scout\/MEMORY\.md$/.test(title ?? "");
  const exactAlways = (items: State["menu"]) => {
    const always = items.filter((item) => item.decision === "always");
    return always.length === 1 && always[0]!.label === "Always allow edits to MEMORY.md" && memoryPath(always[0]!.title) && !always[0]!.highlighted;
  };
  check("I4: \"⋯\" holds one Always allow, labelled with its exact scope: 'Always allow edits to MEMORY.md' (1440)", menu !== null && exactAlways(menu.menu), menu?.menu);
  check("SHOULD 5: the session grant names its scope: 'Allow edits this session'", menu?.menu.some((item) => item.decision === "acceptForSession" && item.label === "Allow edits this session") === true, menu?.menu);
  const phoneMenu = w("scout-390-menu");
  check("I2/I4 (390): \"⋯\" never holds Deny; its Always allow says 'Always allow edits to MEMORY.md'", phoneMenu !== null && phoneMenu.menu.every((item) => item.decision !== "decline") && exactAlways(phoneMenu.menu), phoneMenu?.menu);
  const handoffMenu = w("chief-1440-handoff-menu");
  check("I4: the handoff's Always allow names both Bots: 'Always allow Chief of Staff → Inbox Triage'", handoffMenu?.menu.some((item) => item.decision === "always" && item.label.startsWith("Always allow Chief of Staff → Inbox Triage")) === true && handoffMenu.menu.every((item) => item.decision !== "decline"), handoffMenu?.menu);

  // ---- answers: what leaves, what folds, what never does -----------------------------------------
  const answers = browse("answers", [
    { goto: `${web}/bots/${CHIEF}` },
    waitUntil(chiefDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    show,
    { sleep: 700 },
    { click: "[data-testid=decision-dock] [data-dock-item=approval] [data-decision=decline]" },
    waitUntil(dockOf(1), 20_000),
    { sleep: 2_500 },
    state("chief-denied"),
    // Only the handoff waits now: it holds no turn, so a message goes as usual and no note says otherwise.
    { type: ["[data-testid=composer-input]", "Thanks, that's all for now"] },
    { eval: "document.querySelector('[data-testid=composer-input]')?.focus(), 'noop'" },
    press("Enter"),
    { sleep: 1_500 },
    json("chief-note", "return document.querySelector('[data-testid=dock-sent-note]')?.textContent ?? null;"),
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil(scoutDock, 30_000),
    ...settle("[data-testid=decision-dock]"),
    { click: "[data-testid=decision-dock] [data-decision=accept]" },
    waitUntil("!document.querySelector('[data-testid=decision-dock]')", 20_000),
    waitUntil("document.querySelector('[data-testid=worked-toggle]')", 20_000),
    { sleep: 1_500 },
    state("scout-allowed"),
    ...shots("09-allowed-folded-1440"),
    { eval: "[...document.querySelectorAll('[data-testid=worked-toggle]')].at(-1)?.click(), 'noop'" },
    { sleep: 900 },
    state("scout-unfolded"),
    ...shots("10-allowed-unfolded-1440"),
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=worked-toggle]"),
    state("inbox-folded"),
    { eval: "[...document.querySelectorAll('[data-testid=worked-toggle]')].at(-1)?.click(), 'noop'" },
    { sleep: 900 },
    state("inbox-unfolded"),
    ...shots("11-steps-summary-1440"),
    { viewport: [390, 844] },
    { goto: `${web}/bots/${INBOX}` },
    ...settle("[data-testid=worked-toggle]"),
    state("inbox-390"),
    ...shots("12-folded-turn-390"),
  ]);
  const a = (label: string) => (answers.get(label) ?? null) as State | null;
  const denied = a("chief-denied");
  check("answered (Deny), the approval leaves the dock; the handoff still waits there", denied?.dock?.count === 1 && denied.cards[0]?.kind === "handoff", denied && { dock: denied.dock, cards: denied.cards.map((card) => card.kind) });
  check("NIT (r2): no 'Sent…' note when only a handoff waits (it holds no turn)", answers.get("chief-note") === null, answers.get("chief-note"));
  // A Deny is said once, in plain words, and stays in view: as "Denied", or, when the declined call
  // was the run's only work, by the fold line itself ("Worked for <1s · Declined …", FLOW-WALK A11).
  check("change 6: the Deny is said exactly once in the feed, in view ('Denied' or the fold's 'Declined …')", denied?.declines.length === 1 && denied.declines[0]!.inView, denied && { declines: denied.declines, outcomes: denied.outcomes, worked: denied.worked });
  const allowed = a("scout-allowed");
  check("change 6: once the turn ended, it is one 'Worked for' line and 'Allowed once' is folded into it", allowed !== null && allowed.dock === null && allowed.worked.length >= 1 && allowed.outcomes.every((line) => !line.startsWith("Allowed once")), allowed && { dock: allowed.dock, worked: allowed.worked, outcomes: allowed.outcomes });
  // A memory edit is said in plain words, not by its file name (bot-kit memoryEditLine).
  check("SHOULD 4: the folded line says what ran: 'Worked for … · Memory updated'", allowed?.worked.some((entry) => /^Worked for .+ · Memory updated$/.test(entry.text)) === true, allowed?.worked);
  check("change 6: …and 'Memory updated' folds with it", allowed !== null && allowed.chips.every((chip) => !chip.includes("Memory updated")), allowed?.chips);
  const unfolded = a("scout-unfolded");
  check("change 6: opened, the fold shows 'Allowed once' and 'Memory updated' in place", unfolded?.outcomes.some((line) => line.startsWith("Allowed once")) === true && unfolded.chips.some((chip) => chip.includes("Memory updated")), unfolded && { outcomes: unfolded.outcomes, chips: unfolded.chips });
  const inbox = a("inbox-unfolded");
  const inboxFolded = a("inbox-folded");
  check("change 6: consecutive steps get T3's one summary line ('…ran 2 commands…') on the fold", inboxFolded?.worked.some((entry) => /· .*\b(Ran|Read|Searched|Changed|Used|ran|read|searched|changed|used)\b/.test(entry.text)) === true, inboxFolded?.worked);
  check("bug 8: a failed step shows while the turn is folded", (inboxFolded?.failedSteps ?? 0) >= 1, inboxFolded && { failed: inboxFolded.failedSteps, rows: inboxFolded.stepRows });
  check("bug 8: opened, the fold lists its steps with no second line repeating it, the failure still in view", inbox !== null && inbox.stepGroups.length === 0 && inbox.stepRows > 1 && inbox.failedSteps >= 1, inbox && { groups: inbox.stepGroups, rows: inbox.stepRows, failed: inbox.failedSteps });
  check("change 6: on a phone the finished turn is one 'Worked for' line", (a("inbox-390")?.worked.length ?? 0) >= 1 && a("inbox-390")!.worked.every((entry) => entry.expanded === "false"), a("inbox-390")?.worked);

  // ---- a double tap never answers the next card unseen (review r1 MUST 1) ------------------------
  await idle(INBOX);
  await withT3Script(t3(), (client) => client.send(homes[INBOX]!, "/script approval"));
  check("Inbox Triage asks twice in one turn (the next card comes into the same place)", (await pendingCard(INBOX)) !== null);
  const double = browse("double", [
    { goto: `${web}/bots/${INBOX}` },
    waitUntil(`${dockOf(1)} && document.querySelector('[data-testid=decision-dock] [data-decision=accept]:not(:disabled)')`, 30_000),
    ...settle("[data-testid=decision-dock]"),
    // Every write to a live region that was already there (a region mounted with its words isn't
    // read out), so a change is counted where a screen reader would hear it (review G1 R2).
    {
      eval: `(() => {
        const view = document.querySelector('[data-testid=chat-view]');
        const known = new Set(view.querySelectorAll('[aria-live]'));
        const last = new Map([...known].map((region) => [region, region.textContent]));
        window.__spoken = [];
        new MutationObserver((records) => {
          for (const record of records) {
            const node = record.target.nodeType === 1 ? record.target : record.target.parentElement;
            const region = node?.closest('[aria-live]');
            if (!region || !known.has(region)) continue;
            const text = region.textContent.trim();
            if (text !== '' && text !== (last.get(region) ?? '').trim()) window.__spoken.push(text);
            last.set(region, region.textContent);
          }
          for (const region of view.querySelectorAll('[aria-live]')) if (!known.has(region)) { known.add(region); last.set(region, region.textContent); }
        }).observe(view, { subtree: true, childList: true, characterData: true });
        return 'noop';
      })()`,
    },
    // Allow once, then the same spot again the moment the next card is there: as a double tap lands.
    {
      eval: `new Promise((resolve) => {
        const key = () => document.querySelector('[data-testid=decision-dock] [data-composer-banner-drawer] [data-dock-item]')?.getAttribute('data-row-key') ?? null;
        const first = key();
        const button = document.querySelector('[data-testid=decision-dock] [data-composer-banner-drawer] [data-decision=accept]');
        const box = button.getBoundingClientRect();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        button.click();
        const started = Date.now();
        const tick = () => {
          const now = key();
          if (now !== null && now !== first) {
            const hit = document.elementFromPoint(x, y)?.closest('button');
            const live = hit ? !hit.disabled && !hit.closest('fieldset:disabled') : false;
            hit?.click();
            resolve(JSON.stringify({ label: 'double-tap', value: { first, second: now, after: Date.now() - started, hit: hit?.getAttribute('data-decision') ?? hit?.textContent ?? null, live } }));
          } else if (Date.now() - started > 15000) resolve(JSON.stringify({ label: 'double-tap', value: null }));
          else setTimeout(tick, 10);
        };
        tick();
      })`,
    },
    { sleep: 1_500 },
    state("double-after"),
    { sleep: 500 },
    state("double-settled"),
    json("double-spoken", "return window.__spoken ?? null;"),
  ]);
  const tap = double.get("double-tap") as { first: string; second: string; hit: string | null; live: boolean } | null | undefined;
  const second = await pendingCard(INBOX, 3_000);
  check("MUST 1: a second tap the moment the next card takes the spot does nothing (its buttons wait)", tap !== null && tap !== undefined && tap.first !== tap.second && tap.live === false && second !== null, { tap, pending: second?.requestId ?? null });
  const settled = (double.get("double-settled") ?? null) as State | null;
  const spoken = (double.get("double-spoken") ?? null) as ReadonlyArray<string> | null;
  check(
    "G1 R2: the next card coming into the dock is spoken once, by one region (the chat's announcer leaves the dock's changes to the dock)",
    spoken !== null && spoken.filter((text) => /needs you|Waiting on you/.test(text)).length === 1,
    spoken,
  );
    check("MUST 1: …then the next card is answerable, still waiting, Deny and Allow once live", settled?.dock?.count === 1 && settled.cards[0]?.allow[0]?.disabled === false && settled.cards[0]?.deny[0]?.disabled === false, settled?.cards[0]);

  // ---- batch approvals (research 25 §5 #8): three file writes asked together, then two sends ----
  await idle(OFFICE);
  await withT3Script(t3(), (client) => client.send(homes[OFFICE]!, "/script batch"));
  const livePending = async (count: number, ms = 30_000) => {
    const until = Date.now() + ms;
    for (;;) {
      const chat = await withT3Script(t3(), (client) => client.threadChat(homes[OFFICE]!));
      const live = chat.pending.approvals.filter((approval) => approval.live);
      if (live.length >= count) return live;
      if (Date.now() > until) return live;
      await sleep(300);
    }
  };
  const writes = await livePending(3);
  check("Office Manager asks three file writes at once (three cards pending together)", writes.length === 3 && writes.every((approval) => approval.requestKind === "file-change"), writes.map((approval) => approval.requestKind));
  const batchState1 = (label: string) => json(label, `return (${batchState.toString()})();`);
  const waveShot = (name: string): ReadonlyArray<Step> => [...dark, { sleep: 450 }, { screenshot: path.join(waveShots, `${name}-dark.png`) }, ...light, { sleep: 450 }, { screenshot: path.join(waveShots, `${name}-light.png`) }, ...dark];
  const batchOf = (count: number) => `document.querySelector('[data-testid=decision-dock] [data-testid=batch-card][data-batch-count="${count}"]')`;
  const batchRun = browse("batch", [
    { goto: `${web}/bots/${OFFICE}` },
    waitUntil(batchOf(3), 30_000),
    ...settle("[data-testid=decision-dock]"),
    batchState1("batch-1440"),
    state("batch-1440-dock"),
    ...withPanel("batch-1440-panel", false, batchState1, "20c-batch-panel-1440"),
    ...waveShot("a-batch-1440"),
    ...shots("20-batch-1440"),
    { viewport: [390, 844] },
    { touch: true },
    { goto: `${web}/bots/${OFFICE}` },
    waitUntil(batchOf(3), 30_000),
    ...settle("[data-testid=decision-dock]"),
    batchState1("batch-390"),
    ...waveShot("a-batch-390"),
    ...shots("21-batch-390"),
    ...withPanel("batch-390-panel", true, batchState1, "21c-batch-panel-390"),
    // Enter on Allow all answers nothing (the key that sends and answers elsewhere).
    { eval: "document.querySelector('[data-testid=batch-allow-all]')?.focus(), 'noop'" },
    press("Enter"),
    { sleep: 1_500 },
    batchState1("batch-390-enter"),
    { touch: false },
    { viewport: [1440, 900] },
    { goto: `${web}/bots/${OFFICE}` },
    waitUntil(batchOf(3), 30_000),
    ...settle("[data-testid=decision-dock]"),
    // Exclude the second row, then Allow all: it is denied, the other two allowed.
    { click: "[data-testid=batch-card] [data-testid=batch-row]:nth-of-type(2) [data-testid=batch-row-include]" },
    { sleep: 400 },
    batchState1("batch-excluded"),
    { click: "[data-testid=batch-allow-all]" },
    waitUntil("document.querySelector('[data-testid=batch-card][data-phase=done]')", 20_000),
    { sleep: 800 },
    batchState1("batch-answered"),
    ...shots("22-batch-answered-1440"),
    // The two sends come next, together: a second batch, first sends to new people (each row starts excluded).
    waitUntil(batchOf(2), 20_000),
    { sleep: 1_200 },
    batchState1("sends"),
    // The answered card is still there (never auto-dismissed) until Done.
    { click: "[data-testid=batch-card][data-phase=done] [data-testid=batch-done]" },
    { sleep: 600 },
    batchState1("after-done"),
    ...shots("23-batch-sends-1440"),
    { click: "[data-testid=batch-card] [data-testid=batch-deny-all]" },
    waitUntil("document.querySelector('[data-testid=batch-card][data-phase=done]')", 20_000),
    { sleep: 800 },
    batchState1("sends-denied"),
  ]);
  type BatchState = ReturnType<typeof batchState>;
  const bs = (label: string) => (batchRun.get(label) ?? null) as BatchState | null;
  for (const size of ["1440", "390"]) {
    const view = bs(`batch-${size}`);
    const card = view?.cards[0] ?? null;
    check(`batch (${size}): one card lists the three writes instead of three cards`, view?.dock?.count === 3 && view.dock.cards === 1 && view.cards.length === 1 && card?.count === 3 && card.rows.length === 3 && view.singles === 0, view && { dock: view.dock, cards: view.cards.map((entry) => entry.count), singles: view.singles });
    check(`batch I1 (${size}): every row's target in full and in view; Deny all and Allow all visible, neither in a menu`, card !== null && card.rows.every((row) => row.targetInView && /^notes\/(monday|tuesday|wednesday)\.md$/.test(row.target)) && card.deny?.inView === true && card.deny.inMenu === false && card.allow?.inView === true && card.allow.inMenu === false && card.deny.disabled === false && card.allow.disabled === false, card);
    const panelView = bs(`batch-${size}-panel`);
    check(`batch I6/I3/I5 (${size}): nothing in the feed, nothing took the focus, "Asks first" stays (the panel's foot, opened beside the card)`, view?.feedDecisions === 0 && view.focusInDock === false && view.headerShield === 0 && panelView?.safety.length === 1 && asksFirstRow(panelView.safety[0]!) && panelView.safety[0]!.inView && panelView.dock?.count === 3, view && { feed: view.feedDecisions, focus: view.focusInDock, shield: view.headerShield, safety: panelView?.safety, dock: panelView?.dock });
    check(`batch I7 (${size}): the card stays inside the viewport`, view !== null && view.width.inner === Number(size) && view.width.dockRight !== null && view.width.dockRight <= view.width.inner, view?.width);
  }
  const batchEntered = bs("batch-390-enter");
  check("batch I3: Enter on Allow all answers nothing (all three still wait)", batchEntered?.dock?.count === 3 && batchEntered.cards[0]?.phase === "waiting" && batchEntered.cards[0].rows.every((row) => row.result === null), batchEntered && { dock: batchEntered.dock, card: batchEntered.cards[0] });
  const excluded = bs("batch-excluded");
  check("batch: an excluded row says what Allow all will do ('Allows 2, denies 1')", excluded?.cards[0]?.plan === "Allows 2, denies 1" && excluded.cards[0].rows.map((row) => row.included).join() === "true,false,true", excluded?.cards[0]);
  const answeredBatch = bs("batch-answered")?.cards.find((card) => card.phase === "done") ?? null;
  check(
    "batch: Allow all answers each row and shows its result (2 allowed, 1 denied), the card stays",
    answeredBatch !== null && answeredBatch.rows.map((row) => row.result).join() === "allowed,denied,allowed" && answeredBatch.summary === "2 allowed, 1 denied" && answeredBatch.done?.inView === true,
    answeredBatch,
  );
  const officeChat = await withT3Script(t3(), (client) => client.threadChat(homes[OFFICE]!));
  const decided = (answeredBatch?.rows ?? []).map((row) => officeChat.requests.find((request) => request.id === row.requestId)?.decision ?? null);
  check("batch: the server has each item's own answer, in the rows' order (accept, decline, accept)", decided.join() === "accept,decline,accept", decided);
  const behind = bs("sends");
  check("batch: the answered card stays in front (the one card), the next batch waits, named on the Also waiting line", behind?.cards.length === 1 && behind.cards[0]?.phase === "done" && behind.cards[0].front === true && /^Also waiting: \S+ 2 \S+$/.test(behind.also ?? ""), behind && { cards: behind.cards.map((card) => [card.phase, card.front, card.count]), also: behind.also });
  const afterDone = bs("after-done");
  check("batch: Done takes the answered card away; the sends still wait", afterDone?.cards.length === 1 && afterDone.cards[0]?.phase === "waiting", afterDone?.cards.map((card) => card.phase));
  const sends = afterDone?.cards.find((card) => card.phase === "waiting") ?? null;
  check(
    "batch: the two sends that came next are a second batch; first sends to new people start excluded with their warning, so Allow all waits for a tick",
    sends !== null && sends.count === 2 && sends.title === "Send 2 emails?" && sends.rows.every((row) => row.included === "false" && row.flags !== null && /@/.test(row.target) && row.targetInView) && sends.allow?.disabled === true && sends.deny?.inView === true && sends.deny?.disabled === false,
    sends,
  );
  const sendsDenied = bs("sends-denied")?.cards[0] ?? null;
  check("batch: Deny all denies every row", sendsDenied?.phase === "done" && sendsDenied.rows.every((row) => row.result === "denied"), sendsDenied);
  }
  // ---- a question docks too (T3's user-input panel, our letters) --------------------------------
  await idle(SCOUT);
  await withT3Script(t3(), (client) => client.send(homes[SCOUT]!, "/script question"));
  const deadline = Date.now() + 30_000;
  let asked = false;
  while (!asked && Date.now() < deadline) {
    asked = (await withT3Script(t3(), (client) => client.threadChat(homes[SCOUT]!))).pending.questions.length > 0;
    if (!asked) await sleep(300);
  }
  check("Research Scout asks a question", asked);
  const question = browse("question", [
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil("document.querySelector('[data-testid=decision-dock] [data-testid=question-card]')", 30_000),
    ...settle("[data-testid=decision-dock]"),
    // The card takes the focus once it has docked; on a loaded host that can land after the settle.
    waitUntil("document.querySelector('[data-testid=decision-dock]')?.contains(document.activeElement)", 5_000),
    state("question-1440"),
    ...shots("13-question-docked-1440"),
    // Sending while a card waits: one line says when the Bot reads it (review r1 SHOULD 6).
    { type: ["[data-testid=composer-input]", "Lisbon, unless it rains"] },
    { eval: "document.querySelector('[data-testid=composer-input]')?.focus(), 'noop'" },
    press("Enter"),
    waitUntil("document.querySelector('[data-testid=dock-sent-note]')", 10_000),
    json("sent-note", "return document.querySelector('[data-testid=dock-sent-note]')?.textContent ?? null;"),
    { sleep: 1_500 },
    state("question-after-send"),
    json("steer-now", "return [...document.querySelectorAll('button')].filter((button) => button.textContent.trim() === 'Send now').length;"),
    ...shots("18-sent-while-waiting-1440"),
    { viewport: [390, 844] },
    { sleep: 600 },
    ...shots("14-question-docked-390"),
    { viewport: [390, 500] },
    { sleep: 800 },
    state("question-500"),
    ...shots("17-question-390x500"),
    { viewport: [1440, 900] },
    { sleep: 600 },
    // One question at a time: the pick moves on by itself to the second ("Anything else?"), free text.
    { click: "[data-testid=decision-dock] [data-testid=question-option]" },
    waitUntil(questionStep(1), 5_000),
    { type: ["[data-testid=decision-dock] [data-testid=question-custom]", "Avoid Nov 13 mornings"] },
    { sleep: 300 },
    json("question-before-submit", "const card = document.querySelector('[data-testid=decision-dock] [data-testid=question-card]'); const button = card?.querySelector('[data-testid=question-submit]'); const box = button?.getBoundingClientRect(); const hit = box ? document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2) : null; return { disabled: button?.disabled ?? null, hit: hit === button || !!button?.contains(hit), checked: [...(card?.querySelectorAll('[aria-checked=true]') ?? [])].map((option) => option.textContent), custom: [...(card?.querySelectorAll('[data-testid=question-custom] input, input[data-testid=question-custom]') ?? [])].map((input) => input.value) };"),
    { click: "[data-testid=decision-dock] [data-testid=question-submit]" },
    { sleep: 1_500 },
    json("question-after-submit", "const card = document.querySelector('[data-testid=decision-dock] [data-testid=question-card]'); return card ? { error: card.querySelector('[role=alert]')?.textContent ?? null, text: card.innerText.slice(0, 300) } : null;"),
    { screenshot: path.join(shotsDir, "debug-question-after-submit.png") },
    waitUntil("!document.querySelector('[data-testid=decision-dock]')", 20_000),
    waitUntil("document.querySelectorAll('[data-testid=worked-toggle]').length >= 2", 20_000),
    { sleep: 1_500 },
    state("question-answered"),
  ]);
  const q = (label: string) => (question.get(label) ?? null) as State | null;
  const asking = q("question-1440");
  // With nothing typed it takes the focus, so its letters pick (QA Q-10); a typed key still reaches the composer.
  check("a question docks above the composer, out of the feed, the composer still usable, and the card has the focus (nothing was typed)", asking?.cards[0]?.kind === "question" && asking.feedDecisions === 0 && asking.composer?.disabled === false && asking.focusInDock, asking && { cards: asking.cards.map((card) => card.kind), feed: asking.feedDecisions, composer: asking.composer, focus: asking.focusInDock });
  say(`question before submit: ${JSON.stringify(question.get("question-before-submit"))}; after: ${JSON.stringify(question.get("question-after-submit"))}`);
  check("SHOULD 6: sent while a card waits, the dock says 'Sent. It reads this after you answer.'", question.get("sent-note") === "Sent. It reads this after you answer.", question.get("sent-note"));
  check("SHOULD 6: …and it queued: the question still waits in the dock (a steer would have closed it unanswered)", q("question-after-send")?.cards[0]?.kind === "question", q("question-after-send")?.cards.map((card) => card.kind));
  check("MUST (r2): while the card waits, the queued message offers no 'Send now' (it would close the card unanswered)", question.get("steer-now") === 0, question.get("steer-now"));
  const shortQuestion = q("question-500")?.cards.find((card) => card.kind === "question") ?? null;
  check("MUST 3 (390×500): a two-question card keeps its header and Answer in view (its body scrolls)", shortQuestion?.question?.header === true && shortQuestion.question.answer === true, shortQuestion);
  const answered = q("question-answered");
  check("answered, it leaves the dock, and 'You answered' folds with the finished turn", answered !== null && answered.dock === null && answered.outcomes.every((line) => !line.startsWith("You answered")), answered && { dock: answered.dock, outcomes: answered.outcomes });

  // ---- docked questions answered end to end: three at once (picks in one go, free text), at 1440
  // and 390; one question with one choice (a tap answers); one free-text question (d8c8e24) -------
  const ask = async (script: unknown) => {
    await idle(SCOUT);
    await withT3Script(t3(), (client) => client.send(homes[SCOUT]!, `/script ${JSON.stringify(script)}`));
    const until = Date.now() + 30_000;
    while (Date.now() < until) {
      if ((await withT3Script(t3(), (client) => client.threadChat(homes[SCOUT]!))).pending.questions.length > 0) return true;
      await sleep(300);
    }
    return false;
  };
  const answeredRun = async () => {
    await idle(SCOUT, 30_000).catch(() => undefined);
    const chat = await withT3Script(t3(), (client) => client.threadChat(homes[SCOUT]!));
    return chat.pending.questions.length === 0 && !chat.activity.working;
  };
  const THREE = { steps: [{ question: "Three quick questions to set me up.", fields: [{ id: "role", title: "Your role", options: ["Plans your day", "Sorts your mail"] }, { id: "updates", title: "Updates", options: ["Short bullets", "A paragraph"] }, { id: "hours", title: "Working hours", description: "When should I reach you?" }] }, { say: "Noted." }] };
  const ONE = { steps: [{ question: "One thing first.", fields: [{ id: "venue", title: "Venue", options: ["Lisbon", "Porto"] }] }, { say: "Holding it." }] };
  const FREE = { steps: [{ question: "Anything to avoid?", fields: [{ id: "avoid", title: "Avoid", description: "Dates, places…" }] }, { say: "Got it." }] };
  const dockQuestion = "document.querySelector('[data-testid=decision-dock] [data-testid=question-card]')";
  const answerThree: ReadonlyArray<Step> = [
    waitUntil(dockQuestion, 30_000),
    { sleep: 700 },
    // One question at a time: each pick moves on by itself; the third is free text.
    { click: "[data-testid=decision-dock] [data-testid=question-option]" },
    waitUntil(questionStep(1), 5_000),
    { click: "[data-testid=decision-dock] [data-testid=question-option]" },
    waitUntil(questionStep(2), 5_000),
    { type: ["[data-testid=decision-dock] [data-testid=question-custom]", "Weekdays 9–5"] },
    { sleep: 300 },
    json("three-submit", "const button = document.querySelector('[data-testid=decision-dock] [data-testid=question-submit]'); return button ? button.matches(':enabled') : null;"),
    { click: "[data-testid=decision-dock] [data-testid=question-submit]" },
    waitUntil(`!${dockQuestion}`, 15_000),
  ];
  const results: Record<string, unknown> = {};
  for (const [label, width, height] of [["1440", 1440, 900], ["390", 390, 844]] as const) {
    const asked3 = await ask(THREE);
    const run3 = browse(`three-${label}`, [{ viewport: [width, height] }, { goto: `${web}/bots/${SCOUT}` }, ...answerThree, ...(label === "390" ? shots("19-three-questions-answered-390") : [])]);
    results[label] = { asked: asked3, enabled: run3.get("three-submit"), answered: await answeredRun() };
    check(`d8c8e24 (${label}): a docked three-question card takes every pick and the free text, Answer works, and the turn goes on`, asked3 && run3.get("three-submit") === true && (await answeredRun()), results[label]);
  }
  const askedOne = await ask(ONE);
  browse("one-question", [{ viewport: [390, 844] }, { goto: `${web}/bots/${SCOUT}` }, waitUntil(dockQuestion, 30_000), { sleep: 700 }, { tap: "[data-testid=decision-dock] [data-testid=question-option]" }, waitUntil(`!${dockQuestion}`, 15_000)]);
  check("d8c8e24: one question with one choice is answered by a tap (390)", askedOne && (await answeredRun()));
  const askedFree = await ask(FREE);
  const free = browse("free-question", [
    { goto: `${web}/bots/${SCOUT}` },
    waitUntil(dockQuestion, 30_000),
    { sleep: 700 },
    { type: ["[data-testid=decision-dock] [data-testid=question-custom]", "Nov 13 mornings"] },
    { sleep: 300 },
    json("free-submit", "return document.querySelector('[data-testid=decision-dock] [data-testid=question-submit]')?.matches(':enabled') ?? null;"),
    { click: "[data-testid=decision-dock] [data-testid=question-submit]" },
    waitUntil(`!${dockQuestion}`, 15_000),
  ]);
  check("d8c8e24: a free-text question is answered with what you type (1440)", askedFree && free.get("free-submit") === true && (await answeredRun()), free.get("free-submit"));
  say(`screenshots in ${shotsDir}`);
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
