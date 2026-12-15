// @vitest-environment jsdom
/**
 * A Bot's chat on a page load (qa-fresh L-01): the directory (`~/lib/bots`) and `useBotBySlug`
 * against a server whose connection comes up after the page has its cached shell and the
 * launcher's listing. "Not connected yet", "the read failed", "the folder has no bot.json" and
 * "there is no such Bot" are four different facts: only the last two may ever read as missing.
 */
import { RegistryContext } from "@effect/atom-react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

type Connection = { readonly ready: boolean } | null;
type Shell = { readonly status: string; readonly loaded: boolean; readonly projects: ReadonlyArray<unknown>; readonly threads: ReadonlyArray<unknown>; readonly archivedThreads: ReadonlyArray<unknown>; readonly error: null };

const mocks = vi.hoisted(() => ({
  control: { current: null as null | { url: string; token: string; environmentId: string } },
  shells: new Map<string, unknown>(),
  connections: new Map<string, unknown>(),
  listing: { current: null as unknown },
  /** What the next bot.json reads answer, by call (the last one repeats). */
  reads: { current: [] as Array<{ ok: true; value: { contents: string } } | { ok: false; error: string }> },
  runCommand: vi.fn(),
  removeBotFolder: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("../../connection/client", () => ({
  t3: {
    shell: { atom: (environmentId: string) => mocks.shells.get(environmentId) },
    servers: { connectionAtom: (environmentId: string | null) => mocks.connections.get(environmentId ?? "") },
    files: { read: { label: "t3-adapter:files:read" } },
  },
}));
vi.mock("../../lib/commands", () => ({ runCommand: mocks.runCommand }));
vi.mock("@open-bots/bot-kit/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  makeControlClient: () => ({ listBots: async () => ({ ok: true, value: mocks.listing.current }), removeBotFolder: mocks.removeBotFolder }),
}));
vi.mock("../../connection/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readLauncherControl: () => mocks.control.current,
  useLauncherControl: () => mocks.control.current,
  launcherControlClient: () => ({ listBots: async () => ({ ok: true, value: mocks.listing.current }) }),
  isPhoneCredential: () => false,
}));
vi.mock("../../lib/toast", () => ({ toast: mocks.toast }));
vi.mock("../../connection/hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useActiveEnvironment: () => (mocks.control.current ? { environmentId: mocks.control.current.environmentId } : null),
  useShellState: () => null,
}));

const { Atom } = await import("effect/reactivity");
const { appAtomRegistry } = await import("../../lib/atomRegistry");
const { retryBotJsons, useBotDirectory } = await import("../../lib/bots");
const { useBotBySlug } = await import("./useBot");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/bots";
const SPEC = JSON.stringify({ specVersion: 1, id: "trip-bot", version: "1.0.0", name: "Marlow", description: "Plans trips.", avatar: { shape: "squircle", color: "#0f9d8a" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } });
const NOT_CONNECTED = { ok: false as const, error: "my-computer is not connected." };

let environment = 0;
/** A fresh server per test (the directory's state is per server): its shell, connection and listing. */
function server(input: { readonly connected: boolean; readonly shell: "cached" | "live"; readonly withProject?: boolean; readonly deleting?: boolean }) {
  environment += 1;
  const environmentId = `env-${environment}`;
  const project = { id: `p-${environment}`, title: "Marlow", workspaceRoot: `${ROOT}/trip-bot`, defaultModel: null, updatedAt: "2026-12-11T00:00:00.000Z" };
  const thread = { id: `t-${environment}`, projectId: project.id, title: "Marlow", pinnedAt: "2026-12-11T00:00:00.000Z", archivedAt: null };
  const shellOf = (status: string, withProject: boolean): Shell => ({ status, loaded: true, projects: withProject ? [project] : [], threads: withProject ? [thread] : [], archivedThreads: [], error: null });
  const shell = Atom.make<Shell>(shellOf(input.shell, input.withProject ?? true)).pipe(Atom.keepAlive);
  const connection = Atom.make<Connection>({ ready: input.connected }).pipe(Atom.keepAlive);
  mocks.shells.set(environmentId, shell);
  mocks.connections.set(environmentId, connection);
  mocks.control.current = { url: "http://127.0.0.1:1", token: "t", environmentId };
  mocks.listing.current = { root: ROOT, bots: [{ botId: "trip-bot", folder: true, state: null, problem: null, revision: "r1", ...(input.deleting ? { deleting: true } : {}) }], taken: [] };
  return {
    connect: (ready = true) => appAtomRegistry.set(connection, { ready }),
    setShell: (status: string, withProject = input.withProject ?? true) => appAtomRegistry.set(shell, shellOf(status, withProject)),
  };
}

/** What `/bots/trip-bot` resolves to, rendered as the chat page reads it. */
function mount() {
  const seen: Array<{ status: string; name?: string; error?: string }> = [];
  function Probe() {
    const resolution = useBotBySlug("trip-bot");
    seen.push(resolution.status === "ready" ? { status: "ready", name: resolution.bot.identity.name } : resolution.status === "unreadable" ? { status: "unreadable", error: resolution.error } : { status: resolution.status });
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
  return { seen, now: () => seen.at(-1)!, unmount: () => act(() => root.unmount()) };
}

/** Real time passes (for a check that nothing happens in it: a read not made, a delete not asked). */
const settle = async (ms = 40) => {
  await act(async () => await new Promise((resolve) => setTimeout(resolve, ms)));
};
/**
 * Waits for what a test expects to happen (a read's answer reaches the page through a promise
 * chain and the directory's 16 ms re-join timer, `bumpSpecsSoon`): a fixed sleep for it lost the
 * race on a loaded machine. Fails by name, before the test's own limit, if it never comes.
 */
const until = async (what: string, done: () => boolean, ms = 3_000) => {
  const deadline = Date.now() + ms;
  while (!done()) {
    if (Date.now() > deadline) throw new Error(`never happened within ${ms} ms: ${what}`);
    await settle(5);
  }
};
const status = (view: { readonly now: () => { readonly status: string } }, wanted: string) => () => view.now().status === wanted;
const fileReads = () => mocks.runCommand.mock.calls.filter(([command]) => (command as { label: string }).label === "t3-adapter:files:read").length;

mocks.runCommand.mockImplementation(async () => (mocks.reads.current.length > 1 ? mocks.reads.current.shift()! : mocks.reads.current[0]!));

afterEach(() => {
  mocks.runCommand.mockClear();
});

describe("a Bot's chat while the server's connection comes up (qa-fresh L-01)", () => {
  it("waits for the connection without asking, never says missing, and opens by itself once it is up", async () => {
    const stack = server({ connected: false, shell: "cached" });
    // A read before the connection would fail at once; none may be made.
    mocks.reads.current = [NOT_CONNECTED, { ok: true, value: { contents: SPEC } }];
    const view = mount();
    await settle();
    expect(view.now()).toEqual({ status: "loading" });
    expect(fileReads()).toBe(0);
    // Up: read once, no focus or visibility event needed.
    mocks.reads.current = [{ ok: true, value: { contents: SPEC } }];
    act(() => stack.connect());
    stack.setShell("live");
    await until("the chat opens once the connection is up", status(view, "ready"));
    expect(view.now()).toEqual({ status: "ready", name: "Marlow" });
    expect(fileReads()).toBe(1);
    expect(view.seen.some((entry) => entry.status === "missing")).toBe(false);
    view.unmount();
  });

  it("a read that fails while connected is tried again, shown as failed after two, never as missing; Retry opens it", async () => {
    server({ connected: true, shell: "live" });
    mocks.reads.current = [{ ok: false, error: "permission denied" }];
    const view = mount();
    await settle();
    // One failure: tried again in a second, still loading.
    expect(view.now()).toEqual({ status: "loading" });
    await until("the read shows as failed after its retry a second later", status(view, "unreadable"));
    expect(view.now()).toEqual({ status: "unreadable", error: "permission denied" });
    expect(fileReads()).toBe(2);
    expect(view.seen.some((entry) => entry.status === "missing")).toBe(false);
    mocks.reads.current = [{ ok: true, value: { contents: SPEC } }];
    act(() => retryBotJsons(mocks.control.current!.environmentId as never));
    await until("Retry opens the chat", status(view, "ready"));
    expect(view.now()).toEqual({ status: "ready", name: "Marlow" });
    view.unmount();
  });

  it("a connection that drops during a read waits for it again instead of counting a failure", async () => {
    const stack = server({ connected: true, shell: "live" });
    let answer: (value: unknown) => void = () => undefined;
    mocks.runCommand.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)));
    const view = mount();
    await settle();
    act(() => stack.connect(false));
    answer(NOT_CONNECTED);
    await settle(1100);
    expect(view.now()).toEqual({ status: "loading" });
    expect(fileReads()).toBe(1);
    mocks.reads.current = [{ ok: true, value: { contents: SPEC } }];
    act(() => stack.connect(true));
    await until("the chat opens once the connection is back", status(view, "ready"));
    expect(view.now()).toEqual({ status: "ready", name: "Marlow" });
    view.unmount();
  });

  it("a folder the server says has no bot.json is missing", async () => {
    server({ connected: true, shell: "live" });
    mocks.reads.current = [{ ok: false, error: "File not found: bot.json" }];
    const view = mount();
    await until("a folder with no bot.json reads as missing", status(view, "missing"));
    expect(view.now()).toEqual({ status: "missing" });
    view.unmount();
  });

  it("a Bot the cached shell has no project for is loading until the server's shell is live, then missing", async () => {
    const stack = server({ connected: false, shell: "cached", withProject: false });
    const view = mount();
    await settle();
    expect(view.now()).toEqual({ status: "loading" });
    act(() => stack.connect());
    stack.setShell("live", false);
    await until("a Bot the live shell has no project for reads as missing", status(view, "missing"));
    expect(view.now()).toEqual({ status: "missing" });
    view.unmount();
  });
});

describe("a delete cut off after the server's part (QA a-01)", () => {
  /** The directory's Bots, as the sidebar reads them. */
  function mountDirectory() {
    const seen: Array<ReadonlyArray<string>> = [];
    function Probe() {
      seen.push(useBotDirectory().records.map((record) => record.slug));
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    return { seen, unmount: () => act(() => root.unmount()) };
  }

  afterEach(() => {
    mocks.removeBotFolder.mockReset();
    mocks.toast.mockReset();
  });

  it("never shows the Bot, and finishes its delete by itself once the server is live (one folder delete, then it is gone)", async () => {
    server({ connected: true, shell: "live", withProject: false, deleting: true });
    mocks.removeBotFolder.mockImplementation(async () => {
      mocks.listing.current = { root: ROOT, bots: [], taken: [] };
      return { ok: true, value: { deleted: true } };
    });
    const view = mountDirectory();
    const other = mountDirectory();
    await until("the cut-off delete finishes and says so", () => mocks.toast.mock.calls.length > 0 && view.seen.at(-1)?.length === 0);
    expect(view.seen.some((slugs) => slugs.includes("trip-bot"))).toBe(false);
    expect(mocks.removeBotFolder).toHaveBeenCalledTimes(1);
    expect(mocks.removeBotFolder).toHaveBeenCalledWith("trip-bot");
    expect(mocks.toast).toHaveBeenCalledWith({ title: "Deleted trip-bot" });
    expect(view.seen.at(-1)).toEqual([]);
    other.unmount();
    view.unmount();
  });

  it("says so with Retry when the folder delete fails, and tries again on Retry", async () => {
    server({ connected: true, shell: "live", withProject: false, deleting: true });
    mocks.removeBotFolder.mockResolvedValueOnce({ ok: false, status: 409, error: "refusing to delete a folder with a git checkout in it: code/.git" });
    const view = mountDirectory();
    await until("the failed folder delete says so", () => mocks.toast.mock.calls.length > 0);
    expect(mocks.toast).toHaveBeenCalledTimes(1);
    const shown = mocks.toast.mock.calls[0]![0] as { type: string; title: string; actionProps: { onClick: () => void } };
    expect(shown).toMatchObject({ type: "error", title: "Couldn't finish deleting trip-bot", description: "refusing to delete a folder with a git checkout in it: code/.git" });
    mocks.removeBotFolder.mockResolvedValueOnce({ ok: true, value: { deleted: true } });
    shown.actionProps.onClick();
    await until("Retry asks for the folder delete again", () => mocks.removeBotFolder.mock.calls.length >= 2);
    expect(mocks.removeBotFolder).toHaveBeenCalledTimes(2);
    view.unmount();
  });

  it("leaves a Bot alone whose project is still there (its delete failed on the server): whole, shown, never deleted", async () => {
    server({ connected: true, shell: "live", withProject: true, deleting: true });
    mocks.reads.current = [{ ok: true, value: { contents: SPEC } }];
    const view = mountDirectory();
    await until("the Bot whose project is still there is shown", () => view.seen.at(-1)?.join() === "trip-bot");
    // Time for a delete that must not come (a wrong one would follow the listing's answer at once).
    await settle();
    expect(view.seen.at(-1)).toEqual(["trip-bot"]);
    expect(mocks.removeBotFolder).not.toHaveBeenCalled();
    view.unmount();
  });

  it("waits for the server's live shell: a cached one without the project proves nothing", async () => {
    server({ connected: false, shell: "cached", withProject: false, deleting: true });
    const view = mountDirectory();
    await settle();
    expect(mocks.removeBotFolder).not.toHaveBeenCalled();
    view.unmount();
  });
});
