// @vitest-environment jsdom
/**
 * The guard (keptDataGuard.ts): a session the server refuses deletes what this browser kept of
 * that server (the chat cache, the Bot directory, the remembered names), once, live or on the
 * first try after a load; a connection the server accepts is written down.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

type Connection = { phase: string; ready: boolean; error: string | null; errorReason?: string | null; retryAt: number | null } | null;

const mocks = vi.hoisted(() => ({ connections: new Map<string, unknown>(), list: null as unknown, runCommand: vi.fn(async () => ({ ok: true, value: undefined })) }));
vi.mock("./client", () => ({
  t3: {
    servers: {
      // The registry keys an atom by identity: hand it the very atom the test sets.
      get listAtom() {
        return mocks.list;
      },
      connectionAtom: (id: string) => mocks.connections.get(id),
      dropCache: { label: "t3-adapter:servers:dropCache" },
    },
  },
}));
vi.mock("../lib/commands", () => ({ runCommand: mocks.runCommand }));

const { Atom } = await import("effect/reactivity");
const { appAtomRegistry } = await import("../lib/atomRegistry");
const { forgetKept, isSignedOut, mayKeep } = await import("./keptData");
const { keepPicture, keptPicture, showPicture } = await import("./keptPictures");
const { watchKeptData } = await import("./keptDataGuard");
const { writeDirectorySnapshot } = await import("../lib/bots/directorySnapshot");
const { knownName, rememberName } = await import("../lib/bots/knownNames");

const listAtom = Atom.make({ isReady: true, servers: [] as Array<{ environmentId: string }> }).pipe(Atom.keepAlive);
mocks.list = listAtom;
const connected: Connection = { phase: "connected", ready: true, error: null, errorReason: null, retryAt: null };
const refused: Connection = { phase: "blocked", ready: false, error: "401", errorReason: "authentication", retryAt: null };
const down: Connection = { phase: "retrying", ready: false, error: "ECONNREFUSED", errorReason: "network", retryAt: 1 };
const LISTING = { root: "/bots", roots: ["/bots"], bots: [{ botId: "trip-bot", folder: true, state: null, problem: null, revision: "r1" }], taken: ["trip-bot"] };
const directoryKey = (environmentId: string) => `openbots:bot-directory:v1:${environmentId}`;

let count = 0;
let stop: () => void = () => undefined;
function server(connection: Connection) {
  count += 1;
  const environmentId = `guard-${count}`;
  const atom = Atom.make<Connection>(connection).pipe(Atom.keepAlive);
  mocks.connections.set(environmentId, atom);
  appAtomRegistry.set(listAtom, { isReady: true, servers: [{ environmentId }] });
  writeDirectorySnapshot(environmentId, { listing: LISTING as never, specs: [] });
  rememberName("trip-bot", "Marlow");
  return { environmentId, set: (next: Connection) => appAtomRegistry.set(atom, next) };
}
const drops = () => (mocks.runCommand.mock.calls as unknown as ReadonlyArray<readonly [{ readonly label: string }, string]>).filter(([command]) => command.label === "t3-adapter:servers:dropCache").map(([, id]) => id);

beforeEach(() => {
  window.localStorage.clear();
  mocks.runCommand.mockClear();
});
afterEach(() => stop());

describe("what a server's answer does to what this browser kept", () => {
  it("signed out while open: the chat cache, the Bot directory and the remembered names go at once", () => {
    const env = server(connected);
    stop = watchKeptData();
    expect(mayKeep(env.environmentId)).toBe(true);
    expect(drops()).toEqual([]);
    env.set(refused);
    expect(drops()).toEqual([env.environmentId]);
    expect(window.localStorage.getItem(directoryKey(env.environmentId))).toBeNull();
    expect(knownName("trip-bot")).toBeNull();
    expect(isSignedOut(env.environmentId)).toBe(true);
    expect(mayKeep(env.environmentId)).toBe(false);
  });

  it("the pictures its chats showed go from this page's memory too, one still loading included; another server's stay", async () => {
    const revoked: Array<string> = [];
    let made = 0;
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => `blob:kept-${(made += 1)}`, revokeObjectURL: (url: string) => void revoked.push(url) }));
    const env = server(connected);
    stop = watchKeptData();
    const picture = async () => new Blob(["png"]);
    const mine = await keepPicture(env.environmentId, "a", picture);
    showPicture(env.environmentId, "a");
    const other = await keepPicture("another", "a", picture);
    let arrive: (blob: Blob) => void = () => undefined;
    const loading = keepPicture(env.environmentId, "b", () => new Promise((resolve) => (arrive = resolve)));
    env.set(refused);
    expect(revoked).toEqual([mine]);
    arrive(new Blob(["png"]));
    await expect(loading).rejects.toThrow("signed out");
    expect([keptPicture(env.environmentId, "a"), keptPicture(env.environmentId, "b"), keptPicture("another", "a")]).toEqual([null, null, other]);
    // Forget (Disconnect this browser) is the same.
    forgetKept("another");
    expect(keptPicture("another", "a")).toBeNull();
    expect(revoked).toEqual([mine, other]);
    vi.unstubAllGlobals();
  });

  it("a session refused on the first try after a load does the same", () => {
    const env = server(refused);
    stop = watchKeptData();
    expect(drops()).toEqual([env.environmentId]);
    expect(window.localStorage.getItem(directoryKey(env.environmentId))).toBeNull();
  });

  it("deletes once per sign-out, not on every retry the server refuses", () => {
    const env = server(connected);
    stop = watchKeptData();
    env.set(refused);
    env.set({ ...refused!, phase: "retrying" });
    env.set(refused);
    expect(drops()).toEqual([env.environmentId]);
  });

  it("a computer that is only out of reach deletes nothing", () => {
    const env = server(connected);
    stop = watchKeptData();
    env.set(down);
    expect(drops()).toEqual([]);
    expect(window.localStorage.getItem(directoryKey(env.environmentId))).not.toBeNull();
    expect(mayKeep(env.environmentId)).toBe(true);
  });

  it("a browser the launcher doesn't know any more is told nothing: what it kept goes after its week all the same", () => {
    const env = server(connected);
    stop = watchKeptData();
    // Its page sends nothing without a yes, so its connection never gets further than this.
    env.set({ ...down!, phase: "connecting", error: null });
    env.set(down);
    expect(mayKeep(env.environmentId)).toBe(true);
    expect(mayKeep(env.environmentId, Date.now() + 7.1 * 24 * 3_600_000)).toBe(false);
  });

  it("connected again after a sign-out: the browser may keep again, and a later sign-out deletes again", () => {
    const env = server(refused);
    stop = watchKeptData();
    env.set(connected);
    expect(isSignedOut(env.environmentId)).toBe(false);
    expect(mayKeep(env.environmentId)).toBe(true);
    env.set(refused);
    expect(drops()).toEqual([env.environmentId, env.environmentId]);
  });
});
