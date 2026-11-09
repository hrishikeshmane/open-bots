// @vitest-environment jsdom
/**
 * Handoff reads (review of v0.3 polish): the roster and the badge share ONE read of every Bot's
 * open records (`?open=1`, `useOpenHandoffs`), the same object while nothing changed; a chat reads
 * its Bot's records once as it opens, never again for a re-render.
 */
import type { HandoffRecord } from "@open-bots/bot-kit/handoffs";
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

const reads: Array<string> = [];
let openAnswer: () => ReadonlyArray<HandoffRecord> = () => [];
const settings = { paused: false, pausedBy: null, caps: { sentPerBot: 10, receivedPerBot: 10, perPair: 6 } };
vi.mock("../connection/control", () => ({
  // No launcher record for the stream: these reads are the beat an older launcher gets.
  readLauncherControl: () => null,
  useLauncherControl: () => null,
  launcherControlClient: () => ({
    handoffs: {
      list: async (slug: string) => {
        reads.push(slug);
        return { ok: true, value: { status: "ok", problem: null, records: [], settings, timeZone: "UTC" } };
      },
      listOpen: async () => {
        reads.push("*open");
        return { ok: true, value: { status: "ok", problem: null, records: openAnswer(), settings, timeZone: "UTC" } };
      },
      send: async (_id: string, options: { always: boolean }) => ({ ok: true, value: { always: options.always } }),
      decline: async () => ({ ok: true, value: {} }),
    },
  }),
}));

const { pollDelay, refreshOpenHandoffs, tapHandoff, useBotHandoffs, useOpenHandoffs } = await import("./handoffs");
const { onRulesChanged } = await import("./savedRules");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const record = (id: string, state: HandoffRecord["state"]): HandoffRecord =>
  ({ id, state, source: { botId: "a" }, target: { botId: "b" }, createdAt: "2026-10-17T09:00:00.000Z", updatedAt: "2026-10-17T09:00:00.000Z" }) as never;

const roots: Array<Root> = [];
afterEach(() => {
  for (const root of roots.splice(0)) act(() => root.unmount());
  reads.length = 0;
});
async function mount(element: ReturnType<typeof createElement>) {
  const root = createRoot(document.createElement("div"));
  roots.push(root);
  await act(async () => {
    root.render(element);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
}

describe("handoff reads", () => {
  it("reads every Bot's open records once for the roster and the badge together, and keeps the same object while nothing changed", async () => {
    openAnswer = () => [record("ho_0000000000000001", "awaiting-owner")];
    const seen: Array<{ readonly status: string; readonly records: ReadonlyArray<HandoffRecord> }> = [];
    const Roster = () => {
      seen.push(useOpenHandoffs());
      return null;
    };
    const Badge = () => {
      useOpenHandoffs();
      return null;
    };
    await mount(createElement("div", null, createElement(Roster), createElement(Badge)));
    expect(reads).toEqual(["*open"]);
    const loaded = seen.at(-1)!;
    expect(loaded.status).toBe("ready");
    expect(loaded.records.map((one) => one.state)).toEqual(["awaiting-owner"]);
    const renders = seen.length;
    await act(async () => {
      await refreshOpenHandoffs();
    });
    expect(seen.length).toBe(renders);
    openAnswer = () => [record("ho_0000000000000001", "queued")];
    await act(async () => {
      await refreshOpenHandoffs();
    });
    expect(seen.at(-1)).not.toBe(loaded);
    expect(seen.at(-1)!.records[0]?.state).toBe("queued");
  });

  it("reads a chat's Bot fresh as the chat opens, and never again for a re-render (a streamed reply renders every frame)", async () => {
    let renders = 0;
    let bump: () => void = () => {};
    const Chat = () => {
      const [, setTick] = useState(0);
      bump = () => setTick((tick) => tick + 1);
      renders += 1;
      useBotHandoffs("c");
      return null;
    };
    await mount(createElement(Chat));
    expect(reads.filter((slug) => slug === "c")).toHaveLength(1);
    for (let index = 0; index < 5; index += 1) {
      await act(async () => {
        bump();
        await new Promise((resolve) => setTimeout(resolve, 5));
      });
    }
    expect(renders).toBeGreaterThan(5);
    expect(reads.filter((slug) => slug === "c")).toHaveLength(1);
  });

  it("reads fast while a chat shows an open handoff, a little slower for the roster, 15 s otherwise", () => {
    expect(pollDelay(true)).toBe(2_500);
    expect(pollDelay(true, true)).toBe(5_000);
    expect(pollDelay(false)).toBe(15_000);
    expect(pollDelay(false, true)).toBe(15_000);
  });
});

describe("Always allow on a handoff (QA v0.4 bug 7)", () => {
  it("tells every Rules list and the chat header's safety line to read again, Send once and Don't send don't", async () => {
    const changed: Array<string> = [];
    const off = onRulesChanged((slug) => changed.push(slug));
    const sent = record("ho_0000000000000002", "awaiting-owner");
    await tapHandoff(sent, "send", "a");
    await tapHandoff(sent, "decline", "a");
    expect(changed).toEqual([]);
    await tapHandoff(sent, "always", "a");
    expect(changed).toEqual(["a"]);
    off();
  });
});
