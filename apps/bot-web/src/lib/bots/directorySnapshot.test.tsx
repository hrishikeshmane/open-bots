// @vitest-environment jsdom
/**
 * The Bot directory an earlier page load kept (directorySnapshot.ts): the roster and a Bot's chat
 * paint from it before the launcher and the server answer, it settles nothing (a Bot is never
 * missing because of it), and it goes with the launcher token.
 */
import { RegistryContext } from "@effect/atom-react";
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import { until } from "../until.testing";

type ListResult = { ok: true; value: unknown } | { ok: false; status: number; error: string };

const mocks = vi.hoisted(() => ({
  control: { current: null as null | { url: string; token: string; environmentId: string } },
  shells: new Map<string, unknown>(),
  connections: new Map<string, unknown>(),
  listBots: { current: (async () => ({ ok: false, status: 0, error: "unreachable" })) as (control?: { readonly token: string }) => Promise<ListResult> },
  read: { current: { ok: false, error: "not connected" } as { ok: true; value: { contents: string } } | { ok: false; error: string } },
  runCommand: vi.fn(),
}));

vi.mock("../../connection/client", () => ({
  t3: {
    shell: { atom: (environmentId: string) => mocks.shells.get(environmentId) },
    servers: { connectionAtom: (environmentId: string | null) => mocks.connections.get(environmentId ?? "") },
    files: { read: { label: "t3-adapter:files:read" } },
  },
}));
vi.mock("../commands", () => ({ runCommand: mocks.runCommand }));
vi.mock("@open-bots/bot-kit/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  makeControlClient: (control: { readonly token: string }) => ({ listBots: () => mocks.listBots.current(control) }),
}));
vi.mock("../../connection/control", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  readLauncherControl: () => mocks.control.current,
  useLauncherControl: () => mocks.control.current,
  launcherControlClient: (control?: { readonly token: string }) => ({ listBots: () => mocks.listBots.current(control ?? mocks.control.current ?? undefined) }),
  isPhoneCredential: () => false,
}));
vi.mock("../../connection/hooks", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useActiveEnvironment: () => (mocks.control.current ? { environmentId: mocks.control.current.environmentId } : null),
  useShellState: () => null,
}));

const { Atom } = await import("effect/reactivity");
const { appAtomRegistry } = await import("../atomRegistry");
const { setLauncherControl } = await vi.importActual<typeof import("../../connection/control")>("../../connection/control");
const { botSpecState, KEPT_READS_PER_STEP, refreshBotDirectory, useBotDirectory, useCreatesInProgress } = await import("./directory");
const { readDirectorySnapshot, writeDirectorySnapshot, SNAPSHOT_MAX_CHARS } = await import("./directorySnapshot");

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const ROOT = "/bots";
const specText = (name: string) => JSON.stringify({ specVersion: 1, id: "trip-bot", version: "1.0.0", name, description: "Plans trips.", avatar: { shape: "squircle", color: "#0f9d8a" }, persona: { soul: "", rules: "Be brief." }, provenance: { createdWith: "test" } });
const LISTING = { root: ROOT, roots: [ROOT], bots: [{ botId: "trip-bot", folder: true, state: null, problem: null, revision: "r1" }], taken: ["trip-bot"] };
const EMPTY_LISTING = { root: ROOT, roots: [ROOT], bots: [], taken: [] };
const UNREACHABLE: ListResult = { ok: false, status: 0, error: "unreachable" };
const keyOf = (environmentId: string) => `openbots:bot-directory:v1:${environmentId}`;

let environment = 0;
/** A fresh server per test (the directory's state is per server), with or without a kept directory. */
function server(input: { readonly kept: "bot" | "none"; readonly connected: boolean; readonly shell: "cached" | "live"; readonly withProject?: boolean }) {
  environment += 1;
  const environmentId = `kept-${environment}`;
  const project = { id: `p-${environment}`, title: "Marlow", workspaceRoot: `${ROOT}/trip-bot`, defaultModel: null, updatedAt: "2026-12-11T00:00:00.000Z" };
  const thread = { id: `t-${environment}`, projectId: project.id, title: "Marlow", pinnedAt: "2026-12-11T00:00:00.000Z", archivedAt: null };
  const shellOf = (status: string, withProject: boolean) => ({ status, loaded: true, projects: withProject ? [project] : [], threads: withProject ? [thread] : [], archivedThreads: [], error: null });
  const shell = Atom.make(shellOf(input.shell, input.withProject ?? true)).pipe(Atom.keepAlive);
  const connection = Atom.make<{ readonly ready: boolean } | null>({ ready: input.connected }).pipe(Atom.keepAlive);
  mocks.shells.set(environmentId, shell);
  mocks.connections.set(environmentId, connection);
  mocks.control.current = { url: "http://127.0.0.1:1", token: "t", environmentId };
  if (input.kept === "bot") writeDirectorySnapshot(environmentId, { listing: LISTING as never, specs: [{ workspaceRoot: project.workspaceRoot, projectId: project.id, expected: null, contents: specText("Marlow") }] });
  return {
    environmentId,
    connect: () => appAtomRegistry.set(connection, { ready: true }),
    setShell: (status: string, withProject = input.withProject ?? true) => appAtomRegistry.set(shell, shellOf(status, withProject)),
  };
}

function mount() {
  const seen: Array<{ status: string; confirmed: boolean; bots: ReadonlyArray<string>; spec: string | null }> = [];
  function Probe() {
    const directory = useBotDirectory();
    const record = directory.records[0];
    seen.push({
      status: directory.status,
      confirmed: directory.confirmed,
      bots: directory.records.map((entry) => entry.spec?.name ?? entry.slug),
      spec: record === undefined ? null : botSpecState(directory, record).status,
    });
    return null;
  }
  const host = document.createElement("div");
  const root = createRoot(host);
  act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
  return { seen, now: () => seen.at(-1)!, unmount: () => act(() => root.unmount()) };
}

/** Real time passes (for a check that nothing happens in it: a read not made, a Bot not dropped). */
const settle = async (ms = 40) => {
  await act(async () => await new Promise((resolve) => setTimeout(resolve, ms)));
};
/** The bot.json reads of this test's own server (one an earlier test's page asked for may land late). */
const fileReads = () =>
  mocks.runCommand.mock.calls.filter(([command, input]) => (command as { label: string }).label === "t3-adapter:files:read" && (input as { environmentId: string }).environmentId === `kept-${environment}`).length;

mocks.runCommand.mockImplementation(async () => mocks.read.current);

afterEach(() => {
  mocks.runCommand.mockClear();
  mocks.listBots.current = async () => UNREACHABLE;
  mocks.read.current = { ok: false, error: "not connected" };
});

describe("the Bot directory an earlier page load kept", () => {
  it("shows its Bots by name while the launcher and the server are out of reach, and settles nothing", async () => {
    server({ kept: "bot", connected: false, shell: "cached" });
    const view = mount();
    // The first render already has the Bot: nothing was asked yet.
    expect(view.seen[0]).toEqual({ status: "loading", confirmed: false, bots: ["Marlow"], spec: "ready" });
    await settle();
    expect(view.now()).toEqual({ status: "loading", confirmed: false, bots: ["Marlow"], spec: "ready" });
    expect(fileReads()).toBe(0);
    view.unmount();
  });

  it("with no kept copy, shows nothing until the launcher answers (as before)", async () => {
    server({ kept: "none", connected: false, shell: "cached" });
    const view = mount();
    expect(view.seen[0]).toMatchObject({ bots: [], confirmed: false });
    view.unmount();
  });

  it("never says a kept Bot is gone before the launcher answers in this page load", async () => {
    // The server's live shell has no project for it: deleted elsewhere, or not listed yet.
    const stack = server({ kept: "bot", connected: true, shell: "live", withProject: false });
    let answer: (result: ListResult) => void = () => undefined;
    mocks.listBots.current = () => new Promise<ListResult>((resolve) => (answer = resolve));
    const view = mount();
    await settle();
    expect(view.now()).toMatchObject({ status: "loading", confirmed: false });
    // The launcher's own listing: now the absence is the server's word.
    await act(async () => answer({ ok: true, value: EMPTY_LISTING }));
    stack.setShell("live", false);
    await until("the launcher's empty listing is the page's", () => view.now().status === "ready");
    expect(view.now()).toEqual({ status: "ready", confirmed: true, bots: [], spec: null });
    view.unmount();
  });

  it("reads each kept bot.json again once the server is connected, and shows what changed", async () => {
    const stack = server({ kept: "bot", connected: false, shell: "cached" });
    mocks.listBots.current = async () => ({ ok: true, value: LISTING });
    const view = mount();
    await settle();
    expect(view.now().bots).toEqual(["Marlow"]);
    expect(fileReads()).toBe(0);
    mocks.read.current = { ok: true, value: { contents: specText("Marlowe") } };
    act(() => stack.connect());
    stack.setShell("live");
    await until("the re-read bot.json's name shows", () => view.now().bots[0] === "Marlowe");
    expect(fileReads()).toBe(1);
    expect(view.now()).toEqual({ status: "ready", confirmed: true, bots: ["Marlowe"], spec: "ready" });
    view.unmount();
  });

  it("reads many kept bot.json files again a step at a time, at idle moments, never all at once as the connection comes up", async () => {
    const stack = server({ kept: "bot", connected: false, shell: "cached" });
    const kept = 2 * KEPT_READS_PER_STEP + 5;
    const others = Array.from({ length: kept - 1 }, (_, index) => ({ workspaceRoot: `${ROOT}/bot-${index}`, projectId: `p-many-${index}`, expected: null, contents: specText(`Bot ${index}`) }));
    writeDirectorySnapshot(stack.environmentId, { listing: LISTING as never, specs: [...readDirectorySnapshot(stack.environmentId)!.specs, ...others] });
    const idle: Array<() => void> = [];
    const runIdle = () => act(() => idle.shift()?.());
    vi.stubGlobal("requestIdleCallback", (task: () => void) => idle.push(task));
    try {
      const view = mount();
      await settle();
      expect(fileReads()).toBe(0);
      act(() => stack.connect());
      // The connection's own task reads none of them: the open chat's load goes first.
      expect(fileReads()).toBe(0);
      runIdle();
      expect(fileReads()).toBe(KEPT_READS_PER_STEP);
      runIdle();
      expect(fileReads()).toBe(2 * KEPT_READS_PER_STEP);
      runIdle();
      expect(fileReads()).toBe(kept);
      expect(idle).toHaveLength(0);
      view.unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("keeps the launcher's listing and each bot.json it read, without the install's salt", async () => {
    const stack = server({ kept: "none", connected: true, shell: "live" });
    mocks.listBots.current = async () => ({ ok: true, value: { ...LISTING, destinationSalt: "a".repeat(64) } });
    mocks.read.current = { ok: true, value: { contents: specText("Marlow") } };
    const view = mount();
    await until("the listing and the bot.json are kept", () => readDirectorySnapshot(stack.environmentId)?.specs.length === 1);
    const kept = readDirectorySnapshot(stack.environmentId);
    expect(kept?.listing.bots.map((bot) => bot.botId)).toEqual(["trip-bot"]);
    expect(kept?.listing.destinationSalt).toBeUndefined();
    expect(kept?.specs.map((spec) => JSON.parse(spec.contents).name)).toEqual(["Marlow"]);
    view.unmount();
  });

  it("does not keep a folder the server said has no bot.json", async () => {
    const stack = server({ kept: "none", connected: true, shell: "live" });
    mocks.listBots.current = async () => ({ ok: true, value: LISTING });
    mocks.read.current = { ok: false, error: "File not found: bot.json" };
    const view = mount();
    await until("the listing is kept after the refused read", () => fileReads() > 0 && readDirectorySnapshot(stack.environmentId) !== null);
    expect(readDirectorySnapshot(stack.environmentId)?.specs).toEqual([]);
    view.unmount();
  });

  it("a launcher that refuses this browser's token shows nothing kept and keeps nothing", async () => {
    const stack = server({ kept: "bot", connected: false, shell: "cached" });
    mocks.listBots.current = async () => ({ ok: false, status: 401, error: "unauthorized" });
    const view = mount();
    await until("the refusal reaches the page", () => view.now().status === "no-control");
    expect(view.now()).toMatchObject({ status: "no-control", bots: [] });
    expect(window.localStorage.getItem(keyOf(stack.environmentId))).toBeNull();
    view.unmount();
  });

  it("goes when the launcher token is dropped (Forget, Disconnect this browser, Sign out)", () => {
    const stack = server({ kept: "bot", connected: false, shell: "cached" });
    expect(window.localStorage.getItem(keyOf(stack.environmentId))).not.toBeNull();
    setLauncherControl(stack.environmentId, null);
    expect(window.localStorage.getItem(keyOf(stack.environmentId))).toBeNull();
  });

  it("a copy that is not a directory, or is too large, is dropped", () => {
    window.localStorage.setItem(keyOf("bad"), JSON.stringify({ listing: { root: 1 }, specs: [] }));
    expect(readDirectorySnapshot("bad")).toBeNull();
    expect(window.localStorage.getItem(keyOf("bad"))).toBeNull();
    writeDirectorySnapshot("big", { listing: LISTING as never, specs: [] });
    writeDirectorySnapshot("big", { listing: LISTING as never, specs: [{ workspaceRoot: "/bots/x", projectId: "p", expected: null, contents: "x".repeat(SNAPSHOT_MAX_CHARS) }] });
    expect(window.localStorage.getItem(keyOf("big"))).toBeNull();
  });
});

describe("the creates in progress a cut-off create is settled by", () => {
  function mountCreates() {
    const seen: Array<{ creating: string | null; listedAt: number | null }> = [];
    function Probe() {
      // The roster reads the listing (its driver); the finisher only watches what it found.
      useBotDirectory();
      const { creating, listedAt } = useCreatesInProgress();
      seen.push({ creating, listedAt });
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    return { now: () => seen.at(-1)!, unmount: () => act(() => root.unmount()) };
  }

  it("are only the launcher's current answer: none while a re-read is in flight or the launcher is out of reach, never the listing kept from before", async () => {
    server({ kept: "none", connected: true, shell: "live" });
    mocks.listBots.current = async () => ({ ok: true, value: { ...LISTING, creating: ["old-cut"] } });
    const view = mountCreates();
    await until("the first listing's create shows", () => view.now().creating !== null);
    const first = view.now();
    expect(first.creating === null ? null : JSON.parse(first.creating)).toEqual([{ slug: "old-cut", projectIds: [] }]);
    expect(typeof first.listedAt).toBe("number");
    // The launcher stops (a create pressed now makes a folder this listing can't know about).
    let answer: (result: ListResult) => void = () => undefined;
    mocks.listBots.current = () => new Promise<ListResult>((resolve) => (answer = resolve));
    const reading = refreshBotDirectory();
    await until("the re-read takes the old answer down", () => view.now().creating === null);
    expect(view.now(), "while the re-read is in flight").toEqual({ creating: null, listedAt: null });
    await act(async () => answer(UNREACHABLE));
    await reading;
    await settle();
    expect(view.now(), "while the launcher is out of reach").toEqual({ creating: null, listedAt: null });
    // It is back: its own answer, read after the create, lists the new folder.
    mocks.listBots.current = async () => ({ ok: true, value: { ...LISTING, creating: ["old-cut", "new-cut"] } });
    await act(async () => await refreshBotDirectory());
    await until("the launcher's new answer shows", () => view.now().creating !== null);
    const back = view.now();
    expect(back.creating === null ? null : JSON.parse(back.creating).map((entry: { slug: string }) => entry.slug)).toEqual(["old-cut", "new-cut"]);
    expect(back.listedAt).toBeGreaterThan(first.listedAt!);
    view.unmount();
  });
});

describe("a new launcher token for the same computer", () => {
  /** The roster, re-rendered on demand (a saved token re-renders it in the app). */
  function mountRoster() {
    const seen: Array<{ status: string; bots: ReadonlyArray<string> }> = [];
    function Probe() {
      const directory = useBotDirectory();
      seen.push({ status: directory.status, bots: directory.records.map((entry) => entry.slug) });
      return null;
    }
    const host = document.createElement("div");
    const root = createRoot(host);
    const render = () => act(() => root.render(createElement(RegistryContext.Provider, { value: appAtomRegistry }, createElement(Probe))));
    render();
    return { now: () => seen.at(-1)!, rerender: render, unmount: () => act(() => root.unmount()) };
  }
  const OLD = "t";
  const NEW = "obb_brw_new";

  for (const order of ["refused while the swap is still on its way", "refused after the new token is saved"] as const) {
    it(`lists the Bots with the new token when the old one's listing is ${order}`, async () => {
      const stack = server({ kept: "none", connected: true, shell: "live" });
      let refuse: (() => void) | null = null;
      mocks.listBots.current = (control) =>
        control?.token === NEW ? Promise.resolve({ ok: true, value: LISTING }) : new Promise<ListResult>((resolve) => (refuse = () => resolve({ ok: false, status: 401, error: "unauthorized" })));
      const view = mountRoster();
      await until("the old token's listing is asked for", () => refuse !== null);
      const swap = () => {
        mocks.control.current = { url: "http://127.0.0.1:1", token: NEW, environmentId: stack.environmentId };
        view.rerender();
      };
      if (order === "refused while the swap is still on its way") {
        await act(async () => refuse!());
        await until("the old token's refusal reaches the page", () => view.now().status === "no-control");
        swap();
      } else {
        swap();
        await act(async () => refuse!());
      }
      await until("the new token's listing shows", () => view.now().bots.length === 1);
      // Listed (its bot.json is still being read: "loading"), not "connect this browser again".
      expect(view.now()).toEqual({ status: "loading", bots: ["trip-bot"] });
      view.unmount();
    });
  }
});
