// @vitest-environment jsdom
/**
 * Typing on while the next chat opens (the address changes first, the page some time later, its
 * message box later still): every key is the next chat's, in order, and none of them edits, sends
 * or answers anything in the chat being left.
 */
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Navigate, Outlet, RouterProvider, type AnyRouter } from "@tanstack/react-router";
import { act, use, useEffect, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { MainHostProps } from "../registry/types";

/** What each chat's box holds, what it sent, what its card's letter keys heard, and which chats still load. */
const drafts: Record<string, string> = {};
const sent: Array<string> = [];
const answers: Array<string> = [];
const loading = new Set<string>();
const offline = new Set<string>();
/** Chats the router has, but whose first drawing takes a while. */
const drawing = new Map<string, Promise<void>>();
const redraw = new Set<() => void>();
const goHome = vi.hoisted(() => vi.fn());

/** One view a chat, as the chat pages are keyed. */
function FakeChat(props: MainHostProps) {
  return <Chat key={props.params.slug} slug={props.params.slug ?? ""} />;
}

function Chat({ slug }: { readonly slug: string }) {
  const wait = drawing.get(slug);
  if (wait !== undefined) use(wait);
  const [shut, setShut] = useState(() => loading.has(slug));
  const [away, setAway] = useState(() => offline.has(slug));
  useEffect(() => {
    const draw = () => {
      setShut(loading.has(slug));
      setAway(offline.has(slug));
    };
    redraw.add(draw);
    const letters = (event: KeyboardEvent) => event.target instanceof HTMLButtonElement && answers.push(`${slug}:${event.key}`);
    document.addEventListener("keydown", letters);
    return () => {
      redraw.delete(draw);
      document.removeEventListener("keydown", letters);
    };
  }, [slug]);
  return (
    <div data-slug={slug} data-testid="chat">
      <button data-testid="card">A</button>
      <textarea
        data-loading={shut ? "" : undefined}
        data-testid="composer-input"
        defaultValue={drafts[slug] ?? ""}
        disabled={shut || away}
        onChange={(event) => void (drafts[slug] = event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          sent.push(`${slug}:${event.currentTarget.value}`);
        }}
      />
    </div>
  );
}

/** A side chat's address that turns out to be the home chat's (BotSideChatPage): it goes there, once it knows. */
let known: () => void = () => {};
function SideChat(props: MainHostProps) {
  const [home, setHome] = useState(false);
  useEffect(() => void (known = () => setHome(true)), []);
  return home ? <Navigate params={{ slug: props.params.slug } as never} replace to={"/bots/$slug" as never} /> : <p data-testid="chat-loading">Loading</p>;
}

vi.mock("../../features", () => ({
  registry: {
    features: [],
    sidebar: { top: [], main: [], footer: [] },
    details: [],
    commands: [{ id: "go-home", title: "Go home", shortcut: "g h", palette: false, run: () => goHome() }],
    toolbar: { start: [], end: [] },
    paletteSources: [],
    overlays: [],
    mainHosts: [{ path: "/", component: () => <div data-testid="home" /> }, { path: "/bots/$slug", component: FakeChat }, { path: "/bots/$slug/chats/$threadId", component: SideChat }, { path: "/rooms/$slug", component: FakeChat }],
  },
}));
vi.mock("../../features/connection/launcher", async (importOriginal) => ({ ...(await importOriginal<object>()), useLauncher: () => ({ state: "ok", info: null }) }));
vi.mock("./CommandPalette", () => ({ CommandPalette: () => null }));
vi.mock("./DetailsPane", () => ({ DetailsPane: () => null, DetailsPanelLead: () => null, DetailsPanelTools: () => null }));
vi.mock("./Sidebar", () => ({
  Sidebar: () => (
    <div>
      <button data-testid="row">Ben</button>
      <input data-testid="filter" />
    </div>
  ),
}));
vi.mock("./VersionSkewBanner", () => ({ VersionSkewBanner: () => null }));
vi.mock("./ServerLinksBanner", () => ({ ServerLinksBanner: () => null }));
vi.mock("./Toolbar", () => ({ SheetDone: () => null }));
let finePointer = true;
Object.defineProperty(window, "innerWidth", { configurable: true, value: 1440 });
window.matchMedia = ((query: string) => ({ matches: finePointer && query === "(pointer: fine)", media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;

const { AppShell } = await import("./AppShell");
const { dropHeldWords, HELD_WORDS_MS } = await import("../../connection/heldWords");
const { forgetKept, markSignedOut } = await import("../../connection/keptData");
const { hostedPage } = await import("./mainHost");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
let router: AnyRouter;
/** Lets the pages that wait open. */
let open: () => void = () => {};
let gate: Promise<void> | null = null;

const settle = async () => {
  for (let round = 0; round < 6; round += 1) await act(async () => await new Promise((resolve) => setTimeout(resolve, 10)));
};

async function mount(initial: string) {
  const top = createRootRoute({ component: Outlet });
  const shell = createRoute({ getParentRoute: () => top, id: "shell", component: AppShell });
  // The next chat's page waits on `gate`, as it does on a slow computer: the address is already its own.
  const wait = async () => void (await gate);
  router = createRouter({
    routeTree: top.addChildren([
      shell.addChildren([
        createRoute({ getParentRoute: () => shell, path: "/", component: hostedPage() }),
        createRoute({ getParentRoute: () => shell, path: "/bots/$slug", component: hostedPage(), loader: wait }),
        createRoute({ getParentRoute: () => shell, path: "/rooms/$slug", component: hostedPage(), loader: wait, parseParams: (raw: { slug: string }) => ({ slug: raw.slug.toLowerCase() }) }),
        createRoute({ getParentRoute: () => shell, path: "/bots/$slug/chats/$threadId", component: hostedPage() }),
      ]),
    ]),
    history: createMemoryHistory({ initialEntries: [initial] }),
    defaultPendingMs: 60_000,
  });
  const host = document.createElement("div");
  document.body.append(host);
  await act(async () => {
    root = createRoot(host);
    root.render(<RouterProvider router={router} />);
  });
  await settle();
}

/** Presses a chat's row: the address changes, the page waits. */
async function leaveFor(to: string) {
  gate = new Promise((resolve) => (open = resolve));
  void act(() => void router.navigate({ to }));
  await settle();
}
async function arrive() {
  await act(async () => open());
  await settle();
}

const q = <T extends HTMLElement = HTMLElement>(id: string) => document.querySelector<T>(`[data-testid=${id}]`)!;
const box = () => q<HTMLTextAreaElement>("composer-input");
/** Keys as a browser sends them: to what has the focus, which a character then changes unless someone took it. */
const press = (keys: ReadonlyArray<string>, init: KeyboardEventInit = {}) => {
  for (const key of keys)
    act(() => {
      const target = document.activeElement ?? document.body;
      const taken = !target.dispatchEvent(new KeyboardEvent("keydown", { key, code: /^[a-z]$/u.test(key) ? `Key${key.toUpperCase()}` : key, bubbles: true, cancelable: true, ...init }));
      const now = document.activeElement;
      if (taken || key.length !== 1 || !(now instanceof HTMLTextAreaElement || now instanceof HTMLInputElement) || now.disabled) return;
      now.setRangeText(key, now.selectionStart ?? 0, now.selectionEnd ?? 0, "end");
      now.dispatchEvent(new Event("input", { bubbles: true }));
    });
};
const type = (text: string) => press([...text]);

beforeEach(() => {
  for (const slug of Object.keys(drafts)) delete drafts[slug];
  sent.length = 0;
  answers.length = 0;
  loading.clear();
  offline.clear();
  drawing.clear();
  gate = null;
  finePointer = true;
  goHome.mockClear();
  dropHeldWords();
  window.localStorage.clear();
});
afterEach(() => {
  vi.useRealTimers();
  act(() => root?.unmount());
  root = null;
  document.body.replaceChildren();
});

describe("typing while the next chat opens", () => {
  it("gives the next chat every key, in order, and leaves the one before as it was", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    type("half");
    await leaveFor("/bots/ben");
    expect(q("chat").dataset.slug).toBe("ana");
    type("hi Ben");
    press(["Backspace", "Backspace"]);
    // However long the page takes: the leaving chat never has the address as its own.
    await act(async () => await new Promise((resolve) => setTimeout(resolve, 1300)));
    type("n!");
    expect(box().value).toBe("half");
    await arrive();
    expect(q("chat").dataset.slug).toBe("ben");
    expect(box().value).toBe("hi Bn!");
    expect(drafts).toEqual({ ana: "half", ben: "hi Bn!" });
    expect(document.activeElement).toBe(box());
    type("?");
    expect(box().value).toBe("hi Bn!?");
  });

  it("holds them while the next chat is drawn too, after the router has arrived", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    let drawn = () => {};
    drawing.set("ben", new Promise((resolve) => (drawn = resolve)));
    await act(async () => void router.navigate({ to: "/bots/ben" }));
    await settle();
    expect(router.state.status).toBe("idle");
    expect(q("chat").dataset.slug).toBe("ana");
    type("hi");
    expect(box().value).toBe("");
    await act(async () => drawn());
    await settle();
    expect(q("chat").dataset.slug).toBe("ben");
    expect(box().value).toBe("hi");
  });

  it("Enter sends nothing on the way: not the draft of the chat being left, nor words no box has shown", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    type("not yet");
    await leaveFor("/bots/ben");
    press(["Enter"]);
    type("hi");
    press(["Enter"]);
    type("there");
    press(["Enter"]);
    await arrive();
    expect(sent).toEqual([]);
    expect(box().value).toBe("hi\nthere");
    expect(drafts.ana).toBe("not yet");
  });

  it("a space between two words is kept when the box opens right after it", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    type("half");
    await leaveFor("/bots/ben");
    type(" ");
    await arrive();
    type("a thought");
    expect(drafts).toEqual({ ana: "half", ben: " a thought" });
  });

  it("no key acts on a card of the chat being left, its letters included", async () => {
    await mount("/bots/ana");
    act(() => q("card").focus());
    await leaveFor("/bots/ben");
    press(["Enter"]);
    type("a");
    await arrive();
    expect(answers).toEqual([]);
    expect(box().value).toBe("a");
  });

  it("goes after the draft the next chat already has, its first space included, and to a group chat as well", async () => {
    drafts.team = "agenda:";
    await mount("/bots/ana");
    act(() => box().focus());
    await leaveFor("/rooms/team");
    type(" ship it");
    await arrive();
    expect(box().value).toBe("agenda: ship it");
  });

  it("the box takes the focus with the words on a touch screen with a keyboard too, but never from a field in use", async () => {
    finePointer = false;
    await mount("/bots/ana");
    await leaveFor("/bots/ben");
    type("hi");
    await arrive();
    expect(document.activeElement).toBe(box());
    type(" Ben");
    expect(box().value).toBe("hi Ben");
    await leaveFor("/bots/cy");
    expect(q("chat").dataset.slug).toBe("ben");
    type("one more");
    act(() => q("filter").focus());
    await arrive();
    expect(box().value).toBe("one more");
    expect(document.activeElement).toBe(q("filter"));
  });

  it("a change of mind: words wait for their chat, and typing for another lets them go", async () => {
    await mount("/bots/ana");
    await leaveFor("/bots/ben");
    type("for Ben");
    await leaveFor("/bots/cy");
    await arrive();
    expect(box().value).toBe("");
    await leaveFor("/bots/ben");
    await arrive();
    expect(box().value).toBe("for Ben");
    await leaveFor("/bots/dee");
    type("for Dee");
    await leaveFor("/bots/eve");
    type("for Eve");
    await arrive();
    expect(box().value).toBe("for Eve");
    await leaveFor("/bots/dee");
    await arrive();
    expect(box().value).toBe("");
  });

  it("an input method's text stays in the chat being left, as its draft, and is never sent there", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    await leaveFor("/bots/ben");
    const composing = new KeyboardEvent("keydown", { key: "n", keyCode: 229, isComposing: true, bubbles: true, cancelable: true });
    act(() => void box().dispatchEvent(composing));
    expect(composing.defaultPrevented).toBe(false);
    act(() => {
      box().setRangeText("\u4f60\u597d", 0, 0, "end");
      box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    press(["Enter"]);
    await arrive();
    expect(sent).toEqual([]);
    expect(drafts).toEqual({ ana: "\u4f60\u597d" });
    expect(box().value).toBe("");
  });

  it("words typed for an address that only leads to the chat go along with it", async () => {
    await mount("/bots/ana");
    await act(async () => void router.navigate({ to: "/bots/ben/chats/home-1" }));
    await settle();
    expect(q("chat-loading")).not.toBeNull();
    type("hello");
    await act(async () => known());
    await settle();
    expect(q("chat").dataset.slug).toBe("ben");
    expect(box().value).toBe("hello");
  });

  it("a paste goes to the next chat too", async () => {
    await mount("/bots/ana");
    act(() => box().focus());
    await leaveFor("/bots/ben");
    const paste = new Event("paste", { bubbles: true, cancelable: true });
    Object.defineProperty(paste, "clipboardData", { value: { getData: () => "a link", files: [] } });
    act(() => void box().dispatchEvent(paste));
    expect(paste.defaultPrevented).toBe(true);
    await arrive();
    expect(box().value).toBe("a link");
  });

  it("a field elsewhere keeps its keys, a row its Enter, and shortcuts their modifiers", async () => {
    await mount("/bots/ana");
    await leaveFor("/bots/ben");
    act(() => q("filter").focus());
    type("be");
    expect(q<HTMLInputElement>("filter").value).toBe("be");
    act(() => q("row").focus());
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    q("row").dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    act(() => box().focus());
    const jump = new KeyboardEvent("keydown", { key: "1", metaKey: true, bubbles: true, cancelable: true });
    box().dispatchEvent(jump);
    expect(jump.defaultPrevented).toBe(false);
    await arrive();
    expect(box().value).toBe("");
  });
});

describe("typing while the shown chat's message box still says Loading…", () => {
  const loaded = async (slug: string) => {
    loading.delete(slug);
    await act(async () => redraw.forEach((draw) => draw()));
    await settle();
  };

  it("holds the keys, a row still focused by the click included, and hands them over as it opens", async () => {
    loading.add("ben");
    await mount("/bots/ana");
    act(() => q("row").focus());
    await leaveFor("/bots/ben");
    type("hi ");
    await arrive();
    expect(box().disabled).toBe(true);
    type("Ben");
    expect(box().value).toBe("");
    await loaded("ben");
    expect(box().value).toBe("hi Ben");
    expect(drafts.ben).toBe("hi Ben");
    expect(document.activeElement).toBe(box());
  });

  it("g then h still goes Home; a g that comes to nothing is typed, even when the box opens in between", async () => {
    loading.add("ana");
    await mount("/bots/ana");
    type("gh");
    expect(goHome).toHaveBeenCalledTimes(1);
    type("go");
    await loaded("ana");
    expect(box().value).toBe("go");
  });

  it("a first g still waiting for its next key when the box opens is typed with that key", async () => {
    loading.add("ana");
    await mount("/bots/ana");
    type("g");
    await loaded("ana");
    expect(document.activeElement).toBe(box());
    type("o");
    expect(box().value).toBe("go");
  });

  it("a word that ends in g is whole when the box opens", async () => {
    loading.add("ana");
    await mount("/bots/ana");
    type("loading");
    await loaded("ana");
    expect(box().value).toBe("loading");
  });

  it("an address it can't match to the chat shown never shuts that chat's box once the page is there", async () => {
    await mount("/rooms/Team");
    act(() => box().focus());
    type("still here");
    expect(box().value).toBe("still here");
  });

  it("holds nothing for a box shut for a reason (archived, offline)", async () => {
    offline.add("ana");
    await mount("/bots/ana");
    type("hello");
    offline.delete("ana");
    await loaded("ana");
    expect(box().disabled).toBe(false);
    expect(box().value).toBe("");
  });

  it("words for a chat that turns out shut come out if it opens soon, and never later", async () => {
    for (const [slug, wait, shows] of [["ben", HELD_WORDS_MS - 1_000, "are you there"], ["cy", HELD_WORDS_MS + 1_000, ""]] as const) {
      offline.add(slug);
      await mount("/bots/ana");
      await leaveFor(`/bots/${slug}`);
      type("are you there");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      await act(async () => {
        open();
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(q("chat").dataset.slug).toBe(slug);
      expect(box().disabled).toBe(true);
      await act(async () => await vi.advanceTimersByTimeAsync(wait));
      offline.delete(slug);
      await act(async () => {
        redraw.forEach((draw) => draw());
        await vi.advanceTimersByTimeAsync(100);
      });
      expect(box().disabled).toBe(false);
      expect(box().value).toBe(shows);
      vi.useRealTimers();
      act(() => root?.unmount());
      root = null;
      document.body.replaceChildren();
    }
  });

  it("a chat on its way again keeps its words, however long it then takes", async () => {
    await mount("/bots/ana");
    await leaveFor("/bots/ben");
    type("for Ben");
    // Their minute starts as another chat is asked for; Ben's is again before it is over.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    void act(() => void router.navigate({ to: "/bots/cy" }));
    await act(async () => await vi.advanceTimersByTimeAsync(HELD_WORDS_MS - 1_000));
    void act(() => void router.navigate({ to: "/bots/ben" }));
    await act(async () => await vi.advanceTimersByTimeAsync(5_000));
    vi.useRealTimers();
    await arrive();
    expect(q("chat").dataset.slug).toBe("ben");
    expect(box().value).toBe("for Ben");
  });

  it("signing out, or removing the server, drops them; behind the signed-out screen nothing is held", async () => {
    for (const end of [markSignedOut, forgetKept]) {
      loading.add("ana");
      await mount("/bots/ana");
      type("a secret");
      act(() => end("env-1"));
      await loaded("ana");
      expect(box().value).toBe("");
      act(() => root?.unmount());
      root = null;
      document.body.replaceChildren();
    }
    loading.add("ana");
    await mount("/bots/ana");
    document.body.firstElementChild!.id = "root";
    document.body.firstElementChild!.setAttribute("inert", "");
    type("nor this");
    document.body.firstElementChild!.removeAttribute("inert");
    await loaded("ana");
    expect(box().value).toBe("");
  });
});
