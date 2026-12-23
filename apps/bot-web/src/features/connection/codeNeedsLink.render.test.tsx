// @vitest-environment jsdom
/**
 * A browser on the computer itself, with no launcher key, can't ask who has the server's port, so
 * nothing it would pair with is sent (connection/serverPort.ts): a bare code typed on Connect, a
 * link without the launcher's part, and that link opened as /pair. A full link, a browser that has a
 * key, and a phone (the server is another computer) pair as before. The pairing itself is stubbed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

const KEY = { url: "http://127.0.0.1:4779", token: `obb_brw_${"a".repeat(16)}.${"s".repeat(43)}` };
const state = vi.hoisted(() => ({ controls: [] as Array<{ environmentId: string; url: string; token: string; device: boolean }> }));
const pair = { name: "servers.pair" };
const runCommand = vi.fn(async (_command: unknown, _input: unknown) => ({ ok: false as const, error: "stop here" }));
vi.mock("../../lib/commands", () => ({ runCommand }));
vi.mock("../../connection/client", () => ({ t3: { servers: { pair } } }));
vi.mock("@open-bots/t3-adapter", async (original) => ({ ...(await original<object>()), savedServers: () => [{ environmentId: "env", httpBaseUrl: "http://127.0.0.1:4773" }] }));
vi.mock("../../connection/control", async (original) => ({
  ...(await original<object>()),
  readLauncherControl: (id: string) => state.controls.find(({ environmentId }) => environmentId === id) ?? null,
  redeemLinkControl: async () => ({ ok: true, control: KEY }),
}));
vi.mock("./ConnectBrowser", () => ({ ConnectBrowser: () => createElement("div", { "data-testid": "connect-browser" }), withdrawOwnRequest: async () => undefined }));
vi.mock("./ConnectionNotice", () => ({ ConnectionNotice: () => null }));
vi.mock("./ServerList", () => ({ ServerList: () => null }));
vi.mock("./launcher", () => ({ refreshLauncher: () => undefined }));
vi.mock("@tanstack/react-router", async (original) => ({
  ...(await original<object>()),
  Link: ({ to: _to, ...props }: Record<string, unknown>) => createElement("a", props),
  useNavigate: () => () => undefined,
}));

const { ConnectPage } = await import("./ConnectPage");
const { PairRoute } = await import("./PairRoute");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HERE = "http://127.0.0.1:4773";
const PHONES = "https://box.tail1234.ts.net";
const CODE = "ABCD2345EFGH";
const chatsOnly = (host: string) => `${window.location.origin}/pair?host=${encodeURIComponent(host)}#token=${CODE}`;
const full = `${window.location.origin}/pair?host=${encodeURIComponent(HERE)}&control=${encodeURIComponent(KEY.url)}#token=${CODE}&controlTicket=${"t".repeat(43)}`;

let root: Root;
beforeEach(() => {
  state.controls = [];
  runCommand.mockClear();
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.innerHTML = "";
  window.history.replaceState(null, "", "/");
});

const type = async (id: string, value: string) => {
  const input = document.querySelector<HTMLInputElement>(`#${id}`)!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const connect = async (secret: string, server?: string) => {
  await act(async () => root.render(createElement(ConnectPage)));
  const [secretId, hostId] = [...document.querySelectorAll("input")].map((input) => input.id);
  if (server !== undefined) await type(hostId!, server);
  await type(secretId!, secret);
  await act(async () => document.querySelector("form")!.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })));
};

describe("Connect", () => {
  it("a bare code on the computer itself is not sent: it says why, and offers the ways that work", async () => {
    await connect(CODE, HERE);
    expect(runCommand).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("A pairing code alone can't connect a browser on this computer.");
    expect(document.querySelector("[data-testid=connect-browser]")).not.toBeNull();
  });

  it("neither is a link without the launcher's part", async () => {
    await connect(chatsOnly(HERE));
    expect(runCommand).not.toHaveBeenCalled();
    expect(document.querySelector("[data-testid=connect-browser]")).not.toBeNull();
  });

  it("a full link, a browser with a key, and another computer's server pair as before", async () => {
    await connect(full);
    expect(runCommand).toHaveBeenCalledTimes(1);
    await connect(CODE, PHONES);
    expect(runCommand).toHaveBeenLastCalledWith(pair, { host: PHONES, pairingCode: CODE });
    state.controls = [{ environmentId: "env", ...KEY, device: false }];
    await connect(CODE, HERE);
    expect(runCommand).toHaveBeenLastCalledWith(pair, { host: HERE, pairingCode: CODE });
    expect(document.querySelector("[data-testid=connect-browser]")).toBeNull();
  });
});

describe("/pair", () => {
  const open = async (link: string) => {
    window.history.replaceState(null, "", link);
    await act(async () => root.render(createElement(PairRoute)));
    await act(async () => new Promise((resolve) => setTimeout(resolve, 800)));
  };

  it("a link without the launcher's part sends nothing on the computer itself, and says what does work", async () => {
    await open(chatsOnly(HERE));
    expect(runCommand).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain("This link connects only your chats");
  });

  it("a full link pairs as before", async () => {
    await open(full);
    expect(runCommand).toHaveBeenCalled();
  });

  it("a phone's pairs as before", async () => {
    await open(chatsOnly(PHONES));
    expect(runCommand).toHaveBeenCalled();
  });
});
