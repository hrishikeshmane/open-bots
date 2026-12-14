// @vitest-environment jsdom
/**
 * The painter with its worker and rasteriser stood in: which of the svg and the canvas shows each
 * frame. The svg draws any frame whose drawing is not in a sheet yet, the canvas takes over only
 * once the worker says it drew the frame on screen, and a held drawing then costs one message.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { CHARACTER } from "./characters";
import { buildLottie } from "./lottie";
import { segmentTable } from "./segments";
import { framesOf, isChromium, Painter, paintHost, provenHere, softwareRenderer, type PaintHost, type PaintMessage } from "./painter";

let resized: Array<(entries: Array<{ contentRect: { width: number; height: number } }>) => void> = [];
/** What a screen change (another monitor, a zoom) tells the painter. */
let screenChanged: Array<() => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
  resized = [];
  screenChanged = [];
  Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 2 });
  globalThis.matchMedia = (() => ({ addEventListener: (_type: string, run: () => void) => screenChanged.push(run), removeEventListener: () => undefined })) as unknown as typeof matchMedia;
  globalThis.ResizeObserver = class {
    constructor(run: (entries: Array<{ contentRect: { width: number; height: number } }>) => void) {
      resized.push(run);
    }
    observe() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.transferControlToOffscreen = function () {
    return {} as OffscreenCanvas;
  };
});
afterEach(() => vi.useRealTimers());

/** A stage whose svg shows the drawing of the last frame drawn; frames 1 and 3 share one drawing. */
function setup(options: { readonly software?: boolean; readonly limit?: number; readonly hold?: boolean } = {}) {
  const box = document.createElement("span");
  const stage = document.createElement("span");
  box.append(stage);
  document.body.append(box);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  stage.append(svg);
  const drawn: Array<number> = [];
  const source = {
    goToAndStop: (frame: number) => {
      drawn.push(frame);
      svg.innerHTML = `<g data-drawing="${frame === 3 ? 1 : frame}"></g>`;
    },
  };
  const posted: Array<PaintMessage> = [];
  const sheets: Array<string> = [];
  const closed: Array<number> = [];
  /** With `hold`, a sheet rasterises only when the test lets it. */
  const held: Array<() => void> = [];
  let ack: (token: number) => void = () => undefined;
  const host: PaintHost = {
    post: (message) => void posted.push(message),
    listen: (_id, onAck) => {
      ack = onAck;
      return () => undefined;
    },
    rasterize: (markup) => {
      sheets.push(markup);
      const bitmap = { close: () => void closed.push(sheets.length) } as ImageBitmap;
      return options.hold ? new Promise((resolve) => held.push(() => resolve(bitmap))) : Promise.resolve(bitmap);
    },
    software: Promise.resolve(options.software ?? true),
  };
  const painter = new Painter(stage, svg, source, host, 2, options.limit);
  for (const run of resized) run([{ contentRect: { width: 48, height: 48 } }]);
  const canvas = stage.querySelector("canvas")!;
  const shows = () => posted.filter((message) => message.type === "show") as Array<Extract<PaintMessage, { type: "show" }>>;
  const onScreen = () => {
    const [svgShown, canvasShown] = [svg.style.display !== "none", canvas.style.display === "block"];
    return svgShown === canvasShown ? "both or neither" : svgShown ? "svg" : "canvas";
  };
  /** Where the avatar's box starts, in CSS px. */
  const place = (left: number, top: number) => {
    box.getBoundingClientRect = () => ({ left, top, width: 36, height: 36, right: left + 36, bottom: top + 36, x: left, y: top, toJSON: () => undefined });
  };
  return { painter, svg, place, drawn, posted, sheets, closed, held, shows, onScreen, ack: (token: number) => ack(token) };
}

describe("the avatar painter", () => {
  it("draws a frame in the svg until its drawing is in a sheet, then hands it to the canvas once the worker drew it", async () => {
    const { painter, drawn, sheets, shows, onScreen, ack } = setup();
    painter.show(1);
    expect([drawn, onScreen()]).toEqual([[1], "svg"]);
    await vi.advanceTimersByTimeAsync(400);
    // One sheet for the waiting drawing, the stage's exact size at 2x, in its own colour.
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toContain('width="96"');
    expect(sheets[0]).toContain('data-drawing="1"');

    painter.show(1);
    // The svg still shows it while the worker draws the same; nothing changes on screen yet.
    expect([drawn, onScreen()]).toEqual([[1, 1], "svg"]);
    expect(shows().at(-1)).toMatchObject({ sheet: 0, row: 0 });
    ack(shows().at(-1)!.ack);
    expect(onScreen()).toBe("canvas");

    // Frame 3 holds frame 1's drawing: the hidden svg draws it once to tell, the canvas shows it;
    // from then on it is one message and no svg work.
    painter.show(3);
    expect(onScreen()).toBe("canvas");
    painter.show(1);
    painter.show(3);
    expect(drawn).toEqual([1, 1, 3]);
    expect(shows().slice(-3).map((message) => [message.row, message.ack])).toEqual([
      [0, 0],
      [0, 0],
      [0, 0],
    ]);
  });

  it("goes back to the svg at once for a drawing it has not copied, and ignores a late answer", async () => {
    const { painter, drawn, shows, onScreen, ack } = setup();
    painter.prepare([1]);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    const token = shows().at(-1)!.ack;
    ack(token);
    expect(onScreen()).toBe("canvas");
    painter.show(2);
    expect([drawn.at(-1), onScreen()]).toEqual([2, "svg"]);
    // An answer for a frame no longer on screen hands nothing over.
    ack(token);
    expect(onScreen()).toBe("svg");
  });

  it("prepares a state's drawings when the page is idle, without leaving the svg on one of them", async () => {
    const { painter, drawn, sheets } = setup();
    painter.show(2);
    painter.prepare([1, 3, 4]);
    // Later, when the page is idle: nothing yet.
    expect(drawn).toEqual([2]);
    await vi.advanceTimersByTimeAsync(100);
    // Each was drawn and copied, and the svg is back on the frame it shows.
    expect(drawn).toEqual([2, 1, 3, 4, 2]);
    await vi.advanceTimersByTimeAsync(400);
    expect(sheets).toHaveLength(1);
    // Frames 1 and 3 share a drawing: three rows (2, 1, 4), not four.
    expect(sheets[0]!.match(/data-drawing/g)).toHaveLength(3);
  });

  it("drops its sheets when the colour changes, and the svg draws until they are made again", async () => {
    const { painter, shows, onScreen, ack, sheets, posted } = setup();
    painter.prepare([1]);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    painter.forget();
    expect(onScreen()).toBe("svg");
    // The worker lets go of the old sheets.
    expect(posted.at(-1)).toMatchObject({ type: "size", width: 96, height: 96 });
    painter.show(1);
    expect(onScreen()).toBe("svg");
    await vi.advanceTimersByTimeAsync(400);
    expect(sheets).toHaveLength(2);
  });

  it("copies a row's resting drawings ahead: its way in and out and its beats, not its reactions", () => {
    const shape = Object.keys(CHARACTER).find((id) => CHARACTER[id as keyof typeof CHARACTER].family === "pixel") as keyof typeof CHARACTER;
    const { changes } = buildLottie(shape) as { changes: ReadonlyArray<number> };
    const frames = framesOf(shape, "row", "idle", changes);
    const table = segmentTable("pixel");
    const inside = (name: string) => frames.some((frame) => frame >= table.get(name)!.from && frame <= table.get(name)!.from + table.get(name)!.frames);
    expect(["idle/enter", "idle/blink-small", "idle/look-left"].every(inside)).toBe(true);
    expect(["idle/!hop", "idle/bob", "working/think"].some(inside)).toBe(false);
  });
});

describe("where the painter may not use what it copied", () => {
  it("never uses a sheet rasterised before the colour or the size changed", async () => {
    const { painter, held, shows, onScreen, closed } = setup({ hold: true });
    painter.show(1);
    await vi.advanceTimersByTimeAsync(400);
    // The sheet is on its way when the colour changes, then it arrives.
    painter.forget();
    held.shift()!();
    await vi.advanceTimersByTimeAsync(0);
    painter.show(1);
    expect(onScreen()).toBe("svg");
    expect(shows()).toEqual([]);
    expect(closed).toEqual([1]);
  });

  it("goes back to the svg for good when the screen changes (another monitor, a zoom), and copies nothing more", async () => {
    const { painter, shows, onScreen, ack, sheets } = setup();
    painter.prepare([1]);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    expect(onScreen()).toBe("canvas");
    for (const run of screenChanged) run();
    expect(onScreen()).toBe("svg");
    painter.show(2);
    painter.show(1);
    await vi.advanceTimersByTimeAsync(400);
    expect([onScreen(), sheets.length]).toEqual(["svg", 1]);
  });

  it("goes back to the svg when the density changes with no media query saying so (an emulated zoom)", async () => {
    const { painter, shows, onScreen, ack, sheets } = setup();
    painter.prepare([1]);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    Object.defineProperty(window, "devicePixelRatio", { configurable: true, value: 1.25 });
    painter.show(2);
    painter.show(1);
    await vi.advanceTimersByTimeAsync(400);
    expect([onScreen(), sheets.length]).toEqual(["svg", 1]);
  });

  it("leaves an avatar whose box is off whole device pixels to the svg, and takes it back once it is on them", async () => {
    const { painter, shows, onScreen, ack, place } = setup();
    painter.prepare([1]);
    await vi.advanceTimersByTimeAsync(400);
    place(10, 65.73);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    expect(onScreen()).toBe("svg");
    // At 2x a half pixel is a whole device pixel.
    place(10, 65.5);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    expect(onScreen()).toBe("canvas");
    place(10.25, 65.5);
    painter.show(1);
    expect(onScreen()).toBe("svg");
  });

  it("copies no drawing on a page rasterised on a GPU, where a sheet does not match the svg", async () => {
    const { painter, shows, onScreen, posted } = setup({ software: false });
    painter.show(1);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    expect([onScreen(), shows().length, posted.some((message) => message.type === "sheet")]).toEqual(["svg", 0, false]);
  });

  it("keeps at most its limit of drawings; the svg draws the rest", async () => {
    const { painter, sheets } = setup({ limit: 2 });
    for (const frame of [1, 2, 4, 5]) painter.show(frame);
    await vi.advanceTimersByTimeAsync(400);
    expect(sheets[0]!.match(/data-drawing/g)).toHaveLength(2);
  });

  it("lets the worker free its sheets and gives the svg back when the avatar goes", () => {
    const { painter, posted, svg } = setup();
    svg.style.display = "none";
    painter.destroy();
    expect(posted.at(-1)).toMatchObject({ type: "drop" });
    expect(svg.style.display).toBe("");
  });

  it("hands the svg the frame the canvas showed when it goes (the svg lags while the canvas draws)", async () => {
    const { painter, shows, ack, drawn } = setup();
    painter.prepare([1, 4]);
    await vi.advanceTimersByTimeAsync(400);
    painter.show(1);
    ack(shows().at(-1)!.ack);
    painter.show(4);
    expect(drawn.at(-1)).not.toBe(4);
    painter.destroy();
    expect(drawn.at(-1)).toBe(4);
  });
});

describe("where the painter runs at all", () => {
  const chromium = { userAgentData: { brands: [{ brand: "Not_A Brand" }, { brand: "Chromium" }] } };
  it("is proven only in Chromium, rasterising in software, at 1x and 2x", () => {
    expect(provenHere({ dpr: 1, chromium: true, software: true })).toBe(true);
    expect(provenHere({ dpr: 2, chromium: true, software: true })).toBe(true);
    for (const dpr of [1.1, 1.25, 1.5, 3]) expect(provenHere({ dpr, chromium: true, software: true })).toBe(false);
    expect(provenHere({ dpr: 1, chromium: false, software: true })).toBe(false);
    expect(provenHere({ dpr: 1, chromium: true, software: false })).toBe(false);
  });

  it("tells a software raster by WebGL's renderer, and Chromium by its client hints, never by a user-agent name", () => {
    expect([null, "ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)))", "llvmpipe (LLVM 15.0.7, 256 bits)"].every(softwareRenderer)).toBe(true);
    expect(["ANGLE (Apple, ANGLE Metal Renderer: Apple M2, Unspecified Version)", "ANGLE (NVIDIA, NVIDIA GeForce RTX 3060 Direct3D11)", "Mali-G78", "unknown"].some(softwareRenderer)).toBe(false);
    expect(isChromium(chromium)).toBe(true);
    // Safari and Firefox have no userAgentData; an engine that says "Chrome" in its user agent proves nothing.
    expect(isChromium({})).toBe(false);
    expect(isChromium({ userAgentData: { brands: [{ brand: "Google Chrome" }] } })).toBe(false);
  });

  it("has no host on a screen it is not proven at, or outside Chromium, even with every capability present", () => {
    Object.defineProperty(navigator, "userAgentData", { configurable: true, value: chromium.userAgentData });
    globalThis.Worker = class {
      postMessage() {}
    } as unknown as typeof Worker;
    globalThis.OffscreenCanvas = class {} as unknown as typeof OffscreenCanvas;
    globalThis.createImageBitmap = (() => Promise.reject(new Error("unused"))) as typeof createImageBitmap;
    URL.createObjectURL = () => "blob:worker";
    expect(paintHost(1.25)).toBeNull();
    expect(paintHost(1.5)).toBeNull();
    expect(paintHost(3)).toBeNull();
    Object.defineProperty(navigator, "userAgentData", { configurable: true, value: undefined });
    expect(paintHost(1)).toBeNull();
    Object.defineProperty(navigator, "userAgentData", { configurable: true, value: chromium.userAgentData });
    expect(paintHost(1)).not.toBeNull();
  });
});
