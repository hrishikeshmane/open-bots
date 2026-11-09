// @vitest-environment jsdom
/**
 * A handoff card the ledger hasn't recorded yet (QA alpha.13: "Waiting for OpenBots…" for 12.6 s
 * before it docked). The launcher records a block a tick after its run ends; the chat then read its
 * Bot's ledger only on the 15 s idle beat, because no record was open yet. A waiting card reads it on
 * the fast beat, so the card turns into its record within a few seconds.
 */
import type { BotFeedRow } from "@open-bots/bot-kit/chat";
import type { HandoffRecord } from "@open-bots/bot-kit/handoffs";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

vi.mock("@tanstack/react-router", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@tanstack/react-router")>();
  return { ...actual, Link: (props: { readonly children?: unknown }) => createElement("a", {}, props.children as never) };
});
vi.mock("../../lib/bots", () => ({ useBotDirectory: () => ({ records: [] }) }));

const settings = { paused: false, pausedBy: null, caps: { sentPerBot: 20, receivedPerBot: 20, perPair: 10 } };
let ledger: ReadonlyArray<HandoffRecord> = [];
const reads: Array<number> = [];
vi.mock("../../connection/control", () => ({
  useIsPhoneCredential: () => false,
  // No launcher record for the stream: the ledger is read on the beat an older launcher gets.
  readLauncherControl: () => null,
  useLauncherControl: () => null,
  launcherControlClient: () => ({
    handoffs: {
      list: async () => {
        reads.push(Date.now());
        return { ok: true, value: { status: "ok", problem: null, records: ledger, chats: [], settings, timeZone: "UTC" } };
      },
      settings: async () => ({ ok: true, value: settings }),
    },
  }),
}));

const { HandoffRow } = await import("./handoffChat");
const { useBotHandoffs } = await import("../../lib/handoffs");
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const SLUG = "research-analyst";
const NAMES: Record<string, string> = { "research-analyst": "Research Analyst", "inbox-concierge": "Inbox Concierge" };
const row: Extract<BotFeedRow, { kind: "handoff" }> = { kind: "handoff", key: "handoff:reply-1:0", itemId: "reply-1", runId: "ra", index: 0, json: '{"to":"inbox-concierge","task":"Draft it"}', nested: false, header: null, continues: false };
const recorded = (): HandoffRecord =>
  ({
    id: "ho_0000000000000001",
    key: "handoff:reply-1:0",
    source: { botId: SLUG, identity: "aaaaaaaaaaaa", threadId: "thread-a", itemId: "reply-1", index: 0, runId: "ra" },
    target: { botId: "inbox-concierge", identity: "bbbbbbbbbbbb", threadId: "thread-b" },
    chain: { rootKind: "owner", hop: 1 },
    task: "Draft it",
    context: "",
    files: [],
    reply: true,
    removed: 0,
    state: "awaiting-owner",
    reason: null,
    consent: null,
    delivery: null,
    answer: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  }) as HandoffRecord;

/** A Bot's home chat as ChatView wires it: the ledger from the store, the row's context from it. */
function Chat(props: { readonly completedAt: string | null }) {
  const handoffs = useBotHandoffs(SLUG);
  const context = {
    slug: SLUG,
    threadId: "thread-a",
    isHome: true,
    handoffs,
    byKey: new Map(handoffs.records.map((entry) => [entry.key, entry] as const)),
    identityOf: (botId: string) => ({ name: NAMES[botId] ?? botId, shape: null, color: null }),
    bots: Object.entries(NAMES).map(([botId, name]) => ({ botId, name })),
    firstTime: () => true,
    completedAtOf: () => props.completedAt,
  };
  return createElement(HandoffRow, { row, context });
}

let root: Root | null = null;
let host: HTMLDivElement | null = null;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-10-29T10:00:00.000Z"));
});
afterEach(() => {
  act(() => root?.unmount());
  host?.remove();
  root = null;
  ledger = [];
  reads.length = 0;
  vi.useRealTimers();
});
const status = () => host?.querySelector("[data-testid=handoff-status]")?.textContent ?? null;
const advance = async (ms: number) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

describe("a handoff card waiting for its record", () => {
  it("reads the ledger on the fast beat, so the card shows its record within seconds of the launcher writing it", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    // The run just ended; the launcher hasn't recorded the block yet.
    await act(async () => {
      root!.render(createElement(Chat, { completedAt: new Date().toISOString() }));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(status()).toBe("Waiting for OpenBots…");
    // A launcher tick later (2 s) the record exists.
    await advance(2_000);
    ledger = [recorded()];
    await advance(3_000);
    expect(status()).not.toBe("Waiting for OpenBots…");
    expect(host.querySelector("[data-action=send]")).not.toBeNull();
  });

  it("stops the fast reads once the wait is over (a block OpenBots never picks up doesn't poll every 2.5 s)", async () => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    await act(async () => {
      root!.render(createElement(Chat, { completedAt: new Date().toISOString() }));
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(40_000);
    const before = reads.length;
    await advance(30_000);
    // Back on the 15 s beat: two reads in 30 s, not twelve.
    expect(reads.length - before).toBeLessThanOrEqual(2);
  });
});
