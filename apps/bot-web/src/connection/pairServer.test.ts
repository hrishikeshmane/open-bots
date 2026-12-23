// @vitest-environment jsdom
/** Connecting again: the new key replaces the old one, with its server's sign-in, before anything else goes to that port. */
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ servers: {} as Record<string, string>, asked: [] as Array<string>, ran: [] as Array<string>, during: null as (() => void) | null }));
vi.mock("@open-bots/bot-kit/control", async (original) => ({
  ...(await original<object>()),
  askServerPort: async ({ token }: { token: string }) => (state.asked.push(token), { answer: "yes", since: null }),
}));
vi.mock("@open-bots/t3-adapter", async (original) => ({ ...(await original<object>()), savedServers: () => Object.entries(state.servers).map(([environmentId, httpBaseUrl]) => ({ environmentId, httpBaseUrl })) }));
vi.mock("./client", () => ({ t3: { servers: { pair: "pair", remove: "remove", retry: "retry" } } }));
vi.mock("../lib/commands", () => ({
  runCommand: async (command: string, input: unknown) => {
    state.ran.push(command === "pair" ? command : `${command} ${String(input)}`);
    if (command === "remove") delete state.servers[String(input)];
    if (command !== "pair") return { ok: true, value: undefined };
    state.during?.();
    state.servers.env = "http://127.0.0.1:4773";
    return { ok: true, value: "env" };
  },
}));

const { launcherKeyOfThisPage, readLauncherControl, setLauncherControl } = await import("./control");
const { pairServer } = await import("./pairServer");
const { askServer } = await import("./serverPort");
const URL_ = "http://127.0.0.1:4779";
const OLD = `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}`;
const NEW = `obb_brw_${"b".repeat(16)}.${"t".repeat(43)}`;
const HOST = "http://127.0.0.1:4773";
const input = { pairingUrl: `http://127.0.0.1:5173/pair?host=${encodeURIComponent(HOST)}#token=X` };

beforeEach(() => {
  window.localStorage.clear();
  Object.assign(state, { servers: { env: HOST }, asked: [], ran: [], during: null });
  setLauncherControl("env", { url: URL_, token: OLD });
});

describe("connecting a browser again", () => {
  it("saves the new key in the old one's place, and the connection tries again with it", async () => {
    expect(await pairServer(input, { url: URL_, token: NEW })).toMatchObject({ ok: true, value: "env" });
    expect(readLauncherControl("env")?.token).toBe(NEW);
    expect(launcherKeyOfThisPage("env")).toEqual({ url: URL_, token: NEW });
    expect(state.ran).toEqual(["pair", "retry env"]);
    await askServer(HOST);
    expect(state.asked).toEqual([NEW]);
  });

  it("what the old connection wanted to send meanwhile is never sent by the new key's yes", async () => {
    let said: Promise<unknown> = Promise.resolve();
    state.during = () => (said = askServer(HOST).then(() => "sent", (error: { answer: string }) => error.answer));
    await pairServer(input, { url: URL_, token: NEW });
    expect(await said).toBe("busy");
    expect(state.asked).toEqual([]);
  });

  it("a first connection has no sign-in to replace: it goes on as soon as its key is saved", async () => {
    setLauncherControl("env", null);
    state.servers = {};
    let said: Promise<unknown> = Promise.resolve();
    state.during = () => {
      state.servers.env = HOST;
      said = askServer(HOST).then(() => "sent", (error: { answer: string }) => error.answer);
    };
    await pairServer(input, { url: URL_, token: NEW });
    expect(await said).toBe("sent");
    expect(state.asked).toEqual([NEW]);
  });

  it("another server saved at that address goes, with its key; one elsewhere stays", async () => {
    Object.assign(state.servers, { gone: "http://localhost:4773", elsewhere: "http://127.0.0.1:4999" });
    for (const id of ["gone", "elsewhere"]) setLauncherControl(id, { url: URL_, token: OLD });
    await pairServer(input, { url: URL_, token: NEW });
    expect(state.ran).toEqual(["pair", "remove gone", "retry env"]);
    expect([readLauncherControl("gone"), readLauncherControl("elsewhere")?.token]).toEqual([null, OLD]);
  });
});
