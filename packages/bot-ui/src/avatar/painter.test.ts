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
import { framesOf, Painter, type PaintHost, type PaintMessage } from "./painter";

let resized: Array<(entries: Array<{ contentRect: { width: number; height: number } }>) => void> = [];
beforeEach(() => {
  vi.useFakeTimers();
  resized = [];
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
function setup() {
  const stage = document.createElement("span");
  document.body.append(stage);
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
  let ack: (token: number) => void = () => undefined;
  const host: PaintHost = {
    post: (message) => void posted.push(message),
    listen: (_id, onAck) => {
      ack = onAck;
      return () => undefined;
    },
    rasterize: (markup) => {
      sheets.push(markup);
      return Promise.resolve({ close: () => undefined } as ImageBitmap);
    },
  };
  const painter = new Painter(stage, svg, source, host, 2);
  for (const run of resized) run([{ contentRect: { width: 48, height: 48 } }]);
  const canvas = stage.querySelector("canvas")!;
  const shows = () => posted.filter((message) => message.type === "show") as Array<Extract<PaintMessage, { type: "show" }>>;
  const onScreen = () => {
    const [svgShown, canvasShown] = [svg.style.display !== "none", canvas.style.display === "block"];
    return svgShown === canvasShown ? "both or neither" : svgShown ? "svg" : "canvas";
  };
  return { painter, drawn, posted, sheets, shows, onScreen, ack: (token: number) => ack(token) };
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
