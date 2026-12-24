// @vitest-environment jsdom
/**
 * OpenBot's first run (FirstRun.tsx): the Bot's two bubbles, the card of starter jobs (a labelled
 * group of real buttons; a tap or a key A to D picks; a job that needs an app says so), and the
 * import seam (firstRunImport.ts): no bubble while it returns null, one more bubble when it
 * returns a summary.
 */
import { FIRST_RUN_COPY, FIRST_RUN_START, firstRunBubbles, firstRunNoticed, type FirstRunBubble, type FirstRunFacts, type FirstRunImported, type FirstRunJob } from "@open-bots/bot-kit/bots";
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const imports = vi.hoisted(() => ({
  summary: null as FirstRunImported | null,
  answered: true,
  phone: false,
  replied: false as boolean | null,
  kept: [] as Array<string>,
  dismissed: 0,
  reads: [] as Array<{ botSlug: string; record?: boolean }>,
  // The other Bots on this install, and what the first run stored (with a launcher to store it on).
  others: [] as Array<{ slug: string }>,
  control: false,
  stored: [] as Array<(saved: never) => unknown>,
}));
vi.mock("./firstRunImport", () => ({
  firstRunBringIn: async (input: { botSlug: string; record?: boolean }) => (imports.reads.push(input), { summary: imports.summary, answered: imports.answered }),
  dismissFirstRunBringIn: () => void (imports.dismissed += 1),
  keepFirstRunImport: (_slug: string, markdown: string) => (imports.kept.push(markdown), { title: "Here's what came over from Claude Code:", bullets: ["1 new Bot: Reviewer"] }),
}));
// The import unit's card, as two buttons: what the first run does with its two answers is what is tested here.
vi.mock("../bring-in/BringInOffer", () => ({
  BringInOffer: (props: { onSummary?: (markdown: string) => void; onDismiss?: () => void; folded?: boolean }) =>
    createElement("div", { "data-testid": "bring-in-offer", "data-folded": String(props.folded) }, createElement("button", { "data-testid": "offer-done", onClick: () => props.onSummary?.("Here's what came over from Claude Code:\n\n- 1 new Bot: Reviewer\n\nAsk me about any of it.") }), createElement("button", { "data-testid": "offer-not-now", onClick: () => props.onDismiss?.() })),
}));
vi.mock("../../lib/bots", () => ({
  storeFirstRun: async (_control: unknown, _slug: string, update: (saved: never) => unknown) => (imports.stored.push(update), { ok: true }),
  useBotDirectory: () => ({ status: "ready", records: [{ slug: "openbot" }, ...imports.others] }),
}));
vi.mock("../../lib/connectors", () => ({ useExecutor: () => ({ status: "ready", value: { configured: false, reachable: false } }), useConnectorCatalog: () => ({ status: "loading" }) }));
vi.mock("../connectors/appsModel", () => ({ useAppCards: () => ({ cards: [], error: null, apps: [] }) }));
vi.mock("../connectors/AppCard", () => ({ connectCard: async () => undefined }));
vi.mock("../connectors/dialogStore", () => ({ openConnectApps: () => undefined }));
vi.mock("../../connection/control", () => ({ launcherControlClient: () => (imports.control ? {} : null), useIsPhoneCredential: () => imports.phone }));
vi.mock("../../lib/bots/knownNames", () => ({ botName: (record: { slug: string; spec: { name: string } | null }) => record.spec?.name ?? record.slug }));

// The app's shortcuts (on window), with no commands: what they do with a letter typed on the page is what counts here.
vi.mock("../index", () => ({ registry: { commands: [] } }));

const { FirstRunRow, useFirstRun } = await import("./FirstRun");
const { useGlobalShortcuts } = await import("../../app/shell/useGlobalShortcuts");
type Context = NonNullable<Parameters<typeof FirstRunRow>[0]["context"]>;

let root: Root | null = null;
let host: HTMLElement | null = null;
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  host = null;
  imports.summary = null;
  imports.answered = true;
  imports.phone = false;
  imports.replied = false;
  imports.kept = [];
  imports.dismissed = 0;
  imports.reads = [];
  imports.others = [];
  imports.control = false;
  imports.stored = [];
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NOTHING: FirstRunFacts = { connected: [], connectable: [], appsHere: true, otherBots: 0 };
const GMAIL = { slug: "gmail", name: "Gmail" };

function render(bubble: FirstRunBubble, context: Partial<Context> = {}) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  const full: Context = { pick: () => undefined, other: () => undefined, sending: null, error: null, cameOver: () => undefined, notNow: () => undefined, offerFolded: false, ...context };
  // As the feed draws it: each row in its keyed wrapper.
  act(() => root!.render(createElement("div", null, createElement("div", { "data-row-key": `first-run:${bubble.id}` }, createElement(FirstRunRow, { bubble, context: full })))));
  return host;
}
const bubble = (id: FirstRunBubble["id"], facts: FirstRunFacts = NOTHING) => firstRunBubbles(FIRST_RUN_START, { facts }).find((entry) => entry.id === id)!;
const rows = (view: HTMLElement) => [...view.querySelectorAll<HTMLButtonElement>("[data-testid=first-run-job]")];
/** A key pressed where the focus is (the page when nothing has it), as the browser sends it. */
const press = (key: string) => act(() => void (document.activeElement ?? document.body).dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true })));

describe("first-run bubbles", () => {
  it("say who the Bot is, then what it sees", () => {
    expect(render(bubble("hello")).textContent).toBe(FIRST_RUN_COPY.hello("OpenBot"));
    act(() => root?.unmount());
    expect(render(bubble("noticed")).textContent).toBe(firstRunNoticed(NOTHING));
  });
});

describe("the card of starter jobs", () => {
  it("stands alone on the first screen: the morning brief waits for the first reply (onboarding-2)", () => {
    const view = render(bubble("jobs"));
    expect(view.querySelector("[data-testid=brief-offer], [data-testid=first-run-brief]")).toBeNull();
    expect(view.textContent).not.toContain("brief each morning");
  });

  it("is a group named by its question, with three jobs and a last choice, all buttons", () => {
    const view = render(bubble("jobs"));
    const group = view.querySelector("[role=group]")!;
    expect(document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent).toBe(FIRST_RUN_COPY.question);
    const buttons = rows(view);
    expect(buttons.map((button) => button.tagName)).toEqual(["BUTTON", "BUTTON", "BUTTON", "BUTTON"]);
    expect(buttons.at(-1)!.textContent).toContain(FIRST_RUN_COPY.other);
    // The keys are hints: a screen reader reads the job, not "A".
    expect(buttons.map((button) => button.querySelector("[aria-hidden=true]")?.textContent)).toEqual(["A", "B", "C", "D"]);
    // Each letter is the row's mark, drawn under a finger too (theme.css hides only an unmarked kbd):
    // hidden, it left the jobs behind an empty column.
    expect(buttons.map((button) => button.querySelector("kbd")?.hasAttribute("data-mark"))).toEqual([true, true, true, true]);
  });

  it("a tap picks a job; the last choice hands over the composer", () => {
    const picked: Array<FirstRunJob["id"]> = [];
    let others = 0;
    const view = render(bubble("jobs"), { pick: (job) => picked.push(job.id), other: () => (others += 1) });
    act(() => rows(view)[1]!.click());
    act(() => rows(view)[3]!.click());
    expect(picked).toEqual(["plan"]);
    expect(others).toBe(1);
  });

  it("keys A to D pick while nothing is being typed", () => {
    const picked: Array<FirstRunJob["id"]> = [];
    let others = 0;
    render(bubble("jobs"), { pick: (job) => picked.push(job.id), other: () => (others += 1) });
    press("a");
    press("D");
    expect(picked).toEqual(["research"]);
    expect(others).toBe(1);
    // Typing in a field is typing, not picking.
    const field = document.createElement("textarea");
    document.body.append(field);
    field.focus();
    press("b");
    field.remove();
    expect(picked).toEqual(["research"]);
  });

  it("in the app, with the chat's message box under it, B picks the second job instead of being typed (QA a-02)", () => {
    const picked: Array<FirstRunJob["id"]> = [];
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const context: Context = { pick: (job) => picked.push(job.id), other: () => undefined, sending: null, error: null, cameOver: () => undefined, notNow: () => undefined, offerFolded: false };
    function App(props: { readonly card: boolean }) {
      useGlobalShortcuts({} as never);
      return createElement(
        "div",
        { "data-testid": "main-pane" },
        createElement("div", null, props.card ? createElement("div", { "data-row-key": "first-run:jobs" }, createElement(FirstRunRow, { bubble: bubble("jobs"), context })) : null),
        createElement("textarea", { "data-testid": "composer-input" }),
      );
    }
    // As in the app: the shell's shortcuts are listening before the card comes.
    act(() => root!.render(createElement(App, { card: false })));
    act(() => root!.render(createElement(App, { card: true })));
    expect(document.activeElement).toBe(document.body);
    press("b");
    expect(picked).toEqual(["plan"]);
    expect(document.activeElement).not.toBe(host.querySelector("[data-testid=composer-input]"));
  });

  it("keys do nothing once the chat has moved past the card", () => {
    const picked: Array<FirstRunJob["id"]> = [];
    const view = render(bubble("jobs"), { pick: (job) => picked.push(job.id) });
    const later = document.createElement("div");
    later.dataset.rowKey = "user:1";
    view.firstElementChild!.append(later);
    press("a");
    expect(picked).toEqual([]);
  });

  it("keys do nothing once the chat has moved past a card that sits in a box of older rows", () => {
    const picked: Array<FirstRunJob["id"]> = [];
    const view = render(bubble("jobs"), { pick: (job) => picked.push(job.id) });
    // As the feed's window groups older rows: the card's row in a box, the later rows beside the box.
    const feed = view.firstElementChild!;
    const box = document.createElement("div");
    box.setAttribute("data-feed-chunk", "");
    box.append(feed.firstElementChild!);
    feed.append(box);
    press("a");
    expect(picked).toEqual(["research"]);
    const later = document.createElement("div");
    later.dataset.rowKey = "user:1";
    feed.append(later);
    press("b");
    expect(picked).toEqual(["research"]);
  });

  it("says when a job needs an app first", () => {
    const view = render(bubble("jobs", { ...NOTHING, connectable: [GMAIL] }));
    expect(rows(view)[0]!.textContent).toContain(FIRST_RUN_COPY.needs("Gmail"));
  });

  it("holds while a pick is sent, and says why one wasn't", () => {
    const view = render(bubble("jobs"), { sending: "research", error: "Couldn't send that. Try again, or type it below." });
    expect(rows(view).every((button) => button.disabled)).toBe(true);
    expect(view.querySelector("[role=alert]")?.textContent).toMatch(/^Couldn't send that/);
  });
});

describe("a new Bot's hello (any Bot but OpenBot: bot-kit introHello)", () => {
  const studyBuddy = { slug: "study-buddy", homeThread: { id: "t1" }, spec: { name: "Study Buddy" }, state: { intro: { status: "pending" }, install: { source: { kind: "template", uri: "template:study-buddy" } } } };
  function Hello(props: { readonly record: unknown }) {
    const run = useFirstRun({ record: props.record as never, threadId: "t1", send: async () => true, focusComposer: () => undefined, replied: imports.replied });
    return createElement(
      "div",
      { "data-active": String(run.active) },
      run.rows.map((row: BotFeedRow) => (row.kind === "first-run" ? createElement("div", { "data-row-key": row.key, key: row.key }, createElement(FirstRunRow, { bubble: row.bubble, context: run.context })) : null)),
    );
  }
  async function mount(record: unknown) {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Hello, { record })));
    return host;
  }

  it("opens its chat on two lines in its own words: no card, nothing to answer", async () => {
    const view = await mount(studyBuddy);
    const shown = [...view.querySelectorAll<HTMLElement>("[data-testid=first-run]")];
    expect(shown.map((element) => [element.dataset.bubble, element.textContent])).toEqual([
      ["hello", "Hi, I'm Study Buddy. I explain things in plain words, quiz you, and keep track of what to go over again."],
      ["start", "What are you learning right now?"],
    ]);
    expect(view.querySelector("[role=group], button, fieldset")).toBeNull();
    expect(view.firstElementChild?.getAttribute("data-active")).toBe("true");
  });

  it("shows nothing when the hello was skipped, before the Bot's name is read, or in another chat", async () => {
    for (const record of [
      { ...studyBuddy, state: { ...studyBuddy.state, intro: { status: "skipped" } } },
      { ...studyBuddy, spec: null },
      { ...studyBuddy, homeThread: { id: "t-other" } },
    ]) {
      const view = await mount(record);
      expect(view.querySelectorAll("[data-testid=first-run]")).toHaveLength(0);
      expect(view.firstElementChild?.getAttribute("data-active")).toBe("false");
      act(() => root?.unmount());
      host?.remove();
    }
    root = null;
    host = null;
  });
});

describe("the import seam", () => {
  const seen = { slug: "openbot", homeThread: { id: "t1" }, spec: { name: "OpenBot" }, state: { firstRun: { script: "openbot", step: "bot-name" } } } as never;
  let record = seen;
  afterEach(() => void (record = seen));
  function Harness() {
    const run = useFirstRun({ record, threadId: "t1", send: async () => true, focusComposer: () => undefined, replied: imports.replied });
    return createElement(
      "div",
      null,
      run.rows.map((row: BotFeedRow) => (row.kind === "first-run" ? createElement("div", { "data-row-key": row.key, key: row.key }, createElement(FirstRunRow, { bubble: row.bubble, context: run.context })) : null)),
    );
  }
  async function mount() {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root!.render(createElement(Harness)));
    await act(async () => undefined);
    return [...host.querySelectorAll<HTMLElement>("[data-testid=first-run]")].map((element) => element.dataset.bubble);
  }

  it("shows no more bubbles while it returns null", async () => {
    expect(await mount()).toEqual(["hello", "noticed", "jobs"]);
  });

  it("shows its summary as one more Bot bubble after the card", async () => {
    imports.summary = { title: "Here's what I brought in:", bullets: ["2 Bots", "Your notes"] };
    expect(await mount()).toEqual(["hello", "noticed", "jobs", "imported"]);
    const shown = host!.querySelector<HTMLElement>("[data-bubble=imported]")!;
    expect(shown.querySelector("p")?.textContent).toBe("Here's what I brought in:");
    expect([...shown.querySelectorAll("li")].map((item) => item.textContent)).toEqual(["2 Bots", "Your notes"]);
  });

  const shownRows = () => [...host!.querySelectorAll<HTMLElement>("[data-bubble]")].map((element) => element.dataset.bubble);
  const tap = (testid: string) => act(async () => void host!.querySelector<HTMLButtonElement>(`[data-testid=${testid}]`)!.click());

  it("offers to bring in what the owner had under the card, on the computer, until it is answered", async () => {
    imports.answered = false;
    await mount();
    expect(shownRows()).toEqual(["hello", "noticed", "jobs", "bring-in"]);
    // The computer may record an answer only this browser has.
    expect(imports.reads).toEqual([{ botSlug: "openbot", record: true }]);
    await tap("offer-not-now");
    expect(shownRows()).toEqual(["hello", "noticed", "jobs"]);
    expect(imports.dismissed).toBe(1);
  });

  it("folds the offer to its line once a reply has come, and not before", async () => {
    imports.answered = false;
    await mount();
    const folded = () => host!.querySelector<HTMLElement>("[data-testid=bring-in-offer]")!.dataset.folded;
    expect(folded()).toBe("false");
    act(() => root?.unmount());
    host?.remove();
    imports.replied = true;
    await mount();
    expect(folded()).toBe("true");
    expect(shownRows()).toContain("bring-in");
  });

  it("what came over replaces the offer as the Bot's next bubble, and is kept for a reload", async () => {
    imports.answered = false;
    await mount();
    await tap("offer-done");
    expect(shownRows()).toEqual(["hello", "noticed", "jobs", "imported"]);
    expect(host!.querySelector("[data-bubble=imported] p")?.textContent).toBe("Here's what came over from Claude Code:");
    expect(imports.kept).toHaveLength(1);
  });

  it("an offer not answered stays after the owner's first message, until it is (QA a-03, d-02)", async () => {
    imports.answered = false;
    record = { slug: "openbot", homeThread: { id: "t1" }, spec: { name: "OpenBot" }, state: { firstRun: { script: "openbot", step: "done", skipped: true, at: "2026-12-14T09:00:00.000Z" } } } as never;
    await mount();
    expect(shownRows()).toEqual(["hello", "noticed", "bring-in"]);
    await tap("offer-not-now");
    expect(shownRows()).toEqual(["hello", "noticed"]);
    expect(imports.dismissed).toBe(1);
  });

  it("what the Bot said it saw keeps its words: seven Bots later it still says what it said (QA a-04)", async () => {
    const said = "I'm your only Bot so far, and no apps are connected yet.";
    imports.others = Array.from({ length: 7 }, (_, index) => ({ slug: `bot-${index}` }));
    record = { slug: "openbot", homeThread: { id: "t1" }, spec: { name: "OpenBot" }, state: { firstRun: { script: "openbot", step: "done", noticed: said, at: "2026-12-14T09:00:00.000Z" } } } as never;
    await mount();
    expect(host!.querySelector("[data-bubble=noticed]")?.textContent).toBe(said);
  });

  it("keeps the words it shows when none were kept yet, so they never change after", async () => {
    imports.control = true;
    await mount();
    const kept = imports.stored.map((update) => update({ script: "openbot", step: "bot-name" } as never)).find((next) => next !== null) as { noticed?: string } | undefined;
    expect(kept?.noticed).toBe(firstRunNoticed(NOTHING));
    // Once: the view doesn't write it again while the stored state catches up.
    await act(async () => undefined);
    expect(imports.stored).toHaveLength(1);
    expect(host!.querySelector("[data-bubble=noticed]")?.textContent).toBe(firstRunNoticed(NOTHING));
  });

  it("never offers it on a phone", async () => {
    imports.answered = false;
    imports.phone = true;
    await mount();
    expect(shownRows()).toEqual(["hello", "noticed", "jobs"]);
    // Nor records an answer from one (the launcher keeps that for the computer).
    expect(imports.reads.every((read) => read.record === false)).toBe(true);
  });
});
