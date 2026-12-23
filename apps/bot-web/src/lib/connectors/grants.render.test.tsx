// @vitest-environment jsdom
/**
 * A Bot's apps as a page that stays open sees them: given (or taken) on another screen, the change
 * comes on the launcher's stream, and the apps list is read again with it. No reload, no focus.
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vite-plus/test";

const control = { environmentId: "env", url: "http://127.0.0.1:4902", token: "t", device: false };
vi.mock("../../connection/control", async (actual) => ({
  ...(await actual<typeof import("../../connection/control")>()),
  readLauncherControl: () => control,
  useLauncherControl: () => control,
}));
const { useBotConnectors, useConnectorCatalog, useConnectorsOverview } = await import("./index");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

const grant = (apps: ReadonlyArray<string>) => ({ version: 1, apps: apps.map((slug) => ({ slug, classes: ["read"] })) });
const state = (apps: ReadonlyArray<string>) => ({ botId: "scout", allowlist: grant(apps), manifest: null, bundle: [] });
const overview = (apps: ReadonlyArray<string>) => ({ bots: [{ botId: "scout", allowlist: grant(apps), installed: true, snapshot: null, installedAt: null, problem: null, paused: null }], toolsOff: {}, policy: null });

function Apps() {
  const bot = useBotConnectors("scout");
  const every = useConnectorsOverview();
  useConnectorCatalog();
  const names = "value" in bot ? (bot.value?.allowlist?.apps ?? []).map((app) => app.slug) : [];
  const all = "value" in every ? (every.value?.bots ?? []).flatMap((entry) => (entry.allowlist?.apps ?? []).map((app) => app.slug)) : [];
  return (
    <p>
      {names.join()}|{all.join()}
    </p>
  );
}

it("an app given on another screen shows here at once, with the apps list read again", async () => {
  const streams: Array<(event: string, data: unknown) => void> = [];
  const gets: Array<string> = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL) => {
      const url = new URL(String(input));
      if (url.pathname === "/v1/stream") {
        let to!: ReadableStreamDefaultController<Uint8Array>;
        const body = new ReadableStream<Uint8Array>({ start: (controller) => void (to = controller) });
        streams.push((event, data) => to.enqueue(new TextEncoder().encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)));
        return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      gets.push(url.pathname);
      const answer = url.pathname === "/v1/connectors/scout" ? state([]) : url.pathname === "/v1/connectors" ? overview([]) : { configured: true, apps: [], mode: "external" };
      return new Response(JSON.stringify(answer), { status: 200, headers: { "content-type": "application/json" } });
    }),
  );
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<Apps />));
  await vi.waitFor(() => expect(streams.length).toBeGreaterThan(0));
  const push = (event: string, data: unknown) => act(async () => (streams.at(-1)!(event, data), await new Promise((resolve) => setTimeout(resolve, 20))));
  await push("snapshot", { seq: 1, topics: { "/v1/connectors/scout": { ok: true, value: state([]) }, "/v1/connectors": { ok: true, value: overview([]) } } });
  expect(host.textContent).toBe("|");
  const reads = () => gets.filter((path) => path === "/v1/executor/catalog").length;
  const before = reads();

  await push("change", { seq: 2, topic: "/v1/connectors/scout", result: { ok: true, value: state(["gmail"]) } });
  expect(host.textContent).toBe("gmail|");
  await push("change", { seq: 3, topic: "/v1/connectors", result: { ok: true, value: overview(["gmail"]) } });
  expect(host.textContent).toBe("gmail|gmail");
  await vi.waitFor(() => expect(reads()).toBeGreaterThan(before));
});
