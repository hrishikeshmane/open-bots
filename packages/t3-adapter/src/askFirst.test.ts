import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { makeServerGate, onIpv4, onThisComputer } from "./askFirst.ts";

/** A browser's WebSocket as far as the gate uses one, opened and closed by the test. */
class FakeSocket extends EventTarget {
  readyState = 0;
  binaryType = "blob";
  readonly sent: Array<unknown> = [];
  readonly url: string;
  constructor(url: string) {
    super();
    this.url = url;
  }
  open() {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
  send(data: unknown) {
    this.sent.push(data);
  }
}

const SERVER = "http://127.0.0.1:4773";
const SOCKET = "ws://127.0.0.1:4773/ws?wsTicket=secret";
/** Lets every settled promise run. */
const settle = async () => {
  for (let turn = 0; turn < 10; turn += 1) await Promise.resolve();
};

function setup(answer: () => Promise<void>) {
  const asked: Array<string> = [];
  const sent: Array<string> = [];
  const sockets: Array<FakeSocket> = [];
  const state = { answer };
  const gate = makeServerGate({
    askFirst: (url) => {
      asked.push(url);
      return state.answer();
    },
    fetch: (async (input: string | Request) => {
      sent.push(typeof input === "string" ? input : input.url);
      return new Response("{}");
    }) as typeof globalThis.fetch,
    openSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket as unknown as WebSocket;
    },
  });
  return { gate, asked, sent, sockets, state };
}
const yes = async () => {};
const no = async () => Promise.reject(new Error("another program has its port"));
const silent = async () => Promise.reject(Object.assign(new Error("nobody answered"), { unanswered: true }));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("nothing goes to a server until the app says it may", () => {
  it("a request, an upload's or a file's address, and a socket are each asked about, and a no sends nothing", async () => {
    const { gate, asked, sent, sockets } = setup(no);
    await expect(gate.fetch(`${SERVER}/api/x`, { headers: { authorization: "Bearer b" } })).rejects.toThrow("another program");
    await expect(gate.before(`${SERVER}/api/assets/signed`)).rejects.toThrow("another program");
    const socket = gate.socket(SOCKET);
    const seen: Array<string> = [];
    socket.addEventListener("error", () => seen.push("error"));
    socket.addEventListener("close", () => seen.push("close"));
    await settle();
    expect(asked).toHaveLength(3);
    expect(sent).toEqual([]);
    expect(sockets).toEqual([]);
    // To its reader it is a socket that failed to open, so the connection tries again at its own pace.
    expect(seen).toEqual(["error", "close"]);
    expect(socket.readyState).toBe(3);
  });

  it("nobody answering is a no too", async () => {
    const { gate, sent, sockets } = setup(silent);
    await expect(gate.fetch(`${SERVER}/api/x`)).rejects.toThrow("nobody answered");
    gate.socket(SOCKET);
    await settle();
    expect([...sent, ...sockets]).toEqual([]);
  });

  it("a yes sends, and each request after it is asked about again while no socket is open", async () => {
    const { gate, asked, sent } = setup(yes);
    await gate.fetch(`${SERVER}/api/x`);
    await gate.fetch(new Request(`${SERVER}/api/y`));
    expect(asked).toHaveLength(2);
    expect(sent).toEqual([`${SERVER}/api/x`, `${SERVER}/api/y`]);
  });

  it("a request given up while it was being asked about is not sent", async () => {
    const { gate, sent } = setup(yes);
    const controller = new AbortController();
    const request = gate.fetch(`${SERVER}/api/x`, { signal: controller.signal });
    controller.abort();
    await expect(request).rejects.toThrow();
    expect(sent).toEqual([]);
  });

  it("a socket reads as connecting until the yes, then hands over its listeners, its type and what is sent", async () => {
    const { gate, sockets } = setup(yes);
    const socket = gate.socket(SOCKET) as unknown as WebSocket;
    const seen: Array<string> = [];
    socket.binaryType = "arraybuffer";
    socket.addEventListener("open", () => seen.push("open"));
    const dropped = () => seen.push("dropped");
    socket.addEventListener("open", dropped);
    socket.removeEventListener("open", dropped);
    expect(socket.readyState).toBe(0);
    expect(() => socket.send("early")).toThrow("still connecting");
    await settle();
    expect(sockets[0]?.binaryType).toBe("arraybuffer");
    sockets[0]!.open();
    socket.send("hello");
    expect(seen).toEqual(["open"]);
    expect(sockets[0]!.sent).toEqual(["hello"]);
  });

  it("a socket closed before the yes is never opened", async () => {
    const { gate, sockets } = setup(yes);
    gate.socket(SOCKET).close();
    await settle();
    expect(sockets).toEqual([]);
  });
});

describe("an open socket stands for the server", () => {
  const open = async (kit: ReturnType<typeof setup>) => {
    kit.gate.socket(SOCKET);
    await settle();
    const socket = kit.sockets.at(-1)!;
    socket.open();
    await settle();
    return socket;
  };

  it("after a second yes right after it opened: no question for each request, until it closes", async () => {
    const kit = setup(yes);
    const socket = await open(kit);
    expect(kit.asked).toHaveLength(2);
    await kit.gate.fetch(`${SERVER}/api/x`);
    await kit.gate.before(`${SERVER}/api/assets/a`);
    expect(kit.asked).toHaveLength(2);
    socket.close();
    kit.state.answer = no;
    await expect(kit.gate.fetch(`${SERVER}/api/y`)).rejects.toThrow("another program");
    expect(kit.sent).toEqual([`${SERVER}/api/x`]);
  });

  it("not once it is closing: the server may be gone before the browser says it closed", async () => {
    const kit = setup(yes);
    const socket = await open(kit);
    socket.readyState = 2;
    kit.state.answer = no;
    await expect(kit.gate.fetch(`${SERVER}/api/y`)).rejects.toThrow("another program");
  });

  it("not for another server", async () => {
    const kit = setup(yes);
    await open(kit);
    kit.state.answer = no;
    await expect(kit.gate.fetch("http://127.0.0.1:4999/api/x")).rejects.toThrow("another program");
  });

  it("a no once it is open closes it: what accepted it wasn't the server", async () => {
    const kit = setup(yes);
    kit.gate.socket(SOCKET);
    await settle();
    kit.state.answer = no;
    kit.sockets[0]!.open();
    await settle();
    expect(kit.sockets[0]!.readyState).toBe(3);
    await expect(kit.gate.fetch(`${SERVER}/api/x`)).rejects.toThrow("another program");
  });

  it("a second yes that came late says nothing about who accepted it: requests stay asked about", async () => {
    const kit = setup(yes);
    let late: () => void = () => {};
    kit.gate.socket(SOCKET);
    await settle();
    kit.state.answer = () => new Promise<void>((resolve) => (late = resolve));
    kit.sockets[0]!.open();
    await vi.advanceTimersByTimeAsync(1_500);
    late();
    await settle();
    kit.state.answer = no;
    await expect(kit.gate.fetch(`${SERVER}/api/x`)).rejects.toThrow("another program");
    expect(kit.sockets[0]!.readyState).toBe(1);
  });

  it("nobody answering keeps it open and asks again", async () => {
    const kit = setup(yes);
    kit.gate.socket(SOCKET);
    await settle();
    kit.state.answer = silent;
    kit.sockets[0]!.open();
    await settle();
    expect(kit.sockets[0]!.readyState).toBe(1);
    kit.state.answer = no;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(kit.sockets[0]!.readyState).toBe(3);
  });
});

describe("a computer's own addresses", () => {
  it("knows this computer however it is spelled, and nothing else", () => {
    for (const host of ["127.0.0.1", "127.0.0.2", "localhost", "a.localhost", "[::1]", "0.0.0.0", "[::]"]) expect(onThisComputer(`http://${host}:4773/x`), host).toBe(true);
    for (const host of ["box.tail1234.ts.net", "192.168.1.4", "127.0.0.1.example.com", "localhost.example.com", "10.0.0.1"]) expect(onThisComputer(`https://${host}/x`), host).toBe(false);
  });

  it("goes to 127.0.0.1, the one address OpenBots listens on, whatever else has the same port on [::1]", async () => {
    expect(onIpv4("http://localhost:4773/a?b=1")).toBe("http://127.0.0.1:4773/a?b=1");
    expect(onIpv4("ws://[::1]:4773/ws")).toBe("ws://127.0.0.1:4773/ws");
    expect(onIpv4("https://box.tail1234.ts.net/x")).toBe("https://box.tail1234.ts.net/x");
    const { gate, asked, sent, sockets } = setup(yes);
    await gate.fetch("http://localhost:4773/api/x");
    gate.socket("ws://[::1]:4773/ws");
    await settle();
    expect([...asked, ...sent, sockets[0]?.url].every((url) => new URL(url!).hostname === "127.0.0.1")).toBe(true);
  });
});
