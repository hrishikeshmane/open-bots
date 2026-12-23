// @vitest-environment jsdom
/**
 * A Give back that goes straight to the launcher (the view that pressed it has no stream of its own:
 * the panel's Computer tab while the Computer page is open) is never undone by the Bot's stream: a
 * frame poll that left before the Give back was answered says who held control then ("you"), and
 * the views stay "agent". computerLive's `post` counts its answer for the Bot's stream
 * (launcherComputer postComputerInput); a direct `control.computer.input` would not, and the page
 * would take the frame's "you" (the sighting #436 fixed). The real stream, hub and counting run here;
 * only the launcher's HTTP answers are faked.
 */
import { normalizeComputerInfo, type ComputerInfo } from "@open-bots/bot-kit/control";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { ComputerLive } from "./computerLive";

type Answer = { ok: true; value: unknown } | { ok: false; status: number; error: string };
let info: ComputerInfo = normalizeComputerInfo({ enabled: true });
const refresh = vi.fn(() => {
  // The launcher's status after the Give back (as its stream topic would bring it).
  info = { ...info, controller: "agent" };
});
const frames: Array<(answer: Answer) => void> = [];
const control = {
  computer: {
    // Each frame poll waits until the test answers it (a long-poll).
    frame: vi.fn((_bot: string, _after: number, _options: unknown) => new Promise<Answer>((resolve) => frames.push(resolve))),
    input: vi.fn(async (_bot: string, input: { type: string }): Promise<Answer> => ({ ok: true, value: { controller: input.type === "releaseControl" ? "agent" : "you" } })),
  },
};
const frameSaying = (controller: "you" | "agent", seq: number): Answer => ({ ok: true, value: { seq, controller, width: 4, height: 3, jpeg: new Uint8Array([1, 2, 3]) } });

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => null }));
vi.mock("../../connection/client", () => ({ t3: { thread: { chatOutlineAtom: () => null }, computer: { framePainter: () => ({ paint: () => {}, stop: () => {} }) } } }));
vi.mock("../../connection/control", () => ({ readLauncherControl: () => null, launcherControlClient: () => control, useIsPhoneCredential: () => false, useLauncherControl: () => null }));
vi.mock("../../connection/launcherComputer", async (importActual) => ({
  ...(await importActual<typeof import("../../connection/launcherComputer")>()),
  useLauncherComputer: () => ({ status: "ready", info, refresh, apply: () => {} }),
}));
vi.mock("./canOperate", () => ({ useComputerCanOperate: () => true }));
vi.mock("../../lib/savedRules", () => ({ useBotRules: () => ({ status: "ready", view: { rules: [] }, refresh: () => {} }), notifyRulesChanged: () => {} }));
vi.mock("../../lib/toast", () => ({ toast: vi.fn() }));

const { useComputerLive } = await import("./computerLive");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const bot = { slug: "scout", name: "Scout", environmentId: "env", homeThread: null } as never;
const views: Record<"page" | "tab", ComputerLive | null> = { page: null, tab: null };
/** One view of the Bot's computer: the page draws (its canvas streams), the tab draws nothing. */
function View({ name }: { readonly name: "page" | "tab" }) {
  const live = useComputerLive(bot);
  views[name] = live;
  return name === "page" ? createElement("canvas", { ...live.canvasProps, "data-testid": "page-canvas" }) : null;
}

let root: Root | null = null;
let host: HTMLDivElement;
const render = async () => {
  await act(async () => {
    root ??= createRoot(host);
    root.render(createElement("div", null, createElement(View, { name: "page" }), createElement(View, { name: "tab" })));
  });
  await act(async () => {});
};

beforeEach(() => {
  host = document.createElement("div");
  document.body.append(host);
  info = { ...normalizeComputerInfo({ enabled: true }), running: true, controller: "you" };
  frames.length = 0;
  control.computer.frame.mockClear();
  control.computer.input.mockClear();
  refresh.mockClear();
});
afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  host.remove();
});

describe("a Give back pressed where no stream runs, before the Bot's stream connected", () => {
  it("is not undone by that stream's first frame from before it: the views stay \"agent\"", async () => {
    await render();
    // The page's stream asked for its first frame; nothing has come back yet.
    expect(control.computer.frame).toHaveBeenCalledTimes(1);
    expect(views.page!.stream.connected).toBe(false);
    expect(views.tab!.client.current).toBeNull();
    expect(views.page!.youHaveControl).toBe(true);

    // Give back in the tab: it has no stream, so it goes straight to the launcher.
    await act(async () => views.tab!.giveBack());
    await act(async () => {});
    expect(control.computer.input).toHaveBeenCalledWith("scout", { type: "releaseControl" });
    expect(refresh).toHaveBeenCalled();
    await render();
    expect(views.page!.youHaveControl).toBe(false);

    // The poll that left before the Give back was answered comes back saying "you".
    await act(async () => frames.shift()!(frameSaying("you", 1)));
    await act(async () => {});
    const canvas = host.querySelector<HTMLCanvasElement>("[data-testid=page-canvas]")!;
    expect(canvas.dataset.frames).toBe("1");
    expect(views.page!.stream.connected).toBe(true);
    expect(views.page!.stream.control?.controller ?? null).not.toBe("you");
    expect(views.page!.youHaveControl).toBe(false);
    expect(views.tab!.youHaveControl).toBe(false);

    // A poll that leaves after it is believed: the next frame's word is taken.
    await act(async () => frames.shift()!(frameSaying("agent", 2)));
    await act(async () => {});
    expect(views.page!.stream.control?.controller).toBe("agent");
  });
});
