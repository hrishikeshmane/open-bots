/**
 * One stream per Bot (shell design §5): the Computer page and the panel share it, the panel alone
 * asks for at most 2 frames a second (the loop waits 500 ms between frames), each subscriber gets
 * at most its own rate, the stream stops with its last subscriber, and the newest frame stays.
 */
import { describe, expect, it } from "vite-plus/test";

import { createScreenHub, type ScreenConnect } from "./screenHub";

function fakeConnect() {
  const opened: Array<{ frame: (bytes: number) => void; interval: () => number; stopped: boolean }> = [];
  const connect: ScreenConnect = (_client, _bot, handlers, options) => {
    const entry = { frame: (bytes: number) => handlers.onFrame(new ArrayBuffer(bytes)), interval: () => options.frameInterval?.() ?? 0, stopped: false };
    opened.push(entry);
    return { send: () => true, stop: () => void (entry.stopped = true) };
  };
  return { connect, opened };
}

const client = {} as never;

describe("the screen hub", () => {
  it("shares one stream between the page and the panel, at the faster one's rate, and stops with the last", () => {
    const { connect, opened } = fakeConnect();
    let clock = 0;
    const hub = createScreenHub(connect, () => clock);
    const panel: Array<number> = [];
    const page: Array<number> = [];
    const a = hub.subscribe(client, "scout", true, { fps: 2, onFrame: (jpeg) => panel.push(jpeg.byteLength) });
    expect(opened).toHaveLength(1);
    expect(opened[0]!.interval()).toBe(500);
    const b = hub.subscribe(client, "scout", true, { onFrame: (jpeg) => page.push(jpeg.byteLength) });
    expect(opened).toHaveLength(1);
    expect(opened[0]!.interval()).toBe(0);
    for (const at of [0, 100, 200, 300, 400, 500, 600]) {
      clock = at;
      opened[0]!.frame(at + 1);
    }
    expect(page).toHaveLength(7);
    // The panel paints at most 2 a second: the frames at 0 and 500.
    expect(panel).toEqual([1, 501]);
    b.unsubscribe();
    expect(opened[0]!.interval()).toBe(500);
    expect(opened[0]!.stopped).toBe(false);
    a.unsubscribe();
    expect(opened[0]!.stopped).toBe(true);
    expect(hub.streaming("scout")).toBe(0);
    expect(hub.lastFrame("scout")?.byteLength).toBe(601);
  });

  it("opens a new stream for the next subscriber after the last one left", () => {
    const { connect, opened } = fakeConnect();
    const hub = createScreenHub(connect, () => 0);
    hub.subscribe(client, "scout", true, { fps: 2, onFrame: () => undefined }).unsubscribe();
    hub.subscribe(client, "scout", true, { fps: 2, onFrame: () => undefined });
    expect(opened).toHaveLength(2);
    expect(opened[0]!.stopped).toBe(true);
    expect(opened[1]!.stopped).toBe(false);
  });
});
