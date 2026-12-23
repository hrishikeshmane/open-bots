// Every surface calm-shots.ts shoots: its path, what shows when it is ready, and how its screen is put in
// its state and back (a panel opened, a reply under way, an answer raced, an upload cut, the network off).
import * as fs from "node:fs";
import * as path from "node:path";

import type { makeControlClient } from "../../packages/bot-kit/src/control/index.ts";
import { ANSWERED_ELSEWHERE } from "../../packages/bot-kit/src/chat/questions.ts";
import { withT3Script } from "../../packages/t3-adapter/src/script.ts";
import type { ScriptOptions } from "../../packages/t3-adapter/src/script.ts";
import type { Page } from "./calm-shots-audit.ts";
import { CHIEF, EXPENSE, INBOX, RESEARCH, TRACKER, TRAVEL } from "./calm-shots-seed.ts";

/**
 * Installed before a page loads (Page.addScriptToEvaluateOnNewDocument): its WebSockets can hold what
 * the server sends, as a slow connection would, until released, then hand it on in order.
 * `window.__calmShotsHeld.hold()` / `.release()`. Nothing is held until asked.
 */
function holdIncoming() {
  const Native = window.WebSocket;
  let holding = false;
  const held: Array<() => void> = [];
  const released = new WeakSet<Event>();
  class HeldWebSocket extends Native {
    constructor(...args: ConstructorParameters<typeof WebSocket>) {
      super(...args);
      // The first listener, so it runs before the app's own (and its onmessage).
      super.addEventListener("message", (event) => {
        if (!holding || released.has(event)) return;
        event.stopImmediatePropagation();
        held.push(() => {
          const again = new MessageEvent("message", { data: event.data, origin: event.origin, lastEventId: event.lastEventId });
          released.add(again);
          this.dispatchEvent(again);
        });
      });
    }
  }
  window.WebSocket = HeldWebSocket;
  Object.assign(window, { __calmShotsHeld: {
    hold: () => {
      holding = true;
    },
    release: () => {
      holding = false;
      const count = held.length;
      for (const deliver of held.splice(0)) deliver();
      return count;
    },
  } });
}

type Surface = {
  readonly name: string;
  readonly path: string | null;
  /** What shows when the surface is ready, most specific first. */
  readonly ready: (width: number) => ReadonlyArray<string>;
  /** Puts the screen in its state after it loaded (open a panel, type); notes what it couldn't do. */
  readonly prepare?: (page: Page, width: number, notes: Array<string>) => Promise<boolean>;
  /** Puts things back after the shots (stop a reply it started). */
  readonly after?: () => Promise<void>;
  /** Shot after every other shot at every size, once nothing waits on the owner (clearWaiting). */
  readonly finale?: boolean;
  /** A dialog over a screen (type-scale): shot when --dialogs is given or --surfaces names it. */
  readonly dialog?: boolean;
};

/** What the surfaces take from the run: the seeded chats, the stack, the browser, and the page helpers. */
type SurfaceDeps = {
  readonly homes: Record<string, string>;
  readonly sideChat: string | null;
  readonly roomSlug: string | null;
  readonly idle: (slug: string, ms?: number) => Promise<unknown>;
  readonly web: string;
  readonly t3: () => ScriptOptions;
  readonly control: ReturnType<typeof makeControlClient>;
  readonly chrome: { newPage: (options: Record<string, unknown>) => Promise<Page>; close: () => void } | null;
  readonly scratch: string;
  readonly firstOf: (page: Page, selectors: ReadonlyArray<string>, ms: number) => Promise<string | null>;
  readonly clickFirst: (page: Page, selectors: ReadonlyArray<string>) => Promise<string | null>;
  readonly press: (page: Page, key: string, code: string, modifiers?: number, keyCode?: number) => Promise<void>;
  readonly until: <A>(label: string, read: () => Promise<A>, ok: (value: A) => boolean, ms?: number) => Promise<A>;
  readonly sleep: (ms: number) => Promise<unknown>;
  readonly errorText: (error: unknown) => string;
};

/** The surfaces, in the order they are shot (the finale's and the dialogs' last). */
export function calmSurfaces({ homes, sideChat, roomSlug, idle, web, t3, control, chrome, scratch, firstOf, clickFirst, press, until, sleep, errorText }: SurfaceDeps) {
  const opened = async (page: Page, notes: Array<string>, selectors: ReadonlyArray<string>, what: string) => {
    const found = await firstOf(page, selectors, 8_000);
    if (!found) notes.push(`${what} never showed`);
    await sleep(500);
    return found !== null;
  };
  const SETTINGS_PAGES = ["general", "notifications", "voice", "usage", "permissions", "channels", "computer", "updates", "advanced"];
  const CHAT_READY = ["[data-testid=composer-input]", "[data-testid=composer]", "[data-testid=main-pane]"];
  // New group chat is a dialog over the page (its own marker; on a phone the page behind it is home).
  const NEW_ROOM_READY = ["[data-testid=new-room]", "[data-testid=main-pane]"];
  // One question with two picks, for the raced answer (card-race.ts's).
  // Tasks' line while the computer is out of reach (TasksPage TASKS_OFFLINE).
  const TASKS_OFFLINE = "Offline · showing what was saved";
  const RACE = { steps: [{ question: "One thing first.", fields: [{ id: "venue", title: "Venue", options: ["Lisbon", "Porto"] }] }, { say: "Holding it." }] };
  // What a shot changed that its `after` puts back: the cut uploads, an offline page, the extra group chats.
  let uncut: (() => Promise<void>) | null = null;
  let offline: Page | null = null;
  let crowd: Page | null = null;
  const extraRooms: Array<string> = [];
  const SURFACES: ReadonlyArray<Surface> = [
    { name: "home", path: "/", ready: (width) => (width < 768 ? ["[data-testid=roster-row]", "[data-testid=roster]", "[data-testid=home]"] : ["[data-testid=composer-input]", "[data-testid=home-empty]", "[data-testid=main-pane]"]) },
    { name: "chat", path: homes[INBOX] ? `/bots/${INBOX}` : null, ready: () => CHAT_READY },
    { name: "chat-approval", path: homes[RESEARCH] ? `/bots/${RESEARCH}` : null, ready: () => ["[data-testid=approval-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    { name: "chat-question", path: homes[EXPENSE] ? `/bots/${EXPENSE}` : null, ready: () => ["[data-testid=question-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    {
      // The same chat read up from its newest row: the jump pill between the header and the docked card.
      // An open at the "New" line shows it too, but only at the first shape to open the chat.
      name: "chat-question-up",
      path: homes[EXPENSE] ? `/bots/${EXPENSE}` : null,
      ready: () => ["[data-testid=question-card]", "[data-testid=decision-dock]", ...CHAT_READY],
      prepare: async (page, _width, notes) => {
        await page.evaluate("(document.querySelector('[data-testid=chat-feed]')?.scrollTo({ top: 0, behavior: 'instant' }), 'noop')");
        return opened(page, notes, ["[data-testid=jump-to-latest]"], "the jump pill");
      },
    },
    { name: "handoff", path: homes[CHIEF] ? `/bots/${CHIEF}` : null, ready: () => ["[data-testid=handoff-card]", "[data-testid=decision-dock]", ...CHAT_READY] },
    {
      // A line above the chat ("Some updates come late in this tab") with a tall card docked: the card has
      // that much less room, and stays under the header. The line comes as in real life: another tab of this
      // browser holds every place a tab can have for the launcher's stream (connection/launcherPlaces.ts).
      name: "handoff-under-line",
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => ["[data-testid=handoff-card]", "[data-testid=decision-dock]", ...CHAT_READY],
      prepare: async (page, _width, notes) => {
        const place = (await until("this tab's place", () => page.evaluate("navigator.locks.query().then((all) => all.held.map((lock) => lock.name).find((name) => /^openbots:launcher-place:\\d+:\\d$/.test(name)) ?? null)"), (name) => name !== null, 10_000).catch(() => null)) as string | null;
        if (place === null) {
          notes.push("this tab never took a place");
          return false;
        }
        crowd = await chrome!.newPage({ width: 800, height: 600 });
        await crowd.goto(`${web}/manifest.webmanifest`);
        await crowd.evaluate(`Promise.all([0, 1, 2, 3].map((at) => new Promise((taken) => void navigator.locks.request(${JSON.stringify(place.replace(/\d$/, ""))} + at, { steal: true }, () => (taken(), new Promise(() => {}))).catch(() => undefined)))).then(() => "noop")`);
        await page.goto(`${web}/bots/${CHIEF}`);
        const card = await opened(page, notes, ["[data-testid=handoff-card]"], "the handoff card");
        return (await opened(page, notes, ["[data-testid=live-updates-notice]"], "the line above the chat")) && card;
      },
      after: async () => {
        await crowd?.close().catch(() => undefined);
        crowd = null;
      },
    },
    {
      name: "composer-focus",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const focused = await page.evaluate(`(() => { const el = document.querySelector('[data-testid=composer-input]') ?? document.querySelector('[data-testid=composer] textarea, [data-testid=composer] [contenteditable=true], main textarea'); if (!el) return false; el.focus(); return document.activeElement === el; })()`);
        if (!focused) {
          notes.push("no composer input to focus");
          return false;
        }
        await page.send("Input.insertText", { text: "Draft a short reply to Dana: the budget sheet is coming before 11." });
        await sleep(400);
        return true;
      },
    },
    { name: "connect-apps", path: "/apps", ready: () => ["[data-testid=app-card]", "[data-testid=main-pane]"] },
    {
      name: "bot-panel",
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        const target = width < 768 ? ["[data-testid=details-drawer]", "[data-testid=details-pane]"] : ["[data-testid=details-pane]"];
        // The desktop header's toggle, else the phone's and tablet's header pill (ChatHeader `chat-pill-toggle`),
        // else the pill's own button, link or name.
        const clicked = await clickFirst(page, ['[aria-label="Toggle details"]', "[data-testid=chat-pill-toggle]", "[data-testid=chat-header-pill] button", "[data-testid=chat-header-pill] a", "[data-testid=chat-header-name]"]);
        if (!clicked) {
          notes.push("no Bot panel toggle (Toggle details, the header pill)");
          return false;
        }
        const open = await firstOf(page, target, 15_000);
        if (!open) notes.push(`clicked ${clicked}, but ${target.join(", ")} never showed`);
        await sleep(1200);
        return open !== null;
      },
    },
    // The edit form's Profile part: a sub-page of the Bot panel over the chat (shell design §4).
    { name: "bot-edit", path: homes[INBOX] ? `/bots/${INBOX}/edit?section=profile` : null, ready: () => ["[data-testid=bot-panel-subpage][data-page=profile] [data-testid=save-bot]", "[data-testid=bot-panel-subpage]", "[data-testid=main-pane]"] },
    // The old "{Name} settings" › Rules link: the panel's Permissions page (the levels, then the saved rules).
    { name: "bot-settings", path: homes[CHIEF] ? `/bots/${CHIEF}/edit?section=rules` : null, ready: () => ["[data-testid=bot-panel-subpage][data-page=permissions] [data-testid=permissions-levels]", "[data-testid=bot-panel-subpage]", "[data-testid=main-pane]"] },
    { name: "settings", path: "/settings#general", ready: () => ["[data-testid=settings]", "[data-testid=main-pane]"] },
    { name: "channels", path: "/settings#channels", ready: () => ["[data-section=channels]", "[data-testid=settings]", "[data-testid=main-pane]"] },
    { name: "room", path: roomSlug ? `/rooms/${roomSlug}` : null, ready: () => ["[data-testid=room-feed]", "[data-testid=room-view]", "[data-testid=main-pane]"] },
    { name: "new-bot", path: "/bots/new", ready: () => ["[data-testid=template-tiles]", "[data-testid=main-pane]"] },
    // ---- the rest of the app (design-2's sweep) ----
    {
      name: "sidebar-rail",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        if (width < 768) {
          notes.push("no rail on a phone");
          return true;
        }
        await press(page, "b", "KeyB", 2, 66);
        await sleep(600);
        return true;
      },
      after: async () => undefined,
    },
    { name: "chat-empty", path: homes[TRAVEL] ? `/bots/${TRAVEL}` : null, ready: () => CHAT_READY },
    { name: "chat-long-failed", path: homes[TRACKER] ? `/bots/${TRACKER}` : null, ready: () => ["[data-testid=error-card]", ...CHAT_READY] },
    {
      name: "chat-mid-reply",
      path: homes[TRAVEL] ? `/bots/${TRAVEL}` : null,
      ready: () => CHAT_READY,
      prepare: async (_page, _width, notes) => {
        try {
          await idle(TRAVEL, 40_000);
          await withT3Script(t3(), (client) => client.send(homes[TRAVEL]!, "/script slow"));
          await sleep(3500);
          return true;
        } catch (error) {
          notes.push(`send: ${errorText(error)}`);
          return false;
        }
      },
      after: async () => {
        await withT3Script(t3(), (client) => client.interrupt(homes[TRAVEL]!)).catch(() => undefined);
        await idle(TRAVEL, 40_000).catch(() => undefined);
      },
    },
    { name: "tasks", path: "/tasks", ready: () => ["[data-testid=tasks-page]", "[data-testid=main-pane]"] },
    { name: "memory", path: homes[CHIEF] ? `/bots/${CHIEF}/memory` : null, ready: () => ["[data-testid=memory-page]", "[data-testid=main-pane]"] },
    { name: "files", path: homes[CHIEF] ? `/bots/${CHIEF}/files` : null, ready: () => ["[data-testid=files-page]", "[data-testid=main-pane]"] },
    { name: "hidden-bots", path: "/bots/hidden", ready: () => ["[data-testid=main-pane]"] },
    { name: "new-room", path: "/rooms/new", ready: () => NEW_ROOM_READY },
    { name: "bring-in", path: "/bring-in", ready: () => ["[data-testid=main-pane]"] },
    // Search with a word the seeded chats and the group chat both hold.
    { name: "search", path: "/bots/search?q=offsite", ready: () => ["[data-testid=search-page-messages] [data-testid=search-result]", "[data-testid=search-page-input]", "[data-testid=main-pane]"] },
    ...SETTINGS_PAGES.map((id): Surface => ({ name: `settings-${id}`, path: `/settings#${id}`, ready: () => [`[data-testid=settings][data-section=${id}]`, "[data-testid=settings]", "[data-testid=main-pane]"] })),
    {
      name: "palette",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        await press(page, "k", "KeyK", 2, 75);
        return opened(page, notes, ["[data-testid=command-palette]", "[data-testid=palette]"], "the palette");
      },
    },
    {
      name: "palette-typed",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        // Open (a ⌘K that finds it open already would close it).
        if (!(await page.evaluate("!!document.querySelector('[data-testid=command-palette] input')"))) await press(page, "k", "KeyK", 2, 75);
        if (!(await opened(page, notes, ["[data-testid=command-palette] input"], "the palette"))) return false;
        await page.evaluate("(document.querySelector('[data-testid=command-palette] input')?.focus(), 'noop')");
        await page.send("Input.insertText", { text: "zzqx" });
        await sleep(600);
        return true;
      },
    },
    {
      name: "shortcut-sheet",
      path: homes[INBOX] ? `/bots/${INBOX}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, width, notes) => {
        if (width < 768) {
          notes.push("no keyboard sheet on a phone");
          return true;
        }
        await page.evaluate("(document.activeElement instanceof HTMLElement && document.activeElement.blur(), 'noop')");
        await press(page, "?", "Slash", 8, 191);
        return opened(page, notes, ["[role=dialog]"], "the shortcut sheet");
      },
    },
    {
      name: "account-menu",
      path: homes[INBOX] ? `/bots/${INBOX}` : "/",
      ready: (width) => (width < 768 ? CHAT_READY : ["[data-testid=account-button]", ...CHAT_READY]),
      // On a phone the account sheet's button is on home, not in a chat (the shot looked for it
      // on Inbox Triage's chat at 390 and never found it).
      prepare: async (page, width, notes) => {
        if (width < 768) {
          await page.goto(`${web}/`);
          if (!(await firstOf(page, ["[data-testid=account-sheet-button]"], 20_000))) {
            notes.push("no account button on the phone's home");
            return false;
          }
          await sleep(800);
        }
        const clicked = await clickFirst(page, width < 768 ? ["[data-testid=account-sheet-button]"] : ["[data-testid=account-button]"]);
        if (!clicked) {
          notes.push("no account button");
          return false;
        }
        return opened(page, notes, ["[data-testid=account-popover]", "[data-testid=account-sheet]"], "the account menu");
      },
    },
    {
      name: "bot-more-menu",
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      // A Bot's menu as a person opens it (the old selectors named the home chat's ⋯ in the
      // closed Bot panel and a message's hover toolbar, so it never opened): the sidebar row's ⋯ on a
      // desktop; on a phone, home and a long-press on the row (its contextmenu), the row's sheet.
      prepare: async (page, width, notes) => {
        if (width < 768) {
          await page.goto(`${web}/`);
          const row = `[data-testid=roster-row][data-slug=${CHIEF}]`;
          if (!(await firstOf(page, [row], 20_000))) {
            notes.push("no Chief of Staff row on the phone's home");
            return false;
          }
          await sleep(800);
          await page.evaluate(`(document.querySelector(${JSON.stringify(row)})?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true })), 'noop')`);
          return opened(page, notes, ["[data-testid=row-sheet]"], "the row's sheet");
        }
        // Its ⋯ shows only while the row is hovered or holds focus (display none at rest): focus its link,
        // as a keyboard does (a pointer move there did not show it in a headless run).
        await page.evaluate(`(document.querySelector('[data-testid=roster-row][data-slug=${CHIEF}] a')?.focus(), 'noop')`);
        await sleep(400);
        const clicked = await clickFirst(page, ['[aria-label="More for Chief of Staff"]']);
        if (!clicked) {
          notes.push("no More for Chief of Staff in the sidebar");
          return false;
        }
        return opened(page, notes, ["[role=menu]"], "the menu");
      },
    },
    // ---- states calm-shots never reached before; last, so what they leave behind (a side
    // chat's answered card, extra group chats while one is shot) never reaches another shot ----
    {
      // A question this tab answered when another tab's answer was taken first: the line says
      // "Answered elsewhere first" with the answer used. As on a slow connection: this tab's page
      // hears nothing from the server for a moment (holdIncoming), a second tab of this browser
      // (signed in already) picks Lisbon, and once the server has taken it this tab picks Porto on
      // the card it still shows. The server refuses Porto; then the page hears it all, in order.
      name: "answered-elsewhere",
      path: sideChat ? `/bots/${EXPENSE}/chats/${sideChat}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const thread = sideChat!;
        const url = `${web}/bots/${EXPENSE}/chats/${thread}`;
        const OPTION = "[data-testid=decision-dock] [data-testid=question-option]";
        const pick = (choice: string) => `(() => { const node = [...document.querySelectorAll(${JSON.stringify(OPTION)})].find((each) => each.textContent.includes(${JSON.stringify(choice)})); node?.click(); return node !== undefined; })()`;
        const elsewhere = () => page.evaluate(`[...document.querySelectorAll('[data-testid=outcome-line]')].some((node) => node.checkVisibility() && node.textContent.includes(${JSON.stringify(ANSWERED_ELSEWHERE)}))`);
        const release = () => page.evaluate("(window.__calmShotsHeld?.release() ?? 0)").catch(() => undefined);
        const { identifier } = (await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `(${holdIncoming.toString()})()` })) as { identifier: string };
        let other: Page | null = null;
        let offSent: (() => void) | null = null;
        try {
          await page.goto(url);
          if (!(await firstOf(page, CHAT_READY, 25_000))) throw new Error("the side chat never showed again");
          other = await chrome!.newPage({ width: 1440, height: 900, dark: true });
          await other.goto(url);
          await until("the side chat idle", () => withT3Script(t3(), (client) => client.thread(thread)), (view) => !view.running, 40_000);
          await withT3Script(t3(), (client) => client.send(thread, `/script ${JSON.stringify(RACE)}`));
          if (!(await firstOf(page, [OPTION], 30_000)) || !(await firstOf(other, [OPTION], 30_000))) throw new Error("the question card never showed in both tabs");
          await page.evaluate("(window.__calmShotsHeld.hold(), 'noop')");
          if (!(await other.evaluate(pick("Lisbon")))) throw new Error("no Lisbon in the other tab");
          await until("the other tab's answer taken", () => withT3Script(t3(), (client) => client.threadChat(thread)), (chat) => chat.pending.questions.length === 0, 30_000);
          // This tab's answer leaves before the page hears that the question is closed.
          let sentAnswer: () => void = () => undefined;
          const sent = new Promise<void>((resolve) => (sentAnswer = resolve));
          offSent = page.on((message) => {
            const payload = (message.params as { response?: { payloadData?: string } } | undefined)?.response?.payloadData ?? "";
            if (message.method === "Network.webSocketFrameSent" && payload.includes("Porto")) sentAnswer();
          });
          if (!(await page.evaluate(pick("Porto")))) throw new Error("this tab's card closed before it answered");
          if (!(await Promise.race([sent.then(() => true), sleep(10_000).then(() => false)]))) throw new Error("this tab's answer never left");
          await release();
          if ((await until("the answered line", elsewhere, (seen) => seen === true, 10_000).catch(() => false)) !== true) notes.push("this tab was told its answer was taken");
        } catch (error) {
          notes.push(`the race: ${errorText(error)}`);
        } finally {
          offSent?.();
          await release();
          await page.send("Page.removeScriptToEvaluateOnNewDocument", { identifier }).catch(() => undefined);
          await other?.close().catch(() => undefined);
        }
        const shown = (await elsewhere().catch(() => false)) === true;
        if (!shown) notes.push(`"${ANSWERED_ELSEWHERE}" never showed`);
        else notes.splice(0);
        await sleep(800);
        return shown;
      },
    },
    {
      // A file whose upload got no answer (PR #180): the browser's PUT into the inbox is cut as a
      // dropped connection would cut it, so the line offers Retry with the words and the file kept.
      name: "upload-retry",
      path: sideChat ? `/bots/${EXPENSE}/chats/${sideChat}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        const cut = page.on((message) => {
          if (message.method !== "Fetch.requestPaused") return;
          const { requestId, request } = message.params as { requestId: string; request: { method: string } };
          void page.send(request.method === "PUT" ? "Fetch.failRequest" : "Fetch.continueRequest", request.method === "PUT" ? { requestId, errorReason: "ConnectionReset" } : { requestId }).catch(() => undefined);
        });
        uncut = async () => {
          cut();
          await page.send("Fetch.disable").catch(() => undefined);
        };
        await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/files/inbox/*", requestStage: "Request" }] });
        const file = path.join(scratch, "venues.csv");
        fs.writeFileSync(file, "venue,city,seats\nCasa do Rio,Lisbon,40\nPalacio,Porto,60\n");
        const input = (await page.send("Runtime.evaluate", { expression: "document.querySelector('[data-testid=main-pane] [data-testid=composer-file-input]')" })) as { result?: { objectId?: string } };
        if (!input.result?.objectId) {
          notes.push("no file input in the composer");
          return false;
        }
        await page.send("DOM.setFileInputFiles", { files: [file], objectId: input.result.objectId });
        if (!(await opened(page, notes, ["[data-testid=main-pane] [data-testid=composer-file]"], "the attached file"))) return false;
        await page.evaluate("(document.querySelector('[data-testid=main-pane] [data-testid=composer-input]')?.focus(), 'noop')");
        await page.send("Input.insertText", { text: "Here are the venues we talked about." });
        await sleep(300);
        if (!(await clickFirst(page, ["[data-testid=main-pane] [data-testid=composer-send]"]))) {
          notes.push("no Send");
          return false;
        }
        return opened(page, notes, ["[data-testid=composer-attach-retry]"], "Retry");
      },
      after: async () => {
        await uncut?.();
        uncut = null;
      },
    },
    {
      // Tasks with the computer out of reach: this browser goes offline once the page has its lists.
      name: "tasks-offline",
      path: "/tasks",
      finale: true,
      ready: () => ["[data-testid=tasks-nothing-waits]", "[data-testid=tasks-list]", "[data-testid=tasks-page]"],
      prepare: async (page, _width, notes) => {
        await page.send("Network.emulateNetworkConditions", { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        offline = page;
        const said = await until("the offline line", () => page.evaluate(`[...document.querySelectorAll('[data-testid=tasks-nothing-waits], [data-testid=tasks-empty-offline]')].some((node) => node.textContent.includes(${JSON.stringify(TASKS_OFFLINE)}))`), (seen) => seen === true, 30_000).catch(() => false);
        if (said !== true) notes.push(`"${TASKS_OFFLINE}" never showed`);
        await sleep(600);
        return said === true;
      },
      after: async () => {
        await offline?.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
        offline = null;
      },
    },
    {
      // New group chat at the cap: group chats up to it for this shot, and gone again after.
      name: "new-room-full",
      path: roomSlug ? "/rooms/new" : null,
      finale: true,
      ready: () => NEW_ROOM_READY,
      prepare: async (page, _width, notes) => {
        const list = await control.rooms.list();
        if (!list.ok) {
          notes.push(`rooms: ${list.error}`);
          return false;
        }
        for (let index = list.value.rooms.length; index < list.value.max; index += 1) {
          const made = await control.rooms.create({ name: `Team ${index + 1}`, bots: [TRAVEL, TRACKER], lead: TRAVEL });
          if (!made.ok) {
            notes.push(`room ${index + 1}: ${made.error}`);
            return false;
          }
          extraRooms.push(made.value.slug);
        }
        await page.goto(`${web}/rooms/new`);
        return opened(page, notes, ["[data-testid=new-room-full-close]"], "the at-the-cap dialog");
      },
      after: async () => {
        for (const slug of extraRooms.splice(0)) await control.rooms.remove(slug).catch(() => undefined);
      },
    },
    // Dialogs (--dialogs): on a phone held sideways (390px of height) the button that acts must
    // stay reachable and clear of the notch ("dialog actions"). Two earlier probes are left out:
    // chat-delete found no chat menu, and the Telegram sheet's /settings#channels never answered at
    // 844x390, which stalled every later shot.
    {
      name: "routine-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: homes[CHIEF] ? `/bots/${CHIEF}` : null,
      ready: () => CHAT_READY,
      prepare: async (page, _width, notes) => {
        if (!(await clickFirst(page, ['[aria-label="Toggle details"]', "[data-testid=chat-pill-toggle]", "[data-testid=chat-header-pill] button"]))) {
          notes.push("no Bot panel toggle");
          return false;
        }
        await sleep(1500);
        if (!(await clickFirst(page, ["[data-testid=routine-row]"]))) {
          await page.evaluate(`(() => { const b = [...document.querySelectorAll("button")].find((x) => /^More/.test((x.textContent ?? "").trim()) && x.getBoundingClientRect().height > 0 && x.closest("[data-testid=details-pane],[data-testid=details-drawer]")); b?.click(); return Boolean(b); })()`);
          await sleep(900);
          if (!(await clickFirst(page, ["[data-testid=routine-row]"]))) {
            notes.push("no routine row");
            return false;
          }
        }
        return opened(page, notes, ["[data-testid=routine-dialog]"], "the routine dialog");
      },
    },
    {
      // A dialog whose words are not in a scrolling DialogPanel: its footer is what a short screen hides.
      name: "remove-app-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: "/apps",
      ready: () => ["[data-testid=app-card]", "[data-testid=main-pane]"],
      prepare: async (page, _width, notes) => {
        // Gmail's card opens its page by its name (AppCard's first button).
        const named = await page.evaluate(`(() => { const card = [...document.querySelectorAll("[data-testid=app-card]")].find((el) => /Gmail/.test(el.textContent ?? "")); const button = card?.querySelector("button"); button?.click(); return Boolean(button); })()`);
        if (!named || !(await firstOf(page, ["[data-testid=detail-remove]"], 15_000)) || !(await clickFirst(page, ["[data-testid=detail-remove]"]))) {
          notes.push("no Remove");
          return false;
        }
        return opened(page, notes, ["[data-testid=confirm-remove-app]"], "the remove dialog");
      },
    },
    {
      name: "discard-dialog",
      dialog: true,
      // Last: an edit left unsaved under a dialog holds every later navigation.
      finale: true,
      path: homes[INBOX] ? `/bots/${INBOX}/edit?section=profile` : null,
      ready: () => ["[data-testid=bot-panel-subpage][data-page=profile] [data-testid=save-bot]", "[data-testid=main-pane]"],
      prepare: async (page, _width, notes) => {
        const typed = await page.evaluate(`(() => { const el = document.querySelector("[data-testid=bot-panel-subpage] input"); if (!el) return false; el.focus(); el.select(); return true; })()`);
        if (!typed) {
          notes.push("no name field");
          return false;
        }
        await page.send("Input.insertText", { text: "Inbox Helper" });
        await sleep(500);
        if (!(await clickFirst(page, ['[data-testid=bot-panel-subpage] [aria-label="Back"]', '[aria-label="Back"]']))) {
          notes.push("no Back");
          return false;
        }
        return opened(page, notes, ["[data-testid=discard-dialog]"], "the discard dialog");
      },
    },
  ];
  return SURFACES;
}
