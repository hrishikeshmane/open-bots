import { makeControlClient, normalizeComputerInfo } from "@open-bots/bot-kit/control";
import type { ComputerStreamControl, ComputerStreamInput } from "@open-bots/t3-adapter";
import { describe, expect, it } from "vite-plus/test";

import type { PlaceState } from "./launcherPlaces";
import { connectLauncherStream, offSinceOf, enqueueInput, postComputerInput, unreachableDelay, type Visibility } from "./launcherComputer";

const frameResponse = (seq: number, controller = "agent", width = 1280) =>
  new Response(new Uint8Array([0xff, 0xd8, seq]), { headers: { "content-type": "image/jpeg", "x-frame-seq": String(seq), "x-frame-width": String(width), "x-frame-height": "800", "x-controller": controller } });
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function visibilityStub(initial = true): Visibility & { set: (visible: boolean) => void } {
  let visible = initial;
  const listeners = new Set<() => void>();
  return {
    visible: () => visible,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set: (next) => {
      visible = next;
      for (const listener of listeners) listener();
    },
  };
}

/** A fake launcher: answers frame polls from `frames` (then holds the poll until aborted), and input. */
function fakeLauncher(frames: Array<() => Response>) {
  const urls: Array<string> = [];
  const inputs: Array<unknown> = [];
  let controller = "agent";
  const fetch = (async (url: string, init: RequestInit = {}) => {
    urls.push(url);
    if (url.includes("/input")) {
      const input = JSON.parse(String(init.body)) as { type: string };
      inputs.push(input);
      if (input.type === "takeControl") controller = "you";
      if (input.type === "releaseControl") controller = "agent";
      return json(200, { controller });
    }
    const next = frames.shift();
    if (next) return next();
    // Nothing newer: the launcher holds the poll until the client goes.
    return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError"))));
  }) as unknown as typeof globalThis.fetch;
  return { client: makeControlClient({ url: "http://127.0.0.1:4779", token: "tok", fetch }), urls, inputs };
}

function recorder() {
  const frames: Array<number> = [];
  const viewports: Array<{ width: number; height: number }> = [];
  const controls: Array<ComputerStreamControl> = [];
  const connected: Array<boolean> = [];
  return {
    frames,
    viewports,
    controls,
    connected,
    handlers: {
      onFrame: (jpeg: ArrayBuffer) => frames.push(new Uint8Array(jpeg)[2]!),
      onViewport: (viewport: { readonly width: number; readonly height: number }) => viewports.push({ ...viewport }),
      onControl: (control: ComputerStreamControl) => controls.push(control),
      onConnectedChange: (value: boolean) => connected.push(value),
      onUnauthorized: () => {},
    },
  };
}

describe("the launcher's computer stream", () => {
  it("polls after the last frame's number, paints each, reports the viewport and who holds control", async () => {
    const launcher = fakeLauncher([() => frameResponse(1), () => new Response(null, { status: 204 }), () => frameResponse(2, "agent", 640)]);
    const seen = recorder();
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, { canOperate: true, visibility: visibilityStub(), sleep: async () => {} });
    for (let index = 0; index < 10; index += 1) await tick();
    expect(seen.frames).toEqual([1, 2]);
    expect(launcher.urls.map((url) => url.split("?")[1])).toEqual(["after=-1", "after=1", "after=1", "after=2"]);
    expect(seen.viewports).toEqual([{ width: 1280, height: 800 }, { width: 640, height: 800 }]);
    expect(seen.controls.map((control) => control.controller)).toEqual(["agent"]);
    expect(seen.connected).toEqual([true]);
    stream.stop();
  });

  it("waits the frame interval after each frame before the next poll (the panel's ≤2 a second)", async () => {
    const launcher = fakeLauncher([() => frameResponse(1), () => frameResponse(2)]);
    const seen = recorder();
    const waits: Array<number> = [];
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, { canOperate: true, visibility: visibilityStub(), sleep: async (ms) => void waits.push(ms), frameInterval: () => 500 });
    for (let index = 0; index < 10; index += 1) await tick();
    expect(seen.frames).toEqual([1, 2]);
    expect(waits).toEqual([500, 500]);
    stream.stop();
  });

  it("stops polling while hidden and when stopped", async () => {
    const launcher = fakeLauncher([]);
    const seen = recorder();
    const visibility = visibilityStub(false);
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, { canOperate: true, visibility, sleep: async () => {} });
    await tick();
    expect(launcher.urls).toEqual([]);
    visibility.set(true);
    await tick();
    expect(launcher.urls.length).toBe(1);
    visibility.set(false);
    for (let index = 0; index < 5; index += 1) await tick();
    expect(launcher.urls.length).toBe(1);
    stream.stop();
    visibility.set(true);
    for (let index = 0; index < 5; index += 1) await tick();
    expect(launcher.urls.length).toBe(1);
  });

  it("with no place it looks every two seconds on a call that ends by itself, and holds one again once it has a place", async () => {
    const launcher = fakeLauncher([() => frameResponse(1), () => frameResponse(1)]);
    const seen = recorder();
    const waits: Array<number> = [];
    let say: (state: PlaceState) => void = () => undefined;
    let given = 0;
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, {
      canOperate: true,
      visibility: visibilityStub(),
      sleep: async (ms) => void waits.push(ms),
      place: (onState) => ((say = onState), () => void (given += 1)),
    });
    for (let index = 0; index < 5; index += 1) await tick();
    // Nothing until it knows.
    expect(launcher.urls).toEqual([]);
    say("none");
    for (let index = 0; index < 10; index += 1) await tick();
    // The frame there is now each time (`after=-1` never waits for a newer one).
    expect(launcher.urls.map((url) => url.split("?")[1])).toEqual(["after=-1", "after=-1", "after=-1"]);
    expect(waits).toEqual([2_000, 2_000]);
    say("held");
    for (let index = 0; index < 5; index += 1) await tick();
    expect(launcher.urls.at(-1)!.split("?")[1]).toBe("after=1");
    // Its call was let go on purpose, not refused: the screen never says it is disconnected.
    expect(seen.connected).toEqual([true]);
    say("away");
    for (let index = 0; index < 5; index += 1) await tick();
    expect(launcher.urls).toHaveLength(4);
    stream.stop();
    expect(given).toBe(1);
  });

  it("Take over, input only while in control (moves folded), Give back", async () => {
    const launcher = fakeLauncher([]);
    const seen = recorder();
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, { canOperate: true, visibility: visibilityStub(), sleep: async () => {} });
    const move = (x: number): ComputerStreamInput => ({ type: "mouse", action: "move", x, y: 1, button: "none", buttons: 0, clickCount: 1, modifiers: 0 });
    expect(stream.send(move(1))).toBe(false);
    expect(stream.send({ type: "takeControl" })).toBe(true);
    for (let index = 0; index < 5; index += 1) await tick();
    expect(seen.controls.at(-1)?.controller).toBe("you");
    expect(seen.controls.at(-1)?.canOperate).toBe(true);
    expect(stream.send(move(2))).toBe(true);
    stream.send(move(3));
    stream.send(move(4));
    stream.send({ type: "releaseControl" });
    for (let index = 0; index < 10; index += 1) await tick();
    expect(launcher.inputs).toEqual([{ type: "takeControl" }, move(2), move(4), { type: "releaseControl" }]);
    expect(seen.controls.at(-1)?.controller).toBe("agent");
    stream.stop();
  });

  // Seen in 1 run in 6: a frame poll answered with "you" from before a Give back arrived
  // after the Give back's own answer ("agent"), and with a still page no newer frame came to fix it.
  it("a frame from before a Give back never puts control back to you", async () => {
    let answerOld: (() => void) | null = null;
    const launcher = fakeLauncher([
      () => frameResponse(1, "you"),
      () => new Promise<Response>((resolve) => void (answerOld = () => resolve(frameResponse(2, "you")))) as never,
    ]);
    const seen = recorder();
    const stream = connectLauncherStream(launcher.client, "scout", seen.handlers, { canOperate: true, visibility: visibilityStub(), sleep: async () => {} });
    for (let index = 0; index < 5; index += 1) await tick();
    expect(seen.controls.at(-1)?.controller).toBe("you");
    // Give back while the second poll is still out.
    stream.send({ type: "releaseControl" });
    for (let index = 0; index < 5; index += 1) await tick();
    expect(seen.controls.at(-1)?.controller).toBe("agent");
    // The poll that left before it comes back with the old controller: its frame paints, its word doesn't count.
    answerOld!();
    for (let index = 0; index < 10; index += 1) await tick();
    expect(seen.frames).toEqual([1, 2]);
    expect(seen.controls.at(-1)?.controller).toBe("agent");
    stream.stop();
  });

  // A Give back pressed before the panel's stream connected goes straight to the launcher; the
  // stream's first poll, out already, came back with "you" from before it, and on a still page no
  // newer frame came: the tab said you held the browser after you gave it back.
  it("a Give back sent outside the stream never lets a poll from before it put control back to you", async () => {
    let answerOld: (() => void) | null = null;
    const launcher = fakeLauncher([() => new Promise<Response>((resolve) => void (answerOld = () => resolve(frameResponse(1, "you")))) as never]);
    const seen = recorder();
    const stream = connectLauncherStream(launcher.client, "giver", seen.handlers, { canOperate: true, visibility: visibilityStub(), sleep: async () => {} });
    for (let index = 0; index < 5; index += 1) await tick();
    expect(typeof answerOld).toBe("function");
    const answer = await postComputerInput(launcher.client, "giver", { type: "releaseControl" });
    expect(answer.ok).toBe(true);
    answerOld!();
    for (let index = 0; index < 10; index += 1) await tick();
    // Its frame paints; its word about control doesn't count.
    expect(seen.frames).toEqual([1]);
    expect(seen.controls.some((control) => control.controller === "you")).toBe(false);
    stream.stop();
  });

  it("a credential without the computer scope can't take over", () => {
    const launcher = fakeLauncher([]);
    const stream = connectLauncherStream(launcher.client, "scout", recorder().handlers, { canOperate: false, visibility: visibilityStub(false), sleep: async () => {} });
    expect(stream.send({ type: "takeControl" })).toBe(false);
    stream.stop();
  });

  it("backs off while the launcher doesn't answer; folds moves", () => {
    expect([1, 2, 3, 4, 5, 9].map(unreachableDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 10_000, 10_000]);
    const queue: Array<ComputerStreamInput> = [];
    const down: ComputerStreamInput = { type: "mouse", action: "down", x: 0, y: 0, button: "left", buttons: 1, clickCount: 1, modifiers: 0 };
    enqueueInput(queue, { ...down, action: "move" });
    enqueueInput(queue, down);
    enqueueInput(queue, { ...down, action: "move", x: 5 });
    enqueueInput(queue, { ...down, action: "move", x: 6 });
    expect(queue.map((input) => (input.type === "mouse" ? `${input.action}${input.x}` : input.type))).toEqual(["move0", "down0", "move6"]);
  });
});

describe("offSinceOf (review S2)", () => {
  const info = (enabled: boolean, offSince: string | null) => ({ status: "ready" as const, info: normalizeComputerInfo({ enabled, offSince, controller: "agent", sites: [], downloads: [], steps: [] }) });

  it("says off only while the launcher says it is off now; on now, or no answer, never", () => {
    expect(offSinceOf(info(false, "2026-10-29T10:00:00.000Z"))).toBe("2026-10-29T10:00:00.000Z");
    // Off → On: on now is never "off", whatever offSince still says.
    expect(offSinceOf(info(true, "2026-10-29T10:00:00.000Z"))).toBeNull();
    // No answer: not "off".
    expect(offSinceOf({ status: "error", error: "boom", info: null })).toBeNull();
    expect(offSinceOf({ status: "loading" })).toBeNull();
  });
});
